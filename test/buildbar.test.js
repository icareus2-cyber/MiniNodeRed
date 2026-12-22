// The top bar's Compile button and progress bar (public/app.js buildBar): the button
// counts along only during its own compile, so another compile (a browser upload's)
// cannot leave it at "Compiling 99 %".
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const code = /let buildBarHide = null;\r?\nfunction buildBar\([\s\S]*?\r?\n\}\r?\n/.exec(app)[0];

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

test("split view: drawing the other screen leaves the Peripheral devices pane on the edited chip", () => {
  // render() draws the other screen by rendering its chip for a moment (splitview.js
  // drawView, splitDrawing = true); the pane and board drawing must not follow it, or a
  // part added to the chip being edited seems not to appear.
  const render = /\nfunction render\(\) \{[\s\S]*?\r?\n\}\r?\n/.exec(app)[0];
  assert.match(render, /if \(!splitDrawing\) \{\s*\r?\n\s*if \(typeof renderPeripherals === "function"\) renderPeripherals\(\);/);
  assert.match(render, /if \(!splitDrawing\) \{[\s\S]*refreshBoardView\(\);[\s\S]*\}\s*\r?\n\s*if \(typeof renderSplit === "function"\) renderSplit\(\);/);
  const split = fs.readFileSync(path.join(__dirname, "../public/splitview.js"), "utf8");
  assert.match(split, /splitDrawing = true;[\s\S]*currentChip = split\.chip;[\s\S]*render\(\);/);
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
  const top = uploadTopBar(p.buildBar, () => t);
  p.buildBar({ action: "compile", pct: 100, label: "Compiled", elapsed: 15, left: 0, done: true, ok: true });
  top.stage("Compiling on the server…");
  assert.match(p.bar().querySelector("b").textContent, /^Compile/);
  top.progress(0);
  top.stage("Connecting to the chip (460800 baud)…");
  assert.equal(p.bar().querySelector("b").textContent, "Upload · Connecting to the chip (460800 baud)");
  assert.equal(p.bar().querySelector(".build-bar-fill").style.width, "0%");
  assert.ok(!p.bar().classes.has("finished"));
  top.progress(1);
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
