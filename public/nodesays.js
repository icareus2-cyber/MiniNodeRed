// ── What a box does, in plain words ─────────────────────────────────────────
// Many boxes need no code at all. Click one and it says itself what it does, with its own
// settings: "LED lights up when it gets 1 or any text. It stays on until it gets
// 0 or off." Shown at the top of its Properties, and used for the document in
// 📄 In words (words.js).
const saysTime = (ms) => (Number(ms) >= 1000 && Number(ms) % 100 === 0 ? `${Number(ms) / 1000} s` : `${ms} ms`);
const saysEvery = (ms) => (Number(ms) === 1000 ? "every second" : `every ${saysTime(ms)}`);
const saysList = (names, or = "and") => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${or} ${names.at(-1)}`);
const ON = "1 or on",
  OFF = "0 or off";
// n: the node, with its settings. x: { part, sig: a pin node's part and signal, from: [names
// wired into it], code: its code is still a template or empty }. → text ("" = nothing to say)
const SAYS = {
  "pin-in"(c, { part, sig }) {
    if (!part) return "No part on it yet: choose one below.";
    if (part.type === "button" || part.type === "gpio-in") {
      if (part.type === "button" && part.config?.pull === "none") return c.mode === "interval" ? `Looks at ${part.name} ${saysEvery(c.interval)} and sends 1 or 0.` : `Sends 1 or 0 each time ${part.name} changes.`;
      const low = part.config?.pull !== "pulldown";
      const values = part.type === "button" ? `${low ? 0 : 1} when pressed, ${low ? 1 : 0} when let go` : "1 when the pin has voltage, 0 when it has none";
      return c.mode === "interval" ? `Looks at ${part.name} ${saysEvery(c.interval)} and sends ${values}.` : `Sends ${values}. In between it sends nothing.`;
    }
    if (part.type === "uart") return `Sends on each line of text that arrives at ${part.name}.`;
    const unit = sig.key === "temperature" ? (c.unit === "f" ? " in °F" : " in °C") : sig.unit === "JSON" || sig.unit === "raw ADC" ? "" : ` in ${sig.unit}`;
    return `Measures ${saysEvery(c.interval)}: sends the ${sig.label.replace(/^value$/, "reading (a number)")}${unit} of ${part.name}.`;
  },
  "pin-out"(c, { part, sig }) {
    if (!part) return "No part on it yet: choose one below.";
    const who = part.name;
    if (sig.key === "on") {
      if (c.mode === "pulse") return `Each value it gets switches ${who} on for ${saysTime(c.width)}; then it goes off by itself.`;
      if (part.type === "relay") return `${who} goes on when it gets ${ON}, and off when it gets ${OFF}. Any other text changes nothing.`;
      const verb = part.type === "led" ? "lights up" : part.type === "buzzer" ? "sounds" : "goes on";
      return `${who} ${verb} when it gets 1 or any text. It stays on until it gets ${OFF}.`;
    }
    const moves = {
      brightness: `Sets how bright ${who} is: 0 is off, 255 is full. It stays so until the next number.`,
      color: `${who} takes the colour it gets, such as red or #ff8000; off makes it dark. It stays so until the next one.`,
      angle: part.type === "servo" ? `${who} turns to the angle it gets (in degrees) and holds it.` : `${who} turns by the angle it gets (in degrees), then stops.`,
      percent: `${who} goes to the position it gets: 0 is one end, 100 the other.`,
      us: `${who} gets a pulse as wide as the number says, in µs.`,
      speed: `${who} runs at the speed it gets: -100 to 100, 0 stops it.`,
      angleTo: `${who} goes to the angle it gets (in degrees), then stops.`,
      distance: `${who} moves by as many mm as it gets, then stops.`,
      distanceTo: `${who} goes to the place it gets (in mm), then stops.`,
      steps: `${who} moves by as many steps as it gets, then stops.`,
      position: `${who} goes to the step it gets, then stops.`,
      rpm: `${who} keeps turning at the speed it gets (turns a minute); 0 stops it.`,
      text: `Shows what it gets on ${who}. It stays there until the next text.`,
      tx: `Sends each text it gets out of ${who}.`,
      append: `Adds each value it gets as a line to the file ${c.file || "/log.csv"}.`,
    };
    return moves[sig.key] || "";
  },
  inject: (c) => `Sends “${c.payload}”${Number(c.interval) ? ` ${saysEvery(c.interval)}, and` : ""} when you click it.`,
  "terminal-out": () => "Shows each value it gets as a line in the terminal on the PC, over USB.",
  terminal: (c) => `Type “${c.command} hello” in the terminal: it sends hello.`,
  "mqtt-in": (c) => ({ espnow: "Sends on what another ESP board sends by ESP-NOW", i2c: "Sends on what the other chip sends over I2C", local: `Sends on every message for “${c.topic}” of this board's own broker` })[c.protocol] ?? `Sends on every message that arrives for “${c.topic}”`,
  "mqtt-out": (c, x) => ({ espnow: "Sends each value it gets to the other ESP boards by ESP-NOW", i2c: "Sends each value it gets to the other chip over I2C", local: `Sends each value it gets as “${c.topic}” to the devices on this board's own broker` })[c.protocol] ?? `Sends each value it gets to the broker as “${c.topic}”${x?.camera ? (c.camera === "address" ? " (from the camera: only the picture's address)" : ` (from the camera: the picture itself, at most one every ${(Number(c.cameraEvery) || 2000) / 1000} s)`) : ""}${c.retain === "yes" ? ", and the broker keeps the last one" : ""}`,
  "ble-in": () => "Sends on what the other board sends by Bluetooth.",
  "ble-out": () => "Sends each value it gets to the other board by Bluetooth.",
  "ble-phone": () => "Sends on each line the phone sends by Bluetooth. What it gets goes to the phone.",
  "web-in": (c) => `Sends on what the web page (or another program) sends as “${c.name}”.`,
  "web-out": (c) => `Keeps the last value it gets: the web page shows it as “${c.name}”.`,
  "web-page": (c) => `The board shows this page at its address${c.path && c.path !== "/" ? c.path : ""}.`,
  hotspot: (c) => `The board makes a WiFi network of its own, called “${c.ssid}”.`,
  "pulse-train": (c) => `Sends 1 for ${saysTime(c.high)}, then 0 for ${saysTime(c.low)}, ${Number(c.count) ? `${c.count} times` : "again and again"}.`,
  threshold: (c) => `Lets a number through when it is ${c.value} or more. A smaller one stops here.`,
  compare: (c) =>
    `Lets the value through when it ${{ gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most", eq: "is the same as", neq: "is not", contains: "contains" }[c.op]} “${c.value}”. Any other stops here: what comes after keeps its last state.`,
  scale: (c) => `Turns ${c.inMin} to ${c.inMax} into ${c.outMin} to ${c.outMax}.`,
  throttle: (c) => `Lets one value through, then none for ${saysTime(c.interval)}.`,
  logic(c, { from }) {
    const all = from.length > 1 ? saysList(from) : "all its inputs",
      any = from.length > 1 ? saysList(from, "or") : "one of its inputs",
      one = from.length === 1 ? from[0] : "its input",
      t = saysTime(c.time);
    return {
      and: `Sends 1 only while ${all} are on; otherwise 0.`,
      or: `Sends 1 while ${any} is on; 0 when none is.`,
      xor: from.length > 2 ? "Sends 1 while an odd number of its inputs is on; otherwise 0." : "Sends 1 while only one of its two inputs is on; otherwise 0.",
      nand: `Sends 0 only while ${all} are on; otherwise 1.`,
      nor: `Sends 1 only while ${all} are off; otherwise 0.`,
      xnor: from.length > 2 ? "Sends 1 while an even number of its inputs is on; otherwise 0." : "Sends 1 while its two inputs are the same; otherwise 0.",
      not: `Turns it round: 1 while ${one} is off, 0 while it is on.`,
      sr: `${c.set || "Set"} switches it on, ${c.reset || "Reset"} switches it off. In between it stays as it is.`,
      toggle: `Each time ${one} goes on, it changes: off, on, off …`,
      d: `Each time ${c.clock || "Clock"} goes on, it takes over the value of ${c.data || "Data"} and keeps it.`,
      ton: `Sends 1 when ${one} has been on for ${t}; 0 as soon as it goes off.`,
      tof: `Sends 1 as soon as ${one} is on; 0 when it has been off for ${t}.`,
      tp: `Each time ${one} goes on, it sends 1 for ${t}, then 0.`,
    }[c.fn];
  },
  timer(c, { from }) {
    const set = c.set || from[0] || "its input";
    const s = (t) => `${Number(t)} s`;
    return `When ${set} goes ${c.setEdge === "falling" ? "off" : "on"}, it ${Number(c.t1) ? `waits ${s(c.t1)}, then ` : ""}sends 1 for ${s(c.t2)}, then 0.${c.reset ? ` ${c.reset} stops it.` : ""}`;
  },
  counter: (c, { from }) =>
    `Counts each time ${c.count || from[0] || "its input"} ${{ rising: "goes on", falling: "goes off", any: "sends something" }[c.countOn]}. At ${saysList([c.preset1, c.preset2, c.preset3].map(String))} it sends a short 1 from output 1, 2 and 3.${c.reset ? ` ${c.reset} sets it back to 0.` : ""}`,
  template: (c) => (String(c.template).trim() === "{{payload}}" ? "Sends the value on as it is. Write a text around {{payload}} to change that." : `Puts the value into a text, in place of {{payload}}: ${String(c.template).slice(0, 80)}`),
  "link-out": (c) => `Jumps to every Link in called “${c.link}”: a wire you do not see.`,
  "link-in": (c) => `Goes on from the Link out called “${c.link}”: a wire you do not see.`,
  arduino: (c, { from, code, template }) =>
    (template ? template + " " : code === "empty" ? "Does nothing yet: ⚙ Gen code writes its code, or you do. " : code ? "Passes its inputs to its outputs until you write its code. " : "Runs its own code. ") + (from.length ? `It runs each time ${saysList(from, "or")} sends a value.` : String(c.loop || "").trim() ? "It works by itself, all the time." : "It runs each time a value comes in."),
  display: (c) => `Shows the value it gets on row ${c.row} (0 = top) of the board's screen${c.label ? `, after “${c.label}”` : ""}, until the next one.`,
  pwa: () => "Sends on each key pressed on the phone's page. What it gets is shown on the phone.",
  "voice-in": () => "Listens. When it hears one of the commands below, it sends that command.",
  speak: () => "Says the text it gets aloud.",
  camera: (c) => `Takes a picture each time its trigger (left dot) goes from 0 to 1${Number(c.every) > 0 ? `; with nothing wired there, by itself every ${c.every} ms` : ""}. Where the picture is goes out on the right.`,
  debug: () => "Shows every value it gets, here and in the console. It changes nothing.",
  status: () => "Shows a line on its screen for each box that has “Show on the Status display” ticked.",
  "test-switch": () => "Click it: it sends 1, and 0 at the next click.",
  "test-button": () => "Sends 1 while you hold it down, 0 when you let go.",
  "func-gen": (c) => `Sends a ${c.wave} wave as numbers, ${saysEvery(c.interval)}, to try things out.`,
  "test-scope": () => "Draws the numbers it gets as a line over time.",
  "test-screen": () => "Shows the picture or the text it gets.",
  "usb-out": () => "Sends each value it gets to the PC over the USB cable.",
};
function saysOf(n, x) {
  let text = "";
  try {
    text = SAYS[n.type]?.(n.config || {}, { from: [], ...x }) || "";
  } catch {} // a setting it does not know: better nothing than something wrong
  return text && !/[.!?…]$/.test(text) ? text + "." : text;
}
if (typeof module !== "undefined") module.exports = { SAYS, saysOf };
// What a ready template does (its first lines say which one it is), also after a number in
// it was changed.
const codeTemplateHelp = (n) => {
  const top = String(n.config.vars || "").split("\n", 2);
  const when = /^bool yes = .* (>=|<=|>|<) level;$/m.exec(n.config.message || ""); // nextstep.js
  const level = /float level = ([-\d.]+);/.exec(n.config.vars || "");
  if (when && level) return `Sends 1 when the number is ${{ ">": "more than", ">=": "at least", "<": "less than", "<=": "at most" }[when[1]]} ${Number(level[1])}, otherwise 0.`;
  return CODE_TEMPLATES.find((t) => top.includes(`// ${t.label}. ${t.help}`))?.help || "";
};
// For a node of the flow on screen.
function nodeSays(n) {
  const from = upstreamOf(n).map((m) => m.name);
  const at = isPinNode(n) ? pinNodeSignal(n, periBoard()) : null;
  return saysOf(n, { from: [...new Set(from)], camera: upstreamOf(n).some((m) => m.type === "camera"), part: at?.part, sig: at?.sig, template: n.type === "arduino" && codeTemplateHelp(n), code: n.type === "arduino" && codeUntouched(n) && (/^\s*[^\s/]/m.test(n.config.message || "") || "empty") });
}
// The box at the top of its Properties; render() brings it up to date after an edit.
function nodeSaysBox(n) {
  const box = el("div", "node-says");
  box.dataset.node = n.id;
  fillNodeSays(box, n);
  return box;
}
function fillNodeSays(box, n) {
  const text = nodeSays(n);
  box.hidden = !text;
  const nodes = (e) => flow.nodes.find((m) => m.id === e)?.name;
  const from = [...new Set(flow.edges.filter((e) => e.to === n.id).map((e) => nodes(e.from)))].filter(Boolean);
  const to = [...new Set(flow.edges.filter((e) => e.from === n.id).map((e) => nodes(e.to)))].filter(Boolean);
  const wires = [from.length && `It gets its values from ${saysList(from)}.`, to.length && `It sends to ${saysList(to)}.`].filter(Boolean).join(" ");
  const line = box.dataset.text === text + wires;
  if (line) return;
  box.dataset.text = text + wires;
  box.replaceChildren(el("p", "", text));
  if (wires) box.append(el("p", "muted", wires));
}
function refreshNodeSays() {
  for (const box of document.querySelectorAll(".node-says")) {
    const n = flow.nodes.find((m) => m.id === box.dataset.node);
    if (n) fillNodeSays(box, n);
  }
}
