const $ = (id) => document.getElementById(id);
// Node types and boards come from the server (lib/nodes.js, lib/boards.js).
let catalog = {},
  partTypes = {}, // peripheral part types (lib/parts.js), for peripherals.js
  selectedPart = null, // id of the part selected in the Peripheral pane
  boards = [],
  reservedNames = new Set(); // Arduino C++ words a variable name may not take
// A new session starts with an empty canvas: no parts, no nodes.
let flow = {
  name: "Untitled flow",
  nodes: [],
  edges: [],
};
let selected,
  selectedLink,
  pending,
  dirty = true;
let nodePopup = null; // the pop-up editor beside a node: { box, body, id }
// Multi-selection on the canvas: `selected` is the main node (its Properties show);
// `alsoSelected` holds the others. Code that sets `selected` alone (e.g. adding a
// node) leaves a single selection: render() drops alsoSelected when the main node
// changed without selectNodes().
let alsoSelected = new Set(),
  selectionMain = null;
// ── Flow tabs: pages of the same flow, saved and compiled together ──
// flow.tabs = [{ id, name }] and node.tab = its tab id. Without flow.tabs (or for
// nodes without a known tab) everything is on the first tab. Nodes on different
// tabs connect through Link out / Link in nodes with the same link name.
let currentTab = null;
const MAX_TABS = 16;
// ── One project = one chip ──
// The board is the one in the Device panel; all tabs run on it. Two boards are two
// projects: they meet only in Simulate / Start real, each in a window of its own
// (pair.js, pair.html). In such a window PANE (onechip.js) is "A" or "B".
const chipsOf = () => [{ id: PANE || "c1", name: PANE ? `Board ${PANE}` : "Board", board: $("board").value }];
const chipOfNode = () => PANE || "c1"; // one project = one chip (its pins, its Status display)
const currentChipId = () => PANE || "c1";
const chipFlow = () => flow;
// Node id → the last value it handled while simulating (shown on its box).
const nodeValues = new Map();
const allTabs = () =>
  flow.tabs?.length ? flow.tabs : [{ id: "t1", name: "Flow 1" }];
const tabsOf = () => allTabs();
const tabOf = (n) =>
  allTabs().some((t) => t.id === n.tab) ? n.tab : allTabs()[0].id;
const onTab = (n) => tabOf(n) === currentTab;
const tabName = (id) => allTabs().find((t) => t.id === id)?.name;
const newNodeId = () =>
  "n" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
// ── Variable names (n.name): unique per flow, shown under each node's label ──
// In a C/C++ node, every node wired into it is a typed variable of that name.
const takenNames = (except) =>
  new Set(flow.nodes.filter((m) => m !== except && m.name).map((m) => m.name));
// Same rule as lib/nodes.js autoName(): GPIO4 for a pin node, else SW1, SW2, …
function autoName(n, taken = takenNames(n)) {
  const template =
    ruled(n, "varNames", "name") || radioVariable(n) || catalog[n.type]?.varName || "NODE";
  const pin = n.config?.pin;
  if (template.includes("{pin}") && Number.isInteger(pin)) {
    const base = template.replace("{pin}", pin);
    if (!taken.has(base)) return base;
    for (let k = 2; ; k++)
      if (!taken.has(`${base}_${k}`)) return `${base}_${k}`;
  }
  const base = template.replace("{pin}", "");
  for (let k = 1; ; k++) if (!taken.has(base + k)) return base + k;
}
// Is n's name one Microflow gave it (GPIO4, GPIO4_2, TEMP1, …), not one you typed?
// Such a name follows the node's settings: GPIO4 becomes GPIO26 with the pin.
function isDefaultName(n) {
  if (isRadioType(n.type)) return RADIO_VARIABLE.test(n.name || "");
  const template =
    ruled(n, "varNames", "name") || radioVariable(n) || catalog[n.type]?.varName || "NODE";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pin = n.config?.pin;
  const pattern =
    template.includes("{pin}") && Number.isInteger(pin)
      ? `^${esc(template.replace("{pin}", pin))}(_\\d+)?$`
      : `^${esc(template.replace("{pin}", ""))}\\d+$`;
  return n.name === autoName(n) || new RegExp(pattern).test(n.name || "");
}
// Gives every node without a (unique) name a default one, e.g. in older flows.
// Like the server: names already given are kept first, then the others filled in.
function ensureNames() {
  const taken = new Set();
  for (const n of flow.nodes)
    if (n.name && !taken.has(n.name)) taken.add(n.name);
    else n.name = "";
  for (const n of flow.nodes)
    if (!n.name) taken.add((n.name = autoName(n, taken)));
}
// Why `name` cannot be node n's variable name, or "" (same rules as the server).
function nameProblem(n, name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name))
    return "Use letters, digits and _ (max 32), starting with a letter.";
  if (reservedNames.has(name) || /^mf/i.test(name) || /^B[01]{1,8}$/.test(name))
    return `${name} is reserved in C/C++.`;
  if (takenNames(n).has(name)) return `Another node is already called ${name}.`;
  return "";
}
// Logic inputs (Set, Reset, Data, Clock) and C/C++ code refer to nodes by name:
// renames them in `nodes`. Returns how many nodes changed.
function renameRefs(nodes, before, now) {
  if (!before || before === now) return 0;
  const word = new RegExp(`\\b${before}\\b`, "g");
  let count = 0;
  for (const m of nodes) {
    let hit = false;
    // Fields that name a connected input (Logic Set / Reset…, Peripheral Trigger…).
    for (const f of catalog[m.type]?.fields || [])
      if (f.inputChoice && m.config[f.key] === before)
        ((m.config[f.key] = now), (hit = true));
    if (m.type === "arduino")
      for (const key of ["vars", "setup", "message", "loop", "error"])
        if (typeof m.config[key] === "string") {
          const text = m.config[key].replace(word, now);
          if (text !== m.config[key]) ((m.config[key] = text), (hit = true));
        }
    count += hit;
  }
  return count;
}
// Renames a node; a default Message box ({"topic":"<old name>"}) and the Logic
// and C/C++ nodes that use the name follow.
function setName(n, name) {
  const defaultMsg = n.msg === defaultFields(n);
  const before = n.name;
  n.name = name;
  if (defaultMsg) n.msg = defaultFields(n);
  renameRefs(flow.nodes, before, name);
}
function renameNode(n, name) {
  name = name.trim();
  if (name === n.name) return true;
  const why = nameProblem(n, name);
  if (why) {
    toast(why);
    return false;
  }
  setName(n, name);
  changed();
  render();
  if (selected === n.id) showNode();
  return true;
}
let advancedOpen = false; // Node properties: Advanced section left open
// ── Language (Settings ⚙) ──
// "nodered": every wire carries a JSON message ({"payload":…,"topic":…}) and each node
// has a Message box; "arduino": wires carry plain values. Stored in each flow; the
// app setting is the language new flows start with.
let appSettings = { language: "arduino" };
const LANGUAGES = {
  nodered: {
    label: "Node-RED",
    text: "Every wire carries a JSON message, like Node-RED's msg. Nodes work on msg.payload and pass the other fields on; each node's Message box (prefilled) adds fields such as topic. In C/C++ nodes: value = msg.payload, msg = the whole message, send(x) keeps its fields, sendMsg(…) sends a whole message.",
    example: '{"payload": 1, "topic": "SW1"}',
  },
  arduino: {
    label: "Arduino",
    text: "Wires carry plain values (1, 21.5, on). The smallest and fastest firmware; flows saved before this setting existed use it.",
    example: "1",
  },
};
const languageOf = () => (flow.language === "nodered" ? "nodered" : "arduino");
// A node's default Message box: inputs say where a message comes from.
const defaultFields = (n) =>
  catalog[n.type]?.source ? JSON.stringify({ topic: n.name }) : "{}";
function ensureFields() {
  if (languageOf() === "nodered")
    for (const n of flow.nodes) if (!n.msg) n.msg = defaultFields(n);
}
// Why text cannot be a Message box, or "" (same rules as lib/msg.js checkFields).
function fieldsProblem(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return 'Message must be valid JSON, e.g. {"topic": "SW1"}.';
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    return 'Message must be a JSON object, e.g. {"topic": "SW1"}.';
  if (Object.hasOwn(obj, "payload"))
    return "Message: payload is set by the node itself; use other fields (topic, room, …).";
  if (text.length > 256) return "Message is limited to 256 characters.";
  return "";
}
function setLanguage(language) {
  flow.language = language;
  ensureFields();
  changed();
  render();
  showNode();
  appSettings.language = language;
  api("settings", { language }, "PUT").catch((e) => toast(e.message));
}
function openSettings() {
  const area = el("div", "settings");
  area.append(
    el("div", "section-title", "LANGUAGE"),
    el(
      "p",
      "muted",
      "How values travel between the nodes of this flow. New flows start with the language chosen here.",
    ),
  );
  for (const [key, l] of Object.entries(LANGUAGES)) {
    const card = el(
      "label",
      "language-card" + (languageOf() === key ? " chosen" : ""),
    );
    const radio = el("input");
    radio.type = "radio";
    radio.name = "language";
    radio.checked = languageOf() === key;
    radio.onchange = () => {
      setLanguage(key);
      openSettings();
      toast(`This flow now uses the ${l.label} language.`);
    };
    const text = el("div");
    text.append(
      el("strong", "", l.label),
      el("p", "", l.text),
      el("code", "mono", "on a wire: " + l.example),
    );
    card.append(radio, text);
    area.append(card);
  }
  area.append(
    el(
      "p",
      "muted",
      "C/C++ nodes run on the board in both languages. Their inputs are typed C++ variables: bool, int, double or String, chosen from the node they come from (change it with Variable type in that node's Properties).",
    ),
  );
  modal("Settings", area);
}
$("settings").onclick = openSettings;
$("remoteInstaller").onclick = () => remoteInstallerDialog(); // public/panels.js
$("languageBadge").onclick = openSettings;
// ── Variable types: the C++ type of a node's variable in C/C++ nodes ──
const VAR_TYPES = ["bool", "int", "double", "String"];
// Same rules as lib/nodes.js payloadType() and varType().
function payloadType(text) {
  const t = String(text ?? "").trim();
  if (t === "true" || t === "false") return "bool";
  if (/^-?\d{1,9}$/.test(t)) return "int";
  if (t !== "" && Number.isFinite(Number(t))) return "double";
  return "String";
}
function upstreamOf(n) {
  const ins = flow.edges
    .filter((e) => e.to === n.id)
    .map((e) => flow.nodes.find((m) => m.id === e.from))
    .filter(Boolean);
  if (n.type === "link-in")
    ins.push(
      ...flow.nodes.filter(
        (m) => m.type === "link-out" && m.config.link === n.config.link,
      ),
    );
  return ins;
}
// Does a node's config match `when` (an object, or a list of which one must
// match)? Same rule as lib/devices.js whenMatches().
function whenMatches(n, when) {
  if (!when) return true;
  const fields = catalog[n.type]?.fields || [];
  const one = (w) =>
    Object.entries(w).every(([key, values]) =>
      values.includes(
        String(n.config?.[key] ?? fields.find((f) => f.key === key)?.default),
      ),
    );
  return Array.isArray(when) ? when.some(one) : one(when);
}
// Per-setting name / type of a node (Input / Output device): first rule that matches.
const ruled = (n, list, what) =>
  (catalog[n.type]?.[list] || []).find((r) => whenMatches(n, r.when))?.[what];
// The pins a node uses, as lib/nodes.js pinsOf(): [{ key, pin, use, sim }].
function nodePins(n) {
  const c = catalog[n.type];
  if (c?.pinSpec)
    return c.pinSpec
      .filter((p) => whenMatches(n, p.when))
      .map((p) => ({ ...p, pin: n.config[p.key] }))
      .filter((p) => Number.isInteger(p.pin) && p.pin >= 0);
  return c?.pin
    ? [{ key: "pin", pin: n.config.pin, use: c.pin, sim: true }]
    : [];
}
// ── Analog and logic signals: same rule as lib/nodes.js wireProblem() ──
// Analog values (ADC, sensors) do not go straight into Logic / Timer, nor on / off
// values straight into analog outputs (PWM out, servo, stepper).
// Input pin / Output pin count as the hardware node they run as (peripherals.js).
const hwOf = (n) => (typeof pinNodeHardware === "function" ? pinNodeHardware(n) : n);
function sendsSignal(n, kind, seen = new Set()) {
  const s = catalog[hwOf(n).type]?.signal;
  if (s === kind) return true;
  if (s !== "pass" || seen.has(n.id)) return false;
  seen.add(n.id);
  return upstreamOf(n).some((m) => sendsSignal(m, kind, seen));
}
function wireProblem(a, b) {
  // An I2C display shows any value (text), unlike a motor.
  const hb = hwOf(b);
  const to =
    hb.type === "output-device" && hb.config?.device === "i2cdisplay"
      ? null
      : catalog[hb.type]?.signal;
  const name = (n) => nodeTitle(n) || catalog[n.type]?.label;
  if ((to === "logic" || to === "trigger") && sendsSignal(a, "analog"))
    return `${name(a)} → ${name(b)}: an analog value is not on / off, so it cannot go into ${name(b)} directly. Convert it first: put a C/C++ node between them (its Template list has Threshold; on a Linux board the Threshold or Compare node).`;
  if (to === "analog-out" && sendsSignal(a, "logic"))
    return `${name(a)} → ${name(b)}: an on / off value (0 / 1) is not an analog level for ${name(b)}. Convert it first: put a Map range between them (e.g. 0–1 → 0–255 for PWM, 0–1 → 0–180 for a servo).`;
  return "";
}
// ── Pin clashes: one pin for an input and an output, or for two outputs ──
// (two inputs, or sensors on one I2C bus, may share). Same rule as lib/flow.js.
const pinRole = (use) => (use === "in" || use === "adc" ? "input" : "output");
const nodeWho = (m) => `${m.name || m.label} (${nodeLook(m)?.label})`;
// Other nodes using `pin`: [{ m, role, shared }].
function pinUsers(pin, except) {
  return flow.nodes.flatMap((m) =>
    m === except || (except && chipOfNode(m) !== chipOfNode(except)) // pins are per chip
      ? []
      : nodePins(m)
          .filter((q) => q.pin === pin)
          .map((q) => ({ m, role: pinRole(q.use), shared: q.shared })),
  );
}
// Why node n's pin (with this use) would clash with other nodes, or "".
function pinClash(n, pin, use, shared) {
  const role = pinRole(use);
  for (const u of pinUsers(pin, n)) {
    if (shared && u.shared === shared) continue;
    if (u.role !== role)
      return `GPIO ${pin} is already ${u.role === "input" ? "an input" : "an output"} for ${nodeWho(u.m)}. A pin can be an input or an output, not both: choose another pin.`;
    if (role === "output")
      return `GPIO ${pin} is already driven by ${nodeWho(u.m)}: two outputs on one pin fight each other. Choose another pin.`;
  }
  return "";
}
// All clashes of node n's pins.
const pinClashesOf = (n) => [
  ...new Set(
    nodePins(n)
      .map((p) => pinClash(n, p.pin, p.use, p.shared))
      .filter(Boolean),
  ),
];
// How the node's main pin ("pin") is used, for the pin guide; null if none.
const mainPinUse = (n) => nodePins(n).find((p) => p.key === "pin")?.use || null;
function varTypeOf(n, seen = new Set()) {
  if (VAR_TYPES.includes(n.vtype)) return n.vtype;
  const kind =
    ruled(n, "varTypes", "type") || catalog[n.type]?.varType || "String";
  if (kind === "payload") return payloadType(n.config?.payload);
  if (kind !== "inherit") return kind;
  if (seen.has(n.id)) return "String";
  seen.add(n.id);
  const types = [...new Set(upstreamOf(n).map((m) => varTypeOf(m, seen)))];
  return types.length === 1 ? types[0] : "String";
}
// Type of the value a node takes in (Input type), null without one. Same rules as
// lib/nodes.js inType(); a C/C++ node's inputs are variables of their own.
function inTypeOf(n, seen = new Set()) {
  const c = catalog[n.type];
  if (!c || c.source || c.standalone || n.type === "arduino") return null;
  if (VAR_TYPES.includes(n.itype)) return n.itype;
  const kind = c.inType || "String";
  if (kind !== "inherit") return kind;
  const from = [...new Set(upstreamOf(n).map((m) => varTypeOf(m, seen)))];
  return from.length === 1 ? from[0] : "String";
}
// Types as shown (C++ double is a float: a decimal number).
const TYPE_LABEL = {
  bool: "bool",
  int: "int",
  double: "float",
  String: "String",
};
// What a value loses going from type `from` into an input of type `to` (as
// lib/nodes.js conversionNote()), or "".
function conversionNote(from, to) {
  if (!from || !to || from === to || to === "String") return "";
  if (to === "bool")
    return `${TYPE_LABEL[from]} → bool: true when not 0${from === "String" ? " (or the text true / on / yes)" : ""}, else false`;
  if (from === "String")
    return `String → ${TYPE_LABEL[to]}: text that is not a number becomes 0`;
  if (from === "double" && to === "int")
    return "float → int: the decimals are cut off";
  return "";
}
// The conversion on a wire, shown when a chosen Input / Output type is involved.
function wireConversion(a, b) {
  if (!a.vtype && !b.itype) return null;
  const from = varTypeOf(a),
    to = inTypeOf(b);
  if (!to || from === to) return null;
  return { from, to, note: conversionNote(from, to) };
}
// Edits a variable name in place (the name chip on a node box).
function editName(n, chip) {
  const input = el("input", "var-input");
  input.value = n.name;
  input.maxLength = 32;
  input.spellcheck = false;
  input.setAttribute("aria-label", "Variable name");
  chip.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (!save || !renameNode(n, input.value)) render();
  };
  input.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Enter") finish(true);
    if (event.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  input.onpointerdown = (event) => event.stopPropagation();
}
// Link nodes on the other end of a Link out / Link in name.
const linkPeers = (n) =>
  flow.nodes.filter(
    (m) =>
      m.type === (n.type === "link-in" ? "link-out" : "link-in") &&
      m.config.link === n.config.link,
  );
function showTab(id) {
  currentTab = id;
  selected = selectedLink = pending = null;
  render();
  if (!$("nodePanel").hidden) showNode();
}
// Adds a tab (optionally with nodes and their connections) and switches to it.
function addTab(name, nodes = [], edges = []) {
  const tabs = tabsOf();
  if (tabs.length >= MAX_TABS)
    throw Error(`A flow has at most ${MAX_TABS} tabs.`);
  if (!name) {
    let k = 1;
    while (tabs.some((t) => t.name === `Flow ${k}`)) k++;
    name = `Flow ${k}`;
  }
  const id = "t" + crypto.randomUUID().slice(0, 8);
  flow.tabs = [
    ...allTabs(),
    { id, name },
  ];
  for (const n of nodes) n.tab = id;
  flow.nodes.push(...nodes);
  flow.edges.push(...edges);
  changed();
  showTab(id);
}
// Copies a saved flow's nodes into a new tab, with fresh node ids.
function addFlowAsTab(other) {
  if (chipFlow().nodes.length + other.nodes.length > 64)
    throw Error(
      `A project holds at most 64 nodes: this one has ${chipFlow().nodes.length}, “${other.name}” has ${other.nodes.length}.`,
    );
  const ids = new Map(other.nodes.map((n) => [n.id, newNodeId()]));
  const taken = takenNames();
  addTab(
    String(other.name).slice(0, 40),
    other.nodes.map((n) => {
      const copy = { ...structuredClone(n), id: ids.get(n.id) };
      // Variable names stay unique: clashing ones get a new default.
      if (!copy.name || taken.has(copy.name)) copy.name = autoName(copy, taken);
      taken.add(copy.name);
      return copy;
    }),
    other.edges.map((e) => ({ from: ids.get(e.from), to: ids.get(e.to) })),
  );
}
function deleteTab(t) {
  const ids = new Set(
    flow.nodes.filter((n) => tabOf(n) === t.id).map((n) => n.id),
  );
  if (
    !confirm(
      `Delete tab “${t.name}”${ids.size ? ` and its ${ids.size} node${ids.size > 1 ? "s" : ""}` : ""}?`,
    )
  )
    return;
  remember(`delete tab ${t.name}`);
  flow.tabs = allTabs().filter((x) => x.id !== t.id);
  flow.nodes = flow.nodes.filter((n) => !ids.has(n.id));
  flow.edges = flow.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to));
  changed();
  showTab(tabsOf()[0].id);
}
function renameTab(t, button) {
  const input = el("input", "tab-rename");
  input.value = t.name;
  input.maxLength = 40;
  input.setAttribute("aria-label", "Tab name");
  button.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== t.name) {
      flow.tabs = allTabs().map((x) => (x.id === t.id ? { ...x, name } : x));
      changed();
    }
    render();
  };
  input.onkeydown = (event) => {
    if (event.key === "Enter") finish(true);
    else if (event.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
}
function renderTabs() {
  const tabs = tabsOf();
  const bar = $("flowTabs");
  bar.replaceChildren();
  for (const t of tabs) {
    const active = t.id === currentTab;
    const b = el("button", "flow-tab" + (active ? " selected" : ""));
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(active));
    b.title = "Double-click to rename";
    const count = flow.nodes.filter((n) => tabOf(n) === t.id).length;
    b.append(el("span", "tab-dot"), el("span", "", t.name));
    b.append(el("span", "tab-count", String(count)));
    if (active && tabs.length > 1) {
      const close = el("span", "tab-close", "×");
      close.title = "Delete this tab";
      close.onclick = (event) => {
        event.stopPropagation();
        deleteTab(t);
      };
      b.append(close);
    }
    b.onclick = () => active || showTab(t.id);
    b.ondblclick = () => renameTab(t, b);
    bar.append(b);
  }
  const add = el("button", "flow-tab add", "+");
  add.title = "New flow tab";
  add.onclick = attempt(() => addTab());
  bar.append(add);
}
const shortBoard = (id) => {
  const b = boards.find((x) => x.id === id);
  return b ? b.look?.name || b.label.replace(/^[^·]*·\s*/, "") : "";
};
// The top bar and the connection follow the board on screen (seriallink.js).
function boardChanged() {
  setTimeout(serialBadge);
  syncSerialLinkSoon();
  ioPanelBuild(); // iopanel.js: what the flow uses
}
// The server (npm start) must run the code that is on disk: after an update it keeps
// the old code until restarted, and would build old firmware. A server without
// /api/version is older still. Shows a banner that stays until the restart.
async function checkServerCode() {
  let text = "";
  try {
    const v = await api("version");
    if (v.stale)
      text =
        "Microflow was updated: restart it before you upload or compile. On its PC: stop-mininodered.bat, then start-mininodered.bat, then press F5 here.";
  } catch (e) {
    // No answer (it is just restarting): the banner stays as it was.
    if (!e.status && document.getElementById("restartBanner")) return false;
    if (e.status === 404 || /endpoint is missing|HTML page/.test(e.message))
      text =
        "This page is newer than the running server (npm start), which still runs old code and would build old firmware. Restart it: in its window press Ctrl+C, then run npm start again, and reload this page.";
  }
  let bar = document.getElementById("restartBanner");
  if (!text) {
    bar?.remove();
    return true;
  }
  if (!bar) {
    bar = el("div", "restart-banner");
    bar.id = "restartBanner";
    bar.setAttribute("role", "alert");
    document.body.prepend(bar);
  }
  bar.textContent = "⚠ " + text;
  return false;
}
// The output being connected (nodes with several outputs: 0, 1, 2).
let pendingPort = 0;
// Same connection: same boxes and the same output.
const sameLink = (a, b) =>
  a.from === b.from && a.to === b.to && (a.port || 0) === (b.port || 0);
