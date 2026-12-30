// The debug simulation ("sim on" / "sim off" over serial) is in every Debug build, for
// every node, and off until asked for; Release builds have none of it (lib/emufw.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build } = require("../lib/flow");
const { catalog } = require("../lib/nodes");
const boards = require("../lib/boards");

// The part of a project that runs on one chip (public/app.js chipFlow).
function chipFlows(flow) {
  if (!flow.chips?.length) return [{ flow, board: null }];
  return flow.chips.map((c, k) => {
    const tabs = flow.tabs.filter((t) => (t.chip || flow.chips[0].id) === c.id);
    const ids = new Set(tabs.map((t) => t.id));
    const nodes = flow.nodes.filter((n) => ids.has(n.tab || flow.tabs[0].id));
    const on = new Set(nodes.map((n) => n.id));
    return {
      board: c.board,
      flow: { ...flow, chips: undefined, tabs, nodes, edges: flow.edges.filter((e) => on.has(e.from) && on.has(e.to)), parts: (flow.parts || []).filter((p) => (p.chip ? p.chip === c.id : k === 0)) },
    };
  });
}
const base = { ssid: "net", password: "p", host: "broker.local" };

// What every Debug build must have. Returns the node functions without a report.
function check(source, where) {
  assert.match(source, /if \(cmd == "sim"\)/, where);
  assert.match(source, /bool mfEmuLive = false;/, `${where}: off after a reset`);
  assert.match(source, /if \(!mfEmuLive\) return; \/\/ simulation off/, where);
  // Nothing in setup() or loop() switches it on.
  assert.equal(source.match(/mfEmuLive = true/g).length, 2, `${where}: only the sim and emu commands`);
  // Every pin read of the flow goes through the wrappers (left: the wrappers, the
  // terminal's own "gpio read" / "adc" / "i2c scan", the look for I2C parts at start-up, the USB test log, an e-paper display's BUSY wire, and the Serial I/O
  // jumper, which no node can use).
  const raw = source.split("\n").filter((l) => /(?<![\w])(digitalRead|analogRead)\(/.test(l) && !/^\s*return pin < |return String\("(GPIO|ADC) "\)|\[pins\]|MF_I2C_PINS\[i\]|\((sda|scl)\) == LOW\) return "[12]";| low = digitalRead\(19\) == LOW;|digitalRead\(busy\) == (LOW|HIGH)/.test(l) && !/^\s*\/\//.test(l));
  assert.deepEqual(raw, [], `${where}: reads a pin past the simulation`);
  const ids = /MF_TRACE_IDS\[\] = \{ (.*) \};/.exec(source)[1].split(", ").map((x) => JSON.parse(x));
  return ids.filter((id, i) => id && !source.includes(`mfTrace(${i}, `));
}

const dir = path.join(__dirname, "../examples");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "numbers.json");
test("every example: the simulation is in the Debug build, for every node, off by default; not in Release", () => {
  let built = 0;
  const skipped = [];
  for (const f of files) {
    const ex = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    if (!ex.flow) continue;
    for (const c of chipFlows(ex.flow)) {
      const s = { ...base, ...(ex.settings || {}), board: c.board || ex.board || ex.flow.board || ex.settings?.board || "esp32" };
      for (const profile of ["debug", "release"]) {
        let source;
        try {
          source = build(structuredClone(c.flow), { ...s, profile }).source;
        } catch (e) {
          skipped.push(`${f} (${s.board}, ${profile}): ${e.message.slice(0, 110)}`);
          continue;
        }
        built++;
        if (profile === "release") assert.doesNotMatch(source, /mfEmu|mfTrace|cmd == "sim"/, f);
        else assert.deepEqual(check(source, `${f} ${s.board}`), [], `${f}: nodes without a report`);
      }
    }
  }
  if (process.env.AUDIT) console.log(`built ${built}; not built ${skipped.length}:\n${skipped.join("\n")}`);
  assert.ok(built > files.length, `${built} builds`);
});

test("every node type on every chip family: simulated like the others", () => {
  const list = boards.boards || boards;
  const families = {};
  for (const [id, b] of Object.entries(list)) if (b?.fqbn && !families[b.family]) families[b.family] = id;
  const cat = catalog();
  const done = new Map(), skipped = [];
  for (const [family, board] of Object.entries(families))
    for (const [type, def] of Object.entries(cat)) {
      const b = list[board];
      const config = Object.fromEntries((def.fields || []).map((f) => [f.key, f.default]));
      if ("pin" in config) config.pin = def.pin === "adc" ? b.adc[0] : b.gpio.find((p) => !(b.inputOnly || []).includes(p));
      const flow = { name: "one", nodes: [{ id: "x", type, label: type, config }, { id: "go", type: "inject", label: "go", config: { payload: "1" } }], edges: [] };
      try {
        const { source } = build(flow, { ...base, board, profile: "debug" });
        const silent = check(source, `${type} on ${board}`);
        assert.deepEqual(silent, [], `${type} on ${board}: no report`);
        done.set(type, (done.get(type) || 0) + 1);
      } catch (e) {
        if (e.code === "ERR_ASSERTION") throw e;
        skipped.push(`${type} on ${board}: ${e.message.slice(0, 110)}`);
      }
    }
  // The nodes that need another board or a definition.
  const inject = { id: "go", type: "inject", label: "go", config: { payload: "1" } };
  const special = (type, config, board, edges = []) => {
    const { source } = build({ name: "one", nodes: [inject, { id: "x", type, label: type, config }], edges }, { ...base, board, profile: "debug" });
    assert.deepEqual(check(source, `${type} on ${board}`), []);
    done.set(type, 1);
  };
  special("voice-in", {}, "esp32s3");
  special("speak", {}, "esp32s3");
  special("custom", { pins: {}, def: { nodes: [{ id: "th", type: "threshold", label: "Hot", config: { value: 25 }, x: 0, y: 0 }], edges: [], inputs: ["th"], outputs: ["th"] } }, "esp32", [{ from: "go", to: "x" }]);
  // (pin-in, pin-out, display, peripheral and camera: in the examples above)
  if (process.env.AUDIT) console.log(`families ${JSON.stringify(families)}\ntypes ${done.size}/${Object.keys(cat).length}; never built: ${Object.keys(cat).filter((t) => !done.has(t)).join(", ")}\n${skipped.join("\n")}`);
  assert.ok(done.size > 35);
});

test("C/C++ nodes cannot read pins past the simulation", () => {
  const flow = { name: "c", nodes: [{ id: "c", type: "arduino", label: "C", config: { loop: "send(String(digitalRead(4)));" } }], edges: [] };
  assert.throws(() => build(flow, { ...base, board: "esp32" }), /digitalRead accesses hardware/);
});
