// LILYGO T-ETH-Lite ESP32-S3 with its Camera Shield: pins as LILYGO's schematics and
// examples/CameraShield (example #82).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, analyze, validate } = require("../lib/flow");
const { boards, publicBoards, uploadFailure } = require("../lib/boards");
const id = "t-eth-lite-s3", b = boards[id];
const example = require("../examples/t-eth-lite-s3-camera.json");
const opts = { board: id, mqtt: false, link: "ethernet", eth: b.eth };

test("pins: LILYGO's camera shield, W5500 and TF card; none is used twice", () => {
  assert.deepEqual(b.camera, {
    pwdn: -1, reset: 47, xclk: 45, sda: 38, scl: 39,
    d7: 41, d6: 2, d5: 1, d4: 16, d3: 18, d2: 3, d1: 8, d0: 17,
    vsync: 40, href: 48, pclk: 15,
  });
  assert.deepEqual(b.eth, { cs: 9, irq: 13, rst: 14, sck: 10, miso: 11, mosi: 12 });
  assert.deepEqual(b.sd, { bus: "spi", cs: 42, sck: 7, miso: 5, mosi: 6 });
  const own = [...Object.values(b.camera), ...Object.values(b.eth), 42, 7, 5, 6, 43, 44, 46].filter((p) => p >= 0);
  assert.equal(new Set(own).size, own.length);
  const taken = new Set(Object.values(b.camera));
  assert.deepEqual(b.gpio.filter((p) => !taken.has(p)), [0, 4, 19, 20, 21, 46]);
  for (const p of [5, 6, 7, 42, 9, 10, 14, 35, 43, 44]) assert.ok(!b.gpio.includes(p), `GPIO ${p}`);
});
test("no USB socket: Serial on UART0, and a failed upload says how to connect the adapter", () => {
  assert.ok(!/CDCOnBoot/.test(b.fqbn) && !b.usbSerial);
  const say = uploadFailure("A fatal error occurred: Failed to connect to ESP32-S3: No serial data received.", "COM5", "esp32", b);
  assert.match(say, /no USB socket.*hold BOOT/);
  const look = publicBoards().find((x) => x.id === id).look;
  const drawn = [...look.left, ...look.right].map((x) => Number(x.split(":")[1])).filter(Number.isFinite);
  for (const p of b.gpio) assert.ok(drawn.includes(p), `GPIO ${p} is on the drawing`);
});
test("the camera example builds over Ethernet, with the camera's reset pin and the IR-CUT filter", () => {
  for (const profile of ["debug", "release"]) {
    const { source } = build(validate(structuredClone(example.flow)), { ...opts, profile });
    assert.match(source, /c\.pin_reset = 47;/);
    assert.match(source, /c\.pin_xclk = 45;/);
    assert.match(source, /ETH_PHY_W5500/);
    assert.match(source, /pinMode\(46, OUTPUT\)/);
    assert.ok(!/camera power on/.test(source));
  }
  const f = structuredClone(example.flow);
  f.parts[0].pins.pin = 40;
  f.nodes.find((n) => n.id === "led").config.pin = 40;
  assert.ok(analyze(validate(f), id).errors.some((e) => /GPIO 40 is the camera's VSYNC pin/.test(e)));
});
