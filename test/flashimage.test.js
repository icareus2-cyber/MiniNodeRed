// lib/flashimage.js: the empty end of a merged ESP32 image is not sent or written.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { trimBlank } = require("../lib/flashimage");

test("the blank end goes, up to a whole sector; everything of the program stays", () => {
  const image = Buffer.alloc(1 << 20, 0xff);
  image.write("boot", 0);
  image.write("app", 0x10000);
  image[70000] = 0; // the last byte of the program; blank gaps before it stay
  const out = trimBlank(image);
  assert.equal(out.length, Math.ceil(70001 / 4096) * 4096);
  assert.ok(out.equals(image.subarray(0, out.length)));
  assert.ok(image.subarray(out.length).every((b) => b === 0xff));
});

test("an image without a blank end, or shorter than a sector, is unchanged", () => {
  assert.equal(trimBlank(Buffer.alloc(10000, 1)).length, 10000);
  assert.equal(trimBlank(Buffer.alloc(100, 1)).length, 100);
});
