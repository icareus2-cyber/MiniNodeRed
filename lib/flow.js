const camerafw = require("./camerafw");
const { createHash } = require("node:crypto");
const {
  types: defs,
  normalizeConfig,
  quoted,
  cTopic,
  isManual,
  isMqttRadio,
  needsOf,
  pinsOf,
  arduinoWarnings,
  codeDelays,
  errorUse,
  codeOnly,
  wireProblem,
  sendsSignal,
  sends,
  autoName,
  varNameProblem,
  varType,
  inType,
  conversionNote,
  TYPE_LABEL,
  TYPES,
  sharedVariables,
} = require("./nodes");
const { checkFields } = require("./msg");
const { boards, checkPin, FEATURES, i2cPins: boardI2c } = require("./boards");
const otafw = require("./otafw");
const emufw = require("./emufw");
const iomode = require("./iomodefw");
const shellfw = require("./shellfw");
const devfw = require("./devfw");
const doctorfw = require("./doctorfw");
const displayfw = require("./displayfw");
const delayfw = require("./delayfw");
const watchdogfw = require("./watchdogfw");
const i2ccheck = require("./i2ccheckfw");
const screenfw = require("./screenfw");
const blefw = require("./blefw");
const webfw = require("./webfw");
const ethfw = require("./ethfw");
const termfw = require("./termfw");
const radiofw = require("./radiofw");
const jsonfw = require("./jsonfw");
const sdfw = require("./sdfw");
const mqtttls = require("./mqtttlsfw");
const logic = require("./logic");
const syswatch = require("./syswatch");
const devices = require("./devices");
const speechfw = require("./speechfw");
const timer = require("./timer");
const counter = require("./counter");
const peripheral = require("./peripheral");
const custom = require("./custom");
const parts = require("./parts");
const pwafw = require("./pwafw");
const linuxfw = require("./linuxfw");
const statusfw = require("./statusfw");
const keepfw = require("./keepfw"); // outputs that keep their state across restarts
const types = Object.keys(defs);
// Custom boxes replaced by their nodes (lib/custom.js), then Input pin / Output pin
// nodes by the hardware node their part needs (lib/parts.js); other flows as they are.
const progfw = require("./progfw");
const pincheck = require("./pincheckfw");
const expandCustom = (flow) => parts.expand(custom.expand(flow, defs));
// A flow being opened, imported or saved, checked and in today's format: hardware
// nodes of flows saved before the peripheral split become parts + Input pin / Output
// pin nodes (lib/parts.js convert(); the firmware stays the same). The result
// says how many nodes changed in `converted` (the IDE tells the user and drops it).
function upgrade(flow) {
  delete flow?.converted;
  validate(flow);
  // Input pin / Output pin were called Read pin / Write pin, USB to PC was Serial port:
  // a default label follows.
  for (const n of flow.nodes)
    if (n.type === "pin-in" && n.label === "Read pin") n.label = defs[n.type].label;
    else if (n.type === "pin-out" && n.label === "Write pin") n.label = defs[n.type].label;
    else if (n.type === "usb-out" && ["Serial port", "Serial port (USB)"].includes(n.label)) n.label = defs[n.type].label;
  const r = parts.convert(flow);
  if (!r.converted) return flow;
  const out = validate(r.flow);
  out.converted = r.converted;
  return out;
}
// Saving: the program holds no hardware nodes (they are parts, in Peripheral
// devices); upgrade() converts them, so this only refuses what it could not.
function upgradeForSave(flow) {
  const out = upgrade(flow);
  delete out.converted;
  const old = out.nodes.find(parts.isOldNode);
  if (old)
    throw Error(
      `${old.label}: hardware is a part in Peripheral devices now; the program reads and writes it with Input pin / Output pin nodes.`,
    );
  return out;
}
const LIMITS = { nodes: 64, edges: 128, tabs: 16, chips: 8 };
// C/C++ nodes: each node wired from the code's output is a variable of this type,
// named like the node, and assigning it sends the value to that node only:
// LED = 1; FLAP = 42.5; SCREEN = "hello"; REPORT = Json().add("t", t);
const MF_OUT = `// An output node written by name in C/C++ code: LED = 1; sends "1" to it.
struct MfOut {
  void (*to)(const String&);
  explicit MfOut(void (*f)(const String&)) : to(f) {}
  MfOut& operator=(bool v) { to(v ? "1" : "0"); return *this; }
  MfOut& operator=(const mfJson::Json& v) { to(v.text()); return *this; }
  template <typename T> MfOut& operator=(const T& v) { to(String(v)); return *this; }
  MfOut(const MfOut&) = delete; // OUT1 = OUT2 would copy the target, not send
  MfOut& operator=(const MfOut&) = delete;
};`;
// Connections as the flow runs them: the drawn edges plus one from each Link out
// to every Link in with the same link name (usually on another flow tab).
function wiring(flow) {
  const ins = flow.nodes.filter((n) => n.type === "link-in");
  const links = flow.nodes
    .filter((n) => n.type === "link-out")
    .flatMap((o) =>
      ins
        .filter((i) => i.config.link === o.config.link)
        .map((i) => ({ from: o.id, to: i.id })),
    );
  return links.length ? [...flow.edges, ...links] : flow.edges;
}
// Flow tabs are pages of one flow: { id, name } each, and node.tab names a node's
// tab. Nodes without a (known) tab belong to the first tab.
// Chips (multi-chip projects): { id, name, board, deviceId, serialPort } each, and
// tab.chip names a tab's chip. Each chip compiles on its own (the IDE sends one
// chip's tabs and nodes), so the limits below grow with the number of chips.
// A product's name (its file in examples/products/), or "" for none.
const productName = (p) => (typeof p === "string" && /^[a-z0-9-]{1,64}$/.test(p) ? p : "");
function validateChips(flow) {
  if (flow.chips === undefined || flow.chips === null) {
    delete flow.chips;
    return new Set();
  }
  if (!Array.isArray(flow.chips) || flow.chips.length > LIMITS.chips)
    throw Error(`A project has at most ${LIMITS.chips} chips.`);
  const ids = new Set();
  flow.chips = flow.chips.map((c) => {
    if (!c || !/^[a-zA-Z0-9_-]{1,32}$/.test(c.id) || ids.has(c.id))
      throw Error("Invalid or duplicate chip.");
    ids.add(c.id);
    return {
      id: c.id,
      name: String(c.name || "Chip").slice(0, 40),
      board: boards[c.board] ? c.board : "",
      ...(productName(c.product) ? { product: c.product } : {}),
      deviceId: String(c.deviceId || "").slice(0, 64),
      serialPort: String(c.serialPort || "").slice(0, 128),
    };
  });
  if (!flow.chips.length) delete flow.chips;
  return ids;
}
function validateTabs(flow, chips) {
  if (flow.tabs === undefined) return new Set();
  const most = LIMITS.tabs * Math.max(1, chips.size);
  if (!Array.isArray(flow.tabs) || flow.tabs.length > most)
    throw Error(`A flow has at most ${LIMITS.tabs} tabs per chip.`);
  const ids = new Set();
  flow.tabs = flow.tabs.map((t) => {
    if (!t || !/^[a-zA-Z0-9_-]{1,32}$/.test(t.id) || ids.has(t.id))
      throw Error("Invalid or duplicate flow tab.");
    ids.add(t.id);
    return {
      id: t.id,
      name: String(t.name || "Flow").slice(0, 40),
      ...(chips.has(t.chip) ? { chip: t.chip } : {}),
    };
  });
  if (!flow.tabs.length) delete flow.tabs;
  return ids;
}
function validate(flow) {
  if (!flow || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges))
    throw Error("A flow needs nodes and edges.");
  const chips = validateChips(flow);
  // The board a one-chip flow was saved with (the IDE opens it with that board).
  if (flow.board !== undefined && (chips.size || !boards[flow.board]))
    delete flow.board;
  // The product (examples/products/<name>.json) a one-chip flow was made for: the
  // Device panel shows it in place of the bare board. Chips keep their own.
  if (chips.size || !productName(flow.product) || !flow.board) delete flow.product;
  // "mqtt": false = built without MQTT (the Device panel's Use MQTT, unticked when
  // the flow opens). Only false is stored: a flow without it uses MQTT.
  if (flow.mqtt !== false) delete flow.mqtt;
  // Where the CPU and the parts that are nodes stand in Peripheral devices.
  if (flow.places !== undefined) {
    const at = (v) => Math.max(0, Math.min(4000, Math.round(Number(v)) || 0));
    const places = Object.entries(flow.places && typeof flow.places === "object" ? flow.places : {})
      .filter(([id, p]) => p && typeof p === "object" && (id === "cpu" || id === "phone" || id === "i2c" || id === "terminal" || flow.nodes.some((n) => n?.id === id)))
      .map(([id, p]) => [id, { x: at(p.x), y: at(p.y) }]);
    if (places.length) flow.places = Object.fromEntries(places);
    else delete flow.places;
  }
  // What the chip uses of what it has inside: MQTT, ESP-NOW … (public/chipuses.js).
  const uses = [...new Set(Array.isArray(flow.uses) ? flow.uses : [])].filter((x) => typeof x === "string" && /^[a-z]{1,16}$/.test(x)).slice(0, 20);
  if (uses.length) flow.uses = uses;
  else delete flow.uses;
  // Watchdog, in seconds (lib/watchdogfw.js).
  if (flow.watchdog !== undefined) {
    const s = Math.round(Number(flow.watchdog));
    if (s > 0) flow.watchdog = Math.max(watchdogfw.MIN, Math.min(watchdogfw.MAX, s));
    else delete flow.watchdog;
  }
  // A phone that switches the outputs is part of the board (public/phonecontrol.js).
  if (flow.phone !== true) delete flow.phone;
  // What it should do, in words (public/words.js): kept with the project, not built.
  if (typeof flow.words !== "string" || !flow.words.trim()) delete flow.words;
  else flow.words = flow.words.slice(0, 8000);
  const per = Math.max(1, chips.size);
  if (
    flow.nodes.length > LIMITS.nodes * per ||
    flow.edges.length > LIMITS.edges * per
  )
    throw Error(
      `Limit: ${LIMITS.nodes} nodes and ${LIMITS.edges} connections${per > 1 ? " per chip" : ""}.`,
    );
  const tabs = validateTabs(flow, chips);
  // Peripheral parts (the board design): lib/parts.js.
  parts.validateParts(flow, chips);
  parts.syncKinds(flow); // Input pin / Output pin: the part type on their signal
  const ids = new Set();
  for (const n of flow.nodes) {
    if (
      !n ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(n.id) ||
      ids.has(n.id) ||
      !types.includes(n.type)
    )
      throw Error("Invalid or duplicate node.");
    ids.add(n.id);
    if (n.tab !== undefined && !tabs.has(n.tab)) delete n.tab;
    n.config ||= {};
    if (typeof n.config !== "object" || Array.isArray(n.config))
      throw Error("Node configuration must be an object.");
    n.label = String(n.label || defs[n.type].label).slice(0, 100);
    n.x = Math.max(30, Math.min(1200, Number(n.x) || 60));
    n.y = Math.max(20, Math.min(750, Number(n.y) || 60));
    normalizeConfig(n);
  }
  // A box added to a part's box (public/extras.js): only while that one is there.
  for (const n of flow.nodes) if (n.extra !== undefined && (n.extra === n.id || !ids.has(n.extra))) delete n.extra;
  // Variable names (shown under each node's label; inputs of Arduino nodes): check
  // the given ones, then give the others a unique default such as GPIO4 or SW1.
  const names = new Set();
  for (const n of flow.nodes) {
    if (n.name === undefined || n.name === null || n.name === "") {
      delete n.name;
      continue;
    }
    n.name = String(n.name);
    const why = varNameProblem(n.name);
    if (why) throw Error(`${n.label}: variable name "${n.name}": ${why}.`);
    if (names.has(n.name))
      throw Error(`Two nodes have the variable name ${n.name}.`);
    names.add(n.name);
  }
  for (const n of flow.nodes)
    if (!n.name) names.add((n.name = autoName(n, names)));
  // Language: "nodered" (JSON messages on every wire) or "arduino" (plain values, the
  // default for flows saved before the choice existed).
  if (flow.language !== "nodered") flow.language = "arduino";
  for (const n of flow.nodes) {
    // Variable type in Arduino nodes: automatic unless chosen.
    if (n.vtype === undefined || n.vtype === "" || n.vtype === "auto")
      delete n.vtype;
    else if (!TYPES.includes(n.vtype))
      throw Error(
        `${n.label}: variable type must be auto, ${TYPES.join(", ")}.`,
      );
    // Input type: what the node converts each value it receives to (auto: none).
    if (n.itype === undefined || n.itype === "" || n.itype === "auto")
      delete n.itype;
    else if (!TYPES.includes(n.itype))
      throw Error(`${n.label}: input type must be auto, ${TYPES.join(", ")}.`);
    // Message fields (Node-RED language): a JSON object the node adds to what it sends.
    if (n.msg === undefined || n.msg === null || n.msg === "") {
      delete n.msg;
      if (flow.language === "nodered") n.msg = defaultFields(n);
    } else {
      n.msg = String(n.msg);
      if (n.msg.length > 256)
        throw Error(`${n.label}: Message is limited to 256 characters.`);
      try {
        checkFields(n.msg);
      } catch (e) {
        throw Error(`${n.label}: ${e.message}`);
      }
    }
    // "Show on the Status display" (lib/statusfw.js): true, or left out.
    if (n.status === true && statusfw.canShow(n.type)) n.status = true;
    else delete n.status;
  }
  const unique = new Set();
  // GPIO input / GPIO output: the pin is one end, so there is no wire on it. Older
  // flows had wires into a GPIO input or out of a GPIO output: they are dropped.
  flow.edges = flow.edges.filter((e) => {
    const from = flow.nodes.find((n) => n.id === e?.from);
    const to = flow.nodes.find((n) => n.id === e?.to);
    return !(from?.type === "digital-write" || to?.type === "digital-read");
  });
  for (const e of flow.edges) {
    if (!e || !ids.has(e.from) || !ids.has(e.to))
      throw Error("Connection references a missing node.");
    const standalone = [e.from, e.to]
      .map((id) => flow.nodes.find((n) => n.id === id))
      .find((n) => defs[n.type].standalone);
    if (standalone)
      throw Error(
        `${standalone.label} has no wires: to show a node's status on it, tick "Show on the Status display" in that node's Properties.`,
      );
    if (defs[flow.nodes.find((n) => n.id === e.to).type].source)
      throw Error(
        "Input nodes (inject, terminal, Radio in, web in, BLE in, Input pin, switch, push button) cannot receive connections.",
      );
    const fromNode = flow.nodes.find((n) => n.id === e.from);
    const fromDef = defs[fromNode.type];
    if (fromDef.sink)
      throw Error(`${fromNode.label || fromDef.label} has no output connection.`);
    // Output port: only nodes with several outputs (Counter) use 1, 2, …
    if (e.port === undefined || e.port === null || e.port === 0) delete e.port;
    else if (
      !Number.isInteger(e.port) ||
      e.port < 0 ||
      e.port >= (fromDef.outputs?.length || 1)
    )
      throw Error("Connection from an output that does not exist.");
    const key = e.from + ">" + e.to + ">" + (e.port || 0);
    if (unique.has(key)) throw Error("Duplicate connection.");
    unique.add(key);
  }
  const seen = new Set(),
    visiting = new Set(),
    all = wiring(flow);
  const visit = (id) => {
    if (visiting.has(id))
      throw Error("Cycles are unsupported (Link out / Link in included).");
    if (seen.has(id)) return;
    visiting.add(id);
    // A PWA or BLE phone node's input only goes to the phone (it never passes on), so a
    // loop back into it (keys → logic → phone screen) is no cycle.
    all
      .filter((e) => e.from === id)
      .filter((e) => !["pwa", "ble-phone"].includes(flow.nodes.find((n) => n.id === e.to)?.type))
      .forEach((e) => visit(e.to));
    visiting.delete(id);
    seen.add(id);
  };
  flow.nodes.forEach((n) => visit(n.id));
  return flow;
}
const isLink = (type) => type === "link-in" || type === "link-out";
// A node's default Message box: inputs name where a message comes from.
const defaultFields = (n) =>
  defs[n.type].source ? JSON.stringify({ topic: n.name }) : "{}";
