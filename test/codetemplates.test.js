// Ready-made C/C++ templates (public/codetemplates.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("../lib/flow");
const { CppNode } = require("../lib/cppsim");

const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
// The templates, filled in for a node with these inputs and outputs (type: an input's).
const load = (ins, outs, types = {}) =>
  new Function(
    "codeWires", "varTypeOf",
    `${source}; return { CODE_TEMPLATES, fillCodeTemplate, templateOf, followTemplate };`,
  )(() => ({ ins, outs }), (m) => types[m.name] || "double");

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
      // Files templates: the board has an SD card (lib/sdfw.js).
      const parts = t.group === "FILES" ? [{ id: "sd", type: "sdcard", name: "SD card", pins: { cs: 5, sck: 18, miso: 19, mosi: 23 }, config: { bus: "spi" } }] : undefined;
      build({ name: "t", nodes, edges, parts }, { board: "esp32", ssid: "n", host: "broker.local" });
    }
  }
});

test("JSON every 1 s: a second between messages, arrays, the inputs, and the output by name", () => {
  const ins = [{ id: "i", name: "TEMP", label: "Temp" }];
  const { CODE_TEMPLATES, fillCodeTemplate } = load(ins, [{ id: "d", name: "LOG", label: "Log" }]);
  const c = fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === "jsonEvery"), { id: "c" });
  assert.match(c.loop, /^if \(every\(1000\)\)/);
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
    const { vars, loop } = examplesFor(ins, outs);
    assert.match(vars, /^Json json;/);
    for (const line of loop.split("\n")) assert.match(line, /^\s*(\/\/|\/\*.*\*\/$)/, "nothing runs by itself");
    const code = loop.replace(/^ *\/\/ ?/gm, ""); // the // removed, as the user does
    assert.match(code, /if \(every\(1000\)\)/);
    assert.match(code, /int readings\[\][\s\S]*json = Json\(\);[\s\S]*json\.add\("readings", readings\);/);
    assert.ok(code.includes(sent), sent);
    if (ins.length) assert.ok(code.includes('json.add("TEMP", TEMP);'));
    const c = { id: "c", type: "arduino", name: "CODE", label: "Code", config: { vars, setup: "", message: "", loop: code } };
    // Run twice, a second apart: the second message has each field once.
    const got = [];
    let now = 1000;
    const sim = new CppNode({
      code: c.config, clock: () => now, send: (x) => got.push(x),
      inputs: ins.map((m) => ({ name: m.name, type: "double" })), outputs: outs.map((m) => m.name),
    });
    now += 1000;
    sim.loop();
    now += 1000;
    sim.loop();
    const json = got.filter((x) => String(x).startsWith("{"));
    assert.equal(json.length, 2);
    assert.equal(json[1].split('"device"').length, 2);
    const edges = [...ins.map((m) => ({ from: m.id, to: "c" })), ...outs.map((m) => ({ from: "c", to: m.id }))];
    build({ name: "t", nodes: [...ins, c, ...outs], edges }, { board: "esp32", ssid: "n", host: "broker.local" });
  }
  // A wired node called json keeps its name.
  const clash = examplesFor([{ ...temp, name: "json" }], [log]);
  assert.match(clash.vars, /^Json jsonOut;/);
  assert.match(clash.loop, /jsonOut = Json\(\);[\s\S]*jsonOut\.add\("json", json\);[\s\S]*LOG = jsonOut;/);
  // Only an on / off or number output wired: it gets its value, not JSON.
  assert.doesNotMatch(examplesFor([temp], [limit]).loop, /Json/);
});

