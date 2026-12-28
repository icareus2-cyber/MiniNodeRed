// The top bar's Compile button and progress bar (public/app.js buildBar): the button
// counts along only during its own compile, so another compile (a browser upload's)
// cannot leave it at "Compiling 99 %".
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const code = /let buildBarHide = null;\r?\n[\s\S]*?function buildBar\([\s\S]*?\r?\n\}\r?\n/.exec(app)[0];

// Just enough of a page for buildBar().
function page() {
  const make = () => {
    const kids = [];
    const e = {
      kids,
      hidden: true,
      textContent: "",
      style: {},
      attrs: {},
      classes: new Set(),
      classList: { toggle: (c, on) => (on ? e.classes.add(c) : e.classes.delete(c)) },
      setAttribute: (k, v) => (e.attrs[k] = v),
      append: (...c) => kids.push(...c),
      querySelector: (sel) => {
        const find = (n) => (n.tag === sel || ("." + n.cls) === sel ? n : n.kids?.map(find).find(Boolean));
        return kids.map(find).find(Boolean);
      },
    };
    return e;
  };
  const byId = { compile: Object.assign(make(), { textContent: "✓ Compile", disabled: false }) };
  const el = (tag, cls) => Object.assign(make(), { tag, cls });
  const document = { body: { append: (b) => (byId[b.id] = b) } };
  const fmtTime = (s) => `${s} s`;
  const buildBar = new Function("$", "el", "document", "fmtTime", "setTimeout", "clearTimeout", `${code}; return buildBar;`)(
    (id) => byId[id],
    el,
    document,
    fmtTime,
    () => 0,
    () => {},
  );
  return { buildBar, compile: byId.compile, bar: () => byId.buildBar };
}

test("a browser upload's compile leaves the Compile button alone, even at 99 % and done", () => {
  const p = page();
  p.buildBar({ action: "compile", pct: 42, label: "Compiling the sketch", elapsed: 5, left: 9 });
  p.buildBar({ action: "compile", pct: 99, label: "Checking the size", elapsed: 14, left: 0 });
  assert.equal(p.compile.textContent, "✓ Compile");
  p.buildBar({ action: "compile", pct: 100, label: "Compiled", elapsed: 15, left: 0, done: true, ok: true });
  assert.equal(p.compile.textContent, "✓ Compile");
  assert.ok(p.bar().classes.has("finished"));
  assert.match(p.bar().querySelector("span").textContent, /^100 %/);
});

test("the Compile button's own compile counts along, and a stuck label is put back at done", () => {
  const p = page();
  p.compile.disabled = true; // its own click handler runs
  p.buildBar({ action: "compile", pct: 63, label: "Compiling libraries", elapsed: 8, left: 5 });
  assert.equal(p.compile.textContent, "Compiling 63 %");
  // Left at 99 % by an older page or a lost handler: done puts the label back.
  p.compile.disabled = false;
  p.compile.textContent = "Compiling 99 %";
  p.buildBar({ action: "compile", pct: 100, label: "Compiled", elapsed: 15, left: 0, done: true, ok: true });
  assert.equal(p.compile.textContent, "✓ Compile");
});

test("a browser upload moves the top bar too: steps, %, then the result", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8").replace(/\r\n/g, "\n");
  const uploadTopBar = new Function(`${/function uploadTopBar\([\s\S]*?\n\}\n/.exec(src)[0]}; return uploadTopBar;`)();
  let t = 1000;
  const p = page();
  let tick = null;
  const top = uploadTopBar(p.buildBar, () => t, (fn) => ((tick = fn), () => (tick = null)));
  p.buildBar({ action: "compile", pct: 100, label: "Compiled", elapsed: 15, left: 0, done: true, ok: true });
  top.stage("Compiling on the server…");
  assert.match(p.bar().querySelector("b").textContent, /^Compile/);
  top.progress(0);
  top.stage("Connecting to the chip (460800 baud)…");
  assert.equal(p.bar().querySelector("b").textContent, "Upload · Connecting to the chip (460800 baud)");
  assert.equal(p.bar().querySelector(".build-bar-fill").style.width, "0%");
  assert.ok(!p.bar().classes.has("finished"));
  // A step without a %: a moving bar with its own seconds, not "0 % · estimating".
  assert.ok(p.bar().classes.has("waiting"));
  assert.equal(p.bar().querySelector("span").textContent, "0 s");
  t += 4000;
  tick();
  assert.equal(p.bar().querySelector("span").textContent, "4 s");
  top.progress(1);
  assert.ok(!p.bar().classes.has("waiting"));
  assert.equal(tick, null, "the seconds of the step before stopped");
  t += 10000;
  top.progress(50);
  assert.equal(p.bar().querySelector(".build-bar-fill").style.width, "50%");
  assert.equal(p.bar().querySelector("span").textContent, "50 % · 10 s · about 10 s left");
  top.end(true);
  assert.ok(p.bar().classes.has("finished"));
  assert.match(p.bar().querySelector("b").textContent, /Uploaded/);
  top.end(false);
  assert.ok(!p.bar().classes.has("failed"), "uploaded stays uploaded");
  const bad = uploadTopBar(p.buildBar, () => t);
  bad.stage("Uploading to the board…");
  bad.progress(30);
  bad.end(false);
  assert.ok(p.bar().classes.has("failed"));
  assert.match(p.bar().querySelector("span").textContent, /^30 %/);
});
