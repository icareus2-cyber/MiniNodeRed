// The I/O pins of the machine control panels (examples #70–74): which devices each
// machine has, which pins of a board can be used, and the program with those pins.
//
// Every device has three pins: an output that switches it on, a loopback input (a
// contact of its relay or contactor: "it really is on") and a condition input ("it has
// reached its limit position"). Buttons, sensors and lamps have one pin each. The pins are
// chosen on the right of the control panel page (panel.io); applyIo() writes them into
// the machine's flow as pin nodes and parts, and into the marked places of its C/C++
// node. A loopback or condition without a pin is simulated by the program.
const { publicBoards } = require("./boards");

const DEFAULT_BOARD = "esp32s3-n16r8"; // ESP32-S3 development kit
// device: key, name, what its condition pin means, the longest time it may take (s, 0 =
// no limit). home: the condition must open again before it counts the next time.
const dev = (key, label, limit, max, home = false) => ({ key, label, limit, max, home });
const STD = [
  { key: "start", label: "START button", cmd: "start" },
  { key: "stop", label: "STOP button", cmd: "stop" },
  { key: "reset", label: "RESET button", cmd: "reset" },
];
const MACHINES = {
  "auto-loader-unloader": {
    devices: [
      dev("loader", "Loader pusher", "pushed out to the end", 30, true),
      dev("belt1", "Conveyor 1", "board at the end of the belt", 30, true),
      dev("machine", "Process machine", "work on the board finished", 60, true),
      dev("belt2", "Conveyor 2", "board at the end of the belt", 30, true),
      dev("unloader", "Unloader pusher", "pushed out to the end", 30, true),
    ],
    buttons: STD,
    lamps: [
      { key: "red", label: "Red lamp (alarm)" },
      { key: "yellow", label: "Yellow lamp (attention)" },
      { key: "green", label: "Green lamp (running)" },
    ],
  },
  "reflow-oven": {
    devices: [
      ...["Preheat 1", "Preheat 2", "Soak", "Reflow"].map((n, i) => dev("heat" + (i + 1), n + " heater", "thermostat: zone is hot enough", 900)),
      dev("belt", "Conveyor", "board at the exit (counts it)", 0),
      dev("fan", "Cooling fan", "oven is cool (stops the fan)", 0),
    ],
    buttons: STD,
    lamps: [{ key: "ready", label: "Ready lamp" }],
  },
  "bottle-filling-line": {
    devices: [
      dev("pump", "Supply pump", "tank full (float switch)", 60),
      dev("valve", "Filling valve", "bottle full", 30),
      dev("capper", "Capper", "cap is on (end position)", 15, true),
      dev("belt", "Bottle belt", "bottle in place", 15, true),
    ],
    buttons: STD,
    lamps: [
      { key: "run", label: "Running lamp" },
      { key: "low", label: "Tank empty lamp" },
    ],
  },
  "batch-mixing-tank": {
    devices: [
      dev("a", "Valve A", "level A reached", 60),
      dev("b", "Valve B", "level B reached", 60),
      dev("mixer", "Mixer", "mixing finished (timer relay)", 1800),
      dev("heater", "Heater", "thermostat: hot enough", 900),
      dev("drain", "Drain valve", "tank empty", 120),
    ],
    buttons: STD,
    lamps: [{ key: "run", label: "Running lamp" }],
  },
  // One motor that turns both ways (two outputs) and a belt that turns one way.
  "lifting-platform": {
    devices: [
      dev("up", "Lift motor UP", "platform at the top", 60),
      dev("down", "Lift motor DOWN", "platform at the start position", 60),
      dev("belt", "Conveyor (one way)", "board at the end of the belt", 30, true),
    ],
    sensors: [
      { key: "empty", label: "Empty sensor (no more boards)" },
      { key: "pick", label: "Board at belt height" },
    ],
    buttons: [...STD, { key: "manup", label: "UP button (hold)", cmd: "upkey", hold: true }, { key: "mandown", label: "DOWN button (hold)", cmd: "downkey", hold: true }],
    lamps: [
      { key: "run", label: "Running lamp" },
      { key: "load", label: "Load boards lamp" },
    ],
    note: "The lift motor turns both ways: UP and DOWN each switch their own relay. The program never switches both on and waits half a second between them, but the two relays must also lock each other out by their wiring (interlock), or use a motor driver with UP and DOWN inputs. Wire the top and start switches so that they also cut the motor themselves.",
  },
};
const ROLES = [
  { role: "out", dir: "out", label: "Output (switch on)" },
  { role: "loop", dir: "in", label: "Loopback (it is on)" },
  { role: "limit", dir: "in", label: "Condition (at limit)" },
];
// Every pin of a machine, in the order they are given out: { key, dir, label }.
function pinsOf(machine) {
  const m = MACHINES[machine];
  return [
    ...m.devices.flatMap((d) => ROLES.map((r) => ({ key: `${d.key}.${r.role}`, dir: r.dir, label: `${d.label}: ${r.label}` }))),
    ...(m.sensors || []).map((s) => ({ key: s.key + ".sensor", dir: "in", label: s.label })),
    ...m.buttons.map((b) => ({ key: b.key + ".button", dir: "in", label: b.label })),
    ...m.lamps.map((l) => ({ key: l.key + ".lamp", dir: "out", label: l.label })),
  ];
}
// What each pin of a board is good for: [{ gpio, use: good | careful | input | no, why }].
// input = input only. careful = works, with a catch (why); not given out by itself.
function boardPins(board) {
  const b = publicBoards().find((x) => x.id === board);
  if (!b) return [];
  const shown = new Set([...(b.look?.left || []), ...(b.look?.right || [])].map((l) => /:(\d+)/.exec(l)?.[1]).filter(Boolean).map(Number));
  const all = new Set([...b.gpio, ...Object.keys({ ...b.notes, ...b.reserved, ...b.strapping }).map(Number)].filter((p) => p >= 0));
  return [...all].sort((x, y) => x - y).map((gpio) => {
    const note = b.reserved[gpio] || b.notes[gpio] || "";
    if (!b.gpio.includes(gpio) || /not offered|USB|UART|PSRAM/.test(note) || b.reserved[gpio])
      return { gpio, use: "no", why: note.replace(/ \(not offered\)/, "") || "not available on this board" };
    if (shown.size && !shown.has(gpio)) return { gpio, use: "no", why: "not on the board's pin rows" };
    if (b.inputOnly.includes(gpio)) return { gpio, use: "input", why: "input only; needs a 10 kΩ resistor to 3.3 V" };
    if (gpio in b.strapping) return { gpio, use: "careful", why: "boot pin: the board may not start" + (note ? "; " + note : "") };
    if (note) return { gpio, use: "careful", why: note };
    return { gpio, use: "good", why: "" };
  });
}
// The boards a machine can run on (WiFi, with enough pins to be useful).
const boards = () =>
  publicBoards()
    .filter((b) => ["esp32", "esp8266"].includes(b.family) && boardPins(b.id).filter((p) => p.use !== "no").length >= 8)
    .map((b) => ({ id: b.id, label: b.label }));
