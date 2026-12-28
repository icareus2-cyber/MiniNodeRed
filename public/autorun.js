// ── 🧪 Auto test in the editor ──
// Runs the tests of autotest.js on what this page has: the flow simulated on this PC (with
// its partner's flow, 🧪 Test board, when it has one), or the real board connected here. The
// ✦ AI assistant uses the same two (aiassist.js); pair.html tests both windows (paneAuto).
const autoLog = { on: false, stop: false, seen: [[], []] };
// Each value a node handled, while a test runs. k: 0 = this page's board, 1 = its partner.
function autoKeep(k, id, value) {
  if (autoLog.on) autoLog.seen[k].push({ id: String(id).split("__")[0], value: String(value), at: Date.now() });
}
// A message from the simulator (app.js). true: it is about the partner's board, which is not
// on this page.
function autoHears(event) {
  if (!autoLog.on) return false;
  const other = !PANE && event.chip === "B";
  if (event.kind === "trace" && event.payload !== undefined) autoKeep(other ? 1 : 0, event.message, event.payload);
  return other;
}
const autoSleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The panel's model of a flow that may not be the one on screen (pin nodes look up their
// part in the flow on screen).
function autoModel(other) {
  const mine = flow;
  try {
    flow = other;
    return ioModel(chipFlow(), pinNodeHardware, selectedBoard());
  } finally {
    flow = mine;
  }
}
const autoLabel = (side, id) => side.flow.nodes.find((n) => n.id === id)?.label || id;
const autoNames = (sides) => (k, id) => `${sides.length > 1 ? sides[k].name + " · " : ""}${id === null ? "the board" : autoLabel(sides[k], id)}`;

// A step on the board of this page: its simulator (a window of the pair) or the real chip.
async function autoActHere(step, model) {
  if (step.do === "command") return ioCommand(step.text);
  if (step.do === "send") return ioCommand(`send ${step.node} ${step.value}`);
  const i = model.inputs.find((x) => x.id === step.node);
  if (!i) throw Error(`“${step.node}” is not an input pin or a sensor`);
  if (i.kind === "value") return ioSim() ? ioCommand(`send ${i.id} ${step.value}`) : emuDevice(i.id, String(step.value));
  // Held already (from trying it by hand): let go first, or pressing changes nothing.
  if (step.do === "press") {
    await ioPin(i.pin, 1 - i.active);
    await autoSleep(120);
  }
  return ioPin(i.pin, step.do === "press" ? i.active : step.do === "release" ? 1 - i.active : Number(step.value));
}
let autoPinsFound = null; // the last pin check the board sent (panels.js)
async function autoPinCheck() {
  if (!serialConnected()) return null;
  autoPinsFound = null;
  await emuSend("pins");
  for (const end = Date.now() + 3000; !autoPinsFound && Date.now() < end; ) await autoSleep(50);
  return autoPinsFound;
}
// Which program the board has, against the flow on screen (asked fresh).
async function autoProgramHere() {
  const status = await handshake(14);
  const { prog } = await api("analyze", { flow: chipFlow(), board: $("board").value });
  // Built for another board than the project's: its pins may be other ones.
  const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
  if (status?.board && kin(status.board) !== kin($("board").value))
    return { state: "other", text: `The program on it was built for ${shortBoard(status.board) || status.board}, but this project is set to ${shortBoard($("board").value)}. Choose the right board and upload again.`, has: status.prog, want: prog?.hash || "" };
  return { ...autoProgram(status, prog), has: status?.prog || "", want: prog?.hash || "" };
}
// Before the tests of a real board: { state: "real" | "io", rows }. Another program on it:
// an error, as its answers would tell nothing about the flow on screen.
async function autoPreflight(program = null) {
  const state = await autoRealReady();
  const p = program || (await autoProgramHere());
  if (p.state !== "same") throw Error(`Not tested. ${p.text}`);
  const rows = [{ name: "The board runs this program", ok: true, detail: p.text, hw: true }];
  if (state === "real")
    rows.push({ name: "Uploaded without Simulate", ok: null, detail: "Only commands and messages are tested; its pins are left alone. To test all of it: tick With Simulate, ↥ Upload, then test again.", hw: true });
  return { state, rows: [...rows, ...autoPinRows(await autoPinCheck(), autoModel(flow), /:esp32s3\b/.test(selectedBoard()?.fqbn || ""))] };
}
// The real board of this page, ready for a test: node reports on. Returns "real" or "io".
async function autoRealReady() {
  if (ioState() === "wait") await handshake(14); // busy with its WiFi or broker: up to 20 s
  const state = ioState();
  if (!state) throw Error("The board is not connected. Press 🔌 Connect terminal first.");
  if (state === "wait") throw Error("The board does not answer. Upload this program to it first (Debug build).");
  if (!emuActive) await startEmulation();
  return state;
}
function autoBegin() {
  if (autoLog.on) throw Error("A test is running already.");
  autoLog.on = true;
  autoLog.stop = false;
  autoLog.seen = [[], []];
}

