// ✎ Edit · 🧪 Test · ◫ Both · ⧉ Own window (testdock.js): the Test board beside the flow.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");

test("the Test board's share of the width stays usable", () => {
  const js = read("testdock.js");
  const share = new Function(js.match(/const dockShare = .*;/)[0] + "return dockShare;")();
  assert.equal(share("60"), 60);
  assert.equal(share(5), 25);
  assert.equal(share(99), 75);
  assert.equal(share(null), 45);
});
test("the Test board opens inside the page, and the tabs are there", () => {
  assert.doesNotMatch(read("pair.js"), /location\.href = "\/pair\.html/);
  for (const id of ["tabEdit", "tabTest", "tabBoth", "tabFloat", "dockGrip", "testDock"]) assert.match(read("index.html"), new RegExp(`id="${id}"`));
  assert.match(read("testdock.js"), /allow: "serial;/);
});
test("the editor and the Test board beside it ask each other for a board's port", () => {
  const js = read("serial.js").match(/const tabId = .*;/)[0];
  const id = (PANE, window) => new Function("PANE", "window", js + "return tabId();")(PANE, window);
  const pairPage = {},
    editor = {};
  assert.equal(id("A", { parent: pairPage }), id("", pairPage)); // a side and its page: one
  assert.notEqual(id("", editor), id("", pairPage));
});
test("saving without a change to the program changes nothing on the test side", () => {
  const { sameProgram } = require("../public/onechip");
  const a = { name: "x", board: "esp32", nodes: [{ id: "n", x: 1, y: 2, config: { a: 1, b: 2 } }], edges: [] };
  assert.equal(sameProgram(a, { ...a, updated: "later", nodes: [{ id: "n", x: 9, y: 9, config: { b: 2, a: 1 } }] }), true);
  assert.equal(sameProgram(a, { ...a, nodes: [{ id: "n", x: 1, y: 2, config: { a: 1, b: 3 } }] }), false);
});

test("Simulate and Real board each keep their own layout; one board has its program beside it", () => {
  const js = read("pairpage.js");
  const above = (mode, saved, beside, count = 1) =>
    new Function("pairMode", "localStorage", "window", "shown", js.slice(js.indexOf("const ABOVE"), js.indexOf("window.pageLayout = ")) + "return programAbove();")(
      mode,
      { getItem: (k) => saved[k] ?? null },
      { parent: { document: { body: { classList: { contains: () => beside } } } } },
      () => ["A", "B"].slice(0, count),
    );
  assert.equal(above("sim", {}, false), true);
  assert.equal(above("sim", {}, true), false); // the editor beside it shows the program already
  assert.equal(above("real", {}, false), true); // one board: the whole page
  assert.equal(above("real", {}, false, 2), false);
  assert.equal(above("sim", {}, false, 2), true);
  assert.equal(above("real", { "mf.program.beside.real1": "1" }, true), true);
  assert.equal(above("sim", { "mf.program.real2": "1", "mf.program.sim2": "0" }, false, 2), false);
  // One board alone on the page: always both when it opens, whatever was hidden before.
  assert.equal(above("real", { "mf.program.real1": "0" }, false), true);
});
