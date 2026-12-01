// Before an upload: the camera's pictures must fit the module's PSRAM — the real one
// (esptool before a USB upload, esptool-js in the browser), else the board's.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build, validate } = require("../lib/flow");
const { boards } = require("../lib/boards");
const { checkResources, psramNeed } = require("../lib/resources");
const chipcheck = require("../lib/chipcheck");

const MB = 1048576;
const aoi = require("../examples/esp32s3-eth-aoi-camera.json");
// Example #16 at a resolution and colour; fw as after compiling (program sizes made up).
function check(size, color = "color", chip = {}) {
  const flow = validate(structuredClone(aoi.flow));
  Object.assign(flow.nodes.find((n) => n.type === "camera").config, { size, color });
  const settings = { board: "esp32s3-eth", mqtt: false, link: "ethernet", eth: boards["esp32s3-eth"].eth };
  const fw = { ...build(structuredClone(flow), settings), size: { flash: { used: 1.2 * MB, max: 3 * MB }, ram: { used: 60000, max: 327680 } } };
  return checkResources(fw, flow, settings, chip);
}
const item = (r) => r.items.find((i) => i.name === "PSRAM (camera)");

test("the camera's PSRAM need: picture + its JPEG for the web page + live video", () => {
  const flow = validate(structuredClone(aoi.flow));
  const cam = flow.nodes.find((n) => n.type === "camera");
  Object.assign(cam.config, { size: "UXGA", color: "color" });
  const { SIZES } = require("../lib/camerafw");
  const [lw, lh] = SIZES[cam.config.live] || [0, 0]; // the live video's two JPEG frames
  const live = cam.config.live && cam.config.live !== "off" ? 2 * Math.ceil((lw * lh) / 4) : 0;
  const { need, byCamera, parts } = psramNeed(flow.nodes, { features: { web: true } });
  assert.equal(need, 1600 * 1200 * 2 + Math.ceil((1600 * 1200) / 6) + live, parts.join(" + "));
  assert.equal(byCamera.cam, need);
  // Colour JPEG from the camera: much smaller, and no JPEG copy.
  cam.config.color = "jpeg";
  assert.ok(psramNeed(flow.nodes, { features: { web: true } }).need < need / 6);
});

test("fits the board's 8 MB: VGA … QXGA colour; the board's size is used when nothing was measured", () => {
  for (const size of ["VGA", "UXGA", "QXGA"]) {
    const r = check(size);
    assert.equal(item(r).level === "fail", false, `${size}: ${item(r).text}`);
    assert.equal(r.psram.totalMB, 8);
    assert.equal(r.psram.measured, false);
  }
  assert.match(item(check("UXGA")).text, /free in the board's 8 MB PSRAM/);
});

test("the module's measured PSRAM decides: 2 MB stops UXGA and names the largest size that fits", () => {
  const r = check("UXGA", "color", { psramMB: 2 });
  assert.equal(r.ok, false);
  assert.equal(item(r).level, "fail");
  assert.match(item(r).text, /the module's 2 MB PSRAM \(measured\)/);
  assert.match(item(r).text, /Too big: the camera would not start\. The largest that fits: (SVGA|XGA|VGA) \(/);
  // 8 MB measured: fine; a missing measurement falls back to the board's.
  assert.equal(check("UXGA", "color", { psramMB: 8 }).ok, true);
  assert.equal(check("UXGA", "color", { psramMB: null }).psram.measured, false);
});

test("esptool's output gives the PSRAM size (USB upload check)", () => {
  const out = "Chip type: ESP32-S3 (QFN56) (revision v0.2)\nFeatures: Wi-Fi, BT 5 (LE), Dual Core + LP Core, 240MHz, Embedded PSRAM 8MB (AP_3v3)\nDetected flash size: 16MB\n";
  assert.deepEqual(chipcheck.parseMemory(out), { flashMB: 16, psramMB: 8 });
});

test("browser upload: the chip's PSRAM (esptool-js) is checked before writing", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8");
  const s = src.indexOf("function psramProblem(");
  const psramProblem = new Function(`${src.slice(s, src.indexOf("// Writes firmware"))}; return psramProblem;`)();
  const psram = check("UXGA").psram;
  assert.equal(psramProblem("Features: Wi-Fi, BLE, Embedded PSRAM 8MB (AP_3v3)", psram), "");
  assert.match(psramProblem("Features: Wi-Fi, BLE, Embedded PSRAM 2MB (AP_3v3)", psram), /needs 4\.\d+ MB of PSRAM, but this module has 2 MB .* Nothing was written/);
  assert.equal(psramProblem("Features: Wi-Fi, BLE", psram), "", "not reported: the server's check stands");
  assert.equal(psramProblem("Embedded PSRAM 2MB", null), "", "no camera");
  // It runs after connecting and before writing; a failed server check is not flashed.
  assert.ok(src.indexOf("const tooBig = psramProblem(chipText, psram);") < src.indexOf("await loader.writeFlash("));
  assert.match(src, /if \(r\.resources && r\.resources\.ok === false\)\s*\n\s*throw Error\(\s*\n\s*`Not uploaded, the board keeps its program/);
});