// Top of output dot k on a box with several outputs (px).
const portTop = (k) => 9 + k * 17;
function toast(message) {
  $("toast").textContent = message;
  $("toast").style.display = "block";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("toast").style.display = "none"), 5000);
}
function attempt(fn) {
  return async () => {
    try {
      await fn();
    } catch (e) {
      toast(e.message);
      log({
        kind: "error",
        message: e.message,
        time: new Date().toISOString(),
      });
    }
  };
}
function changed() {
  dirty = true;
  if (typeof syncJoins === "function") syncJoins(); // sources.js
  if (typeof syncCameraPages === "function") syncCameraPages(flow.nodes, catalog["web-page"]?.fields.find((f) => f.key === "html")?.default); // camerapage.js
  $("saveState").textContent =
    typeof helpActive === "function" && helpActive()
      ? "Help example · not saved"
      : "Unsaved changes";
  undoEdited(); // undo.js
  boardCheck();
  if (typeof simEdited === "function") simEdited(); // runcheck.js
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
// Web in/out URL: the simulator's /sim on this PC in host mode, else the board's IP
// (from chip status or telemetry). known = false while the board's IP is unknown.
function webUrl(n, path) {
  path ??= n.type === "web-page" ? n.config.path || "/" : "/api/" + n.config.name;
  if ($("runtimeMode").value === "host")
    return { url: `${location.origin}/sim${path}`, known: true };
  const ip =
    (typeof chipLast !== "undefined" && chipLast?.ip) ||
    deviceIps.get($("deviceId").value.trim()) ||
    "";
  return ip && ip !== "0.0.0.0"
    ? { url: `http://${ip}${path}`, known: true }
    : { url: `http://<board IP>${path}`, known: false };
}
const deviceIps = new Map(); // Device ID → IP from telemetry (Devices list)
// Redraws Web node URLs after the board's IP or the runtime mode changed.
function webUrlsChanged() {
  if (!flow.nodes.some((n) => catalog[n.type]?.web)) return;
  render();
  const n = flow.nodes.find((n) => n.id === selected);
  if (n && catalog[n.type]?.web && !$("nodePanel").hidden) showNode();
}
async function refreshDeviceIps() {
  try {
    for (const d of await api("devices"))
      if (d.telemetry?.ip) deviceIps.set(d.id, d.telemetry.ip);
  } catch {}
  webUrlsChanged();
}
// Fills a catalog summary template such as "payload {op} {value}" from node config.
function summary(n) {
  const c = catalog[n.type];
  if (n.type === "custom")
    return `${n.config.def?.nodes?.length || 0} nodes inside`;
  // Input pin / Output pin: "D4 · temperature °C" (peripherals.js).
  if (typeof isPinNode === "function" && isPinNode(n)) return pinNodeSummary(n);
  if (c.web) return `${c.web} ${webUrl(n).url}`;
  if (c.manualSummary && !Number(n.config.interval)) return c.manualSummary;
  // One summary per protocol (Radio in/out) or per function (Logic).
  const template =
    typeof c.summary === "object"
      ? c.summary[
          c.summaryBy
            ? (n.config[c.summaryBy] ??
              c.fields.find((f) => f.key === c.summaryBy)?.default)
            : n.config.protocol || "mqtt"
        ]
      : c.summary;
  return template
    .replace(/\{(\w+)\}/g, (_, key) => {
      const field = c.fields.find((f) => f.key === key);
      const value = n.config[key] ?? field?.default ?? "";
      return field?.options ? (field.options[value] ?? value) : value;
    })
    .replace(/ · $/, ""); // an empty last field
}
function render() {
  window.wordsRefresh?.(); // 📄 In words (words.js)
  if (typeof refreshNodeSays === "function") refreshNodeSays(); // nodesays.js
  if (
    selectedLink &&
    !flow.edges.some((edge) => sameLink(edge, selectedLink))
  )
    selectedLink = null;
  if (selected !== selectionMain) alsoSelected = new Set();
  selectionMain = selected;
  for (const id of alsoSelected)
    if (!flow.nodes.some((m) => m.id === id && onTab(m)))
      alsoSelected.delete(id);
  $("deleteSelected").disabled = !selectedLink && !selectedNodes().length;
  $("nodes").replaceChildren();
  ensureNames();
  ensureFields();
  const lang = languageOf();
  $("languageBadge").textContent = LANGUAGES[lang].label;
  $("languageBadge").className = "language-badge " + lang;
  if (!tabsOf().some((t) => t.id === currentTab)) currentTab = tabsOf()[0].id;
  boardChanged();
  renderTabs();
  showExampleTag();
  const tabCount = tabsOf().length;
  $("nodeCount").textContent =
    `${flow.nodes.length} nodes · ${flow.edges.length} connections${tabCount > 1 ? ` · ${tabCount} tabs` : ""}`;
  for (const n of flow.nodes) {
    if (!onTab(n)) continue;
    const c = nodeLook(n), // MQTT, ESP-NOW …: radiokinds.js
      e = el(
        "div",
        "flow-node" +
          (selected === n.id ? " selected" : "") +
          (alsoSelected.has(n.id) ? " selected also" : "") +
          (n.type === "test-scope" ? " scope" : "") +
          (n.type === "test-screen"
            ? ` screen ${n.config.size || "medium"}`
            : "") +
          (n.type === "status" ? " status-node" : ""),
      );
    e.id = "node-" + n.id;
    e.style.cssText = `left:${n.x}px;top:${n.y}px;--color:${c.color};--tint:${c.tint}`;
    const top = el("div", "node-top");
    top.append(el("span", "node-icon", c.icon), el("span", "", nodeTitle(n)));
    if (n.type === "timer") top.append(timerIndicator(n.id));
    // Shown on the Status display (statusview.js).
    if (n.status && c.statusOk) {
      const mark = el("span", "status-mark", "☰");
      mark.title = "Shown on the Status display";
      top.append(mark);
    }
    // A pin shared with another node in a clashing way: "!" on both boxes.
    const clashes = pinClashesOf(n);
    // A pin node without its signal (no part on the pin, a second reader): red too.
    const pinWhy = typeof isPinNode === "function" && isPinNode(n) && pinNodeIssue(n);
    if (pinWhy) clashes.push(pinWhy);
    if (clashes.length) {
      e.classList.add("pin-clash");
      const mark = el("span", "clash-mark", "!");
      mark.title = clashes.join("\n");
      top.append(mark);
    }
    // An Input pin / Output pin box shows what the hardware node it runs as shows.
    const hw = typeof pinNodeHardware === "function" ? pinNodeHardware(n) : n;
    if (LED_TYPES.has(hw.type)) {
      const led = el("span", "pin-led");
      led.dataset.pin = hw.config.pin;
      top.append(led);
    }
    // GPIO output, PWM out and Pulse: HIGH / LOW, the duty or PULSE while running.
    if (OUT_STATE_TYPES.has(hw.type)) {
      const state = el("span", "pin-state");
      state.dataset.pin = hw.config.pin;
      state.dataset.kind = hw.type;
      state.dataset.active = hw.config.active === "low" ? 0 : 1;
      top.append(state);
    }
    let text = summary(n);
    if (n.type === "link-in" || n.type === "link-out") {
      const where = [...new Set(linkPeers(n).map((m) => tabName(tabOf(m))))];
      text += where.length ? " · " + where.join(", ") : " · not linked";
    }
    const sub = el("div", "node-sub" + (c.web ? " url" : ""));
    sub.title = text;
    // Variable name: click to rename. A button, so clicking it does not drag the box.
    const chip = el("button", "var-name", n.name);
    chip.title = `Variable ${TYPE_LABEL[varTypeOf(n)]} ${n.name}${inTypeOf(n) ? ` (takes in ${TYPE_LABEL[inTypeOf(n)]})` : ""}: click to rename. In a C/C++ node connected after this one, ${n.name} holds this node's latest ${lang === "nodered" ? "msg.payload" : "value"}.`;
    chip.onclick = (event) => {
      event.stopPropagation();
      editName(n, chip);
    };
    sub.append(chip, " " + text);
    e.append(top, sub);
    // Input and output types, inside the box: "in bool → out float" (a type chosen in
    // Properties is bold blue; auto ones are grey).
    const tIn = inTypeOf(n),
      tOut = c.sink ? null : varTypeOf(n);
    if (tIn || tOut) {
      const types = el("div", "node-types");
      if (isRadioType(n.type) || /^ble-/.test(n.type)) types.append(Object.assign(el("b", "node-way", isRadioType(n.type) ? radioKind(n).name : "Bluetooth"), { title: "How it is sent" }), " ");
      const part = (word, type, chosen, bare) => {
        const span = el(
          "span",
          chosen ? "chosen" : "",
          bare ? TYPE_LABEL[type] : `${word} ${TYPE_LABEL[type]}`,
        );
        span.title = `${word === "in" ? "Input" : "Output"} type: ${TYPE_LABEL[type]}${chosen ? " (chosen: values are converted)" : " (auto)"}`;
        return span;
      };
      // Both: "float → int"; only one: "in String" / "out bool".
      const both = !!(tIn && tOut);
      if (tIn) types.append(part("in", tIn, !!n.itype, both));
      if (both) types.append(" → ");
      if (tOut) types.append(part("out", tOut, !!n.vtype, both));
      e.append(types);
    }
    e.append(el("div", "node-value" + (/^✋/.test(nodeValues.get(n.id)) ? " stopped" : ""), nodeValues.get(n.id) ?? ""));
    // A custom node has an input / output only when its group has them.
    const def = n.type === "custom" ? n.config.def : null;
    const sides = def
      ? [
          ...(def.inputs?.length ? ["in"] : []),
          ...(def.outputs?.length ? ["out"] : []),
        ]
      : c.standalone
        ? [] // no wires (Status)
        : c.source
        ? ["out"]
        : c.sink
          ? ["in"]
          : ["in", "out"];
    // Several outputs (Counter): one dot per output, 1 at the top.
    const outNames = !def && c.outputs?.length > 1 ? c.outputs : null;
    if (outNames) e.classList.add("multi-out");
    const portList = sides.flatMap((side) =>
      side === "out" && outNames
        ? outNames.map((name, k) => [side, k, name])
        : [[side, 0, null]],
    );
    for (const [side, k, outName] of portList) {
      const p = el(
        "button",
        "port " +
          side +
          (pending === n.id && side === "out" && pendingPort === k
            ? " pending"
            : ""),
      );
      const trigger = side === "in" && n.type === "camera";
      if (trigger) p.classList.add("trigger");
      if (outName) {
        p.style.top = portTop(k) + "px";
        p.dataset.port = String(k + 1);
      }
      const portType =
        side === "in" ? inTypeOf(n) : c.sink ? null : varTypeOf(n);
      p.title =
        (side === "in" ? "Connect input" : `Connect ${outName || "output"}`) +
        (outName && n.config["preset" + (k + 1)] !== undefined
          ? ` (pulse at count ${n.config["preset" + (k + 1)]})`
          : "") +
        (portType ? ` (${TYPE_LABEL[portType]})` : "");
      if (trigger) p.title = "Trigger (may stay empty): takes a picture when this goes on";
      else if (n.type === "camera") p.title = "The picture just taken: wire it to Web out, Screen, Debug …";
      p.onpointerdown = (event) => dragWire(event, n, side, k); // wiredrag.js
      p.onclick = (event) => {
        event.stopPropagation();
        if (wireDragged) return;
        if (side === "out") {
          pending = n.id;
          pendingPort = k;
          render();
        } else if (pending && pending !== n.id) {
          const from = flow.nodes.find((m) => m.id === pending);
          pending = null;
          if (from) connectNodes(from, n, pendingPort); // wiredrag.js
          render();
        }
      };
      e.append(p);
    }
    const plus = typeof nextButton === "function" && nextButton(n); // nextstep.js
    if (plus) e.append(plus);
    if (hasScreenSetup(n)) e.append(screenSetupButton(n, true)); // screensetup.js
    // Camera: 🖼 opens its latest picture in a floating window.
    if (n.type === "camera") {
      const b = el("button", "camera-view", "🖼");
      const last = stills.get(n.id);
      b.title = last
        ? `Show picture ${last.shot ?? ""} (${last.name}) in a floating window`
        : "Show the latest picture in a floating window (none yet: trigger the camera)";
      if (last) b.classList.add("has-picture");
      b.onclick = (event) => {
        event.stopPropagation();
        openStill(n);
      };
      e.append(b);
    }
    const testing = typeof PANE !== "undefined" && PANE;
    const arrives = testing && /^(mqtt|ble)-in$/.test(n.type);
    if (n.type === "inject" || arrives) {
      const b = el("button", "inject-trigger", "▶");
      b.title = arrives ? "As if this message arrived: no broker or other board needed" : "Inject payload into running test";
      // In 🧪 Test board: a click on the box goes to where its value is typed, and ▶ sends
      // what was typed there last (iopanel.js). MQTT in and its like have it there too: ▶
      // stands for the message that nobody sends yet.
      const typed = () => (testing && ioPanel.sent.get(n.id)) ?? (arrives ? ioExample(flow, n.id) : n.config.payload) ?? "1";
      if (testing)
        e.addEventListener("click", (event) => {
          if (!event.target.closest("button")) document.querySelector(`.io-panel [data-inject="${n.id}"]`)?.select();
        });
      // Emulating, or nothing running on the PC but a board linked: the board's own
      // Inject fires (over USB or the LAN), as on the real circuit (emulate.js).
      b.onclick = attempt(() =>
        testing
          ? ioCommand(`send ${n.id} ${typed()}`)
          : emuActive
            ? emuSend(`send ${n.id} ${n.config.payload ?? "1"}`)
            : triggerNode(n.id),
      );
      e.append(b);
    }
    // Web page node: its HTML editor from a button, a double-click or a right-click.
    if (n.type === "web-page") {
      const b = el("button", "inject-trigger html-edit", "✎ HTML");
      b.title = "Edit the page's HTML in a large window (also: double-click or right-click the node)";
      b.onclick = (event) => {
        event.stopPropagation();
        openHtmlEditor(n);
      };
      e.append(b);
      e.ondblclick = (event) => {
        if (!event.target.closest("button")) openHtmlEditor(n);
      };
    }
    testDevice(n, e);
    // Servo boxes: the robot arm (servoview.js).
    if (typeof isServoNode === "function" && isServoNode(n)) e.append(servoView(n));
    // Status: its display (statusview.js).
    if (n.type === "status" && typeof statusView === "function") {
      e.append(statusView(n));
      statusPaging();
    }
    simInputControls(hw, e);
    if (typeof emuControls === "function") emuControls(hw, e); // emulate.js
    e.onpointerdown = (event) => {
      if (event.target.closest("button") || event.button === 2) return;
      // Ctrl / Shift / ⌘ + click adds or removes a node from the selection.
      if (event.ctrlKey || event.shiftKey || event.metaKey) {
        const ids = selectedNodes().map((m) => m.id);
        selectNodes(
          ids.includes(n.id) ? ids.filter((id) => id !== n.id) : [...ids, n.id],
          n.id,
        );
        return;
      }
      // Dragging a node of a multi-selection moves them all.
      const group = selectedNodes().some((m) => m.id === n.id)
        ? selectedNodes()
        : [n];
      if (group.length === 1) {
        selected = n.id;
        selectedLink = null;
        showNode();
        render();
      }
      const node = $("node-" + n.id),
        sx = event.clientX,
        sy = event.clientY,
        start = group.map((m) => [m, m.x, m.y]);
      node.setPointerCapture(event.pointerId);
      let dragged = false;
      node.onpointermove = (ev) => {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) >= 4) dragged = true;
        for (const [m, x, y] of start) {
          m.x = Math.max(30, Math.min(1200, x + (ev.clientX - sx) / zoom));
          m.y = Math.max(20, Math.min(750, y + (ev.clientY - sy) / zoom));
          const box = $("node-" + m.id);
          box.style.left = m.x + "px";
          box.style.top = m.y + "px";
        }
        wires();
      };
      node.onpointerup = () => {
        node.onpointermove = null;
        changed();
        // A click (not a drag) on a C/C++ node opens its code in the pop-up beside it.
        if (!dragged && group.length === 1 && !pending) openNodePopup(n);
      };
    };
    $("nodes").append(e);
  }
  fitBoxes();
  updatePinLeds();
  wires();
  // The pop-up editor closes when its node is gone (deleted, undone, other flow)
  // or no longer selected.
  if (nodePopup && (selected !== nodePopup.id || !flow.nodes.some((m) => m.id === nodePopup.id)))
    closeNodePopup();
  // The peripheral devices pane and an open board drawing follow the flow.
  if (typeof renderPeripherals === "function") renderPeripherals(); // peripherals.js
  if (typeof refreshBoardView === "function") refreshBoardView(); // boardview.js
}
// ── Camera pictures: saved as PNG files on this PC, shown in a floating window ──
const stills = new Map(); // node id → { name, width, height, shot, bytes, folder, at }
const stillWindows = new Map(); // node id → window
// A Camera node reported a picture ({"image": url, "width", "height", "shot"}):
// Microflow fetches it (from the board, or the simulator) and saves the PNG file.
async function stillTaken(id, payload) {
  let info;
  try {
    info = JSON.parse(String(payload));
  } catch {
    return; // other debug text, e.g. "no picture (camera not ready)"
  }
  if (!info?.image) return;
  const n = flow.nodes.find((m) => m.id === id);
  // Pictures one after another by itself: not a file for each. The first, and while its
  // 🖼 window is open one every 2 s.
  if (n && cameraAlone(n) && stills.get(id)?.name) {
    const open = stillWindows.get(id);
    if (!open || open.closed || Date.now() - stills.get(id).at < 2000) return;
  }
  try {
    const saved = await api("camera/save", {
      url: info.image,
      label: n?.name || n?.label || "camera",
    });
    stillSaved(id, saved, info);
  } catch (e) {
    stills.set(id, { ...(stills.get(id) || {}), error: e.message });
    toast(`Picture not saved: ${e.message}`);
    drawStill(id);
  }
}
// A picture saved in captures/ (fetched over WiFi, simulated, or sent over USB
// serial: public/usbpics.js): the 🖼 window and button show it.
function stillSaved(id, saved, info) {
  // ▶ Simulate makes a test picture; a board sends what its camera sees.
  const simulated = String(info.image).startsWith("/api/camera/sim/");
  stills.set(id, {
    ...saved,
    shot: info.shot,
    at: new Date(),
    simulated,
    image: info.image,
  });
  toast(
    simulated
      ? `Simulated test picture ${info.shot ?? ""} saved: ${saved.name}. This is the PC simulation: for the real camera, choose Real board (monitor) and ▶ Start (done for you after an upload).`
      : `Picture ${info.shot ?? ""}${info.image === "usb" ? " (over USB)" : ""} saved: ${saved.name}`,
  );
  drawStill(id);
  // Only the 🖼 button changes: no full redraw (it would cut a button press short).
  const view = document.querySelector(`#node-${id} .camera-view`);
  const last = stills.get(id);
  if (view && last?.name) {
    view.classList.add("has-picture");
    view.title = `Show picture ${last.shot ?? ""} (${last.name}) in a floating window`;
  }
}
// The floating window: Document Picture-in-Picture where the browser has it (it
// stays on top of every window, on any monitor), else a small pop-up window.
async function openStill(n) {
  let win = stillWindows.get(n.id);
  if (win && !win.closed) return win.focus();
  const last = stills.get(n.id);
  const ratio = last?.width ? last.height / last.width : 0.75;
  const width = 480,
    height = Math.round(width * ratio) + 90;
  win = null;
  if (window.documentPictureInPicture)
    try {
      win = await documentPictureInPicture.requestWindow({ width, height });
    } catch {
      win = null;
    }
  if (!win)
    win = window.open(
      "",
      "microflow-still-" + n.id,
      `popup,width=${width},height=${height}`,
    );
  if (!win)
    return toast(
      "The browser blocked the picture window: allow pop-ups for Microflow.",
    );
  const doc = win.document;
  doc.title = `${n.label || "Camera"} · Microflow`;
  const style = doc.createElement("style");
  style.textContent = `body{margin:0;font:12px system-ui,sans-serif;background:#101511;color:#e8efe9;display:flex;flex-direction:column;height:100vh}
header{display:flex;gap:8px;align-items:center;padding:6px 10px;background:#1d2a21}
header b{font-size:13px}header span{color:#a9bcae;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
main{flex:1;display:flex;align-items:center;justify-content:center;min-height:0;padding:6px}
img{width:100%;height:100%;object-fit:contain;background:#000}
p{color:#a9bcae;text-align:center;padding:0 16px}
footer{display:flex;gap:6px;padding:6px 10px;background:#1d2a21;align-items:center}
a,button{color:#e8efe9;background:#2f4a37;border:1px solid #4d7a5a;border-radius:5px;padding:3px 9px;font:inherit;text-decoration:none;cursor:pointer}
footer small{color:#a9bcae;margin-left:auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;
  doc.head.append(style);
  doc.body.replaceChildren();
  stillWindows.set(n.id, win);
  win.addEventListener("pagehide", () => stillWindows.delete(n.id));
  drawStill(n.id);
}
function drawStill(id) {
  const win = stillWindows.get(id);
  if (!win || win.closed) return;
  const doc = win.document;
  const n = flow.nodes.find((m) => m.id === id);
  const last = stills.get(id);
  const make = (tag, text) => {
    const e = doc.createElement(tag);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const header = make("header");
  header.append(
    make("b", n?.label || "Camera"),
    make(
      "span",
      last?.name
        ? `${last.simulated ? "simulated test picture" : "picture"} ${last.shot ?? ""} · ${last.width} × ${last.height} · ${last.at.toLocaleTimeString()}`
        : "",
    ),
  );
  const main = make("main");
  const footer = make("footer");
  if (last?.name) {
    const src = new URL(
      "/api/camera/file/" + encodeURIComponent(last.name),
      location.href,
    ).href;
    const img = make("img");
    img.src = src;
    img.alt = `Picture ${last.shot ?? ""} from ${n?.label || "the camera"}`;
    main.append(img);
    const save = make("a", "Save PNG");
    save.href = src;
    save.download = last.name;
    const open = make("a", "Full size");
    open.href = src;
    open.target = "_blank";
    const sep = String(last.folder).includes("\\") ? "\\" : "/";
    const where = make("small", `${last.folder}${sep}${last.name}`);
    where.title = "The PNG file on this PC";
    footer.append(save, open);
    // A board serves live video for focusing next to its pictures (lib/camerafw.js).
    if (!last.simulated && last.image && (n?.config?.live ?? "VGA") !== "off") {
      const live = make("a", "Live video (focus)");
      live.href = new URL("/camera/live", last.image).href;
      live.target = "_blank";
      live.title =
        "Live video from the board, with a sharpness number to turn the lens by. The board's flow pauses while it plays.";
      footer.append(live);
    }
    footer.append(where);
  } else
    main.append(
      make(
        "p",
        last?.error
          ? `The last picture could not be saved: ${last.error}`
          : "No picture yet. Trigger the camera (its input going on): with ▶ Simulate, or a board running a debug build.",
      ),
    );
  doc.body.replaceChildren(header, main, footer);
}
// ── Timer indicator: what the timer is doing, on its box ──
// From the simulator ("indicator" events) or a board's debug build (debug topic).
const timerStates = new Map(); // node id → state
const TIMER_LOOK = {
  idle: ["idle", "Timer idle"],
  triggered: ["T1", "Triggered: waiting T1"],
  on: ["ON", "Active: sending 1 for T2"],
  off: ["done", "Done: sent 0; ready for the next trigger"],
};
function timerIndicator(id) {
  const box = el("span", "timer-ind");
  box.id = "timer-ind-" + id;
  showTimerState(box, timerStates.get(id) || "idle");
  return box;
}
function showTimerState(box, state) {
  const [text, title] = TIMER_LOOK[state] || TIMER_LOOK.idle;
  box.textContent = text;
  box.title = title;
  box.dataset.state = state;
}
// Board debug messages are the texts of lib/timer.js STATES.
const timerStateOf = (text) =>
  /^triggered/.test(text)
    ? "triggered"
    : /^active/.test(text)
      ? "on"
      : /^done/.test(text)
        ? "off"
        : /ignored: timer running/.test(text)
          ? "ignored"
          : /too short/.test(text)
            ? "short"
            : null;
function timerEvent(id, state) {
  const box = $("timer-ind-" + id);
  // Ignored triggers flash the box; the state stays what it was.
  if (state === "ignored" || state === "short") {
    box?.classList.remove("blink");
    void box?.offsetWidth; // restart the animation
    box?.classList.add("blink");
    return;
  }
  timerStates.set(id, state);
  if (box) {
    showTimerState(box, state);
    if (state === "triggered" || state === "on") {
      box.classList.remove("pop");
      void box.offsetWidth;
      box.classList.add("pop");
    }
  }
}
// GPIO input/output boxes show their pin level while the PC simulation runs.
const LED_TYPES = new Set(["gpio-watch", "digital-read", "digital-write"]);
const OUT_STATE_TYPES = new Set(["digital-write", "pwm-write", "pulse"]);
function updatePinLeds() {
  for (const led of document.querySelectorAll("#nodes .pin-led")) {
    // Emulation shows the real board's levels; otherwise the simulator's pins.
    const pins = emuActive
      ? Object.fromEntries(emuLevels)
      : typeof simPins === "undefined" // panels.js loads later
        ? null
        : simPins;
    const value = pins?.[led.dataset.pin];
    const state = value === undefined ? "unknown" : value ? "high" : "low";
    led.className = "pin-led " + state;
    led.title =
      state === "unknown"
        ? `GPIO ${led.dataset.pin}: level shown while the simulation runs`
        : `GPIO ${led.dataset.pin}: ${state.toUpperCase()}`;
  }
  // Output boxes: HIGH / LOW, PWM duty, or PULSE while a pulse is out.
  const levels = emuActive
    ? Object.fromEntries(emuLevels)
    : typeof simPins === "undefined"
      ? null
      : simPins;
  for (const s of document.querySelectorAll("#nodes .pin-state")) {
    const value = levels?.[s.dataset.pin];
    let text = "",
      kind = "";
    if (value !== undefined)
      if (s.dataset.kind === "pwm-write") {
        text = `PWM ${value}`;
        kind = value ? "high" : "low";
      } else if (s.dataset.kind === "pulse") {
        const on = emuActive
          ? emuPulsing.has(Number(s.dataset.pin))
          : value === Number(s.dataset.active);
        text = on ? "PULSE" : value ? "HIGH" : "LOW";
        kind = on ? "pulse" : value ? "high" : "low";
      } else {
        text = value ? "HIGH" : "LOW";
        kind = value ? "high" : "low";
      }
    s.textContent = text;
    s.className = "pin-state" + (kind ? " " + kind : "");
    s.hidden = !text;
  }
  if (typeof updateEmuControls === "function") updateEmuControls(); // emulate.js
}
// ── Test devices: Switch, Push button and Oscilloscope boxes ─────
const switchOn = new Map(); // node id → true while switched on
const scopeData = new Map(); // node id → [{ t, v }]
// ▶ Simulate: GPIO input boxes get a PUSH button (held = pressed) and a SWITCH, which
// set the simulated pin. With a pull-up, pressed reads LOW (a button to GND).
const SIM_INPUTS = new Set(["digital-read", "gpio-watch"]);
const pressedLevel = (n) => (n.config.pull === "pullup" ? 0 : 1);
function simInputControls(n, e) {
  if (n.type === "analog-in") return simAnalogSlider(n, e);
  if (!SIM_INPUTS.has(n.type) || !simPins || emuActive) return;
  const pin = Number(n.config.pin);
  if (!(pin in simPins)) return;
  const active = pressedLevel(n);
  const setPin = (value) => attempt(() => api("runtime/pin", { pin, value, chip: currentChipId() }))();
  const box = el("div", "sim-controls");
  const push = el("button", "test-push", "PUSH");
  push.title = `Hold to press: GPIO ${pin} reads ${active ? "HIGH" : "LOW"} while held`;
  push.onpointerdown = (event) => {
    event.stopPropagation();
    push.classList.add("down");
    setPin(active);
    // Released anywhere (the box may be redrawn meanwhile): back to idle.
    document.addEventListener(
      "pointerup",
      () => {
        push.classList.remove("down");
        setPin(1 - active);
      },
      { once: true },
    );
  };
  const on = simPins[pin] === active;
  const toggle = el(
    "button",
    "test-toggle sim-switch" + (on ? " on" : ""),
    on ? "ON" : "OFF",
  );
  toggle.dataset.pin = pin;
  toggle.dataset.active = active;
  toggle.title = `Switch: ON = GPIO ${pin} ${active ? "HIGH" : "LOW"} (pressed), OFF = released`;
  toggle.setAttribute("aria-pressed", String(on));
  toggle.onclick = (event) => {
    event.stopPropagation();
    setPin(simPins[pin] === active ? 1 - active : active);
  };
  box.append(push, toggle);
  e.append(box);
}
// ▶ Simulate: an analog input (Analog sample, or an Input pin wired to a
// potentiometer) gets a slider for the simulated ADC reading, 0 to the top of its
// resolution (as the VIRTUAL PINS strip). The node sends the value at its interval.
function simAnalogSlider(n, e) {
  if (!simPins || emuActive) return;
  const pin = Number(n.config.pin);
  if (!(pin in simPins)) return;
  const native = boards.find((b) => b.id === $("board").value)?.family === "esp8266" ? 10 : 12;
  const bits = n.config.bits && n.config.bits !== "native" ? Number(n.config.bits) : native;
  const max = 2 ** bits - 1;
  const box = el("div", "sim-controls sim-analog");
  const slider = Object.assign(el("input", "sim-adc"), {
    type: "range",
    min: 0,
    max,
    value: Math.min(max, simPins[pin] ?? 0),
  });
  slider.dataset.pin = pin;
  slider.setAttribute("aria-label", `Simulated reading of analog pin ${pin}`);
  slider.title = `Simulated ADC ${pin}: 0–${max}. The node sends it every ${n.config.interval || 1000} ms.`;
  const out = el("span", "sim-adc-value", slider.value);
  // While dragging: at most every 100 ms, and the last value when let go.
  let timer = null;
  const send = () => {
    timer = null;
    attempt(() => api("runtime/pin", { pin, value: Number(slider.value), chip: currentChipId() }))();
  };
  slider.oninput = () => {
    out.textContent = slider.value;
    timer ??= setTimeout(send, 100);
  };
  slider.onchange = () => {
    clearTimeout(timer);
    send();
  };
  slider.onpointerdown = (event) => event.stopPropagation(); // not a node drag
  box.append(slider, out);
  e.append(box);
}
// Keeps the SWITCH labels in step with the simulated pin levels.
function updateSimSwitches() {
  // Analog sliders too (moved in the VIRTUAL PINS strip), unless being dragged.
  for (const s of document.querySelectorAll(".sim-adc")) {
    const v = simPins?.[s.dataset.pin];
    if (v === undefined || s.matches(":active")) continue;
    s.value = Math.min(Number(s.max), v);
    s.nextElementSibling.textContent = s.value;
  }
  for (const t of document.querySelectorAll(".sim-switch")) {
    const on = simPins?.[t.dataset.pin] === Number(t.dataset.active);
    t.textContent = on ? "ON" : "OFF";
    t.classList.toggle("on", on);
    t.setAttribute("aria-pressed", String(on));
  }
}
const pushHeld = new Set(); // Push button nodes held down now
function testDevice(n, e) {
  if (n.type === "test-switch") {
    const on = !!switchOn.get(n.id);
    const b = el(
      "button",
      "test-toggle" + (on ? " on" : ""),
      on ? "ON" : "OFF",
    );
    b.title = "Flip the switch (start the simulation or a test first)";
    b.setAttribute("aria-pressed", String(on));
    b.onclick = attempt(async () => {
      await triggerNode(n.id, on ? "0" : "1");
      switchOn.set(n.id, !on);
      render();
    });
    e.append(b);
  } else if (n.type === "test-button") {
    const b = el("button", "test-push", "PUSH");
    b.title = "Hold to press (start the simulation or a test first)";
    // attempt() calls without arguments, so each payload gets its own handler.
    const send = (payload) => attempt(() => triggerNode(n.id, payload))();
    if (pushHeld.has(n.id)) b.classList.add("down"); // redrawn while held
    b.onpointerdown = (event) => {
      event.stopPropagation();
      if (pushHeld.has(n.id)) return;
      pushHeld.add(n.id);
      b.classList.add("down");
      send("1");
      // Released anywhere, even if the box is redrawn meanwhile (e.g. a Camera
      // picture arriving): always send the 0, or the next press is no new edge.
      const release = () => {
        document.removeEventListener("pointerup", release);
        document.removeEventListener("pointercancel", release);
        pushHeld.delete(n.id);
        document
          .querySelector(`#node-${n.id} .test-push`)
          ?.classList.remove("down");
        send("0");
      };
      document.addEventListener("pointerup", release);
      document.addEventListener("pointercancel", release);
    };
    e.append(b);
  } else if (n.type === "voice-in") {
    e.append(voiceControl(n)); // speech.js
  } else if (n.type === "test-screen") {
    e.append(screenView(n));
  } else if (n.type === "test-scope") {
    const canvas = el("canvas", "scope-screen");
    canvas.id = "scope-" + n.id;
    canvas.width = 192;
    canvas.height = 72;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Oscilloscope trace of ${n.label}`);
    e.append(canvas);
    drawScope(n);
  }
}
// ── Screen (simulation only): the latest picture each Screen node received ──
const screenImages = new Map(); // node id → { src, width, height, shot, at }
// The picture in a value: a Camera node's JSON ({"image": …}), an address or a data URL.
function screenPicture(payload) {
  const text = String(payload).trim();
  let info = {};
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object") info = v;
  } catch {}
  const src = String(
    info.image || info.url || info.src || (info === null ? "" : text),
  );
  if (!/^(https?:\/\/|\/api\/|data:image\/)/i.test(src)) return null;
  return { src, width: info.width, height: info.height, shot: info.shot };
}
function screenEvent(id, payload) {
  const pic = screenPicture(payload);
  const n = flow.nodes.find((m) => m.id === id);
  if (!pic) {
    screenImages.set(id, {
      error: String(payload).slice(0, 60),
      at: new Date(),
    });
  } else screenImages.set(id, { ...pic, at: new Date() });
  // Only the screen changes: no full redraw (it would cut a button press short).
  const box = document.querySelector(`#node-${id} .screen-view`);
  if (box && n) box.replaceWith(screenView(n));
}
function screenView(n) {
  const box = el("div", "screen-view");
  const last = screenImages.get(n.id);
  if (last?.src) {
    const img = el("img");
    img.src = last.src;
    img.alt = `Picture on ${n.label || "Screen"}`;
    img.title = "Click to see it full size";
    img.onpointerdown = (event) => event.stopPropagation();
    img.onclick = (event) => {
      event.stopPropagation();
      openScreenPicture(n);
    };
    box.append(img);
  } else
    box.append(
      el(
        "div",
        "screen-empty",
        last?.error
          ? `Not a picture: ${last.error}`
          : "No picture yet · ▶ Simulate",
      ),
    );
  if ((n.config.info || "yes") === "yes" && last?.src) {
    const parts = [
      last.width && last.height ? `${last.width} × ${last.height}` : "",
      last.shot !== undefined ? `shot ${last.shot}` : "",
      last.at.toLocaleTimeString(),
    ].filter(Boolean);
    box.append(el("div", "screen-info", parts.join(" · ")));
  }
  return box;
}
function openScreenPicture(n) {
  const last = screenImages.get(n.id);
  if (!last?.src) return;
  const area = el("div", "screen-full");
  const img = el("img");
  img.src = last.src;
  img.alt = `Picture on ${n.label || "Screen"}`;
  const open = el("a", "", "Open in a new tab");
  open.href = last.src;
  open.target = "_blank";
  area.append(img, open);
  modal(
    `${n.label || "Screen"}${last.shot !== undefined ? ` · shot ${last.shot}` : ""}`,
    area,
  );
}
function scopeSample(id, payload) {
  const text = String(payload).trim().toLowerCase();
  const v =
    text === "on" || text === "true"
      ? 1
      : text === "off" || text === "false"
        ? 0
        : text === ""
          ? NaN
          : Number(text);
  if (!Number.isFinite(v)) return;
  const samples = scopeData.get(id) || [];
  samples.push({ t: Date.now(), v });
  // Keep the longest possible window (120 s) and a bounded number of points.
  while (samples.length > 4000 || Date.now() - samples[0].t > 121000)
    samples.shift();
  scopeData.set(id, samples);
}
function drawScope(n) {
  const canvas = $("scope-" + n.id);
  if (!canvas) return;
  const g = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height;
  g.fillStyle = "#14231c";
  g.fillRect(0, 0, w, h);
  g.strokeStyle = "#2a4436";
  g.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    const x = Math.round((w * i) / 6) + 0.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  for (let i = 1; i < 4; i++) {
    const y = Math.round((h * i) / 4) + 0.5;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(w, y);
    g.stroke();
  }
  const span = n.config.window * 1000,
    now = Date.now();
  const all = scopeData.get(n.id) || [];
  const first = all.findIndex((s) => s.t >= now - span);
  // Start from the last sample before the window so the trace reaches the left edge.
  const shown = first < 0 ? all.slice(-1) : all.slice(Math.max(0, first - 1));
  g.font = "10px ui-monospace, monospace";
  if (!shown.length) {
    g.fillStyle = "#6f8f7c";
    g.fillText("no signal", 6, 14);
    return;
  }
  let lo = Math.min(...shown.map((s) => s.v)),
    hi = Math.max(...shown.map((s) => s.v));
  if (lo >= 0 && hi <= 1) ((lo = 0), (hi = 1)); // digital: fixed 0–1 scale
  if (lo === hi) ((lo -= 1), (hi += 1));
  const pad = 8,
    x = (t) => Math.max(0, w - ((now - t) / span) * w),
    y = (v) => h - pad - ((v - lo) / (hi - lo)) * (h - 2 * pad);
  g.strokeStyle = "#4be27a";
  g.lineWidth = 1.5;
  g.beginPath();
  shown.forEach((s, i) => {
    if (i === 0) g.moveTo(x(s.t), y(s.v));
    else (g.lineTo(x(s.t), y(shown[i - 1].v)), g.lineTo(x(s.t), y(s.v))); // step trace
  });
  g.lineTo(w, y(shown[shown.length - 1].v));
  g.stroke();
  g.fillStyle = "#9fc9ae";
  g.fillText(String(+hi.toPrecision(4)), 4, 10);
  g.fillText(String(+lo.toPrecision(4)), 4, h - 2);
  const last = String(+shown[shown.length - 1].v.toPrecision(6));
  g.fillStyle = "#4be27a";
  g.fillText(last, w - 6 - g.measureText(last).width, 10);
}
function resetTestDevices() {
  switchOn.clear();
  scopeData.clear();
  render();
}
// Scrolls the traces while time passes, even when no new values arrive.
setInterval(() => {
  for (const n of flow.nodes)
    if (n.type === "test-scope" && onTab(n)) drawScope(n);
}, 200);
// A box whose title does not fit on one line grows to the right rather than down, as far
// as the box beside it leaves room (34 px for the dots and the ＋), at most 260 px.
const BOX_WIDEST = 260;
const boxWants = new Map(); // node id → the width its title asks for (⇅ Tidy both sides)
function boxWidth(n, others, width, wanted) {
  const beside = others.filter((m) => m !== n && m.x > n.x && m.y < n.y + 90 && m.y + 90 > n.y).map((m) => m.x - n.x - 34);
  return Math.round(Math.max(width, Math.min(wanted, BOX_WIDEST, ...beside)));
}
function fitBoxes() {
  const mine = flow.nodes.filter(onTab);
  const boxes = mine.map((n) => [n, $("node-" + n.id)]).filter(([, e]) => e && !e.matches(".scope, .screen, .status-node"));
  $("nodes").classList.add("measuring"); // titles on one line, to see how long they are
  const sizes = boxes.map(([n, e]) => {
    const top = e.querySelector(".node-top");
    return [n, e, e.offsetWidth, e.offsetWidth + Math.max(0, top.scrollWidth - top.clientWidth) + 2];
  });
  $("nodes").classList.remove("measuring");
  for (const [n, e, width, wanted] of sizes) {
    boxWants.set(n.id, wanted - 2 > width ? Math.min(BOX_WIDEST, wanted) : width);
    const w = wanted - 2 > width ? boxWidth(n, mine, width, wanted) : width;
    if (w > width) e.style.width = w + "px";
  }
}
function wires() {
  const svg = $("wires");
  svg.replaceChildren();
  for (const e of flow.edges) {
    const a = flow.nodes.find((n) => n.id === e.from),
      b = flow.nodes.find((n) => n.id === e.to);
    if (!a || !b || !onTab(a) || !onTab(b)) continue;
    const width = $("node-" + a.id)?.offsetWidth || NODE_BOX.w;
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    // Several outputs (Counter): the wire starts at its output's dot.
    const multi = catalog[a.type]?.outputs?.length > 1;
    const x = a.x + width,
      y = a.y + (multi ? portTop(e.port || 0) + 5 : 25),
      tx = b.x,
      ty = b.y + 25;
    // Boxes close together: a gentler bend.
    const bend = tx > x ? Math.max(24, Math.min(70, (tx - x) / 2)) : 70;
    p.setAttribute(
      "d",
      `M${x},${y} C${x + bend},${y} ${tx - bend},${ty} ${tx},${ty}`,
    );
    p.setAttribute("fill", "none");
    const active = !!selectedLink && sameLink(selectedLink, e);
    // A wire not allowed (e.g. from an older flow): red and dashed, with the reason.
    const why = wireProblem(a, b);
    p.setAttribute("stroke", active ? "#174ea6" : why ? "#c4483a" : "#607d64");
    p.setAttribute("stroke-width", active ? "4" : "2");
    p.setAttribute("class", "connection-line" + (why ? " bad" : ""));
    if (why) p.setAttribute("stroke-dasharray", "6 4");
    const hit = p.cloneNode();
    hit.setAttribute("class", "connection-hit");
    hit.setAttribute("stroke", "transparent");
    hit.setAttribute("stroke-width", "16");
    hit.setAttribute("tabindex", "0");
    hit.setAttribute("role", "button");
    hit.setAttribute(
      "aria-label",
      `Link from ${a.label}${multi ? " output " + ((e.port || 0) + 1) : ""} to ${b.label}`,
    );
    if (why) {
      const tip = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "title",
      );
      tip.textContent = why + " Select the wire and delete it.";
      hit.append(tip);
    }
    // A chosen Input / Output type converts the value on this wire: a small label.
    const conv = !why && wireConversion(a, b);
    if (conv) {
      const mid = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "text",
      );
      mid.setAttribute("x", (x + tx) / 2);
      mid.setAttribute("y", (y + ty) / 2 - 6);
      mid.setAttribute("class", "wire-type" + (conv.note ? " lossy" : ""));
      mid.textContent = `${TYPE_LABEL[conv.from]}→${TYPE_LABEL[conv.to]}`;
      const tip = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "title",
      );
      tip.textContent = conv.note
        ? `Converted: ${conv.note}.`
        : `Converted from ${TYPE_LABEL[conv.from]} to ${TYPE_LABEL[conv.to]}.`;
      mid.append(tip);
      svg.append(mid);
      if (conv.note && !active) p.setAttribute("stroke", "#c98a1c");
    }
    hit.setAttribute("aria-pressed", String(active));
    const selectLink = () => {
      selected = null;
      selectedLink = null;
      pending = null;
      selectedLink = { from: e.from, to: e.to, port: e.port || 0 };
      render();
      showNode();
    };
    hit.onclick = (event) => {
      event.stopPropagation();
      selectLink();
    };
    hit.onkeydown = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectLink();
      }
    };
    svg.append(p, hit);
  }
}
// ── Zoom: ⤢ See all, − and ＋ above the flow ──
// Only the boxes and wires are drawn smaller; their places (n.x, n.y) stay as they are.
let zoom = 1;
function setZoom(z) {
  zoom = Math.max(0.4, Math.min(1.5, Math.round(z * 100) / 100));
  $("nodes").style.zoom = $("wires").style.zoom = zoom;
  $("zoomNow").textContent = Math.round(zoom * 100) + " %";
}
// The zoom at which these areas fit in the view, never larger than usual.
function zoomToFit(areas, view, least = 0.4) {
  const right = Math.max(0, ...areas.map((a) => a.x + a.w)) + 24;
  const bottom = Math.max(0, ...areas.map((a) => a.y + a.h)) + 16;
  return Math.max(least, Math.min(1, Math.floor(Math.min(view.w / right, view.h / bottom) * 100) / 100));
}
function seeAll(least) {
  const c = $("canvas");
  setZoom(zoomToFit(flow.nodes.filter(onTab).map(nodeArea), { w: c.clientWidth, h: c.clientHeight }, least));
  c.scrollLeft = c.scrollTop = 0;
}
$("zoomAll").onclick = () => seeAll();
$("zoomOut").onclick = () => setZoom(zoom - 0.1);
$("zoomIn").onclick = () => setZoom(zoom + 0.1);
$("zoomNow").onclick = () => setZoom(1);
// The part of the flow canvas on screen, in node coordinates.
const NODE_BOX = { w: 140, h: 75 };
function canvasView() {
  const c = $("canvas");
  return {
    left: (c?.scrollLeft || 0) / zoom,
    top: (c?.scrollTop || 0) / zoom,
    width: (c?.clientWidth || 1400) / zoom,
    height: (c?.clientHeight || 850) / zoom,
  };
}
// Scrolls the canvas so the nodes are in view (their top-left corner first when
// they do not all fit).
function showNodesInView(list) {
  const c = $("canvas");
  if (!c || !list.length) return;
  const v = canvasView();
  const x0 = Math.min(...list.map((n) => n.x)) - 20;
  const y0 = Math.min(...list.map((n) => n.y)) - 20;
  const x1 = Math.max(...list.map((n) => n.x)) + NODE_BOX.w + 20;
  const y1 = Math.max(...list.map((n) => n.y)) + NODE_BOX.h + 20;
  if (x0 < v.left || x1 > v.left + v.width) c.scrollLeft = zoom * Math.max(0, x1 - x0 > v.width ? x0 : x1 - v.width);
  if (y0 < v.top || y1 > v.top + v.height) c.scrollTop = zoom * Math.max(0, y1 - y0 > v.height ? y0 : y1 - v.height);
}
// The place a node takes on the canvas: its box as drawn (an Oscilloscope or Screen is
// much taller than others), or the usual size when it is not drawn.
function nodeArea(n) {
  const box = $("node-" + n.id);
  return { x: n.x, y: n.y, w: box?.offsetWidth || NODE_BOX.w, h: box?.offsetHeight || NODE_BOX.h };
}
const areasTouch = (a, b) =>
  a.x < b.x + b.w + 20 && b.x < a.x + a.w + 20 && a.y < b.y + b.h + 10 && b.y < a.y + a.h + 10;
