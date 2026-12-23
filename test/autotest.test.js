// 🧪 Auto test (public/autotest.js): tests made from a flow, run in the simulator
// (tools/mftest.js) and on boards; the AI's own tests; and that it finds real faults.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { testFlows } = require("../tools/mftest.js");
const { autoProgram, autoPinRows, autoCheckTests, runAutoTests, autoSummary } = require("../public/autotest.js");
const { splitChips } = require("../public/onechip.js");
const { validate, build, analyze } = require("../lib/flow");
const { progOf } = require("../lib/progfw.js");

const chat = () => splitChips(validate(JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/freenove-s3-two-board-chat.json"))).flow));
const failed = (r) => r.results.filter((x) => x.ok === false);

test("two boards: every command and message is tried in both directions", async () => {
  const r = await testFlows(chat());
  assert.equal(r.ok, true, JSON.stringify(failed(r)));
  assert.deepEqual(r.notes, []);
  for (const b of ["A", "B"]) assert.ok(r.results.some((x) => x.name === `Board ${b}: command “say” arrives at the other side`));
});
test("a wrong topic is told, and a cut wire fails", async () => {
  const flows = chat();
  const out = flows[0].nodes.find((n) => n.type === "mqtt-out" && /text/i.test(n.label));
  out.config.topic += "x";
  const r = await testFlows(flows);
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /no Radio in of these two projects listens there/);
  // The AI's test asks for the other side, so it fails, with the reason.
  const rx = flows[1].nodes.find((n) => n.type === "mqtt-in" && /text/i.test(n.label));
  const own = [{ name: "text", steps: [{ board: 0, do: "command", text: "say hi" }, { board: 1, do: "expect", node: rx.id, value: "hi", ms: 300 }] }];
  const f = failed(await testFlows(flows, own));
  assert.equal(f.length, 1);
  assert.match(f[0].detail, /Board B · .* did not handle “hi” within 0.3 s/);
});
const limit = (over) => ({
  name: "limit",
  nodes: [
    { id: "t", type: "terminal", label: "Temp", name: "TEMP", x: 0, y: 0, config: { command: "temp" } },
    { id: "f", type: "compare", label: "Hot?", name: "HOT", x: 1, y: 0, config: { op: "gt", value: String(over) } },
    { id: "l", type: "digital-write", label: "Fan", name: "FAN", x: 2, y: 0, config: { pin: 2 } },
  ],
  edges: [{ from: "t", to: "f" }, { from: "f", to: "l" }],
});
test("logic: the AI's tests find a wrong limit, and tell what came instead", async () => {
  const own = [
    { name: "hot", steps: [{ do: "command", text: "temp 31" }, { do: "expect", node: "FAN", value: "31", ms: 400 }] },
    { name: "cool", steps: [{ do: "command", text: "temp 25" }, { do: "quiet", node: "l", ms: 300 }] },
  ];
  const good = await testFlows([limit(30)], own);
  assert.deepEqual(failed(good), []);
  const bad = failed(await testFlows([limit(20)], own));
  assert.deepEqual(bad.map((x) => x.name), ["cool"]);
  assert.match(bad[0].detail, /Fan handled “25”, but should have handled nothing/);
});
test("wrong tests from the AI are told, not run", () => {
  const sides = [{ flow: { nodes: [{ id: "a", name: "A" }] } }];
  const [a, b, c, d] = autoCheckTests(
    [
      { name: "x", steps: [{ do: "explode" }] },
      { steps: [{ do: "send", node: "nope", value: 1 }] },
      { steps: [{ board: 1, do: "command", text: "x" }] },
      { steps: [{ do: "expect", node: "A", ms: 1e9 }] },
    ],
    sides,
  );
  assert.match(a.problem, /unknown step/);
  assert.match(b.problem, /no node “nope”/);
  assert.match(c.problem, /one board only/);
  assert.equal(d.problem, undefined);
  assert.equal(d.steps[0].ms, 20000);
  assert.deepEqual(autoCheckTests("no", sides), []);
});
test("on real pins nothing is moved; a stop ends the run", async () => {
  const acts = [];
  let now = 0;
  const io = { act: async (b, s) => acts.push(s), traces: () => [], now: () => now, sleep: async (ms) => (now += ms) };
  const list = [{ name: "relay", moves: true, steps: [{ board: 0, do: "send", node: "r", value: "1" }] }];
  const r = await runAutoTests(list, io, { real: true });
  assert.equal(r[0].ok, null);
  assert.equal(acts.length, 0);
  assert.equal(autoSummary(r), "0 passed, 0 failed, 1 left out");
  assert.deepEqual(await runAutoTests(list, { ...io, stopped: () => true }), []);
});
test("real boards (tools/mftest.js --ports): node reports over serial judge the tests", async () => {
  const { flow } = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/freenove-s3-two-board-chat.json")));
  const flows = splitChips(validate(flow));
  const lines = [[], []];
  const on = flows.map((f) => {
    const p = progOf(validate(structuredClone(f)));
    return { prog: p.hash, flow: p.name, ex: p.ex };
  });
  const good = { pincheck: 1, io: 1, n: 11, lo: [], hi: [], join: [], busy: [] };
  const pins = [good, good];
  // Fake boards in Serial I/O mode: a command goes to its node, and on to the other board.
  const target = (k) => ({
    name: `COM${k}`,
    waiters: [],
    status: async () => ({ id: `dev${k}`, emu: 1, io: 1, ...on[k] }),
    async command(c) {
      lines[k].push(c);
      if (c === "pins") for (const w of this.waiters) w(`MF:${JSON.stringify(pins[k])}`);
    },
    say(id, v) {
      for (const w of this.waiters) w(`MF:${JSON.stringify({ n: id, v })}`);
    },
    async write(text) {
      lines[k].push(text.trim());
      const [word, ...rest] = text.trim().split(" ");
      const f = flows[k];
      let id, v;
      if (word === "send") [id, v] = [rest[0], rest.slice(1).join(" ")];
      else [id, v] = [f.nodes.find((n) => n.type === "terminal" && n.config.command === word)?.id, rest.join(" ")];
      const walk = (x) => {
        boards[k].say(x, v);
        const n = f.nodes.find((y) => y.id === x);
        if (n.type === "mqtt-out") for (const m of flows[1 - k].nodes) if (m.type === "mqtt-in" && m.config.topic === n.config.topic) boards[1 - k].say(m.id, v);
        for (const e of f.edges) if (e.from === x) walk(e.to);
      };
      walk(id);
    },
  });
  const boards = [target(0), target(1)];
  const r = await testFlows(flows, [], undefined, boards);
  assert.equal(r.ok, true, JSON.stringify(failed(r)));
  assert.match(r.summary, /on the boards/);
  assert.deepEqual(lines[0].slice(0, 2), ["pins", "sim on"]);
  assert.equal(lines[0].at(-1), "emu off");
  assert.ok(r.results.some((x) => x.name === "Board B: the board runs this program" && x.ok));
  assert.ok(r.results.some((x) => x.name === "Board A: Pins: 11 tried, none dead, none joined" && x.ok));
  // A dead output pin counts as a fault, whatever the program does.
  pins[1] = { ...good, lo: [48] };
  const dead = failed(await testFlows(flows, [], undefined, [target(0), target(1)].map((t, k) => (boards[k] = t))));
  assert.deepEqual(dead.map((x) => x.name), ["Board B: GPIO 48 (RGB LED (on the board)) is dead: it stays LOW"]);
  // Another program on the board: no test, and it is named.
  on[0] = on[1];
  await assert.rejects(testFlows(flows, [], undefined, [target(0), target(1)]), /COM0: The board runs “Board B/);
});
test("the page, the two-board page and the AI window have it", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
  assert.match(read("index.html"), /testwindow\.js"><\/script>\s*<script src="autotest\.js"><\/script>\s*<script src="autorun\.js">/);
  assert.match(read("pair.html"), /autotest\.js[\s\S]*pairpage\.js/);
  assert.match(read("aipanel.html"), /id="testfix"[\s\S]*id="testboard"/);
});

test("the firmware tells its program; the page's fingerprint is the same, and follows what matters", () => {
  const st = { board: "freenove-s3cam-n16r8", ssid: "n", password: "p", host: "h", profile: "debug" };
  const [a, b] = chat().map((f, side) => ({ ...f, example: "freenove-s3-two-board-chat", side }));
  const want = analyze(structuredClone(a), st.board).prog;
  assert.equal(want.ex, "76A");
  assert.equal(analyze(structuredClone(b), st.board).prog.ex, "76B");
  assert.ok(build(structuredClone(a), st).source.includes(`\\"prog\\":\\"${want.hash}\\"`));
  const moved = structuredClone(a);
  moved.nodes[0].x += 50;
  moved.nodes.reverse();
  assert.equal(analyze(moved, st.board).prog.hash, want.hash);
  const other = structuredClone(a);
  other.nodes.find((n) => n.type === "mqtt-out").config.topic += "x";
  const changed = analyze(other, st.board).prog;
  assert.notEqual(changed.hash, want.hash);
  const status = { prog: want.hash, flow: want.name, ex: want.ex };
  assert.equal(autoProgram(status, want).state, "same");
  assert.equal(autoProgram(status, changed).state, "older");
  assert.equal(autoProgram(status, analyze(structuredClone(b), st.board).prog).state, "other");
  assert.equal(autoProgram({ build: "x" }, want).state, "unknown");
});
test("pin check: which pins the firmware tries, and what the result means", () => {
  const st = { board: "freenove-s3cam", ssid: "n", password: "p", host: "h" };
  const flow = validate({
    name: "p",
    nodes: [
      { id: "b", type: "gpio-watch", label: "Door", config: { pin: 14, pull: "pullup" } },
      { id: "l", type: "digital-write", label: "Lamp", config: { pin: 0 } },
    ],
    edges: [{ from: "b", to: "l" }],
  });
  const src = build(structuredClone(flow), { ...st, profile: "debug" }).source;
  // GPIO 0 only because the flow uses it; never 19 (the jumper), 3, 45, 46 (they choose how the chip starts).
  assert.match(src, /MF_PC\[\] = \{ 0, 1, 2, 14, 21, 38, 39, 40, 41, 42, 47, 48 \}/);
  assert.match(src, /MF_PC_OUT\[\] = \{ 0 \}/);
  assert.doesNotMatch(build(structuredClone(flow), { ...st, profile: "release" }).source, /mfPinCheck/);
  assert.doesNotMatch(build(structuredClone(flow), { ...st, board: "esp32", profile: "debug" }).source, /mfPinCheck/);
  const model = { inputs: [{ pin: 14, label: "Door" }], outputs: [{ pin: 0, label: "Lamp" }] };
  const rows = autoPinRows({ io: 1, n: 12, lo: [0, 14], hi: [41], join: [[0, 1], [38, 39]], busy: [] }, model);
  assert.deepEqual(rows.map((r) => [r.name, r.ok]), [
    ["GPIO 0 (Lamp) is dead: it stays LOW", false],
    ["GPIO 14 (Door) is held LOW", null],
    ["GPIO 41 is held HIGH", null],
    ["GPIO 0 (Lamp) and GPIO 1 are joined", false],
    ["GPIO 38 and GPIO 39 are joined", null],
  ]);
  assert.equal(autoPinRows({ io: 0, n: 1, bad: [[0, 1]], busy: [] }, model)[0].ok, false);
  assert.equal(autoPinRows(null, model)[0].ok, null);
});

test("📡 MQTT test: a message to itself and to the other board, on a node that moves nothing", async () => {
  const { autoMqtt } = require("../public/autotest.js");
  const { ioModel } = require("../public/iopanel.js");
  const ok = { wifi: 3, mqtt: 0, ip: "1.2.3.4" };
  const sides = chat().map((flow, k) => ({ name: `Board ${"AB"[k]}`, flow, id: `chat-${"ab"[k]}`, model: ioModel(flow), status: ok }));
  const { rows, tests } = autoMqtt(sides);
  assert.deepEqual(rows.map((r) => r.ok), [true, true]);
  assert.deepEqual(tests.map((t) => t.name), ["Board A: its own message, to the broker and back", "Board A → broker → Board B", "Board B: its own message, to the broker and back", "Board B → broker → Board A"]);
  for (const t of tests) {
    const [, id, node] = /^pub microflow\/(chat-[ab])\/cmd send (\S+) mq/.exec(t.steps[0].text);
    assert.equal(sides[t.steps[1].board].id, id);
    assert.equal(sides[t.steps[1].board].flow.nodes.find((n) => n.id === node).type, "debug");
  }
  // Lost on the way: told as such.
  let now = 0;
  const [r] = await runAutoTests(tests.slice(0, 1), { act: async () => {}, traces: () => [], now: () => now, sleep: async (ms) => (now += ms) });
  assert.match(r.detail, /No feedback within 8 s/);
  // What the boards say already.
  const say = (a, b = ok) => autoMqtt([{ ...sides[0], status: a }, { ...sides[1], status: b }]);
  assert.match(say({ wifi: 3, mqtt: -2 }).rows[0].name, /broker is not reached/);
  assert.equal(say({ wifi: 3, mqtt: -2 }).tests.length, 1); // B to itself
  assert.match(say({ wifi: 1, mqtt: -1 }).rows[0].name, /no WiFi/);
  assert.equal(say({ net: 0 }).rows[0].ok, null);
  assert.match(autoMqtt([sides[0], { ...sides[1], id: "chat-a" }]).rows[2].name, /same Device ID/);
});
