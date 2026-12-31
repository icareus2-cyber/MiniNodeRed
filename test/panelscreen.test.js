// The control panel's screen: a computer or a phone held upright (public/control/control.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const at = (f) => path.join(__dirname, "..", f);
const js = fs.readFileSync(at("public/control/control.js"), "utf8");
const W = require("../public/control/widgets.js");
const cut = (from, to) => js.slice(js.indexOf(from), js.indexOf(to, js.indexOf(from)));
const { SCREENS, stack } = new Function("SNAP", cut("const SCREENS", "const blank") + cut("function stack", "// ── Panel settings") + "return { SCREENS, stack };")(10);

test("the kinds stack() narrows exist", () => {
  const kinds = JSON.parse(js.match(/<= 260 && (\[[^\]]+\])/)[1]);
  for (const k of kinds) assert.ok(W.TYPES[k], k);
});
test("every ready-made panel fits a phone: nothing outside, nothing on top of another", () => {
  assert.ok(SCREENS.phone.h > SCREENS.phone.w);
  for (const f of fs.readdirSync(at("examples/panels"))) {
    const p = JSON.parse(fs.readFileSync(at("examples/panels/" + f), "utf8")).panel;
    const kept = p.widgets.filter((w) => !["frame", "pipe"].includes(w.type)).length;
    stack(p);
    assert.equal(p.widgets.length, kept, f);
    for (const a of p.widgets) {
      assert.ok(a.x >= 0 && a.x + a.w <= p.size.w && a.y + a.h <= p.size.h, `${f} ${a.id}`);
      for (const b of p.widgets) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${f}: ${a.id} on ${b.id}`);
    }
  }
});
test("the ready-made designs: eleven for a phone, five for a computer, kept by the server as they are, nothing outside or overlapping", () => {
  const { DESIGNS, WIDE, widgetsOf } = require("../public/control/phonedesigns.js");
  const { checkPanel } = require("../lib/controlpanel.js");
  assert.equal(DESIGNS.length, 11);
  assert.equal(new Set(DESIGNS.map((d) => d.id)).size, 11);
  assert.equal(WIDE.length, 5);
  assert.equal(new Set(WIDE.map((d) => d.id)).size, 5);
  for (const d of [...DESIGNS, ...WIDE]) {
    const size = WIDE.includes(d) ? SCREENS.wide : SCREENS.phone;
    const widgets = widgetsOf(d);
    if (checkPanel) {
      const out = checkPanel({ name: d.name, size, look: "cards", background: { color: d.color }, widgets });
      assert.equal(out.look, "cards");
      assert.equal(out.background.color, d.color);
      assert.deepEqual(out.widgets.map((w) => [w.id, w.label, w.read?.topic, w.write?.topic]), widgets.map((w) => [w.id, w.label, w.read?.topic, w.write?.topic]));
    }
    for (const w of widgets) {
      assert.ok(W.TYPES[w.type], w.type);
      for (const k of Object.keys(w.props)) assert.ok(W.TYPES[w.type].props.some((x) => x.key === k), `${w.id} ${k}`);
      assert.ok(w.x >= 0 && w.y >= 0 && w.x + w.w <= size.w && w.y + w.h <= size.h, w.id);
      for (const b of widgets) if (b !== w) assert.ok(w.x + w.w <= b.x || b.x + b.w <= w.x || w.y + w.h <= b.y || b.y + b.h <= w.y, `${w.id} on ${b.id}`);
    }
  }
});
test("a panel keeps the drawing for the other screen; phones do not get it", () => {
  const { checkPanel } = require("../lib/controlpanel");
  const w = (x) => ({ id: "a1", type: "text", label: "Hi", x, y: 10, w: 200, h: 40 });
  const p = checkPanel({ name: "P", size: { w: 1280, h: 720 }, widgets: [w(900)], other: { size: { w: 400, h: 720 }, widgets: [w(10)], other: { size: { w: 500, h: 500 } }, name: "x" } });
  assert.deepEqual([p.widgets[0].x, p.other.widgets[0].x, p.other.size.w], [900, 10, 400]);
  assert.deepEqual(Object.keys(p.other).sort(), ["background", "size", "widgets"]);
  assert.throws(() => checkPanel({ name: "P", widgets: [], other: { widgets: [{ type: "nonsense" }] } }));
});
