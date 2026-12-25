// What can be added to a part: a timer, a counter, a limit … (public/extras.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EXTRAS, extraSettings, extraSet } = require("../public/extras");
const { catalog } = require("../lib/nodes");
const { validate } = require("../lib/flow");
const { CppNode } = require("../lib/cppsim");
const { progOf } = require("../lib/progfw");
const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
const { CODE_TEMPLATES, fillCodeTemplate } = new Function("codeWires", "varTypeOf", `${source}; return { CODE_TEMPLATES, fillCodeTemplate };`)(() => ({ ins: [], outs: [] }), () => "double");
const codeOf = (key) => fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === key), null);

test("every choice names a box or a template there is, for a kind of value, with a label", () => {
  const types = catalog();
  for (const x of EXTRAS) {
    assert.ok(x.own || (x.node ? types[x.node] : CODE_TEMPLATES.some((t) => t.key === x.code)), x.id);
    for (const dir of ["in", "out"]) if (x[dir].length) assert.ok(x.label[dir]?.length > 5, x.id);
    if (x.config) for (const k of Object.keys(x.config)) assert.ok(types[x.node].fields.some((f) => f.key === k), k);
  }
  for (const kind of ["digital", "number", "text"]) for (const dir of ["in", "out"]) assert.ok(EXTRAS.some((x) => x[dir].includes(kind)), dir + kind);
});

test("settings are read from the code and written back", () => {
  const c = codeOf("onDelay");
  const [time] = extraSettings(c);
  assert.deepEqual([time.label, time.value], ["Time (ms)", "1000"]);
  assert.match(extraSet(c, time, "3000"), /startTimer\("delay", 3000\)/);
  for (const bad of ["", "x", "-5", "1); evil(", "1.5"]) assert.equal(extraSet(c, time, bad), null, bad);
  const h = codeOf("hysteresis");
  const s = extraSettings(h);
  assert.deepEqual(s.map((x) => [x.label, x.value]), [["switch on above this", "30.0"], ["switch off below this", "28.0"]]);
  assert.match(extraSet(h, s[1], "20.5"), /float offBelow = 20\.5; \/\/ switch off below/);
  const w = codeOf("compare");
  const [word] = extraSettings(w);
  assert.match(extraSet(w, word, "撳 it"), /String wanted = "撳 it";/);
  assert.equal(extraSet(w, word, 'a"; bad'), null);
});

test("after a button to GND (pressed = 0) a press counts as on", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/extras.js"), "utf8");
  assert.ok(src.includes('"bool now = !$1; // pressed = 0"'));
  const c = codeOf("onDelay");
  c.message = c.message.replace(/^bool now = (.+);$/m, "bool now = !$1; // pressed = 0");
  let now = 0;
  const out = [];
  const n = new CppNode({ code: c, clock: () => now, began: 0, send: (x) => out.push(x) });
  const at = (ms) => ((now = ms), n.loop());
  n.message("1"); // let go
  at(2000);
  n.message("0"); // pressed …
  at(2900);
  assert.deepEqual(out, []);
  at(3100); // … for a second
  n.message("1");
  assert.deepEqual(out, ["1", "0"]);
});

test("the mark stays while the part's box is there, and is not part of the program", () => {
  const flow = (extra) => ({ name: "t", nodes: [{ id: "a", type: "inject", config: {} }, { id: "b", type: "timer", config: {}, ...(extra ? { extra } : {}) }], edges: [{ from: "a", to: "b" }] });
  assert.equal(validate(flow("a")).nodes[1].extra, "a");
  assert.ok(!("extra" in validate(flow("gone")).nodes[1]) && !("extra" in validate(flow("b")).nodes[1]));
  assert.equal(progOf(validate(flow("a"))).hash, progOf(validate(flow())).hash);
});

test("several values go in one message and come out one by one (I2C, MQTT …)", () => {
  const run = (code) => {
    const out = [];
    const inputs = ["TEMP", "HUM", "I2C", ...Array.from({ length: 12 }, (_, i) => "N" + i)].map((name) => ({ name, type: "String" }));
    return { n: new CppNode({ code, inputs, clock: () => 0, began: 0, send: (x) => out.push(String(x)) }), out };
  };
  const pack = run(codeOf("packAll"));
  pack.n.message("21.5", "TEMP");
  pack.n.message("48", "HUM");
  pack.n.message("22", "TEMP");
  assert.deepEqual(JSON.parse(pack.out.at(-1)), { TEMP: "22", HUM: "48" });
  for (let i = 0; i < 12; i++) pack.n.message("1", "N" + i); // more than fit: the first 8 stay
  assert.equal(Object.keys(JSON.parse(pack.out.at(-1))).length, 8);
  const j = codeOf("jsonValue");
  j.vars = extraSet(j, extraSettings(j)[0], "HUM");
  const one = run(j);
  one.n.message(pack.out[2], "I2C");
  assert.deepEqual(one.out, ["48"]);
  const l = codeOf("listValue");
  const [which] = extraSettings(l);
  assert.equal(which.value, "1");
  for (const [k, want] of [["1", ["21.50"]], ["2", ["48.00"]], ["3", []]]) {
    const r = run(extraSet(l, which, k) ? { ...l, vars: extraSet(l, which, k) } : l);
    r.n.message("21.50, 48.00", "I2C");
    assert.deepEqual(r.out, want, k);
  }
});

test("what is chosen at a part is not in the FUNCTIONS list", () => {
  for (const key of ["i2cSend", "i2cParse", "packAll", "listValue"]) assert.equal(CODE_TEMPLATES.find((t) => t.key === key).listed, false, key);
  assert.match(source, /if \(t\.listed === false\) continue;/);
});

test("turned round: pressed (0) sends 1, let go sends 0", () => {
  const out = [];
  const n = new CppNode({ code: codeOf("invert"), clock: () => 0, began: 0, send: (x) => out.push(String(x)) });
  n.message("0");
  n.message("1");
  assert.deepEqual(out, ["1", "0"]);
});
