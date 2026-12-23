// Microflow opens in the editor: no page asks first how to start. The toolbar's New button
// empties the flow and stays there too.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");

test("no start page; New clears the flow in the editor", () => {
  assert.doesNotMatch(read("index.html"), /startpage/);
  const handler = read("app.js").split('$("newFlow").onclick')[1].split('$("import")')[0];
  assert.match(handler, /resetDeletedFlow\(\)/);
  assert.match(handler, /unsaved changes/);
});
