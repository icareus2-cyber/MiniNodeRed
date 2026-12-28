const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tipLines } = require("../public/bartips.js");

test("a toolbar button's title: first line in bold, the rest below it", () => {
  assert.deepEqual(tipLines("Save in Microflow\nKept on the PC."), { head: "Save in Microflow", text: "Kept on the PC." });
  assert.deepEqual(tipLines("One line"), { head: "", text: "One line" });
});
test("every toolbar button says what it does and where things go", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  const bar = /<div class="actions">([\s\S]*?)<\/div>/.exec(html)[1];
  for (const b of bar.match(/<button[\s\S]*?>/g)) assert.match(b, /title="[^"]{10,}"/, b);
  assert.match(html, /id="save"[^>]*PC that runs Microflow/);
  assert.match(html, /id="openFile"[^>]*this browser/);
  assert.match(html, /id="export"[^>]*file on this computer/);
});
