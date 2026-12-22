// The version and date of the last update are written in several places: all the same.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("version and update date agree in the editor, manual, home page, README and package files", () => {
  const { version, license } = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.deepEqual([lock.version, lock.packages[""].version, lock.packages[""].license], [version, version, license]);
  const [, inEditor, date] = /class="version"[^>]*>v([\d.]+) · ([^<]+)</.exec(read("public/index.html"));
  assert.equal(inEditor, version);
  assert.match(read("site/assets/manual/index.html"), new RegExp(`Version ${version} · updated ${date}\\b`));
  assert.match(read("site/worker.js"), new RegExp(`v${version} · updated ${date}\\b`));
  assert.match(read("README.md"), new RegExp(`Version ${version} · updated ${date}\\b`));
});
