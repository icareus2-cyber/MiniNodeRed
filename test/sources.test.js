// What controls an output, chosen on the board (public/sources.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fitBetween, topOf } = require("../public/sources");
const { CppNode } = require("../lib/cppsim");
const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
const { CODE_TEMPLATES, fillCodeTemplate } = new Function("codeWires", "varTypeOf", `${source}; return { CODE_TEMPLATES, fillCodeTemplate };`)(() => ({ ins: [], outs: [] }), () => "double");
const box = (key, edit = (c) => c) => {
  let now = 0;
  const out = [];
  const n = new CppNode({ code: edit(fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === key), null)), inputs: ["A", "B", "C"].map((name) => ({ name, type: "String" })), clock: () => now, began: 0, send: (x) => out.push(String(x)) });
  return { n, out, at: (ms) => ((now = ms), n.loop()) };
};

test("what comes between an input and an output", () => {
  assert.equal(fitBetween({ gives: "number", takes: "digital" }), "limit"); // temperature → fan
  assert.equal(fitBetween({ gives: "digital", takes: "digital", turned: true }), "turn"); // button to GND → LED
  assert.equal(fitBetween({ gives: "digital", takes: "digital" }), "");
  assert.equal(fitBetween({ gives: "digital", takes: "number" }), "scale"); // button → servo
  for (const takes of ["text", null]) assert.equal(fitBetween({ gives: "number", takes, turned: true }), "");
  assert.equal(fitBetween({ gives: null, takes: "digital" }), ""); // MQTT: 1 / 0, on / off
  assert.deepEqual([topOf("angle"), topOf("brightness"), topOf("steps")], [180, 255, null]);
});
test("all of them, or any one of them", () => {
  const all = box("allOn");
  all.n.message("1", "A"); // B has not been heard yet
  all.n.message("1", "B");
  all.n.message("0", "A");
  assert.deepEqual(all.out, ["0", "1", "0"]);
  const any = box("anyOn");
  any.n.message("0", "A");
  any.n.message("1", "B");
  any.n.message("0", "B");
  assert.deepEqual(any.out, ["0", "1", "0"]);
});
test("blinks while it is on, and stops off", () => {
  const b = box("blinkOn");
  b.n.message("1", "A");
  b.at(600);
  b.at(1200);
  b.n.message("0", "A");
  b.at(5000);
  assert.deepEqual(b.out, ["1", "0", "1", "0"]);
});
test("a line for a list: time, name, value", () => {
  const b = box("stamp");
  b.at(12500);
  b.n.message("21.5", "B");
  assert.deepEqual(b.out, ["12.5,B,21.5"]);
});