// One pin for two nodes: an input and an output, or two outputs, clash (two
// inputs, or nodes sharing an I2C bus, do not). uses: pin → [pinsOf entries].
const pinRole = (use) => (use === "in" || use === "adc" ? "input" : "output");
function pinClashes(uses) {
  const out = [];
  const who = (p) => `${p.name || p.label} (${defs[p.type].label})`;
  for (const [pin, list] of uses) {
    // Nodes on one shared bus count once.
    const own = list.filter(
      (p, k) => !p.shared || list.findIndex((q) => q.shared === p.shared) === k,
    );
    const ins = own.filter((p) => pinRole(p.use) === "input");
    const outs = own.filter((p) => pinRole(p.use) === "output");
    if (ins.length && outs.length)
      out.push(
        `GPIO ${pin} is an input for ${ins.map(who).join(", ")} and an output for ${outs.map(who).join(", ")}. A pin can be an input or an output, not both: choose another pin for one of them.`,
      );
    else if (outs.length > 1)
      out.push(
        `GPIO ${pin} is driven by ${outs.map(who).join(" and ")}: two outputs on one pin fight each other. Choose another pin for one of them.`,
      );
  }
  return out;
}
// The program's name and fingerprint (lib/progfw.js), from the flow as it is on screen.
const programOf = (flow) => progfw.progOf(validate(structuredClone(flow)));
// Board-specific checks. Errors block firmware generation; warnings are shown to the user.
function analyze(flow, boardId) {
  const prog = programOf(flow);
  flow = expandCustom(flow);
  validate(flow);
  if (!boards[boardId]) throw Error("Choose a supported board.");
  const errors = [],
    warnings = [];
  const uses = new Map();
  // ESP32 GPIO 34–39 (and ESP8266 GPIO 16) ignore a pull-up request.
  const noPull = (pin, label) =>
    warnings.push(
      `${label}: GPIO ${pin} has no internal pull-up on ${boards[boardId].label}. Wire an external pull-up (or pull-down) resistor, or the reading floats (often stuck at 0).`,
    );
  // Simulation-only nodes (Screen) build to nothing on the board, except a Screen
  // after a USB to PC node: it shows on the PC what the board sends over USB.
  const fromUsb = (n) =>
    flow.edges.some((e) => e.to === n.id && flow.nodes.find((m) => m.id === e.from)?.type === "usb-out");
  const simOnly = flow.nodes.filter((n) => defs[n.type].simOnly && !fromUsb(n));
  if (simOnly.length)
    warnings.push(
      `${simOnly.map((n) => `${n.label} (${n.name || n.type})`).join(", ")}: simulation only; on the board ${simOnly.length > 1 ? "they do" : "it does"} nothing (with ▶ Start real, a Debug build shows on the PC what reaches ${simOnly.length > 1 ? "them" : "it"} on the board).`,
    );
  errors.push(...sharedVariables(flow.nodes).problems); // C/C++ "shared" lines
  errors.push(...linuxfw.check(flow, boards[boardId]));
  errors.push(...sdfw.check(flow, boards[boardId], pinsOf)); // SD card part, file functions
  warnings.push(...keepfw.warnings(flow.nodes, boards[boardId].family, boards[boardId].label));
  for (const n of flow.nodes) {
    // One entry per pin of a hardware node.
    for (const { pin, use, label, shared } of pinsOf(n)) {
      const r = checkPin(boardId, pin, use, label, shared);
      errors.push(...r.errors);
      // An RGB LED part on the board's own RGB LED pin is that LED: no "shared" warning.
      warnings.push(...r.warnings.filter((w) => !(n.type === "rgb-write" && /shared with the onboard RGB LED/.test(w))));
    }
    for (const p of pinsOf(n)) {
      if (!uses.has(p.pin)) uses.set(p.pin, []);
      uses.get(p.pin).push({ ...p, type: n.type });
    }
    if (
      (n.type === "digital-read" || n.type === "gpio-watch") &&
      n.config.pull !== "none" &&
      boards[boardId].noPull?.includes(n.config.pin)
    )
      noPull(n.config.pin, n.label);
    // The ESP8266 has internal pull-ups only.
    if (
      (n.type === "digital-read" || n.type === "gpio-watch") &&
      n.config.pull === "pulldown" &&
      boards[boardId].family === "esp8266"
    )
      errors.push(
        `${n.label}: the ESP8266 has no internal pull-down. Choose "Internal pull-up" with the button to GND, or "Floating / external resistor" with a 10 kΩ resistor from the pin to GND and the button to 3.3 V.`,
      );
    if (n.type === "arduino") {
      warnings.push(...arduinoWarnings(n, boards[boardId].family, flow.edges.filter((e) => e.to === n.id).map((e) => flow.nodes.find((m) => m.id === e.from)?.name).filter(Boolean)));
      // Node-RED language: the code has msg and sendMsg() of its own.
      if (flow.language === "nodered")
        for (const m of flow.nodes)
          if (["msg", "sendMsg"].includes(m.name) && flow.edges.some((e) => (e.to === n.id && e.from === m.id) || (e.from === n.id && e.to === m.id)))
            errors.push(`${m.label}: in Node-RED language C/C++ code has a ${m.name} of its own: give this node another variable name.`);
      // Wired both into and out of it (a feedback loop): its name is the input.
      const into = new Set(flow.edges.filter((e) => e.to === n.id).map((e) => e.from));
      for (const id of new Set(flow.edges.filter((e) => e.from === n.id).map((e) => e.to)))
        if (into.has(id)) {
          const m = flow.nodes.find((x) => x.id === id);
          warnings.push(
            `${n.label}: ${m?.label || id} is wired both into and out of it, so in its code ${m?.name || "its name"} is the latest value it sent. Assigning that name does not send to it: send(x) does (to every connected output).`,
          );
        }
      // esp_camera_sensor_get() changes the settings of the camera a Camera node
      // starts (lib/camerafw.js); without one there is no camera (or library).
      const code = codeOnly([n.config.vars, n.config.setup, n.config.message, n.config.loop, n.config.error].join("\n"));
      if (/\besp_camera_sensor_get\s*\(/.test(code) && !flow.nodes.some((m) => m.type === "camera"))
        errors.push(
          `${n.label}: esp_camera_sensor_get() changes the settings of a Camera node's camera; add a Camera node to this board (or remove those lines).`,
        );
      // CameraBmp: a Camera node's latest picture as a BMP (lib/camerafw.js).
      if (/\bCameraBmp\b/.test(code) && !flow.nodes.some((m) => m.type === "camera"))
        errors.push(`${n.label}: CameraBmp reads a Camera node's picture; add a Camera node to this board (or remove those lines).`);
    }
  }
  // A board whose camera pins are free without a camera (Waveshare ESP32-S3-ETH):
  // with a camera in the flow, they are the camera's.
  const camBoard = boards[boardId];
  const hasCamera = flow.nodes.some(
    (n) => n.type === "camera" || (n.type === "input-device" && n.config?.device === "camera"),
  );
  if (camBoard.cameraShared && camBoard.camera && hasCamera) {
    const role = new Map(Object.entries(camBoard.camera).filter(([, p]) => p >= 0).map(([r, p]) => [p, r]));
    for (const n of flow.nodes)
      for (const { pin, label } of pinsOf(n))
        if (role.has(pin))
          errors.push(
            `${label || n.label}: GPIO ${pin} is the camera's ${role.get(pin).toUpperCase()} pin, and this flow uses the camera. Move it to a pin the camera leaves free (${camBoard.gpio.filter((p) => !role.has(p)).join(", ")}).`,
          );
  }
  warnings.push(...pinClashes(uses));
  // Analog → Logic / Timer, and Logic / Timer → analog outputs, need a converter.
  {
    const all = wiring(flow);
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    const upstream = (n) =>
      all.filter((e) => e.to === n.id).map((e) => byId.get(e.from));
    for (const e of all) {
      const why = wireProblem(byId.get(e.from), byId.get(e.to), upstream);
      if (why) errors.push(why);
    }
    // A chosen Input or Output type that changes a value on its way: a warning.
    for (const e of all) {
      const a = byId.get(e.from),
        b = byId.get(e.to);
      if (!a.vtype && !b.itype) continue;
      const note = conversionNote(varType(a, upstream), inType(b, upstream));
      if (note)
        warnings.push(
          `${a.label} (${a.name}) → ${b.label} (${b.name}): ${note}.`,
        );
    }
  }
  // Logic nodes: named inputs (Set, Reset, Data, Clock) must be connected.
  for (const n of flow.nodes)
    if (n.type === "logic") {
      const inputs = wiring(flow)
        .filter((e) => e.to === n.id)
        .map((e) => flow.nodes.find((m) => m.id === e.from));
      const r = logic.warnings(n, inputs);
      errors.push(...r.errors);
      warnings.push(...r.warnings);
    }
  // Camera: one per board, and not together with an Image sensor (one camera).
  {
    const stills = flow.nodes.filter((n) => n.type === "camera");
    if (stills.length > 1)
      errors.push("A board has one camera: use one Camera node.");
    for (const n of stills) errors.push(...camerafw.problems(n));
    for (const n of stills)
      if (camerafw.alone(n, flow.edges.filter((e) => e.to === n.id)) && Number(n.config.every) < 2000 && (n.config.color !== "jpeg" || !["QVGA", "VGA", "SVGA"].includes(n.config.size)))
        warnings.push(`${n.label}: moving pictures will be slow with these settings. In its Properties choose Resolution VGA and Colour JPEG, or a longer time between pictures.`);
    if (
      stills.length &&
      flow.nodes.some(
        (n) => n.type === "input-device" && n.config.device === "camera",
      )
    )
      errors.push(
        "The Camera node and an Input device Image sensor both use the board's camera: keep one of them.",
      );
  }
  // Timers and counters: Set / Reset (Count / Reset) inputs connected.
  for (const n of flow.nodes)
    if (n.type === "timer" || n.type === "counter") {
      const byId = new Map(flow.nodes.map((m) => [m.id, m]));
      const inputs = [
        ...new Set(
          wiring(flow)
            .filter((e) => e.to === n.id)
            .map((e) => e.from),
        ),
      ].map((id) => byId.get(id));
      errors.push(...(n.type === "timer" ? timer : counter).check(n, inputs));
    }
  // Peripherals: Trigger and parameter inputs connected; the trigger is on / off.
  for (const n of flow.nodes)
    if (n.type === "peripheral") {
      const all = wiring(flow);
      const byId = new Map(flow.nodes.map((m) => [m.id, m]));
      const inputs = all
        .filter((e) => e.to === n.id)
        .map((e) => byId.get(e.from));
      errors.push(...peripheral.check(n, inputs));
      const trigger = inputs.find((m) => m.name === n.config.trigger);
      const upstream = (m) =>
        all.filter((e) => e.to === m.id).map((e) => byId.get(e.from));
      if (trigger && sendsSignal(trigger, "analog", upstream))
        errors.push(
          `${n.label}: Trigger input ${trigger.name} sends an analog value, not on / off. Convert it first with a C/C++ node (Threshold under FUNCTIONS; on a Linux board the Threshold or Compare node), or use a button or switch.`,
        );
    }
  errors.push(...blefw.phoneErrors(flow.nodes)); // one BLE phone link, not with BLE out
  // Nodes that produce a value for the next node, but have nothing connected.
  const SINKS = new Set([
    "digital-write",
    "pwm-write",
    "mqtt-out",
    "ble-out",
    "web-out",
    "debug",
    "display",
    "pulse",
    "link-out",
  ]);
  for (const n of flow.nodes)
    if (
      !SINKS.has(n.type) &&
      !defs[n.type].sink &&
      !defs[n.type].quietOutput && // e.g. a motor: sending on is optional
      !(n.type === "arduino" && !sends(n.config)) && // code without send() is an end point
      !statusfw.shown(flow.nodes).includes(n) && // its value shows on the Status display
      !flow.edges.some((e) => e.from === n.id)
    )
      warnings.push(
        `${n.label}'s output is not connected: its value goes nowhere. Connect it to e.g. Display, Radio out or Debug.`,
      );
  for (const n of flow.nodes) {
    const other = n.type === "link-in" ? "link-out" : "link-in";
    if (
      isLink(n.type) &&
      !flow.nodes.some(
        (m) => m.type === other && m.config.link === n.config.link,
      )
    )
      warnings.push(
        n.type === "link-in"
          ? `${n.label}: no Link out uses link name "${n.config.link}", so it never fires.`
          : `${n.label}: no Link in uses link name "${n.config.link}", so its value goes nowhere.`,
      );
  }
  const board = boards[boardId];
  for (const [need, f] of Object.entries(FEATURES))
    if (!f.has(board) && flow.nodes.some((n) => needsOf(n) === need))
      errors.push(f.missing(board));
  // Radio in/out over I2C and ESP-NOW: roles, pins, addresses, channel.
  const radio = radiofw.check(flow, boardId, board);
  errors.push(...radio.errors);
  warnings.push(...radio.warnings);
  // Input / Output devices: shared I2C bus, one camera, servo channels, speeds.
  const dev = devices.check(flow, board);
  errors.push(...dev.errors);
  warnings.push(...dev.warnings);
  // Voice command / Speak (lib/speechfw.js).
  const speech = speechfw.check(flow);
  errors.push(...speech.errors);
  warnings.push(...speech.warnings);
  // Status display: one per board, and the nodes that show on it.
  const status = statusfw.check(flow);
  errors.push(...status.errors);
  warnings.push(...status.warnings);
  for (const n of flow.nodes)
    if (
      !defs[n.type].source &&
      !defs[n.type].standalone && // no wires by design (Status)
      !flow.edges.some((e) => e.to === n.id) &&
      !(n.type === "display" && n.config.initial) && // shows its boot text
      !camerafw.alone(n.type === "camera" ? n : {}, []) && // takes pictures by itself
      !(n.type === "arduino" && (n.config.loop.trim() || n.config.setup.trim())) // runs by itself
    )
      warnings.push(
        `${n.label} has no incoming connection and will never run.`,
      );
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], prog };
}
function checkSettings(s) {
  if (!boards[s.board]) throw Error("Choose a supported board.");
  const port = Number(s.port || 1883);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid broker port.");
  const host = String(s.host || "192.168.1.10").trim();
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host))
    throw Error("Firmware broker host must be a hostname or IPv4 address.");
  if (s.deviceId && !/^[A-Za-z0-9_-]{1,32}$/.test(s.deviceId))
    throw Error("Device ID may use letters, digits, - and _ (max 32).");
  if (Buffer.byteLength(String(s.ssid || "")) > 32)
    throw Error("WiFi SSID is limited to 32 bytes.");
  if (Buffer.byteLength(String(s.password || "")) > 64)
    throw Error("WiFi password is limited to 64 bytes.");
  if (s.profile && !["debug", "release"].includes(s.profile))
    throw Error("Build profile must be debug or release.");
  // LAN connection: WiFi (default) or Ethernet with a W5500 SPI module (ESP32 only).
  const link = s.link === "ethernet" ? "ethernet" : "wifi";
  if (s.link && !["wifi", "ethernet"].includes(s.link))
    throw Error("LAN connection must be WiFi or Ethernet.");
  const board = boards[s.board];
  if (link === "ethernet" && (board.family !== "esp32" || board.wifi === false))
    throw Error(
      `Ethernet (W5500) is available on ESP32 boards; ${board.label} connects with ${board.wifi === false ? "USB only" : "WiFi"}. Choose WiFi as the LAN connection.`,
    );
  return {
    ...s,
    link,
    eth: link === "ethernet" ? ethfw.pinsOf(s.eth, board) : null,
    port,
    host,
    telemetry: s.telemetry !== false,
    profile: s.profile || "debug",
    ota: s.ota !== false,
    // How remote update arrives: "mqtt" (through the broker, encrypted and signed) or
    // "lan" (over WiFi, straight to the board's IP: ArduinoOTA, no MQTT needed).
    // "both" (Board Doctor): the next update may come either way.
    otaVia: ["lan", "both"].includes(s.otaVia) ? s.otaVia : "mqtt",
    emulate: s.emulate === true,
    usbTest: s.usbTest === true,
    // false = WiFi and MQTT off (single chip, USB only); true / unset = as needed.
    network: s.network !== false,
    // false = WiFi without MQTT (Web / Camera pages, ESP-NOW on the router's channel):
    // no broker, telemetry, MQTT tests or remote update.
    mqtt: s.mqtt !== false,
    // false = no dev mode in debug builds (lib/devfw.js; ESP32-S3 with PSRAM only).
    devMode: s.devMode !== false,
    // Board Doctor (the Diagnostic page): self-tests and pin control (lib/doctorfw.js).
    doctor: doctorfw.options(s.doctor, s.board),
    // "With Simulate": always in Serial I/O mode (lib/iomodefw.js); debug builds only.
    serialIo: s.serialIo === true && s.profile !== "release" && !s.doctor,
  };
}
// What a build contains. Debug builds carry the IDE's debugging hooks (telemetry,
// MQTT debug/inject, USB status). Release builds run on their own: only the flow,
// plus remote update when enabled. Without MQTT nodes and remote update, a release
// build never starts WiFi.
function features(flow, s) {
  const debug = s.profile !== "release";
  const mqttNodes =
    flow.nodes.some(isMqttRadio) || flow.nodes.some((n) => n.type === "pwa");
  const hotspot = flow.nodes.some((n) => n.type === "hotspot");
  // Boards without a radio build without WiFi, MQTT and remote
  // update; debug builds then talk over USB serial only.
  const wifi = boards[s.board].wifi !== false;
  // WiFi and MQTT are optional: the Device panel can switch both off (single chip),
  // and a USB test build has them off as well.
  const offline = s.usbTest || s.network === false;
  // MQTT can be switched off on its own: WiFi then starts only for what needs it.
  const mqtt = s.mqtt !== false;
  const web = webfw.uses(flow.nodes);
  const local = radiofw.uses(flow.nodes).local;
  // net: WiFi and the MQTT client. Local MQTT: the board's own broker needs WiFi
  // (but no outside broker). USB test builds keep WiFi off, even in debug builds.
  // Remote update: over MQTT, or over WiFi (the LAN).
  const otaOk = wifi && s.ota && !offline;
  const otaMqtt = otaOk && mqtt && s.otaVia !== "lan";
  const otaLan = otaOk && ["lan", "both"].includes(s.otaVia);
  const net = wifi && !offline && mqtt && (debug || otaMqtt || mqttNodes || web || local);
  return {
    debug,
    // The PC's test channel on the upload port (node reports, PC inputs, simulated
    // I/O): every debug build has it, off until "sim on"; never in standalone release
    // firmware.
    emulate: debug,
    // Serial I/O mode (lib/iomodefw.js): the pin whose jumper chooses it, or null.
    // Built "With Simulate" (s.serialIo): always in that mode, no jumper read.
    ioJumper: debug && !s.doctor && !s.serialIo ? (boards[s.board].ioJumper ?? null) : null,
    ioAlways: debug && !!s.serialIo,
    // Dev mode (lib/devfw.js): "dev" diagnostics for tools/mfdev.js and AI agents, in
    // debug builds for ESP32-S3 boards with PSRAM.
    dev: debug && !s.usbTest && s.devMode !== false && devfw.supports(boards[s.board]),
    doctor: debug && s.doctor ? s.doctor : null, // Board Doctor (lib/doctorfw.js)
    // Remote update: over MQTT (the ESP cores' Update, commands through the broker) or
    // over WiFi (ArduinoOTA on the LAN, no MQTT needed). The chosen one is built in, or
    // both (otaVia "both").
    ota: otaMqtt || otaLan,
    otaMqtt,
    otaLan,
    net,
    // WiFi joined to the router: with MQTT, or without it for Web / Camera / Local MQTT
    // or remote update over WiFi.
    online:
      net ||
      (wifi && !offline && hotspot) ||
      (wifi && !offline && !mqtt && (web || local)) ||
      otaLan,
    // The LAN through a W5500 Ethernet module instead of WiFi (lib/ethfw.js).
    eth:
      s.link === "ethernet" &&
      (net || (wifi && !offline && !mqtt && (web || local)) || otaLan),
    mqttOff: !mqtt,
    // USB test: what each node handles, and the pin levels, on USB serial.
    log: s.usbTest === true,
    offline,
    mqttNodes,
    wifi,
    hotspot,
    web,
    webOuts: webfw.outs(flow.nodes),
    language: flow.language === "nodered" ? "nodered" : "arduino",
    // For device nodes (lib/devices.js): chip family, camera pins, servo channels.
    family: boards[s.board].family,
    camera: boards[s.board].camera || null,
    // A camera whose power a pin switches (Waveshare ESP32-S3-ETH: GPIO 8 LOW = on).
    cameraPower: boards[s.board].cameraPower || null,
    servoChannel: devices.servoChannels(flow.nodes),
    // The board's own screen (lib/displayfw.js): an I2C OLED box on its bus and
    // address draws through it (devices.onBuiltInOled).
    screen: boards[s.board].display || null,
    displays: flow.nodes.filter((n) => n.type === "display"),
    screens: screenfw.screensOf(flow.nodes), // displays wired to the board
    // The second I2C bus ("sda,scl"; Wire1): I2C displays on other pins than the first.
    i2c1: devices.i2cBuses(flow.nodes, boards[s.board].display)[1] || null,
    // A USB to PC node sends values and Camera pictures to the PC over USB
    // (lib/usbfw.js; debug builds, after the IDE's handshake).
    usbOut: flow.nodes.some((n) => n.type === "usb-out"),
    // An SD card part (lib/sdfw.js): C/C++ nodes get the file functions.
    sd: !!sdfw.partOf(flow) && boards[s.board].family === "esp32",
  };
}
// The firmware generator's own version: a hash of Microflow's lib/*.js, so the build
// ID also changes when Microflow's firmware code changes (after an update), not only
// with the flow and settings. Otherwise new firmware looks like the old build.
const GENERATOR = (() => {
  const fs = require("node:fs");
  const hash = createHash("sha256");
  for (const file of fs.readdirSync(__dirname).filter((f) => f.endsWith(".js")).sort())
    hash.update(file).update(fs.readFileSync(require("node:path").join(__dirname, file)));
  return hash.digest("hex").slice(0, 8);
})();
// Build ID identifies the flow + non-secret settings + generator so telemetry can
// reveal stale firmware.
const buildId = (flow, s) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        GENERATOR,
        flow.nodes,
        flow.edges,
        s.board,
        s.host,
        s.port,
        s.deviceId || "",
        s.telemetry,
        s.profile,
        s.ota,
        true, // (was "PC input emulation": every debug build has the test channel now)
        ...(s.ota && s.otaVia !== "mqtt" ? [s.otaVia === "lan" ? "otaLan" : "otaBoth"] : []), // (older build IDs stay the same)
        ...(s.doctor ? ["doctor", s.doctor] : []),
        flow.language || "arduino",
        ...(s.usbTest ? ["usbTest"] : []), // (older build IDs stay the same)
        ...(s.network === false ? ["noNetwork"] : []),
        ...(s.mqtt === false ? ["noMqtt"] : []),
        ...(s.devMode === false ? ["noDev"] : []),
        ...(s.serialIo ? ["serialIo"] : []),
        ...(s.link === "ethernet" ? ["eth", s.eth] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 10);
