const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");

test("PARTS and EXAMPLES stay at the left; the icon bar is gone: its tools are in the menu, Open has the saved flows", () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /class="rail"/);
  assert.match(html, /<main>\s+<section class="palette"/);
  assert.match(html, /data-tab="parts"/);
  assert.doesNotMatch(html, /id="addPart"/);
  const menu = /<div id="moreMenu"[\s\S]*?<\/div>/.exec(html)[0];
  for (const id of ["devices", "deployments", "brokerBoard", "controlPanels", "boardDoctor", "remoteInstaller", "settings"]) assert.match(menu, new RegExp(`id="${id}"`));
  assert.match(html, /class="account-badge"/);
  assert.match(read("browserfiles.js"), /getElementById\("openFile"\)\.onclick = attempt\(openLibrary\)/);
});
test("the examples stay beside the parts", () => {
  assert.doesNotMatch(read("index.html"), /data-tab="examples"\s+hidden/);
  assert.doesNotMatch(read("pair.html"), /id="testall" hidden/);
});
