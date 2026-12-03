// Undo (public/undo.js) and the save limit (server.js).
process.env.DB_PATH = ":memory:";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { undoDiff } = require("../public/undo");
const { app } = require("../server");

const node = (id, more = {}) => ({ id, label: id.toUpperCase(), x: 10, y: 10, config: { a: 1 }, ...more });
test("an undo step says what was edited", () => {
  const base = { nodes: [node("n1"), node("n2")], edges: [] };
  const what = (b) => undoDiff(base, { ...base, ...b })?.what;
  assert.equal(what({}), undefined);
  assert.equal(what({ nodes: [...base.nodes, node("n3")] }), "add N3");
  assert.equal(what({ nodes: [] }), "delete 2 nodes");
  assert.equal(what({ nodes: [node("n1", { x: 50 }), node("n2")] }), "move N1");
  assert.equal(what({ nodes: [node("n1", { config: { a: 2 } }), node("n2")] }), "change N1");
  assert.equal(what({ edges: [{ from: "n1", to: "n2" }] }), "add a connection");
  assert.equal(what({ parts: [{ id: "p", name: "LED1" }] }), "add LED1");
});

// The page's undo with a flow of its own.
function page() {
  const btn = {};
  const ctx = {
    $: () => btn, toast() {}, render() {}, showNode() {}, closeNodePopup() {},
    setTimeout, clearTimeout, structuredClone,
    flow: { nodes: [node("n1")], edges: [] },
    currentTab: null, currentChip: null, selected: "n1", selectedPart: null, selectedLink: null, pending: null, alsoSelected: new Set(),
  };
  ctx.changed = () => ctx.undoEdited();
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../public/undo.js"), "utf8") + "\nthis.stack = undoStack;", ctx);
  ctx.undoRebase();
  ctx.edit = (fn) => (fn(ctx.flow), ctx.changed(), ctx.undoSettle());
  return ctx;
}
test("every edit can be undone; typing in one field is one step", () => {
  const p = page();
  p.edit((f) => f.nodes.push(node("n2")));
  for (const a of [2, 23, 234]) p.edit((f) => (f.nodes[0].config.a = a));
  p.edit((f) => (f.nodes[0].x = 99));
  assert.deepEqual([...p.stack].map((s) => s.what), ["add N2", "change N1", "move N1"]);
  p.undo();
  assert.equal(p.flow.nodes[0].x, 10);
  assert.equal(p.flow.nodes[0].config.a, 234);
  assert.equal(p.selected, "n1"); // still selected, so its Properties stay
  p.undo();
  assert.equal(p.flow.nodes[0].config.a, 1);
  p.undo();
  assert.equal(p.flow.nodes.length, 1);
  assert.equal(p.stack.length, 0);
});
test("a named step and its edit are one step; chips keep the board chosen since", () => {
  const p = page();
  p.flow.chips = [{ id: "c1", name: "Chip 1", board: "esp32" }];
  p.undoRebase();
  p.remember("delete N1");
  p.edit((f) => (f.nodes = []));
  p.flow.chips[0].board = "esp32s3";
  assert.deepEqual([...p.stack].map((s) => s.what), ["delete N1"]);
  p.undo();
  assert.equal(p.flow.nodes.length, 1);
  assert.equal(p.flow.chips[0].board, "esp32s3");
});
test("a project over 256 KB is saved; a login that large is not read", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const post = (url, body) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/${url}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  try {
    const nodes = Array.from({ length: 40 }, (_, k) => ({
      id: "n" + k, type: "arduino", label: "C" + k, name: "C" + k, x: 60, y: 60,
      config: { vars: "// " + "x".repeat(3900), setup: "// " + "x".repeat(3900), message: "send(value);", loop: "" },
    }));
    const flow = { name: "large", nodes, edges: [] };
    assert.ok(JSON.stringify(flow).length > 300000);
    const saved = await post("flows", flow);
    assert.equal(saved.status, 200, await saved.clone().text());
    const back = await saved.json();
    assert.equal(back.nodes.length, 40);
    const login = await post("auth/login", { name: "x".repeat(300000) });
    assert.equal(login.status, 413);
    assert.match((await login.json()).error, /Too large for Microflow: 0\.3 MB/);
  } finally {
    server.close();
  }
});