// Simulates this flow (and its partner) on this PC, tests it, and stops.
async function autoRunSim({ own = [], report, say = () => {} } = {}) {
  autoBegin();
  try {
    say("Starting on this PC…");
    const partner = flow.partner ? await api("flows/" + encodeURIComponent(flow.partner)).catch(() => null) : null;
    const mine = structuredClone(chipFlow());
    const sides = [{ name: partner ? "Board A" : flow.name, flow: mine, id: $("deviceId").value.trim() || "sim", model: autoModel(flow) }];
    if (partner) {
      const other = partner.flow || partner;
      let id = other.deviceId || "sim2";
      if (id === sides[0].id) id = id.slice(0, 30) + "-2";
      sides.push({ name: "Board B", flow: other, id, model: autoModel(other) });
    }
    const { tests, notes } = autoTests(sides, { simulated: true });
    const all = [...tests, ...autoCheckTests(own, sides)];
    if (!all.length) return { results: [], notes, where: "sim" };
    await stopEmulation();
    // One board runs beside an empty one: messages then go over the built-in MQTT.
    const chips = sides.map((s, k) => ({ chip: "AB"[k], name: s.name, deviceId: s.id, flow: s.flow }));
    if (chips.length === 1) chips.push({ chip: "B", name: "none", deviceId: "mf-none", flow: { name: "none", nodes: [], edges: [] } });
    try {
      const status = await api("runtime/start", { mode: "host", chips, chip: "A" });
      showSimPins(status.pins, status.lcd);
      await autoSleep(200);
      const io = {
        boards: sides.map((_, k) => k),
        now: () => Date.now(),
        sleep: autoSleep,
        stopped: () => autoLog.stop,
        traces: (k) => autoLog.seen[k],
        act: async (k, step) => {
          const i = ["press", "release", "set"].includes(step.do) && sides[k].model.inputs.find((x) => x.id === step.node);
          if (i === undefined) throw Error(`“${step.node}” is not an input pin or a sensor`);
          // Held already (from trying it by hand): let go first, or pressing changes nothing.
          if (step.do === "press") {
            await api("runtime/pin", { pin: i.pin, value: 1 - i.active, chip: "AB"[k] });
            await autoSleep(120);
          }
          if (i && i.kind !== "value")
            return api("runtime/pin", { pin: i.pin, value: step.do === "press" ? i.active : step.do === "release" ? 1 - i.active : Number(step.value), chip: "AB"[k] });
          const text = step.do === "command" ? step.text : `send ${step.node} ${step.value}`;
          const r = await simTerminal("AB"[k], text);
          const reply = await r.text();
          if (!r.ok || /^error/.test(reply)) throw Error(reply.replace(/^\{"error":"(.*)"\}$/, "$1"));
        },
      };
      say(`Testing on this PC… (${all.length} tests)`);
      return { results: await runAutoTests(all, io, { nodeName: autoNames(sides), report }), notes, where: "sim" };
    } finally {
      await api("runtime/stop", {}).catch(() => {});
    }
  } finally {
    autoLog.on = false;
  }
}
// Tests the real board connected to this page (what was uploaded to it last).
async function autoRunReal({ own = [], report, say = () => {} } = {}) {
  autoBegin();
  let started = false,
    was = true;
  try {
    was = emuActive;
    say("Checking the program and the pins of the board…");
    const { state, rows } = await autoPreflight();
    started = !was && state === "real";
    const sides = [{ name: flow.name, flow: structuredClone(chipFlow()), id: $("deviceId").value.trim(), model: autoModel(flow) }];
    const { tests, notes } = autoTests(sides, { simulated: false });
    const all = [...tests, ...autoCheckTests(own, sides)];
    const io = {
      boards: [0],
      now: () => Date.now(),
      sleep: autoSleep,
      stopped: () => autoLog.stop || !emuLinked(),
      traces: () => autoLog.seen[0],
      act: (_, step) => autoActHere(step, sides[0].model),
    };
    say(`Testing the board… (${all.length} tests)`);
    const results = await runAutoTests(all, io, { real: state === "real", nodeName: autoNames(sides), report, before: rows });
    if (!emuLinked()) throw Error("The board was disconnected during the test.");
    return { results, notes, where: state };
  } finally {
    autoLog.on = false;
    if (started || (!was && emuActive && ioState() === "real")) await stopEmulation().catch(() => {}); // its pins are its own again
  }
}
const AUTO_WHERE = { sim: "on this PC", io: "on the chip (Serial I/O)", real: "on the chip (real pins)" };
const autoVerdict = (r) =>
  !r.results.length
    ? "This flow gave nothing to test: no commands, messages, pins or timers"
    : `${autoSummary(r.results)} ${AUTO_WHERE[r.where]}${r.notes.length ? ` · ${r.notes.length} to look at` : ""}`;