// First grid cell where a box of this size covers no node: one on screen first (a
// narrow canvas shows only its first columns), then any, then any gap.
function freeSpot(size = NODE_BOX, but = null) {
  const v = canvasView();
  const others = flow.nodes.filter((n) => n !== but && onTab(n)).map(nodeArea);
  const free = (x, y) => !others.some((o) => areasTouch({ x, y, w: size.w, h: size.h }, o));
  const seen = (x, y) =>
    x >= v.left && x + size.w <= v.left + v.width && y >= v.top && y + size.h <= v.top + v.height;
  for (const onScreen of [true, false])
    for (let row = 0; row < 7; row++)
      for (let col = 0; col < 5; col++) {
        const x = 45 + col * 210,
          y = 60 + row * 110;
        if ((!onScreen || seen(x, y)) && free(x, y)) return { x, y };
      }
  for (let y = 20; y <= 750; y += 30)
    for (let x = 30; x <= 1200; x += 30) if (free(x, y)) return { x, y };
  const count = others.length;
  return { x: v.left + 45 + (count % 5) * 20, y: v.top + 60 + (count % 5) * 20 };
}
// A node just added and drawn: its real size is known now, so it moves when it covers
// another one (a new Oscilloscope above a row of boxes).
function clearOfOthers(n) {
  const area = nodeArea(n);
  if (!flow.nodes.some((m) => m !== n && onTab(m) && areasTouch(area, nodeArea(m)))) return;
  Object.assign(n, freeSpot(area, n));
  render();
}
// Legacy types still offered for one of their settings: Input device's
// oscilloscope and camera (its sensors are parts in Peripheral devices now).
const PALETTE_PRESETS = {
  "input-device": [
    {
      label: "ADC capture (scope)",
      icon: "⌇",
      help: "Fast analog capture on an ADC pin of the board: a block of samples at a set rate (a summary or all samples). Choose the pin and rate in Properties.",
      config: { device: "scope" },
    },
    {
      label: "Motion camera",
      icon: "📷",
      needs: "camera",
      help: "The image sensor of an Freenove ESP32-S3 WROOM CAM: pictures at a set interval. Settings in Properties.",
      config: { device: "camera" },
    },
  ],
};
// Not in the library: a part in Peripheral devices makes its own (+ Input pin /
// + Output pin in its Properties, or ⚙ Gen code; peripherals.js).
const PALETTE_FROM_PARTS = ["pin-in", "pin-out"];
// C/C++ does these (Threshold, Compare, AND / OR … under FUNCTIONS): offered only for
// Linux boards, which cannot run C/C++ nodes. Flows that contain them keep working.
const PALETTE_TO_CODE = ["threshold", "compare", "logic"];
const paletteHides = (type) =>
  PALETTE_FROM_PARTS.includes(type) ||
  (PALETTE_TO_CODE.includes(type) && !boards.find((b) => b.id === $("board").value)?.linux);
// The number on the NODES tab: what the list has for this board (FUNCTIONS and CUSTOM too).
function countPalette() {
  const all = [...$("palette").querySelectorAll(".palette-node")];
  $("paletteCount").textContent = String(all.filter((b) => !paletteHides(b.dataset.type)).length).padStart(2, "0");
}
// Settings of a new node that differ from the field's default (which flows saved
// without the setting rely on): a new Inject fires only when triggered.
// A new Camera shows what moves: small pictures, compressed by the camera, by itself.
const PALETTE_NEW = { inject: { interval: 0 }, camera: { size: "VGA", color: "jpeg", every: 250 }, arduino: { trigger: "change" } };
// Does this Camera take pictures by itself (nothing on its trigger)?
const cameraAlone = (n) => Number(n.config?.every) > 0 && !flow.edges.some((e) => e.to === n.id);
// Inputs from outside the chip over the USB serial port: offered on the PARTS tab
// (INPUTS) and drawn in Peripheral devices (peripherals.js), like a GPIO input. The
// node in the CPU program is the part itself.
const USB_PARTS = ["inject", "terminal"];
const usbPalette = el("div"); // their buttons; buildPartPalette() shows them
// The camera sits in the board's camera connector: a part too, drawn in Peripheral
// devices with its cable; its node in the CPU program is the camera itself.
const isCamera = (n) => n.type === "camera" || (n.type === "input-device" && n.config?.device === "camera");
const cameraPalette = el("div");
// Phones too: a node of its own for a page you design (PWA) or Bluetooth. The ordinary
// one, with switches for the outputs, is flow.phone (phonecontrol.js).
const isPhoneNode = (n) => n.type === "pwa" || n.type === "ble-phone";
const phonePalette = el("div");
// Hardware whose box in the program is the part itself (its pins are in its Properties).
const PART_NODES = {
  "voice-in": { group: "SENSORS", pic: "mic", label: "Microphone (voice commands)" },
  speak: { group: "OUTPUTS", pic: "speaker", label: "Speaker (says a text)" },
  status: { group: "OUTPUTS", pic: "i2cdisplay", label: "Status display (one line each)" },
  "input-device": { group: "SENSORS", pic: "scope", label: "Fast analog capture" },
};
const partNode = (n) => (n.type === "input-device" && n.config?.device !== "scope" ? null : PART_NODES[n.type]);
const nodePalettes = { SENSORS: el("div"), OUTPUTS: el("div") };
// Tools to try things with, on the PARTS tab under TEST.
const TEST_TOOLS = ["debug", "pulse-train"];
const isTestTool = (n) => TEST_TOOLS.includes(n.type) || catalog[n.type]?.group === "TEST";
// ── NODES tab ──
// Its boxes come from the board instead: parts, ticks on the CPU, what is added to a part
// (extras.js) and what controls an output (sources.js). So the tab is hidden, until “More
// boxes” under PARTS. A program of several tabs has it (Link in / Link out), and a Linux
// board, which has no C/C++ boxes.
let moreBoxes = false;
const nodesTab = () => moreBoxes || flow?.tabs?.length > 1 || !!boards.find((b) => b.id === $("board").value)?.linux;
let nodesTabSeen = false;
function showNodesTab() {
  const tab = document.querySelector('.palette-tab[data-tab="library"]');
  tab.hidden = !nodesTab();
  $("moreBoxes").hidden = !tab.hidden;
  // The board comes first: PARTS is the tab to start with.
  if ((!nodesTabSeen || tab.hidden) && !$("libraryPane").hidden) showPaletteTab("parts");
  nodesTabSeen = true;
}
const PHONE_PALETTE = { pwa: "Phone, page of your own", "ble-phone": "Phone by Bluetooth" };
// The RADIO group, in this order (type, or type:protocol for radiokinds.js entries).
const PALETTE_RADIO = ["mqtt-in:mqtt", "mqtt-out:mqtt", "mqtt-in:espnow", "mqtt-out:espnow", "ble-in", "ble-out", "ble-phone", "mqtt-in:i2c", "mqtt-out:i2c", "mqtt-in:local", "mqtt-out:local"];
function buildPalette() {
  let group = "";
  $("palette").replaceChildren();
  usbPalette.replaceChildren();
  cameraPalette.replaceChildren();
  for (const p of Object.values(nodePalettes)) p.replaceChildren();
  usePalette.replaceChildren(); // MQTT, ESP-NOW, Bluetooth …: ticked on the CPU (chipuses.js)
  phonePalette.replaceChildren(phonePart());
  $("testPalette").replaceChildren(); // the TEST group: on the PARTS tab (not inside the chip)
  // Legacy types (hardware nodes) still work in older flows,
  // but are not offered.
  const offered = Object.entries(catalog).flatMap(([type, c]) =>
    // Legacy types are not offered (only an entry of PALETTE_PRESETS, if any).
    c.legacy
      ? (PALETTE_PRESETS[type] || []).map((p) => [type, { ...c, ...p }, p.config])
      : isRadioType(type) ? radioEntries(type, c)
      : PALETTE_FROM_PARTS.includes(type) ? [] : [[type, c, {}]],
  );
  // RADIO: MQTT, ESP-NOW, Bluetooth, then I2C and Local MQTT, in and out side by side,
  // together where the first of them is (the catalog has them among inputs and outputs).
  const radio = PALETTE_RADIO.map((id) => offered.find(([type, , config]) => id === (config.protocol ? `${type}:${config.protocol}` : type))).filter(Boolean);
  const isRadio = ([, c]) => c.group === "RADIO";
  const at = offered.findIndex(isRadio);
  const entries = offered.filter((e) => !isRadio(e));
  if (at >= 0) entries.splice(at, 0, ...radio);
  for (const [type, c, preset] of entries) {
    if (type === "custom") continue; // the library's entries instead (custom.js)
    const own = partNode({ type, config: preset });
    const list = own ? nodePalettes[own.group] : chipUseOf({ type, config: preset }) ? usePalette : isPhoneNode({ type }) ? phonePalette : isCamera({ type, config: preset }) ? cameraPalette : USB_PARTS.includes(type) ? usbPalette : $(isTestTool({ type }) ? "testPalette" : "palette");
    if (list === $("palette") && c.group !== group) {
      group = c.group;
      $("palette").append(el("div", "group-label", group));
    }
    const b = el("button", "palette-node");
    b.dataset.type = type;
    if (preset.device || preset.protocol) b.dataset.preset = preset.device || preset.protocol;
    b.style.cssText = `--color:${c.color};--tint:${c.tint}`;
    b.title = c.help;
    b.append(
      el("span", "node-icon", c.icon),
      el("b", "", own?.label || PHONE_PALETTE[type] || c.label),
      el("span", "", "+"),
    );
    const pic = own ? partPic(own.pic) : list === phonePalette ? partPic("phone") : list === cameraPalette ? partPic("camera") : list === usbPalette ? partPic(type) : null;
    if (pic) b.querySelector(".node-icon").replaceChildren(pic);
    b.onclick = () => {
      const fitted = list === cameraPalette && chipFlow().nodes.find(isCamera);
      if (fitted) {
        if (!onTab(fitted)) currentTab = tabOf(fitted);
        selectNodes([fitted.id], fitted.id);
        return toast("A board has one camera: it is in its connector already.");
      }
      const n = {
        id: newNodeId(),
        ...(flow.tabs ? { tab: currentTab } : {}),
        type,
        label: c.label,
        ...freeSpot(),
        config: { ...Object.fromEntries(c.fields.map((f) => [f.key, f.default])), ...PALETTE_NEW[type], ...preset },
      };
      // Each of its pins: the default, or else the first suitable pin no other node
      // would clash with (two GPIO outputs do not both start on GPIO 2; a Speak box
      // on a board without GPIO 6 gets other amplifier pins).
      const board = boards.find((x) => x.id === $("board").value);
      const taken = new Set();
      for (const main of board ? nodePins(n) : []) {
        if (
          !taken.has(main.pin) &&
          !pinClash(n, main.pin, main.use) &&
          suitablePins(board, main.use).includes(main.pin)
        ) {
          taken.add(main.pin);
          continue;
        }
        // Plain pins first: no boot role, not shared with serial, USB or an LED.
        const plain = (p) => !board.strapping[p] && !board.notes[p];
        const pins = suitablePins(board, main.use);
        const free = [
          ...pins.filter(plain),
          ...pins.filter((p) => !plain(p)),
        ].find(
          (p) =>
            !taken.has(p) && !pinClash(n, p, main.use) && !pinUsers(p, n).length,
        );
        if (free !== undefined) {
          n.config[main.key] = free;
          taken.add(free);
        }
      }
      if (own) freeNodePins(n, board); // microphone, speaker …: pins no part has (peripherals.js)
      if (preset.protocol === "i2c" && board?.i2c) Object.assign(n.config, board.i2c); // the board's usual I2C pins
      n.name = autoName(n);
      flow.nodes.push(n);
      selectedPart = null; // a part may be selected beside PARTS (peripherals.js)
      selected = n.id;
      selectedLink = null;
      changed();
      render();
      if (list !== $("palette")) autoBoxes([n]); // a part: placed and wired (peripherals.js)
      else clearOfOthers(n);
      showNodesInView([n]);
      showNode();
    };
    list.append(b);
  }
  if (typeof functionPalette === "function") functionPalette(); // codetemplates.js
  if (typeof customPalette === "function") customPalette(); // custom.js
  countPalette();
  if (typeof filterPalette === "function") filterPalette(); // palettesearch.js
}
const NEEDS = {
  display: "a built-in display",
  bluetooth: "Bluetooth (ESP32 boards only)",
  wifi: "WiFi",
  espnow: "ESP-NOW (ESP32 boards)",
  webserver: "a web server (ESP32 or ESP8266 boards)",
  camera: "a camera (Freenove ESP32-S3 WROOM CAM)",
  localbroker: "an ESP32 board (it runs the local MQTT broker)",
  stillcam: "the Freenove ESP32-S3 WROOM CAM board",
  hotspot: "a Wi-Fi hotspot (ESP32 or ESP8266 boards)",
};
// Disables palette nodes the selected board cannot run (e.g. BLE on ESP8266).
function updatePalette() {
  const board = boards.find((b) => b.id === $("board").value);
  for (const b of [$("palette"), $("testPalette"), usbPalette, cameraPalette, phonePalette, usePalette, ...Object.values(nodePalettes)].flatMap((x) => [...x.querySelectorAll(".palette-node[data-type]")])) {
    const preset = b.dataset.preset
      ? PALETTE_PRESETS[b.dataset.type]?.find((p) => p.config.device === b.dataset.preset)
      : null;
    const radio = isRadioType(b.dataset.type) && radioEntries(b.dataset.type, {}).find(([, , config]) => config.protocol === b.dataset.preset)?.[1];
    const c = { ...catalog[b.dataset.type], ...preset, ...radio };
    if (b.dataset.help) c.help = b.dataset.help; // FUNCTIONS and CUSTOM: their own text
    const missing = !!(board && c.needs && !board.features.includes(c.needs));
    b.disabled = missing;
    b.title = missing
      ? `Not available on ${board.label}: needs ${NEEDS[c.needs] || c.needs}.\n\n${c.help}`
      : c.help;
  }
  countPalette();
  showNodesTab();
  if (typeof filterPalette === "function") filterPalette(); // what this board's list has
}
function panel(node, stay = true) {
  // Ask AI open: it stays open and its suggestions follow the selected node.
  if (node && stay && !$("aiPanel").hidden) return queueMicrotask(showAi);
  $("devicePanel").hidden = node;
  $("nodePanel").hidden = !node;
  $("aiPanel").hidden = true; // Ask AI tab (askai.js)
  $("consolePanel").hidden = true;
  $("aiTab").classList.remove("selected");
  $("consoleTab").classList.remove("selected");
  $("deviceTab").classList.toggle("selected", !node);
  $("nodeTab").classList.toggle("selected", node);
}
// ── Debug console: a tab of the right panel ──
// Each message belongs to a channel: "upload" (compile, upload, board checks) or
// "sim" (simulation, MQTT tests, the board's messages); errors and warnings join the
// channel last started. The console shows one channel, or all.
const UPLOAD_KINDS = new Set(["build", "verify", "ota", "progress"]);
let consoleChannel = "sim";
function consoleMode(mode) {
  if (mode !== "all") consoleChannel = mode;
  $("log").dataset.mode = mode;
  $("log").scrollTop = $("log").scrollHeight;
  for (const b of document.querySelectorAll(".console-modes button"))
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
}
// Opens the Console tab; mode: "sim", "upload" or "all" (kept when omitted).
function showConsole(mode) {
  for (const id of ["devicePanel", "nodePanel", "aiPanel"]) $(id).hidden = true;
  $("consolePanel").hidden = false;
  for (const id of ["deviceTab", "nodeTab", "aiTab"])
    $(id).classList.remove("selected");
  $("consoleTab").classList.add("selected");
  if (mode) consoleMode(mode);
}
$("consoleTab").onclick = () => showConsole();
for (const b of document.querySelectorAll(".console-modes button"))
  b.onclick = () => consoleMode(b.dataset.mode);