// ── Every template with every kind of input, and 0, 1 or 2 outputs ──
const INPUTS = [[], ["double"], ["int", "int"], ["bool", "bool"], ["String", "String"], ["String", "double"]];
const PAYLOAD = { double: "2.5", int: "7", bool: "true", String: "text" };
// One flow with all templates, each wired to these inputs and outputs of its own.
function allTemplates(types, count, language) {
  const ins = types.map((t, k) => ({ id: "i" + k, type: "inject", name: "IN_" + k, label: "In " + k + "\\", config: { payload: PAYLOAD[t], interval: 0 } }));
  const outs = Array.from({ length: count }, (_, k) => ({ id: "o" + k, type: "debug", name: "OUT_" + k, label: "Out " + k, config: {} }));
  const t = load(ins, outs, Object.fromEntries(ins.map((m, k) => [m.name, types[k]])));
  const nodes = t.CODE_TEMPLATES.map((x) => ({ id: x.key, type: "arduino", label: x.short, config: t.fillCodeTemplate(x, {}) }));
  const edges = nodes.flatMap((n) => [...ins.map((m) => ({ from: m.id, to: n.id })), ...outs.map((m) => ({ from: n.id, to: m.id }))]);
  return { name: "t", language, nodes: [...ins, ...nodes, ...outs], edges };
}
test("every template runs in the simulation with every type of input", () => {
  for (const types of INPUTS)
    for (const count of [0, 1, 2])
      for (const n of allTemplates(types, count).nodes.filter((m) => m.type === "arduino")) {
        const who = `${n.id}, inputs ${types}, ${count} outputs`;
        let now = 0;
        const inputs = types.map((type, k) => ({ name: "IN_" + k, type }));
        const outputs = Array.from({ length: count }, (_, k) => "OUT_" + k);
        assert.doesNotThrow(() => {
          const c = new CppNode({ code: n.config, inputs, outputs, clock: () => now, send() {}, files: new Map() });
          c.setup();
          for (const [k, value] of [[0, "0"], [1 % (types.length || 1), "1"], [0, "21.5"], [0, "0"]]) {
            now += 11000;
            c.message(value, types.length ? "IN_" + k : "");
            c.loop();
          }
        }, who);
      }
});
test("a template from the library follows its wires, until its code is edited", () => {
  const a = { id: "a", name: "A1", label: "Room" }, b = { id: "b", name: "B1", label: "Garden" }, d = { id: "d", name: "LOG", label: "Log" };
  const library = load([], []);
  const diff = library.CODE_TEMPLATES.find((t) => t.key === "diff");
  const n = { config: library.fillCodeTemplate(diff, null) };
  assert.equal(load([a], []).followTemplate(n), true);
  assert.match(n.config.message, /send\(A1 - 0 /);
  load([a, b], [d], { B1: "String" }).followTemplate(n);
  assert.equal(n.config.message, "LOG = A1 - B1.toFloat();");
  load([a], []).followTemplate(n); // wires removed again
  assert.match(n.config.message, /send\(A1 - 0 /);
  for (const t of library.CODE_TEMPLATES)
    assert.equal(library.templateOf({ config: load([a, b], [d]).fillCodeTemplate(t, {}) })?.key, t.key);
  n.config.message += "\nsend(1);";
  const mine = structuredClone(n.config);
  assert.equal(load([a, b], [d]).followTemplate(n), false);
  assert.deepEqual(n.config, mine, "edited code stays");
});
test("JSON → value sends one field, and nothing without it", () => {
  const { CODE_TEMPLATES, fillCodeTemplate } = load([], []);
  const code = fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === "jsonValue"), null);
  const sent = [];
  const n = new CppNode({ code, send: (x) => sent.push(x) });
  for (const v of ['{"sum":true}', '{"a":1,"sum":false}', '{"sum":21.5}', '{"sum":"on"}', '{"other":1}', "hello", "1"]) n.message(v);
  assert.deepEqual(sent, ["true", "false", "21.5", "on"]);
});
const cli = process.env.ARDUINO_CLI;
for (const language of ["arduino", "nodered"])
  test(`all templates compile for the ESP32 (${language})`, { skip: !cli && "set ARDUINO_CLI to compile", timeout: 900000 }, () => {
    const os = require("node:os");
    const { spawnSync } = require("node:child_process");
    for (const types of INPUTS) {
      const fw = build(allTemplates(types, types.length, language), { board: "esp32", ssid: "n", password: "p", host: "broker.local" });
      const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mf-")), "microflow");
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "microflow.ino"), fw.source);
      const run = spawnSync(cli, ["compile", "--fqbn", fw.fqbn, dir], { encoding: "utf8", maxBuffer: 1 << 24 });
      fs.rmSync(path.dirname(dir), { recursive: true, force: true });
      assert.equal(run.status, 0, `inputs ${types}: ${(run.stdout + run.stderr).slice(-3000)}`);
    }
  });
