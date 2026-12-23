const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const js = fs.readFileSync(path.join(__dirname, "../public/splash.js"), "utf8");
// Runs splash.js; true: the introduction shows.
function shows(search, store) {
  let there = true;
  const el = { classList: { contains: () => false, add() {} }, remove: () => (there = false), focus() {} };
  const document = { getElementById: () => el, addEventListener() {}, removeEventListener() {} };
  const sessionStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
  new Function("document", "location", "sessionStorage", "setTimeout", js)(document, { search }, sessionStorage, () => 0);
  return there;
}
test("the introduction shows once per tab, and not on the way back to a project", () => {
  const tab = {};
  assert.equal(shows("", tab), true);
  assert.equal(shows("", tab), false);
  assert.equal(shows("?flow=abc", {}), false);
});