// ── Right panel hidden or shown: » in its tab row, « on the right edge, or
// Ctrl+. (remembered). Hidden, it stays hidden while you work: nodes are
// edited in the pop-up editor, and « brings Device, Console and Ask AI back. ──
function setInspectorHidden(hide) {
  document.body.classList.toggle("inspector-hidden", hide);
  try {
    localStorage.setItem("microflow.panelHidden", hide ? "1" : "");
  } catch {}
  render(); // the canvases are wider or narrower now: wires and parts follow
}
$("inspectorHide").onclick = () => setInspectorHidden(true);
$("inspectorShow").onclick = () => setInspectorHidden(false);
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === ".") {
    event.preventDefault();
    setInspectorHidden(!document.body.classList.contains("inspector-hidden"));
  }
});
try {
  if (localStorage.getItem("microflow.panelHidden"))
    document.body.classList.add("inspector-hidden");
} catch {}
// ── Right panel width: drag its left edge (remembered; double-click resets) ──
(() => {
  const aside = $("inspector"),
    grip = $("inspectorGrip");
  const MIN = 240,
    MAX = () => Math.max(MIN, Math.round(window.innerWidth * 0.6));
  const set = (w) => {
    const width = Math.min(MAX(), Math.max(MIN, Math.round(w)));
    aside.style.width = width + "px";
    return width;
  };
  try {
    const saved = Number(localStorage.getItem("microflow.panelWidth"));
    if (saved) set(saved);
  } catch {}
  const keep = (w) => {
    try {
      localStorage.setItem("microflow.panelWidth", String(w));
    } catch {}
  };
  grip.onpointerdown = (event) => {
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    grip.classList.add("dragging");
    const start = event.clientX,
      from = aside.getBoundingClientRect().width;
    grip.onpointermove = (e) => set(from + start - e.clientX);
    grip.onpointerup = () => {
      grip.onpointermove = grip.onpointerup = null;
      grip.classList.remove("dragging");
      keep(aside.getBoundingClientRect().width);
      wires();
    };
  };
  grip.ondblclick = () => {
    aside.style.width = "";
    try {
      localStorage.removeItem("microflow.panelWidth");
    } catch {}
    wires();
  };
  grip.onkeydown = (event) => {
    const step = event.shiftKey ? 50 : 10;
    if (event.key === "ArrowLeft")
      keep(set(aside.getBoundingClientRect().width + step));
    else if (event.key === "ArrowRight")
      keep(set(aside.getBoundingClientRect().width - step));
    else return;
    event.preventDefault();
  };
})();
function showNode() {
  // A part selected in the Peripheral pane (and no node): its Properties instead.
  if (selected) selectedPart = null;
  else if (selectedPart && typeof showPart === "function") {
    closeNodePopup();
    return showPart();
  }
  panel(true);
  fillNodeProps($("properties"));
  refreshNodePopup();
}
// The selected node's settings, in the Properties panel or (popup = true) in the
// pop-up editor beside the node, which leaves out the help texts and buttons.
function fillNodeProps(area, popup = false) {
  area.replaceChildren();
  // Several nodes selected: say so above the main node's properties.
  const many = selectedNodes().length;
  if (many > 1 && !popup) {
    const note = el("div", "multi-note");
    note.append(
      el("strong", "", `${many} nodes selected`),
      el(
        "span",
        "",
        " · Ctrl+C copy · Ctrl+V paste · Ctrl+D duplicate · Del delete · drag one to move all. Properties below: ",
      ),
    );
    // Save the selection as one reusable node (custom.js).
    if (typeof saveCustomDialog === "function" && nodesTab()) {
      const save = el("button", "custom-save", "◈ Save as custom node");
      save.title =
        "Combine the selected nodes into one node and save it to the library (CUSTOM group, left)";
      save.onclick = () => saveCustomDialog(selectedNodes());
      note.append(save);
    }
    area.append(note);
  }
  const n = flow.nodes.find((n) => n.id === selected);
  if (!n) {
    if (selectedLink) {
      const from = flow.nodes.find((node) => node.id === selectedLink.from);
      const to = flow.nodes.find((node) => node.id === selectedLink.to);
      area.append(
        el("strong", "", "Selected link"),
        el(
          "p",
          "",
          `${from?.label}${catalog[from?.type]?.outputs?.length > 1 ? ` (output ${(selectedLink.port || 0) + 1})` : ""} → ${to?.label}`,
        ),
      );
      const why = from && to && wireProblem(from, to);
      if (why) area.append(el("p", "pin-bad", "✗ " + why));
      const remove = el("button", "full danger", "Delete link");
      remove.onclick = deleteSelectedNode;
      area.append(remove);
    } else area.append(el("p", "muted", "Select a node or link to edit."));
    return;
  }
  const def = catalog[n.type];
  // Fields with `when` show only for those values of other fields (e.g. the Radio
  // protocol); changing a field others depend on redraws the panel.
  // Hidden fields (a pin node's pin and signal) have their own chooser.
  const shown = (f) => !f.hidden && whenMatches(n, f.when);
  const controlling = new Set([
    ...def.fields.flatMap((f) =>
      [f.when || {}].flat().flatMap((w) => Object.keys(w)),
    ),
    // Device nodes: the help and pins follow the device.
    ...(def.helpBy ? [def.helpBy.key] : []),
  ]);
  let nameInput = null; // the variable-name box (not in the C/C++ pop-up)
  const field = (f, target, into = area) => {
    // Some labels depend on another setting (e.g. Signal pin / STEP pin).
    const label = el(
      "label",
      "",
      f.labelBy
        ? (f.labelBy.labels[
            String(
              target[f.labelBy.key] ??
                def.fields.find((g) => g.key === f.labelBy.key)?.default,
            )
          ] ?? f.label)
        : f.label,
    );
    // A pin the board wires for you (ESP8266 analog: A0 is the chip's only analog
    // input): no number to enter, just say where it goes, and keep the node on it.
    const spec =
      target === n.config &&
      def.pinSpec?.find((p) => p.key === f.key && whenMatches(n, p.when));
    const only = spec
      ? fixedPin(
          boards.find((b) => b.id === $("board").value),
          spec.use,
        )
      : null;
    if (only !== null) {
      const board = boards.find((b) => b.id === $("board").value);
      if (target[f.key] !== only) {
        const followName = isDefaultName(n);
        undoSettle();
        target[f.key] = only;
        if (followName) setName(n, autoName(n));
        changed();
        undoRebase(); // the board has only this pin: not an edit to undo
        render();
      }
      label.append(
        el(
          "div",
          "pin-fixed",
          `${pinName(board, only, spec.use)} · connected to the chip's only ${spec.use === "adc" ? "analog input" : "usable pin"} (set automatically)`,
        ),
      );
      into.append(label);
      return;
    }
    let input;
    // Fields that name a connected input (Logic Set / Reset / Data / Clock,
    // Peripheral Trigger and parameters) choose among the connected inputs.
    const inputChoice = !!f.inputChoice;
    if (inputChoice) {
      input = el("select");
      const ups = upstreamOf(n);
      const names = ups.map((m) => m.name);
      // "GPIO4 · GPIO 4 (GPIO input (change))": which pin each input reads.
      const describe = (name) => {
        const m = ups.find((x) => x.name === name);
        const pin = m && nodePins(m)[0]?.pin;
        return pin !== undefined
          ? `${name} · GPIO ${pin} (${m.label})`
          : `${name}${m && m.label !== name ? ` (${m.label})` : ""}`;
      };
      const current = target[f.key] || "";
      for (const value of [
        "",
        ...names,
        ...(current && !names.includes(current) ? [current] : []),
      ]) {
        const o = el(
          "option",
          "",
          value === ""
            ? f.inputChoice === "optional"
              ? f.noneLabel || "— the default value below —"
              : names.length
                ? "choose a connected input…"
                : "connect inputs first"
            : names.includes(value)
              ? describe(value)
              : `${value} (not connected)`,
        );
        o.value = value;
        input.append(o);
      }
    } else if (f.type === "select") {
      input = el("select");
      for (const [value, text] of Object.entries(f.options)) {
        const o = el("option", "", text);
        o.value = value;
        input.append(o);
      }
    } else if (f.type === "textarea" && f.lang) {
      // Web page HTML: coloured like the C/C++ code (codeBox).
      input = codeBox(target[f.key] ?? f.default ?? "", f.rows || 14, f.lang);
    } else if (f.type === "textarea") {
      input = el("textarea", f.mono ? "field-lines field-mono" : "field-lines");
      input.rows = f.rows || 6;
      input.spellcheck = !f.mono;
    } else if (f.type === "code") {
      input = codeBox(target[f.key] ?? f.default ?? "", 14, "cpp");
    } else {
      input = el("input");
      if (f.type === "number") {
        input.type = "number";
        if (f.min !== undefined) input.min = f.min;
        if (f.max !== undefined) input.max = f.max;
        input.step = f.integer ? "1" : "any";
      }
      // Passwords: hidden while typing, never offered by the browser's autofill.
      if (f.type === "secret") {
        input.type = "password";
        input.autocomplete = "new-password";
      } // Radio in / out topics: the ones the project's other nodes already use, with
      // the chip that publishes or listens, so chips find each other's messages.
      if (
        f.key === "topic" &&
        (n.type === "mqtt-in" || n.type === "mqtt-out")
      ) {
        const other = n.type === "mqtt-in" ? "mqtt-out" : "mqtt-in";
        const seen = new Map();
        for (const m of flow.nodes)
          if (m.type === other && m.config.topic && !seen.has(m.config.topic))
            seen.set(
              m.config.topic,
              `${other === "mqtt-out" ? "sent by" : "heard by"} ${m.name}`,
            );
        if (seen.size) {
          const list = el("datalist");
          list.id = "topics-" + n.id;
          for (const [topic, who] of seen) {
            const o = el("option");
            o.value = topic;
            o.label = who;
            list.append(o);
          }
          label.append(list);
          input.setAttribute("list", list.id);
        }
      }
    }
    input.value = target[f.key] ?? f.default ?? "";
    input.oninput = input.onchange = (event) => {
      // A default name such as GPIO4 follows the pin; a name you chose stays.
      const followName = target === n.config && isDefaultName(n);
      target[f.key] =
        f.type === "number" && input.value !== ""
          ? Number(input.value)
          : input.value;
      // Switching a Radio box to I2C: start with the board's usual I2C pins.
      if (f.key === "protocol" && input.value === "i2c") {
        const pins = boards.find((b) => b.id === $("board").value)?.i2c;
        if (pins) Object.assign(target, pins);
      }
      // Device nodes: a gyroscope starts on the board's I2C pins, and a pin that
      // does not suit the new device (e.g. not analog) moves to one that does.
      if (def.pinSpec && controlling.has(f.key)) {
        const board = boards.find((b) => b.id === $("board").value);
        if (
          (f.key === "device" || f.key === "kind") &&
          (input.value === "gyro" || input.value === "i2cdisplay") &&
          board?.i2c
        )
          Object.assign(target, board.i2c);
        const use = mainPinUse(n);
        if (board && use) {
          const fits = suitablePins(board, use);
          if (fits.length && !fits.includes(Number(target.pin)))
            target.pin = fits[0];
        }
      }
      // Its given name (Radio in, MQTT in …) follows the protocol; one you typed stays.
      if (f.key === "protocol" && isRadioType(n.type) && RADIO_TITLE.test(n.label || "")) n.label = radioTitle(n);
      if (followName) {
        setName(n, autoName(n));
        if (nameInput) nameInput.value = n.name;
      }
      // A pin another node already uses as the other kind (or two outputs): warn
      // when the choice is made (not on every keystroke); the pin guide says it too.
      const pinNow = nodePins(n).find((p) => p.key === f.key);
      if (event?.type === "change" && pinNow) {
        const why = pinClash(n, pinNow.pin, pinNow.use, pinNow.shared);
        if (why) toast(why);
      }
      changed();
      render();
      if (target === n.config && controlling.has(f.key)) showNode();
    };
    label.append(input.wrapper || input); // code boxes: with their comment colours
    into.append(label);
  };
  // What kind of box this is, whatever its label says.
  const kind = el("div", "node-kind");
  const look = nodeLook(n, def);
  kind.style.cssText = `--color:${look.color};--tint:${look.tint}`;
  const name = el("div", "node-kind-name");
  name.append(
    el("strong", "", look.label),
    el("span", "node-kind-group", def.group),
  );
  const id = el("div", "node-kind-id mono", "id: " + n.id);
  id.title = "Node ID, used in MQTT topics and the test terminal";
  const text = el("div");
  text.append(name, id);
  kind.append(el("span", "node-icon", def.icon), text);
  // The C/C++ pop-up is a plain edit page: just the code sections, nothing else.
  // Template, name, label and types stay in the Properties panel.
  if (popup && n.type === "arduino") return area.append(...codePage(n));
  area.append(kind, nodeSaysBox(n)); // nodesays.js: what it does, in plain words
  // A timer, counter, C/C++ … after an input or before an output (extras.js).
  if (!n.extra && fromBoard(n)) for (const more of [sourcesBlock(n, () => showNode()), extrasBlock(n, () => showNode())]) if (more) area.append(more);
  if (hasScreenSetup(n)) area.append(screenSetupButton(n), lineWays(n)); // screensetup.js
  field({ key: "label", label: "Label", type: "text" }, n);
  // Variable name: checked and applied when you leave the box or press Enter.
  const nameLabel = el(
    "label",
    "",
    "Output variable name (used in C/C++ nodes)",
  );
  nameInput = el("input", "mono");
  nameInput.value = n.name;
  nameInput.maxLength = 32;
  nameInput.spellcheck = false;
  nameInput.onchange = () => {
    if (!renameNode(n, nameInput.value)) nameInput.value = n.name;
  };
  nameInput.onkeydown = (event) => event.key === "Enter" && nameInput.blur();
  nameLabel.append(nameInput);
  area.append(nameLabel);
  // Input and output variables: the type of the value the node takes in and of the
  // value it sends. Auto keeps the node's own type; a chosen type converts each value.
  const typeChoice = (title, key, autoType, help) => {
    const label = el("label", "", title);
    const select = el("select");
    for (const [value, text] of [
      ["auto", `auto: ${TYPE_LABEL[autoType] || autoType}`],
      ["bool", "bool (on / off: 1 / 0)"],
      ["int", "int (whole number)"],
      ["double", "float (decimal number)"],
      ["String", "String (text)"],
    ]) {
      const o = el("option", "", text);
      o.value = value;
      select.append(o);
    }
    select.value = n[key] || "auto";
    select.title = help;
    select.onchange = () => {
      if (select.value === "auto") delete n[key];
      else n[key] = select.value;
      changed();
      render();
      showNode();
    };
    label.append(select);
    return label;
  };
  const vars = el("div", "var-types");
  const autoIn = inTypeOf({ ...n, itype: undefined });
  if (autoIn)
    vars.append(
      typeChoice(
        "Input type",
        "itype",
        autoIn,
        "What each value this node receives becomes before the node uses it. Auto: the node's own type, no conversion.",
      ),
    );
  if (!def.sink)
    vars.append(
      typeChoice(
        `Output type (${n.name})`,
        "vtype",
        varTypeOf({ ...n, vtype: undefined }),
        `What this node sends becomes this type; it is also the type of ${n.name} in C/C++ nodes.`,
      ),
    );
  // A custom node's types are those of the nodes inside it.
  if (n.type !== "custom") area.append(vars);
  // "Show on the Status display" (statusview.js).
  if (def.statusOk && typeof statusOption === "function")
    area.append(statusOption(n));
  // Conversions on this node's wires that change values (shown, not blocked).
  const typeNotes = [];
  for (const m of upstreamOf(n)) {
    const conv = wireConversion(m, n);
    if (conv?.note) typeNotes.push(`${m.name} → ${n.name}: ${conv.note}`);
  }
  for (const e of flow.edges.filter((e) => e.from === n.id)) {
    const m = flow.nodes.find((x) => x.id === e.to);
    const conv = m && wireConversion(n, m);
    if (conv?.note) typeNotes.push(`${n.name} → ${m.name}: ${conv.note}`);
  }
  if (typeNotes.length)
    area.append(
      el("p", "type-warning", typeNotes.map((t) => "⚠ " + t).join("\n")),
    );
  // Node-RED language: the fields this node adds to the messages it sends.
  if (languageOf() === "nodered") {
    const msgLabel = el(
      "label",
      "",
      "Message (JSON) · fields added to what this node sends; payload is set by the node",
    );
    const box = codeBox(n.msg || defaultFields(n), 6);
    box.classList.add("msg-box");
    box.onchange = () => {
      const text = box.value.trim() || "{}";
      const why = fieldsProblem(text);
      if (why) {
        toast(why);
        box.value = n.msg;
        return;
      }
      n.msg = text;
      changed();
      render();
    };
    msgLabel.append(box);
    area.append(msgLabel);
  }
  // Input pin / Output pin: the pin and its signal, from this chip's parts.
  if (typeof isPinNode === "function" && isPinNode(n)) area.append(...pinNodeChooser(n));
  // How often a knob or a sensor sends: near the top, in seconds (peripherals.js).
  const polled = typeof isPolled === "function" && isPolled(n);
  if (polled) {
    const first = area.querySelector(".group-label");
    if (first) first.before(everyRow([n]));
    else area.append(everyRow([n]));
  }
  for (const f of def.fields) if (shown(f) && !f.advanced && !(polled && ["interval", "bits", "send"].includes(f.key))) field(f, n.config);
  // Advanced settings: folded away until needed; open when any is in use.
  const advanced = def.fields.filter((f) => f.advanced && shown(f));
  if (advanced.length) {
    const box = el("details", "advanced");
    const inUse = advanced.some(
      (f) => (n.config[f.key] ?? f.default) !== f.default,
    );
    box.open = advancedOpen || inUse;
    box.ontoggle = () => (advancedOpen = box.open);
    box.append(el("summary", "", `Advanced settings (${advanced.length})`));
    for (const f of advanced) field(f, n.config, box);
    area.append(box);
  }
  // C/C++ node: the variables its connected inputs give the code.
  // (In the pop-up the template chooser comes first, above the code.)
  if (n.type === "arduino") {
    const extra = [codeTemplatePicker(n, () => showNode()), codeInputs(n), ...codeGuide()];
    if (popup) kind.after(...extra);
    else area.append(...extra.reverse());
  }
  // Logic: its connected inputs, by the names Set / Reset / Data / Clock refer to.
  if (n.type === "logic") {
    const names = upstreamOf(n).map((m) => m.name);
    area.append(
      el(
        "p",
        "muted code-inputs",
        names.length
          ? `Connected inputs: ${names.join(", ")}. Gates use all of them; flip-flops name theirs above.`
          : "Connect inputs to this node: their variable names (shown on their boxes) are what Set, Reset, Data and Clock refer to.",
      ),
    );
  }
  // C/C++ node: all code sections side by side in a large window.
  if (def.fields.some((f) => f.type === "code")) {
    const wide = el("button", "full", "Open code editor");
    wide.title = "Edit the code sections in a large window";
    wide.onclick = () => openCodeEditor(n);
    area.append(wide);
  }
  // Web page node: the HTML in a large window (also on right-click).
  if (def.fields.some((f) => f.lang === "html")) {
    const wide = el("button", "full", "Open HTML editor");
    wide.title = "Edit the page's HTML in a large window with a preview (or right-click the node)";
    wide.onclick = () => openHtmlEditor(n);
    area.append(wide);
  }
  // Board-specific pin advice (panels.js); follows edits to the pin and input mode.
  const guide = pinGuide(n);
  area.append(guide);
  area.oninput = area.onchange = () => guide.refresh?.();
  if (popup) return;
  // The C/C++ code pop-up, also when it does not open by itself on a click.
  if (n.type === "arduino") {
    const pop = el("button", "full", "⧉ Edit code in pop-up");
    pop.title = "Edit this node's code in a window beside it";
    pop.onclick = () => openNodePopup(n);
    area.append(pop);
  }
  area.append(el("p", "muted", nodeLook(n, def).help));
  if (n.type === "custom" && typeof customProps === "function")
    area.append(customProps(n)); // custom.js
  if (n.type === "pwa" && typeof pwaProps === "function")
    area.append(pwaProps(n)); // pwa.js
  // Device nodes: wiring and use of the chosen device.
  if (def.helpBy) {
    const text =
      def.helpBy.texts[
        n.config[def.helpBy.key] ??
          def.fields.find((f) => f.key === def.helpBy.key)?.default
      ];
    if (text) area.append(el("p", "muted device-help", text));
  }
  if (n.type === "link-in" || n.type === "link-out") {
    const peers = linkPeers(n);
    const other = n.type === "link-out" ? "Link in" : "Link out";
    area.append(
      el(
        "p",
        "muted",
        peers.length
          ? n.type === "link-out"
            ? "Sends to:"
            : "Receives from:"
          : `No ${other} uses this link name yet. Add one (on any tab) with the same link name.`,
      ),
    );
    for (const m of peers) {
      const go = el("button", "full", `${m.label} · ${tabName(tabOf(m))}`);
      go.title = "Show this node";
      go.onclick = () => {
        showTab(tabOf(m));
        selected = m.id;
        render();
        showNode();
      };
      area.append(go);
    }
  }
  if (n.type === "inject") {
    const topic = `microflow/${$("deviceId").value.trim() || "<device>"}/inject/${n.id}`;
    area.append(el("p", "muted mono", `Serial trigger (Debug build, 115200 baud): inject ${n.name || n.id}`));
    area.append(el("p", "muted mono", "MQTT trigger: " + topic));
  }
  if (def.web) {
    const { url, known } = webUrl(n);
    const p = el("p", "muted mono", def.web + " ");
    if (known) {
      const a = el("a", "", url);
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      p.append(a);
    } else p.append(url);
    // The built-in page moves to /microflow when a Web page node is the home page.
    const home = flow.nodes.some(
      (m) => m.type === "web-page" && m.config.path === "/",
    );
    const page = webUrl(n, home ? "/microflow" : "/").url;
    if (n.type === "web-page") {
      if (!known)
        p.append(
          el("br"),
          "The board's IP appears here once it is on the LAN (Chip status); in the simulator the page is at /sim on this PC.",
        );
      if (home) p.append(el("br"), `Microflow's own page: ${page}`);
    } else p.append(el("br"), `Page: ${page}`);
    area.append(p);
  }
  if (typeof helpButton === "function") area.append(helpButton(n)); // nodehelp.js
  const remove = el("button", "full", "Delete node");
  remove.onclick = deleteSelectedNode;
  area.append(remove);
}
// ── Pop-up editor: a node's settings in a window beside it ──
// Only clicking a C/C++ node (not dragging it) opens it: a plain page with the
// node's code sections. It stays in step with the Properties panel and closes
// when another node is selected.
function openNodePopup(n) {
  // Only the C/C++ program opens in the pop-up; other nodes use the panel.
  if (!n || n.type !== "arduino") return closeNodePopup();
  if (!nodePopup) {
    const box = el("div", "node-popup");
    box.setAttribute("role", "dialog");
    const head = el("div", "node-popup-head");
    const body = el("div", "node-popup-body");
    const close = el("button", "node-popup-x", "✕");
    close.onclick = () => closeCodePopup(); // codecheck.js: the syntax first
    close.title = "Close and keep the changes (Esc)";
    const cancel = el("button", "node-popup-cancel", "Cancel");
    cancel.title = "Close and put the code back as it was when this window opened";
    cancel.onclick = () => cancelCodePopup(); // codecheck.js
    head.append(el("span", "node-icon"), el("b"), cancel, close);
    box.append(head, body);
    document.body.append(box);
    // Edits here show in the Properties panel when a field is done, and the
    // other way round (not while typing, so the box being typed in keeps focus).
    body.addEventListener("change", () => {
      if (selected === nodePopup?.id) fillNodeProps($("properties"));
    });
    box.addEventListener("keydown", (event) => event.key === "Escape" && closeCodePopup());
    // Drag by the title bar.
    head.onpointerdown = (event) => {
      if (event.target.closest("button, input, label")) return;
      event.preventDefault();
      head.setPointerCapture(event.pointerId);
      const r = box.getBoundingClientRect(),
        dx = event.clientX - r.left,
        dy = event.clientY - r.top;
      head.onpointermove = (m) => {
        box.style.left = Math.max(0, Math.min(innerWidth - 120, m.clientX - dx)) + "px";
        box.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - dy)) + "px";
        box.dataset.moved = "1";
      };
      head.onpointerup = () => (head.onpointermove = head.onpointerup = null);
    };
    nodePopup = { box, body, id: null };
  }
  const { box } = nodePopup;
  const opening = nodePopup.id !== n.id;
  nodePopup.id = n.id;
  selected = n.id;
  // For Cancel: before the page is filled in (it may replace starter code).
  if (opening) nodePopup.before = codeSnapshot(n);
  fillNodePopup(n);
  if (opening) {
    nodePopup.opened = nodePopup.body.querySelector("textarea.code-page")?.value;
    nodePopup.before.shown = codeOver(n);
  }
  // Beside the node (right of it, or left when there is no room), until moved.
  const node = $("node-" + n.id);
  if (opening && node && !box.dataset.moved) {
    const r = node.getBoundingClientRect();
    const w = box.offsetWidth,
      h = box.offsetHeight;
    const x = r.right + 14 + w < innerWidth ? r.right + 14 : Math.max(8, r.left - 14 - w);
    box.style.left = x + "px";
    box.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.top - 8)) + "px";
  }
}
function fillNodePopup(n) {
  const def = nodeLook(n);
  const head = nodePopup.box.querySelector(".node-popup-head");
  nodePopup.box.style.setProperty("--color", def.color);
  nodePopup.box.style.setProperty("--tint", def.tint);
  head.querySelector(".node-icon").textContent = def.icon;
  head.querySelector("b").textContent = `${nodeTitle(n)} · ${n.name}`;
  fillNodeProps(nodePopup.body, true);
}
// After the selection or the node changed (showNode): show it, or close.
function refreshNodePopup() {
  if (!nodePopup) return;
  const n = flow.nodes.find((m) => m.id === selected);
  if (!n || selectedNodes().length > 1) return closeNodePopup();
  if (n.id !== nodePopup.id) return closeNodePopup();
  fillNodePopup(n);
}
// checked: the code was checked already (codecheck.js).
function closeNodePopup(checked) {
  const pop = nodePopup;
  nodePopup = null;
  if (pop && checked !== true && typeof codeLeft === "function") codeLeft(pop);
  pop?.box.remove();
}
$("properties").addEventListener("change", () => {
  if (nodePopup && selected === nodePopup.id) fillNodeProps(nodePopup.body, true);
});
const settings = () => ({
  board: $("board").value,
  serialPort: $("serialPort").value,
  ssid: $("ssid").value,
  password: $("password").value,
  host: $("host").value.trim() || brokerHostForBoard(),
  port: Number($("mqttPort").value),
  username: $("username").value,
  mqttPassword: $("mqttPassword").value,
  deviceId: $("deviceId").value.trim(),
  telemetry: $("telemetry").checked,
  profile: $("buildProfile").value,
  ota: $("ota").checked && !$("ota").disabled, // off on boards without remote update
  otaVia: $("otaVia").value, // "mqtt" (through the broker) or "lan" (over WiFi, same network)
  emulate: $("emulate").checked,
  usbTest: $("usbTest").checked,
  serialIo: simulateOn(), // "With Simulate" beside ↥ Upload (iopanel.js)
  network: $("netOn").checked,
  mqtt: $("mqttOn").checked,
  link: $("lanLink").value,
  ...($("lanLink").value === "ethernet"
    ? {
        eth: Object.fromEntries(
          ETH_PIN_IDS.map(([role, id]) => [role, $(id).value]),
        ),
      }
    : {}),
});
// LAN connection: WiFi, or a W5500 Ethernet module on these pins (lib/ethfw.js).
const ETH_PIN_IDS = [
  ["sck", "ethSck"],
  ["miso", "ethMiso"],
  ["mosi", "ethMosi"],
  ["cs", "ethCs"],
  ["irq", "ethIrq"],
  ["rst", "ethRst"],
];
// The Freenove ESP32-S3 CAM has no SPI defaults: its free pins (as lib/ethfw.js).
const ETH_FREENOVE = { cs: 1, irq: -1, rst: -1, sck: 47, miso: 21, mosi: 14 };
function ethDefaults() {
  const b = boards.find((x) => x.id === $("board").value);
  if (b?.eth) return { ...b.eth }; // an onboard W5500 (Waveshare ESP32-S3-ETH)
  const spi = b?.spi || {};
  return [spi.sck, spi.miso, spi.mosi, spi.ss].every(Number.isInteger)
    ? { cs: spi.ss, irq: -1, rst: -1, sck: spi.sck, miso: spi.miso, mosi: spi.mosi }
    : { ...ETH_FREENOVE };
}
function fillEthPins(force) {
  const d = ethDefaults();
  for (const [role, id] of ETH_PIN_IDS)
    if (force || $(id).value === "") $(id).value = d[role];
}
function lanLinkState() {
  const eth = $("lanLink").value === "ethernet";
  const b = boards.find((x) => x.id === $("board").value);
  // Ethernet: ESP32 family boards with a radio (lib/flow.js checkSettings).
  const ok = !b || (b.family === "esp32" && b.features?.includes("wifi"));
  $("lanLink").querySelector('[value="ethernet"]').disabled = !ok;
  if (eth && !ok) $("lanLink").value = "wifi";
  const on = $("lanLink").value === "ethernet";
  if (on) fillEthPins(false);
  $("ethPins").hidden = !on;
  $("wifiFields").hidden = $("wifiSaved").hidden = on;
}
$("lanLink").addEventListener("change", () => {
  lanLinkState();
  saveSettings();
  boardCheck();
});
$("ethDefaults").onclick = () => {
  fillEthPins(true);
  saveSettings();
  boardCheck();
};
for (const [, id] of ETH_PIN_IDS)
  $(id).addEventListener("change", () => {
    saveSettings();
    boardCheck();
  });
// The board can use the PC's broker host unless it is loopback (which means the board itself).
// A pattern, not new URL(): some browsers do not parse the host of mqtt:// URLs.
function brokerHostForBoard() {
  const host =
    /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/?#]+)/i.exec(
      $("brokerUrl").value.trim(),
    )?.[1] || "";
  return ["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0"].includes(host)
    ? ""
    : host;
}
const broker = () => ({
  url: $("brokerUrl").value,
  username: $("username").value,
  password: $("mqttPassword").value,
});
// Non-secret settings are remembered per browser. WiFi SSID/password are saved
// on this PC in SQLite (see wifiSettings) so every browser gets them.
const REMEMBER = [
  "board",
  "serialPort",
  "host",
  "mqttPort",
  "username",
  "deviceId",
  "brokerUrl",
  "baudRate",
  "runtimeMode",
  "buildProfile",
  "lanLink",
  "otaVia",
  ...ETH_PIN_IDS.map(([, id]) => id),
  "lanHost", // the board's LAN address for Connect LAN
];
function saveSettings() {
  if (PANE) return; // a window of a pair only reads the settings (pair.js)
  try {
    const data = Object.fromEntries(REMEMBER.map((id) => [id, $(id).value]));
    data.telemetry = $("telemetry").checked;
    data.ota = $("ota").checked;
    data.emulate = $("emulate").checked;
    data.usbTest = $("usbTest").checked;
    data.netOn = $("netOn").checked;
    data.mqttOn = $("mqttOn").checked;
    localStorage.setItem("microflow.settings", JSON.stringify(data));
  } catch {}
}
function restoreSettings() {
  let data = {};
  try {
    data = JSON.parse(localStorage.getItem("microflow.settings") || "{}");
  } catch {}
  for (const id of REMEMBER)
    if (typeof data[id] === "string" && data[id]) $(id).value = data[id];
  if (!$("board").value) $("board").value = boards[0]?.id;
  if (typeof data.telemetry === "boolean")
    $("telemetry").checked = data.telemetry;
  // Remote update starts off; settings saved before its "via" choice existed (when it
  // was on by default) start off once too.
  $("ota").checked = typeof data.ota === "boolean" && data.otaVia !== undefined ? data.ota : false;
  otaChoiceState();
  if (typeof data.emulate === "boolean") $("emulate").checked = data.emulate;
  if (typeof data.usbTest === "boolean") $("usbTest").checked = data.usbTest;
  if (typeof data.netOn === "boolean") $("netOn").checked = data.netOn;
  if (typeof data.mqttOn === "boolean") $("mqttOn").checked = data.mqttOn;
  mqttOptionState();
  lanLinkState();
  $("telemetry").disabled = $("emulate").disabled =
    $("buildProfile").value === "release";
}
let wifiTimer;
function saveWifi() {
  clearTimeout(wifiTimer);
  wifiTimer = setTimeout(
    () =>
      api(
        "settings",
        { ssid: $("ssid").value, password: $("password").value },
        "PUT",
      )
        .then(
          () =>
            ($("wifiState").textContent = $("ssid").value
              ? "Saved on this PC"
              : ""),
        )
        .catch((e) => toast(e.message)),
    400,
  );
}
async function restoreWifi() {
  const saved = await api("settings");
  $("ssid").value = saved.ssid || "";
  $("password").value = saved.password || "";
  $("wifiState").textContent = saved.ssid ? "Saved on this PC" : "";
}
$("ssid").addEventListener("input", saveWifi);
$("password").addEventListener("input", saveWifi);
$("forgetWifi").onclick = () => {
  $("ssid").value = "";
  $("password").value = "";
  saveWifi();
  toast("Saved WiFi credentials removed");
};
// Debounced board/pin check shown under the chip card.
let checkTimer;
function boardCheck() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    const box = $("boardCheck");
    try {
      const { errors, warnings, prog } = await api("analyze", {
        flow: chipFlow(),
        board: $("board").value,
      });
      progWanted = prog || null; // the board's program is compared with it (iopanel.js)
      if (typeof testWin !== "undefined") for (const p of testWin.panes) p.showBlink?.();
      ioModeShow();
      box.replaceChildren(
        ...errors.map((m) => el("div", "check-error", "✗ " + m)),
        ...warnings.map((m) => el("div", "check-warning", "! " + m)),
      );
      if (!errors.length && !warnings.length)
        box.append(el("div", "check-ok", "✓ Pins valid for this board"));
    } catch (e) {
      box.replaceChildren(el("div", "check-error", "✗ " + e.message));
    }
  }, 300);
}
let consolePaused = false;
let pendingSerialLog = null,
  serialLogTimer = null;
