const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");

test("no bars at the left: parts open with + Add part, tools are in the menu, Open has the saved flows", () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /class="rail"/);
  assert.match(html, /<button id="addPart"/);
  assert.match(html, /<script src="partspanel\.js">/);
  const menu = /<div id="moreMenu"[\s\S]*?<\/div>/.exec(html)[0];
  for (const id of ["devices", "deployments", "brokerBoard", "controlPanels", "boardDoctor", "remoteInstaller", "settings"]) assert.match(menu, new RegExp(`id="${id}"`));
  assert.match(html, /class="account-badge"/);
  assert.match(read("browserfiles.js"), /getElementById\("openFile"\)\.onclick = attempt\(openLibrary\)/);
});
test("the examples are put away: no tab, not in the second board's list, no Test all", () => {
  assert.match(read("index.html"), /data-tab="examples"\s+hidden/);
  assert.match(read("sidebox.js"), /const withExamples = false;/);
  assert.match(read("pair.html"), /id="testall" hidden/);
});
