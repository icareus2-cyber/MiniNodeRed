// The board program of a control panel whose widgets are connected to GPIO pins: made from
// the panel (widget.pin, panel.chip), for a phone or a computer beside the board, over
// Bluetooth. public/control/boardlink.js has the list of what a widget can be connected to
// and the other end of the link.
const crypto = require("node:crypto");
const { publicBoards } = require("./boards");
const { boardPins } = require("./machineio");
const L = require("../public/control/boardlink");

const DEFAULT_BOARD = "ttgo-t-display";
const bad = (m) => Object.assign(Error(m), { status: 400 });
// The boards with Bluetooth.
const boards = () => publicBoards().filter((b) => b.family === "esp32").map((b) => ({ id: b.id, label: b.label }));
// The pins of a board: [{ gpio, use, why, adc }] (use: machineio.boardPins()).
function pinsOf(board) {
  const b = publicBoards().find((x) => x.id === board);
  return boardPins(board).map((p) => ({ ...p, adc: b.adc.includes(p.gpio) }));
}
// panel.chip as saved. The key is made here once and stays with the panel.
function checkChip(chip) {
  if (!chip || typeof chip !== "object") return null;
  const board = String(chip.board || DEFAULT_BOARD);
  if (!boards().some((b) => b.id === board)) throw bad("Board and pins: this board has no Bluetooth.");
  const key = /^[A-Za-z0-9]{12,40}$/.test(String(chip.key || "")) ? chip.key : crypto.randomBytes(12).toString("hex");
  return { board, key };
}
// widget.pin as saved (whether the pin fits the board is checked when the program is made).
function checkPin(w) {
  if (!w.pin || typeof w.pin !== "object" || !L.kindsFor(w.type).includes(w.pin.kind)) return null;
  if (w.pin.kind === "alloff") return { kind: "alloff" };
  const gpio = w.pin.gpio;
  return { kind: w.pin.kind, gpio: Number.isInteger(gpio) && gpio >= 0 && gpio < 100 ? gpio : null, active: w.pin.active === "low" ? "low" : "high" };
}
const RESERVED = new Set("PHONE STATE STATEIN LINKED CONFIRM PIN_NR PIN_IS PIN_NAME ORDERS KEY PANEL LINK IN OUT INPUT OUTPUT HIGH LOW TRUE FALSE NULL".split(" "));
const ARROWS = { "▲": "Up", "▼": "Down", "◀": "Left", "▶": "Right", "⬆": "Up", "⬇": "Down", "⬅": "Left", "➡": "Right" };
const cText = (s) => String(s).replace(/^[▲▼◀▶⬆⬇⬅➡]\uFE0F?$/u, (c) => ARROWS[c[0]] || "").replace(/[\r\n\\]+/g, " ").replace(/\*\//g, "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 50);
const cNum = (n) => (Number.isInteger(n) ? n + ".0" : String(n));

function programOf(panel) {
  const list = L.pinned(panel);
  if (!panel.chip || !list.some((w) => w.pin.kind !== "alloff")) throw bad("No widget is connected to a pin yet: click a widget and choose what it is connected to.");
  const board = panel.chip.board, info = new Map(pinsOf(board).map((p) => [p.gpio, p])), taken = new Map();
  const names = new Set(RESERVED);
  const items = list.map((w) => {
    const what = cText(w.label) || w.type;
    let base = what.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 16).replace(/_+$/, "") || w.type.toUpperCase();
    if (!/^[A-Z]/.test(base) || RESERVED.has(base) || base.length < 2) base = (w.type.toUpperCase() + "_" + base).replace(/_+$/, "");
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + i;
    names.add(name);
    const { kind, gpio, active } = w.pin, k = L.KINDS[kind];
    if (kind !== "alloff") {
      const p = info.get(gpio), who = w.label || w.type;
      if (!p || p.use === "no") throw bad(`${who}: GPIO ${gpio} cannot be used on this board${p?.why ? ` (${p.why})` : ""}.`);
      if (p.use === "input" && k.dir !== "in" && k.dir !== "adc") throw bad(`${who}: GPIO ${gpio} is input only.`);
      if (k.dir === "adc" && !p.adc) throw bad(`${who}: GPIO ${gpio} is not an analog input on this board.`);
      if (taken.has(gpio)) throw bad(`GPIO ${gpio} is used twice: ${taken.get(gpio)} and ${who}.`);
      taken.set(gpio, who);
    }
    return { id: w.id, name, v: "v" + name, what, kind, gpio, active, use: info.get(gpio)?.use, ...L.range(w) };
  });
  // A board with a colour display of its own (TTGO T-Display) shows the link and what it got.
  const screen = (publicBoards().find((b) => b.id === board)?.display?.width || 0) >= 200;
  // On the TTGO a phone that is new is allowed by a press of its Button 1 (GPIO 0), once;
  // the board remembers it in its flash (lib/keepfw.js).
  const confirm = board === "ttgo-t-display";
  const nodes = [], parts = [], edges = [];
  let inY = 180, outY = 40;
  for (const t of items) {
    if (t.kind === "alloff") continue;
    const id = "p" + (parts.length + 1), label = `${t.what} (GPIO ${t.gpio})`;
    const part = (type, config, pin = "pin") => parts.push({ id, type, name: label, pins: { [pin]: t.gpio }, config });
    const out = (kind, signal, more = {}) => {
      nodes.push({ id, type: "pin-out", label, name: t.name, x: 700, y: outY, config: { kind, signal, pin: t.gpio, part: id, io: "real", ...more } });
      edges.push({ from: "panel", to: id });
      outY += 110;
    };
    const input = (kind, signal, more = {}) => {
      nodes.push({ id, type: "pin-in", label, name: t.name, x: 40, y: inY, config: { kind, signal, pin: t.gpio, part: id, ...more } });
      edges.push({ from: id, to: "panel" });
      inY += 110;
    };
    if (["out", "hold", "pulse"].includes(t.kind)) (part("gpio-out", { active: t.active, keep: "off" }), out("gpio-out", "on", { mode: "level" }));
    else if (t.kind === "pwm") (part("gpio-out", { active: t.active, keep: "off" }), out("gpio-out", "brightness"));
    else if (t.kind === "servo") (part("servo", {}), out("servo", "angle"));
    else if (t.kind === "in") (part("button", { pull: t.use === "input" ? "none" : t.active === "high" ? "pulldown" : "pullup", debounce: 30 }), input("button", "level", { mode: "change", startup: "change" }));
    else if (t.kind === "adc") (part("potentiometer", {}), input("potentiometer", "value", { interval: 500, bits: "native" }));
    else if (t.kind === "temp") (part("ds18b20", {}, "data"), input("ds18b20", "temperature", { decimals: 1, interval: 2000, unit: "c" }));
  }
  const of = (...k) => items.filter((t) => k.includes(t.kind));
  const OUTS = of("out", "hold", "pulse", "pwm", "servo");
  const top = (t) => (t.kind === "servo" ? 180 : 255);
  const say = (t) => (["out", "hold", "pulse", "in"].includes(t.kind) ? `tell("${t.id}", ${t.v} ? "1" : "0");` : `tell("${t.id}", String(${t.v}, 2));`);
  const off = (t) => (["pwm", "servo"].includes(t.kind) ? `${t.v} = ${cNum(t.min)}; ${t.name} = 0;` : `${t.v} = false; ${t.name} = false;`);
  const order = (t) => {
    if (t.kind === "alloff") return "allOff();";
    if (t.kind === "pwm" || t.kind === "servo")
      return `${t.v} = constrain(x.toFloat(), ${cNum(t.min)}, ${cNum(t.max)});
    ${t.name} = int((${t.v} - ${cNum(t.min)}) * ${top(t)} / ${cNum(t.max - t.min)} + 0.5); // ${cNum(t.min)} ... ${cNum(t.max)} is 0 ... ${top(t)}
    ${say(t)}`;
    if (t.kind === "pulse") return `if (x == "1") { ${t.v} = true; ${t.name} = true; at${t.name} = millis(); }\n    ${say(t)}`;
    return `${t.v} = x == "1";\n    ${t.name} = ${t.v};\n    ${say(t)}`;
  };
  // What the display says of an output: its pin, ON / OFF or how much, and its name.
  const seen = (t) => {
    if (!screen || t.kind === "alloff") return "";
    const share = (n) => `String(int((${t.v} - ${cNum(t.min)}) * ${n} / ${cNum(t.max - t.min)} + 0.5))`;
    const how = t.kind === "pwm" ? `String("PWM ") + ${share(100)} + "%"` : t.kind === "servo" ? `String("SERVO ") + ${share(180)}` : `${t.v} ? "{green}ON" : "{red}OFF"`;
    return ` show("GPIO ${t.gpio}", ${how}, "${t.what.slice(0, 19).trim().replace(/"/g, "'")}");`;
  };
  const vars = `// Made by the control panel "${cText(panel.name)}": each widget and its pin.
${items.map((t) => `//   ${t.id.padEnd(10)} ${t.what.padEnd(20)} ${t.kind === "alloff" ? "all outputs off" : `GPIO ${t.gpio}  ${{ out: "on / off", hold: "on while held", pulse: "on for half a second", pwm: "PWM", servo: "servo", in: "input", adc: "analog input", temp: "DS18B20" }[t.kind]}${t.active === "low" && L.KINDS[t.kind].dir === "out" && t.kind !== "servo" ? ", on = LOW" : ""}`}`).join("\n")}
// The key of this panel. It never travels: the page answers a new number with a code.
String KEY = "${panel.chip.key}";
const unsigned long PULSE = 500;   // ms
const unsigned long LET_GO = 2000; // ms without a word from the page: held buttons are let go
const unsigned long LEAVE = 6000;  // ms without a word from the page: it must show its key again
uint32_t ask = 0;
bool ready = false;                // the page has shown the key
${screen ? "bool shown = false;\n" : ""}${confirm ? `// A new phone waits here until Button 1 is pressed.
bool waiting = false, wasDown = false, allowed = false;
String who = "";
unsigned long waitAt = 0;
` : ""}unsigned long heard = 0, sent = 0, all = 0;
String out = "";                   // lines waiting for the page
${items.filter((t) => t.kind !== "alloff").map((t) => (["pwm", "servo", "adc", "temp"].includes(t.kind) ? `double ${t.v} = ${t.kind === "temp" ? "-127.0" : cNum(t.min)};` : `bool ${t.v} = false;`) + (t.kind === "pulse" ? ` unsigned long at${t.name} = 0;` : "")).join("\n")}
uint32_t rol(uint32_t x, int b) { return (x << b) | (x >> (32 - b)); }
uint32_t keyPart(uint32_t h) {
  for (unsigned int i = 0; i < KEY.length(); i++) {
    h = h ^ (uint8_t)KEY[i];
    h = h * 16777619UL;
  }
  return h;
}
// HalfSipHash-2-4 of the number, with the key.
uint32_t codeFor(uint32_t m) {
  uint32_t k0 = keyPart(2166136261UL), k1 = keyPart(2538058380UL);
  uint32_t v0 = k0, v1 = k1, v2 = 0x6c796765UL ^ k0, v3 = 0x74656462UL ^ k1;
  uint32_t last = 0x04000000UL;
  for (int r = 0; r < 8; r++) {
    if (r == 0) v3 = v3 ^ m;
    if (r == 2) { v0 = v0 ^ m; v3 = v3 ^ last; }
    if (r == 4) { v0 = v0 ^ last; v2 = v2 ^ 0xffUL; }
    v0 = v0 + v1; v1 = rol(v1, 5); v1 = v1 ^ v0; v0 = rol(v0, 16);
    v2 = v2 + v3; v3 = rol(v3, 8); v3 = v3 ^ v2;
    v0 = v0 + v3; v3 = rol(v3, 7); v3 = v3 ^ v0;
    v2 = v2 + v1; v1 = rol(v1, 13); v1 = v1 ^ v2; v2 = rol(v2, 16);
  }
  return (v1 ^ v3) % 1000000000UL;
}
void tell(String id, String x) {
  if (ready) out = out + id + "=" + x + "\\n";
}
void tellAll() {
${items.filter((t) => t.kind !== "alloff").map((t) => "  " + (t.kind === "temp" ? `if (${t.v} > -100) ` : "") + say(t)).join("\n")}
}
${screen ? `// The display: the pin of the last order, how it is now, its name, and how many orders.
String last = "", lastOrder = "";
int orders = 0;
void show(String pin, String how, String name) {
  if (pin + how == last) return; // (a held button says so again and again)
  last = pin + how;
  PIN_NR = pin;
  PIN_IS = how;
  PIN_NAME = name;
}
` : ""}void letGo() { // buttons that work only while held
${of("hold").map((t) => `  if (${t.v}) { ${off(t)} ${say(t)}${seen(t)} }`).join("\n")}
}
void allOff() {
${OUTS.map((t) => "  " + off(t)).join("\n")}
${screen ? `  show("All GPIO", "{red}OFF", "");\n` : ""}  tellAll();
}
// What the page asks: a widget and its new value.
void order(String id, String x) {
  if (id == "gyro") { // the angles of a phone: X Y Z, in degrees
${screen ? `    int a = x.indexOf(' '), b = x.lastIndexOf(' ');
    if (a > 0 && b > a) {
      last = "";
      PIN_NR = String("X ") + x.substring(0, a);
      PIN_IS = String("{yellow}Y ") + x.substring(a + 1, b);
      PIN_NAME = String("Z ") + x.substring(b + 1) + "   gyro";
    }
` : ""}    tell("gyro", x);
    return;
  }
  ${items.filter((t) => ["out", "hold", "pulse", "pwm", "servo", "alloff"].includes(t.kind)).map((t) => `if (id == "${t.id}") { // ${t.what}\n    ${order(t)}${seen(t)}\n  }`).join(" else ")}
${screen ? `  if (id + x != lastOrder) { lastOrder = id + x; orders++; ORDERS = String("Orders: ") + String(orders); }\n` : ""}}`;
  const message = `// A line from the page (Bluetooth).
if (from == "PHONE") {
  String v = value;
  v.trim();
  if (v == "hello") {
    letGo();
    ready = false;${confirm ? "\n    waiting = false;" : ""}
    ask = (uint32_t)random(1, 2147483647);
    out = String("ask ") + String(ask) + "${confirm ? " c" : ""}\\n";
  } else if (v.startsWith("key ")) {
${confirm ? `    int s = v.indexOf(' ', 4); // key <code> <this phone's own mark>
    String code = s > 0 ? v.substring(4, s) : v.substring(4);
    who = s > 0 ? v.substring(s + 1) : String("");
    bool good = ask != 0 && code == String(codeFor(ask));
    ask = 0; // a code works once
    heard = millis();
    if (good && !phoneIsPaired(who)) {
      waiting = true;
      allowed = false;
      waitAt = millis();
      wasDown = true; // (let go first, if it is down now)
      last = "";
      PIN_NR = "New phone";
      PIN_IS = "{yellow}Button 1?";
      PIN_NAME = "Press it to allow";
      out = "confirm\\n";
      return;
    }
    ready = good;` : `    ready = ask != 0 && v.substring(4) == String(codeFor(ask));
    ask = 0; // a code works once
    heard = millis();`}
    out = ready ? "ok ${L.versionOf(panel)}\\n" : "no\\n";
    if (ready) tellAll();
${confirm ? `  } else if (waiting && v == "allow") {
    allowed = true; // the active phone says so, in place of Button 1
  } else if (waiting) {
    heard = millis(); // it still waits
` : ""}  } else if (!ready) {
    out = "locked\\n";
  } else {
    heard = millis();
    int s = v.indexOf(' ');
    if (s > 0) order(v.substring(0, s), v.substring(s + 1));
  }
}`;
  const loop = `if (millis() - heard > LET_GO) letGo();
if (ready && millis() - heard > LEAVE) ready = false;
${confirm ? `if (waiting) {
  bool down = bool(CONFIRM);
  if (allowed || (down && !wasDown)) {
    waiting = false;
    if (who.length() >= 8) phonePair(who, who, "");
    ready = true;
    heard = millis();
    out = "ok ${L.versionOf(panel)}\\n";
    tellAll();
    PIN_NR = "Phone";
    PIN_IS = "{green}ALLOWED";
    PIN_NAME = "";
  } else if (millis() - waitAt > 60000 || millis() - heard > LEAVE) {
    waiting = false;
    out = "no press\\n";
    PIN_NR = "New phone";
    PIN_IS = "{red}not allowed";
    PIN_NAME = "";
  }
  wasDown = down;
}
` : ""}${of("pulse").map((t) => `if (${t.v} && millis() - at${t.name} >= PULSE) { ${off(t)} ${say(t)}${seen(t)} }`).join("\n")}
${of("in").map((t) => `if (bool(${t.name}) != ${t.v}) { ${t.v} = !${t.v}; ${say(t)} }`).join("\n")}
${of("adc").map((t) => `{ double now = ${cNum(t.min)} + double(${t.name}) * ${cNum(t.max - t.min)} / 4095.0; if (fabs(now - ${t.v}) > ${(t.max - t.min) / 250}) { ${t.v} = now; ${say(t)} } }`).join("\n")}
${of("temp").map((t) => `if (double(${t.name}) != 0.0 && double(${t.name}) != ${t.v}) { ${t.v} = double(${t.name}); ${say(t)} }`).join("\n")}
if (ready && millis() - all > 5000) { all = millis(); tellAll(); }
${screen ? `if (ready != shown) { shown = ready; LINKED = ready ? "{green}CONNECTED" : "{yellow}Bluetooth: waiting"; }
` : ""}if (out.length() > 0 && millis() - sent > 60) {
  sent = millis();
  STATE = out.substring(0, out.length() - 1);
  out = "";
}`.replace(/\n{2,}/g, "\n");
  const ble = ("MF " + cText(panel.name).replace(/[^A-Za-z0-9 _.-]/g, "").trim()).slice(0, 20).trim();
  nodes.unshift(
    { id: "phone", type: "ble-phone", label: "Panel (Bluetooth)", name: "PHONE", x: 40, y: 60, config: { name: ble.length > 3 ? ble : "MF panel" } },
    { id: "panel", type: "arduino", label: "Panel program", name: "PANEL", x: 360, y: 160, config: { vars, setup: "", message, loop, error: "" } },
    { id: "st", type: "link-out", label: "Lines to the panel", name: "STATE", x: 700, y: outY, config: { link: "panelstate" } },
    { id: "sti", type: "link-in", label: "Lines to the panel", name: "STATEIN", x: 40, y: inY, config: { link: "panelstate" } },
  );
  if (screen) {
    const text = (id, label, name, row, size, color, initial) => nodes.push({ id, type: "display", label, name, x: 980, y: 40 + 110 * row, config: { row, size, color, label: "", initial } });
    text("linked", "Bluetooth", "LINKED", 0, "2", "yellow", "Bluetooth: waiting");
    text("pinnr", "Pin", "PIN_NR", 1, "3", "white", (cText(panel.name) || "Panel").slice(0, 12));
    text("pinis", "ON / OFF or how much", "PIN_IS", 3, "3", "cyan", "Ready");
    text("pinname", "Its name", "PIN_NAME", 5, "2", "white", "");
    text("orders", "Number of orders", "ORDERS", 6, "2", "yellow", "Orders: 0");
    for (const id of ["linked", "pinnr", "pinis", "pinname", "orders"]) edges.push({ from: "panel", to: id });
  }
  if (confirm) {
    nodes.push({ id: "confirm", type: "pin-in", label: "Button 1: allow a new phone (GPIO 0)", name: "CONFIRM", x: 40, y: inY + 110, config: { kind: "button", signal: "level", pin: 0, part: "confirm", mode: "change", startup: "change" } });
    parts.push({ id: "confirm", type: "button", name: "Button 1 (GPIO 0)", pins: { pin: 0 }, config: { pull: "pullup", debounce: 30 } });
    edges.push({ from: "confirm", to: "panel" });
  }
  edges.push({ from: "phone", to: "panel" }, { from: "panel", to: "st" }, { from: "sti", to: "phone" });
  return { name: (cText(panel.name) || "Panel") + " · Bluetooth", board, nodes, edges, parts, mqtt: false };
}
module.exports = { DEFAULT_BOARD, boards, pinsOf, checkChip, checkPin, programOf };
