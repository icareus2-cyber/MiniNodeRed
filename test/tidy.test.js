// ⇅ Tidy both sides: the boxes of the program in columns (public/tidy.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { tidyLayout } = require("../public/tidy");
const lay = (list, edges) => {
  const nodes = list.map(([id, dir, rank = 0, near = false], k) => ({ id, dir, rank, near, x: 500 - k * 7, y: 700 - k * 50 }));
  return tidyLayout(nodes, edges.map((e) => ({ from: e.split(">")[0], to: e.split(">")[1] })), { dir: (n) => n.dir, rank: (n) => n.rank, size: () => ({ w: 140, h: 75 }), near: (n) => n.near });
};
const apart = (at) => {
  const all = [...at.values()];
  for (const p of all) assert.ok(p.x >= 30 && p.x <= 1200 && p.y >= 20 && p.y <= 750, JSON.stringify(p));
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= 60 || Math.abs(a.y - b.y) >= 75, `${JSON.stringify(a)} on ${JSON.stringify(b)}`)));
};

test("inputs left, outputs right, by pin, and what is between them between", () => {
  const at = lay([["led", "out", 2], ["code", "", 0], ["b2", "in", 14], ["b1", "in", 1], ["relay", "out", 47]], ["b1>code", "code>led", "b2>relay"]);
  assert.ok(at.get("b1").x === at.get("b2").x && at.get("b1").y < at.get("b2").y);
  assert.ok(at.get("b1").x < at.get("code").x && at.get("code").x < at.get("led").x);
  assert.equal(at.get("led").x, at.get("relay").x);
  assert.ok(at.get("led").y < at.get("relay").y);
  apart(at);
});
test("what stands in front of an output is right before it; a circle ends", () => {
  const at = lay([["t", "in", 1], ["limit", "", 0, true], ["fan", "out", 2], ["a", "in", 3], ["x", ""], ["y", ""], ["z", "out", 4]], ["t>limit", "limit>fan", "a>x", "x>y", "y>x", "y>z"]);
  const cols = [...new Set([...at.values()].map((p) => p.x))].sort((a, b) => a - b);
  assert.equal(at.get("limit").x, cols.at(-2));
  apart(at);
});
test("many boxes stay on the canvas and apart", () => {
  const list = [], edges = [];
  for (let k = 0; k < 14; k++) list.push(["i" + k, "in", k], ["o" + k, "out", k]), edges.push(`i${k}>o${k}`);
  apart(lay(list, edges));
  apart(lay([["only", "in"]], []));
  assert.equal(lay([], []).size, 0);
});
test("columns stand right after the widest box before them, rows close together", () => {
  const nodes = [["a", "in"], ["b", "in"], ["code", ""], ["o1", "out"], ["o2", "out"], ["o3", "out"]].map(([id, dir], k) => ({ id, dir, x: 0, y: k }));
  const wide = { a: 180, b: 200, code: 140, o1: 240 };
  const at = tidyLayout(nodes, [["a", "code"], ["b", "code"], ["code", "o1"], ["code", "o2"], ["code", "o3"]].map(([from, to]) => ({ from, to })), { dir: (n) => n.dir, rank: (n) => n.y, size: (n) => ({ w: wide[n.id] || 140, h: 72 }), near: () => false });
  assert.deepEqual([at.get("a").x, at.get("code").x, at.get("o1").x], [40, 40 + 200 + 52, 40 + 200 + 52 + 140 + 52]);
  assert.equal(at.get("b").y - at.get("a").y, 72 + 14);
  assert.equal(at.get("o3").y - at.get("o2").y, 72 + 14);
  assert.ok(Math.abs(at.get("code").y - at.get("o2").y) <= 72, "the outputs of one box stand around it");
});
test("⤢ See all: as small as needed, never larger than usual", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/app.js"), "utf8");
  const zoomToFit = new Function(`${/function zoomToFit\([\s\S]*?\r?\n\}/.exec(src)[0]}; return zoomToFit;`)();
  assert.equal(zoomToFit([{ x: 40, y: 40, w: 140, h: 72 }], { w: 800, h: 700 }), 1);
  assert.equal(zoomToFit([{ x: 1000, y: 40, w: 176, h: 72 }], { w: 600, h: 700 }), 0.5);
  assert.equal(zoomToFit([{ x: 1000, y: 40, w: 176, h: 72 }], { w: 600, h: 700 }, 0.6), 0.6);
});
