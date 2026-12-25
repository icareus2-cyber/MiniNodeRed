// A wire drawn straight from an input to an output (public/wiredrag.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { straightWire } = require("../public/wiredrag");
const untouched = (n) => !n.written;
const doc = (extra = [], code = {}) => ({
  nodes: [{ id: "btn", type: "pin-in" }, { id: "led", type: "pin-out" }, { id: "led2", type: "pin-out" }, { id: "code", type: "arduino", ...code }],
  edges: [{ from: "btn", to: "code" }, { from: "code", to: "led" }, ...extra],
});

test("the empty C/C++ box between them goes, when nothing else needs it", () => {
  const d = doc();
  assert.deepEqual(straightWire(d, "btn", "led", untouched).map((n) => n.id), ["code"]);
  assert.deepEqual(d.edges, []);
  assert.ok(!d.nodes.some((n) => n.id === "code"));
});
test("it stays for the other outputs", () => {
  const d = doc([{ from: "code", to: "led2" }]);
  assert.deepEqual(straightWire(d, "btn", "led", untouched), []);
  assert.deepEqual(d.edges, [{ from: "btn", to: "code" }, { from: "code", to: "led2" }]);
});
test("code someone wrote, or that belongs to one part, is never taken out", () => {
  for (const code of [{ written: true }, { extra: "led" }]) {
    const d = doc([], code);
    straightWire(d, "btn", "led", untouched);
    assert.equal(d.edges.length, 2);
    assert.equal(d.nodes.length, 4);
  }
});