function discardPendingSerialLog() {
  clearTimeout(serialLogTimer);
  serialLogTimer = null;
  pendingSerialLog = null;
}
function setConsolePaused(paused) {
  consolePaused = paused;
  if (paused) discardPendingSerialLog();
  $("consoleState").textContent = paused ? "PAUSED" : "LIVE";
  $("pauseLog").textContent = paused ? "Resume" : "Pause";
  $("pauseLog").setAttribute("aria-pressed", String(paused));
}
function log(event) {
  if (typeof speechEvent === "function") speechEvent(event); // Speak (speech.js)
  if (typeof servoEvent === "function") servoEvent(event); // servo arms (servoview.js)
  if (typeof statusEvent === "function") statusEvent(event); // Status display (statusview.js)
  if (event.kind === "serial-status") {
    localSerialConnected = !!event.connected;
    localSerialPath = event.path || null;
    if ($("serialTransport").value === "local")
      updateSerialUI(localSerialConnected, event.message);
    // The chip's pane shows the server's port too.
    else if (typeof testWin !== "undefined") for (const p of testWin.panes) p.showConnect?.();
  }
  if (event.kind === "trace") {
    // Nodes inside a custom node ("<box>__<inner>") show on their box.
    event = { ...event, message: String(event.message).split("__")[0] };
    // The last value each box handled, under its name (cleared when stopped). One
    // output of a box with several (Counter, `port`) leaves its count shown.
    if (event.payload !== undefined && event.port === undefined) {
      nodeValues.set(event.message, String(event.payload).slice(0, 60));
      ioValue(event.message, event.payload); // iopanel.js
      const v = document.querySelector(
        `#node-${CSS.escape(event.message)} .node-value`,
      );
      if (v) v.textContent = nodeValues.get(event.message);
    }
    if (consolePaused) return;
    const node = $("node-" + event.message);
    node?.classList.add("flash");
    setTimeout(() => node?.classList.remove("flash"), 250);
    return;
  }
  if (event.kind === "status" && !emuActive) {
    $("runtimeStatus").textContent = event.message;
    $("connectionDot").style.background = event.connected
      ? "#68a35e"
      : "#a5b0a4";
    // Stopped, or replaced by a new run ("Restarting": the new run's status
    // brings the virtual pins, so they stay).
    if (event.message === "Runtime stopped" || event.message === "Restarting") {
      nodeValues.clear();
      for (const v of document.querySelectorAll(".node-value"))
        v.textContent = "";
      timerStates.clear(); // timers start idle next time
      for (const box of document.querySelectorAll(".timer-ind"))
        showTimerState(box, "idle");
    }
    if (event.message === "Runtime stopped") showSimPins(null);
  }
  if (event.kind === "gpio") updateSimPin(event.pin, event.value);
  // Camera pictures: from the simulator ("camera") or a board's debug build.
  if (
    (event.kind === "camera" || event.kind === "debug") &&
    flow.nodes.some((n) => n.id === event.node && n.type === "camera")
  )
    stillTaken(event.node, event.payload);
  // Counter: the count (and which output pulsed) on its box.
  if (
    event.kind === "indicator" &&
    flow.nodes.some((n) => n.id === event.node && n.type === "counter")
  ) {
    const text = String(event.message).replace(/^[^:]*: /, "");
    nodeValues.set(event.node, text.slice(0, 60));
    const v = document.querySelector(`#node-${CSS.escape(event.node)} .node-value`);
    if (v) v.textContent = nodeValues.get(event.node);
    const box = $("node-" + event.node);
    box?.classList.add("flash");
    setTimeout(() => box?.classList.remove("flash"), 250);
  } else if (event.kind === "indicator" && event.node)
    timerEvent(event.node, event.state);
  if (
    event.kind === "debug" &&
    flow.nodes.some((n) => n.id === event.node && n.type === "timer")
  ) {
    const state = timerStateOf(String(event.payload));
    if (state) timerEvent(event.node, state);
  }
  // Scope samples: from the simulator, or from a board's debug topic.
  if (
    (event.kind === "scope" || event.kind === "debug") &&
    flow.nodes.some((n) => n.id === event.node && n.type === "test-scope")
  )
    scopeSample(event.node, event.payload);
  if (
    event.kind === "screen" &&
    flow.nodes.some((n) => n.id === event.node && n.type === "test-screen")
  )
    screenEvent(event.node, event.payload);
  if (event.kind === "display") updateSimLcd(event);
  if (event.kind === "device") {
    devicesChanged();
    refreshDeviceIps();
  }
  // Heartbeats only refresh the device list; they would flood the console.
  if (event.step) activeVerify?.update(event.index, event.step);
  // Compile / upload progress: the bar at the top, and the upload window's bar.
  if (event.kind === "progress") {
    if (stopJob?.usb && event.action === "upload" && event.stage === "upload" && stopJob.phase === "before") stopJob.set("write"); // stopupload.js
    // One bar for one job: an upload in 🧪 Test shows there, not in the editor behind it too.
    const own = $("compile").disabled || $("upload").disabled;
    const behind = (typeof PANE !== "undefined" && PANE) || /\bdock-(test|both)\b/.test(document.body.className);
    if (own || !behind || ($("buildBar") && !$("buildBar").hidden)) buildBar(event);
    otaView?.update(event.pct);
    // A browser upload goes on after its compile: its next step shows at once (webflash.js).
    if (event.done && event.ok && event.action === "compile" && typeof uploadCompiled === "function") uploadCompiled();
  }
  // Incoming serial text: status replies (MF:{…}) go to the chip status card, the
  // rest to the console. Runs while paused too, so the card keeps updating.
  if (event.kind === "serial" && event.payload && event.message.includes("←")) {
    // The server's port while the chip on screen uses Web Serial: another chip's board.
    const web = event.message === "Web Serial ←";
    if (!web && browserSerial.port && $("serialTransport").value === "browser")
      return void (typeof testWinText === "function" && testWinText(localSerialChip(), event.payload));
    // 🔍 Test serial port (serialtest.js) sees the text as it came.
    if (typeof serialRawTap === "function") serialRawTap(event.payload);
    // Camera pictures sent over USB (usbpics.js) come out first, then status lines.
    if (typeof usbPictures !== "undefined") event = { ...event, payload: usbPictures.feed(event.payload) };
    event = { ...event, payload: chipParser.feed(event.payload) };
    if (event.payload) termSerial(event.payload); // mirror into the terminal (panels.js)
    if (event.payload) emuSerialText(event.payload); // replies awaited by emulate.js
    if (event.payload && typeof serialMonText === "function") serialMonText(event.payload); // serial monitor (serialmon.js)
    if (event.payload && typeof testWinText === "function")
      testWinText(web ? browserSerial.chipId : localSerialChip(), event.payload); // the chip's pane
    if (!event.payload) return;
  }
  if (event.quiet || consolePaused) return;
  // The serial monitor (serialmon.js) shows the board's text itself while it is open.
  if (
    event.kind === "serial" &&
    event.message.includes("←") &&
    typeof serialMonRunning === "function" &&
    serialMonRunning()
  )
    return;
  if (event.kind === "serial" && event.payload !== undefined) {
    pendingSerialLog = {
      ...event,
      payload: ((pendingSerialLog?.payload || "") + event.payload).slice(-8192),
    };
    if (!serialLogTimer)
      serialLogTimer = setTimeout(() => {
        const pending = pendingSerialLog;
        discardPendingSerialLog();
        if (!consolePaused && pending) appendLogRow(pending);
      }, 100);
    return;
  }
  appendLogRow(event);
}
function appendLogRow(event) {
  const row = el("div", "log-row " + event.kind);
  row.dataset.channel = UPLOAD_KINDS.has(event.kind)
    ? "upload"
    : event.kind === "error" || event.kind === "warning"
      ? consoleChannel
      : "sim";
  row.append(
    el("time", "", new Date(event.time).toLocaleTimeString()),
    el(
      "span",
      "",
      event.message +
        (event.payload !== undefined ? " · " + event.payload : ""),
    ),
  );
  const box = $("log");
  const follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  box.append(row);
  while (box.querySelectorAll(".log-row").length > LOG_KEEP) box.querySelector(".log-row").remove();
  if (follow) box.scrollTop = box.scrollHeight;
}
const LOG_KEEP = 300; // rows in the console
const serverEvents = new EventSource("/api/events");
serverEvents.onmessage = (e) => {
  const event = JSON.parse(e.data);
  if (PANE && !paneHears(event)) return; // about the other board (onechip.js)
  if (autoHears(event)) return; // 🧪 Auto test: about the partner's board (autorun.js)
  if (PANE) window.paneEvent?.(event);
  log(event);
};
// Reconnected (the server restarted, or the PC slept): the "Serial disconnected" it
// sent meanwhile was missed, so ask for the port's state again.
let eventsOpened = false;
// A guest's simulator is in the browser and says it here (guestsim.js).
if (typeof guestSimHear === "function") guestSimHear((data) => serverEvents.onmessage({ data }));
serverEvents.onopen = () => {
  if (eventsOpened && typeof syncSerialStatus === "function") syncSerialStatus();
  eventsOpened = true;
};
// Monospaced code box. Tab indents instead of leaving the box. lang: "cpp" (with line
// numbers), "html", or none (a Message box).
function codeBox(text, maxRows, lang) {
  const box = el("textarea", "code");
  box.value = text;
  box.rows = Math.min(maxRows, Math.max(3, text.split("\n").length + 1));
  box.spellcheck = false;
  box.wrap = "off";
  box.onkeydown = (event) => {
    if (event.key !== "Tab" || event.shiftKey) return;
    event.preventDefault();
    box.setRangeText("  ", box.selectionStart, box.selectionEnd, "end");
    box.dispatchEvent(new Event("input"));
  };
  commentColours(box, lang);
  return box;
}
// C/C++ comments in green: the text box's own text is transparent over a copy of it
// with the comments coloured (box.wrapper holds both; put it on the page in place of
// the box). Typing, selecting and copying stay the text box's own.
// C++ keywords and type names (blue), with Microflow's own "shared".
const CODE_KEYWORDS = new Set(
  (
    "bool char short int long float double void signed unsigned auto const constexpr static " +
    "volatile extern inline struct class union enum typedef typename template namespace using " +
    "public private protected virtual operator this new delete sizeof if else for while do " +
    "switch case default break continue return goto true false nullptr NULL " +
    "String byte boolean size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t " +
    "sensor_t camera_fb_t CameraBmp shared"
  ).split(" "),
);
// JavaScript keywords (blue) in a Web page's <script>.
const JS_KEYWORDS = new Set(
  (
    "async await break case catch class const continue debugger default delete do else export " +
    "extends false finally for function if import in instanceof let new null of return static " +
    "super switch this throw true try typeof undefined var void while with yield"
  ).split(" "),
);
const escCode = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const codeSpan = (kind, s) => `<span class="code-${kind}">${escCode(s)}</span>`;
function codeHtml(text, keywords = CODE_KEYWORDS) {
  const esc = escCode;
  let out = "";
  let i = 0;
  // Comments, strings / characters (so "//" inside quotes is not a comment), and
  // words (keywords in blue). JavaScript also has `template strings`.
  const re = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?|\b[A-Za-z_$][\w$]*\b/g;
  for (let m; (m = re.exec(text)); ) {
    out += esc(text.slice(i, m.index));
    const t = m[0];
    out +=
      t[0] === "/"
        ? `<span class="code-comment">${esc(t)}</span>`
        : keywords.has(t)
          ? `<span class="code-keyword">${t}</span>`
          : esc(t);
    i = m.index + t.length;
  }
  return out + esc(text.slice(i));
}
// CSS in a <style>: comments green, property names blue.
function cssHtml(text) {
  let out = "";
  let i = 0;
  const re = /\/\*[\s\S]*?(?:\*\/|$)|(?<=[{;]\s*)-{0,2}[A-Za-z][\w-]*(?=\s*:)/g;
  for (let m; (m = re.exec(text)); ) {
    out += escCode(text.slice(i, m.index));
    out += codeSpan(m[0][0] === "/" ? "comment" : "keyword", m[0]);
    i = m.index + m[0].length;
  }
  return out + escCode(text.slice(i));
}
// A tag's attributes: names brown, "values" red.
function attrsHtml(text) {
  let out = "";
  let i = 0;
  const re = /"[^"]*"?|'[^']*'?|[A-Za-z_:@][\w:.-]*/g;
  for (let m; (m = re.exec(text)); ) {
    out += escCode(text.slice(i, m.index));
    out += codeSpan(/^["']/.test(m[0]) ? "string" : "attr", m[0]);
    i = m.index + m[0].length;
  }
  return out + escCode(text.slice(i));
}
// HTML (Web page node): <!-- comments --> green, tag names blue, attributes, and
// the <script> / <style> inside coloured as JavaScript / CSS.
function markupHtml(text) {
  let out = "";
  let i = 0;
  const re = /<!--[\s\S]*?(?:-->|$)|<!?\/?[A-Za-z][\w:-]*/g;
  for (let m; (m = re.exec(text)); ) {
    out += escCode(text.slice(i, m.index));
    const t = m[0];
    if (t.startsWith("<!--")) {
      out += codeSpan("comment", t);
      i = m.index + t.length;
      continue;
    }
    // The tag's end: the first > outside quotes.
    let end = m.index + t.length;
    for (let q = ""; end < text.length; end++) {
      const c = text[end];
      if (q) q = c === q ? "" : q;
      else if (c === '"' || c === "'") q = c;
      else if (c === ">") {
        end++;
        break;
      }
    }
    const lead = t.match(/^<!?\/?/)[0];
    out += escCode(lead) + codeSpan("tag", t.slice(lead.length)) + attrsHtml(text.slice(m.index + t.length, end));
    i = end;
    // Script and style content up to their closing tag.
    const name = t.slice(lead.length).toLowerCase();
    if (lead === "<" && (name === "script" || name === "style")) {
      const close = text.toLowerCase().indexOf("</" + name, i);
      const stop = close < 0 ? text.length : close;
      const inner = text.slice(i, stop);
      out += name === "script" ? codeHtml(inner, JS_KEYWORDS) : cssHtml(inner);
      i = stop;
    }
    re.lastIndex = i;
  }
  return out + escCode(text.slice(i));
}
function commentColours(box, lang) {
  const wrap = el("div", "code-wrap");
  const view = el("pre", "code-view");
  view.setAttribute("aria-hidden", "true");
  wrap.append(view, box);
  box.wrapper = wrap;
  // Line numbers, left of the text: the ones the checks and the compiler name.
  const gutter = lang === "cpp" ? el("pre", "code-lines") : null;
  if (gutter) {
    gutter.setAttribute("aria-hidden", "true");
    wrap.append(gutter);
    new ResizeObserver(() => sync()).observe(box); // (not over its scroll bar)
  }
  let numbered = 0;
  const number = () => {
    const count = box.value.split("\n").length;
    if (!gutter || count === numbered) return;
    numbered = count;
    gutter.textContent = Array.from({ length: count }, (_, k) => k + 1).join("\n") + "\n";
    const digits = Math.max(2, String(count).length);
    gutter.style.width = `calc(${digits}ch + 13px)`;
    box.style.paddingLeft = view.style.paddingLeft = `calc(${digits}ch + 21px)`;
  };
  const sync = () => {
    if (gutter) {
      gutter.style.height = box.clientHeight + "px";
      gutter.scrollTop = box.scrollTop;
    }
    view.scrollTop = box.scrollTop;
    view.scrollLeft = box.scrollLeft;
  };
  const paint = () => {
    number();
    view.innerHTML =
      (lang === "html" ? markupHtml(box.value) : codeHtml(box.value)) + "\n"; // the last line can be empty
    sync();
  };
  // The copy takes the text box's look (fonts and padding differ between pages).
  const fit = () => {
    const s = getComputedStyle(box);
    for (const k of ["font", "lineHeight", "letterSpacing", "tabSize", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderRadius"])
      view.style[k] = s[k];
    if (gutter)
      for (const k of ["font", "lineHeight", "paddingTop", "paddingBottom"]) gutter.style[k] = s[k];
    wrap.style.marginTop = s.marginTop;
  };
  box.addEventListener("input", paint);
  box.addEventListener("scroll", sync);
  box.repaint = paint;
  // After the caller has filled it in and put it on the page.
  requestAnimationFrame(() => {
    fit();
    paint();
  });
}
// The variables a C/C++ node's connected inputs give its code.
function codeInputs(n) {
  const red = languageOf() === "nodered";
  const inputs = flow.edges
    .filter((e) => e.to === n.id)
    .map((e) => flow.nodes.find((m) => m.id === e.from))
    .filter(Boolean)
    .map((m) => `${varTypeOf(m)} ${m.name}`);
  // Nodes wired from this one: written by name (LED = 1; sends to LED only).
  const outputs = [
    ...new Set(flow.edges.filter((e) => e.from === n.id).map((e) => e.to)),
  ]
    .map((id) => flow.nodes.find((m) => m.id === id))
    .filter(Boolean)
    .map((m) => m.name);
  return el(
    "p",
    "muted code-inputs",
    (inputs.length
      ? `Inputs in your code: ${inputs.join(", ")} (latest ${red ? "msg.payload" : "value"} of each). \`from\` names the input that sent \`value\`.`
      : "Connect nodes to this one: each becomes a typed variable in the code, named as shown on its box (e.g. bool SW1, int ADC34).") +
      (outputs.length
        ? ` Outputs you can write: ${outputs.join(", ")}, e.g. ${outputs[0]} = 1; sends 1 to ${outputs[0]} only (send(x) sends to all).`
        : " Wire this node to output nodes to write them by name, e.g. LED = 1;.") +
      (red
        ? ' Node-RED language: value = msg.payload, msg = the whole message (jsonText(msg, "topic")), send(x) sends msg with payload x, sendMsg(Json().add("payload", 1).add("topic", "t")) sends a whole message.'
        : ""),
  );
}
// ── C/C++ template from the wires ──
// A starting point for a C/C++ node: the inputs as typed variables, the outputs
// written by name, and each output set from an input (FLAP = TEMP;). Pins are set
// up by their parts, so the code needs no pinMode().
const CODE_TEMPLATE_MARK = "// Template from this node's wires";
const CODE_TEMPLATE_SETUP = "// Runs once at boot."; // in templates made earlier; now setup() is left out
// pass: the outputs get the inputs, so that it does something at once (a template chosen
// by hand); else those lines are examples only, and nothing moves before there is code.
function codeTemplate(n, pass = true) {
  const unique = (list) => [...new Map(list.map((m) => [m.id, m])).values()];
  const ins = unique(upstreamOf(n));
  // A node wired both in and out (a phone page) is an input here: its name holds
  // its latest value, and send() reaches it (as in the firmware, lib/nodes.js).
  const outs = unique(
    flow.edges
      .filter((e) => e.from === n.id)
      .map((e) => flow.nodes.find((m) => m.id === e.to))
      .filter((m) => m && !ins.some((x) => x.id === m.id)),
  );
  const what = (m) => templateNote(`${m.label} · ${summary(m)}`);
  const width = Math.max(0, ...ins.map((m) => `${varTypeOf(m)} ${m.name}`.length), ...outs.map((m) => m.name.length));
  const pad = (s) => s.padEnd(width);
  const vars = [
    `${CODE_TEMPLATE_MARK} (it follows them until you edit the code).`,
    ins.length
      ? "// Inputs: each holds the latest value its node sent."
      : "// No inputs yet: wire nodes into this one and each becomes a variable here.",
    ...ins.map((m) => `//   ${pad(`${varTypeOf(m)} ${m.name}`)}  ← ${what(m)}`),
    outs.length
      ? `// Outputs: assigning one sends to that node only, e.g. ${outs[0].name} = 1;`
      : "// No outputs yet: wire this node to others (an LED's pin box, Debug …) to write them by name.",
    ...outs.map((m) => `//   ${pad(m.name)}  → ${what(m)}`),
    "// Pins are set up by their parts (Peripheral devices): no pinMode() needed.",
  ].join("\n");
  // A pin's value: only a new one counts. A button on screen, a message or text that comes
  // in again is a new event, although it is the same: those run each time.
  const trigger = ins.every((m) => m.type === "pin-in" && m.config.signal !== "rx") ? "change" : "message";
  const message = [
    `// Runs ${trigger === "change" ? "when an input has a new value" : "each time an input sends a value"}; \`from\` names that input.`,
    ...(pass || !outs.length ? [] : ["// Nothing yet: ⚙ Gen code writes it, or write it yourself. For example:"]),
    ...outs.map((o, k) => `${pass ? "" : "// "}${o.name} = ${ins.length ? ins[k % ins.length].name : "value"};`),
  ].join("\n");
  return { vars, setup: "", message, loop: "", error: "", trigger };
}
// Is the code still the default or a template (so a new template may replace it)?
function codeUntouched(n) {
  const c = n.config;
  const def = catalog.arduino.fields;
  const fresh = def.every((f) => (c[f.key] ?? f.default) === f.default);
  const generated =
    String(c.vars || "").startsWith(CODE_TEMPLATE_MARK) &&
    ["", CODE_TEMPLATE_SETUP].includes(c.setup || "") &&
    !(c.error || "").trim() &&
    !(c.loop || "").trim() &&
    String(c.message || "")
      .split("\n")
      .every((line) => line.startsWith("//") || /^\w+ = \w+;$/.test(line.trim()) || !line.trim());
  return fresh || generated;
}
// After a wire to or from a C/C++ node: refresh its template while untouched.
function autoCodeTemplate(...nodes) {
  for (const n of nodes)
    if (n?.type === "arduino" && !followTemplate(n) && codeUntouched(n)) {
      // (a template that passes values on, from before or chosen, goes on doing so)
      const made = String(n.config.vars || "").startsWith(CODE_TEMPLATE_MARK);
      Object.assign(n.config, codeTemplate(n, made && /^\w+ = \w+;$/m.test(n.config.message || "")));
    }
}
// After wires were removed: the C/C++ nodes at their ends follow (templates only: the
// starter code stays). before: the wires as they were.
function wiresRemoved(before) {
  const kept = new Set(flow.edges);
  const ends = new Set(before.filter((e) => !kept.has(e)).flatMap((e) => [e.from, e.to]));
  for (const n of flow.nodes)
    if (ends.has(n.id) && n.type === "arduino" && !followTemplate(n) && String(n.config.vars || "").startsWith(CODE_TEMPLATE_MARK))
      autoCodeTemplate(n);
}
// More templates and the template chooser: codetemplates.js.

// ── The C/C++ pop-up: the node's code as one program page ──
// At the top, the wired inputs and outputs, declared from the wires (made again
// each time, not stored); then the node's own variables, loop() and, when they have
// code, setup(), onChange() (or onMessage()) and onError() (its sections; typing one adds it). Typing splits the page back
// into the sections; a C syntax check below shows only when something is wrong.
// onMessage() and onChange() are one section; which of the two is n.config.trigger.
const CODE_FUNCS = { setup: "setup", loop: "loop", onMessage: "message", onChange: "message", onError: "error" };
function codeWires(n) {
  const unique = (list) => [...new Map(list.map((m) => [m.id, m])).values()];
  const ins = unique(upstreamOf(n));
  // A node wired both in and out (a phone page) is an input here: its name holds
  // its latest value, and send() reaches it (as in the firmware, lib/nodes.js).
  const outs = unique(
    flow.edges
      .filter((e) => e.from === n.id)
      .map((e) => flow.nodes.find((m) => m.id === e.to))
      .filter((m) => m && !ins.some((x) => x.id === m.id)),
  );
  return { ins, outs };
}
// An Output (MfOut in the firmware, lib/flow.js) is write-only: assigning it
// sends the value to that node, so each one shows the ways to assign it, one per
// comment line (parseCodePage drops these lines again, like the declarations).
// A screen output also gets the screen's own calls (clear, colour, text), drawn
// straight on the screen object the firmware makes for it: { usage, run(text) }
// or null. usage: reference lines; run: lines that draw `text`, for loop().
//   Display node (built-in LCD/OLED, lib/displayfw.js): the words in its text (lcdtext.js).
//   Output pin on an I2C display part (lib/devices.js): mfOled<addr> (Adafruit
//   SSD1306) or mfLcd<addr> (LiquidCrystal I2C), one per I2C address.
const codeWords = (name) => [
  `//   ${name} = "one\\ntwo";              /* \\n = Enter: the next line */`,
  `//   ${name} = "{row 1}{left 40}hello"; /* row 0 = top; pixels from the left (a character LCD: letters) */`,
  `//   ${name} = "{yellow}{large}hello";  /* white green yellow cyan orange red magenta blue; small medium large */`,
  `//   ${name} = "{clear}hello";          /* empties the whole screen first */`,
  `//   ${name} = String("Temp ") + x;     /* with a variable: String( ) around the first text */`,
];
function codeScreen(m) {
  if (m.type === "display") return { run: (t) => [`${m.name} = String("{clear}{yellow}") + ${t};`] };
  const part = m.type === "pin-out" ? pinNodeSignal(m)?.part : null;
  if (isSpiDisplay(part)) {
    const s = `mfTft${part.pins.dc}`;
    return {
      usage: [
        `//   ${s}.fillScreen(0);                 /* clears the whole screen */`,
        `//   ${s}.setTextColor(0xF800);          /* 0xFFFF white, 0xF800 red, 0x07E0 green, 0x001F blue */`,
        `//   ${s}.setTextSize(2);                /* 1-5 */`,
        `//   ${s}.setCursor(0, 40);              /* x, y in pixels */`,
        `//   ${s}.print("hello");`,
        `//   ${s}.fillRect(0, 80, 60, 20, 0x07E0); /* x, y, width, height, colour */`,
      ],
      run: (t) => [`${s}.fillScreen(0);`, `${s}.setTextColor(0xFFFF);`, `${s}.setTextSize(2);`, `${s}.setCursor(0, 0);`, `${s}.print(${t});`],
    };
  }
  if (part?.type !== "i2cdisplay") return null;
  const c = part.config || {};
  const oled = String(c.screen || "oled64").startsWith("oled");
  const addr = c.addr && c.addr !== "auto" ? c.addr : oled ? "0x3C" : "0x27";
  const s = `${oled ? "mfOled" : "mfLcd"}${addr.slice(2)}`;
  return oled
    ? {
        usage: [
          `//   ${s}.clearDisplay();                /* clears the whole screen */`,
          `//   ${s}.setTextColor(SSD1306_WHITE);   /* or SSD1306_BLACK, SSD1306_INVERSE (one-colour OLED) */`,
          `//   ${s}.setTextSize(2);                /* 1-4 */`,
          `//   ${s}.setCursor(0, 16);              /* x, y in pixels */`,
          `//   ${s}.print("hello");`,
          `//   ${s}.display();                     /* shows what was drawn */`,
          `/*   only once mfOledOk${addr.slice(2)} is true (the screen has started) */`,
        ],
        run: (t) => [
          `if (mfOledOk${addr.slice(2)}) {`,
          `  ${s}.clearDisplay();`,
          `  ${s}.setTextColor(SSD1306_WHITE);`,
          `  ${s}.setTextSize(2);`,
          `  ${s}.setCursor(0, 0);`,
          `  ${s}.print(${t});`,
          `  ${s}.display();`,
          "}",
        ],
      }
    : {
        usage: [
          `//   ${s}.clear();                       /* clears the whole screen */`,
          `//   ${s}.setCursor(0, 1);               /* column, row */`,
          `//   ${s}.print("hello");`,
          `//   ${s}.backlight();                   /* or noBacklight(); a character LCD has no colours */`,
        ],
        run: (t) => [`${s}.clear();`, `${s}.setCursor(0, 0);`, `${s}.print(${t});`],
      };
}
// What a wired output is, shown on the page as its class (Stepper STEPPER;) with
// what assigning it does: { cls, sample, usage }. The page's declarations are not
// compiled (the firmware declares each one as an MfOut), so the class is a name
// for the reader: every output is written by assigning it.
//   Output pin: the part it uses and its signal; Output device / Peripheral: their
//   device and input setting.
const CODE_STEPPER = {
  angle: ["90", "turns by 90° (− turns back)"],
  angleTo: ["90", "goes to 90°"],
  distance: ["10", "moves by 10 mm (− moves back)"],
  distanceTo: ["10", "goes to 10 mm"],
  steps: ["200", "moves by 200 steps (− moves back)"],
  position: ["200", "goes to step position 200"],
  rpm: ["30", "runs at 30 RPM (− reverses, 0 stops)"],
};
const CODE_SERVO = {
  angle: ["90", "goes to 90°"],
  percent: ["50", "goes to 50 % of its range"],
  us: ["1500", "sends a 1500 µs pulse (the middle)"],
  speed: ["50", "turns at 50 % speed (− reverses, 0 stops)"],
};
function codeDevice(m) {
  const c = m.config || {};
  let kind = null;
  let signal = null;
  if (m.type === "pin-out") {
    const x = pinNodeSignal(m);
    kind = x?.part.type;
    signal = x?.sig.key;
    if (signal === "on" && c.mode === "pulse") signal = "pulse";
  } else if (m.type === "output-device" || m.type === "peripheral") {
    kind = m.type === "peripheral" ? c.kind : c.device;
    signal = kind === "servo" ? c.servoIn || "angle" : c.input || "angle";
  } else if (m.type === "display") kind = "i2cdisplay";
  else if (m.type === "digital-write") kind = "pin";
  else if (m.type === "pwm-write") [kind, signal] = ["pin", "brightness"];
  else if (m.type === "pulse") [kind, signal] = ["pin", "pulse"];
  const o = m.name;
  // The page's two kinds of comment: // in front of code (remove it to run the
  // line), /* */ around text (it stays a description).
  const say = (value, what) => `//   ${`${o} = ${value};`.padEnd(o.length + 16)} /* ${what} */`;
  // Camera node (lib/camerafw.js): a still picture on each off → on of its input.
  if (m.type === "camera")
    return {
      cls: "Camera",
      sample: "1",
      run: `${o} = 0; ${o} = 1; /* a still picture */`, // in loop() (see codeExamples)
      // No list of its own: the shutter and the settings are one sensor block in setup().
      usage: [
        ...codeCameraSetup(c),
        `/*   the picture stays in memory; where it is goes to what is wired after the Camera */`,
        "/*   still pictures; for motion use an Image sensor instead (one camera: not both) */",
      ],
    };
  if (kind === "stepper") {
    const [v, what] = CODE_STEPPER[signal] || CODE_STEPPER.angle;
    return {
      cls: "Stepper",
      sample: v,
      usage: [
        say(v, what),
        say('"stop"', "slows down and stops"),
        say('"zero"', "the present position becomes 0"),
        `/*   when a move is done ${o} sends its position on to the nodes wired after it */`,
      ],
    };
  }
  if (kind === "servo") {
    const [v, what] = CODE_SERVO[signal] || CODE_SERVO.angle;
    return { cls: "Servo", sample: v, usage: [say(v, what)] };
  }
  if (kind === "i2cdisplay" || isSpiDisplay({ type: kind })) {
    const screen = codeScreen(m);
    return {
      cls: "Screen",
      sample: '"ready"',
      usage: [
        say('"hello"', "writes hello on its own line"),
        say("42.5", "numbers are written as text"),
        ...(screen
          ? ["/*   where and how, inside the text (more in ⚙ Screen setup): */", ...codeWords(m.name), ...(screen.usage ? ["/*   or draw anywhere with the display's own functions, in loop(): */", ...screen.usage] : [])]
          : []),
      ],
    };
  }
  if (kind === "uart") {
    const end = { lf: "\\n", crlf: "\\r\\n", cr: "\\r", none: "no line ending" }[
      pinNodeSignal(m)?.part.config?.ending || "lf"
    ];
    return {
      cls: "SerialPort",
      sample: '"hello"',
      usage: [
        say('"hello"', `sends hello, then ${end}`),
        say("42.5", "numbers are sent as text"),
        say('Json().add("t", 1)', 'sends {"t":1}'),
      ],
    };
  }
  if (kind === "rgbled")
    return {
      cls: "RgbLed",
      sample: '"red"',
      usage: [
        say('"red"', "every LED red (also green, blue, white, yellow, cyan, magenta, orange, purple, pink, off)"),
        say('"#ff8000"', "a colour as #rrggbb (or \"255,128,0\")"),
        say('"3:blue"', "only LED 3 (0 = the first) blue"),
        say('Json().add("r", 255).add("g", 0).add("b", 0).add("brightness", 80)', "red at brightness 80 of 255"),
        say('"off"', "dark"),
      ],
    };
  if (["led", "relay", "buzzer", "pin", "gpio-out"].includes(kind)) {
    const cls = { led: "Led", relay: "Relay", buzzer: "Buzzer", pin: "Pin", "gpio-out": "Gpio" }[kind];
    if (signal === "brightness")
      return { cls, sample: "128", usage: [say("128", "brightness / duty 0-255 (0 = off)")] };
    if (signal === "pulse")
      return { cls, sample: "1", usage: [say("1", "starts a pulse (it ends by itself)")] };
    return {
      cls,
      sample: "1",
      usage: [say("1", "on"), say("0", "off"), say("true", "on (false = off)")],
    };
  }
  return {
    cls: "Output",
    sample: "1",
    usage: [
      say("1", "sends 1"),
      say("42.5", "sends 42.5"),
      say("true", "sends 1 (false sends 0)"),
      say('"hello"', "sends text"),
      say('Json().add("t", 1)', "sends JSON"),
    ],
  };
}
function codeOutputUsage(m) {
  const d = codeDevice(m);
  const a = /^[AEIOU]/.test(d.cls) ? "an" : "a";
  if (m.type === "camera") return [`/* ${m.name} is the Camera: */`, ...d.usage];
  return [`/* ${m.name} is ${a} ${d.cls} output, written by assigning it: */`, ...d.usage];
}
// A camera's set-up (its node's Properties) and the esp32-camera calls that change
// it while the program runs: the camera starts in its own setup (which may come
// after the C/C++ node's), so esp_camera_sensor_get() is NULL until then. A restart
// of the camera (the live video page, Auto stepping down a size) puts the
// Properties back.
const CODE_WB = { auto: 0, sunny: 1, cloudy: 2, office: 3, home: 4 };
function codeCameraSetup(c) {
  const lv = (k) => Number(c[k] ?? 0);
  const sensor = c.sensor || "ov2640";
  const sensors = catalog.camera?.fields.find((f) => f.key === "sensor")?.options || {};
  return [
    "/*   image sensor: choose the one on the camera module in its Properties */",
    ...Object.entries(sensors).map(([k, label]) => `/*     [${k === sensor ? "x" : " "}] ${label} */`),
    "/*   set up in its Properties (the camera starts with these): */",
    `/*     resolution ${c.size || "auto"} · ${c.color === "gray" ? "grey" : "colour"} · live video ${c.live || "VGA"} */`,
    `/*     brightness ${lv("brightness")} · contrast ${lv("contrast")} · saturation ${lv("saturation")} · white balance ${c.whiteBalance || "auto"} · mirror ${c.mirror || "no"} · flip ${c.flip || "no"} */`,
    "/*   shutter and settings from the code: the sensor_t* s block in setup() below */",
    "/*   the latest picture as a BMP file in memory (24-bit colour), in any C/C++ node: */",
    "//   CameraBmp bmp;",
    "//   if (bmp.load()) {                        /* false: no picture yet, or too little memory */",
    "//     uint8_t r, g, b;",
    "//     bmp.pixel(bmp.width() / 2, bmp.height() / 2, r, g, b);   /* the middle pixel */",
    "//     int light = bmp.gray(10, 20);          /* brightness 0-255 at x 10, y 20 (0, 0 = top left) */",
    "//     const uint8_t* file = bmp.data();      /* the whole BMP file: bmp.size() bytes */",
    "//   }                                        /* freed when bmp goes out of scope */",
  ];
}
// The camera's settings changed from the code, for setup(): the C/C++ nodes set up
// after the other nodes (lib/flow.js), so the camera has started by then. Filled
// in with its Properties values, to change.
function codeCameraCode(c, name = "") {
  const lv = (k) => Number(c[k] ?? 0);
  const sensor = c.sensor || "ov2640";
  // The shutter sits with the sensor's settings: one block for the whole camera.
  const shutter = name
    ? [`  //   ${`${name} = 0; ${name} = 1;`.padEnd(34)} /* shutter: takes a still picture (each off → on) */`]
    : [];
  return [
    `  /* ${name || "The camera"}: its image sensor, set from the code (it has started already, with its Properties): */`,
    "  // sensor_t* s = esp_camera_sensor_get();",
    "  // if (s) {",
    "  /*   s->id.PID is the sensor fitted: 0x26 OV2640, 0x3660 OV3660, 0x5640 OV5640 */",
    ...shutter,
    `  //   s->set_brightness(s, ${lv("brightness")});           /* brightness, contrast, saturation: −2 … 2 */`,
    `  //   s->set_contrast(s, ${lv("contrast")});`,
    `  //   s->set_saturation(s, ${lv("saturation")});`,
    `  //   s->set_wb_mode(s, ${CODE_WB[c.whiteBalance] ?? 0});              /* 0 auto, 1 sunny, 2 cloudy, 3 office, 4 home */`,
    `  //   s->set_hmirror(s, ${c.mirror === "yes" ? 1 : 0});              /* mirror, flip: 0 / 1 */`,
    // OV3660 / OV5640 modules sit the other way up: the firmware flips them already.
    `  //   s->set_vflip(s, ${(c.flip === "yes") !== (sensor !== "ov2640") ? 1 : 0});`,
    "  // }",
    "  /* a restart of the camera (the live video page, Auto taking a smaller size) puts its Properties back */",
  ];
}
// What a wired input holds, for inputs that send JSON or need explaining: comment
// lines under its declaration (parseCodePage drops them again).
function codeInputUsage(m) {
  const v = m.name;
  const c = m.config || {};
  if (m.type === "camera")
    return [
      `/* ${v} is the Camera's latest picture, as JSON: */`,
      `//   String image = jsonText(${v}, "image");     /* its address: http://<board IP>/camera/<node id>.png */`,
      `//   float width = jsonNumber(${v}, "width");    /* its size in pixels */`,
      `//   float height = jsonNumber(${v}, "height");`,
      `//   float shot = jsonNumber(${v}, "shot");      /* how many pictures it has taken */`,
      ...codeCameraSetup(c),
    ];
  if (m.type === "input-device" && c.device === "camera") {
    const every = `every ${c.interval ?? 200} ms`;
    const motion = `motion: pixels that change by ${c.motionLevel ?? 25} or more (1–255) count`;
    const read = {
      both: [
        `//   float brightness = jsonNumber(${v}, "brightness");   /* average brightness 0–255 */`,
        `//   float motion = jsonNumber(${v}, "motion");           /* % of the picture changed since the last one */`,
      ],
      brightness: [`//   float brightness = ${v};   /* average brightness 0–255 */`],
      motion: [`//   float motion = ${v};       /* % of the picture changed since the last one */`],
    }[c.camOut || "both"];
    return [
      `/* ${v} is the image sensor (a small grey picture, 160 × 120, ${every}; the picture is not sent): */`,
      ...read,
      ...(c.camOut === "brightness" ? [] : [`/*   ${motion} */`]),
      "/*   set these in its Properties (Output, motion level, read interval) */",
      "/*   motion only; for still pictures use a Camera node instead (one camera: not both) */",
    ];
  }
  return [];
}
function codeDeclarations(n) {
  const { ins, outs } = codeWires(n);
  return [
    ...ins.flatMap((m) => [`${varTypeOf(m)} ${m.name};`, ...codeInputUsage(m)]),
    ...outs.flatMap((m) => [`${codeDevice(m).cls} ${m.name};`, ...codeOutputUsage(m)]),
  ];
}
// Outputs that take a whole JSON message (the others take one value).
const CODE_JSON_OUT = new Set(["debug", "terminal-out", "mqtt-out", "web-out", "web-page", "link-out", "arduino", "usb-out", "pwa"]);
const codeTakesJson = (m) =>
  CODE_JSON_OUT.has(m.type) || (m.type === "pin-out" && pinNodeSignal(m)?.part.type === "uart");
// The JSON variable a fresh page defines (jsonOut when a wired node is called json).
const codeJsonName = ({ ins, outs }) => ([...ins, ...outs].some((m) => m.name === "json") ? "jsonOut" : "json");
const codeJsonVar = (name) => `Json ${name};  /* the JSON variable: ${name}.add("name", value); */`;
const CODE_JSON_VARS = [codeJsonVar("json"), codeJsonVar("jsonOut")];
// Fills it with text, numbers, arrays and the wired inputs, for loop().
const codeJsonLines = (ins) => [
  "  //   int readings[] = {10, 20, 30};       /* int array */",
  '  //   String tags[] = {"lab", "floor 1"};  /* text array */',
  "  //   json = Json();                       /* empty it: add() only adds */",
  '  //   json.add("device", "board1");        /* text */',
  '  //   json.add("uptime", millis() / 1000); /* whole number */',
  '  //   json.add("level", 21.5, 1);          /* decimal number, 1 place */',
  '  //   json.add("active", true);            /* true / false */',
  '  //   json.add("readings", readings);',
  '  //   json.add("tags", tags);',
  ...ins.map((m) => `  //   json.add("${m.name}", ${m.name});`),
];
// A fresh page: the JSON variable, and examples inside loop() and onError() (and setup() for a camera), commented out: removing
// the // in front of the lines runs them as they are.
function codeExamples(n) {
  const { ins, outs } = codeWires(n);
  // A Camera node wired in or out: its settings from the code, in setup().
  const cam = [...outs, ...ins].find((m) => m.type === "camera");
  // The shutter is in the sensor block only when the camera is wired out of this node.
  const cameraSet = cam ? codeCameraCode(cam.config || {}, outs.includes(cam) ? cam.name : "") : [];
  const screens = outs.map(codeScreen);
  // An image sensor wired in: the outputs react when something moves. (Not a
  // Camera node: the board has one camera, for one or the other.)
  const sensor = ins.find((m) => m.type === "input-device" && m.config?.device === "camera");
  const motion = sensor && (sensor.config.camOut === "motion" ? sensor.name : sensor.config.camOut === "brightness" ? null : `jsonNumber(${sensor.name}, "motion")`);
  const setup = cameraSet.length ? ["  /* Remove the // in front of a line to run it: */", ...cameraSet] : [];
  const error = [
    '  /* Runs after error("TooHot"); in the code above. To run it also when a wired input is */',
    '  /* silent, put  unsigned long signalTimeout = 5000;  (ms) above loop(): errorText is then */',
    '  /* "NoSignalDetected" and from the silent input. The board itself reports "WiFiLost", */',
    '  /* "MqttLost", "LowMemory" and "RestartedAfterCrash" (from is empty). */',
    "  /* Remove the // in front of a line to run it: */",
    '  // message(errorText + " " + from);   /* to the terminal */',
    ...outs.filter((m) => m.type !== "camera").map((m) => `  // ${m.name} = ${codeTakesJson(m) ? "errorText" : "0"};`),
  ];
  const source = ins.length ? ins[0].name : "millis() / 1000";
  const loop = [
    "  /* Remove the // in front of these lines to run them once a second: */",
    "  // if (every(1000)) { /* 1000 ms = 1 second */",
    ...(!outs.length || outs.some(codeTakesJson) ? codeJsonLines(ins) : []),
    ...(outs.length ? [] : ["  //   send(json); /* to every node wired after this one */"]),
    ...outs.flatMap((m, k) => [
      codeTakesJson(m)
        ? `  //   ${m.name} = json;`
        : m.type === "camera"
        ? `  //   ${codeDevice(m).run}`
        : motion
          ? `  //   if (${motion} > 5) ${m.name} = 1; /* something moved: over 5 % of the picture changed */`
          : `  //   ${m.name} = ${source};`,
      ...(screens[k]
        ? [
            `  /*   or draw it yourself: clear the screen, set the colour, write */`,
            ...screens[k].run(source).map((l) => `  //   ${l}`),
          ]
        : []),
    ]),
    "  // }",
  ];
  const json = codeJsonName({ ins, outs });
  return {
    vars: codeJsonVar(json),
    setup: setup.join("\n"),
    loop: loop.join("\n").replace(/\bjson(?=\.add\(| = Json|;)|(?<=send\()json/g, json),
    error: error.join("\n"),
  };
}
function codePageText(n) {
  const fields = Object.fromEntries(catalog.arduino.fields.map((f) => [f.key, f.default]));
  const get = (key) => String(n.config[key] ?? fields[key] ?? "").replace(/\s+$/, "");
  const block = (name, body) => `void ${name}()\n{\n${body}\n}`;
  const parts = [];
  const decl = codeDeclarations(n);
  if (decl.length) parts.push(decl.join("\n"));
  if (get("vars").trim()) parts.push(get("vars"));
  const setup = get("setup").trim();
  if (setup && setup !== CODE_TEMPLATE_SETUP) parts.push(block("setup", get("setup")));
  parts.push(block("loop", get("loop")));
  if (get("message").trim()) parts.push(block(get("trigger") === "change" ? "onChange" : "onMessage", get("message")));
  if (get("error").trim()) parts.push(block("onError", get("error")));
  return parts.join("\n");
}
// The text with comments, strings and characters blanked out (same length and
// lines), so brackets and words can be found without looking inside them.
function codeMask(text) {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const two = text.slice(i, i + 2);
    if (two === "//") {
      const end = text.indexOf("\n", i);
      const stop = end < 0 ? text.length : end;
      out += " ".repeat(stop - i);
      i = stop;
    } else if (two === "/*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (text[i] === '"' || text[i] === "'") {
      const q = text[i];
      let j = i + 1;
      while (j < text.length && text[j] !== q && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      const stop = Math.min(text.length, j + 1);
      out += q + " ".repeat(Math.max(0, stop - i - 2)) + (stop - i > 1 ? q : "");
      i = stop;
    } else out += text[i++];
  }
  return out;
}
// Splits the page into the node's sections: { sections } or { error }.
function parseCodePage(text, n) {
  const m = codeMask(text);
  const lineAt = (i) => m.slice(0, i).split("\n").length;
  const stack = [];
  const funcs = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  let from = 0; // where the text at the top level (outside brackets) began
  for (let i = 0; i < m.length; i++) {
    const ch = m[i];
    if ("({[".includes(ch)) {
      if (ch === "{" && !stack.length) {
        const head = /(?:\bvoid\s+)?\b(setup|loop|onMessage|onChange|onError)\s*\(\s*\)\s*$/.exec(m.slice(from, i));
        stack.push({ ch, i, func: head && { name: head[1], start: from + head.index, open: i } });
      } else stack.push({ ch, i });
    } else if (pairs[ch]) {
      const top = stack.pop();
      if (!top) return { error: `line ${lineAt(i)}: "${ch}" has no opening "${pairs[ch]}"` };
      if (top.ch !== pairs[ch])
        return { error: `line ${lineAt(i)}: "${ch}" closes the "${top.ch}" of line ${lineAt(top.i)}` };
      if (top.func) funcs.push({ ...top.func, close: i });
      if (!stack.length && ch === "}") from = i + 1;
    } else if (ch === ";" && !stack.length) from = i + 1;
  }
  if (stack.length) {
    const top = stack.pop();
    return { error: `line ${lineAt(top.i)}: "${top.ch}" is never closed` };
  }
  const sections = { vars: "", setup: "", loop: "", message: "", error: "" };
  const seen = new Set();
  if (["onMessage", "onChange"].every((name) => funcs.some((f) => f.name === name)))
    return { error: "onMessage() and onChange(): use one of the two (onChange runs only for a new value)" };
  if (funcs.some((f) => f.name === "onChange")) sections.trigger = "change";
  else if (funcs.some((f) => f.name === "onMessage")) sections.trigger = "message";
  let rest = "";
  let at = 0;
  for (const f of funcs) {
    if (seen.has(f.name)) return { error: `line ${lineAt(f.start)}: ${f.name}() is written twice` };
    seen.add(f.name);
    rest += text.slice(at, f.start);
    sections[CODE_FUNCS[f.name]] = text.slice(f.open + 1, f.close).replace(/^[ \t]*\n/, "").replace(/\n[ \t]*$/, "");
    at = f.close + 1;
  }
  rest += text.slice(at);
  // The declarations of the wired inputs and outputs are made from the wires.
  const { ins, outs } = codeWires(n);
  const wired = new Set([...ins, ...outs].map((x) => x.name));
  const usage = new Set([...outs.flatMap(codeOutputUsage), ...ins.flatMap(codeInputUsage)]);
  sections.vars = rest
    .split("\n")
    .filter((line) => {
      if (usage.has(line.trim())) return false;
      const d = /^\s*(?:[A-Za-z_][\w:<>]*\s+)+([A-Za-z_]\w*)\s*;\s*(?:\/\/.*)?$/.exec(line);
      return !(d && wired.has(d[1]));
    })
    .join("\n")
    .replace(/^\s*\n/, "")
    .replace(/\s+$/, "");
  return { sections };
}
// C syntax problems on the page: ["line 3: …", …] (empty when it looks right).
function checkCodePage(text, n) {
  const parsed = parseCodePage(text, n);
  if (parsed.error) return [parsed.error];
  const problems = [];
  const m = codeMask(text);
  const lines = m.split("\n");
  const { outs } = codeWires(n);
  const outNames = new Set(outs.map((o) => o.name));
  // Which lines are inside ( ) or inside an initializer / enum { }: no ; needed there.
  const open = [];
  const insideList = [];
  let lineNo = 0;
  for (let i = 0; i <= m.length; i++) {
    if (i === m.length || m[i] === "\n") {
      insideList[lineNo++] = open.some((o) => o.list);
      continue;
    }
    const ch = m[i];
    if (ch === "(" || ch === "[") open.push({ list: true });
    else if (ch === "{")
      open.push({ list: /(=|\benum\b[^;{}]*)\s*$/.test(m.slice(Math.max(0, i - 80), i)) });
    else if (")]}".includes(ch)) open.pop();
  }
  const next = (k) => {
    for (let j = k + 1; j < lines.length; j++) if (lines[j].trim()) return lines[j].trim();
    return "";
  };
  lines.forEach((raw, k) => {
    const line = raw.trim();
    const no = k + 1;
    if (!line || line.startsWith("#")) return;
    // Numbers: 1000ms, 5sec… are not C.
    for (const num of line.matchAll(/(?<![\w.])(\d+(?:\.\d*)?)([A-Za-z_]\w*)/g)) {
      const suffix = num[2];
      const ok =
        (num[1] === "0" && /^[xX][0-9a-fA-F]+[uUlL]*$|^[bB][01]+$/.test(suffix)) ||
        /^[eE]\d*[fFlL]?$/.test(suffix) ||
        /^(u|l|ul|lu|ll|ull|llu|f)$/i.test(suffix);
      if (!ok) problems.push(`line ${no}: "${num[0]}" is not a C number (write ${num[1]})`);
    }
    // setup() / loop() need their return type.
    const bare = /^(setup|loop|onMessage|onChange|onError)\s*\(\s*\)/.exec(line);
    if (bare) problems.push(`line ${no}: write void ${bare[1]}() (a function needs its return type)`);
    // Outputs are written with =, they have no functions.
    for (const use of line.matchAll(/\b([A-Za-z_]\w*)\s*(\.|->)\s*([A-Za-z_]\w*)/g))
      if (outNames.has(use[1]))
        problems.push(
          `line ${no}: ${use[1]} is an output: write a value to it (e.g. ${use[1]} = "text";), it has no ${use[3]}()`,
        );
    // A statement that ends without ;.
    const statementEnd = /([\w)\]"']|\+\+|--)$/.test(line);
    const header =
      /^(}\s*)?(if|for|while|switch|else|do)\b/.test(line) ||
      /^(void|int|long|float|double|bool|char|String|unsigned|byte)\b[^=;]*\)$/.test(line) ||
      /^(case\b|default\b|public\b|private\b)/.test(line);
    const continues = /^[{.+\-*/%&|^?:=<>),]/.test(next(k));
    if (statementEnd && !header && !continues && !insideList[k])
      problems.push(`line ${no}: missing ; at the end`);
  });
  // Loops that hang the program (loopcheck.js).
  const esp32 = boards.find((b) => b.id === $("board").value)?.family === "esp32";
  for (const p of loopProblems(m, { waits: esp32 && /\bdelay\s*\(/.test(m), inputs: codeWires(n).ins.map((x) => x.name), shared: [...m.matchAll(/^\s*shared\s+[^;=]*?\b(\w+)\s*(?:\[[^\]]*\]\s*)?(?:=[^;]*)?;/gm)].map((x) => x[1]) }))
    problems.push(`line ${m.slice(0, p.at).split("\n").length}: ${p.text}`);
  if (/\bdelay\s*\(/.test(m) && boards.find((b) => b.id === $("board").value)?.family !== "esp32") // (there only this node waits, lib/delayfw.js)
    problems.push("delay() stops the whole board while it waits; use every(1000) or startTimer() in loop() instead");
  return problems;
}
function codePage(n) {
  // Untouched code (the starter or the wire template): a blank page to write on,
  // with commented-out examples for the wired outputs in loop() and onError(). An
  // empty page (blanked before the examples existed) gets them too.
  const blank = ["vars", "setup", "message", "loop", "error"].every((k) => !String(n.config[k] ?? "").trim());
  // Examples this page wrote earlier and nobody has run: still only comments (they
  // are made again, e.g. after a wire changes or the examples improve).
  const body = `${n.config.setup ?? ""}\n${n.config.loop ?? ""}\n${n.config.error ?? ""}`;
  const onlyExamples =
    ["", ...CODE_JSON_VARS].includes(String(n.config.vars ?? "").trim()) &&
    !String(n.config.message ?? "").trim() &&
    /Remove the \/\/ in front of/.test(body) &&
    body.split("\n").every((l) => !l.trim() || /^\s*(\/\/|\/\*.*\*\/\s*$)/.test(l));
  if (codeUntouched(n) || blank || onlyExamples) {
    const fresh = { message: "", ...codeExamples(n) };
    if (Object.keys(fresh).some((k) => (n.config[k] ?? "") !== fresh[k])) {
      undoSettle();
      Object.assign(n.config, fresh);
      changed();
      undoRebase(); // filled in by opening the code: not an edit to undo
    }
  }
  const text = codeDraft(n) ?? codePageText(n); // codecheck.js
  const box = codeBox(text, 30, "cpp");
  box.classList.add("code-page");
  box.rows = Math.min(30, Math.max(14, text.split("\n").length + 2));
  const check = el("div", "code-check");
  const show = () => {
    const problems = checkCodePage(box.value, n);
    check.replaceChildren(...problems.map((p) => el("div", "", "✗ " + p)));
    check.hidden = !problems.length;
  };
  let timer = null;
  box.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const parsed = parseCodePage(box.value, n);
      keepCodeDraft(n, box.value, !!parsed.sections);
      if (parsed.sections) {
        Object.assign(n.config, parsed.sections);
        changed();
        render();
      }
      show();
    }, 250);
  };
  box.onchange = () => {
    clearTimeout(timer);
    const parsed = parseCodePage(box.value, n);
    keepCodeDraft(n, box.value, !!parsed.sections);
    if (parsed.sections) {
      Object.assign(n.config, parsed.sections);
      changed();
      render();
    }
    show();
  };
  show();
  return [box.wrapper, check, compileCheckBar(n)]; // codecheck.js
}
// Large editor for a C/C++ node's code sections; edits apply as you type.
// before: the code Cancel puts back (kept while the editor shows itself again).
function openCodeEditor(n, before = codeSnapshot(n)) {
  const def = catalog[n.type];
  const area = el("div", "code-editor");
  const cancel = button("Cancel: put the code back as it was", () => {
    if (!cancelCode(n, before)) return;
    area.remove(); // closed without the syntax check
    $("modal").close();
  });
  area.append(cancel, codeInputs(n), codeTemplatePicker(n, () => openCodeEditor(n, before)));
  for (const f of def.fields.filter((f) => f.type === "code")) {
    const label = el("label", "", f.label);
    const box = codeBox(n.config[f.key] ?? f.default ?? "", 24, "cpp");
    box.oninput = () => {
      n.config[f.key] = box.value;
      changed();
      render();
    };
    label.append(box.wrapper);
    area.append(label);
  }
  area.append(compileCheckBar(n)); // codecheck.js
  area.append(...codeGuide(), el("p", "muted", def.help));
  $("modal").addEventListener(
    "close",
    () => {
      if (selected === n.id) showNode(); // show the edits in the side panel
      if (area.isConnected) codeEditorClosed(n, before); // codecheck.js
    },
    { once: true },
  );
  modal(`C/C++ code · ${n.label}`, area);
}
// Large editor for a Web page node's HTML (right-click the node, or the button in
// its Properties): coloured code on the left, the page as it will look on the right.
// Edits apply as you type.
function openHtmlEditor(n) {
  const def = catalog[n.type];
  const f = def.fields.find((x) => x.lang === "html");
  const area = el("div", "code-editor html-editor");
  const box = codeBox(n.config[f.key] ?? f.default ?? "", 40, "html");
  box.classList.add("html-code");
  box.rows = 30;
  const preview = el("iframe", "html-preview");
  preview.title = "Preview of the page";
  // Scripts run, but apart from Microflow: the page cannot reach the IDE. Live values
  // come once it runs on the board (or in the simulator at /sim).
  preview.setAttribute("sandbox", "allow-scripts");
  let timer;
  const show = () => (preview.srcdoc = box.value);
  box.oninput = () => {
    n.config[f.key] = box.value;
    changed();
    render();
    clearTimeout(timer);
    timer = setTimeout(show, 400);
  };
  show();
  const left = el("label", "", `HTML · ${n.config.path || "/"} on the board`);
  left.append(box.wrapper);
  const right = el("div", "html-preview-side");
  const { url, known } = webUrl(n);
  const note = el(
    "p",
    "muted",
    "Preview: the layout and your scripts. Values from the board (api, camera) appear when the page runs on the board",
  );
  if (known) {
    const a = el("a", "", url);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    note.append(": ", a);
  } else note.append(" (its address appears once it is on the LAN) or in the simulator at /sim.");
  right.append(preview, note);
  const panes = el("div", "html-panes");
  panes.append(left, right);
  area.append(panes, el("p", "muted", def.help));
  // Closed only by ✕ or Esc. Some browsers and mouse tools close a window opened by a
  // right-click as the button comes up: a close in the first 0.8 s that was not ✕ or
  // Esc opens the editor again (once).
  const openedAt = Date.now();
  htmlEditorChosenClose = false;
  $("modal").addEventListener(
    "close",
    () => {
      clearTimeout(timer);
      $("modal").classList.remove("wide");
      const unasked = !htmlEditorChosenClose && Date.now() - openedAt < 800 && !openHtmlEditor.reopened;
      if (unasked) {
        openHtmlEditor.reopened = true;
        return setTimeout(() => openHtmlEditor(n));
      }
      openHtmlEditor.reopened = false;
      if (selected === n.id) showNode(); // the edits in the side panel
    },
    { once: true },
  );
  $("modal").classList.add("wide");
  modal(`HTML · ${n.label}`, area);
  box.focus();
}
// ✕ or Esc: a close the user chose (the HTML editor's guard above lets it close).
let htmlEditorChosenClose = false;
$("closeModal").addEventListener("pointerdown", () => (htmlEditorChosenClose = true));
$("modal").addEventListener("cancel", () => (htmlEditorChosenClose = true));
function modal(title, content) {
  $("modalTitle").textContent = title;
  $("modalContent").replaceChildren(content);
  if (!$("modal").open) $("modal").showModal();
  keepModalOnScreen();
}
// Popup window: drag it by its title bar (e.g. to see the build log underneath).
// It keeps its place while the page is open; Esc or ✕ closes it as before.
(() => {
  const dialog = $("modal"),
    head = dialog.querySelector(".modal-head");
  head.title = "Drag to move";
  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) return;
    const box = dialog.getBoundingClientRect();
    const dx = event.clientX - box.left,
      dy = event.clientY - box.top;
    head.setPointerCapture(event.pointerId);
    const move = (e) => placeModal(e.clientX - dx, e.clientY - dy);
    const end = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", end);
      head.removeEventListener("pointercancel", end);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
  });
  // Resizing from the corner sets an inline height: then allow up to 95vh.
  new ResizeObserver(() => {
    if (dialog.style.height) dialog.classList.add("resized");
  }).observe(dialog);
  // New status lines (upload progress, failures, board checks) come into view.
  new MutationObserver((changes) => {
    const content = $("modalContent");
    if (!dialog.open || content.scrollHeight <= content.clientHeight) return;
    const added = changes
      .flatMap((c) => [...c.addedNodes])
      .filter(
        (n) =>
          n.nodeType === 1 &&
          n.closest?.(
            ".upload-failure, .verify-list, .ota-progress, .result-head, .verify-step",
          ),
      );
    added.at(-1)?.scrollIntoView({ block: "nearest" });
  }).observe($("modalContent"), { childList: true, subtree: true });
  window.addEventListener("resize", keepModalOnScreen);
})();
// Moves the popup to (x, y), keeping its title bar on screen.
function placeModal(x, y) {
  const dialog = $("modal"),
    box = dialog.getBoundingClientRect();
  dialog.classList.add("moved");
  dialog.style.left =
    Math.min(Math.max(0, x), window.innerWidth - Math.min(box.width, 120)) +
    "px";
  dialog.style.top = Math.min(Math.max(0, y), window.innerHeight - 48) + "px";
}
function keepModalOnScreen() {
  const dialog = $("modal");
  if (!dialog.open || !dialog.classList.contains("moved")) return;
  const box = dialog.getBoundingClientRect();
  placeModal(box.left, box.top);
}
function download(name, text, type) {
  const a = el("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// A file on this computer, under a name and in a folder you choose. Chrome and Edge show the
// system's own Save window; elsewhere the name is asked here, and it goes to the browser's
// download folder. → { name, where }, or null when you cancel.
async function saveFileAs(name, text) {
  if (window.showSaveFilePicker) {
    try {
      const file = await window.showSaveFilePicker({
        id: "microflow-flows", // starts in the folder used last
        suggestedName: name,
        types: [{ description: "Microflow flow", accept: { "application/json": [".json"] } }],
      });
      const out = await file.createWritable();
      await out.write(text);
      await out.close();
      return { name: file.name, where: "the folder you chose" };
    } catch (e) {
      if (e.name === "AbortError") return null;
      if (e.name !== "SecurityError") throw Error(`The file was not saved: ${e.message}`);
      // The browser does not allow that window here: ask the name below.
    }
  }
  return new Promise((done) => {
    const area = el("form", "save-as");
    const input = el("input");
    input.value = name.replace(/\.json$/i, "");
    input.maxLength = 100;
    input.setAttribute("aria-label", "File name");
    const go = el("button", "primary", "Save file");
    const row = el("div", "inline");
    row.append(input, go);
    area.append(el("p", "", "File name:"), row, el("p", "muted", "It goes to this browser's download folder on this computer."));
    let result = null;
    area.onsubmit = (e) => {
      e.preventDefault();
      const chosen = fileNameOf(input.value.replace(/\.json$/i, "")) + ".json";
      download(chosen, text, "application/json");
      result = { name: chosen, where: "your Downloads folder" };
      $("modal").close();
    };
    $("modal").addEventListener("close", () => done(result), { once: true });
    modal("Export", area);
    input.focus();
    input.select();
  });
}
const fileNameOf = (name) => String(name || "").replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_").trim().slice(0, 80) || "microflow";
$("deviceTab").onclick = () => panel(false);
$("nodeTab").onclick = () => {
  panel(true, false);
  showNode();
};
$("closeModal").onclick = () => {
  htmlEditorChosenClose = true;
  $("modal").close();
};
function showBoard() {
  const b = boards.find((b) => b.id === $("board").value);
  if (!b) return;
  if (typeof renderBoardTests === "function") renderBoardTests(); // examples.js
  if (typeof syncProduct === "function") syncProduct(); // products.js: Product follows the board
  // Board name, chip and drawing on the card (boardview.js).
  if (typeof showBoardCard === "function") showBoardCard();
  else $("chipName").textContent = b.family.toUpperCase();
  otaChoiceState();
  boardChanged();
  updatePalette();
  baudControls();
  boardCheck();
  if (typeof boardMatchShow === "function") boardMatchShow(); // boardmatch.js: does it match the flow?
}
// Before switching to another device, offers to save unsaved flow edits.
// Returns false (stay on the current device) if the user cancels or saving fails.
// The device always switches: the flow stays on the canvas either way, so nothing is
// lost by switching without saving (it just stays unsaved).
async function saveBeforeDeviceChange(target) {
  if (!dirty || !flow.nodes.length) return true;
  if (
    !confirm(
      `“${flow.name}” has unsaved changes. Save the flow before switching to ${target}?\n\nOK = save, then switch · Cancel = switch without saving (the changes stay on the canvas)`,
    )
  )
    return true;
  try {
    const made = { ...boardMade };
    await saveFlow();
    boardMade = made; // still made for the board before: the warning is for that (boardmatch.js)
    toast("Flow saved");
    return true;
  } catch (e) {
    toast(`Flow not saved (${e.message}); the device switched and the changes stay on the canvas.`);
    return true;
  }
}
let currentBoard;
$("board").onfocus = () => (currentBoard = $("board").value);
$("board").onchange = async () => {
  if (!(await saveBeforeDeviceChange($("board").selectedOptions[0].text))) {
    if (currentBoard) $("board").value = currentBoard;
    return;
  }
  currentBoard = $("board").value;
  boardMatchChosen(); // boardmatch.js
  showBoard();
  boardLan();
  saveSettings();
  if (simPins) showSimPins(simPins); // the virtual LCD follows the board's screen
  if (!$("nodePanel").hidden) showNode(); // pin guide follows the board
  render(); // the CPU block's name and pin labels follow the board
};
for (const id of REMEMBER) $(id).addEventListener("change", saveSettings);
$("telemetry").addEventListener("change", saveSettings);
// Remote update: the "via" choice shows while it is ticked (and the board has it).
function otaChoiceState() {
  $("otaVia").hidden = !$("ota").checked || $("ota").disabled;
  $("otaVia").title =
    $("otaVia").value === "lan"
      ? "Over WiFi: Upload → Over LAN, straight to the board's IP on the same network (ArduinoOTA, password per project). Needs no broker."
      : "Over MQTT: Upload → Over MQTT, through the broker, encrypted and signed. Works across networks; needs MQTT and a broker.";
}
$("ota").addEventListener("change", () => {
  otaChoiceState();
  saveSettings();
});
$("otaVia").addEventListener("change", () => {
  otaChoiceState();
  saveSettings();
});
$("emulate").addEventListener("change", saveSettings);
$("usbTest").addEventListener("change", saveSettings);
$("netOn").addEventListener("change", () => {
  mqttOptionState();
  saveSettings();
});
$("mqttOn").addEventListener("change", () => {
  saveSettings();
  // The flow remembers it (saveFlow): an unsaved change.
  dirty = true;
  $("saveState").textContent = "Unsaved changes";
});
// "Use MQTT" is part of "WiFi and MQTT": greyed out while that (or USB test) is off.
function mqttOptionState() {
  $("mqttOn").disabled = !$("netOn").checked;
}
$("buildProfile").addEventListener("change", () => {
  $("telemetry").disabled = $("emulate").disabled =
    $("buildProfile").value === "release";
});
$("flowName").oninput = () => {
  flow.name = $("flowName").value;
  showExampleTag();
  changed();
};
// Each browser tab edits one flow; its URL names it (?flow=<id>, or ?new for a blank flow).
function showFlowInUrl() {
  if (PANE) return; // a window of a pair keeps its own address
  history.replaceState(
    null,
    "",
    flow.id ? "?flow=" + encodeURIComponent(flow.id) : "?new",
  );
}
async function saveFlow() {
  if (typeof helpActive === "function" && helpActive())
    throw Error(
      "This is a help example: click ✕ Back to my flow first (or ⧉ Copy into my flow).",
    );
  // The project remembers its board and Device ID, so it opens with them next time.
  flow.board = $("board").value;
  flow.deviceId = $("deviceId").value.trim();
  // It remembers "Use MQTT" too, when unticked.
  if ($("mqttOn").checked) delete flow.mqtt;
  else flow.mqtt = false;
  const before = flow.id;
  undoSettle();
  flow = await api("flows", flow);
  undoRebase(); // saved: the same flow, so its undo steps stay
  boardMatchSettled(); // saved for this Device (boardmatch.js)
  // A shared example (or someone else's flow) is saved as a copy of your own.
  if (before && flow.id !== before) saveCopyNote = true;
  showFlowInUrl();
  dirty = false;
  if (typeof dockSaved === "function") dockSaved(flow.id); // testdock.js
  $("saveState").textContent = (await isGuest()) ? "Saved in this browser" : "Saved to SQLite";
  updateTestsButton();
}
let saveCopyNote = false;
$("save").onclick = attempt(async () => {
  await saveFlow();
  toast(saveCopyNote ? "Saved as your own copy (the shared example is unchanged)" : "Flow saved");
  saveCopyNote = false;
});
// Loads a saved flow onto the canvas; false if the user keeps unsaved edits.
async function loadFlow(id, kind = "") {
  if (dirty && !confirm("Discard unsaved changes?")) return false;
  const doc = await api("flows/" + encodeURIComponent(id));
  // A project from before, with several chips: one project each now (pair.js).
  if (doc.chips?.length) {
    dirty = false;
    return loadFlow(await splitSaved(doc, kind === "example"), kind);
  }
  const left = !PANE && flow.id && flow.id !== doc.id && !$("upload").disabled ? await boardLeft(flow.name) : ""; // seriallink.js
  flow = doc;
  currentTab = null;
  showFlowInUrl();
  $("flowName").value = flow.name;
  selected = null;
  selectedLink = null;
  pending = null;
  dirty = false;
  $("saveState").textContent = (await isGuest()) ? "Saved in this browser" : "Saved to SQLite";
  await openedFlow(kind);
  boardCheck(); // also what the program on the board is compared with
  if (left) boardNote = boardNote ? `${boardNote} ${left}` : left;
  if (boardNote) toast(boardNote);
  updateTestsButton();
  if (!PANE && kind !== "example") exampleNewer().catch(() => {}); // examples.js
  return true;
}
// After a flow is opened (saved flow, example, import) the Device panel and Properties
// follow it. A flow saved with its board gets that board; otherwise (examples, older
// flows) the board is kept if the flow fits it, else the first board the flow fits is
// chosen (pins and features checked as for upload).
// Is the Device ID in the Device panel one that came with a flow? (Kept with the settings.)
const DEVICE_ID_FROM_FLOW = "microflow.deviceIdFromFlow";
async function openedFlow(kind = "") {
  const boardBefore = $("board").value;
  undoClear(); // undo works within one flow
  // Its own Device ID; one that came with the flow before does not stay for this one.
  if (flow.deviceId !== undefined || localStorage.getItem(DEVICE_ID_FROM_FLOW)) {
    $("deviceId").value = flow.deviceId || "";
    if (!PANE) localStorage.setItem(DEVICE_ID_FROM_FLOW, flow.deviceId ? "1" : "");
    saveSettings();
  }
  boardNote = "";
  {
    const want = boards.some((b) => b.id === flow.board) ? flow.board : "";
    // The same board with another memory module (Freenove N8R8 / N16R8) stays chosen.
    const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
    if (want && kin(want) !== kin($("board").value)) {
      setBoard(want);
      boardNote = `Device set to ${shortBoard(want)}, the board this flow was saved with.`;
    } else if (!want) boardNote = await fitBoard();
    // A flow saved for a board without Ethernet (e.g. #55, the Freenove camera over
    // WiFi) while the LAN connection is still Ethernet (left from an Ethernet board's
    // flow such as #17): the board would wait for a W5500 module and never join WiFi.
    const b = boards.find((x) => x.id === $("board").value);
    if (want && !b?.eth && $("lanLink").value === "ethernet") {
      $("lanLink").value = "wifi";
      lanLinkState();
      saveSettings();
      const note = `LAN connection set to WiFi: ${shortBoard(b?.id) || "this board"} has no Ethernet. For a W5500 module wired on, choose Ethernet again in the Device panel.`;
      boardNote = boardNote ? `${boardNote} ${note}` : note;
    }
    lanBoard = $("board").value;
  }
  // "Use MQTT" follows the flow: unticked for a flow saved without MQTT, else ticked.
  const mqtt = flow.mqtt !== false;
  if ($("mqttOn").checked !== mqtt) {
    $("mqttOn").checked = mqtt;
    saveSettings();
    const note = mqtt
      ? "Use MQTT ticked again (this flow uses MQTT)."
      : "Use MQTT unticked: this flow is built without MQTT (no broker; WiFi only for the board's web page). Tick it in the Device panel to use MQTT.";
    boardNote = boardNote ? `${boardNote} ${note}` : note;
  }
  // A flow saved before the peripheral split (the server converted it).
  if (flow.converted) {
    const k = flow.converted;
    boardNote = `${k} hardware node${k > 1 ? "s were" : " was"} turned into Peripheral parts + Input pin / Output pin nodes (the board does the same). Save to keep the new format.${boardNote ? " " + boardNote : ""}`;
    delete flow.converted;
  }
  panel(false); // the Device panel shows what the flow runs on
  if (typeof syncProduct === "function") syncProduct(); // products.js: the flow's product
  $("properties").replaceChildren(
    el("p", "muted", "Select a node on the canvas to configure it."),
  );
  render();
  boardMatchOpened(boardBefore, kind); // warns when the Device and the flow differ (boardmatch.js)
  undoClear(); // the names and settings filled in on opening are not edits
}
// After the board changed: a board with Ethernet on it (Waveshare ESP32-S3-ETH) uses the
// cable as its LAN (WiFi can still be chosen); Ethernet pins follow the board. Leaving
// such a board goes back to WiFi: that Ethernet was the board's, and another board
// would otherwise wait for a W5500 module it does not have (no WiFi at all). Ethernet
// chosen by hand on a board without it (a W5500 module wired on) is kept.
let lanBoard = null; // the board the LAN connection was last set for
function boardLan() {
  const now = boards.find((x) => x.id === $("board").value);
  const before = boards.find((x) => x.id === lanBoard);
  if (now?.eth) $("lanLink").value = "ethernet";
  else if (before?.eth && $("lanLink").value === "ethernet") $("lanLink").value = "wifi";
  lanBoard = now?.id || null;
  if ($("lanLink").value === "ethernet") fillEthPins(true);
  lanLinkState();
}
function setBoard(id) {
  $("board").value = currentBoard = id;
  showBoard();
  boardLan();
  saveSettings();
  if (simPins) showSimPins(simPins);
}
// The board on screen if the flow has no pin or feature errors there, else the first
// board without errors; returns a note when it switched, "" when it kept the board.
async function fitBoard() {
  const errorsOn = async (id) => {
    try {
      return (await api("analyze", { flow: chipFlow(), board: id })).errors
        .length;
    } catch {
      return 99;
    }
  };
  const current = $("board").value;
  if (!(await errorsOn(current))) return "";
  for (const b of closestBoards(current))
    // (Never switches to a Linux board by itself: flows do not build for it yet.)
    if (b.id !== current && !b.linux && !(await errorsOn(b.id))) {
      setBoard(b.id);
      return `Device switched to ${shortBoard(b.id)}: this flow's pins and nodes fit it (not ${shortBoard(current)}).`;
    }
  return matchBoardToFlow();
}
// The boards in the order to try when a flow does not fit the one on screen: the same
// chip first (an ESP32-S3 board stays an ESP32-S3), then the same family (ESP32),
// then the rest, each in list order. So an example opened with an ESP32-S3-ETH picked
// lands on another ESP32-S3 board it fits, not on the list's first board (ESP8266).
function closestBoards(currentId) {
  const chipOf = (b) => (b ? String(b.fqbn).split(":")[2] || "" : "");
  const cur = boards.find((b) => b.id === currentId);
  const rank = (b) => (chipOf(b) === chipOf(cur) ? 0 : b.family === cur?.family ? 1 : 2);
  return boards.map((b, i) => [b, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([b]) => b);
}
// Switches to a board that has what the flow needs (e.g. a Display node needs the
// TTGO T-Display, BLE needs an ESP32), so an opened example runs and builds as is.
// Returns a note for the user, or "" when the board was kept.
let boardNote = "";
function matchBoardToFlow() {
  const needs = [
    ...new Set(flow.nodes.map((n) => catalog[n.type]?.needs).filter(Boolean)),
  ];
  const fits = (b) => needs.every((need) => b.features.includes(need));
  const current = boards.find((b) => b.id === $("board").value);
  if (!current || fits(current)) return "";
  const board = closestBoards(current.id).find((b) => !b.linux && fits(b));
  if (!board) return "";
  $("board").value = currentBoard = board.id;
  showBoard();
  boardLan();
  saveSettings();
  if (simPins) showSimPins(simPins);
  return `Device switched to ${board.label}: this flow needs ${needs
    .filter((need) => !current.features.includes(need))
    .map((need) => NEEDS[need] || need)
    .join(" and ")}.`;
}
function resetDeletedFlow() {
  if (!PANE && flow.id && !$("upload").disabled) boardLeft(flow.name).then((left) => left && toast(left)); // seriallink.js
  flow = {
    name: "Untitled flow",
    language: appSettings.language,
    nodes: [],
    edges: [],
  };
  currentTab = null;
  showFlowInUrl();
  updateTestsButton();
  $("flowName").value = flow.name;
  selected = null;
  selectedLink = null;
  pending = null;
  dirty = false;
  $("saveState").textContent = "New flow";
  $("properties").replaceChildren(el("p", "muted", "Select a node to edit."));
  panel(false);
  boardMatchSettled(true); // an empty flow fits every board (boardmatch.js)
  render();
  undoClear();
}
// Confirms and deletes one or more flows. Unsaved targets (no id) only clear the canvas.
function confirmDeleteFlows(targets, after = () => $("modal").close()) {
  const current = targets.some((t) => (t.id ? t.id === flow.id : true));
  const saved = targets.filter((t) => t.id);
  const area = el("div");
  const title =
    targets.length === 1
      ? `Delete “${targets[0].name}”?`
      : `Delete ${targets.length} flows?`;
  area.append(
    el(
      "p",
      "",
      `${title} ${saved.length ? "This permanently removes the saved flow" + (saved.length > 1 ? "s, their tests and history" : ", its tests and history") + " from SQLite." : "This clears the unsaved flow from the canvas."}${current && dirty ? " Unsaved changes on the canvas will also be discarded." : ""}`,
    ),
  );
  if (targets.length > 1) {
    const list = el("ul", "delete-list");
    for (const t of targets) list.append(el("li", "", t.name));
    area.append(list);
  }
  const actions = el("div", "actions");
  const cancel = el("button", "", "Cancel");
  const remove = el(
    "button",
    "danger",
    targets.length === 1 ? "Delete flow" : `Delete ${targets.length} flows`,
  );
  cancel.onclick = () => $("modal").close();
  remove.onclick = attempt(async () => {
    remove.disabled = true;
    cancel.disabled = true;
    $("closeModal").disabled = true;
    try {
      if (current) await api("runtime/stop", {});
      if (saved.length)
        await api("flows/delete", { ids: saved.map((t) => t.id) });
      if (current) resetDeletedFlow();
      toast(
        targets.length === 1
          ? "Flow deleted"
          : `${targets.length} flows deleted`,
      );
      await after();
    } finally {
      remove.disabled = false;
      cancel.disabled = false;
      $("closeModal").disabled = false;
    }
  });
  actions.append(cancel, remove);
  area.append(actions);
  modal(targets.length === 1 ? "Delete flow" : "Delete flows", area);
}
// MQTT in and MQTT out … come as a set, with a tick on the CPU (or as one part: the
// Terminal). Deleting one of them takes the set out, and the tick: asked first. One of
// several of the same kind goes alone. → the boxes that go too, or null: leave all as it is.
function restOfSets(list) {
  const rest = new Set();
  for (const u of new Set(list.map(chipUseOf).filter(Boolean))) {
    const mine = useNodes(u);
    const last = list.some((n) => mine.includes(n) && !mine.some((m) => m.type === n.type && !list.includes(m)));
    const others = mine.filter((m) => !list.includes(m));
    if (!last || !others.length) continue;
    // Its own name, and what it is when that does not say so: “Door sensor” (MQTT in).
    const names = [...new Set(mine.map((m) => {
      const kind = u.boxes.find(([, , type]) => type === m.type)[1].replace(/ \(.*/, "");
      return nodeTitle(m) === kind ? kind : `“${nodeTitle(m)}” (${kind})`;
    }))];
    if (!confirm(`${names.slice(0, -1).join(", ")} and ${names.at(-1)} belong together.\n\nDelete ${names.length > 2 ? "all of them" : "both"}${u.part ? "" : `, and untick ${u.label} on the CPU`}?`)) return null;
    for (const m of others) rest.add(m);
  }
  return rest;
}
// After boxes were deleted: a tick or a part on the board that has none left goes as well.
function boardFollows(ids, before) {
  const lost = before.filter((n) => ids.has(n.id));
  for (const u of new Set(lost.map(chipUseOf).filter(Boolean)))
    if (flow.uses?.includes(u.id) && !useNodes(u).length) flow.uses = flow.uses.filter((x) => x !== u.id);
  if (flow.uses && !flow.uses.length) delete flow.uses;
  const partsOf = (list) => new Set(list.filter(isPinNode).map((n) => pinNodeSignal(n, periBoard())?.part?.id).filter(Boolean));
  const left = partsOf(flow.nodes);
  const gone = [...partsOf(lost)].filter((id) => !left.has(id));
  if (gone.length) flow.parts = flow.parts.filter((p) => !gone.includes(p.id));
  if (flow.parts && !flow.parts.length) delete flow.parts;
  if (gone.includes(selectedPart)) selectedPart = null;
}
// only: just these (Cut: they come back elsewhere), not what is left without a value.
function deleteSelectedNode(only) {
  const rest = selectedLink || only === true ? new Set() : restOfSets(selectedNodes());
  if (!rest) return;
  if (selectedLink) remember("delete a connection");
  else if (selectedNodes().length)
    remember(
      selectedNodes().length > 1
        ? `delete ${selectedNodes().length} nodes`
        : `delete ${selectedNodes()[0].label}`,
    );
  const wires = flow.edges;
  if (selectedLink) {
    flow.edges = flow.edges.filter((edge) => !sameLink(edge, selectedLink));
    wiresRemoved(wires);
    selectedLink = null;
    changed();
    render();
    showNode();
    toast("Selected link deleted");
    return;
  }
  const ids = new Set(selectedNodes().map((m) => m.id));
  if (!ids.size) return;
  for (const m of rest) ids.add(m.id);
  // One step out of the middle: what was before it goes on to what was behind it.
  const middle = only !== true && ids.size === 1 && flow.nodes.find((m) => ids.has(m.id));
  if (middle && !isPinNode(middle) && !nodeIsPart(middle) && !chipUseOf(middle) && flow.edges.filter((e) => e.to === middle.id).length === 1 && flow.edges.some((e) => e.from === middle.id)) {
    removeExtra(middle, true); // extras.js
    selected = null;
    showNode();
    return toast(`${nodeTitle(middle)} taken out; the wire goes on without it. Undo brings it back.`);
  }
  for (const m of flow.nodes) if (m.extra && ids.has(m.extra)) ids.add(m.id); // what was added to it (extras.js)
  const asked = ids.size;
  if (only !== true) alsoGone(flow.nodes, flow.edges, ids, staysAlone); // nextstep.js
  const more = ids.size - asked;
  const before = flow.nodes;
  flow.nodes = flow.nodes.filter((node) => !ids.has(node.id));
  flow.edges = flow.edges.filter(
    (edge) => !ids.has(edge.from) && !ids.has(edge.to),
  );
  wiresRemoved(wires);
  if (ids.has(pending)) pending = null;
  if (only !== true) boardFollows(ids, before);
  selected = null;
  changed();
  render();
  showNode();
  toast(more ? `Deleted${goneWords(more)}. Undo brings all back.` : ids.size > 1 ? `${ids.size} nodes deleted` : "Selected node deleted");
}
$("deleteSelected").onclick = deleteSelectedNode;
document.addEventListener("keydown", (event) => {
  if (
    event.key !== "Delete" ||
    $("modal").open ||
    event.target.closest("input, textarea, select, [contenteditable]")
  )
    return;
  if (selectedNodes().length || selectedLink) {
    event.preventDefault();
    deleteSelectedNode();
  } else if (selectedPart && typeof deletePart === "function") {
    event.preventDefault();
    deletePart(selectedPart); // peripherals.js
  }
});
// ── Selection, copy and paste on the canvas ──
// The selected nodes on the current tab, main node first.
function selectedNodes() {
  const ids = [selected, ...alsoSelected];
  return ids
    .map((id) => flow.nodes.find((m) => m.id === id && onTab(m)))
    .filter(Boolean);
}
function selectNodes(ids, main = ids.at(-1)) {
  ids = [...new Set(ids)];
  selected = ids.includes(main) ? main : (ids[0] ?? null);
  alsoSelected = new Set(ids.filter((id) => id !== selected));
  selectionMain = selected;
  selectedLink = null;
  render();
  showNode();
}
// Copied nodes: { microflow: "nodes", nodes, edges } (edges between them only). Kept
// here and put on the system clipboard as JSON, so another Microflow window can paste.
let nodeClipboard = null;
function copyNodes() {
  const nodes = selectedNodes();
  if (!nodes.length) return null;
  const ids = new Set(nodes.map((m) => m.id));
  nodeClipboard = {
    microflow: "nodes",
    nodes: structuredClone(nodes),
    edges: flow.edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ ...e })),
  };
  try {
    localStorage.setItem("microflow.clipboard", JSON.stringify(nodeClipboard));
  } catch {}
  toast(
    `Copied ${nodes.length} node${nodes.length > 1 ? "s" : ""}. Paste with Ctrl+V.`,
  );
  return nodeClipboard;
}
function storedClipboard() {
  if (nodeClipboard) return nodeClipboard;
  try {
    const data = JSON.parse(localStorage.getItem("microflow.clipboard"));
    if (data?.microflow === "nodes") return data;
  } catch {}
  return null;
}
// Pastes copied nodes with new ids, onto the current tab: at `at` (canvas point) or
// 30 px below and right of the originals. Taken variable names get a new default
// (GPIO4 → GPIO4_2, SW1 → SW3), also where pasted code and Logic inputs use them.
function pasteNodes(data = storedClipboard(), at = null) {
  if (!data?.nodes?.length)
    return toast("Nothing to paste: copy nodes first (Ctrl+C).");
  const limit = 64;
  if (chipFlow().nodes.length + data.nodes.length > limit)
    return toast(
      `A project holds at most ${limit} nodes: this one has ${chipFlow().nodes.length}.`,
    );
  const known = new Set(Object.keys(catalog));
  const nodes = structuredClone(data.nodes).filter((m) => known.has(m.type));
  const ids = new Map(nodes.map((m) => [m.id, newNodeId()]));
  const taken = takenNames();
  const renamed = new Map();
  for (const m of nodes) {
    m.config ||= {};
    if (!m.name || taken.has(m.name)) {
      const before = m.name;
      m.name = autoName(m, taken);
      if (before) renamed.set(before, m.name);
    }
    taken.add(m.name);
  }
  const left = Math.min(...nodes.map((m) => m.x)),
    top = Math.min(...nodes.map((m) => m.y));
  for (const m of nodes) {
    const oldName = [...renamed].find(([, now]) => now === m.name)?.[0];
    m.id = ids.get(m.id);
    if (flow.tabs) m.tab = currentTab;
    else delete m.tab;
    m.x = Math.max(30, Math.min(1200, at ? at.x + m.x - left : m.x + 30));
    m.y = Math.max(20, Math.min(750, at ? at.y + m.y - top : m.y + 30));
    // A default Message box follows the node's new name.
    if (oldName && m.msg === JSON.stringify({ topic: oldName }))
      m.msg = JSON.stringify({ topic: m.name });
  }
  // Logic inputs and C/C++ code refer to inputs by name.
  for (const [before, now] of renamed) renameRefs(nodes, before, now);
  flow.nodes.push(...nodes);
  flow.edges.push(
    ...(data.edges || [])
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ from: ids.get(e.from), to: ids.get(e.to) })),
  );
  changed();
  selectNodes(
    nodes.map((m) => m.id),
    nodes[0]?.id,
  );
  toast(
    `Pasted ${nodes.length} node${nodes.length > 1 ? "s" : ""}` +
      (renamed.size
        ? ` (renamed: ${[...renamed].map(([a, b]) => `${a} → ${b}`).join(", ")})`
        : "") +
      ".",
  );
}
const canvasKeys = (event) =>
  !$("modal").open &&
  !event.target.closest("input, textarea, select, [contenteditable]");
