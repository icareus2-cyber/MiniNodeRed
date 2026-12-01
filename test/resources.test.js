// The resource check after compiling, before the board is flashed (lib/resources.js).
const test = require("node:test");
const assert = require("node:assert");
const { checkResources, resourceLines, cpuOf } = require("../lib/resources");
const { boards } = require("../lib/boards");
const { build } = require("../lib/flow");

const example = () => structuredClone(require("../examples/esp32s3-web-page.json").flow);
const s = { board: "freenove-s3cam-n16r8", ssid: "n", password: "p", mqtt: false };
const fwOf = (flow, settings, size) => ({ ...build(flow, settings), size });

test("program, RAM, camera PSRAM and CPU are checked for the Freenove S3", () => {
  const fw = fwOf(example(), s, { flash: { used: 1182074, max: 3145728 }, ram: { used: 71340, max: 327680 } });
  const r = checkResources(fw, example(), s);
  assert.equal(r.ok, true);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by["Program (flash)"].level, "ok");
  assert.match(by["Program (flash)"].text, /1\.13 MB of 3\.00 MB \(38 %\)/);
  assert.match(by["RAM (variables)"].text, /70 KB of 320 KB \(22 %\)/);
  assert.equal(by["PSRAM (camera)"].level, "ok"); // Colour JPEG from the camera: small
  assert.match(by.CPU.text, /^ESP32-S3, 2 cores at 240 MHz/);
  assert.match(resourceLines(r)[0], /^✓ Program \(flash\)/);
});

test("a camera converted by the CPU for web pages is a CPU warning", () => {
  const flow = example();
  flow.nodes.find((n) => n.type === "camera").config.color = "color";
  const r = checkResources(fwOf(flow, s, {}), flow, s);
  const cpu = r.items.find((i) => i.name === "CPU");
  assert.equal(cpu.level, "warn");
  assert.match(cpu.text, /converted to JPEG by the CPU .*Colour JPEG, made by the camera/);
  assert.equal(r.ok, true, "a warning does not stop the upload");
});

test("a nearly full program points N8R8 boards to the N16R8 choice; too big stops the upload", () => {
  const n8 = { ...s, board: "freenove-s3cam" };
  const near = checkResources(fwOf(example(), n8, { flash: { used: 1250000, max: 1310720 } }), example(), n8);
  assert.equal(near.items[0].level, "warn");
  assert.match(near.items[0].text, /choose the N16R8 board: 3 MB/);
  const over = checkResources(fwOf(example(), n8, { flash: { used: 1400000, max: 1310720 } }), example(), n8);
  assert.equal(over.ok, false);
  assert.equal(over.items[0].level, "fail");
});

test("camera pictures too large for PSRAM stop the upload", () => {
  const flow = example();
  const cam = flow.nodes.find((n) => n.type === "camera");
  Object.assign(cam.config, { size: "QSXGA", color: "color", live: "SVGA" });
  flow.nodes.push({ id: "bmp", type: "arduino", label: "BMP", x: 0, y: 600, config: { vars: "", setup: "", message: "", loop: "CameraBmp b; b.load();" } });
  const r = checkResources({ features: { web: true }, size: {} }, flow, s);
  const ps = r.items.find((i) => i.name === "PSRAM (camera)");
  assert.equal(ps.level, "fail");
  assert.match(ps.text, /picture .* \+ its JPEG for web pages .* \+ CameraBmp .* \+ live video .*Too big: the camera would not start\. The largest that fits: SXGA \(1280 × 1024\)/);
  assert.equal(r.ok, false);
});

test("CPUs by board", () => {
  assert.deepEqual(cpuOf(boards.esp32c3), { name: "ESP32-C3", cores: 1, mhz: 160 });
  assert.deepEqual(cpuOf(boards.esp8266), { name: "ESP8266", cores: 1, mhz: 80 });
});
