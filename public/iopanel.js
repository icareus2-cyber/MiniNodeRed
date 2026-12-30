// ── Inputs and outputs of the board, on screen ──
// One panel in ↥ Upload & 🧪 Test and in each window of 🧪 Test board: the flow's
// commands, what it sends and receives (protocol, topic, content), its input pins as small
// buttons, sliders and fields, and its output pins as lamps and values, each with its GPIO.
// Only what the flow uses shows.
// It works on the simulated board (▶ Simulate) or on the real chip over the serial port. In
// Serial I/O mode (uploaded With Simulate, or a jumper on the board; lib/iomodefw.js) the chip runs the program and
// all pins are worked from here; without the jumper it works its real pins, and the panel
// shows the mode. Loaded before app.js; it runs only after load.
const IO_PROTOCOL = { mqtt: "MQTT", local: "Local MQTT", espnow: "ESP-NOW", i2c: "I2C" };

// Does the program use the text typed after a command? No only when that is certain: the
// command goes to C/C++ nodes alone, and their code for it (if (from == "NAME") { … }) never
// reads value. Such a command (ping) gets a button without a text field.
function ioTakesText(flow, n) {
  const to = flow.edges.filter((e) => e.from === n.id).map((e) => flow.nodes.find((x) => x.id === e.to));
  if (!n.name || !to.length || !to.every((x) => x?.type === "arduino")) return true;
  return to.some((x) => {
    const c = x.config || {};
    const clean = (t) => String(t || "").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    // if (from == "GO") n++;  is read as  if (from == "GO") { n++; }
    let code = clean(c.message),
      mine = false;
    for (const m of [...code.matchAll(/if\s*\(\s*from\s*==/g)].reverse()) {
      let at = code.indexOf("(", m.index) + 1;
      for (let depth = 1; depth && at < code.length; at++) depth += code[at] === "(" ? 1 : code[at] === ")" ? -1 : 0;
      const end = code.indexOf(";", at) + 1;
      if (/^\s*(\{|if\b|for\b|while\b|switch\b)/.test(code.slice(at)) || !end) continue;
      code = code.slice(0, at) + " {" + code.slice(at, end) + " }" + code.slice(end);
    }
    // Takes out each top-level if (from == "…" …) { … }; what is left runs for every input.
    for (let m; (m = /if\s*\(\s*from\s*==\s*"(\w+)"([^{};]*)\)\s*\{/.exec(code)); ) {
      let end = m.index + m[0].length;
      for (let depth = 1; depth && end < code.length; end++) depth += code[end] === "{" ? 1 : code[end] === "}" ? -1 : 0;
      if (m[1] === n.name) {
        mine = true;
        if (/\bvalue\b/.test(code.slice(m.index, end)) || m[2].includes("||")) return true;
      } else if (m[2].includes("||")) return true;
      code = code.slice(0, m.index) + code.slice(end);
    }
    return !mine || /\bvalue\b|\belse\b/.test(code) || new RegExp(`\\b${n.name}\\b`).test(clean(c.message).replace(/"\w*"/g, "") + clean(c.loop));
  });
}
// The Debug node that shows what a command gave (not across a radio), or null.
function ioAnswer(flow, id) {
  const seen = new Set(),
    todo = [id];
  while (todo.length) {
    const at = todo.shift();
    if (seen.has(at)) continue;
    seen.add(at);
    const n = flow.nodes.find((x) => x.id === at);
    if (n?.type === "debug" || n?.type === "terminal-out") return at;
    if (n && !/^(mqtt|ble)-/.test(n.type)) todo.push(...flow.edges.filter((e) => e.from === at).map((e) => e.to));
  }
  return null;
}

// A lamp, relay or the like: on and off are all it takes.
const ioSwitched = (n) => n?.type === "digital-write" || (n?.type === "pin-out" && ["led", "relay", "buzzer", "gpio-out"].includes(n.config.kind) && n.config.signal === "on");
// A message that gets through the first Threshold or Compare after a box ("open" for
// "= open"), to start with in its field; "1" when nothing there says what it expects.
function ioExample(flow, id) {
  for (const e of flow.edges) {
    if (e.from !== id) continue;
    const n = flow.nodes.find((x) => x.id === e.to),
      { op, value } = n?.config || {};
    if (ioSwitched(n)) return "on";
    if (n?.type === "rgb-write" || n?.config?.kind === "rgbled") return "green";
    if (n?.type === "threshold") return String(value);
    if (n?.type !== "compare" || op === "neq") continue;
    return op === "gt" ? String(Number(value) + 1) : op === "lt" ? String(Number(value) - 1) : String(value);
  }
  return "1";
}

// What the panel shows, from the flow (no page needed, for tests). hw(n): the node as the
// hardware it is (peripherals.js pinNodeHardware).
// board: its own RGB LED is marked (own): it works in every mode.
function ioModel(flow, hw = (n) => n, board = null) {
  const link = (n) => {
    const c = n.config || {};
    if (/^ble-/.test(n.type)) return { protocol: "Bluetooth", to: c.link || "" };
    const protocol = c.protocol || "mqtt";
    return { protocol: IO_PROTOCOL[protocol] || protocol, to: protocol === "i2c" ? `address ${c.address ?? 8}` : String(c.topic || "") };
  };
  const from = (id) => flow.edges.filter((e) => e.to === id).map((e) => flow.nodes.find((n) => n.id === e.from)).filter(Boolean);
  const m = { commands: [], sends: [], receives: [], inputs: [], outputs: [] };
  // What Debug and Terminal out show, unless a command's own row shows it already.
  const answers = new Set(flow.nodes.filter((n) => n.type === "terminal" && !ioTakesText(flow, n)).map((n) => ioAnswer(flow, n.id)));
  for (const raw of flow.nodes) {
    const n = hw(raw);
    const row = { id: raw.id, label: raw.label || raw.name || raw.type };
    const pin = Number.isInteger(n.config?.pin) && n.config.pin >= 0 ? n.config.pin : null;
    if (raw.type === "terminal") {
      if (!raw.config?.command) continue;
      // What it sends is told in its own row when it is wired to a Radio out.
      const radio = flow.edges.filter((e) => e.from === raw.id).map((e) => flow.nodes.find((x) => x.id === e.to)).find((x) => /^(mqtt|ble)-out$/.test(x?.type));
      m.commands.push({ ...row, word: raw.config.command, ...(radio ? link(radio) : {}), ...(ioTakesText(flow, raw) ? {} : { button: true, answer: ioAnswer(flow, raw.id) }) });
    } else if (/^(mqtt|ble)-out$/.test(raw.type)) {
      const sources = from(raw.id);
      if (!sources.length || !sources.every((x) => x.type === "terminal")) m.sends.push({ ...row, ...link(raw) });
    } else if (/^(mqtt|ble)-in$/.test(raw.type)) m.receives.push({ ...row, ...link(raw), value: ioExample(flow, raw.id) });
    // An Inject stands for an input that is not there yet (a temperature): type its value.
    else if (raw.type === "inject") m.inputs.push({ ...row, kind: "type", pin: null, value: String(raw.config?.payload ?? "1") });
    else if ((raw.type === "debug" || raw.type === "terminal-out") && !answers.has(raw.id)) m.outputs.push({ ...row, kind: "value", pin: null });
    else if (n.type === "gpio-watch" || n.type === "digital-read")
      m.inputs.push({ ...row, kind: "button", pin, active: n.config.pull === "pullup" ? 0 : 1 });
    else if (n.type === "analog-in") m.inputs.push({ ...row, kind: "slider", pin, bits: Number(n.config.bits) || null });
    else if (n.type === "input-device" && n.config?.device !== "camera") m.inputs.push({ ...row, kind: "value", pin, device: n.config?.device });
    else if (n.type === "digital-write" || n.type === "pulse") m.outputs.push({ ...row, kind: "lamp", pin, ...(/onboard LED/.test(board?.notes?.[pin] || "") && flow.parts?.some((p) => p.type === "led" && p.pins?.pin === pin) ? { plain: true } : {}) });
    else if (n.type === "rgb-write") m.outputs.push({ ...row, kind: "colour", pin, ...(/onboard RGB LED/.test(board?.notes?.[pin] || "") ? { own: true } : {}) });
    else if (n.type === "pwm-write" || n.type === "output-device") m.outputs.push({ ...row, kind: "value", pin });
  }
  return m;
}
// Off for an output (as lib/statusfw.js isOff()).
const ioOff = (v) => /^\s*(?:\{[a-z]+\}\s*)*(off|false|no|[-+]?(0+\.?0*|\.0+)(e[-+]?\d+)?)\s*$/i.test(String(v));
// The colour of an RGB LED's value for the lamp: "" when it is off or not a colour name.
function ioColour(v) {
  const t = String(v).trim().toLowerCase();
  if (!t || t === "off" || ioOff(t)) return "";
  if (t === "1" || t === "on" || t === "true") return "white"; // as lib/rgbfw.js
  const rgb = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(t);
  return rgb ? `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})` : /^(#?[0-9a-f]{6}|[a-z]+)$/.test(t) ? (/^[0-9a-f]{6}$/.test(t) ? "#" + t : t) : "";
}

// ── "With Simulate", the box beside ↥ Upload ──
// Ticked: the uploaded program leaves all pins to the PC (lib/iomodefw.js), so 🧪 Test board
// can work them, on any board and without a jumper. Not ticked: the finished program, with
// its real pins. In 🧪 Test board it starts ticked (not for a program a phone works over
// Bluetooth, or the Robot page over MQTT: those are tried with their real pins); in the editor as it was last.
let simulateBuild = null; // null: not chosen on this page yet
function simulateOn() {
  if ($("buildProfile").value === "release") return false;
  if (simulateBuild !== null) return simulateBuild;
  try {
    return PANE ? !(typeof blePhoneWired === "function" && blePhoneWired()) && !["ttgo-robot-mqtt", "ttgo-garage-door", "ttgo-robot-direct"].includes(flow.example) : localStorage.getItem("mf.withSimulate") === "1";
  } catch {
    return !!PANE;
  }
}
function simulateBox() {
  const label = el("label", "with-simulate");
  const tick = Object.assign(el("input"), { type: "checkbox", checked: simulateOn(), disabled: $("buildProfile").value === "release" });
  const say = el("span", "muted");
  const show = () => {
    say.textContent = tick.disabled
      ? "needs a Debug build"
      : tick.checked
        ? "for 🧪 Test board: the program runs on the chip, but its pins are worked from this PC and what is wired to them does not move"
        : "the finished program on its real pins; 🧪 Test board can then try only commands and messages";
    label.title = say.textContent; // 🧪 Test board shows only the tick
    label.classList.toggle("on", tick.checked);
  };
  tick.onchange = () => {
    simulateBuild = tick.checked;
    try {
      if (!PANE) localStorage.setItem("mf.withSimulate", tick.checked ? "1" : "");
    } catch {}
    show();
  };
  label.append(tick, el("b", "", "With Simulate"), say);
  show();
  return label;
}
let progWanted = null; // the flow on screen: { hash, name, ex } (app.js boardCheck)
const ioPanel = { box: null, sig: "", rows: new Map(), sent: new Map(), inks: new Map(), outs: [], ownLed: false }; // rows: node id → { show(value) }
const ioSim = () => typeof PANE !== "undefined" && PANE && paneIs === "sim";
// "sim" (simulated on this PC), "io" (Serial I/O mode), "real" (its own pins), "wait" (linked,
// no answer yet), "" (not connected).
const ioState = () => (ioSim() ? "sim" : !emuLinked() ? "" : !chipLast ? "wait" : chipLast.io ? "io" : "real");

// A raw reading (12 bits; ESP8266 10) at the Resolution set for the knob, as lib/nodes.js
// adcScaled().
function ioReading(raw, bits, family) {
  const shift = bits ? (family === "esp8266" ? 10 : 12) - bits : 0;
  return shift >= 0 ? raw >> shift : raw << -shift;
}
// What moves on this screen may not move on the board: "" or a warning for an output. state:
// ioState(); prog: autoProgram()'s; ownLed: the server's programs light the plain onboard LED
// With Simulate too.
function ioNotDriven(r, state, prog, ownLed) {
  if (r.pin === null || (state !== "io" && state !== "real")) return "";
  if (prog && prog.state !== "same") return "⚠ This version is not on the board yet: ↥ Upload it";
  if (state === "real" || r.own || (r.plain && ownLed)) return "";
  return `⚠ Only on this screen: With Simulate leaves GPIO ${r.pin} on the board alone. To drive it, untick With Simulate and ↥ Upload`;
}
// The board runs another program than the one on screen: { state, text }, else null. Its
// answers would look like this program's (examples share their commands), so nothing here is
// sent until both are the same. An own older version may be tried on purpose (anyway).
function ioMismatch() {
  const state = typeof ioState === "function" ? ioState() : "";
  if ((state !== "io" && state !== "real") || !progWanted || typeof autoProgram !== "function") return null;
  const p = autoProgram(chipLast, progWanted);
  if (p.state === "same" || (p.state === "older" && (!PANE || ioPanel.anyway === chipLast.prog + progWanted.hash))) return null;
  return p;
}
// 🧪 Test board without a board, or with one that does not answer: the page goes over to the
// simulation on this PC (pairpage.js), so what is typed or clicked always does something.
async function ioReady() {
  if (typeof PANE === "undefined" || !PANE || ioSim()) return;
  const page = window.parent;
  if (typeof page.simulateNow !== "function") return;
  if (emuLinked() && (chipLast || (await handshake(2, 1500)))) return;
  await page.simulateNow(emuLinked() ? "The board on USB does not answer" : "No board is connected");
}
async function ioCommand(text) {
  await ioReady();
  const wrong = ioMismatch();
  if (wrong) throw Error(`Not sent. ${wrong.text}`);
  const to = /^send (\S+)/.exec(text)?.[1];
  if (!ioSim()) {
    if (to && typeof PANE !== "undefined" && PANE) ioAsked(to);
    return emuSend(text);
  }
  if (!text.startsWith("send ")) window.paneLine?.("cmd", "› " + text); // as typed in its terminal
  const r = await simTerminal(PANE, text);
  const reply = await r.text();
  if (!r.ok || /^error/.test(reply)) throw Error(reply.replace(/^\{"error":"(.*)"\}$/, "$1"));
}
async function ioPin(pin, value) {
  await ioReady();
  const wrong = ioMismatch();
  if (wrong) throw Error(`Not sent. ${wrong.text}`);
  if (ioSim()) await api("runtime/pin", { pin, value });
  else await emuSet(pin, value);
}
// A value a node handled (app.js log in the simulator, emulate.js emuTrace on the board).
function ioValue(id, value) {
  ioPanel.rows.get(id)?.show(String(value));
  if (typeof PANE !== "undefined" && PANE) {
    ioGate(id, String(value));
    ioRadio(id, String(value));
  }
}
// ── The way of an MQTT message, step by step ──
// Between MQTT out and MQTT in is only the broker, and nothing showed whether a message was
// sent, came back, or got lost. Each step gets a line on top of the panel: 1 the board got
// what was typed, 2 sent (with the topic), 3 came back and where it goes on, or why not.
const ioWay = { lines: [], sent: null, asked: null, timer: 0, heard: new Map() };
const ioWayTopic = (n) => ioTopic(String(n.config.topic || ""));
const ioIsMqtt = (n, dir) => n?.type === "mqtt-" + dir && (n.config.protocol || "mqtt") === "mqtt";
// Does a topic to listen to (with + and #) take this one?
// Does what comes in here reach a display that has colours (the screen on the board, a
// colour display on SPI), straight or through other boxes? Not through C/C++: that writes
// a text of its own.
const ioToColours = (flow, id, ownColours = true) => ioReaches(flow, id, (n) => (n?.type === "display" && ownColours) || n?.type === "tft-write" || ["tftdisplay", "epaper"].includes(n?.config?.kind));
const ioToScreen = (flow, id) => ioReaches(flow, id, (n) => n?.type === "display" || n?.type === "tft-write" || ["tftdisplay", "epaper", "i2cdisplay"].includes(n?.config?.kind) || n?.config?.device === "i2cdisplay");
// What is typed for a display: a line of C/C++ ( LCD1 = "Hi"; ) is taken as its text, and
// the field shows it so.
function ioTyped(id, text) {
  if (!ioToScreen(chipFlow(), id)) return text.value;
  const said = textOfCode(text.value); // lcdtext.js
  if (said !== null && said !== text.value) {
    text.value = said;
    toast("Sent without the name = and the quotes: those belong in a C/C++ box.");
  } else if (/^\s*[A-Za-z_]\w*\s*=\s*(String\s*\(|")/.test(text.value)) toast("This has a variable in it: only a C/C++ box knows its value. Sent as you typed it.");
  return text.value;
}
function ioReaches(flow, id, wanted) {
  const seen = new Set(), next = [id];
  for (let at; (at = next.pop()); )
    for (const e of flow.edges) {
      if (e.from !== at || seen.has(e.to)) continue;
      seen.add(e.to);
      const n = flow.nodes.find((x) => x.id === e.to);
      if (wanted(n)) return true;
      if (n && n.type !== "arduino") next.push(n.id);
    }
  return false;
}
function ioTopicTakes(filter, topic) {
  const f = filter.split("/"),
    t = topic.split("/");
  for (let k = 0; k < f.length; k++) {
    if (f[k] === "#") return true;
    if (k >= t.length || (f[k] !== "+" && f[k] !== t[k])) return false;
  }
  return f.length === t.length;
}
function ioWayShow(kind, text, fresh = false) {
  if (fresh) ioWay.lines = [];
  ioWay.lines = ioWay.lines.filter((l) => l.kind !== "wait");
  ioWay.lines.push({ kind, text });
  ioWayDraw();
}
function ioWayDraw() {
  if (!ioPanel.way) return;
  const sign = { ok: "✓", bad: "✗", wait: "…" };
  ioPanel.way.hidden = !ioWay.lines.length;
  ioPanel.way.replaceChildren(...ioWay.lines.map((l) => el("div", "io-way-" + l.kind, `${sign[l.kind]} ${l.text}`)));
}
// A value was sent to a box of the real board: it reports that box at once, or something is wrong.
function ioAsked(id) {
  clearTimeout(ioWay.asked?.timer);
  const n = flow.nodes.find((x) => x.id === id);
  ioWayShow("wait", `Waiting for the board to take it at “${n?.label || id}”`, true);
  const timer = setTimeout(() => {
    ioWay.asked = null;
    ioWayShow("bad", `The board did not take it at “${n?.label || id}”. It may be busy (looking for its WiFi or broker), or run another program: look at the line above, or press ⟲ Reboot.`);
  }, 5000);
  ioWay.asked = { id, timer };
}
// Why nothing came back, from what the board says about its network.
function ioWayWhy(status) {
  if (!status) return "The board does not answer any more.";
  if (status.net === 0) return "The program on the board was built without MQTT: upload it again.";
  if (status.wifi !== undefined && status.wifi !== 3) return `The board has no WiFi: ${describeWifi(status.wifi, selectedBoard()?.family)}.`;
  if (status.mqtt !== undefined && status.mqtt !== 0) return `The board has WiFi, but not the MQTT broker: ${describeMqtt(status.mqtt)}.`;
  return "WiFi and broker are connected, yet the broker did not send it back. Send it again; if it fails again, try another broker.";
}
// Sent by MQTT: one of these boxes should get it back from the broker.
function ioAwait(takes, value, now, verb = "come back", past = "came back") {
  clearTimeout(ioWay.timer);
  const mine = (ioWay.sent = { value, at: now, takes: takes.map((x) => x.id), past });
  const early = takes.find((x) => ioWay.heard.get(x.id)?.value === value && now - ioWay.heard.get(x.id).at < 400);
  if (early) return ioBack(early, now);
  ioWayShow("wait", `Waiting for it to ${verb} at “${takes[0].label}”`);
  ioWay.timer = setTimeout(async () => {
    const status = ioSim() ? { wifi: 3, mqtt: 0 } : await handshake(2, 1500).catch(() => null);
    if (ioWay.sent === mine) ioWayShow("bad", `It did not ${verb} in 6 seconds. ${ioWayWhy(status)}`);
  }, 6000);
}
// A real MQTT message from here to a box that listens, as a phone or another board would send
// it: over the broker, not straight into the box.
async function ioPublish(n, value) {
  await ioReady(); // (without a board the simulation starts, and with it another Device ID)
  const topic = ioWayTopic(n);
  ioWayShow("ok", `${value} goes out by MQTT, topic ${topic}`, true);
  ioWay.heard.delete(n.id);
  ioAwait([n], value, Date.now(), "arrive", "arrived");
  try {
    await ioCommand(`pub ${topic} ${value}`);
  } catch (e) {
    clearTimeout(ioWay.timer);
    ioWayShow("bad", e.message);
    throw e;
  }
}
function ioRadio(id, value) {
  const n = flow.nodes.find((x) => x.id === id);
  if (!n) return;
  if (ioWay.asked?.id === id) {
    clearTimeout(ioWay.asked.timer);
    ioWay.asked = null;
    ioWayShow("ok", `“${n.label || id}” has ${value}`, true);
  }
  const now = Date.now();
  // ESP-NOW goes to the other board: this one can tell that it was sent, that one that it came.
  if (/^mqtt-(in|out)$/.test(n.type) && n.config.protocol === "espnow") {
    const next = flow.edges.filter((e) => e.from === id).map((e) => flow.nodes.find((x) => x.id === e.to)?.label).filter(Boolean);
    return n.type === "mqtt-out"
      ? ioWayShow("ok", `“${n.label || id}” sends ${value} by ESP-NOW, topic ${ioWayTopic(n)}: look at the other board`, !(ioWay.lines.length === 1 && / has /.test(ioWay.lines[0].text)))
      : ioWayShow("ok", `“${n.label || id}” got ${value} from the other board by ESP-NOW${next.length ? `: on to ${next.map((x) => `“${x}”`).join(", ")}` : ""}`, true);
  }
  if (ioIsMqtt(n, "out") && !n.config.broker) {
    const topic = ioWayTopic(n);
    const ins = flow.nodes.filter((x) => ioIsMqtt(x, "in"));
    const takes = ins.filter((x) => ioTopicTakes(ioWayTopic(x), topic));
    ioWayShow("ok", `“${n.label || id}” sends ${value} by MQTT, topic ${topic}`, !ioWay.lines.length || !!ioWay.sent);
    if (!takes.length)
      return ioWayShow("bad", ins.length ? `Nobody here listens to it: ${ins.map((x) => `“${x.label}” listens to ${ioWayTopic(x)}`).join(", ")}. In ✎ Edit, right-click it and choose “Receive what this one sends”.` : "This program has no MQTT in that listens to it (another board may).");
    ioAwait(takes, value, now);
  } else if (ioIsMqtt(n, "in")) {
    ioWay.heard.set(id, { value, at: now });
    if (ioWay.sent?.takes.includes(id) && ioWay.sent.value === value) ioBack(n, now);
  }
}
function ioBack(n, now) {
  clearTimeout(ioWay.timer);
  const next = flow.edges.filter((e) => e.from === n.id).map((e) => flow.nodes.find((x) => x.id === e.to)?.label).filter(Boolean);
  ioWayShow("ok", `It ${ioWay.sent.past} at “${n.label}” after ${(Math.max(0, now - ioWay.sent.at) / 1000).toFixed(1)} s${next.length ? `, and goes on to ${next.map((x) => `“${x}”`).join(", ")}` : ""}`);
  ioWay.sent.takes = [];
}
// ── Where a value stops ──
// A Threshold or Compare passes a value on or says nothing, and nothing after it changes:
// that looked like a test that does not work. A box that got a value and did not report it
// (both the simulator and the board report what passes) says so, and so do the outputs.
const ioWaiting = new Map(); // Threshold / Compare id → timer
const ioSeen = new Map(); // node id → when it last reported a value
const IO_OPS = { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", neq: "≠", contains: "contains" };
const ioRule = (n) => (n.type === "threshold" ? `≥ ${n.config.value}` : `${IO_OPS[n.config.op] || n.config.op} ${n.config.value}`);
// Every box after this one.
function ioBehind(flow, id) {
  const seen = new Set([id]),
    todo = [id],
    out = [];
  while (todo.length) {
    const at = todo.shift();
    for (const e of flow.edges)
      if (e.from === at && !seen.has(e.to)) {
        seen.add(e.to);
        todo.push(e.to);
        out.push(e.to);
      }
  }
  return out;
}
function ioGate(id, value) {
  const own = document.querySelector(`#node-${CSS.escape(id)} .node-value`);
  clearTimeout(ioWaiting.get(id));
  const now = Date.now();
  ioSeen.set(id, now);
  own?.classList.remove("stopped");
  ioPanel.rows.get(id)?.stopped?.("");
  for (const e of flow.edges) {
    if (e.from !== id) continue;
    const n = flow.nodes.find((x) => x.id === e.to);
    if (n?.type !== "threshold" && n?.type !== "compare") continue;
    clearTimeout(ioWaiting.get(n.id));
    ioWaiting.set(
      n.id,
      setTimeout(() => {
        const said = `✋ ${value.slice(0, 20)} stops here: not ${ioRule(n)}`;
        nodeValues.set(n.id, said);
        const v = document.querySelector(`#node-${CSS.escape(n.id)} .node-value`);
        if (v) {
          v.textContent = v.title = said;
          v.classList.add("stopped");
        }
        for (const x of ioBehind(flow, n.id))
          if (!(ioSeen.get(x) >= now)) // reached another way: it did get a value
            ioPanel.rows.get(x)?.stopped?.(`✋ ${value.slice(0, 20)} stopped at “${n.label || n.type}”: not ${ioRule(n)}`);
      }, 400),
    );
  }
}
// ── The program does not fit the board chosen ──
// A pin that this chip does not have, or that cannot do the work there: said by name, in
// place of the panel. "Not the same program" and dead fields would point at the wrong thing.
// errors: analyze()'s (lib/boards.js checkPin). → [{ what, why, use }]
function misfitRows(errors) {
  return errors.map((text) => {
    const m = /^(.+?): ((?:GPIO|pin) \d+) (is not an analog input|is not available|is input-only|is used by the built-in display)\b[^]*?(?:\. Use ([^]*?)\.?)?$/.exec(text);
    if (!m) return { what: "", why: text, use: "" };
    const [, what, pin, kind, use] = m;
    return {
      what,
      why: {
        "is not an analog input": `${pin} on this board has no analog input.`,
        "is not available": `This board has no ${pin} to use: it is missing, or the chip needs it for itself.`,
        "is input-only": `${pin} on this board can only be an input, not an output.`,
        "is used by the built-in display": `${pin} on this board belongs to its own screen.`,
      }[kind],
      use: kind === "is not an analog input" && use ? `Pins that have one: ${use}` : "",
    };
  });
}
function misfitCard(errors, board) {
  const rows = misfitRows(errors);
  const pins = rows.every((r) => r.what);
  const box = el("div", "misfit");
  box.setAttribute("role", "alert");
  box.append(el("strong", "", pins ? `${board}: ${rows.length > 1 ? "these pins do" : "this pin does"} not work on this board` : `This program is not ready for ${board}`));
  for (const r of rows) {
    const p = el("p", "");
    if (r.what) p.append(el("b", "", r.what + ": "));
    p.append(r.why, ...(r.use ? [el("span", "misfit-use", r.use)] : []));
    box.append(p);
  }
  box.append(el("p", "misfit-next", `Nothing is wrong with the board on USB. Change ${pins ? (rows.length > 1 ? "the pins" : `the pin of ${rows[0].what}`) : "this"} in ✎ Edit; ↥ Upload is then back here.`));
  if (typeof PANE !== "undefined" && PANE) {
    const b = el("button", "primary", "✎ Edit");
    b.onclick = () => window.parent.document.getElementById("edit" + PANE)?.click();
    box.append(b);
  }
  return box;
}
function ioPanelBox() {
  if (!ioPanel.box) {
    ioPanel.box = el("section", "io-panel");
    ioPanel.box.setAttribute("aria-label", "Inputs and outputs");
    ioPanel.mode = el("div", "io-mode");
    ioPanel.body = el("div", "io-body");
    ioPanel.wrong = el("div", "io-wrong");
    ioPanel.wrong.setAttribute("role", "alert");
    ioPanel.wrong.hidden = true;
    ioPanel.way = el("div", "io-way");
    ioPanel.way.setAttribute("role", "status");
    ioPanel.i2c = el("div", "io-i2c");
    ioPanel.i2c.setAttribute("role", "status");
    ioPanel.box.append(ioPanel.mode, ioPanel.i2c, ioPanel.wrong, ioPanel.way, ioPanel.body);
    ioWayDraw();
  }
  ioPanelBuild(true);
  return ioPanel.box;
}
// A topic with this board's Device ID in it, as it is on the way.
const ioTopic = (to) => to.replaceAll("{{device}}", $("deviceId").value.trim() || (ioSim() ? "sim" : chipLast?.id) || "<Device ID>");
// After each drawing of the flow: made again only when what it shows changed.
function ioPanelBuild(force = false) {
  if (!ioPanel.box) return;
  const m = ioModel(chipFlow(), pinNodeHardware, selectedBoard());
  const sig = JSON.stringify(m);
  if (!force && sig === ioPanel.sig) return ioModeShow();
  ioPanel.sig = sig;
  ioPanel.rows.clear();
  ioPanel.outs = [];
  const body = ioPanel.body;
  body.replaceChildren();
  const group = (title) => {
    const g = el("div", "io-group");
    g.append(el("h4", "", title));
    body.append(g);
    return g;
  };
  const where = (r) => el("span", "io-where", `${r.protocol} → ${ioTopic(r.to)}`);
  const gpio = (r) => el("span", "io-where", r.pin === null ? "" : `GPIO ${r.pin}`);
  const field = (label, value = "") => {
    const i = el("input");
    i.value = value;
    i.setAttribute("aria-label", label);
    return i;
  };
  const form = (row, send) => {
    const f = el("form", "io-row");
    f.append(...row);
    f.onsubmit = (event) => {
      event.preventDefault();
      attempt(send)();
    };
    return f;
  };
  const kept = (id, start) => ioPanel.sent.get(id) ?? start;
  if (m.commands.length || m.sends.length || m.receives.length) {
    const g = group("Communication");
    for (const c of m.commands) {
      if (c.button) {
        // Nothing to type: a button, and what it gave beside it.
        const row = el("div", "io-row"),
          go = el("button", "io-act", c.word),
          v = el("output", "io-value", "");
        go.title = `Types “${c.word}” in the board's terminal`;
        go.onclick = attempt(() => {
          v.textContent = "…";
          return ioCommand(c.word);
        });
        row.append(go, v);
        g.append(row);
        if (c.answer) ioPanel.rows.set(c.answer, { show: (x) => (v.textContent = x.slice(0, 200)) });
        continue;
      }
      // "Type: led red" on the box: its example, also sent when nothing is typed.
      const example = c.label.match(new RegExp(`^Type: ${c.word} (.+)$`))?.[1] || "";
      const text = field(`Text after ${c.word}`, kept(c.id, ""));
      if (example) text.placeholder = `e.g. ${example}`;
      const go = el("button", "io-act", "Send");
      go.title = `Types “${c.word} <text>” in the board's terminal`;
      g.append(
        form([el("b", "io-word", c.word), text, go, ...(c.protocol ? [where(c)] : [])], () => {
          if (!text.value.trim()) text.value = example;
          ioPanel.sent.set(c.id, text.value);
          return ioCommand(`${c.word} ${text.value}`.trim());
        }),
      );
    }
    if (m.sends.length) {
      // What the program sends by itself; to try the other side, by hand.
      const more = m.commands.length ? el("details", "io-more") : g;
      if (more !== g) {
        more.append(el("summary", "", `Send by hand what the program sends (${m.sends.length})`));
        g.append(more);
      }
      for (const s of m.sends) {
        const text = field(`Content for ${ioTopic(s.to)}`, kept(s.id, "1"));
        const f = form([el("span", "io-name", s.label), text, el("button", "io-act", "Send"), where(s)], () => {
          ioPanel.sent.set(s.id, text.value);
          return ioCommand(`send ${s.id} ${text.value}`);
        });
        more.append(f);
      }
    }
    for (const r of m.receives) {
      const v = el("output", "io-value", "—"),
        at = el("span", "io-where", "");
      // Typed here, it goes out as a real MQTT message to that topic and comes in by the
      // broker. Other radios, and a topic with + or #: as if it had arrived.
      const box = chipFlow().nodes.find((x) => x.id === r.id);
      const real = typeof PANE !== "undefined" && PANE && ioIsMqtt(box, "in") && !/[+#]/.test(String(box.config.topic));
      // The colour chosen for a display goes in front of the text: {red}on.
      const paints = ioToColours(chipFlow(), r.id, boards.find((b) => b.id === $("board").value)?.display?.driver !== "ssd1306");
      const out = (value) => {
        ioPanel.sent.set(r.id, value);
        const ink = paints && ioPanel.inks.get(r.id);
        if (ink) value = `{${ink}}${value}`;
        return real ? ioPublish(box, value) : ioCommand(`send ${r.id} ${value}`);
      };
      const switches = chipFlow().edges.some((e) => e.from === r.id && ioSwitched(chipFlow().nodes.find((x) => x.id === e.to)));
      const colours = !switches && r.value === "green";
      const quick = switches || colours
        ? [colours ? "green" : "on", "off"].map((word) => {
            const b = Object.assign(el("button", "io-act", word[0].toUpperCase() + word.slice(1)), { type: "button" });
            b.onclick = attempt(() => ((text.value = word), out(word)));
            return b;
          })
        : [];
      const text = field(`Message to ${r.label}, as if it arrived from ${ioTopic(r.to)}`, kept(r.id, r.value));
      text.dataset.inject = r.id;
      const row = form([el("span", "io-name", r.label), ...quick, text, el("button", "io-act", real ? "Send by MQTT" : "Receive"), el("span", "io-from", `${r.protocol} ← ${ioTopic(r.to)}`), v, at], () => out(ioTyped(r.id, text)));
      if (paints) {
        const inks = el("span", "io-inks");
        inks.setAttribute("role", "group");
        inks.setAttribute("aria-label", "Colour on the screen");
        const mark = () => inks.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String((ioPanel.inks.get(r.id) || "") === b.value)));
        for (const ink of ["red", "green", "yellow", "cyan", "white"]) {
          const b = Object.assign(el("button", "io-act io-ink", ink[0].toUpperCase() + ink.slice(1)), { type: "button", value: ink });
          b.style.setProperty("--swatch", LCD_CSS[ink]);
          b.title = `Sends the text in ${ink}: {${ink}}${text.value || "on"}. Press again: no colour`;
          b.onclick = attempt(() => {
            const same = ioPanel.inks.get(r.id) === ink;
            if (same) ioPanel.inks.delete(r.id);
            else ioPanel.inks.set(r.id, ink);
            mark();
            if (!same) return out(ioTyped(r.id, text) || "on");
          });
          inks.append(b);
        }
        mark();
        row.querySelector(".io-from").before(inks);
      }
      row.classList.add("io-arrives");
      row.title = real ? "Sends this message by MQTT to the topic, as a phone or another board would. ▶ on the box: straight into it, without a broker" : "Type a message and press Enter: the program gets it as if it had arrived. No broker or other board needed";
      g.append(row);
      ioPanel.rows.set(r.id, {
        show: (x) => {
          v.textContent = x.slice(0, 200) || "(empty)";
          at.textContent = new Date().toLocaleTimeString();
        },
      });
    }
  }
  if (m.inputs.length) {
    const g = group("Inputs");
    for (const r of m.inputs) {
      const row = el("div", "io-row");
      const v = el("output", "io-value", "");
      const parts = [el("span", "io-name", r.label)];
      if (r.kind === "button") {
        // Pressed while held; ⇩ keeps it pressed.
        const push = el("button", "io-act io-pin", "Press"),
          hold = el("button", "io-act io-pin", "Hold");
        const set = (on) => attempt(() => ioPin(r.pin, on ? r.active : 1 - r.active))();
        push.title = `GPIO ${r.pin} reads ${r.active ? "HIGH" : "LOW"} while you hold it`;
        push.onpointerdown = () => {
          set(true);
          document.addEventListener("pointerup", () => set(hold.getAttribute("aria-pressed") === "true"), { once: true });
        };
        push.onkeydown = (e) => {
          if (e.repeat || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          set(true);
          push.addEventListener("keyup", () => set(hold.getAttribute("aria-pressed") === "true"), { once: true });
        };
        hold.setAttribute("aria-pressed", "false");
        hold.title = "Keeps it pressed until you click again";
        hold.onclick = () => {
          const on = hold.getAttribute("aria-pressed") !== "true";
          hold.setAttribute("aria-pressed", String(on));
          set(on);
        };
        parts.push(push, hold);
      } else if (r.kind === "type") {
        // Goes into the program at the Inject box: no pin, so in every mode.
        const text = field(`Value of ${r.label}`, kept(r.id, r.value));
        // “on” or a colour: off is the other thing to try, each on a button.
        const word = String(r.value).trim().toLowerCase();
        const words = word === "on" || (typeof COLOURS !== "undefined" && COLOURS[word] && word !== "off") ? [word, "off"] : [];
        const quick = words.map((w) => {
          const b = Object.assign(el("button", "io-act", w), { type: "button" });
          b.onclick = attempt(() => {
            text.value = w;
            ioPanel.sent.set(r.id, w);
            return ioCommand(`send ${r.id} ${w}`);
          });
          return b;
        });
        const f = form([...quick, text, el("button", "io-act", "Send")], () => {
          ioTyped(r.id, text);
          ioPanel.sent.set(r.id, text.value);
          return ioCommand(`send ${r.id} ${text.value}`);
        });
        f.className = "io-set";
        f.title = "Type a value and press Enter: the program gets it as if the input had sent it";
        text.dataset.inject = r.id;
        parts.push(f);
      } else if (r.kind === "slider") {
        const s = Object.assign(el("input", "io-pin"), { type: "range", min: 0, max: selectedBoard()?.family === "esp8266" ? 1023 : 4095, value: 0 });
        s.setAttribute("aria-label", `${r.label}, GPIO ${r.pin}`);
        // Follows while it is dragged: the newest place, once the one before has arrived.
        let going = false,
          next = null;
        const go = attempt(async () => {
          if (going) return;
          going = true;
          try {
            while (next !== null) {
              const value = next;
              next = null;
              // (the simulator takes the reading as the program gets it, a board the raw one)
              await ioPin(r.pin, ioSim() ? ioReading(value, r.bits, selectedBoard()?.family) : value);
              await new Promise((done) => setTimeout(done, 80));
            }
          } finally {
            going = false;
          }
        });
        s.oninput = s.onchange = () => ((next = Number(s.value)), go());
        parts.push(s);
      } else {
        const text = field(`Reading of ${r.label}`, EMU_SAMPLES[r.device] || "0");
        text.classList.add("io-pin");
        const go = el("button", "io-act io-pin", "Set");
        const f = form([text, go], () => (ioSim() ? ioCommand(`send ${r.id} ${text.value}`) : emuDevice(r.id, text.value)));
        f.className = "io-set";
        parts.push(f);
      }
      row.append(...parts, v, gpio(r));
      g.append(row);
      ioPanel.rows.set(r.id, { show: (x) => (v.textContent = x.slice(0, 40)) });
    }
  }
  if (m.outputs.length) {
    const g = group("Outputs");
    for (const r of m.outputs) {
      const row = el("div", "io-row"),
        lamp = el(r.kind === "colour" ? "button" : "span", "io-lamp"),
        v = el("output", "io-value", "—");
      const stop = el("span", "io-stopped", "");
      const only = el("div", "io-only", "");
      ioPanel.outs.push({ r, only });
      row.append(...(r.kind === "value" ? [] : [lamp]), el("span", "io-name", r.label), v, stop, gpio(r));
      g.append(row, only);
      let waits = null; // a click whose answer is not there yet
      let lit = false;
      if (r.kind === "colour") {
        // The LED itself, without the other board or MQTT: a click lights it or puts it out,
        // the colours beside it choose one. The lamp follows what the board reports.
        const light = (colour) =>
          attempt(async () => {
            clearTimeout(waits);
            v.textContent = "…";
            waits = setTimeout(() => (v.textContent = "no answer from the board: press ⟲ Reboot, or upload again"), 3000);
            try {
              await ioCommand(`send ${r.id} ${colour}`);
            } catch (e) {
              clearTimeout(waits);
              v.textContent = "not sent";
              throw e;
            }
          })();
        lamp.classList.add("io-act");
        lamp.type = "button";
        lamp.setAttribute("aria-label", `${r.label}: on or off`);
        lamp.title = "Lights this board's LED, or puts it out";
        lamp.onclick = () => light(lit ? "off" : "green");
        const colours = el("span", "io-colours");
        for (const c of ["red", "green", "blue"]) {
          const b = el("button", "io-act io-colour");
          b.type = "button";
          b.style.background = c;
          b.title = c;
          b.setAttribute("aria-label", `${r.label}: ${c}`);
          b.onclick = () => light(c);
          colours.append(b);
        }
        const off = el("button", "io-act", "Off");
        off.type = "button";
        off.onclick = () => light("off");
        colours.append(off);
        v.before(colours);
      }
      ioPanel.rows.set(r.id, {
        stopped: (why) => (stop.textContent = why),
        show: (x) => {
          clearTimeout(waits);
          lit = !ioOff(x);
          const colour = r.kind === "colour" ? ioColour(x) : ioOff(x) ? "" : "#f5a623";
          lamp.style.background = colour;
          v.textContent = r.kind === "lamp" ? (ioOff(x) ? "off" : "on") : x.slice(0, 80);
        },
      });
    }
  }
  if (!body.childElementCount) body.append(el("p", "muted", "This flow has no commands, messages or pins to show here."));
  for (const [id, row] of ioPanel.rows) if (nodeValues.has(id)) row.show(nodeValues.get(id));
  ioPanel.shown = "";
  ioModeShow();
}
// The line on top: how the pins work now. Pin controls work in Serial I/O mode, in the
// simulator, and with ▶ Start real.
function ioModeShow() {
  if (!ioPanel.box) return;
  const state = ioState(),
    live = state === "sim" || (!!state && state !== "wait" && emuActive);
  const jumper = selectedBoard()?.ioJumper ?? null;
  const linked = state === "io" || state === "real";
  const prog = linked && progWanted && typeof autoProgram === "function" ? autoProgram(chipLast, progWanted) : null;
  const wrong = ioMismatch();
  for (const { r, only } of ioPanel.outs) only.textContent = typeof PANE !== "undefined" && PANE ? ioNotDriven(r, state, prog, ioPanel.ownLed) : "";
  const found = state === "real" && prog?.state === "same" ? i2cSays(chipFlow().parts, chipLast?.i2c) : [];
  const key = [state, live, jumper, prog?.state, prog?.text, !!wrong, chipLast?.i2c, found.length].join();
  if (key === ioPanel.shown) return;
  ioPanel.shown = key;
  ioPanel.box.dataset.mode = state || "none";
  const how = `To work all pins from here: tick With Simulate and ↥ Upload${jumper === null ? "" : `, or join GPIO ${jumper} and GND and ⟲ Reboot`}.`;
  const [name, text] = {
    sim: ["Simulated", "The program runs on this PC: nothing moves on a real board. For that: ⚙ Real board."],
    io: ["Serial I/O", "The program runs on the chip, communication is real, and all pins are worked from here (the board's own RGB LED still lights)."],
    real: ["Real pins", `The chip works its own pins. ${live ? "Inputs you use here take over from the pin until ■ Stop." : how}`],
    wait: ["Waiting for the board", "It has not answered yet. It answers once this program (Debug build) is uploaded to it."],
    "": ["Not connected", PANE ? "Type a value or press ▶ on a box: it is simulated on this PC. For the real board: 🔌 Choose a board." : `Connect the terminal below, or upload first. ${how}`],
  }[state];
  ioPanel.mode.replaceChildren(el("b", "", name), el("span", "", text));
  ioPanel.mode.title = text;
  // Does each I2C part answer on its wires? (looked at when the board started)
  ioPanel.i2c.hidden = !found.length;
  ioPanel.i2c.replaceChildren(...found.map((x) => el("div", x.ok ? "io-way-ok" : "io-i2c-bad", `${x.ok ? "✓" : "✗"} I2C · ${x.text}`)));
  // Which program the board has.
  if (prog) ioPanel.mode.append(el("span", `io-prog io-prog-${prog.state}`, prog.state === "same" ? `✓ On the board: ${prog.text}` : `⚠ ${prog.text}`));
  // Without a board they work too: the first use starts the simulation (ioReady).
  const free = typeof PANE !== "undefined" && PANE && (!state || state === "wait");
  for (const c of ioPanel.body.querySelectorAll(".io-act, .io-pin")) c.disabled = !!wrong || (!free && (c.classList.contains("io-pin") ? !live : !state));
  // In large letters: what is on screen, and what is on the board.
  ioPanel.wrong.hidden = !wrong;
  ioPanel.box.classList.toggle("wrong", !!wrong);
  if (!wrong) return;
  const named = (ex, name) => (ex ? `#${ex}` : `“${name || "no name"}”`);
  const screen = named(progWanted.ex, progWanted.name),
    has = chipLast?.prog ? named(chipLast.ex, chipLast.flow) : "a program without a name";
  const buttons = el("div", "io-wrong-do");
  const up = el("button", "primary", `↥ Upload ${wrong.state === "older" ? "this version" : screen} to the board`);
  up.onclick = () => {
    const here = ioPanel.box.closest(".test-pane")?.querySelector(".tw-upload button.primary");
    return here ? here.click() : attempt(goUpload)();
  };
  buttons.append(up);
  if (PANE && typeof window.parent.simulateNow === "function") {
    const here = el("button", "", "▶ Simulate it on this PC");
    here.onclick = attempt(() => window.parent.simulateNow("The board runs another program"));
    buttons.append(here);
  }
  if (wrong.state === "older") {
    const anyway = el("button", "", "Test the old version anyway");
    anyway.onclick = () => ((ioPanel.anyway = chipLast.prog + progWanted.hash), ioModeShow());
    buttons.append(anyway);
  }
  ioPanel.wrong.replaceChildren(
    el("strong", "", wrong.state === "older" ? "⚠ The board has an older version: not tested" : "⚠ Not the same program: not tested"),
    el("p", "", wrong.state === "older" ? `${screen} was changed after its last upload.` : `On screen: ${screen}     On the board: ${has}`),
    buttons,
  );
}
// The board said how it works (panels.js chipStatusIn): in Serial I/O mode the panel and the
// flow follow it by themselves; when the jumper was taken out, they stop.
let ioFollowing = false;
function ioFollow(status) {
  if (ioFollow.wait) return; // pair.js: looking for its board
  // On its real pins a board reports nothing until it is asked: then the lamps and values
  // here stayed empty though the board worked. The reports change nothing on the pins.
  if (status.emu && !status.io && !status.sim && !emuActive && ioPanel.box?.isConnected && serialConnected() && !$("upload").disabled)
    emuSend("sim on").catch(() => {});
  if (status.io && !emuActive && !$("upload").disabled && !ioFollowing) {
    ioFollowing = true;
    startEmulation()
      .then(() => (ioFollow.on = true))
      .catch(() => {})
      .finally(() => {
        ioFollowing = false;
        ioModeShow();
      });
  } else if (!status.io && ioFollow.on) {
    ioFollow.on = false;
    stopEmulation().finally(ioModeShow);
  }
  ioModeShow();
}
if (typeof module !== "undefined") module.exports = { ioReading, ioNotDriven, ioToColours, ioTopicTakes, ioExample, ioTakesText, ioModel, ioOff, ioColour, misfitRows };
