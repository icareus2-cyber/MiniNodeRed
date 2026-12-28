const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const js = fs.readFileSync(path.join(__dirname, "../public/splash.js"), "utf8");
// Runs splash.js; true: the introduction shows.
function shows(search, store, hostname = "localhost", went = []) {
  let there = true;
  const el = { classList: { contains: () => false, add() {} }, remove: () => (there = false), focus() {} };
  const document = { getElementById: () => el, addEventListener() {}, removeEventListener() {} };
  const sessionStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
  new Function("document", "location", "sessionStorage", "setTimeout", js)(document, { search, hostname, replace: (u) => went.push(u) }, sessionStorage, () => 0);
  return there;
}
test("the introduction shows once per tab, and not on the way back to a project", () => {
  const tab = {};
  assert.equal(shows("", tab), true);
  assert.equal(shows("", tab), false);
  assert.equal(shows("?flow=abc", {}), false);
});
test("on the website a saved address of the program shows the introduction page first, a refresh does not", () => {
  const at = (search, store) => {
    const went = [];
    shows(search, store, "micrologiclink.com", went);
    return went;
  };
  assert.deepEqual(at("?guest", {}), ["/"]);
  assert.deepEqual(at("?app&guest", {}), ["/"]);
  assert.deepEqual(at("?app", { "mf.intro": "1" }), []);
  assert.deepEqual(at("?brokerBoard=1", {}), []);
  assert.deepEqual(at("?flow=abc", {}), []);
  assert.deepEqual(at("", {}), []); // never a loop
});
