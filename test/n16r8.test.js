// Freenove ESP32-S3 WROOM CAM with the N16R8 module: the same board, built for its
// 16 MB of flash (3 MB program slots), next to the N8R8 choice.
const test = require("node:test");
const assert = require("node:assert");
const { boards, publicBoards } = require("../lib/boards");
const { build } = require("../lib/flow");

test("the N16R8 board uses its 16 MB flash with two 3 MB program slots", () => {
  const b = boards["freenove-s3cam-n16r8"];
  assert.equal(b.fqbn, "esp32:esp32:esp32s3:PSRAM=opi,FlashSize=16M,PartitionScheme=app3M_fat9M_16MB");
  assert.deepEqual(b.camera, boards["freenove-s3cam"].camera, "same camera pins");
  assert.deepEqual(b.gpio, boards["freenove-s3cam"].gpio, "same free pins");
  assert.match(boards["freenove-s3cam"].label, /N8R8/);
  assert.match(b.label, /N16R8/);
});

test("it is listed right after the N8R8 choice, as a variant of it", () => {
  const list = publicBoards();
  const k = list.findIndex((x) => x.id === "freenove-s3cam");
  assert.equal(list[k + 1].id, "freenove-s3cam-n16r8");
  assert.equal(list[k + 1].variantOf, "freenove-s3cam");
  assert.deepEqual(list[k + 1].i2c, { sda: 41, scl: 42 });
  assert.match(list[k + 1].look.memory, /16 MB flash/);
});

test("the camera example builds for it (the partition is kept with BLE options too)", () => {
  const ex = structuredClone(require("../examples/esp32s3-web-page.json").flow);
  const fw = build(ex, { board: "freenove-s3cam-n16r8", ssid: "n", password: "p", mqtt: false });
  assert.match(fw.fqbn, /FlashSize=16M,PartitionScheme=app3M_fat9M_16MB/);
  assert.match(fw.source, /Freenove ESP32-S3 WROOM CAM \\302\\267 N16R8/);
});