// The part of ↥ Upload & 🧪 Test: two buttons and the results.
function autoTestBox() {
  const box = el("section", "test-scripts auto-box");
  const row = el("div", "test-pane-head");
  const view = autoResultsView(() => (autoLog.stop = true));
  view.stop.hidden = true;
  const onPc = el("button", "primary", "🧪 Test on this PC"),
    onBoard = el("button", "", "🔌 Test the board");
  onPc.title = "Simulates this program here and tries every command, message, input, output and timer. No board needed. With a partner (🧪 Test board), both are tested together";
  onBoard.title = "The same tests on the chip connected above, with the program uploaded to it. Pins are worked only when it was uploaded With Simulate";
  const run = (test) =>
    twAttempt(async () => {
      view.clear();
      onPc.disabled = onBoard.disabled = true;
      view.stop.hidden = false;
      try {
        const r = await test({ report: view.add, say: view.say });
        for (const n of r.notes) view.note(n);
        view.say((autoLog.stop ? "Stopped: " : "") + autoVerdict(r));
      } catch (e) {
        view.say("✗ " + (e.detail || e.message));
      } finally {
        onPc.disabled = onBoard.disabled = false;
        view.stop.hidden = true;
      }
    });
  onPc.onclick = run(autoRunSim);
  onBoard.onclick = run(autoRunReal);
  row.append(onPc, onBoard);
  view.say("Auto test: Microflow tries this program by itself");
  box.append(row, view.box);
  return box;
}

// For pair.html: this window's board in a test of both.
if (PANE)
  window.paneAuto = {
    program: async () => (await autoRealReady(), autoProgramHere()),
    begin: async (program) => {
      if (paneIs === "real") {
        const ready = await autoPreflight(program);
        autoBegin();
        return ready;
      }
      autoBegin();
      return { state: "sim", rows: [] };
    },
    // 📡 MQTT test: this board as it is now, without the pin check.
    beginMqtt: async () => {
      await autoRealReady();
      const p = await autoProgramHere();
      if (p.state !== "same") throw Error(p.text);
      autoBegin();
      return { name: `Board ${PANE}`, flow: structuredClone(flow), id: chipLast.id, model: autoModel(flow), status: { ...chipLast } };
    },
    side: () => ({ name: `Board ${PANE}`, flow: structuredClone(flow), id: $("deviceId").value.trim() || "sim", model: autoModel(flow) }),
    act: (step) => autoActHere(step, autoModel(flow)),
    traces: () => autoLog.seen[0],
    end: () => (autoLog.on = false),
  };
