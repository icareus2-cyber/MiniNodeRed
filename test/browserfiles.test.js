// Open button: flows kept in the browser under a name, at most 5 (public/browserfiles.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const bf = require("../public/browserfiles");

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
const doc = (name, nodes = 1) => ({ id: "db-1", name, nodes: Array.from({ length: nodes }, (_, i) => ({ id: "n" + i })), edges: [] });

test("browser files: names are cleaned, saved newest first, replaced by name", () => {
  assert.equal(bf.browserFileName("  My\tflow \n v2 "), "My flow v2");
  assert.equal(bf.browserFileName("x".repeat(80)).length, 60);
  assert.throws(() => bf.browserFileSave([], "   ", doc("a")), /Enter a file name/);
  let list = bf.browserFileSave([], "Greenhouse", doc("Greenhouse"), 1);
  list = bf.browserFileSave(list, "Garage", doc("Garage", 2), 2);
  assert.deepEqual(list.map((f) => f.name), ["Garage", "Greenhouse"]);
  assert.equal(list[0].flow.id, undefined); // never tied to a flow in SQLite
  assert.equal(bf.browserFileSave([], "Copy 2", doc("Garage")).at(0).flow.name, "Copy 2"); // opens as its file name
  // The same name (any case) replaces that file and moves it to the top.
  list = bf.browserFileSave(list, "greenhouse", doc("Greenhouse", 3), 3);
  assert.equal(list.length, 2);
  assert.equal(list[0].name, "greenhouse");
  assert.equal(list[0].flow.nodes.length, 3);
  assert.equal(bf.browserFileFind(list, "GARAGE").name, "Garage");
  assert.deepEqual(bf.browserFileRemove(list, "garage").map((f) => f.name), ["greenhouse"]);
});

test("browser files: at most 5, kept in localStorage, damaged storage reads as none", () => {
  assert.equal(bf.BROWSER_FILE_LIMIT, 5);
  let list = [];
  for (let i = 1; i <= 5; i++) list = bf.browserFileSave(list, "f" + i, doc("f" + i), i);
  assert.throws(() => bf.browserFileSave(list, "f6", doc("f6")), /already keeps 5 files.*Delete one, or use the name of one to replace it/);
  assert.equal(bf.browserFileSave(list, "F3", doc("new"), 9).length, 5); // replacing still works
  const store = memory();
  bf.browserFilesWrite(store, list);
  assert.deepEqual(bf.browserFilesRead(store).map((f) => f.name), ["f5", "f4", "f3", "f2", "f1"]);
  store.setItem(bf.BROWSER_FILES_KEY, "{not json");
  assert.deepEqual(bf.browserFilesRead(store), []);
  store.setItem(bf.BROWSER_FILES_KEY, JSON.stringify([{ name: "ok", flow: { nodes: [] } }, { name: 3 }, null]));
  assert.deepEqual(bf.browserFilesRead(store).map((f) => f.name), ["ok"]);
  // A full browser storage is explained, not thrown raw.
  const full = { setItem() { throw Object.assign(Error("quota"), { name: "QuotaExceededError" }); } };
  assert.throws(() => bf.browserFilesWrite(full, list), /storage for this site is full.*Export/);
  assert.match(bf.browserFileSummary({ saved: 0, flow: { nodes: [1, 2], board: "esp32c3" } }, () => "ESP32-C3"), /^2 nodes · ESP32-C3$/);
});

test("the Open button sits next to Save and loads browserfiles.js", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /<button id="save"[^>]*>Save<\/button\s*><button id="openFile"[^>]*>Open<\/button/);
  assert.ok(html.indexOf('src="browserfiles.js"') > html.indexOf('src="panels.js"'));
});
