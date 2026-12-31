// ☰ and the top line of every page (public/topbar.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
const bar = read("topbar.js"), index = read("index.html");

test("every page has the top line", () => {
  for (const f of ["robot.html", "control.html", "control/pins.html", "diagnostic.html", "help.html", "mobile.html", "phonelinks.html", "trips.html"]) assert.match(read(f), /<script src="\/topbar\.js/, f);
});
test("the menu is the one of the editor: every tool of it, by the same name", () => {
  const menu = index.slice(index.indexOf('id="moreMenu"'), index.indexOf("</div>", index.indexOf('id="moreMenu"')));
  const names = [...menu.matchAll(/<\/span>([^<]+)<\/button>/g)].map((m) => m[1]);
  assert.equal(names.length, 10);
  for (const n of names) assert.ok(bar.includes(`"${n}"`), n);
});
test("a tool of the editor asked for from another page opens there", () => {
  const list = read("app.js").match(/if \((\[[^\]]+\])\.includes\(tool\)\)/)[1];
  for (const id of JSON.parse(list)) {
    assert.ok(index.includes(`<button id="${id}"`), id);
    assert.ok(bar.includes(`"${id}"]`), id);
  }
});
test("one height: that of the editor's top line", () => {
  const heights = [...read("style.css").matchAll(/^header \{\n  height: (\d+)px;/gm)].map((m) => m[1]);
  assert.match(bar, new RegExp(`\\.mfTop \\{[^}]* height: ${heights.at(-1)}px;`));
});
