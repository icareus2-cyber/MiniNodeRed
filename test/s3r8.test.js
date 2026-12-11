// The ESP32-S3 Dev Module with an R8 module: N8R8 and N16R8 as boards of their own.
const test = require("node:test");
const assert = require("node:assert/strict");
const { boards, publicBoards } = require("../lib/boards");
const { build } = require("../lib/flow");
const { matchBoards } = require("../public/chipinfo");
const { checkUploadTarget } = require("../lib/chipcheck");
const flow = () => ({ name: "t", nodes: [{ id: "a", type: "inject", label: "a", name: "A", x: 0, y: 0, config: { payload: "1", payloadType: "number", repeat: 0 } }], edges: [] });

test("N8R8 and N16R8 follow the Dev Module, each with its own memory", () => {
  const ids = publicBoards().map((b) => b.id);
  const k = ids.indexOf("esp32s3");
  assert.deepEqual(ids.slice(k, k + 3), ["esp32s3", "esp32s3-n8r8", "esp32s3-n16r8"]);
  for (const [id, flash, scheme] of [["esp32s3-n8r8", 8, "default_8MB"], ["esp32s3-n16r8", 16, "app3M_fat9M_16MB"]]) {
    const b = publicBoards().find((x) => x.id === id);
    assert.equal(b.fqbn, `esp32:esp32:esp32s3:PSRAM=opi,FlashSize=${flash}M,PartitionScheme=${scheme}`);
    assert.deepEqual([b.flashMB, b.psramMB, b.variantOf], [flash, 8, "esp32s3"]);
    for (const p of [33, 34, 35, 36, 37]) assert.ok(!b.gpio.includes(p) && !b.pwm.includes(p), `GPIO ${p}`);
    assert.ok(![...b.look.left, ...b.look.right].some((l) => /:3[3-7]$/.test(l)));
    assert.deepEqual(b.i2c, { sda: 8, scl: 9 });
  }
  assert.ok(boards.esp32s3.gpio.includes(35), "the plain Dev Module is as before");
  assert.equal(boards.esp32s3.fqbn, "esp32:esp32:esp32s3");
});
test("the board that fits the chip's memory comes first", () => {
  const list = publicBoards().filter((b) => (b.variantOf || b.id) === "esp32s3");
  const ids = (m) => matchBoards({ chip: "ESP32-S3", ...m }, list).map((b) => b.id);
  assert.deepEqual(ids({ flashMB: 8, psramMB: 8 }), ["esp32s3-n8r8", "esp32s3"]);
  assert.deepEqual(ids({ flashMB: 16, psramMB: 8 }), ["esp32s3-n16r8", "esp32s3"]);
  assert.deepEqual(ids({ flashMB: 8, psramMB: 0 }), ["esp32s3"]);
});
test("an upload with the other one chosen builds for the module that is there", async () => {
  const check = (id, mb) => checkUploadTarget({ port: "COM7", board: boards[id], boards, listPorts: async () => [{ path: "COM7", vendorId: "1a86" }], esptool: { file: "x", major: 5 }, run: async () => `Chip type:          ESP32-S3 (QFN56)\nFeatures: Embedded PSRAM 8MB (AP_3v3)\nDetected flash size: ${mb}MB` });
  assert.equal((await check("esp32s3-n16r8", 8)).switchTo, "esp32s3-n8r8");
  assert.equal((await check("esp32s3-n8r8", 16)).switchTo, "esp32s3-n16r8");
  assert.equal((await check("esp32s3-n16r8", 16)).switchTo, undefined);
  assert.equal((await check("esp32s3", 16)).switchTo, undefined);
});
test("the build has the board's memory options", () => {
  assert.match(build(flow(), { board: "esp32s3-n8r8", network: false }).fqbn, /FlashSize=8M,PartitionScheme=default_8MB/);
});