// Text highlighted on the page (e.g. in the console) keeps the browser's copy.
const textSelected = () => String(window.getSelection?.() || "").length > 0;
// Ctrl+C / Ctrl+V use the clipboard events, which need no permission prompt.
document.addEventListener("copy", (event) => {
  if (!canvasKeys(event) || !selectedNodes().length || textSelected()) return;
  const data = copyNodes();
  event.clipboardData.setData("text/plain", JSON.stringify(data));
  event.preventDefault();
});
document.addEventListener("cut", (event) => {
  if (!canvasKeys(event) || !selectedNodes().length || textSelected()) return;
  const data = copyNodes();
  event.clipboardData.setData("text/plain", JSON.stringify(data));
  event.preventDefault();
  deleteSelectedNode(true);
});
document.addEventListener("paste", (event) => {
  if (!canvasKeys(event)) return;
  let data = null;
  try {
    data = JSON.parse(event.clipboardData.getData("text/plain"));
  } catch {}
  if (data?.microflow !== "nodes") data = storedClipboard();
  if (!data) return;
  event.preventDefault();
  pasteNodes(data);
});
document.addEventListener("keydown", (event) => {
  if (!canvasKeys(event) || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  const onCanvas =
    event.target === document.body || !!event.target.closest("#canvas");
  if (key === "a" && onCanvas) {
    // Select all on this tab (when the page, not a text field, has focus).
    event.preventDefault();
    selectNodes(
      flow.nodes.filter(onTab).map((m) => m.id),
      selected,
    );
  } else if (key === "d" && selectedNodes().length) {
    event.preventDefault(); // duplicate
    pasteNodes(copyNodes());
  } else if (key === "z" && !event.shiftKey && onCanvas) {
    event.preventDefault(); // undo the last Clear or delete
    undo();
  }
});
// Drag on empty canvas: a box that selects the nodes it touches (Ctrl / Shift adds).
(() => {
  const canvas = $("canvas");
  canvas.addEventListener("pointerdown", (event) => {
    if (
      event.button !== 0 ||
      event.target.closest(
        ".flow-node, .connection-hit, button, .canvas-caption",
      )
    )
      return;
    const area = canvas.getBoundingClientRect();
    const point = (ev) => ({
      x: (ev.clientX - area.left + canvas.scrollLeft) / zoom,
      y: (ev.clientY - area.top + canvas.scrollTop) / zoom,
    });
    const from = point(event);
    const adding = event.ctrlKey || event.shiftKey || event.metaKey;
    const before = adding ? selectedNodes().map((m) => m.id) : [];
    const band = el("div", "select-band");
    let moved = false;
    canvas.setPointerCapture(event.pointerId);
    const move = (ev) => {
      const to = point(ev);
      if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < 4) return;
      if (!moved) canvas.append(band);
      moved = true;
      Object.assign(band.style, {
        left: Math.min(from.x, to.x) * zoom + "px",
        top: Math.min(from.y, to.y) * zoom + "px",
        width: Math.abs(to.x - from.x) * zoom + "px",
        height: Math.abs(to.y - from.y) * zoom + "px",
      });
    };
    const up = (ev) => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      band.remove();
      if (!moved) {
        // A plain click on empty canvas clears the selection.
        if (!adding && (selected || alsoSelected.size)) selectNodes([]);
        return;
      }
      const to = point(ev);
      const x1 = Math.min(from.x, to.x),
        x2 = Math.max(from.x, to.x),
        y1 = Math.min(from.y, to.y),
        y2 = Math.max(from.y, to.y);
      const hit = flow.nodes.filter((m) => {
        const box = $("node-" + m.id);
        if (!box) return false;
        return (
          m.x < x2 &&
          m.x + box.offsetWidth > x1 &&
          m.y < y2 &&
          m.y + box.offsetHeight > y1
        );
      });
      selectNodes([...before, ...hit.map((m) => m.id)], hit[0]?.id ?? selected);
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
  });
  // Right-click on the canvas: copy, paste and the like (the palette keeps Ask AI).
  canvas.addEventListener("contextmenu", (event) => {
    if (event.shiftKey) return; // Shift: the browser's own menu
    event.preventDefault();
    document.querySelector(".ai-menu")?.remove();
    const area = canvas.getBoundingClientRect();
    const at = {
      x: (event.clientX - area.left + canvas.scrollLeft) / zoom,
      y: (event.clientY - area.top + canvas.scrollTop) / zoom,
    };
    const box = event.target.closest(".flow-node");
    const n = box && flow.nodes.find((m) => "node-" + m.id === box.id);
    // Right-clicking a node outside the selection selects it.
    if (n && !selectedNodes().some((m) => m.id === n.id)) selectNodes([n.id]);
    // A Web page node: right-click opens its HTML editor (Ctrl+C / Ctrl+V still copy).
    if (n?.type === "web-page" && selectedNodes().length === 1) return openHtmlEditor(n);
    const count = selectedNodes().length;
    const clip = storedClipboard();
    const menu = el("div", "ai-menu canvas-menu");
    menu.setAttribute("role", "menu");
    // What next? first (nextstep.js); copy, paste and the like then fold away under it.
    const next = n && selectedNodes().length === 1 && nextSteps(n, () => menu.remove());
    const rest = next ? el("details", "menu-rest") : menu;
    if (next) {
      rest.append(el("summary", "", "Copy, delete …"));
      rest.ontoggle = () => keepMenuIn(menu);
      menu.append(next, rest);
    }
    const item = (text, keys, enabled, run) => {
      const b = el("button", "");
      b.append(el("span", "", text), el("kbd", "", keys));
      b.setAttribute("role", "menuitem");
      b.disabled = !enabled;
      b.onclick = () => {
        menu.remove();
        run();
      };
      rest.append(b);
    };
    const what = count > 1 ? `${count} nodes` : "node";
    rest.append(
      el(
        "div",
        "ai-menu-title",
        count
          ? `Selected: ${count > 1 ? `${count} nodes` : selectedNodes()[0].label}`
          : "Canvas",
      ),
    );
    item(`Copy ${what}`, "Ctrl+C", count, copyNodes);
    item(`Cut ${what}`, "Ctrl+X", count, () => {
      copyNodes();
      deleteSelectedNode(true);
    });
    item(`Duplicate ${what}`, "Ctrl+D", count, () => pasteNodes(copyNodes()));
    item(
      clip
        ? `Paste ${clip.nodes.length > 1 ? `${clip.nodes.length} nodes` : "node"} here`
        : "Paste here",
      "Ctrl+V",
      !!clip,
      () => pasteNodes(clip, at),
    );
    item(`Delete ${what}`, "Del", count, deleteSelectedNode);
    item("Select all on this tab", "Ctrl+A", flow.nodes.some(onTab), () =>
      selectNodes(
        flow.nodes.filter(onTab).map((m) => m.id),
        selected,
      ),
    );
    rest.append(
      el(
        "div",
        "ai-menu-hint",
        "Ctrl/Shift+click or drag a box to select several · Shift + right-click: browser menu",
      ),
    );
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(event.clientX, innerWidth - r.width - 8) + "px";
    menu.style.top = Math.min(event.clientY, innerHeight - r.height - 8) + "px";
    if (!next) menu.querySelector("button:not(:disabled)")?.focus();
  });
})();
// Saved-flow library. Click a row (or its checkbox) to select it, Shift-click to
// select a range, or press and drag across rows to select/deselect several.
async function openLibrary() {
  const area = el("div");
  const flows = await api("flows");
  // Flows kept in this browser only are apart (browserfiles.js).
  const here = browserFilesRead(localStorage).length;
  const inBrowser = el("button", "", `In this browser only${here ? ` (${here})` : ""} …`);
  inBrowser.title = "Up to 5 flows kept in this browser under a name, not in Microflow";
  inBrowser.onclick = () => openBrowserFiles();
  area.append(inBrowser);
  if (!flows.length) {
    area.append(el("p", "", "No saved flows yet."));
    return modal("Saved flows", area);
  }
  const picked = new Set();
  let anchor = null,
    painting = null; // true = selecting, false = deselecting while dragging
  const bar = el("div", "library-bar");
  const all = el("input");
  all.type = "checkbox";
  all.setAttribute("aria-label", "Select all flows");
  const count = el("span", "muted");
  const removeMany = el("button", "danger");
  bar.append(all, count, removeMany);
  const list = el("div", "library-list");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-multiselectable", "true");
  const rows = flows.map((f, i) => {
    const row = el("div", "saved-row selectable");
    row.setAttribute("role", "option");
    const box = el("input");
    box.type = "checkbox";
    box.tabIndex = -1;
    box.setAttribute("aria-hidden", "true");
    const name = el("strong", "", f.name);
    if (f.id === flow.id) name.append(el("span", "tag", "OPEN"));
    // With accounts: whose flow it is, and whether it is a shared example.
    const me = typeof currentUser === "function" ? currentUser() : null;
    if (f.shared) name.append(el("span", "tag shared", "SHARED EXAMPLE"));
    const meta = el(
      "span",
      "muted",
      `${f.owner && !f.mine ? "by " + f.owner + " · " : ""}${f.tests ? f.tests + " tests · " : ""}${new Date(f.updated).toLocaleString()}`,
    );
    const open = el("button", "", "Open");
    open.onclick = attempt(async () => {
      if (await loadFlow(f.id)) $("modal").close();
    });
    const asTab = el("button", "", "Add as tab");
    asTab.title = "Copy this flow into a new tab of the open flow";
    asTab.disabled = f.id === flow.id;
    asTab.onclick = attempt(async () => {
      addFlowAsTab(await api("flows/" + encodeURIComponent(f.id)));
      $("modal").close();
      toast(`“${f.name}” added as a tab. Save to keep it.`);
    });
    const remove = el("button", "", "Delete");
    remove.onclick = () => confirmDeleteFlows([f], openLibrary);
    // Only the owner (or an admin) may delete; others save a copy instead.
    const writable = !me || me.admin || f.mine !== false;
    remove.hidden = !writable;
    if (!writable) remove.title = "A shared example: open it and save to get your own copy";
    const extra = [];
    if (f.id === flow.id) {
      const earlier = el("button", "", "History");
      earlier.title = "Earlier versions of this flow: every Save keeps one (the latest 50)";
      earlier.onclick = () => $("history").click(); // panels.js
      extra.push(earlier);
    }
    if (me?.admin) {
      const share = el("button", "", f.shared ? "Unshare" : "Share");
      share.title = f.shared
        ? "Stop showing this flow to all users"
        : "Show this flow to all users as a read-only example (they save their own copy)";
      share.onclick = attempt(async () => {
        await api(`flows/${encodeURIComponent(f.id)}/share`, { shared: !f.shared });
        toast(f.shared ? `“${f.name}” is no longer shared` : `“${f.name}” is shared with all users`);
        openLibrary();
      });
      extra.push(share);
    }
    row.append(box, name, meta, open, asTab, ...extra, remove);
    row.writable = writable;
    row.set = (on) => {
      on ? picked.add(i) : picked.delete(i);
      box.checked = on;
      row.classList.toggle("picked", on);
      row.setAttribute("aria-selected", String(on));
    };
    row.set(false);
    row.onpointerdown = (event) => {
      if (event.button !== 0 || event.target.closest("button")) return;
      event.preventDefault(); // no text selection while dragging
      if (event.shiftKey && anchor !== null) {
        const [from, to] = [anchor, i].sort((x, y) => x - y);
        for (let k = from; k <= to; k++) rows[k].set(true);
      } else {
        painting = !picked.has(i);
        row.set(painting);
        anchor = i;
      }
      update();
    };
    row.onpointerenter = () => {
      if (painting === null) return;
      row.set(painting);
      update();
    };
    list.append(row);
    return row;
  });
  const stopPainting = () => (painting = null);
  document.addEventListener("pointerup", stopPainting);
  $("modal").addEventListener(
    "close",
    () => document.removeEventListener("pointerup", stopPainting),
    { once: true },
  );
  function update() {
    const n = picked.size;
    count.textContent = n
      ? `${n} of ${flows.length} selected`
      : `${flows.length} flow${flows.length === 1 ? "" : "s"} · click or drag to select`;
    all.checked = n === flows.length;
    all.indeterminate = n > 0 && n < flows.length;
    removeMany.textContent = `Delete selected (${n})`;
    removeMany.disabled = !n;
  }
  all.onchange = () => {
    rows.forEach((r) => r.set(all.checked));
    update();
  };
  removeMany.onclick = () => {
    const chosen = [...picked].sort((x, y) => x - y);
    if (chosen.some((k) => !rows[k].writable))
      return toast("Some selected flows are shared examples of other users: you can only delete your own.");
    confirmDeleteFlows(chosen.map((k) => flows[k]), openLibrary);
  };
  // Keyboard: Ctrl/Cmd+A selects all, Delete removes the selection.
  list.tabIndex = 0;
  list.onkeydown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      rows.forEach((r) => r.set(true));
      update();
    } else if (event.key === "Delete" && picked.size) removeMany.click();
  };
  update();
  area.append(bar, list);
  modal("Saved flows", area);
  list.focus({ preventScroll: true }); // the buttons above it stay in sight
}
// (Open, next to Save: browserfiles.js.)
// Undo: undo.js.
$("undo").onclick = undo;
// Clear: everything on this tab (nodes and their connections), undoable.
$("clearConnections").onclick = () => {
  const here = new Set(flow.nodes.filter(onTab).map((n) => n.id));
  const wires = flow.edges.filter((e) => here.has(e.from) || here.has(e.to));
  if (!here.size && !wires.length) return toast("This tab is already empty.");
  remember(`clear ${tabName(currentTab) || "this tab"}`);
  flow.nodes = flow.nodes.filter((n) => !here.has(n.id));
  flow.edges = flow.edges.filter((e) => !here.has(e.from) && !here.has(e.to));
  selected = selectedLink = pending = null;
  alsoSelected = new Set();
  changed();
  render();
  if (!$("nodePanel").hidden) showNode();
  toast(
    `Cleared ${here.size} node${here.size === 1 ? "" : "s"} and ${wires.length} connection${wires.length === 1 ? "" : "s"}. Undo with Ctrl+Z.`,
  );
};
// The runtime mode menu is gone: two buttons choose instead. ▶ Simulate runs the
// flow on this PC ("host"); ▶ Start real runs it on the board ("emulate": real pins,
// and pins set to I/O Simulated driven from this PC). The hidden list reports the
// last one pressed to the code that still asks; anything else counts as the board.
{
  let runMode = "emulate";
  Object.defineProperty($("runtimeMode"), "value", {
    get: () => runMode,
    set: (v) => (runMode = v === "host" ? "host" : "emulate"),
    configurable: true,
  });
}
$("start").onclick = attempt(async () => {
  showConsole("sim"); // the console follows what runs
  const mode = $("runtimeMode").value;
  // A camera flow sending pictures to the PC's Screen: the serial connection is
  // checked first (usbpics.js). Connecting starts inside the click.
  if (usbPicturesWanted()) {
    setConsolePaused(false);
    return usbPictureTest(serialConnected() ? null : $("serialConnect").onclick());
  }
  if (mode === "emulate") {
    setConsolePaused(false);
    return startEmulation(); // emulate.js
  }
  await stopEmulation();
  // Real board: the Device ID set, else the board last uploaded to or on USB.
  const deviceId =
    $("deviceId").value.trim() ||
    (mode === "device" ? boardTarget || chipLast?.id || "" : "");
  const status = await api("runtime/start", {
    flow: chipFlow(),
    broker: broker(),
    mode,
    deviceId,
  });
  setConsolePaused(false);
  resetTestDevices();
  showSimPins(mode === "host" ? status.pins : null, status.lcd);
  toast(
    mode === "host"
      ? "Simulation started. Edits take effect after restarting."
      : `Monitoring the board ${deviceId}. ▶, Push button and Switch now trigger it over MQTT.`,
  );
});
// Runs the flow on this PC. A flow without MQTT nodes needs no broker.
$("simulate").onclick = attempt(async () => {
  showConsole("sim"); // the console follows what runs
  // Radio boxes using MQTT need the broker; ESP-NOW and I2C do not.
  const offline = !flow.nodes.some(
    (n) =>
      n.type.startsWith("mqtt-") && (n.config.protocol || "mqtt") === "mqtt",
  );
  await stopEmulation();
  $("runtimeMode").value = "host";
  webUrlsChanged();
  const status = await api("runtime/start", {
    flow: chipFlow(),
    broker: offline ? undefined : broker(),
    mode: "host",
    deviceId: $("deviceId").value.trim(),
    offline,
  });
  setConsolePaused(false);
  resetTestDevices();
  showSimPins(status.pins, status.lcd);
  render(); // a restart may bring new GPIO inputs (PUSH / SWITCH on their boxes)
  toast(
    offline
      ? "Simulation running on this PC. Edits take effect after restarting."
      : "Simulation running on this PC with MQTT. Edits take effect after restarting.",
  );
});
// The bottom bar's real-board choice and the Device panel's "PC input emulation
// (USB)" say the same thing, so they stay in step (and Upload builds what the bar
// shows): Real board = a normal build, Real board + PC inputs = an emulation build,
// which exists only as a debug build. Simulate on this PC leaves the checkbox as is.
function emulateFollowsMode() {
  const mode = $("runtimeMode").value;
  if (mode === "host") return;
  const want = mode === "emulate";
  if ($("emulate").checked === want) return;
  $("emulate").checked = want;
  if (want && $("buildProfile").value === "release") {
    $("buildProfile").value = "debug";
    $("buildProfile").dispatchEvent(new Event("change"));
    toast("PC inputs need a debug build: Build profile set to Debug.");
  }
  saveSettings();
}
function modeFollowsEmulate() {
  const mode = $("runtimeMode").value;
  const want = $("emulate").checked ? "emulate" : "device";
  if (mode === "host" || mode === want) return;
  $("runtimeMode").value = want;
  $("runtimeMode").dispatchEvent(new Event("change"));
  saveSettings();
}
// Choosing where the flow runs ends a run that no longer matches: GPIO input boxes
// lose their PUSH / SWITCH (or PC input) controls and pin levels and look as normal;
// ▶ Start runs the flow the new way.
async function runModeChanged() {
  const mode = $("runtimeMode").value;
  const simulating = !!simPins; // the PC simulation is running
  const emulating = typeof emuActive !== "undefined" && emuActive;
  if (!(simulating && mode !== "host") && !(emulating && mode !== "emulate"))
    return;
  try {
    if (emulating) await stopEmulation();
    if (simulating) await api("runtime/stop", {});
  } catch (e) {
    toast(e.message);
  }
  showSimPins(null); // at once, without waiting for the "stopped" event
  nodeValues.clear();
  for (const v of document.querySelectorAll(".node-value")) v.textContent = "";
  render();
  toast(
    `${simulating ? "PC simulation" : "PC inputs"} stopped: the GPIO boxes are back to normal. Press ▶ Start to run on ${$("runtimeMode").selectedOptions[0].textContent.trim()}.`,
  );
}
// Checks the serial link and the board, then starts PC input emulation (emulate.js).
// Connecting must start inside the click: Web Serial asks for the port only then.
$("realSim").onclick = () =>
  attempt(
    () =>
      showConsole("sim") ||
      realSimulation(boardLinked() ? null : $("serialConnect").onclick()),
  )();
