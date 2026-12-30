// A box with a long title grows to the right rather than down (fitBoxes in public/app.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/app.js"), "utf8");
const boxWidth = new Function(`const BOX_WIDEST = 260;${/function boxWidth\([\s\S]*?\r?\n\}/.exec(src)[0]}; return boxWidth;`)();
test("a box grows as far as its title needs and the box beside it leaves room", () => {
  const n = { x: 40, y: 100 };
  assert.equal(boxWidth(n, [n], 140, 220), 220);
  assert.equal(boxWidth(n, [n], 140, 400), 260, "at most");
  assert.equal(boxWidth(n, [n, { x: 230, y: 120 }], 140, 220), 156, "a box beside it");
  assert.equal(boxWidth(n, [n, { x: 200, y: 120 }], 140, 220), 140, "never narrower than before");
  assert.equal(boxWidth(n, [n, { x: 230, y: 300 }], 140, 220), 220, "one further down is not in the way");
});