const nullable = (v) => (v ? quoted(v) : "NULL");
// Placeholder keys for previews; real keys are added only when compiling.
const PREVIEW_KEYS = {
  enc: Buffer.alloc(32),
  mac: Buffer.alloc(32),
  lan: "inserted-at-compile-time",
};
const lines = (items) => items.filter(Boolean).join("\n");
// ── USB test builds: a readable log on USB serial ──
const ascii = (t) => String(t).replace(/[^\x20-\x7e]/g, "?").replace(/["\\]/g, "'");
// Digital pins of the flow: [pin, what, mode text].
function logPins(nodes) {
  const out = [];
  for (const n of nodes) {
    const who = ascii(`${n.label || n.type}${n.name ? " (" + n.name + ")" : ""}`);
    const p = Number(n.config?.pin);
    if (n.type === "gpio-watch" || n.type === "digital-read")
      out.push([p, who, n.config.pull === "pullup" ? "INPUT_PULLUP" : n.config.pull === "pulldown" ? "INPUT_PULLDOWN" : "INPUT"]);
    else if (["digital-write", "pulse"].includes(n.type)) out.push([p, who, "OUTPUT"]);
  }
  return out.filter(([p]) => Number.isInteger(p));
}
function logGlobals(nodes) {
  const names = nodes.map((n) => `"${ascii(`${n.label || n.type}${n.name ? " (" + n.name + ")" : ""}`)}"`);
  return `// USB test build: each box's value on USB serial.
const char* const MF_LOG_NAMES[] = { ${names.join(", ")} };
void mfLog(size_t i, const String& value, int output) {
  Serial.print("["); Serial.print(millis()); Serial.print(" ms] "); Serial.print(MF_LOG_NAMES[i]);
  if (output) { Serial.print(" output "); Serial.print(output); }
  Serial.print(" -> "); Serial.println(value);
}
`;
}
function logSetup(nodes) {
  const pins = logPins(nodes);
  return [
    '  Serial.println("USB test build: WiFi OFF. Pins:");',
    ...pins.map(([p, who, mode]) => `  Serial.println("  GPIO ${p}: ${mode}  <- ${who}");`),
    ...(pins.length ? [] : ['  Serial.println("  (no GPIO boxes in this flow)");']),
  ].join("\n");
}
function logLoop(nodes) {
  const pins = [...new Set(logPins(nodes).map(([p]) => p))];
  if (!pins.length) return "";
  return `{ static unsigned long mfLogAt = 0; if (millis() - mfLogAt >= 2000UL) { mfLogAt = millis(); Serial.print("[pins]"); ${pins.map((p) => `Serial.print(" GPIO ${p}="); Serial.print(digitalRead(${p}));`).join(" ")} Serial.println(); } }`;
}
// settings.usbCdc: the upload port is the chip's own USB (vendor 303A, found by the
// server or Web flash). Only for ESP32 boards whose FQBN leaves Serial on the UART.
const usbCdc = (board, s) =>
  s.usbCdc === true && board.family === "esp32" && !board.usbSerial && !/CDCOnBoot=/.test(board.fqbn);
// Adds a board menu option to an FQBN that may already carry options (a:b:c:x=1,y=2).
const withOption = (fqbn, option) =>
  fqbn + (fqbn.split(":").length > 3 ? "," : ":") + option;
// Board options set (or replaced) by key: "PSRAM=opi" replaces an earlier PSRAM.
function withOptions(fqbn, options) {
  const [vendor, arch, board, opts = ""] = fqbn.split(":");
  const map = new Map(
    opts
      .split(",")
      .filter(Boolean)
      .map((o) => o.split("=")),
  );
  for (const o of options) {
    const [k, v] = o.split("=");
    map.set(k, v);
  }
  const list = [...map].map(([k, v]) => `${k}=${v}`).join(",");
  return `${vendor}:${arch}:${board}${list ? ":" + list : ""}`;
}
// What the board's pins do in this build, one line each, for USB serial (at start-up
// and the "io" command): REAL pin or SIMULATED (I/O Simulated: from / to the PC), and
// the camera's picture format.
function ioLines(nodes, simIds) {
  const out = [];
  for (const n of nodes) {
    const label = String(n.label || n.type).replace(/[\x00-\x1f]/g, " ").slice(0, 40);
    if (n.type === "camera") {
      const c = n.config;
      out.push(`Camera ${label}: ${String(c.sensor || "").toUpperCase()} ${c.size}, ${c.color === "jpeg" ? "JPEG made by the camera (fast web pictures)" : c.color === "gray" ? "grey, converted by the board" : "colour, converted to JPEG by the board (slower)"}`);
      continue;
    }
    const pins = [...new Set(pinsOf(n).map((p) => p.pin))].filter((p) => Number.isInteger(p) && p >= 0);
    if (!pins.length) continue;
    const dir = defs[n.type].source ? "in" : "out";
    out.push(
      `GPIO ${pins.join("/")} ${label}: ${
        simIds.has(n.id)
          ? dir === "in"
            ? "SIMULATED (value from the PC)"
            : "SIMULATED (shown on the PC, pin not driven)"
          : "REAL pin"
      }`,
    );
  }
  return out.slice(0, 30);
}
// "io" in the debug test terminal (lib/shellfw.js): each pin REAL or SIMULATED.
const IO_COMMAND = '  if (cmd == "io") return String(MF_IO);\n';
// "hello": the start-up lines again (build, board and flow, network, web page and
// camera addresses). The start-up messages come before a terminal can listen on a
// board whose USB is the chip's own (its USB restarts with it), so Microflow's
// terminal sends hello each time it connects (public/app.js updateSerialUI).
const HELLO_COMMAND = '  if (cmd == "hello") return mfHello();\n';
// "camtest [pictures]": the picture speed test (lib/camerafw.js), in WiFi builds with a Camera.
const camTest = (flow, f) => flow.nodes.some((n) => n.type === "camera") && camerafw.hasSpeedTest(f);
const CAMTEST_COMMAND =
  "  String mfCamSpeed(const String& arg);\n" +
  '  if (cmd == "camtest") { int sp = line.indexOf(\' \'); return mfCamSpeed(sp < 0 ? String("") : line.substring(sp + 1)); }\n';
function helloCode(f, flow, board, id) {
  const ap = flow.nodes.find((n) => n.type === "hotspot");
  const apOnly = ap && ap.config.mode !== "apsta";
  const cams = flow.nodes.filter((n) => n.type === "camera");
  const lan = f.eth ? "Ethernet" : "WiFi";
  // (In Ethernet builds ethfw.port() turns the WiFi calls below into ETH ones.)
  const net = !f.online
    ? '  s += "\\nNetwork: off in this build";\n'
    : apOnly
      ? `  String ip = WiFi.softAPIP().toString();\n  bool up = true;\n  s += String("\\nHotspot: ") + ip;\n`
      : `  bool up = WiFi.status() == WL_CONNECTED;\n  String ip = WiFi.localIP().toString();\n  s += up ? String("\\n${lan} connected: ") + ip : String("\\n${lan}: not connected yet");\n`;
  const pages = f.online
    ? (f.web ? '  if (up) s += String("\\nWeb page: http://") + ip + "/";\n' : "") +
      cams.map((n) => `  if (up) s += String("\\nCamera picture: http://") + ip + "/camera/${n.id}.png (type camera for a new one)";\n`).join("")
    : "";
  return `// "hello": the start-up lines again, for a terminal that connected later.
String mfHello() {
  String s = String("Microflow ${id} ${f.debug ? "debug" : "release"} as ") + mfId;
  s += ${quoted(`\nBoard: ${board.label} · flow "${String(flow.name || "flow").replace(/[\x00-\x1f]/g, " ").slice(0, 60)}"`)};
${net}${pages}  return s;
}
`;
}
// Release builds' USB serial: help, status, wifi, reboot, and the flow's Terminal
// nodes (mfTerminal). Replies start with "» ", as in debug builds.
function releaseSerial(f, terminal, camtest = false) {
  const wifi = f.online
    ? `WiFi.status() == WL_CONNECTED ? String("connected to ") + WiFi.SSID() + " · " + WiFi.localIP().toString() + " · " + String(WiFi.RSSI()) + " dBm" : String("not connected (status ") + String((int)WiFi.status()) + ")"`
    : `String("off in this build")`;
  return `// USB serial in release builds: a few commands${terminal ? " and the Terminal nodes" : ""}.
String mfBasicCommand(String line) {
  line.trim();
  int sp = line.indexOf(' ');
  String cmd = sp < 0 ? line : line.substring(0, sp);
  cmd.toLowerCase();
  if (cmd == "help" || cmd == "?") return "commands: help | status | hello | io | wifi | reboot${camtest ? camerafw.SPEED_HELP : ""}${terminal ? " | the flow's Terminal commands" : ""} (release build)";
  if (cmd == "io") return String(MF_IO);
  if (cmd == "hello") return mfHello();
  if (cmd == "status") return String("Microflow ") + MF_BUILD + " release · id " + mfId + " · uptime " + String(millis() / 1000) + " s · heap " + String(ESP.getFreeHeap()) + " B";
  if (cmd == "wifi") return ${wifi};
  if (cmd == "reboot") { Serial.println("» rebooting"); Serial.flush(); delay(100); ESP.restart(); }
${camtest ? CAMTEST_COMMAND : ""}${terminal ? "  { String r = mfTerminal(line); if (r.length()) return r; }\n" : ""}  return String("error: unknown command '") + cmd + "' (try help)";
}
void mfTerminalPoll() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 10 || c == 13) {
      if (line.length()) {
        String out = String("» ") + mfBasicCommand(line);
        out.replace("\\n", "\\n» "); // "» " on each line of the reply
        Serial.println(out);
      }
      line = "";
    } else if (line.length() < 128) line += c;
  }
}
`;
}
// ESP32 WiFi events on USB serial: why a connection fails or drops (the driver's
// reason code, with a hint), and the address once connected. Repeats of the same
// reason are shown at most every 10 s (the driver retries several times a second).
const WIFI_EVENTS = `// WiFi events: why the connection fails or drops, on USB serial.
volatile unsigned long mfWifiEventAt = 0; // the driver's last connect / disconnect
const char* mfWifiReason(uint8_t r) {
  switch (r) {
    case 2: return "the router did not finish the login in time (often power dips from camera + WiFi, an extender or mesh with the same name, or the password)";
    case 3: return "the router ended the login";
    case 4: case 5: return "the router is busy or full";
    case 8: return "left the network";
    case 15: case 204: return "handshake timed out: wrong WiFi password, or a weak signal";
    case 23: case 202: return "login refused: wrong WiFi password, or the router blocks this board";
    case 200: return "signal lost (beacon timeout): too far from the router, or interference";
    case 201: return "network not found: wrong name, or a 5 GHz-only network (the ESP32 needs 2.4 GHz)";
    case 203: return "the router refused to associate";
    case 205: return "connection failed";
    case 210: case 211: return "the network's security mode is not supported";
    default: return "";
  }
}
// Logins that time out again and again (reasons 2, 15, 204) are often current dips
// while the radio sends at full power (camera + WiFi on USB power): after 3 in a row
// the board sends with less power (15, then 11 dBm), which is plenty near a router.
void mfWifiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  static uint8_t lastReason = 0;
  static unsigned long lastShown = 0;
  static uint8_t timeouts = 0;
  static bool lowered = false; // transmit power lowered for the logins (below)
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    mfWifiEventAt = millis();
    uint8_t r = info.wifi_sta_disconnected.reason;
    const uint8_t* b = info.wifi_sta_disconnected.bssid;
    if (r != lastReason || millis() - lastShown >= 10000UL) {
      lastReason = r;
      lastShown = millis();
      Serial.printf("WiFi: not connected, reason %u %s (RSSI %d dBm, access point %02x:%02x:%02x:%02x:%02x:%02x)\\n", r, mfWifiReason(r), (int)info.wifi_sta_disconnected.rssi, b[0], b[1], b[2], b[3], b[4], b[5]);
    }
    if (r == 2 || r == 15 || r == 204) {
      timeouts++;
      if (timeouts == 3 || timeouts == 6) {
        WiFi.setTxPower(timeouts == 3 ? WIFI_POWER_15dBm : WIFI_POWER_11dBm);
        lowered = true;
        mfHw |= 4;
        Serial.printf("WiFi: %u logins timed out; sending with less power now (%d dBm): it needs less current\\n", timeouts, timeouts == 3 ? 15 : 11);
      }
    }
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    mfWifiEventAt = millis();
    lastReason = 0;
    timeouts = 0;
    // Connected with less power: it stays so. Back at full power a Freenove ESP32-S3
    // CAM (OV5640) stayed "connected" but nothing reached it (no ping, no page) and
    // pictures came slowly or not at all: the same current dips as at the logins.
    if (lowered) {
      lowered = false;
      Serial.println("WiFi: connected with less power, kept so (full power made this board's logins fail)");
    }
    uint8_t* b = WiFi.BSSID();
    Serial.printf("WiFi: connected, IP %s, %d dBm, channel %d, access point %02x:%02x:%02x:%02x:%02x:%02x\\n", WiFi.localIP().toString().c_str(), (int)WiFi.RSSI(), (int)WiFi.channel(), b ? b[0] : 0, b ? b[1] : 0, b ? b[2] : 0, b ? b[3] : 0, b ? b[4] : 0, b ? b[5] : 0);
  }
}
`;
// Nodes set to I/O "Simulated" (after pin nodes became hardware nodes): the input
// pins [node, pin, start value] the PC drives, and input devices (sensors) the PC
// feeds. Simulated outputs are the rest of `all`.
const SIM_PIN_INPUTS = new Set(["gpio-watch", "digital-read", "analog-in"]);
function simNodes(nodes) {
  const all = nodes.filter((n) => n.config?.io === "sim");
  const pins = all
    .filter((n) => SIM_PIN_INPUTS.has(n.type))
    .map((n) => [n, Number(n.config.pin), n.type !== "analog-in" && n.config.pull === "pullup" ? 1 : 0]);
  const devices = all.filter((n) => defs[n.type].source && !SIM_PIN_INPUTS.has(n.type));
  return { all, pins, devices };
}
// The I2C buses a flow uses, which the terminal's i2c scan gives back afterwards
// (lib/i2cscanfw.js): Wire (I2C parts, or the board's own OLED) and Wire1.
function scanBuses(flow, board, lcd, f) {
  const pair = (k) => (k ? k.split(",").map(Number) : null);
  const own = lcd && board.display?.driver === "ssd1306" ? [board.display.pins.sda, board.display.pins.scl] : null;
  return {
    wire: pair(devices.i2cBuses(flow.nodes, board.display)[0]) || own,
    wire1: pair(f.i2c1),
    peripheral: flow.nodes.some(
      (n) => (n.type === "mqtt-in" || n.type === "mqtt-out") && n.config?.protocol === "i2c" && n.config.i2cRole === "peripheral",
    ),
  };
}
function build(flow, rawSettings = {}) {
  const prog = programOf(flow);
  flow = expandCustom(flow);
  const s = checkSettings(rawSettings);
  // A Linux board (Luckfox) runs flows as a program on its Linux, not as Arduino
  // firmware: there is nothing to compile or flash for it here.
  if (boards[s.board].family === "linux")
    throw Error(
      `${boards[s.board].label} is a Linux board: there is no firmware to compile. Press Upload: the flow goes to the board over SSH and its Microflow runtime runs it (the first time, set the board up in that dialog).`,
    );
  const report = analyze(flow, s.board);
  if (report.errors.length) throw Error(report.errors.join(" "));
  const f = features(flow, s);
  // MQTT over TLS on port 8883 (e.g. EMQX Cloud): ESP32 boards (lib/mqtttlsfw.js).
  const tls = f.net && mqtttls.usesTls(s);
  if (tls && mqtttls.problem(boards[s.board])) throw Error(mqtttls.problem(boards[s.board]));
  // Serial on the chip's own USB: its D-/D+ pins as GPIO end the USB connection
  // (no terminal, uploads need the BOOT button).
  const usbPins = { "ESP32-C3": [18, 19], "ESP32-S2": [19, 20], "ESP32-S3": [19, 20], "ESP32-C6": [12, 13] }[
    require("./chipcheck").expectedChip(boards[s.board])
  ];
  if (usbPins && (usbCdc(boards[s.board], s) || boards[s.board].usbSerial))
    for (const n of flow.nodes)
      for (const { pin } of pinsOf(n))
        if (usbPins.includes(pin))
          report.warnings.push(
            `${n.label || n.type} uses GPIO ${pin}, a USB pin (D${pin === usbPins[0] ? "−" : "+"}) of the chip: the board's USB serial stops when the flow starts. Upload over the other USB socket, or hold BOOT while plugging in to upload again.`,
          );
  // Ethernet: the W5500's pins are the module's alone.
  if (f.eth)
    for (const [pin, role] of ethfw.usedPins(s.eth)) {
      const n = flow.nodes.find((m) => pinsOf(m).some((p) => p.pin === pin));
      if (n)
        throw Error(
          `GPIO ${pin} is the ${role} pin of the Ethernet module (Device panel) and also used by ${n.label}. Move one of them to another pin.`,
        );
      const cam = boards[s.board].camera;
      if (cam && Object.values(cam).includes(pin) && flow.nodes.some((m) => m.type === "camera"))
        throw Error(`GPIO ${pin} (Ethernet ${role}) is a camera pin on this board; choose another pin.`);
    }
  if (f.online && !f.eth && !s.ssid)
    report.warnings.push(
      "WiFi SSID is empty; the board will not connect. For a single chip that needs no network, untick “WiFi and MQTT” in the Device panel.",
    );
  // MQTT off (WiFi on): nodes that talk through a broker cannot work.
  if (f.mqttOff && f.wifi && !f.offline) {
    const needMqtt = flow.nodes.filter((n) => isMqttRadio(n) || n.type === "pwa");
    if (needMqtt.length)
      throw Error(
        `MQTT is switched off, so this build has no broker: ${needMqtt.map((n) => n.label).join(", ")} need${needMqtt.length > 1 ? "" : "s"} it. Remove ${needMqtt.length > 1 ? "them" : "it"}, or tick “Use MQTT” in the Device panel.`,
      );
    report.warnings.push(
      f.online
        ? `MQTT is off: ${f.eth ? "Ethernet (W5500) connects to the LAN" : "WiFi joins the router"} for the board's web page (Web, Camera) or Local MQTT, but there is no PC telemetry, MQTT tests or remote update; upload and the test terminal use USB.`
        : "MQTT is off and nothing in the flow needs WiFi, so WiFi stays off too: the chip runs the flow on its own; upload and the test terminal use USB.",
    );
  }
  if (f.net && !String(rawSettings.host || "").trim())
    report.warnings.push(
      `Firmware broker host is empty; this preview uses ${s.host}, which is only a placeholder. Enter the broker the board should use.`,
    );
  if (!f.debug) {
    if (s.emulate)
      report.warnings.push(
        "PC input emulation needs a Debug build: this release build reads the real pins.",
      );
    if (flow.nodes.some(isManual))
      report.warnings.push(
        "Release build: manual inject, switch and push button nodes are triggered from the IDE, so they never fire.",
      );
    if (flow.nodes.some((n) => n.type === "debug"))
      report.warnings.push("Release build: debug nodes produce no output.");
    if (!f.online && f.wifi && !f.mqttOff)
      report.warnings.push(
        "Release build without MQTT nodes or remote update: WiFi stays off and the chip runs fully offline. Updates need USB.",
      );
  }
  const board = boards[s.board];
  const sd = sdfw.firmware(flow, board, f); // an SD card part (lib/sdfw.js), or null
  if (f.log || (f.offline && f.wifi)) {
    const needNet = flow.nodes.filter(
      (n) =>
        isMqttRadio(n) ||
        n.type === "pwa" ||
        webfw.uses([n]) ||
        radiofw.uses([n]).local,
    );
    if (needNet.length)
      throw Error(
        `${f.log ? "USB test builds have" : "WiFi and MQTT are switched off, so this build has"} no WiFi: ${needNet.map((n) => n.label).join(", ")} need${needNet.length > 1 ? "" : "s"} it. Remove ${needNet.length > 1 ? "them" : "it"}, or ${f.log ? "untick USB test" : "tick “WiFi and MQTT”"} in the Device panel.`,
      );
    if (!f.log)
      report.warnings.push(
        "WiFi and MQTT are off: no PC telemetry, MQTT tests or remote update. The chip runs the flow on its own; upload and the test terminal use USB.",
      );
  }
  if (f.usbOut && !f.debug)
    report.warnings.push(
      "USB to PC: a release build has no handshake with the PC, so it sends nothing over USB. Choose a Debug build to see its values and pictures on the PC.",
    );
  if (f.log) {
    report.warnings.push(
      "USB test build: WiFi is off (no MQTT, telemetry or remote update). The serial monitor (115200 baud) shows the pin modes at start, every value each box handles, and the flow's pin levels every 2 s.",
    );
  }
  if (!f.wifi)
    report.warnings.push(
      `${board.label} has no WiFi: the firmware runs offline. Upload, board check and the test terminal work over USB; MQTT tests, telemetry and remote update are not available.${f.debug && flow.nodes.some(isManual) ? " Manual inject, switch and push button nodes fire from the test terminal: send <node id> <payload>." : ""}`,
    );
  const ble = blefw.uses(flow.nodes);
  const terminal = termfw.uses(flow.nodes);
  // Release builds on ESP boards answer a few commands on USB serial (help, status,
  // wifi, reboot) besides the flow's Terminal nodes (debug builds have the full
  // test terminal). USB test builds print their own log instead.
  const basicSerial = !f.debug && !f.log && ["esp32", "esp8266"].includes(board.family);
  // ESP32 and ESP8266 web pages also answer by name, http://<device id>.local/, which
  // stays the same when the router gives the board another IP address. (With remote
  // update, ArduinoOTA starts mDNS itself under the same name.) ESP8266's mDNS
  // answers from loop() (MDNS.update()).
  const mdns = f.web && f.online && !f.otaLan && ["esp32", "esp8266"].includes(board.family);
  if (ble && s.ota && !/PartitionScheme=/.test(board.fqbn))
    report.warnings.push(
      "Bluetooth needs a larger app partition (Minimal SPIFFS, 1.9 MB). Upload over USB the first time after adding BLE nodes; remote updates work after that.",
    );
  const id = buildId(flow, s);
  const index = new Map(flow.nodes.map((n, i) => [n.id, i]));
  // I/O "Simulated" (Input pin / Output pin): the pin's value comes from / goes to the
  // PC over the upload port (or the LAN); the real pin and its part are not touched.
  const sim = simNodes(flow.nodes);
  if (sim.all.length && !f.emulate)
    throw Error(
      `${sim.all.map((n) => n.label).join(", ")} ${sim.all.length > 1 ? "are" : "is"} set to I/O Simulated, which needs a Debug build (the PC sends and receives the values over the upload port). Choose Debug, or set ${sim.all.length > 1 ? "them" : "it"} to Real pin.`,
    );
  const simIds = new Set(sim.all.map((n) => n.id));
  // REAL / SIMULATED per pin, and the camera's format (USB serial: start-up, "io").
  const io = ioLines(flow.nodes, simIds);
  // Nodes with pins of their own: in Serial I/O mode the PC stands in for them (the
  // camera, the SD card and radio links keep their hardware).
  const jumper = f.ioAlways || f.ioJumper !== null; // it can run in Serial I/O mode
  const pinTest = jumper && /^esp32:esp32:esp32s3\b/.test(board.fqbn); // "pins" (lib/pincheckfw.js)
  // The board's own RGB LED has no wire to it and lights nothing dangerous: it works in
  // Serial I/O mode too, so a test can be seen. So does its plain onboard LED, when the part
  // on that pin is an LED (a relay or motor wired there stays off).
  const ownLed = (n) =>
    n.type === "rgb-write"
      ? n.config.count < 2 && /onboard RGB LED/.test(board.notes?.[n.config.pin] || "")
      : ["digital-write", "pwm-write", "pulse"].includes(n.type) && /onboard LED/.test(board.notes?.[n.config.pin] || "") && !!flow.parts?.some((p) => p.type === "led" && p.pins?.pin === n.config.pin);
  const onPins = (n) =>
    jumper && !ownLed(n) && n.type !== "camera" && !n.type.startsWith("mqtt-") && !simIds.has(n.id) &&
    (n.type === "input-device" || n.type === "output-device" || pinsOf(n).some((p) => Number.isInteger(p.pin) && p.pin >= 0));
  const fw = (n) => {
    const base = defs[n.type].fw || {};
    if (onPins(n)) {
      const real = (make) => make && ((...args) => { const c = make(...args); return c ? iomode.real(c) : c; });
      // An input's loop reads through lib/emufw.js: the pin, or the PC's value.
      if (SIM_PIN_INPUTS.has(n.type) || n.type === "input-device") return { ...base, setup: real(base.setup) };
      return { ...base, setup: real(base.setup), loop: real(base.loop), body: real(base.body) };
    }
    if (!simIds.has(n.id)) return base;
    // Simulated input: no setup (the part may not be there), the loop reads the PC's value.
    if (defs[n.type].source) return { ...base, setup: undefined };
    // Simulated output: the value passes on (and is reported); the pin is left alone.
    return { ...base, setup: undefined, loop: undefined, body: () => "// I/O Simulated: the pin is not driven; the value goes to the PC" };
  };
  const all = wiring(flow);
  // C++ calls passing `v` from node i to each connected node. An Arduino node learns
  // which input sent it (mfFrom<i>), so each input is a variable of its own there.
  // The nodes wired into n, in order (an input's position is its slot).
  const slotsOf = (n) => [
    ...new Set(all.filter((e) => e.to === n.id).map((e) => e.from)),
  ];
  const wireOf = (n) => ({
    inputs: slotsOf(n).map((id) => flow.nodes[index.get(id)]),
  });
  // The C++ call passing `v` from n along one wire e.
  const callOn = (n, v, e) => {
    const j = index.get(e.to);
    if (fw(flow.nodes[j]).defs)
      return `mfArduino${j}::mfFrom${index.get(n.id)}(${v});`;
    // Nodes that tell their inputs apart (Logic): which input this is.
    if (defs[flow.nodes[j].type].slots)
      return `{ mfSlot${j} = ${slotsOf(flow.nodes[j]).indexOf(n.id)}; node${j}(${v}); }`;
    return `node${j}(${v});`;
  };
  // port: only the wires from that output (nodes with several outputs).
  const calls = (n, v, port) =>
    all
      .filter((e) => e.from === n.id)
      .filter((e) => port === undefined || (e.port || 0) === port)
      .map((e) => callOn(n, v, e));
  // The nodes wired from a C/C++ node's output, each written by its variable name
  // there (LED = 1;): [{ name, call(v) }], one per node.
  const outputsOf = (n) =>
    [...new Map(all.filter((e) => e.from === n.id).map((e) => [e.to, e])).values()].map(
      (e) => ({
        name: flow.nodes[index.get(e.to)].name,
        call: (v) => callOn(n, v, e),
      }),
    );
  const red = f.language === "nodered";
  // Nodes shown on the Status display report each value they handle (as mfTrace).
  const shownCall = (n, v, port) => {
    const c = statusfw.call(flow.nodes, n, v, port);
    return c ? "\n  " + c : "";
  };
  const fieldsOf = (n) => (n.msg ? checkFields(n.msg) : "{}");
  // Nodes with several outputs (Counter): one function per output port,
  // node<i>_out<k>(value), which the node calls itself.
  const ports = (n) => defs[n.type].outputs?.length || 0;
  const portFuncs = flow.nodes.flatMap((n, i) =>
    Array.from({ length: ports(n) }, (_, k) => {
      const next = calls(n, red ? "mfOut" : "value", k).map((c) => "  " + c);
      const wrap = red && next.length
        ? `\n  String mfOut = mfMsg::out("{}", value, ${quoted(fieldsOf(n))});`
        : "";
      const trace =
        (f.emulate ? `\n  mfTrace(${i}, value);` : "") +
        (f.log ? `\n  mfLog(${i}, value, ${k + 1});` : "");
      const status = shownCall(n, "value", k);
      return `// ${n.label.replace(/[^\x20-\x7e]/g, "?").replace(/\*\//g, "* /")}: output ${k + 1}\nvoid node${i}_out${k}(String value) {${trace}${status}${wrap}${next.length ? "\n" + next.join("\n") : "\n  (void)value;"}\n}`;
    }),
  );
  const funcs = flow.nodes.map((n, i) => {
    const next = ports(n)
      ? [] // sends through its output functions
      : calls(n, red ? "mfOut" : "value").map((c) => "  " + c);
    const body = fw(n).body?.(n, i, f, wireOf(n));
    // Arduino nodes forward (and report) only through their own send().
    // Dev mode: each node's calls, time and the crash breadcrumb (lib/devfw.js).
    const dev = f.dev ? devfw.scope(i) : "";
    if (fw(n).defs)
      return `// ${n.label.replace(/[^\x20-\x7e]/g, "?").replace(/\*\//g, "* /")} (${n.type})\nvoid node${i}(String value) {${dev}\n  ${body}\n}`;
    // Emulation builds report what passes each node (after its body, so filtered
    // messages are not reported).
    const trace =
      (f.emulate ? `\n  mfTrace(${i}, value);` : "") +
      (f.log && !ports(n) ? `\n  mfLog(${i}, value, 0);` : "");
    // With several outputs (Counter) each output function reports its own value.
    const status = ports(n) ? "" : shownCall(n, "value");
    // Input / Output types chosen in Properties: each value received, and each value
    // sent, becomes that type (private signals from loop(), char 31, pass unchanged).
    const TO = { bool: "toBool", int: "toInt", double: "toFloat" };
    const convert = (t) =>
      TO[t]
        ? `\n  if (!(value.length() && value[0] == 31)) value = mfJson::${TO[t]}(value); // as ${TYPE_LABEL[t]}`
        : "";
    const typeIn = convert(n.itype),
      typeOut = convert(n.vtype);
    // Node-RED language: the node works on msg.payload (value); what it sends is the
    // message with the new payload, its Message fields and the fields it received.
    const unwrap = red
      ? `\n  String mfIn = mfMsg::in(value, ${defs[n.type].source ? "true" : "false"});\n  value = mfMsg::payload(mfIn);`
      : "";
    const wrap =
      red && next.length
        ? `\n  String mfOut = mfMsg::out(mfIn, value, ${quoted(fieldsOf(n))});`
        : red
          ? "\n  (void)mfIn;"
          : "";
    return `// ${n.label.replace(/[^\x20-\x7e]/g, "?").replace(/\*\//g, "* /")} (${n.type})\nvoid node${i}(String value) {${dev}${unwrap}${typeIn}${body ? "\n  " + body : ""}${typeOut}${trace}${status}${wrap}${next.length ? "\n" + next.join("\n") : ""}\n}`;
  });
  // Code nodes (Arduino): defined after every global and node prototype, with
  // prototypes of their input functions first so any node can call them.
  const inputsOf = (n) =>
    all
      .filter((e) => e.to === n.id)
      .map((e) => {
        const m = flow.nodes[index.get(e.from)];
        return {
          i: index.get(e.from),
          name: m.name,
          type: varType(m, upstream),
        };
      });
  const watched = watchdogfw.secondsOf(flow, board.family);
  const codeNodes = flow.nodes.filter((n) => fw(n).defs);
  const shared = sharedVariables(flow.nodes);
  if (shared.problems.length) throw Error(shared.problems.join(" "));
  // The nodes feeding n (for variable types that follow their input).
  function upstream(n) {
    return all
      .filter((e) => e.to === n.id)
      .map((e) => flow.nodes[index.get(e.from)]);
  }
  const prototypes = codeNodes.flatMap((n) =>
    inputsOf(n).map(
      (x) =>
        `namespace mfArduino${index.get(n.id)} { void mfFrom${x.i}(const String& v); }`,
    ),
  );
  const defsCode = [
    ...(codeNodes.length ||
    sd ||
    red ||
    flow.nodes.some(
      (n) =>
        ["logic", "timer", "counter", "peripheral", "camera", "pwa", "usb-out"].includes(n.type) ||
        n.itype ||
        n.vtype,
    )
      ? [jsonfw.helpers.trim()]
      : []),
    ...(red ? [jsonfw.msgHelpers.trim()] : []),
    ...(sd ? [sd.code.trim()] : []), // file functions (after Json, before the C/C++ nodes)
    // Output nodes written by name in C/C++ nodes (LED = 1;).
    ...(codeNodes.some((n) => outputsOf(n).length) ? [MF_OUT] : []),
    ...(codeNodes.some((n) => codeDelays(n.config, f.family)) ? [delayfw.globals] : []),
    ...(prototypes.length ? [prototypes.join("\n")] : []),
    // Shared variables ("shared …" in a C/C++ node): one for all its C/C++ nodes.
    ...(shared.decls.length
      ? [`// Shared variables: one for every C/C++ node of this chip (same CPU).\nnamespace mfShared {\n${shared.decls.join("\n")}\n}`]
      : []),
    ...codeNodes.map((n) =>
      fw(n).defs(n, index.get(n.id), f, {
        shared: shared.decls.length > 0,
        // send(v) shows v on the Status display first, when the node is shown there
        // (Node-RED language: the payload of mfOut, which sendMsg() has too).
        send: [
          statusfw.call(flow.nodes, n, red ? "mfMsg::payload(mfOut)" : "v"),
          ...calls(n, red ? "mfOut" : "v"),
        ].filter(Boolean),
        inputs: inputsOf(n),
        outputs: outputsOf(n),
        language: f.language,
        fields: fieldsOf(n),
      }),
    ),
  ];
  const subscriptions = flow.nodes.filter(
    (n) => n.type === "mqtt-in" && isMqttRadio(n),
  );
  const pwas = flow.nodes.filter((n) => n.type === "pwa"); // phone pages
  const radio = radiofw.uses(flow.nodes);
  const manual = f.debug ? flow.nodes.filter(isManual) : [];
  const timed = flow.nodes.filter(
    (n) => n.type === "inject" && n.config.interval,
  );
  // C/C++ nodes set up last (below): their setup() may use the hardware the other
  // nodes start (e.g. change the camera's settings, take a picture).
  const setupOf = (list) => [
    ...new Set(
      list.map((n) => fw(n).setup?.(n, index.get(n.id), f)).filter(Boolean),
    ),
  ];
  const setup = setupOf(flow.nodes.filter((n) => n.type !== "arduino"));
  if (ble) setup.unshift(...blefw.setup(flow.nodes, f.online));
  if (f.emulate)
    setup.unshift(
      emufw.setupFor({
        pins: sim.pins.map(([n, pin, idle]) => [pin, idle, ascii(n.label)]),
        nodes: sim.devices.map((n) => [index.get(n.id), ascii(n.label)]),
      }),
    ); // before nodes read inputs
  if (jumper) {
    const inputs = flow.nodes.filter((n) => onPins(n) && defs[n.type].source);
    const pins = inputs.filter((n) => SIM_PIN_INPUTS.has(n.type));
    setup.splice(
      1,
      0,
      iomode.setup(f.ioJumper, {
        pins: pins.map((n) => [Number(n.config.pin), n.type !== "analog-in" && n.config.pull === "pullup" ? 1 : 0]),
        devices: inputs.filter((n) => n.type === "input-device").map((n) => index.get(n.id)),
      }),
    );
  }
  setup.push(...devices.idleScreens(flow.nodes, flow.edges, f)); // "..." until a value comes
  setup.push(...radiofw.setup(flow.nodes));
  // I2C before the sensors (simulated parts are not started).
  const buses = devices.setup(flow.nodes.filter((n) => !simIds.has(n.id)), !!radio.i2c, board.display, f.i2c1);
  // (After the jumper is read; a radio link over I2C always needs its bus.)
  if (jumper) setup.splice(2, 0, ...(radio.i2c ? buses : buses.map(iomode.real)));
  else setup.unshift(...buses);
  if (
    board.family === "esp8266" &&
    flow.nodes.some((n) => n.type === "pwm-write")
  )
    setup.push("analogWriteRange(255);");
  if (sd) setup.push(...sd.setup); // the card, before the C/C++ nodes' setup()
  setup.push(...setupOf(flow.nodes.filter((n) => n.type === "arduino")));
  if (f.doctor) setup.push(doctorfw.setup);
  if (f.dev) setup.unshift("mfDevBoot(); // dev mode: crash breadcrumb, trace ring in PSRAM");
  const loops = [
    ...new Set(
      flow.nodes
        .map((n) => fw(n).loop?.(n, index.get(n.id), f, wireOf(n)))
        .filter(Boolean),
    ),
    ...radiofw.loop(flow.nodes, index),
    ...statusfw.loop(flow.nodes),
  ];
  const chipId =
    board.family === "esp8266"
      ? "ESP.getChipId()"
      : "(uint32_t)ESP.getEfuseMac()";
  const flowName = quoted(
    JSON.stringify(String(flow.name || "flow").slice(0, 60)),
  );
  const keys = rawSettings.otaKeys || PREVIEW_KEYS;
  const wifiHeader = board.family === "esp8266" ? "ESP8266WiFi" : "WiFi";
  // Screen support: when the flow uses it, or in debug builds for the terminal's lcd command.
  const lcd =
    !!board.display &&
    (f.debug ||
      flow.nodes.some((n) => n.type === "display" || devices.onBuiltInOled(n.config, board.display)));
  const header = `// Generated by Microflow · build ${id} · ${f.debug ? "DEBUG" : "RELEASE"}${f.otaMqtt ? ` + remote update (MQTT${f.otaLan ? " and WiFi" : ""})` : f.otaLan ? " + remote update (WiFi)" : ""} · ${board.label} (${board.fqbn})
// GPIO numbers are chip GPIO, not board D-labels.${f.online ? (f.eth ? " LAN: Ethernet (W5500)." + (f.net ? " Contains MQTT credentials: do not share." : "") : " Contains WiFi/MQTT credentials: do not share.") : ""}
${f.wifi ? `#include <${wifiHeader}.h>\n` : ""}${f.eth ? ethfw.includes : ""}${mdns ? `#include <${board.family === "esp8266" ? "ESP8266mDNS" : "ESPmDNS"}.h>\n` : ""}${f.net ? "#include <PubSubClient.h>\n#define MF_MQTT 1 // the MQTT client is built in\n" : ""}${tls ? mqtttls.includes : ""}${ble ? blefw.includes : ""}${f.web ? webfw.includes(board.family) : ""}${lcd ? displayfw.includesFor(board) : ""}${radiofw.includes(radio)}${devices.includes(flow.nodes, board.family, !!radio.i2c)}${speechfw.includes(flow.nodes)}${sd ? sd.includes : ""}${keepfw.includes(flow.nodes, board.family)}${f.dev ? devfw.includes : ""}${watched ? watchdogfw.includes : ""}${f.doctor ? doctorfw.includes : ""}#include <math.h>
#include <stdlib.h>
#include <ctype.h>
#include <string.h>
`;
  const common = `
const char* MF_BUILD = "${id}";
// This build's pins (REAL or SIMULATED) and camera, for USB serial (start-up, "io").
const char MF_IO[] = ${quoted(io.length ? io.join("\n") : "no GPIO pins or camera in this flow")};${
  f.debug && board.family === "esp32"
    ? `
// CPU work: loop() runs per second and the longest pause between two runs (ms),
// reported with "mf?" (the longest pause is reset each time it is reported).
unsigned long mfLoopHz = 0, mfLoopMaxMs = 0;
// A terminal command that blocks on purpose (i2c scan) sets this: that pause is not a stall.
bool mfLoopPauseOk = false;
unsigned long mfLoopMaxTake() { unsigned long m = mfLoopMaxMs; mfLoopMaxMs = 0; return m; }`
    : ""
}
String mfId, mfBase;
// Hardware that does not match the flow, found while running ("hw" in the status, for
// Upload's check after flashing, lib/verify.js): 1 the camera chip is not the one set
// in the Camera node (mfHwCam: the one found), 2 the camera did not start, 4 WiFi logs
// in only with less transmit power (a weak power supply).
uint8_t mfHw = 0;
unsigned long mfHwCam = 0;
${f.eth ? ethfw.globals(s.eth) : f.online ? `const char* MF_SSID = ${quoted(s.ssid)};\nconst char* MF_PASS = ${quoted(s.password)};\n` : ""}${f.online && !f.eth && board.family === "esp32" ? WIFI_EVENTS : ""}
${
  f.net
    ? `${tls ? mqtttls.globals() + "WiFiClientSecure network; // MQTT over TLS (port 8883)" : "WiFiClient network;"}
PubSubClient mqtt(network);
const bool mfTelemetry = ${f.debug && s.telemetry};
// Expands {{device}} in topics to this board's Device ID.
String mfTopic(const char* topic) {
  String t(topic);
  t.replace("{{device}}", mfId);
  return t;
}
`
    : radio.espnow
      ? `// Expands {{device}} in topics to this board's Device ID.
String mfTopic(const char* topic) {
  String t(topic);
  t.replace("{{device}}", mfId);
  return t;
}
`
      : ""
}${f.otaMqtt ? otafw.globals(board.family, keys) + "\n" + (f.otaLan ? otafw.lanInclude : "") : f.otaLan ? otafw.lanGlobals(keys) : ""}
bool mfNumber(const String& s, double& out) {
  const char* start = s.c_str();
  char* end;
  out = strtod(start, &end);
  if (end == start) return false;
  while (*end && isspace((unsigned char)*end)) end++;
  return *end == 0 && isfinite(out);
}
// "{red}off" for a lamp and a screen alike: the words for the screen in front are left out.
void mfNoWords(String& t) {
  while (t.length() && t[0] == '{') {
    const int end = t.indexOf('}');
    if (end < 2) return;
    for (int i = 1; i < end; i++) if (!isalpha((unsigned char)t[i])) return;
    t = t.substring(end + 1);
    t.trim();
  }
}
// Off for an on / off output: 0, false, off or no (as lib/statusfw.js isOff()).
bool mfOff(const String& s) {
  String t = s;
  t.trim();
  t.toLowerCase();
  mfNoWords(t);
  double x;
  return t == "off" || t == "false" || t == "no" || (mfNumber(t, x) && x == 0);
}
// For a relay: on (1, true, on, yes) or off, else false: it stays as it is
// (as lib/statusfw.js isOn()).
bool mfOnOff(const String& s, bool& on) {
  String t = s;
  t.trim();
  t.toLowerCase();
  mfNoWords(t);
  double x;
  on = t == "on" || t == "true" || t == "yes" || (mfNumber(t, x) && x != 0);
  if (on || mfOff(t)) return true;
  Serial.println(String("Relay: send on or off, not '") + s + "': no change");
  return false;
}
${keepfw.globals(flow.nodes, board.family)}${
  subscriptions.length || radio.espnow || radio.local
    ? `bool mqttTopicMatch(const char* filter, const char* topic) {
  if (*topic == '$' && *filter != '$') return false;
  while (*filter && *topic) {
    if (*filter == '#') return true;
    if (*filter == '+') { while (*topic && *topic != '/') topic++; filter++; }
    else if (*filter++ != *topic++) return false;
  }
  if (*filter == '+' && *topic == 0) filter++;
  if (*filter == '/' && filter[1] == '#' && *topic == 0) return true;
  return (*filter == 0 && *topic == 0) || (*filter == '#' && *topic == 0);
}`
    : ""
}
${f.emulate ? emufw.globals(flow.nodes, f.web) : ""}${jumper ? (f.ioAlways ? iomode.always : iomode.code(f.ioJumper)) + (pinTest ? "String mfPinCheck();\n" : "") : ""}${f.dev ? devfw.globals(flow.nodes) : ""}${f.doctor ? doctorfw.globals : ""}${f.log ? logGlobals(flow.nodes) : ""}${watched ? watchdogfw.globals(watched) + "\n" : ""}${peripheral.types(flow.nodes)}${lcd ? displayfw.globals(board) : ""}${screenfw.engine(flow.nodes)}${lines(flow.nodes.map((n, i) => fw(n).globals?.(n, i, f, wireOf(n))))}
${statusfw.globals(flow.nodes)}
${i2ccheck.globals(f.debug && !f.ioAlways ? i2ccheck.i2cParts(flow, board.display) : [], board.family === "esp32")}${flow.nodes.map((n, i) => `void node${i}(String value);` + Array.from({ length: ports(n) }, (_, k) => ` void node${i}_out${k}(String value);`).join("")).join("\n")}${radiofw.globals(flow.nodes, index, f)}
${ble ? blefw.globals(flow.nodes, index) : ""}
${terminal ? termfw.globals(flow.nodes, index) : ""}${f.debug || basicSerial ? helloCode(f, flow, board, id) : ""}${f.debug ? "" : basicSerial ? releaseSerial(f, terminal, camTest(flow, f)) : terminal ? termfw.releasePoll : ""}
${
  f.web
    ? (f.debug ? "String mfCommand(String line);\nString mfReportJson();\n" : "") +
      webfw.globals(
        flow.nodes,
        index,
        board.family,
        f.debug
          ? "mfCommand(line)"
          : terminal
            ? '[&]() { String r = mfTerminal(line); return r.length() ? r : String("error: unknown command"); }()'
            : 'String("error: release build without Terminal nodes")',
        // Debug builds: the IDE's status, terminal and emulation over the LAN too.
        { status: f.debug, trace: f.emulate },
      )
    : ""
}
${defsCode.join("\n\n")}
${funcs.join("\n")}${portFuncs.length ? "\n" + portFuncs.join("\n") : ""}
`;
  // "pics":1 — this build has a USB to PC node, which sends to the PC over USB
  // once the IDE says "pics on" (lib/usbfw.js).
  // "eth":1 — the LAN is Ethernet (W5500): "wifi" then reports its link (3 = up).
  // ESP32: the CPU's loop rate and longest pause since the last report, the lowest
  // free heap since start, and free PSRAM (Upload's check after flashing).
  const cpu =
    board.family === "esp32"
      ? `" + ",\\"loopHz\\":" + String(mfLoopHz) + ",\\"loopMaxMs\\":" + String(mfLoopMaxTake()) + ",\\"minHeap\\":" + String(ESP.getMinFreeHeap()) + ",\\"psram\\":" + String(ESP.getFreePsram()) + "`
      : "";
  // "hw": hardware that does not match the flow (mfHw; ESP32 also 8: the last restart was
  // a power dip (brownout), 16: a camera flow on a board without PSRAM); "cam": the
  // camera chip found when it is not the Camera node's.
  const hasCamera = flow.nodes.some((n) => n.type === "camera");
  const hwFlags =
    board.family === "esp32"
      ? `mfHw | (esp_reset_reason() == ESP_RST_BROWNOUT ? 8 : 0)${hasCamera ? " | (ESP.getPsramSize() == 0 ? 16 : 0)" : ""}`
      : "mfHw";
  const i2cUsed = f.debug && !f.ioAlways ? i2ccheck.i2cParts(flow, board.display) : [];
  const hw = `" + ",\\"hw\\":" + String(${hwFlags}) + (mfHwCam ? String(",\\"cam\\":") + String(mfHwCam) : String("")) + "`;
  // "dev":1 — dev mode: "dev" commands answer in JSON (lib/devfw.js, tools/mfdev.js).
  const pics =
    i2ccheck.status(i2cUsed) + hw + (f.usbOut ? ',\\"pics\\":1' : "") + (f.eth ? ',\\"eth\\":1' : "") + (f.dev ? ',\\"dev\\":1' : "");
  // Pin check ("pins"): the flow's pins and the board's free ones.
  const pinCheckCode = () => {
    const at = (list) => list.flatMap((n) => pinsOf(n).map((p) => p.pin));
    const mine = flow.nodes.filter(onPins);
    const skip = [
      ...at(flow.nodes.filter((n) => !onPins(n))),
      ...(flow.nodes.some((n) => n.type === "camera") ? Object.values(board.camera || {}) : []),
      ...(sd ? Object.values(board.sd || {}).filter(Number.isInteger) : []),
      ...(f.eth ? ethfw.usedPins(s.eth).map(([p]) => p) : []),
      19, 20, 43, 44, // the chip's USB, and the serial port
    ];
    const outputs = [...new Set(at(mine.filter((n) => n.type === "digital-write" || n.type === "pulse")))].filter((p) => Number.isInteger(p) && p >= 0);
    return pincheck.code({ pins: pincheck.pinsFor({ board, used: at(mine), skip, jumper: f.ioJumper }), outputs });
  };
  const debugHooks = f.debug
    ? `${pinTest ? pinCheckCode() : ""}${f.dev ? devfw.code({ board, boardId: s.board, online: f.online }) : ""}${f.doctor ? doctorfw.code({ board, boardId: s.board, options: f.doctor, online: f.online, net: f.net, otaMqtt: f.otaMqtt, host: s.host, port: s.port, i2c: boardI2c(s.board), phone: flow.nodes.some((n) => n.type === "ble-phone") }) : ""}${shellfw.shell({ board, nodes: flow.nodes, net: f.net, online: f.online, terminal, extra: IO_COMMAND + HELLO_COMMAND + (pinTest ? pincheck.command : "") + (camTest(flow, f) ? CAMTEST_COMMAND : "") + (f.dev ? devfw.command : "") + (f.doctor ? doctorfw.command : "") + (lcd ? displayfw.shell : "") + (sd ? sd.terminal : ""), extraHelp: " | io | hello" + (pinTest ? pincheck.HELP : "") + (camTest(flow, f) ? camerafw.SPEED_HELP : "") + (f.dev ? devfw.HELP : "") + (f.doctor ? doctorfw.HELP : "") + (lcd ? " | lcd <row 0-6> <text> | lcd clear" : "") + (sd ? sdfw.HELP : ""), emulate: f.emulate, ioMode: jumper, i2c: scanBuses(flow, board, lcd, f) })}
${
  f.net
    ? `void mfSendTelemetry() {
  String t = String("{\\"uptime\\":") + (millis() / 1000) + ",\\"heap\\":" + ESP.getFreeHeap() + ",\\"rssi\\":" + WiFi.RSSI() +
    ",\\"ip\\":\\"" + WiFi.localIP().toString() + "\\",\\"build\\":\\"" + MF_BUILD + "\\",\\"board\\":\\"${s.board}\\",\\"ota\\":${f.ota ? 1 : 0}${f.ota ? `,\\"otaVia\\":\\"${f.otaMqtt ? "mqtt" : "lan"}\\"` : ""},\\"flow\\":" + ${flowName} + "}";
  mqtt.publish((mfBase + "/telemetry").c_str(), t.c_str());
}
// The board's status as JSON: "mf?" on USB serial${f.web ? " and GET /mf on the LAN" : ""}.
String mfReportJson() {
  return (String("{\\"build\\":\\"") + MF_BUILD + "\\",\\"id\\":\\"" + mfId + "\\",\\"wifi\\":" + (int)WiFi.status() +
    ",\\"mqtt\\":" + mqtt.state() + ",\\"ip\\":\\"" + WiFi.localIP().toString() + "\\",\\"rssi\\":" + WiFi.RSSI() +
    ",\\"heap\\":" + ESP.getFreeHeap() + ",\\"uptime\\":" + (millis() / 1000) + ",\\"ota\\":${f.ota ? 1 : 0}${f.ota ? `,\\"otaVia\\":\\"${f.otaMqtt ? "mqtt" : "lan"}\\"` : ""}${f.emulate ? ',\\"emu\\":1,\\"sim\\":" + (mfEmuLive ? 1 : 0) + "' : ""}${jumper ? ',\\"io\\":" + (mfIo ? 1 : 0) + "' : ""}${f.ioAlways ? ',\\"ioby\\":1' : ""}${cpu}${pics}${progfw.status(prog, s.board)}}");
}
// Answers "mf?" on USB serial so the IDE can verify the board after upload.
void mfReport() { Serial.println(String("MF:") + mfReportJson()); }`
    : `// Answers "mf?" on USB serial so the IDE can verify the board after upload.
// "net":0 tells the IDE this build has no MQTT to check${f.online ? " (WiFi only: its IP for the web page)" : ""}.
String mfReportJson() {
  return (String("{\\"build\\":\\"") + MF_BUILD + "\\",\\"id\\":\\"" + mfId + "\\",\\"net\\":0" +${f.online ? `
    ",\\"wifi\\":" + (int)WiFi.status() + ",\\"ip\\":\\"" + WiFi.localIP().toString() + "\\",\\"rssi\\":" + WiFi.RSSI() +` : ""}
    ",\\"heap\\":" + ESP.getFreeHeap() + ",\\"uptime\\":" + (millis() / 1000) + ",\\"ota\\":${f.ota ? 1 : 0}${f.ota ? `,\\"otaVia\\":\\"${f.otaMqtt ? "mqtt" : "lan"}\\"` : ""}${f.emulate ? ',\\"emu\\":1,\\"sim\\":" + (mfEmuLive ? 1 : 0) + "' : ""}${jumper ? ',\\"io\\":" + (mfIo ? 1 : 0) + "' : ""}${f.ioAlways ? ',\\"ioby\\":1' : ""}${cpu}${pics}${progfw.status(prog, s.board)}}");
}
void mfReport() { Serial.println(String("MF:") + mfReportJson()); }`
}
// A command line is at most 512 characters; a longer one is refused, not run cut
// short (a cut "send" would hand a node half a JSON payload).
void mfSerialPoll() {
  static String line;
  static bool tooLong = false;
  static unsigned long first = 0, last = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == 10 || c == 13) { // newline / carriage return
      if (tooLong) mfSerialReply("error: the line is longer than 512 characters, so it was not run");
      else if (line == "mf?") mfReport();
      else if (line.length()) mfSerialReply(mfCommand(line)); // test terminal
      line = "";
      tooLong = false;
    } else if (line.length() < 512) {
      if (!line.length()) first = millis();
      last = millis();
      line += c;
    } else {
      tooLong = true;
      last = millis();
    }
  }
  // A line sent in one go without Enter (a terminal's "Send as text"): run it after
  // 0.3 s of quiet. Typed key by key it waits for Enter.
  if (line.length() > 1 && millis() - last > 300 && last - first < 50) {
    if (tooLong) mfSerialReply("error: the line is longer than 512 characters, so it was not run");
    else if (line == "mf?") mfReport();
    else mfSerialReply(mfCommand(line));
    line = "";
    tooLong = false;
  }
}
`
    : "";
  // Ping lets the IDE confirm which build runs (debug, and after remote updates).
  const ping = f.debug || f.otaMqtt;
  const received = f.net
    ? `void received(char* rawTopic, byte* payload, unsigned int length) {
  // Copy first: publishing from a node reuses PubSubClient's buffer that rawTopic/payload point into.
  String topicCopy(rawTopic);
${lines([
  f.otaMqtt && otafw.dispatch,
  "  const char* topic = topicCopy.c_str();",
  "  String value;",
  "  value.reserve(length);",
  "  for (unsigned int i = 0; i < length; i++) value += (char)payload[i];",
  f.debug && shellfw.mqttDispatch,
  ping &&
    `  if ((mfBase + "/ping") == topicCopy) {
    mqtt.publish((mfBase + "/pong").c_str(), (value + " " + MF_BUILD + " ${f.otaMqtt ? "ota" : "no-ota"}").c_str());
    return;
  }`,
  ...manual.map(
    (n) =>
      `  if ((mfBase + ${quoted("/inject/" + n.id)}) == topicCopy) node${index.get(n.id)}(length ? value : String(${quoted(n.config.payload ?? "1")}));`,
  ),
  ...subscriptions.map(
    (n) =>
      `  if (mqttTopicMatch(${cTopic(n.config.topic)}, topic)) node${index.get(n.id)}(value);`,
  ),
  ...pwas.map((n) => pwafw.received(n, index.get(n.id))),
])}
  (void)topic;
}
`
    : "";
  const hotspot = flow.nodes.find((n) => n.type === "hotspot");
  // Web pages on the board's own hotspot: phones that join it open them at the
  // hotspot's address (192.168.4.1). AP only never joins a router, so the "Web page:"
  // lines in loop() (they wait for the router) would never show: say it here.
  const apOnly = hotspot && hotspot.config.mode !== "apsta";
  const apPages =
    hotspot && f.web
      ? `
    Serial.println(String("Web page on the hotspot: http://") + WiFi.softAPIP().toString() + "${webfw.builtinPath(flow.nodes)}");${webfw
          .pages(flow.nodes)
          .map(
            (n) =>
              ` Serial.println(String(${quoted(String(n.label || "Web page").replace(/[^\x20-\x7e]/g, "?") + " on the hotspot: http://")}) + WiFi.softAPIP().toString() + ${quoted(n.config.path)});`,
          )
          .join("")}${
          mdns && apOnly
            ? `
    if (MDNS.begin(mfId.c_str())) { MDNS.addService("http", "tcp", 80); Serial.println(String("Web page by name: http://") + mfId + ".local/"); }`
            : ""
        }`
      : "";
  const hotspotSetup = hotspot
    ? `  WiFi.persistent(false); // avoid flash writes on every boot
  WiFi.mode(${hotspot.config.mode === "apsta" ? "WIFI_AP_STA" : "WIFI_AP"});
  if (!WiFi.softAP(${quoted(hotspot.config.ssid)}, ${hotspot.config.password ? quoted(hotspot.config.password) : "NULL"}, ${hotspot.config.channel}, ${hotspot.config.hidden === "yes" ? "true" : "false"}, ${hotspot.config.maxClients})) {
    Serial.println("Hotspot: could not start Wi-Fi AP");
  } else {
    Serial.println(String("Hotspot: ") + ${quoted(hotspot.config.ssid)} + " · " + WiFi.softAPIP().toString());${apPages}
  }${hotspot.config.mode === "apsta" ? `
  WiFi.begin(MF_SSID, MF_PASS);${board.family === "esp32" ? "\n  WiFi.onEvent(mfWifiEvent); // why WiFi fails or drops, on USB serial" : ""}` : ""}`
    : null;
  const setupFn = `void setup() {${
    board.family === "esp32"
      ? "\n  Serial.setRxBufferSize(1024); // a whole command line: USB delivers it faster than loop() reads (256 B lost the rest)"
      : ""
  }
  Serial.begin(115200);${
    board.usbSerial || usbCdc(board, s)
      ? "\n  Serial.setTxTimeoutMs(10); // USB serial: barely stall when no program reads the port (0 makes the core send nothing)"
      : ""
  }
${i2ccheck.setup(i2cUsed, jumper)}${lcd ? displayfw.setup(board, flow) + "\n" : ""}${lines(setup.map((l) => "  " + l))}
  mfId = ${s.deviceId ? quoted(s.deviceId) : `String("microflow-") + String(${chipId}, HEX)`};
  mfBase = String("microflow/") + mfId;
${
  f.online
    ? `${
    f.eth
      ? ethfw.setup.map((l) => "  " + l).join("\n")
      : hotspotSetup || `  WiFi.persistent(false); // avoid flash writes on every boot
  WiFi.mode(WIFI_STA);${f.web && board.family === "esp32"
    ? "\n  WiFi.setSleep(false); // web pages: answer at once (WiFi power saving adds 100-300 ms per request)"
    : ""}
  WiFi.begin(MF_SSID, MF_PASS);${board.family === "esp32" ? "\n  WiFi.onEvent(mfWifiEvent); // why WiFi fails or drops, on USB serial" : ""}`
  }${
    f.net
      ? `
  mqtt.setBufferSize(${pwas.length ? (board.family === "esp8266" ? 2048 : 8192) : f.otaMqtt ? 1024 : 512});${pwas.length ? " // PWA: room for images (data URIs)" : ""}
${tls ? mqtttls.setup : ""}  mqtt.setServer(${quoted(s.host)}, ${s.port});
  mqtt.setCallback(received);`
      : "\n  // MQTT is off in this build: WiFi only (no broker, telemetry or remote update)."
  }${f.web ? "\n" + webfw.setup(flow.nodes).map((l) => "  " + l).join("\n") : ""}`
    : f.wifi
      ? `  WiFi.mode(WIFI_OFF); // ${f.log ? "USB test build" : "offline release build"}${board.family === "esp8266" ? "\n  WiFi.forceSleepBegin();" : ""}`
      : "  // no WiFi on this board"
}
  Serial.println(String("Microflow ${id} ${f.debug ? "debug" : "release"} as ") + mfId);
  // What runs, and how to talk to it (also after a reset, in the serial monitor).
  Serial.println(${quoted(`Board: ${board.label} · flow "${String(flow.name || "flow").replace(/[\x00-\x1f]/g, " ").slice(0, 60)}"`)});
  ${jumper ? `if (mfIo) Serial.println(${quoted(`Mode: SERIAL I/O · ${f.ioAlways ? "built With Simulate" : `GPIO ${f.ioJumper} is joined to GND`}: the program and its communication are real, all pins go over this serial port`)});\n  else ` : ""}Serial.println(${quoted(
    sim.all.length
      ? `Mode: runs on the board · ${sim.all.length} pin node${sim.all.length > 1 ? "s" : ""} SIMULATED from the PC (press Start in Microflow), the rest REAL`
      : "Mode: runs on the board · all pins REAL",
  )});
  ${jumper ? "if (!mfIo) " : ""}Serial.println(MF_IO); // each pin: REAL or SIMULATED; the camera's picture format
  Serial.println(${quoted(
    f.eth
      ? "LAN: Ethernet (W5500), waiting for the cable and an address"
      : hotspot
        ? `WiFi hotspot: "${String(hotspot.config.ssid).replace(/[\\x00-\\x1f]/g, " ")}" (${hotspot.config.mode === "apsta" ? "AP + joined router" : "AP only"})`
      : f.online
        ? `WiFi: connecting to "${String(s.ssid || "").replace(/[\x00-\x1f]/g, " ")}"${f.web ? " (the web page address follows once connected)" : ""}`
        : f.wifi
          ? "WiFi: off in this build"
          : "WiFi: none on this board",
  )});
  Serial.println(${quoted(f.debug || basicSerial ? 'Type "help" and Enter for the commands.' : terminal ? "Type a Terminal node's command and Enter." : "(no serial commands in this build)")});${f.log ? "\n" + logSetup(flow.nodes) : ""}${watched ? "\n  mfWatchdogBegin();" : ""}
}
`;
  // ESP32: the WiFi driver reconnects by itself and reports each attempt
  // (mfWifiEvent); the watchdog steps in only when it has gone quiet, so it never
  // cuts an attempt in progress ("sta is connecting, cannot set config").
  const esp32Wifi = f.online && !f.eth && board.family === "esp32";
  // AP only: no router to watch (and not the Ethernet check: mfNetUp() / ETH exist
  // only in Ethernet builds, so that did not compile).
  const watchdog = f.eth
    ? ethfw.loop
    : apOnly
    ? ""
    : f.online
    ? `  // WiFi watchdog: the ESP32 may stay idle after a failed first attempt, so
  // re-start the connection after 10, 20, 40, then every 60 s without WiFi${esp32Wifi ? "\n  // (and only when the WiFi driver has not tried for 15 s)" : ""}.
  { static unsigned long wifiSince = 0, wifiWait = 10000;
    if (WiFi.status() == WL_CONNECTED) { wifiSince = millis(); wifiWait = 10000; }
    else if (millis() - wifiSince >= wifiWait${esp32Wifi ? " && millis() - mfWifiEventAt >= 15000UL" : ""}) {
      wifiSince = millis();
      if (wifiWait < 60000) wifiWait *= 2;
      Serial.println("WiFi not connected; retrying");
      WiFi.disconnect();
      WiFi.begin(MF_SSID, MF_PASS);
    } }
`
    : "";
  const connect = watchdog + (f.net
    ? `  static unsigned long retry = 0, backoff = 5000, linkedAt = 0;
  static bool tried = false;
${f.debug ? "  static unsigned long beat = 0;\n" : ""}  // connect() below can block for seconds. When the link is lost, the program runs on for
  // 1 s before the first try, so that what must stop without orders (a motor) has stopped.
  if (mqtt.connected()) linkedAt = millis();
  if (WiFi.status() == WL_CONNECTED && !mqtt.connected() && (!tried || (millis() - retry >= backoff && millis() - linkedAt >= 1000UL))) {
    tried = true;
    retry = millis();
    String will = mfBase + "/status";
${tls ? `#if ESP_ARDUINO_VERSION_MAJOR >= 3
    // The TLS login takes several round trips of large packets: on a slow or lossy WiFi
    // (a camera board with less transmit power) more than 5 s. 15 s to connect, as the
    // handshake (lib/mqtttlsfw.js); then 5 s again for writes, so a stalled one never
    // freezes the board past the MQTT keep-alive.
    network.setConnectionTimeout(15000);
#endif
` : ""}${watched ? "    MfNoWatch noWatch; // the watchdog waits: this has a time limit of its own\n" : ""}    bool linked = mqtt.connect(mfId.c_str(), ${nullable(s.username)}, ${nullable(s.mqttPassword)}, will.c_str(), 0, true, "offline");
${tls ? `#if ESP_ARDUINO_VERSION_MAJOR >= 3
    network.setConnectionTimeout(5000);
#endif
` : ""}    if (linked) {
      backoff = 5000;
      mqtt.publish(will.c_str(), "online", true);
${lines([
  ping && `      mqtt.subscribe((mfBase + "/ping").c_str());`,
  f.otaMqtt && otafw.subscribe,
  f.debug && shellfw.mqttSubscribe,
  ...subscriptions.map(
    (n) => `      mqtt.subscribe(${cTopic(n.config.topic)});`,
  ),
  ...manual.map(
    (n) =>
      `      mqtt.subscribe((mfBase + ${quoted("/inject/" + n.id)}).c_str());`,
  ),
  ...pwas.map(pwafw.subscribe),
  f.debug && "      if (mfTelemetry) { beat = millis(); mfSendTelemetry(); }",
])}
    } else {
${
  f.debug
    ? `      // Debug builds say why on USB: the MQTT state${tls ? " and the TLS error" : ""}, and how long the try took.
${tls ? "      char why[100] = \"\";\n      network.lastError(why, sizeof why);\n" : ""}      Serial.print(String("MQTT connect failed: state ") + mqtt.state() + " after " + (millis() - retry) + " ms"${tls ? ' + " · TLS: " + why' : ""});
#ifdef ESP32
      Serial.print(String(" · heap ") + ESP.getFreeHeap() + ", largest " + heap_caps_get_largest_free_block(MALLOC_CAP_8BIT));
#endif
      Serial.println();
`
    : ""
}      // connect() blocks for seconds when the broker is unreachable; back off
      // (5, 10, 20, 30 s) so inputs and timers keep running between attempts.
      if (backoff < 30000) backoff *= 2;
      if (backoff > 30000) backoff = 30000;
    }
  }
  mqtt.loop();
#ifdef MF_CAMERA_MQTT
  mfPicPump(); // a picture on its way (cameraPublish, lib/camerafw.js): one part per pass
#endif
${lines([
  f.debug && "  mfSerialPoll();",
  f.debug &&
    "  if (mfTelemetry && mqtt.connected() && millis() - beat >= 30000UL) { beat = millis(); mfSendTelemetry(); }",
  f.otaMqtt && otafw.loop,
  f.debug && shellfw.loop,
])}
`
    : f.debug
      ? lines(["  mfSerialPoll(); // USB-only debug build", shellfw.loop]) +
        "\n"
      : "");
  // Debug builds on ESP32 measure the CPU's work: loop() runs per second and the
  // longest pause between two runs (blocking code shows up there), for "mf?".
  const loopMeter =
    f.debug && board.family === "esp32"
      ? `  { static unsigned long mfLast = 0, mfCount = 0, mfWindow = 0; unsigned long now = millis();
    if (mfLast && !mfLoopPauseOk && now - mfLast > mfLoopMaxMs) mfLoopMaxMs = now - mfLast;
    mfLoopPauseOk = false;
    mfLast = now; mfCount++;
    if (now - mfWindow >= 1000UL) { mfLoopHz = mfCount; mfCount = 0; mfWindow = now; } }
${f.dev ? "  mfDevTick(); // dev mode: uptime for the crash breadcrumb\n" : ""}`
      : "";
  // Problems of the board itself run onError() in the C/C++ nodes (lib/syswatch.js).
  const handlers = codeNodes.filter((n) => errorUse(n.config).handler).map((n) => index.get(n.id));
  const usesNet = f.mqttNodes || f.web || f.hotspot || !!radio.local;
  const systemWatch = syswatch.globals({
    handlers,
    family: board.family,
    network: f.online && !apOnly && usesNet,
    mqtt: f.net && f.mqttNodes,
  });
  const loopFn = `void loop() {
${codeNodes.some((n) => codeDelays(n.config, f.family)) ? "  mfWait::others(); // C/C++ nodes whose delay() is over\n" : ""}${loopMeter}${connect}${lines([
    ...timed.map((n) => {
      const i = index.get(n.id);
      return `  { static unsigned long tick${i} = 0; if (millis() - tick${i} >= ${n.config.interval}UL) { tick${i} = millis(); node${i}(String(${quoted(n.config.payload)})); } }`;
    }),
    handlers.length > 0 && "  mfSystemWatch(); // WiFi, MQTT, memory → onError()",
    ...loops.map((l) => "  " + l),
    ...(ble ? blefw.loop(flow.nodes).map((l) => "  " + l) : []),
    f.web && "  " + webfw.loop,
    mdns && board.family === "esp8266" && "  MDNS.update(); // answers http://<device id>.local/",
    f.otaLan && (watched ? otafw.lanLoop.replace("ArduinoOTA.begin();", "ArduinoOTA.onStart([]() { disableLoopWDT(); mfWatching = false; }); ArduinoOTA.onError([](ota_error_t) { enableLoopWDT(); mfWatching = true; }); ArduinoOTA.begin();") : otafw.lanLoop),
    f.doctor && "  " + doctorfw.loop,
    f.web &&
      `  { static bool shown = false; if (!shown && WiFi.status() == WL_CONNECTED) { shown = true;${mdns ? ` if (MDNS.begin(mfId.c_str())) { MDNS.addService("http", "tcp", 80); Serial.println(String("Web page by name: http://") + mfId + ".local/ (the same page when the IP address changes)"); }` : ""} Serial.println(String("Web page: http://") + WiFi.localIP().toString() + "${webfw.builtinPath(flow.nodes)}");${webfw
        .pages(flow.nodes)
        .map(
          (n) =>
            ` Serial.println(String(${quoted(String(n.label || "Web page").replace(/[^\x20-\x7e]/g, "?") + ": http://")}) + WiFi.localIP().toString() + ${quoted(n.config.path)});`,
        )
        .join("")} } }`,
    !f.debug && (basicSerial || terminal) && "  mfTerminalPoll(); // commands on USB serial",
    f.log && "  " + logLoop(flow.nodes),
    lcd && usesNet && displayfw.addressLoop(flow.nodes, f.hotspot),
    lcd && "  " + displayfw.loop(), // the OLED sends its drawing here
  ])}
}
`;
  let source = header + common + debugHooks + received + setupFn + systemWatch + loopFn;
  // Commands typed in the terminal (i2c scan, camera test) and speaking may take longer.
  if (watched) source = source.replace(/^String mfCommand\(String line\) \{$/m, "$&\n  MfNoWatch noWatch;");
  if (watched)
    for (const n of flow.nodes.filter((m) => m.type === "speak"))
      source = source.replace(`void node${index.get(n.id)}(String value) {`, "$& MfNoWatch noWatch;");
  // Ethernet: the WiFi status / IP calls of the generated code, on the W5500.
  if (f.eth) source = ethfw.port(source);
  source = source
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    // After an Arduino node's code, compiler messages refer to the sketch again.
    .map((line, k) =>
      line === "#line MF_RESUME" ? `#line ${k + 2} "microflow.ino"` : line,
    )
    .join("\n");
  return {
    source,
    build: id,
    warnings: report.warnings,
    board: s.board,
    // Bluetooth + WiFi does not fit the default 1.25 MB app partition.
    fqbn: withOptions(board.fqbn, [
      // (Boards that already choose a large partition keep theirs.)
      ...(ble && !/PartitionScheme=/.test(board.fqbn)
        ? ["PartitionScheme=min_spiffs"]
        : []),
      // Voice command: the partition with the speech models (overrides BLE's).
      ...speechfw.fqbnOptions(flow.nodes),
      // Board Doctor: the module's PSRAM, as measured (or chosen) on its page.
      ...doctorfw.fqbnOptions(f.doctor),
      // Uploaded through the chip's own USB on a board with a USB-UART socket too
      // (ESP32-C3/S3 "dual Type-C"): Serial on that USB, or the terminal is silent.
      ...(usbCdc(board, s) ? ["CDCOnBoot=cdc"] : []),
    ]),
    features: f,
    // Arduino libraries to install before compiling (device nodes).
    libraries: [
      ...(f.net ? ["PubSubClient"] : []), // the MQTT client
      ...devices.libraries(flow.nodes),
      ...speechfw.libraries(flow.nodes),
      ...(radiofw.uses(flow.nodes).local ? [radiofw.LIBRARY] : []),
      ...(lcd ? displayfw.libraries(board) : []),
    ].filter((x, i, all) => all.indexOf(x) === i),
  };
}
const generate = (flow, settings) => build(flow, settings).source;
// Why the firmware needs an MQTT broker (whatever the upload method), or null.
// Web in/out alone need WiFi but no broker.
function brokerReason(flow, settings) {
  const f = features(flow, checkSettings(settings));
  if (!f.net) return null;
  const mqtt = flow.nodes.filter(
    (n) => isMqttRadio(n) || n.type === "pwa",
  );
  if (mqtt.length)
    return `this flow uses MQTT (${mqtt
      .slice(0, 3)
      .map((n) => {
        const type = defs[n.type].label;
        return n.label && n.label !== type ? `${type} “${n.label}”` : type;
      })
      .join(", ")}${mqtt.length > 3 ? ", …" : ""})`;
  if (f.debug)
    return "Debug builds report to the IDE over MQTT (telemetry, test terminal, inject)";
  if (f.otaMqtt) return "Remote update is on, and updates arrive over MQTT";
  return null;
}
module.exports = {
  validate,
  wiring,
  analyze,
  build,
  generate,
  checkSettings,
  brokerReason,
  types,
  expandCustom,
  upgrade,
  upgradeForSave,
  LIMITS,
};