$("stop").onclick = attempt(async () => {
  setConsolePaused(true);
  await stopEmulation();
  await api("runtime/stop", {});
});
$("pauseLog").onclick = () => setConsolePaused(!consolePaused);
$("clearLog").onclick = () => {
  discardPendingSerialLog();
  $("log").replaceChildren();
};
function warningList(warnings = []) {
  const box = el("div", "board-check");
  for (const w of warnings) box.append(el("div", "check-warning", "! " + w));
  return box;
}
function sizeReport(size = {}) {
  const box = el("div", "size-report");
  for (const [key, text] of [
    ["flash", "Flash"],
    ["ram", "RAM"],
  ]) {
    const s = size[key];
    if (!s) continue;
    const pct = Math.round((s.used / s.max) * 100);
    const bar = el(
      "div",
      "meter" + (pct >= 90 ? " hot" : pct >= 75 ? " warm" : ""),
    );
    bar.style.setProperty("--pct", pct + "%");
    box.append(
      el("span", "", text),
      bar,
      el(
        "span",
        "",
        `${(s.used / 1024).toFixed(1)} / ${(s.max / 1024).toFixed(0)} KB · ${pct}%`,
      ),
    );
  }
  return box;
}
// The resource check done before uploading (lib/resources.js): program, RAM, the
// camera's PSRAM and the CPU, one line each with ✓ / ⚠ / ✗.
function resourceReport(resources) {
  const box = el("div", "resource-report");
  if (!resources?.items?.length) return box;
  box.append(el("b", "", "Checked before uploading"));
  for (const i of resources.items) {
    const row = el("div", "resource-row " + i.level);
    row.append(
      el("span", "resource-mark", i.level === "ok" ? "✓" : i.level === "warn" ? "⚠" : "✗"),
      el("span", "resource-name", i.name),
      el("span", "resource-text", i.text),
    );
    box.append(row);
  }
  return box;
}
$("source").onclick = attempt(async () => {
  const { source, build, warnings } = await api("firmware", {
    flow: chipFlow(),
    settings: settings(),
  });
  const area = el("div"),
    button = el("button", "", "Download .ino"),
    pre = el("pre", "", source);
  button.onclick = () => download("microflow.ino", source, "text/plain");
  area.append(
    el(
      "p",
      "muted",
      `Build ${build}. Telemetry reports this ID so you can spot boards running stale firmware.`,
    ),
    warningList(warnings),
    button,
    pre,
  );
  modal("Generated Arduino firmware", area);
});
// ── Progress bar for compiling and uploading (server: lib/progress.js) ──
const fmtTime = (s) =>
  s >= 60
    ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`
    : `${s} s`;
let buildBarHide = null;
// The bar of the open upload window, when it shows one: then that is the only bar.
const windowBar = () => {
  const m = $("modal");
  return m?.open ? [...m.querySelectorAll(".ota-progress")].find((x) => x.offsetParent) || null : null;
};
function buildBar(p) {
  let bar = $("buildBar");
  const inWindow = windowBar();
  if (inWindow) {
    inWindow.style.setProperty("--pct", p.pct + "%");
    inWindow.dataset.text = `${p.label} · ${p.wait ? "" : `${p.pct} % · `}${fmtTime(p.elapsed)}${p.left ? ` · about ${fmtTime(p.left)} left` : ""}`;
    if (bar) bar.hidden = true;
    return;
  }
  if (!bar) {
    bar = el("div", "build-bar");
    bar.id = "buildBar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    const text = el("div", "build-bar-text");
    text.append(el("b"), el("span"));
    const track = el("div", "build-bar-track");
    track.append(el("div", "build-bar-fill"));
    bar.append(text, track);
    document.body.append(bar);
  }
  clearTimeout(buildBarHide);
  bar.hidden = false;
  bar.classList.toggle("failed", !!(p.done && !p.ok));
  bar.classList.toggle("finished", !!(p.done && p.ok));
  bar.classList.toggle("waiting", !!p.wait); // a step without a %
  bar.setAttribute("aria-valuenow", String(p.pct));
  bar.querySelector(".build-bar-fill").style.width = p.pct + "%";
  bar.querySelector("b").textContent =
    `${p.action === "upload" ? "Upload" : "Compile"} · ${p.label}`;
  bar.querySelector("span").textContent = p.done
    ? `${p.ok ? "100 %" : p.pct + " %"} · ${fmtTime(p.elapsed)}`
    : p.wait
    ? fmtTime(p.elapsed)
    : `${p.pct} % · ${fmtTime(p.elapsed)}${p.left != null ? ` · about ${fmtTime(p.left)} left` : " · estimating…"}`;
  // The Compile button counts along only while its own compile runs (it is disabled
  // then, and puts its label back itself). Other compiles, e.g. a browser upload's,
  // show in this bar only, so they cannot leave it at "Compiling 99 %" (the last
  // count before done is at most 99).
  const own = $("compile").disabled;
  if (!p.done) {
    if (p.action === "compile" && own) $("compile").textContent = `Compiling ${p.pct} %`;
  } else {
    if (!own && /^Compiling/.test($("compile").textContent.trim())) $("compile").textContent = "✓ Compile";
    buildBarHide = setTimeout(() => (bar.hidden = true), p.ok ? 4000 : 12000);
  }
}
// Why it did not compile: the compiler's own words, in a window.
function compileFailed(e) {
  const area = el("div");
  const says = el("pre", "compile-says", e.detail || e.message);
  area.append(el("p", "result-head fail", "✗ The program did not compile"), says);
  log({ kind: "error", message: e.message, time: new Date().toISOString() });
  modal("Compile report", area);
  says.scrollTop = says.scrollHeight; // the reason is in the last lines
}
$("compile").onclick = attempt(async () => {
  if (!(await readyToBuild("Compile"))) return; // beforebuild.js
  showConsole("upload");
  $("compile").disabled = true;
  $("compile").textContent = "Compiling…";
  const job = newStopJob(); // stopupload.js
  const stop = stopButton(job);
  $("compile").after(stop);
  try {
    const r = await api("compile", {
      flow: chipFlow(),
      settings: settings(),
      download: true,
      job: job.id,
    }).catch((e) => {
      if (wasStopped(e)) return null;
      return { failed: e };
    });
    if (!r) return toast("Compile stopped.");
    if (r.failed) return compileFailed(r.failed);
    const area = el("div");
    area.append(
      el(
        "p",
        "",
        `Build ${r.build} compiled for ${$("board").selectedOptions[0].text}.`,
      ),
      sizeReport(r.size),
      warningList(r.warnings),
    );
    // The image to flash yourself (guest.js saveFirmware), e.g. with a web flasher.
    if (r.firmware) {
      const get = el("button", "primary", `⬇ Download firmware (${r.firmware.name})`);
      get.onclick = () => saveFirmware(r.firmware);
      area.append(
        get,
        el(
          "p",
          "muted",
          "Flash it at address 0x0 with Espressif's web flasher (espressif.github.io/esptool-js, Chrome or Edge) or esptool, or use Upload → USB on this computer.",
        ),
      );
    }
    modal("Compile report", area);
  } finally {
    stop.remove();
    if (stopJob === job) stopJob = null;
    $("compile").disabled = false;
    $("compile").textContent = "✓ Compile";
  }
});
// USB-to-UART bridge chips by USB vendor ID: the port for uploads and serial on
// boards with two USB sockets (the other is the chip's own USB, VID 0x303A).
const UART_BRIDGES = {
  0x1a86: "CH34x",
  0x10c4: "CP210x",
  0x0403: "FTDI",
  0x067b: "PL2303",
};
// Names a port and says what it is for (Windows lists Espressif's own USB generically).
function portLabel(port) {
  const name = port.manufacturer || "Serial device";
  const vid = parseInt(port.vendorId, 16);
  if (UART_BRIDGES[vid])
    return `${name} · UART port (${UART_BRIDGES[vid]} bridge): upload, serial monitor, Web Serial`;
  if (vid !== 0x303a) return name;
  const pid = parseInt(port.productId, 16);
  if (pid === 0x1001)
    return usbSerialBoard()
      ? "ESP native USB port (USB-Serial-JTAG): upload, serial monitor, Web Serial"
      : "ESP native USB port (USB-Serial-JTAG): upload here and Microflow's serial output is here too";
  return "ESP native USB port (USB OTG, program running)";
}
// Web Serial on a board with two USB sockets: the chip's own USB shows no serial output.
function webSerialPortCheck() {
  const info = browserSerial.port?.getInfo?.() || {};
  const two = boards.find((b) => b.id === $("board").value)?.look?.ports;
  if (two && info.usbVendorId === 0x303a)
    toast(
      "This is the board's native USB socket. Microflow's serial output is here when the firmware was uploaded through this socket; uploaded through the UART socket, it is there (plug the cable into the socket marked UART).",
    );
  else if (two && UART_BRIDGES[info.usbVendorId])
    toast(
      `Connected through the UART socket (${UART_BRIDGES[info.usbVendorId]} bridge).`,
    );
}
$("scan").onclick = attempt(async () => {
  // This lists the server's ports: a guest has none, and Web Serial picks its port
  // in the browser's own list when connecting.
  if (await isGuest())
    throw Error(
      "You are a guest, so this list (the server's COM ports) stays empty. Log in (round badge, bottom left) to use this PC's ports, or choose Serial transport → Web Serial and click Connect serial to pick your port.",
    );
  // Every port, what uses it and the board on it, to use or disconnect (connections.js).
  if (typeof connectionsWindow === "function") return connectionsWindow();
  if ($("serialTransport").value === "browser")
    return toast("Web Serial: click Connect serial, then pick the port (e.g. COM4) in the browser's list.");
  const ports = await api("serial/ports");
  if (!ports.length) {
    toast("No serial ports found. Check the USB data cable and driver.");
    return;
  }
  const area = el("div");
  const two = boards.find((b) => b.id === $("board").value)?.look?.ports;
  if (two)
    area.append(
      el(
        "p",
        "muted",
        "This board has two USB sockets: the one marked UART (a CH34x or CP210x bridge) and the chip's own USB. Either works for uploads; the firmware's serial output (serial monitor, Web Serial, terminal) is on the socket it was uploaded through.",
      ),
    );
  for (const port of ports) {
    const row = el("div", "saved-row");
    row.append(el("strong", "", `${port.path} · ${portLabel(port)}`));
    const choose = el("button", "", "Use port");
    choose.onclick = () => {
      $("serialPort").value = port.path;
      // Kept in the chip and this browser's settings, as typing it is (change event):
      // otherwise the chip's old port (COM4) came back when the panel was shown again.
      saveSettings();
      updateSerialUI(serialConnected(), `Port ${port.path} chosen. Click Connect serial or Upload.`);
      $("modal").close();
    };
    row.append(choose);
    area.append(row);
  }
  modal("Choose a serial port", area);
});
let localSerialPath = null; // the server's open port (Local serial), e.g. COM4
let localSerialConnected = false,
  serialBusy = false;
const webSerialSupported = window.isSecureContext && !!navigator.serial;
// The Web Serial connection of the chip on screen (seriallink.js: one per chip, shared
// with the chip's pane in ↥ Upload & 🧪 Test).
let browserSerial = serialLinkFor(currentChipId());
// Top bar: the serial connection and the chip it reaches, e.g. "Chip 1 · connected ·
// COM4". The chip is the one whose Device panel has that port, else the chip on screen.
// Web Serial does not tell the COM number, so it shows the USB bridge instead.
function serialBadge() {
  const badge = $("serialBadge");
  if (!badge) return;
  const web = $("serialTransport").value === "browser";
  const on = serialConnected();
  if (typeof rebootButton === "function") {
    rebootButton(); // panels.js
    ioModeShow(); // iopanel.js
  }
  // Over the LAN only (Connect LAN, no USB serial): its address.
  if (!on && typeof lanConnected === "function" && lanConnected()) {
    const chips = chipsOf();
    const chip = chips.find((c) => c.id === currentChipId()) || chips[0];
    badge.classList.add("on");
    badge.querySelector(".serial-badge-text").textContent = `${chip.name} · LAN ${lanHost} connected`;
    badge.querySelector(".serial-badge-off").hidden = false;
    badge.title = `Connected over the LAN: http://${lanHost}/ (status, test terminal, PC inputs). Click ✕ Disconnect to end it, elsewhere to open the Device panel.`;
    return;
  }
  let where = "";
  if (on && web) {
    const info = browserSerial.port?.getInfo?.() || {};
    const bridge = UART_BRIDGES[info.usbVendorId] || (info.usbVendorId === 0x303a ? "native USB" : "");
    where = browserSerial.port?.comName || `Web Serial${bridge ? ` (${bridge})` : ""}`;
  } else if (on) where = localSerialPath || $("serialPort").value.trim() || "serial";
  const chips = chipsOf();
  const chip =
    (on && !web && chips.find((c) => c.serialPort && c.serialPort === where)) ||
    chips.find((c) => c.id === currentChipId()) ||
    chips[0];
  badge.classList.toggle("on", on);
  badge.querySelector(".serial-badge-text").textContent = on
    ? `${chip.name} · ${where} connected · ${$("baudRate").value} baud`
    : `${chip.name} not connected`;
  badge.querySelector(".serial-badge-off").hidden = !on;
  badge.title = on
    ? `${$("serialStatus").textContent}. Click ✕ Disconnect to close the port, elsewhere to see all connections (🔌 Connections).`
    : "No serial connection. Click to see every port and connect one (🔌 Connections).";
}
// ✕ Disconnect on the badge closes the port (the Connect serial button's toggle);
// anywhere else opens the Device panel.
$("serialBadge").onclick = (event) => {
  if (event.target.closest(".serial-badge-off")) {
    if (serialConnected()) {
      if (!serialBusy) $("serialConnect").onclick();
    } else if (lanConnected()) $("lanConnect").onclick();
    return;
  }
  // Every port and what uses it (connections.js), with Disconnect for each.
  if (typeof connectionsWindow === "function") connectionsWindow().catch((e) => toast(e.message));
  else $("deviceTab").click();
};
setTimeout(serialBadge);
// Just connected: ask the board to say hello (its start-up lines, network and page
// addresses). A board on the chip's own USB printed them before the terminal could
// listen (lib/flow.js helloCode). Older firmware answers "unknown command".
let serialWasConnected = false;
function serialHello(connected) {
  // (Not while webflash.js watches a board start after an upload: it asks itself.)
  if (connected && !serialWasConnected && !browserSerial.peeking)
    // 2 s: a board restarted by the upload is running by then (if its network comes
    // later, it prints "connected" itself while the terminal listens).
    setTimeout(() => serialConnected() && chipSend("hello\n").catch(() => {}), 2000);
  serialWasConnected = connected;
}
function updateSerialUI(connected, message) {
  serialHello(connected);
  // The Test window's Connect buttons: a chip's port open here is not free there.
  if (typeof testWin !== "undefined") for (const p of testWin.panes) p.showConnect?.();
  if (connected && typeof clearPortMissing === "function") clearPortMissing(); // panels.js
  setTimeout(serialBadge);
  setTimeout(chipMonitor); // panels.js; show/hide the chip status card
  setTimeout(termInfo);
  if (typeof serialMonSync === "function") setTimeout(serialMonSync); // serialmon.js
  $("serialStatus").textContent = message;
  // A pair: Connect (greyed while connected, naming the port) and Disconnect.
  const where =
    $("serialTransport").value === "browser"
      ? browserSerial.port?.comName || UART_BRIDGES[browserSerial.port?.getInfo?.()?.usbVendorId] || "Web Serial"
      : localSerialPath || $("serialPort").value.trim();
  $("serialConnect").textContent = connected ? `Connected${where ? " " + where : ""}` : "Connect serial";
  $("serialConnect").classList.toggle("tw-connected", connected);
  $("serialConnect").disabled = connected || serialBusy;
  $("serialDisconnect").disabled = !connected || serialBusy;
  $("serialSend").disabled = !connected || serialBusy;
  $("serialTransport").disabled = connected || serialBusy;
  $("baudRate").disabled = serialBusy; // can change while connected
  $("baudAuto").disabled = !connected || serialBusy;
  baudControls();
  $("serialPort").disabled = connected || serialBusy;
  // Web site on another computer: the field names a port of the server PC, not this one's.
  $("serialPort").hidden = usbIsHere(); // serverpc.js
  $("serialPortHere").hidden = !usbIsHere();
  $("scan").hidden = usbIsHere(); // ↻ lists the server PC's ports; Connect serial lists this computer's
  if (typeof usbChipShow === "function") usbChipShow(); // usbsection.js
  $("scan").disabled = connected || serialBusy;
  if ($("chipInfo")) $("chipInfo").disabled = serialBusy; // chipinfo.js closes the monitor itself
}
// Boards whose USB port is the chip's own USB serial: the baud
// rate is ignored there, so the baud controls are switched off.
const USB_BAUD_NOTE =
  "Not used on this board: its USB port is the chip's built-in USB serial, so any baud rate works.";
