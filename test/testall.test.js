const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");
global.TWO_BOARDS = require("../public/onechip").TWO_BOARDS;
const load = () => {
  const js = read("testall.js");
  // The page's own parts (buttons) are not needed here.
  const cut = js.slice(0, js.indexOf("// The boards to use:"));
  return new Function("TWO_BOARDS", cut + "return { allChoices, allRow };")(global.TWO_BOARDS);
};

test("Test all offers the examples that fit: two-board ones first, and only with two boards", () => {
  const { allChoices } = load();
  const boards = [{ id: "freenove-s3cam" }, { id: "freenove-s3cam-n16r8", variantOf: "freenove-s3cam" }, { id: "esp32s3" }];
  const examples = [
    { name: "learn-01-hello-flow", number: 1, title: "Hello", problem: null },
    { name: "freenove-s3-two-board-chat-espnow", number: 77, title: "ESP-NOW", problem: null },
    { name: "esp32s3-two-chip-espnow-test", number: 49, title: "DevKits", problem: null },
    { name: "other", number: 5, title: "Other board", problem: "needs a display" },
  ];
  const numbers = (two) => allChoices(examples, "freenove-s3cam-n16r8", boards, two).map((e) => e.number);
  assert.deepEqual(numbers(true), [77, 1]);
  assert.deepEqual(numbers(false), [1]);
});
test("Test all: a program passes only when something was tested and nothing failed", () => {
  const { allRow } = load();
  const item = { number: 77, title: "ESP-NOW chat" };
  assert.equal(allRow(item, { results: [{ ok: true }, { ok: null }], ms: 65000 }).ok, true);
  assert.match(allRow(item, { results: [{ ok: true }], ms: 65000 }).detail, /1 passed \(1 min 5 s\)/);
  const bad = allRow(item, { results: [{ ok: true }, { ok: false, name: "ping", detail: "no answer" }], ms: 1000 });
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /1 failed: ping \(no answer\)/);
  assert.equal(allRow(item, { results: [{ ok: null }], ms: 1 }).ok, null);
  assert.equal(allRow(item, { error: "Failed to write", ms: 1 }).ok, false);
  // Its uploads: the known port, With Simulate, never a question.
  assert.match(read("pair.js"), /serialIo: true/);
  assert.match(read("uploadport.js"), /if \(uploadPortGiven\) \{/);
});
