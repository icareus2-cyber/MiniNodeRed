// The toolbar's New button empties the flow and stays in the editor: the start page
// (public/startpage.js) opens only when Microflow does.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");

test("New clears the flow in the editor and does not open the start page", () => {
  assert.doesNotMatch(read("startpage.js"), /\$\("newFlow"\)/);
  const handler = read("app.js").split('$("newFlow").onclick')[1].split('$("import")')[0];
  assert.match(handler, /resetDeletedFlow\(\)/);
  assert.match(handler, /unsaved changes/);
});