const BAUD_AUTO_TITLE =
  "Try common baud rates and keep the one that gives readable text";
function usbSerialBoard() {
  return !!boards.find((b) => b.id === $("board").value)?.usbSerial;
}
function baudControls() {
  const usb = usbSerialBoard();
  if (usb && $("baudRate").value !== "115200") {
    $("baudRate").value = "115200"; // the firmware's rate; keeps the status hints quiet
    saveSettings();
  }
  $("baudRate").disabled = usb || serialBusy;
  $("baudAuto").disabled = usb || serialBusy || !serialConnected();
  $("baudRate").title = usb ? USB_BAUD_NOTE : "";
  $("baudAuto").title = usb ? USB_BAUD_NOTE : BAUD_AUTO_TITLE;
}
function serialConnected() {
  return $("serialTransport").value === "browser"
    ? !!browserSerial.port
    : localSerialConnected;
}
$("serialTransport").onchange = () => {
  updateSerialUI(
    serialConnected(),
    $("serialTransport").value === "browser"
      ? webSerialSupported
        ? "Choose a browser port when you connect."
        : "Web Serial is unavailable here. Choose Local serial, or open this app in Chrome/Edge."
      : "Local serial works without Arduino CLI.",
  );
};
$("serialConnect").onclick = attempt(async () => {
  if (serialBusy) return;
  const connecting = !serialConnected();
  serialBusy = true;
  updateSerialUI(
    !connecting,
    connecting ? "Connecting serial…" : "Disconnecting serial…",
  );
  try {
    if ($("serialTransport").value === "browser") {
      if (connecting) {
        await browserSerial.connect(Number($("baudRate").value));
        webSerialPortCheck();
      } else await browserSerial.disconnect();
    } else {
      if (connecting && !$("serialPort").value.trim())
        throw Error(
          "Choose a serial port using ↻, or enter COM4 in the port field.",
        );
      const status = await api(
        connecting ? "serial/connect" : "serial/disconnect",
        connecting
          ? {
              path: $("serialPort").value.trim(),
              baudRate: Number($("baudRate").value),
            }
          : {},
      );
      localSerialConnected = status.connected;
      localSerialPath = status.path || null;
      updateSerialUI(
        status.connected,
        status.connected
          ? `Serial connected: ${status.path} · ${status.baudRate} baud`
          : "Serial disconnected",
      );
    }
  } catch (error) {
    const message =
      error.name === "NotFoundError"
        ? "Port selection cancelled. Click Connect serial to try again."
        : error.message;
    updateSerialUI(serialConnected(), message);
    throw Error(message);
  } finally {
    serialBusy = false;
    updateSerialUI(serialConnected(), $("serialStatus").textContent);
  }
});
// Disconnect: the same handler, which closes the port when it is open.
$("serialDisconnect").onclick = () => {
  if (serialConnected() && !serialBusy) $("serialConnect").onclick();
};
$("serialSendForm").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    const text = $("serialMessage").value + "\n";
    if ($("serialTransport").value === "browser")
      await browserSerial.send(text);
    else await api("serial/send", { text });
    log({
      kind: "serial",
      message: "Serial →",
      payload: text,
      time: new Date().toISOString(),
    });
    $("serialMessage").value = "";
  })();
};
if (!webSerialSupported)
  $("serialStatus").textContent =
    "Web Serial is unavailable here. Local serial is ready.";
// Opened as a web site from another computer: the board is on that computer's USB, so
// Web Serial comes first; Local serial means the server PC's ports, and says so.
if (awayFromServer()) {
  $("serialTransport").querySelector('option[value="local"]').textContent = "Server PC's port";
  if (webSerialSupported) {
    $("serialTransport").value = "browser";
    // After the other scripts: the UI update uses them (panels.js, usbsection.js).
    document.addEventListener("DOMContentLoaded", () => $("serialTransport").onchange());
  }
}
// Guests cannot use this server's ports (lib/auth.js): their board is on their own
// computer, which only Web Serial reaches.
isGuest().then(async (guest) => {
  if (!guest) return;
  // The answer can come before the other scripts are in: the UI update uses them.
  if (document.readyState === "loading")
    await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));
  const local = $("serialTransport").querySelector('option[value="local"]');
  local.disabled = true;
  local.textContent = "Local serial (log in)";
  $("serialTransport").value = "browser";
  $("serialTransport").onchange();
  if (!webSerialSupported)
    $("serialStatus").textContent =
      "Open this page in Chrome or Edge (on a computer, over https) to reach your board with Web Serial.";
});
// The server's port, as it is now. Called at start, when the event stream reconnects
// and when the tab is shown again: a page that missed "Serial disconnected" (server
// restarted, board unplugged meanwhile) would keep showing "Connected COM4" with the
// port field locked.
function syncSerialStatus() {
  if (serialBusy) return Promise.resolve();
  return api("serial/status")
    .then((status) => {
      const was = localSerialConnected;
      localSerialConnected = status.connected;
      localSerialPath = status.path || null;
      if (status.connected && !usbIsHere()) {
        $("serialPort").value = status.path;
        $("baudRate").value = String(status.baudRate);
        if ($("serialTransport").value === "local")
          updateSerialUI(true, `Serial connected: ${status.path} · ${status.baudRate} baud`);
      } else if (was && $("serialTransport").value === "local")
        updateSerialUI(false, "Serial disconnected");
    })
    .catch((error) => {
      $("serialStatus").textContent = error.message;
    });
}
syncSerialStatus();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) syncSerialStatus();
});
// Exported flows leave passwords out (Advanced settings such as a broker password):
// the file is meant for sharing. Saved flows on this PC keep them.
// A file of the flow to keep or to pass on; Import opens it again. As Save, it keeps
// the board (one chip) and an unticked Use MQTT, so the import sets them up again.
// The name offered is the flow's and the day, e.g. "Greenhouse 2026-12-03.json".
$("export").onclick = attempt(async () => {
  const copy = structuredClone(flow);
  copy.name = $("flowName").value.trim() || copy.name;
  copy.board = $("board").value;
  copy.deviceId = $("deviceId").value.trim();
  delete copy.partner; // the other board's project is on this PC only
  if (!$("mqttOn").checked) copy.mqtt = false;
  const day = new Date().toLocaleDateString("sv"); // 2026-12-03
  const name = fileNameOf(copy.name);
  let removed = 0;
  for (const n of copy.nodes)
    for (const f of catalog[n.type]?.fields || [])
      if (f.type === "secret" && n.config[f.key]) {
        n.config[f.key] = "";
        removed++;
      }
  const file = await saveFileAs(`${name} ${day}.json`, JSON.stringify(copy, null, 2));
  if (!file) return;
  toast(
    `Saved as “${file.name}” in ${file.where}: Import opens it again.${
      removed ? ` Without ${removed} password${removed > 1 ? "s" : ""}: enter ${removed > 1 ? "them" : "it"} again after importing.` : ""
    }`,
  );
});
// A new, empty flow on the canvas. Unsaved changes are lost, so it asks first.
$("newFlow").onclick = () => {
  if (
    dirty &&
    !confirm(
      `Start a new flow?

“${$("flowName").value || flow.name}” has unsaved changes: they will be lost. Cancel, then Save (or Export) to keep them.`,
    )
  )
    return;
  resetDeletedFlow();
  if (typeof syncProduct === "function") syncProduct(); // a ready-made board becomes the bare board
  toast("New flow: the parts and nodes are cleared, the board stays. Open has your saved flows.");
};
$("import").onclick = () => $("fileInput").click();
$("fileInput").onchange = attempt(async () => {
  const file = $("fileInput").files[0];
  if (!file) return;
  const imported = JSON.parse(await file.text());
  // Checked before asking, so a bad file never costs the flow on screen.
  await api("validate", imported);
  if (dirty && !confirm("Replace current flow and discard unsaved changes?"))
    return;
  await showOpenedFlow(imported, "Imported flow");
  $("fileInput").value = "";
});
// Puts a flow from a file (Import, or Open's browser files) on the canvas as a new,
// unsaved flow: Save then keeps it in Microflow.
async function showOpenedFlow(doc, fallbackName) {
  const normalized = await api("validate", doc);
  delete normalized.id;
  // A file with several chips becomes one saved project each (pair.js).
  if (normalized.chips?.length) {
    dirty = false;
    return void (await loadFlow(await splitSaved({ name: fallbackName, ...normalized }, false)));
  }
  flow = normalized;
  currentTab = null;
  showFlowInUrl();
  $("flowName").value = flow.name || fallbackName;
  selected = null;
  selectedLink = null;
  pending = null;
  changed();
  await openedFlow();
  if (boardNote) toast(boardNote);
}
window.addEventListener("beforeunload", (e) => {
  if (dirty && !PANE) {
    e.preventDefault();
    e.returnValue = "";
  }
});
window.addEventListener("resize", wires);
async function init() {
  const meta = await api("catalog");
  // A guest's flow comes from this browser, at once: the other scripts must be there first.
  if (document.readyState === "loading")
    await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));
  catalog = meta.nodes;
  partTypes = meta.parts || {};
  boards = meta.boards;
  // The language new flows start with (the starting flow too, until it is saved).
  const saved = await api("settings").catch(() => ({}));
  if (saved.language === "nodered" || saved.language === "arduino")
    appSettings.language = saved.language;
  if (!flow.id && !flow.language) flow.language = appSettings.language;
  reservedNames = new Set(meta.reserved || []);
  ioPanel.ownLed = !!meta.ownLed; // iopanel.js
  $("board").replaceChildren(
    ...boards.map((b) => {
      const o = el("option", "", b.label);
      o.value = b.id;
      return o;
    }),
  );
  const firstVisit = !/"netOn"/.test(localStorage.getItem("microflow.settings") || "");
  restoreSettings();
  // A visitor's first program is a board on USB: no network or broker to fill in. Ticking
  // MQTT, Web page … on the chip switches it on (chipuses.js).
  if (firstVisit && (await isGuest())) {
    $("netOn").checked = false;
    mqttOptionState();
  }
  currentBoard = $("board").value;
  $("runtimeMode").addEventListener("change", webUrlsChanged);
  $("runtimeMode").addEventListener("change", runModeChanged);
  $("runtimeMode").addEventListener("change", emulateFollowsMode);
  $("emulate").addEventListener("change", modeFollowsEmulate);
  // A release build has no PC inputs: the bar goes back to Real board.
  $("buildProfile").addEventListener("change", () => {
    if ($("buildProfile").value === "release" && $("runtimeMode").value === "emulate") {
      $("runtimeMode").value = "device";
      $("runtimeMode").dispatchEvent(new Event("change"));
    }
  });
  emulateFollowsMode(); // settings saved before they were linked may disagree
  checkServerCode();
  // Microflow may be updated while this page is open: the red bar then comes by itself.
  if (!PANE) {
    setInterval(() => document.hidden || checkServerCode(), 30000);
    window.addEventListener("focus", () => checkServerCode());
  }
  $("deviceId").addEventListener("change", webUrlsChanged);
  refreshDeviceIps();
  await restoreWifi();
  buildPalette();
  // PARTS may have been drawn before the part types came (a guest's page is that quick).
  if (typeof buildPartPalette === "function") buildPartPalette();
  showBoard();
  const params = new URLSearchParams(location.search);
  if (params.has("flow")) {
    dirty = false; // nothing edited yet: the starter flow is not worth a prompt
    try {
      await loadFlow(params.get("flow"));
    } catch (e) {
      toast(`Flow not found, showing a new flow: ${e.message}`);
      resetDeletedFlow();
    }
  } else if (params.has("new")) resetDeletedFlow();
  else if (!flow.nodes.length) {
    // The empty starter flow: nothing edited, so no "unsaved changes" prompt (it
    // stopped the Device list from switching until the flow was saved).
    dirty = false;
    $("saveState").textContent = "New flow";
  }
  render();
  undoRebase(); // the first edit is compared with this
  linuxTargetFromLink();
  const status = await api(
    "runtime/status?chip=" + encodeURIComponent(currentChipId()),
  );
  if (status.running && status.mode === "host")
    showSimPins(status.pins, status.lcd);
  updateTestsButton();
  // ☰ on another page (topbar.js): /?app&do=<a tool of the menu>.
  const tool = params.get("do");
  if (["devices", "deployments", "brokerBoard", "remoteInstaller", "settings"].includes(tool)) {
    params.delete("do"); // a reload does not open it again
    history.replaceState(null, "", location.pathname + (String(params) ? "?" + params : "") + location.hash);
    $(tool).click();
  }
  // Board Doctor's "Install a broker on a chip" opens the broker board window.
  if (params.has("brokerBoard")) {
    params.delete("brokerBoard"); // a reload does not open it again
    history.replaceState(null, "", location.pathname + (String(params) ? "?" + params : "") + location.hash);
    $("brokerBoard").click();
  }
}
// From Remote Installer (Luckfox > Microflow > Open Microflow for this board):
// /?linuxHost=<ip>&linuxUser=<user> fills in the board for the Luckfox upload dialog.
// It is only remembered (nothing connects or uploads): any page can open such a link.
// (public/remoteinstaller.js parses it.)
function linuxTargetFromLink() {
  const link = linuxTargetOf(location.search);
  if (!link) return null;
  // Keep other parameters (flow=…), drop these so a reload does not apply them again.
  history.replaceState(null, "", location.pathname + (link.rest ? "?" + link.rest : "") + location.hash);
  if (link.error) return toast(link.error), null;
  const { host, user } = link;
  localStorage.setItem("microflow.linux.host", host);
  if (user) localStorage.setItem("microflow.linux.user", user);
  const linux = boards.find((b) => b.id === $("board").value)?.linux;
  toast(
    `Luckfox ${host}${user ? " (user " + user + ")" : ""} is set for Upload (SSH).` +
      (linux ? " Press Upload." : " Choose the Luckfox board in the Device panel, then Upload."),
  );
  return { host, user };
}
const appReady = init().catch((e) => toast(e.message));