// The pins suggested for a board: good ones only; outputs first when they do not all fit.
function defaultPins(machine, board = DEFAULT_BOARD) {
  const list = pinsOf(machine);
  const usable = boardPins(board).filter((p) => p.use === "good" || p.use === "input");
  const order = usable.length >= list.length && !usable.some((p) => p.use === "input")
    ? list
    : [...list.filter((p) => p.dir === "out"), ...list.filter((p) => p.dir === "in")];
  const pins = Object.fromEntries(list.map((p) => [p.key, null]));
  for (const p of order) {
    const i = usable.findIndex((u) => p.dir === "in" || u.use === "good");
    if (i >= 0) pins[p.key] = usable.splice(i, 1)[0].gpio;
  }
  return pins;
}
const defaultIo = (machine, board = DEFAULT_BOARD) => ({ board, active: "high", pins: defaultPins(machine, board) });
// panel.io as saved: the board, and one pin (or null) for each pin of the machine.
function checkIo(machine, io) {
  if (!Object.hasOwn(MACHINES, machine)) return null;
  if (!io || typeof io !== "object") return defaultIo(machine);
  const bad = (m) => Object.assign(Error(m), { status: 400 });
  const board = String(io.board || DEFAULT_BOARD);
  if (!boards().some((b) => b.id === board)) throw bad("I/O pins: this board cannot run the machine.");
  const usable = new Map(boardPins(board).map((p) => [p.gpio, p]));
  const pins = {}, taken = new Map();
  for (const p of pinsOf(machine)) {
    const v = io.pins?.[p.key];
    if (v === undefined || v === null || v === "") {
      pins[p.key] = null;
      continue;
    }
    const u = usable.get(v);
    if (!u || u.use === "no") throw bad(`${p.label}: GPIO ${String(v).slice(0, 10)} cannot be used on this board${u ? ` (${u.why})` : ""}.`);
    if (u.use === "input" && p.dir === "out") throw bad(`${p.label}: GPIO ${v} is input only.`);
    if (taken.has(v)) throw bad(`GPIO ${v} is used twice: ${taken.get(v)} and ${p.label}.`);
    taken.set(v, p.label);
    pins[p.key] = v;
  }
  return { board, active: io.active === "low" ? "low" : "high", pins };
}
// ── The program ──
const OPEN = "// [I/O pins, made by the control panel]";
const CLOSE = "// [end of I/O pins]";
function section(code, text) {
  const a = code.indexOf(OPEN), b = code.indexOf(CLOSE);
  if (a < 0 || b < a) throw Error("This flow has no place for I/O pins.");
  return code.slice(0, a) + OPEN + "\n" + (text ? text + "\n" : "") + code.slice(b);
}
// A machine's flow with these pins (io null: no pins, all simulated).
function applyIo(machine, source, io) {
  const m = MACHINES[machine];
  const flow = structuredClone(source);
  const gone = new Set(flow.nodes.filter((n) => n.type === "pin-in" || n.type === "pin-out").map((n) => n.id));
  flow.nodes = flow.nodes.filter((n) => !gone.has(n.id));
  flow.edges = flow.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  flow.parts = [];
  if (io) flow.board = io.board;
  const code = flow.nodes.find((n) => n.type === "arduino");
  const pins = io?.pins || {};
  const has = (k) => Number.isInteger(pins[k]);
  const board = io && publicBoards().find((b) => b.id === io.board);
  let inY = 260, outY = 260;
  const addIn = (id, name, label, gpio) => {
    flow.parts.push({ id, name: label, type: "gpio-in", pins: { pin: gpio }, config: { pull: board.inputOnly.includes(gpio) || (board.noPull || []).includes(gpio) ? "none" : "pullup", debounce: 30 } });
    flow.nodes.push({ id, type: "pin-in", label: `${label} (GPIO ${gpio})`, name, x: 60, y: inY, config: { kind: "gpio-in", signal: "level", pin: gpio, mode: "change", startup: "level", part: id } });
    flow.edges.push({ from: id, to: code.id });
    inY += 110;
  };
  const addOut = (id, name, label, gpio) => {
    flow.parts.push({ id, name: label, type: "gpio-out", pins: { pin: gpio }, config: { active: io.active } });
    flow.nodes.push({ id, type: "pin-out", label: `${label} (GPIO ${gpio})`, name, x: 600, y: outY, config: { kind: "gpio-out", signal: "on", pin: gpio, mode: "level", part: id } });
    flow.edges.push({ from: code.id, to: id });
    outY += 110;
  };
  const message = [], loop = [];
  const write = (name, i, what) => loop.push(`if (dvShown[${i}] != (${what} ? 1 : 0)) {\n  dvShown[${i}] = ${what} ? 1 : 0;\n  ${name} = dvShown[${i}];\n}`);
  m.devices.forEach((d, i) => {
    const n = i + 1;
    if (has(d.key + ".out")) (addOut(`d${n}out`, `D${n}OUT`, d.label, pins[d.key + ".out"]), write(`D${n}OUT`, i, `dvWant[${i}]`));
    if (has(d.key + ".loop")) (addIn(`d${n}loop`, `D${n}LOOP`, `${d.label}: loopback`, pins[d.key + ".loop"]), message.push(`else if (from == "D${n}LOOP") dvLoopIn[${i}] = value.toInt() == 0;`));
    if (has(d.key + ".limit")) (addIn(`d${n}limit`, `D${n}LIMIT`, `${d.label}: condition`, pins[d.key + ".limit"]), message.push(`else if (from == "D${n}LIMIT") dvLimIn[${i}] = value.toInt() == 0;`));
  });
  (m.sensors || []).forEach((s, i) => {
    if (has(s.key + ".sensor")) (addIn(`sensor${i + 1}`, `SENSOR${i + 1}`, s.label, pins[s.key + ".sensor"]), message.push(`else if (from == "SENSOR${i + 1}") dvSensor[${i}] = value.toInt() == 0;`));
  });
  m.buttons.forEach((b, i) => {
    if (has(b.key + ".button")) (addIn(`key${i + 1}`, `KEY${i + 1}`, b.label, pins[b.key + ".button"]), message.push(`else if (from == "KEY${i + 1}") {\n  if (dvPressed(${i}, value.toInt())) mcCommand("${b.cmd}", ${b.hold ? 1 : 0});${b.hold ? `\n  else if (value.toInt() == 1) mcCommand("${b.cmd}", 0);` : ""}\n}`));
  });
  m.lamps.forEach((l, i) => {
    if (has(l.key + ".lamp")) (addOut(`lamp${i + 1}`, `LAMP${i + 1}`, l.label, pins[l.key + ".lamp"]), write(`LAMP${i + 1}`, m.devices.length + i, `mcLamp(${i})`));
  });
  const flags = (role) => m.devices.map((d) => has(`${d.key}.${role}`)).join(", ");
  code.config.vars = section(code.config.vars, `const bool DV_LOOP[] = {${flags("loop")}}; // has a loopback pin\nconst bool DV_LIMIT[] = {${flags("limit")}}; // has a condition pin${m.sensors ? `\nconst bool DV_SENSOR[] = {${m.sensors.map((s) => has(s.key + ".sensor")).join(", ")}}; // has a sensor pin` : ""}`);
  code.config.message = section(code.config.message, message.join("\n"));
  code.config.loop = section(code.config.loop, loop.join("\n"));
  return flow;
}
// The part of a machine's C/C++ variables that is the same for all (tools use it to
// make the examples): before the machine's own code, and after it.
function deviceCode(machine) {
  const { devices: d, lamps, buttons, sensors } = MACHINES[machine];
  const n = d.length;
  const all = (v, c = n) => Array(c).fill(v).join(", ");
  return {
    before: `// ── The devices: an output, a loopback and a condition (limit) input each ──
const int DV_N = ${n};
const String DV_NAME[] = {${d.map((x) => `"${x.label}"`).join(", ")}};
const float DV_MAX[] = {${d.map((x) => x.max).join(", ")}}; // longest time to the limit, seconds (0 = any)
const bool DV_HOME[] = {${d.map((x) => x.home).join(", ")}}; // the limit must open between two moves
${OPEN}
${CLOSE}
bool dvWant[] = {${all(false)}}; // switched on by the program
bool dvLoopIn[] = {${all(false)}}; // loopback contact closed: it really is on
bool dvLimIn[] = {${all(false)}}; // condition contact closed: at its limit
bool dvOpen[] = {${all(true)}};
bool dvSim[] = {${all(false)}}; // the limit, where it is simulated (no pin)
float dvOn[] = {${all(0)}}; // seconds it has been on
float dvBad[] = {${all(0)}}; // seconds output and loopback differ
int dvShown[] = {${all(-1, n + lamps.length)}}; // what the output pins show
${sensors ? `bool dvSensor[] = {${all(false, sensors.length)}}; // sensor contact closed\n` : ""}int dvKey[] = {${all(0, Math.max(4, buttons.length))}}; // level of each button
String dvFault = "none";
String dvSent = "";
unsigned long dvSentAt = 0;
// On, and its loopback says so.
bool dvOk(int k) {
  if (!dvWant[k] || dvFault != "none") return false;
  return DV_LOOP[k] ? dvLoopIn[k] : dvOn[k] >= 0.2;
}
// Has it reached its limit? sim: what the simulation says, for a device without a pin.
bool dvLimit(int k, bool sim) {
  dvSim[k] = sim;
  if (!dvOk(k)) return false;
  if (!DV_LIMIT[k]) return sim;
  return dvLimIn[k] && (dvOpen[k] || !DV_HOME[k]);
}
// May it start (back from its limit)?
bool dvFree(int k) {
  return !DV_LIMIT[k] || !DV_HOME[k] || !dvLimIn[k];
}
// A button to GND: pressed = it was open (1) and is now closed (0).
bool dvPressed(int k, int level) {
  bool down = level == 0 && dvKey[k] == 1;
  dvKey[k] = level;
  return down;
}`,
    after: `// Checks every device: loopback and time to the limit. A fault switches all of them off.
void dvStep(float dt) {
  for (int k = 0; k < DV_N; k++) {
    if (dvFault != "none") dvWant[k] = false;
    if (!dvLimIn[k]) dvOpen[k] = true;
    else if (!dvWant[k]) dvOpen[k] = false;
    if (dvWant[k]) dvOn[k] += dt;
    else dvOn[k] = 0;
    if (DV_LOOP[k] && dvLoopIn[k] != dvWant[k]) dvBad[k] += dt;
    else dvBad[k] = 0;
    if (dvFault != "none") continue;
    if (dvBad[k] > 1) dvFault = String(dvWant[k] ? "NO LOOPBACK: " : "STILL ON: ") + DV_NAME[k];
    else if (dvWant[k] && DV_LIMIT[k] && DV_MAX[k] > 0 && dvOn[k] > DV_MAX[k]) dvFault = String("NOT AT LIMIT: ") + DV_NAME[k];
  }
  if (dvFault == "none") return;
  mcHalt();
  for (int k = 0; k < DV_N; k++) dvWant[k] = false;
}
// For the control panel's I/O list: one digit for each device (on, loopback, limit).
String dvState() {
  String on = "", loopback = "", limit = "";
  for (int k = 0; k < DV_N; k++) {
    on += dvWant[k] ? "1" : "0";
    loopback += (DV_LOOP[k] ? dvLoopIn[k] : dvOn[k] >= 0.2) ? "1" : "0";
    limit += (DV_LIMIT[k] ? dvLimIn[k] : dvSim[k]) ? "1" : "0";
  }
  Json j;
  j.add("on", on).add("loop", loopback).add("limit", limit);
  return j;
}
void mcCommand(String what, float num) {
  mcSent = 0; // the new state goes out at once
  if (what == "reset") dvFault = "none";
  if (dvFault != "none") return; // first RESET
  mcDo(what, num);
}`,
  };
}
module.exports = { MACHINES, ROLES, DEFAULT_BOARD, OPEN, CLOSE, pinsOf, boardPins, boards, defaultPins, defaultIo, checkIo, applyIo, deviceCode };
