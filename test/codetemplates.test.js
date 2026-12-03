// Ready-made C/C++ templates (public/codetemplates.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("../lib/flow");

const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
// The templates, filled in for a node with these inputs and outputs.
const load = (ins, outs) =>
  new Function(
    "flow", "upstreamOf", "varTypeOf",
    `${source}; return { CODE_TEMPLATES, fillCodeTemplate };`,
  )({ edges: outs.map((o) => ({ from: "c", to: o.id })), nodes: outs }, () => ins, () => "double");

test("every template passes the C/C++ node's checks, wired or not", () => {
  const inject = { id: "i", type: "inject", name: "TEMP", label: "Temp", config: { payload: "2.5", interval: 0 } };
  const debug = { id: "d", type: "debug", name: "LOG", label: "Log", config: {} };
  for (const wired of [false, true]) {
    const { CODE_TEMPLATES, fillCodeTemplate } = load(wired ? [inject] : [], wired ? [debug] : []);
    for (const t of CODE_TEMPLATES) {
      const config = fillCodeTemplate(t, { id: "c" });
      assert.doesNotMatch(Object.values(config).join(""), /\{(OUT2?|IN2?|ADDINS)\}/, t.key);
      const nodes = [inject, { id: "c", type: "arduino", name: "CODE", label: t.short, config }, debug];
      const edges = wired ? [{ from: "i", to: "c" }, { from: "c", to: "d" }] : [];
      build({ name: "t", nodes, edges }, { board: "esp32", ssid: "n", host: "broker.local" });
    }
  }
});

test("JSON every 1 s: a second between messages, arrays, the inputs, and the output by name", () => {
  const ins = [{ id: "i", name: "TEMP", label: "Temp" }];
  const { CODE_TEMPLATES, fillCodeTemplate } = load(ins, [{ id: "d", name: "LOG", label: "Log" }]);
  const c = fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === "jsonEvery"), { id: "c" });
  assert.match(c.vars, /PERIOD = 1000;/);
  assert.match(c.loop, /json\.add\("readings", readings\);/);
  assert.match(c.loop, /json\.add\("TEMP", TEMP\);/);
  assert.match(c.loop, /LOG = json;/);
  assert.equal(c.message, "");
});

// The examples a fresh C/C++ page gets (codeExamples in public/app.js).
const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
const examplesFor = (ins, outs) => {
  const from = app.indexOf("const CODE_JSON_OUT");
  const to = app.indexOf("function codePageText(n)");
  assert.ok(from > 0 && to > from);
  return new Function(
    "codeWires", "codeScreen", "codeDevice", "codeCameraCode", "pinNodeSignal",
    `${app.slice(from, to)}; return codeExamples({});`,
  )(() => ({ ins, outs }), () => null, () => ({ sample: "1" }), () => [], () => null);
};
test("a fresh C/C++ page has a JSON variable and a 1 s timer in loop(), all commented out", () => {
  const temp = { id: "i", type: "inject", name: "TEMP", label: "Temp", config: { payload: "2.5", interval: 0 } };
  const log = { id: "d", type: "debug", name: "LOG", label: "Log", config: {} };
  const limit = { id: "t", type: "threshold", name: "LIMIT", label: "Limit", config: { value: 5 } };
  for (const [ins, outs, sent] of [
    [[], [], "send(json);"],
    [[temp], [log], "LOG = json;"],
    [[temp], [log, limit], "LIMIT = TEMP;"],
  ]) {
    const { loop } = examplesFor(ins, outs);
    for (const line of loop.split("\n")) assert.match(line, /^\s*(\/\/|\/\*.*\*\/$)/, "nothing runs by itself");
    const code = loop.replace(/^ *\/\/ ?/gm, ""); // the // removed, as the user does
    assert.match(code, /millis\(\) - last >= 1000/);
    assert.match(code, /int readings\[\][\s\S]*Json json;[\s\S]*json\.add\("readings", readings\);/);
    assert.ok(code.includes(sent), sent);
    if (ins.length) assert.ok(code.includes('json.add("TEMP", TEMP);'));
    const c = { id: "c", type: "arduino", name: "CODE", label: "Code", config: { vars: "", setup: "", message: "", loop: code } };
    const edges = [...ins.map((m) => ({ from: m.id, to: "c" })), ...outs.map((m) => ({ from: "c", to: m.id }))];
    build({ name: "t", nodes: [...ins, c, ...outs], edges }, { board: "esp32", ssid: "n", host: "broker.local" });
  }
  // Only an on / off or number output wired: it gets its value, not JSON.
  assert.doesNotMatch(examplesFor([temp], [limit]).loop, /Json/);
});

