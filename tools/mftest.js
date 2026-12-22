#!/usr/bin/env node
// Microflow auto test from the command line, for a developer or an AI agent: simulates a
// flow on this PC (no board, no server) and runs the tests the flow gives (the same as
// 🧪 Auto test in Microflow, public/autotest.js), and tests of your own.
//
//   node tools/mftest.js <flow.json | example name> [partner.json] [--tests tests.json] [--json]
//   node tools/mftest.js --all                     every example
//   node tools/mftest.js <flow…> --ports COM3[,COM7]   on real boards that already run it
//        (Debug build). Pins are worked only on a board in Serial I/O mode (its jumper).
//
// A file may be a flow, an example ({ flow }) or an Export. An example with two boards
// runs both. tests.json: [{ name, steps: [...] }], steps as in public/autotest.js.
// Exits 1 when a test fails.
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const { SimGroup } = require("../lib/simgroup");
const { upgradeForSave, validate } = require("../lib/flow");
const { expand } = require("../lib/parts");
const { splitChips } = require("../public/onechip");
const { boards } = require("../lib/boards");
const { progOf } = require("../lib/progfw");
const { ioModel } = require("../public/iopanel");
const auto = require("../public/autotest");

function load(file) {
  const at = [file, path.join(ROOT, "examples", file + ".json")].find((f) => fs.existsSync(f));
  if (!at) throw Error(`No flow ${file}: give a file, or the name of an example.`);
  const doc = JSON.parse(fs.readFileSync(at, "utf8"));
  return doc.flow || doc;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The node as its hardware (the page does it in public/peripherals.js pinNodeHardware).
const hardware = (flow) => {
  const low = new Map((expand(flow).nodes || []).map((n) => [n.id, n]));
  return (n) => low.get(n.id) || n;
};
async function testFlows(flows, own = [], report = () => {}, targets = null) {
  const sides = flows.map((raw, k) => {
    const flow = validate(upgradeForSave(structuredClone(raw)));
    return { name: `Board ${"AB"[k]}`, flow, id: flow.deviceId || (k ? "sim2" : "sim") };
  });
  if (sides[1] && sides[1].id === sides[0].id) sides[1].id = sides[0].id.slice(0, 30) + "-2";
  const hw = new Map(sides.map((s) => [s.flow, hardware(s.flow)]));
  const model = (flow) => ioModel(flow, hw.get(flow), boards[flow.board]);
  const seen = sides.map(() => []);
  const errors = [];
  const group = new SimGroup((kind, message, extra = {}) => {
    const k = extra.chip === "B" ? 1 : 0;
    if (kind === "trace") seen[k].push({ id: String(message).split("__")[0], value: extra.payload, at: performance.now() });
    else if (kind === "error") errors.push(message);
  });
  const nodeName = (k, id) => `${sides.length > 1 ? sides[k].name + " · " : ""}${id === null ? "the board" : (sides[k].flow.nodes.find((n) => n.id === id)?.label ?? id)}`;
  if (targets) return testBoards(sides, model, own, targets, { nodeName, report });
  const { tests, notes } = auto.autoTests(sides, { model, simulated: true });
  const all = [...tests, ...auto.autoCheckTests(own, sides)];
  try {
    // One board runs beside an empty one, for the built-in MQTT.
    const chips = sides.map((s, k) => ({ chip: "AB"[k], name: s.name, deviceId: s.id, flow: s.flow }));
    if (chips.length === 1) chips.push({ chip: "B", name: "none", deviceId: "mf-none", flow: { name: "none", nodes: [], edges: [] } });
    group.start({ mode: "host", chips });
    await sleep(150);
    const io = {
      boards: sides.map((_, k) => k),
      now: () => performance.now(),
      sleep,
      traces: (k) => seen[k],
      act: async (k, s) => {
        const chip = "AB"[k];
        if (s.do === "command" || s.do === "send") {
          const reply = String(group.command(s.do === "command" ? s.text : `send ${s.node} ${s.value}`, chip));
          if (/^error/.test(reply)) throw Error(reply);
          return;
        }
        const i = sides[k].model.inputs.find((x) => x.id === s.node);
        if (!i) throw Error("it is not an input pin");
        if (i.kind === "value") return void group.command(`send ${s.node} ${s.value}`, chip);
        group.setPin(i.pin, s.do === "press" ? i.active : s.do === "release" ? 1 - i.active : Number(s.value), chip);
      },
    };
    const results = await auto.runAutoTests(all, io, { nodeName, report });
    return { ok: !errors.length && results.every((r) => r.ok !== false), summary: auto.autoSummary(results), results, notes, errors: [...new Set(errors)] };
  } finally {
    group.stop();
  }
}
// The same tests on real boards: targets are open SerialTargets (tools/mfdev.js).
async function testBoards(sides, model, own, targets, { nodeName, report }) {
  if (targets.length !== sides.length) throw Error(`This has ${sides.length} board${sides.length > 1 ? "s" : ""}: give as many ports.`);
  const seen = sides.map(() => []);
  let real = false;
  const before = [];
  for (const [k, t] of targets.entries()) {
    const s = await t.status();
    if (!s) throw Error(`${t.name} does not answer: is a Microflow Debug build running on it?`);
    if (!s.emu) throw Error(`${t.name} runs a build without node reports: upload a Debug build.`);
    if (!s.io) real = true;
    // The right program, and no dead pins.
    const on = sides.length > 1 ? `${sides[k].name}: ` : "";
    const p = auto.autoProgram(s, progOf(sides[k].flow));
    if (p.state === "older" || p.state === "other") throw Error(`${t.name}: ${p.text}`);
    before.push({ name: `${on}${p.state === "same" ? "the board runs this program" : "program on the board unknown"}`, ok: p.state === "same" ? true : null, detail: p.text, hw: true });
    let pins = null;
    const on1 = (line) => {
      const m = /^MF:(\{"pincheck".*\})\s*$/.exec(line);
      if (m) try { pins = JSON.parse(m[1]); } catch {}
    };
    t.waiters.push(on1);
    await t.command("pins", 3000);
    before.push(...auto.autoPinRows(pins, model(sides[k].flow)).map((r) => ({ ...r, name: on + r.name })));
    sides[k].id = s.id || sides[k].id;
    t.waiters.push((line) => {
      const m = /^MF:(\{"n".*\})\s*$/.exec(line);
      if (!m) return;
      try {
        const x = JSON.parse(m[1]);
        seen[k].push({ id: String(x.n).split("__")[0], value: String(x.v), at: performance.now() });
      } catch {}
    });
    await t.command("sim on");
  }
  const { tests, notes } = auto.autoTests(sides, { model, simulated: false });
  try {
    const io = {
      boards: sides.map((_, k) => k),
      now: () => performance.now(),
      sleep,
      traces: (k) => seen[k],
      act: async (k, s) => {
        const pin = ["press", "release", "set"].includes(s.do) && sides[k].model.inputs.find((x) => x.id === s.node);
        if (pin === undefined) throw Error("it is not an input pin or a sensor");
        const line =
          s.do === "command"
            ? s.text
            : s.do === "send"
              ? `send ${s.node} ${s.value}`
              : pin.kind === "value"
                ? `emu node ${s.node} ${s.value}`
                : `emu ${pin.pin} ${s.do === "press" ? pin.active : s.do === "release" ? 1 - pin.active : Number(s.value)}`;
        await targets[k].write(line + "\n");
      },
    };
    const results = await auto.runAutoTests([...tests, ...auto.autoCheckTests(own, sides)], io, { real, nodeName, report, before });
    return { ok: results.every((r) => r.ok !== false), summary: `${auto.autoSummary(results)} on the ${sides.length > 1 ? "boards" : "board"}`, results, notes, errors: [] };
  } finally {
    for (const t of targets) await t.command("emu off").catch(() => {}); // its pins are its own again
  }
}
module.exports = { testFlows };

if (require.main === module)
  (async () => {
    const args = process.argv.slice(2);
    const json = args.includes("--json");
    const at = args.indexOf("--tests");
    const own = at >= 0 ? JSON.parse(fs.readFileSync(args[at + 1], "utf8")) : [];
    const portsAt = args.indexOf("--ports");
    const ports = portsAt >= 0 ? String(args[portsAt + 1] || "").split(",").filter(Boolean) : null;
    const files = args.filter((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1) && (portsAt < 0 || i !== portsAt + 1));
    const names = args.includes("--all")
      ? fs.readdirSync(path.join(ROOT, "examples")).filter((f) => f.endsWith(".json") && f !== "numbers.json").map((f) => f.slice(0, -5))
      : files.length
        ? [files]
        : (console.error("node tools/mftest.js <flow.json | example name> [partner.json] [--tests tests.json] [--json] | --all"), process.exit(2));
    let bad = 0;
    for (const name of names) {
      const given = [].concat(name).map(load);
      const flows = given.length === 1 && given[0].chips?.length > 1 ? splitChips(validate(structuredClone(given[0]))).slice(0, 2) : given;
      const targets = ports?.map((p) => new (require("./mfdev").SerialTarget)(p)) || null;
      const go = async () => {
        try {
          for (const t of targets || []) await t.open();
          return await testFlows(flows, own, undefined, targets);
        } finally {
          for (const t of targets || []) await t.close();
        }
      };
      const r = await go().catch((e) => ({ ok: false, summary: e.message, results: [], notes: [], errors: [e.message] }));
      if (!r.ok) bad++;
      if (json) console.log(JSON.stringify({ flow: name, ...r }));
      else {
        console.log(`${r.ok ? "✓" : "✗"} ${name}: ${r.summary}`);
        if (names.length === 1 || !r.ok) console.log(auto.autoReportText(r.results.filter((x) => names.length === 1 || x.ok === false), names.length === 1 ? r.notes : []).replace(/^/gm, "    "));
        for (const e of r.errors) console.log("    ERROR " + e);
      }
    }
    process.exit(bad ? 1 : 0);
  })();
