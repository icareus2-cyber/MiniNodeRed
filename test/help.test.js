// The help page (public/help.html, public/help/help.js) and the ways into it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const at = (f) => path.join(__dirname, "..", f);
const read = (f) => fs.readFileSync(at(f), "utf8");
const { HELP } = require("../public/help/help.js");

test("every text is there in both languages, and every picture exists", () => {
  const pics = [];
  const check = (x, where) => {
    if (Array.isArray(x) && x.length === 2 && x.every((t) => typeof t === "string")) return assert.ok(x[0].trim() && x[1].trim(), where);
    if (Array.isArray(x)) x.forEach((y) => check(y, where));
  };
  for (const [id, title, parts] of HELP) {
    check(title, id);
    for (const [kind, ...rest] of parts) {
      if (kind === "pic") pics.push(rest[0]), check(rest[1], id);
      else if (kind === "two") for (const [name, text] of rest[0]) pics.push(name), check(text, id);
      else check(rest, id);
    }
  }
  assert.ok(pics.length >= 9);
  for (const p of pics) assert.ok(fs.existsSync(at(`public/help/${p}.png`)), p);
});
test("each tab of Remote control and the control panels open their own part of the help", () => {
  const ids = HELP.map(([id]) => id);
  for (const id of ["robot", "garage", "direct", "phones", "more", "panels"]) assert.ok(ids.includes(id), id);
  assert.match(read("public/robot.html"), /id="help" data-help href="\/help\.html"/);
  assert.match(read("public/remote.js"), /dataset\.part = page/);
  assert.match(read("public/control.html"), /data-help href="\/help\.html#panels"/);
  for (const f of ["public/robot.html", "public/control.html"]) assert.match(read(f), /src="\/help\/float\.js/);
});
test("the examples the help names are the ones with these numbers", () => {
  const n = JSON.parse(read("examples/numbers.json"));
  assert.deepEqual([n["ttgo-robot"], n["ttgo-robot-mqtt"], n["ttgo-garage-door"], n["ttgo-robot-direct"]], [79, 80, 81, 83]);
});
test("the kinds of connection: both languages, a page or “not ready yet”, and links that exist", () => {
  const { WAYS, WAY_WORDS } = require("../public/help/ways.js"), { INSTALLS } = require("../public/help/install.js");
  const pair = (t, where) => assert.ok(Array.isArray(t) && t.length === 2 && t.every((x) => typeof x === "string"), where);
  Object.values(WAY_WORDS).forEach((t) => pair(t, t[0]));
  assert.equal(new Set(WAYS.map((w) => w.id)).size, 6);
  for (const w of WAYS) {
    for (const t of [w.name, w.says, w.gpio, w.good, w.limits, ...w.steps, ...w.links.map((l) => l[2])]) pair(t, w.id);
    if (w.soon) pair(w.soon, w.id);
    for (const [from, to] of w.links) assert.ok(w.nodes[from] && w.nodes[to], w.id);
    assert.equal(w.steps.length, w.links.filter((l) => l[3]).length, w.id + ": one step for each number in the picture");
    assert.equal(!!w.open, w.ready, w.id);
    if (w.open) assert.match(w.open, /^\/robot\.html\?(page=(phones|direct|garage)(&way=mqtt)?|way=(mqtt|ble))$/);
    for (const id of w.install || []) assert.ok(INSTALLS.some((x) => x.id === id), id);
    assert.equal(!!w.install?.length, w.ready, w.id);
  }
  assert.match(read("public/help.html"), /help\/install\.js[^]*help\/ways\.js[^]*help\/help\.js/);
});
test("the Chinese of the help is standard written Chinese, not spoken Cantonese", () => {
  for (const f of ["public/help/help.js", "public/help/ways.js", "public/help/install.js", "public/help.html"]) {
    const found = read(f).split("\n").filter((l) => /[嘅咗唔喺嘢啲佢嚟冇俾畀睇揸撳咪乜嗰哋噉咁㩒郁揀瞓攞嗌埋諗搵]|係咪|邊[個部種樣度]|點[樣做算]|而家|仲[有可]/.test(l));
    assert.deepEqual(found, [], f);
  }
});
test("the installer: every step says what to do and what you should see, in both languages, with the pins of the programs", () => {
  const { INSTALLS, WORDS } = require("../public/help/install.js"), W = require("../public/help/ways.js").WAYS;
  const n = JSON.parse(read("examples/numbers.json"));
  const pair = (t, where) => assert.ok(Array.isArray(t) && t.length === 2 && t.every((x) => typeof x === "string" && x.trim()), where);
  Object.values(WORDS).forEach((t) => pair(t, t[0]));
  assert.deepEqual(HELP.slice(0, 3).map(([id]) => id), ["choose", "install", "trouble"], "installing comes first");
  assert.deepEqual(W.flatMap((w) => w.install || []).sort(), INSTALLS.map((x) => x.id).sort(), "each one is offered on a card");
  for (const x of INSTALLS) {
    [x.name, x.way, ...x.need].forEach((t) => pair(t, x.id));
    const pins = new Set();
    if (x.ex) {
      const file = Object.keys(n).find((k) => n[k] === x.ex);
      for (const node of JSON.parse(read(`examples/${file}.json`)).flow.nodes) if (Number.isInteger(node.config.pin)) pins.add(`GPIO ${node.config.pin}`);
    }
    for (const s of x.steps) {
      [s.t, s.see, ...s.do, ...(s.help ? [s.help] : []), ...(s.warn ? [s.warn] : [])].forEach((t) => pair(t, x.id));
      assert.ok(s.do.length);
      for (const p of [s.pic, s.small]) if (p) assert.ok(fs.existsSync(at(`public/help/${p}.png`)), p);
      for (const [name, wires, note] of s.wires || []) {
        pair(name, x.id), pair(note, x.id);
        for (const [pin] of wires) assert.ok(/^(5V|3V3|GND)$/.test(pin) || pins.has(pin), `${x.id}: ${pin}`);
      }
    }
  }
  // A real door only after its own key.
  for (const x of INSTALLS.filter((k) => k.id.startsWith("door"))) {
    const step = (t) => x.steps.findIndex((s) => s.t[0] === t);
    assert.ok(step("Set your own key") < step("Wire it") && step("Wire it") < step("First time with the real door"), x.id);
  }
});
