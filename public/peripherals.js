// ── Design panes: PERIPHERAL DEVICES | CPU PROGRAM ──────────────────────────
// The workspace is two panes side by side with a vertical bar between them:
//  • Peripheral devices: the board design. The CPU is one component in the middle
//    and every part wired to it sits around it: inputs (sensors, buttons) on the
//    left, outputs (LEDs, motors, displays) on the right, each joined by a wire to
//    the pin it uses.
//  • CPU program: the flow that runs inside the chip (the canvas, app.js).
// Drag the bar to resize (double-click resets), ⇄ swaps the panes left ↔ right,
// and ⧉ Float moves the peripheral pane into its own window, e.g. on a second
// monitor; closing that window (or ◧ Dock) brings it back.
//
// Step 1 of splitting the program in two: the parts shown are the chip's hardware
// nodes (GPIO, PWM, Input / Output device…), laid out for you; clicking a part
// selects its node. All elements are kept as references (not looked up by id), so
// the pane keeps working when it is floated into another window.
const design = { ratio: 0.4, swapped: false, floated: null };
try {
  const r = Number(localStorage.getItem("microflow.designRatio"));
  if (r >= 0.15 && r <= 0.8) design.ratio = r;
  design.swapped = localStorage.getItem("microflow.designSwapped") === "1";
} catch {}
const peri = {
  pane: $("periPane"),
  head: $("periHead"),
  body: $("periBody"),
  stage: $("periStage"),
  wires: $("periWires"),
  sub: $("periSub"),
  float: $("periFloat"),
  foot: $("periFoot"),
};
function saveDesign() {
  try {
    localStorage.setItem("microflow.designRatio", String(design.ratio));
    localStorage.setItem("microflow.designSwapped", design.swapped ? "1" : "0");
  } catch {}
}
function layoutDesign() {
  const floated = !!design.floated;
  peri.pane.hidden = floated;
  $("designGrip").hidden = floated;
  $("periBack").hidden = !floated;
  $("progSwap").hidden = floated;
  $("design").classList.toggle("swapped", design.swapped);
  peri.pane.style.flex = floated ? "" : `${design.ratio} 1 0`;
  $("progPane").style.flex = floated ? "1 1 0" : `${1 - design.ratio} 1 0`;
}
// ── The vertical bar ──
(() => {
  const grip = $("designGrip");
  const setRatio = (r) => {
    design.ratio = Math.max(0.15, Math.min(0.8, r));
    layoutDesign();
  };
  grip.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const box = $("design").getBoundingClientRect();
    grip.setPointerCapture(event.pointerId);
    grip.classList.add("dragging");
    grip.onpointermove = (ev) => {
      const left = (ev.clientX - box.left) / box.width;
      setRatio(design.swapped ? 1 - left : left);
    };
    grip.onpointerup = () => {
      grip.onpointermove = null;
      grip.classList.remove("dragging");
      saveDesign();
      renderPeripherals();
    };
  };
  grip.ondblclick = () => {
    setRatio(0.4);
    saveDesign();
    renderPeripherals();
  };
  grip.onkeydown = (event) => {
    const step = { ArrowLeft: -0.03, ArrowRight: 0.03 }[event.key];
    if (!step) return;
    event.preventDefault();
    setRatio(design.ratio + (design.swapped ? -step : step));
    saveDesign();
  };
})();
const swapDesign = () => {
  design.swapped = !design.swapped;
  saveDesign();
  layoutDesign();
};
$("periSwap").onclick = swapDesign;
$("progSwap").onclick = swapDesign;
// ── Floating window (second monitor) ──
function floatPeripherals() {
  if (design.floated && !design.floated.closed) return design.floated.focus();
  const win = window.open(
    "",
    "microflowPeripherals",
    "popup,width=980,height=720",
  );
  if (!win) return toast("The browser blocked the new window: allow pop-ups for Microflow.");
  const doc = win.document;
  doc.title = "Peripheral devices · Microflow";
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const copy = doc.createElement("link");
    copy.rel = "stylesheet";
    copy.href = new URL(link.getAttribute("href"), location.href).href;
    copy.onload = () => renderPeripherals(); // measure once styled
    doc.head.append(copy);
  }
  doc.body.className = "peri-window";
  const holder = doc.createElement("div");
  holder.className = "design-pane peri-pane floated";
  holder.append(peri.head, peri.body, peri.foot); // moved, with their handlers
  doc.body.replaceChildren(holder);
  peri.float.textContent = "◧ Dock";
  peri.float.title = "Bring this pane back into the main window";
  design.floated = win;
  win.addEventListener("pagehide", dockPeripherals);
  win.addEventListener("resize", () => renderPeripherals());
  layoutDesign();
  setTimeout(renderPeripherals, 50); // after the window has its size
}
function dockPeripherals() {
  const win = design.floated;
  if (!win) return;
  design.floated = null;
  peri.pane.append(peri.head, peri.body, peri.foot);
  peri.float.textContent = "⧉ Float";
  peri.float.title =
    "Open this pane in its own window (e.g. on a second monitor); close that window to bring it back";
  if (!win.closed) win.close();
  layoutDesign();
  renderPeripherals();
}
peri.float.onclick = () =>
  design.floated ? dockPeripherals() : floatPeripherals();
$("periBack").onclick = dockPeripherals;
window.addEventListener("pagehide", () => design.floated?.close());

// ── Drawing: the CPU component and the parts around it ──
const PERI_SVG = "http://www.w3.org/2000/svg";
const PART_W = 196,
  CPU_W = 184,
  GAP = 84; // between a column of parts and the CPU
function periEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function periSvg(tag, attrs = {}) {
  const e = document.createElementNS(PERI_SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
const periBoard = () => boards.find((b) => b.id === $("board").value);
// How the board names a GPIO: its header label (D2, A0, TX) or GPIO n.
function periPinName(board, gpio, use) {
  if (gpio === USB_ROW) return "USB serial";
  if (board && pinName(board, gpio, use) === "A0") return "A0";
  if (board && typeof boardColumns === "function") {
    const hit = boardColumns(board)
      .flat()
      .find((p) => p.gpio === gpio && !/^(GPIO )?\d+$/.test(p.label));
    if (hit) return `${hit.label} · ${gpio}`;
  }
  return `GPIO ${gpio}`;
}
const roleClass = (users) => {
  // Parts and nodes on one shared bus (I2C) are not a clash.
  if (users.length > 1 && users.every((u) => u.shared && u.shared === users[0].shared))
    return pinRole(users[0].use) === "output" ? "out" : "in";
  const roles = new Set(users.map((u) => pinRole(u.use)));
  const outputs = users.filter((u) => pinRole(u.use) === "output").length;
  return roles.size > 1 || outputs > 1
    ? "clash"
    : roles.has("output")
      ? "out"
      : "in";
};
// ── Parts (step 2b): flow.parts, the board design's peripheral parts ──
// A part sits on CPU pins (lib/parts.js checks them on save). The pane also shows
// the program's hardware nodes (GPIO, Input / Output device …) until step 2d turns
// them into parts, as dashed cards marked "program".
// Same rule as lib/devices.js whenMatches(): does a part's config match `when`?
function partWhen(config, when, fields) {
  if (!when) return true;
  const one = (w) =>
    Object.entries(w).every(([key, values]) =>
      values.includes(String(config[key] ?? fields.find((f) => f.key === key)?.default)),
    );
  return Array.isArray(when) ? when.some(one) : one(when);
}
const partDef = (p) => partTypes[p.type];
const chipOfPart = (p) => p.chip || chipsOf()[0].id;
// The parts of the chip on screen.
const chipParts = () =>
  (flow.parts || []).filter((p) => partDef(p) && chipOfPart(p) === currentChipId());
// The pins a part uses now (its driver decides for a stepper), as lib/parts.js.
function partPins(p) {
  const def = partDef(p);
  return def.pins
    .filter((d) => partWhen(p.config, d.when, def.fields))
    .map((d) => ({ key: d.key, label: d.label, pin: p.pins?.[d.key], use: d.use, shared: d.shared }))
    .filter((x) => Number.isInteger(x.pin) && x.pin >= 0);
}
// The signals a part gives the program now (LED brightness only on a PWM pin).
function partSignals(p, board) {
  const def = partDef(p);
  const pins = Object.fromEntries(partPins(p).map((x) => [x.key, x.pin]));
  return def.signals
    .filter((s) => partWhen(p.config, s.when, def.fields))
    .filter((s) => pins[s.pin] !== undefined)
    .filter((s) => !(s.use === "pwm" && board && !board.pwm.includes(pins[s.pin])))
    .map((s) => ({ ...s, gpio: pins[s.pin] }));
}
// Other users of a GPIO on this chip, for a part's pin: [{ who, role, shared, part }].
function pinTakers(gpio, exceptPart) {
  const out = [];
  for (const q of chipParts())
    if (q.id !== exceptPart)
      for (const x of partPins(q))
        if (x.pin === gpio)
          out.push({ who: `${q.name} (part)`, role: pinRole(x.use), shared: x.shared, part: true });
  for (const n of chipFlow().nodes)
    for (const x of nodePins(n))
      if (x.pin === gpio)
        out.push({ who: `${n.name} (program)`, role: pinRole(x.use), shared: x.shared, part: false });
  return out;
}
// ── I2C pin pairs: [SDA, SCL] often used on each chip (the board's own bus first) ──
// ESP32 chips route I2C to almost any pin, so these are the usual wirings of boards
// and modules; the RP2040's I2C has fixed pin groups (Wire: SDA 0/4/8/12/16/20).
const I2C_PAIRS = {
  esp32: [[21, 22], [4, 15], [5, 4], [32, 33], [25, 26], [13, 14], [16, 17], [18, 19]],
  esp32s3: [[8, 9], [1, 2], [4, 5], [17, 18], [41, 42], [47, 21], [38, 39]],
  esp32c3: [[8, 9], [4, 5], [6, 7], [0, 1], [2, 3]],
  esp32c6: [[20, 19], [23, 22], [6, 7], [4, 5]],
  esp32p4: [[7, 8], [9, 10]],
  esp8266: [[4, 5], [0, 2], [12, 14], [13, 14]],
  rp2040: [[4, 5], [0, 1], [8, 9], [12, 13], [16, 17], [20, 21]],
};
function i2cChip(board) {
  const m = /:(esp32s3|esp32c3|esp32c6|esp32p4)\b/.exec(board.fqbn || "");
  return m ? m[1] : board.family;
}
// The pairs this board can use: its own bus (also when that is the built-in screen's,
// not offered as single pins), then the usual ones whose pins are free outputs here.
function i2cPairs(board) {
  const own = board.i2c ? [[board.i2c.sda, board.i2c.scl]] : [];
  const ok = new Set(suitablePins(board, "out"));
  const more = (I2C_PAIRS[i2cChip(board)] || []).filter(([a, b]) => ok.has(a) && ok.has(b));
  const seen = new Set();
  return [...own, ...more].filter(([a, b]) => !seen.has(a + "/" + b) && seen.add(a + "/" + b));
}
// Buttons for a part's I2C pins (SDA and SCL together). Every I2C part on the same bus
// moves with it: one bus for all of them, as the firmware starts one.
function i2cPairChips(p, board, edited) {
  const box = periEl("div", "pin-chips i2c-pairs");
  const { sda, scl } = p.pins;
  for (const [a, b] of i2cPairs(board)) {
    const own = board.i2c && a === board.i2c.sda && b === board.i2c.scl;
    const btn = periEl("button", "", `SDA ${a} · SCL ${b}${own ? " (usual)" : ""}`);
    const takers = [a, b].flatMap((g) => pinTakers(g, p.id).filter((u) => u.part && u.shared !== "i2c"));
    if (takers.length) {
      btn.classList.add("clash");
      btn.title = `used by ${[...new Set(takers.map((u) => u.who))].join(", ")}`;
    } else
      btn.title = own
        ? `The board's usual I2C pins${board.reserved?.[a] ? " (the built-in display's bus, shared with it)" : ""}`
        : `SDA on GPIO ${a}, SCL on GPIO ${b}`;
    if (a === sda && b === scl) btn.classList.add("current");
    btn.onclick = () => {
      remember(`re-pin ${p.name}`);
      for (const q of i2cMovers(p, board)) followPart(q, () => Object.assign(q.pins, { sda: a, scl: b }));
      edited(true);
    };
    box.append(btn);
  }
  return box;
}
// I2C: the parts on one SDA / SCL pair are one bus, told apart by their address.
// Displays may use a second pair (the chip's second I2C controller, Wire1; not on
// the ESP32-C3 / C6 or ESP8266): each bus takes two OLEDs (0x3C, 0x3D).
const isI2cPart = (q) => !!partDef(q)?.pins.some((d) => d.shared === "i2c");
const sameBus = (q, p) => q.pins?.sda === p.pins.sda && q.pins?.scl === p.pins.scl;
const busCount = (board) => board?.i2cBuses || 1;
// The parts a pin button moves with p: only p when it is a display and the chip has
// a second bus (it may go on a pair of its own); else every part on its bus.
function i2cMovers(p, board) {
  const bus = chipParts().filter((q) => isI2cPart(q) && sameBus(q, p));
  return p.type === "i2cdisplay" && busCount(board) > 1 ? [p] : bus.includes(p) ? bus : [...bus, p];
}
// [level, text] lines for an I2C part's Properties: its bus, the other bus, and
// displays that would answer at the same address.
function i2cBusNotes(p, board = periBoard()) {
  const all = chipParts().filter(isI2cPart);
  const mates = all.filter((q) => q !== p && sameBus(q, p));
  const pairs = [...new Set(all.map((q) => `${q.pins.sda} / ${q.pins.scl}`))];
  const out = [];
  const two = busCount(board) > 1;
  if (mates.length)
    out.push([
      "info",
      `Same I2C bus (SDA ${p.pins.sda} / SCL ${p.pins.scl}): ${mates.map((q) => q.name).join(", ")}. Devices on one bus share the two wires and are told apart by their address.${
        two && p.type === "i2cdisplay"
          ? " The pin buttons move this display only: a display on another pair of pins goes on the chip's second I2C bus."
          : " The pin buttons move them all."
      }`,
    ]);
  if (pairs.length > busCount(board))
    out.push([
      "bad",
      two
        ? `I2C parts are on ${pairs.length} pairs of pins (${pairs.join(", ")}), but the chip has two I2C buses: use at most two pairs.`
        : `I2C parts are on ${pairs.length} pairs of pins (${pairs.join(", ")}), but this chip has one I2C bus: give them all the same SDA and SCL.`,
    ]);
  if (p.type !== "i2cdisplay") return out;
  const addr = (q) => (q.config.addr && q.config.addr !== "auto" ? q.config.addr : String(q.config.screen).startsWith("oled") ? "0x3C" : "0x27");
  const screens = all.filter((q) => q.type === "i2cdisplay" && sameBus(q, p));
  const same = screens.filter((q) => q !== p && addr(q) === addr(p));
  if (same.length)
    out.push([
      "bad",
      `${same.map((q) => q.name).join(", ")} ${same.length === 1 ? "has" : "have"} the same address (${addr(p)}) on this bus: the firmware drives them as one screen. Give each display on a bus its own address (I2C address below; set the same on the module)${two ? ", or put it on another pair of pins (the second bus)" : ""}.`,
    ]);
  const oleds = screens.filter((q) => String(q.config.screen).startsWith("oled"));
  if (oleds.length > 2 && String(p.config.screen).startsWith("oled"))
    out.push([
      "bad",
      `${oleds.length} OLEDs on one bus: an SSD1306 OLED can only be at 0x3C or 0x3D, so 2 fit on a bus.${two ? " Put the others on a second pair of pins (the chip's second I2C bus): 4 OLEDs in all." : ""}`,
    ]);
  if (two && pairs.length === 2 && !String(p.config.screen).startsWith("oled") && pairs[1] === `${p.pins.sda} / ${p.pins.scl}`)
    out.push(["bad", `A character LCD works on the first I2C bus only (${pairs[0]}): the second bus takes OLEDs.`]);
  return out;
}
// Why a part's pin would clash, or "". Two parts may not share a pin (except one
// I2C bus). A program node on the part's pin is expected (it reads or drives the
// part) unless it uses the pin the other way round.
function partPinClash(p, x) {
  for (const u of pinTakers(x.pin, p.id)) {
    if (x.shared && u.shared === x.shared) continue;
    if (u.part) return `GPIO ${x.pin} already has ${u.who} on it: choose another pin.`;
    if (u.role !== pinRole(x.use))
      return `GPIO ${x.pin} is ${u.role === "input" ? "read" : "driven"} by ${u.who}, but ${p.name} needs it as ${pinRole(x.use) === "input" ? "an input" : "an output"}.`;
  }
  return "";
}
// A new part: free suitable pins on the board, a unique name, default settings.
// want (a Peripheral example's part): { name, pins, config } it would like; a
// wanted pin is used when it is free and suits the board. quiet: part of a
// design being added (no undo step, selection or toast of its own); returns
// { part, short } then.
function addPart(type, want = null, quiet = false) {
  const def = partTypes[type];
  if (!def) return;
  const board = periBoard();
  if (!quiet) remember(`add ${def.label}`);
  const config = {
    ...Object.fromEntries(def.fields.map((f) => [f.key, f.default])),
    ...(want?.config || {}),
  };
  // An SD card on a board with its own card slot: that slot's wiring and pins.
  const slot = type === "sdcard" && !want?.pins && board?.sd;
  if (slot) config.bus = slot.bus;
  const taken = new Set(
    [...chipParts().flatMap(partPins), ...chipFlow().nodes.flatMap(nodePins)]
      .filter((x) => !x.shared)
      .map((x) => x.pin),
  );
  const pins = {};
  const short = [];
  for (const d of def.pins) {
    const wanted = want?.pins?.[d.key];
    if (d.optional) {
      pins[d.key] = wanted ?? d.default;
      continue;
    }
    if (slot && Number.isInteger(slot[d.key])) {
      pins[d.key] = slot[d.key];
      continue;
    }
    // I2C parts join the board's bus; the others take a free pin that suits them
    // (the one wanted first).
    let pin = d.shared === "i2c" && board?.i2c?.[d.key] !== undefined ? board.i2c[d.key] : null;
    if (
      pin === null &&
      Number.isInteger(wanted) &&
      !taken.has(wanted) &&
      (!board || suitablePins(board, d.use).includes(wanted))
    )
      pin = wanted;
    if (pin === null) {
      // Best first: the part's usual pin, then pins with no catch, keeping the
      // I2C bus free; UART (serial log) and boot pins only when nothing else is left.
      const catchOf = (g) =>
        (board.notes?.[g] ? 4 : 0) +
        (board.strapping?.[g] ? 2 : 0) +
        (g === board.i2c?.sda || g === board.i2c?.scl ? 1 : 0);
      const fits = board
        ? suitablePins(board, d.use)
            .filter((g) => !taken.has(g))
            .sort((a, b) => (a === d.default ? -1 : b === d.default ? 1 : catchOf(a) - catchOf(b)))
        : [];
      pin = fits[0] ?? d.default;
      if (board && !fits.length) short.push(d.label);
    }
    pins[d.key] = pin;
    if (!d.shared && partWhen(config, d.when, def.fields)) taken.add(pin);
  }
  const base = want?.name || def.label.split(/ \(| \/ |, /)[0];
  const names = new Set(chipParts().map((q) => q.name));
  let name = base;
  for (let k = 2; names.has(name); k++) name = `${base} ${k}`;
  const part = {
    id: "p" + crypto.randomUUID().replaceAll("-", "").slice(0, 10),
    type,
    name,
    ...(flow.chips?.length ? { chip: currentChipId() } : {}),
    pins,
    config,
  };
  flow.parts = [...(flow.parts || []), part];
  if (quiet) return { part, short };
  selectPart(part.id);
  changed();
  if (short.length)
    toast(`${name}: no free pin that suits ${short.join(", ")} on this board. Choose one in Properties.`);
}
// A new Serial port is a terminal on two pins, and as the Terminal its node is in the CPU
// program at once. The part stays selected: its Properties have the pins.
function addSerialPort() {
  const board = periBoard();
  if (board && !board.features.includes("uart"))
    return toast(`${board.label} cannot use a Serial port part (no free hardware UART). Use Terminal, over USB.`);
  if (chipParts().some((p) => p.type === "uart")) return toast("A board has one Serial port part.");
  addPart("uart", { config: { mode: "terminal", baud: "115200" } });
  const part = chipParts().find((p) => p.type === "uart");
  const sig = partSignals(part, board).find((s) => s.dir === "in");
  addPinNode(part, sig);
  flow.nodes.at(-1).label = part.name;
  showPaletteTab("parts");
  selectPart(part.id);
}
function deletePart(id) {
  const p = (flow.parts || []).find((q) => q.id === id);
  if (!p) return;
  remember(`delete ${p.name}`);
  flow.parts = flow.parts.filter((q) => q.id !== id);
  if (!flow.parts.length) delete flow.parts;
  if (selectedPart === id) selectedPart = null;
  changed();
  render();
  panel(false);
  toast(`${p.name} removed from the board`);
}
function selectPart(id) {
  selectedPart = id;
  selected = selectedLink = null;
  alsoSelected = new Set();
  render();
  showPart();
}
// ── Pin nodes (step 2c): Input pin / Output pin in the CPU program ──
// The program reaches the hardware only through these: each names a GPIO and a
// signal a part gives it (lib/parts.js expand() turns them into hardware nodes
// before anything runs). The program never names the part.
const PIN_NODE_TYPES = new Set(["pin-in", "pin-out"]);
const isPinNode = (n) => PIN_NODE_TYPES.has(n?.type);
const pinDir = (n) => (n.type === "pin-in" ? "in" : "out");
// The signals of this chip's parts in one direction: [{ part, sig }] (sig.gpio).
const chipSignals = (dir, board = periBoard()) =>
  chipParts().flatMap((p) =>
    partSignals(p, board)
      .filter((s) => s.dir === dir)
      .map((s) => ({ part: p, sig: s })),
  );
// The part and signal a pin node uses on this chip, or null. Parts on one bus (two
// I2C displays at 0x3C and 0x3D) share a pin: config.part, the part chosen, decides.
const pinNodeSignal = (n, board) => {
  const all = chipSignals(pinDir(n), board).filter(
    (x) => x.sig.gpio === n.config.pin && x.sig.key === n.config.signal,
  );
  return all.find((x) => x.part.id === n.config.part) || all[0] || null;
};
// The pin nodes of this chip that use a part (and, for an Input pin node, that signal).
const pinNodeUsers = (part, sigKey, dir) =>
  chipFlow().nodes.filter(
    (n) =>
      isPinNode(n) &&
      pinDir(n) === dir &&
      // By id: the flow may have been reloaded (saved) since `part` was read.
      pinNodeSignal(n)?.part?.id === part.id &&
      (dir === "out" || n.config.signal === sigKey),
  );
const shortPin = (board, gpio, use) => periPinName(board, gpio, use).split(" · ")[0];
// A temperature shows the unit the node sends; other signals their own unit.
const sigUnit = (n, sig) =>
  sig.key === "temperature" ? (n.config.unit === "f" ? "°F" : "°C") : sig.unit;
function pinNodeSummary(n) {
  const board = periBoard();
  const x = pinNodeSignal(n, board);
  if (!x)
    return Number.isInteger(n.config.pin) && n.config.pin >= 0
      ? `${shortPin(board, n.config.pin, "in")} · no signal`
      : "choose a pin";
  return `${shortPin(board, x.sig.gpio, pinDir(n) === "in" ? "in" : "out")} · ${x.sig.label} ${sigUnit(n, x.sig)}`;
}
// What is wrong with a pin node, or "" (as lib/parts.js pinNodeProblem()).
function pinNodeIssue(n) {
  const dir = pinDir(n) === "in" ? "input" : "output";
  if (!Number.isInteger(n.config.pin) || n.config.pin < 0)
    return `${n.name}: choose a pin with an ${dir} signal (wire a part to the CPU in Peripheral devices first).`;
  const x = pinNodeSignal(n);
  if (!x)
    return `${n.name}: GPIO ${n.config.pin} has no ${dir} signal "${n.config.signal || "?"}": wire a part to it in Peripheral devices, or choose another pin.`;
  const twin = pinNodeUsers(x.part, x.sig.key, pinDir(n)).find((m) => m.id !== n.id);
  if (twin)
    return pinDir(n) === "in"
      ? `${n.name} and ${twin.name} both read the ${x.sig.label} of GPIO ${x.sig.gpio}: one Input pin node per signal. Keep one and wire its output to every node that needs it.`
      : `${n.name} and ${twin.name} both write GPIO ${x.sig.gpio}: one Output pin node per output part. Keep one and wire every value into it.`;
  return "";
}
// A sensible read interval for each part (DHT22 needs 2 s, a button reads often).
const READ_EVERY = { button: 100, "gpio-in": 100, dht: 2000, mpu6050: 200 };
// Point a pin node at a signal; a default name (TEMP1, LED2 …) follows it.
function setPinSignal(n, x) {
  const followName = isDefaultName(n);
  const kindChanged = n.config.kind !== x.part.type;
  n.config.pin = x.sig.gpio;
  n.config.signal = x.sig.key;
  n.config.kind = x.part.type;
  n.config.part = x.part.id; // which part, when several share the pin (one I2C bus)
  if (n.type === "pin-in" && kindChanged) n.config.interval = READ_EVERY[x.part.type] || 1000;
  if (followName) setName(n, autoName(n));
}
// The pin + signal chooser at the top of a pin node's Properties.
function pinNodeChooser(n) {
  const board = periBoard();
  const dir = pinDir(n);
  const label = periEl("label", "", dir === "in" ? "Read from pin" : "Write to pin");
  const select = periEl("select");
  const options = chipSignals(dir, board);
  const current = pinNodeSignal(n, board);
  if (!current) {
    const o = periEl(
      "option",
      "",
      options.length ? "choose a pin…" : "no part on the CPU yet",
    );
    o.value = "";
    select.append(o);
  }
  options.forEach((x, k) => {
    const users = pinNodeUsers(x.part, x.sig.key, dir).filter((m) => m.id !== n.id);
    const o = periEl(
      "option",
      "",
      `${shortPin(board, x.sig.gpio, dir)} · ${x.sig.label} (${sigUnit(n, x.sig)})${
        // Several parts on this pin (one I2C bus): which one.
        options.some((y) => y !== x && y.sig.gpio === x.sig.gpio && y.sig.key === x.sig.key) ? ` · ${x.part.name}` : ""
      }${users.length ? ` · used by ${users[0].name}` : ""}`,
    );
    o.value = String(k);
    if (x === current) o.selected = true;
    select.append(o);
  });
  select.onchange = () => {
    const x = options[Number(select.value)];
    if (!x) return;
    setPinSignal(n, x);
    changed();
    render();
    showNode();
  };
  label.append(select);
  const out = [label];
  const why = pinNodeIssue(n);
  if (why) out.push(periEl("div", "pin-bad", "✗ " + why));
  else
    out.push(
      periEl(
        "div",
        "muted pin-node-note",
        `The part's own settings (wiring, sensor model, active level …) are in Peripheral devices.`,
      ),
    );
  return out;
}
// Pin nodes follow their part when it moves to other pins (re-pin, new driver).
function followPart(p, edit) {
  const users = chipFlow()
    .nodes.filter((n) => isPinNode(n) && pinNodeSignal(n)?.part === p)
    .map((n) => [n, n.config.signal]);
  edit();
  for (const [n, key] of users) {
    const s = partSignals(p, periBoard()).find((s) => s.key === key && s.dir === pinDir(n));
    if (s) setPinSignal(n, { part: p, sig: s });
  }
}
// The part type of each pin node's signal (it decides which settings show).
function syncPinKinds() {
  for (const n of chipFlow().nodes)
    if (isPinNode(n)) {
      const x = pinNodeSignal(n);
      if (x && n.config.kind !== x.part.type) n.config.kind = x.part.type;
    }
}
// The hardware node a pin node runs as (as lib/parts.js lowered(), the settings
// the canvas needs): its box then gets the same LED, PUSH / SWITCH, slider and
// emulation controls. Pin nodes without a signal come back as they are.
function pinNodeHardware(n) {
  if (!isPinNode(n)) return n;
  const x = pinNodeSignal(n);
  if (!x) return n;
  const h = x.part.config;
  const c = n.config;
  const as = (type, config = {}) => ({ ...n, type, config: { ...c, ...config, pin: x.sig.gpio } });
  switch (x.part.type) {
    case "button":
    case "gpio-in":
      return as(c.mode === "interval" ? "digital-read" : "gpio-watch", { pull: h.pull });
    case "potentiometer":
      return as("analog-in");
    case "divider":
      return as("input-device", { device: "volt" });
    case "mpu6050":
      return as("input-device", { device: "gyro", gyroOut: x.sig.key });
    case "led":
    case "relay":
    case "buzzer":
    case "gpio-out":
      if (x.sig.key === "brightness") return as("pwm-write", { active: h.active });
      return as(c.mode === "pulse" ? "pulse" : "digital-write", { active: h.active });
    case "rgbled":
      return as("rgb-write", { count: h.count, order: h.order, brightness: h.brightness });
    case "servo":
      return as("output-device", {
        device: "servo",
        servoIn: x.sig.key,
        range: h.range,
        minUs: h.minUs,
        maxUs: h.maxUs,
        start: h.start,
      });
    case "stepper":
    case "i2cdisplay":
      return as("output-device", { device: x.part.type });
    case "uart":
      return as(x.sig.key === "rx" ? "uart-in" : "uart-out", { ...h, rx: x.part.pins.rx, tx: x.part.pins.tx });
  }
  return as("input-device", { device: "temp" });
}
// A pin node for one of a part's signals, placed in the program and selected.
function addPinNode(part, sig) {
  const type = sig.dir === "in" ? "pin-in" : "pin-out";
  const c = catalog[type];
  const n = {
    id: newNodeId(),
    ...(flow.tabs ? { tab: currentTab } : {}),
    type,
    label: c.label,
    ...freeSpot(),
    config: Object.fromEntries(c.fields.map((f) => [f.key, f.default])),
  };
  setPinSignal(n, { part, sig });
  n.name = autoName(n);
  flow.nodes.push(n);
  selectedPart = null;
  selected = n.id;
  selectedLink = null;
  changed();
  render();
  clearOfOthers(n);
  showNodesInView([n]);
  showNode();
  showPaletteTab("library");
}
// ── Clicking the CPU: a CPU program made from the board design ──
// Each part gets its Input pin / Output pin node (its first signal; both readings
// of a DHT, both directions of a serial port), unless the program has one already. Inputs go left, outputs right:
// with both, a C/C++ node in the middle wired to all of them, its code the
// template from its wires (open in the pop-up editor); inputs only: a Debug
// node each; outputs only: an Inject node each. Those keep their library
// labels (Debug, Inject, C/C++). An Inject, Terminal or Serial port that is not wired
// yet joins the inputs. One undo step.
const STARTER_VALUE = { on: "1", brightness: "128", angle: "90", percent: "50", text: "Hello", color: "red" };
function generateProgram() {
  const board = periBoard();
  const parts = chipParts();
  const loose = flow.nodes.filter(
    (n) =>
      onTab(n) &&
      (USB_PARTS.includes(n.type) || (n.type === "pin-in" && n.config.kind === "uart")) &&
      !flow.edges.some((e) => e.from === n.id),
  );
  if (!parts.length && !loose.length)
    return toast("No parts on this board yet: add them from PARTS (left), then click the CPU.");
  const want = [];
  for (const part of parts) {
    const sigs = partSignals(part, board);
    // A DHT's two readings and a serial port's two directions each get a node.
    for (const sig of part.type === "dht" || part.type === "uart" ? sigs : sigs.slice(0, 1))
      if (!pinNodeUsers(part, sig.key, sig.dir).length) want.push({ part, sig });
  }
  if (!want.length && !loose.length)
    return toast("Every part already has its Input pin / Output pin node in the CPU program.");
  const ins = want.filter((x) => x.sig.dir === "in");
  const outs = want.filter((x) => x.sig.dir === "out");
  const inCount = ins.length + loose.length;
  const extra = inCount && outs.length ? 1 : inCount || outs.length;
  const onChip = chipFlow().nodes.length;
  if (onChip + want.length + extra > 64)
    return toast(`Too many nodes: this chip's program has ${onChip}, and at most 64 fit.`);
  remember("make the CPU program from the parts");
  // A part added later joins the program's C/C++ node (when it has one): its
  // pin node goes in that node's column of inputs or outputs, wired to it.
  const hubs = flow.nodes.filter((n) => onTab(n) && n.type === "arduino");
  const hub = hubs.length === 1 ? hubs[0] : null;
  // Below what is on this tab already (or beside it when there is no room).
  const here = flow.nodes.filter((n) => onTab(n) && !loose.includes(n));
  const rows = Math.max(inCount, outs.length, 1);
  // Three columns (inputs, the C/C++ node, outputs) as wide apart as the canvas on
  // screen allows: 270 px when there is room, down to 170 (boxes are 140 wide).
  const view = canvasView();
  const step = Math.round(Math.max(170, Math.min(270, (view.width - NODE_BOX.w - 60) / 2)));
  let x0 = hub ? Math.max(30, hub.x - step) : view.left + 30,
    y0 = here.length ? Math.max(...here.map((n) => Math.max(n.y + 120, n.y + nodeArea(n).h + 20))) : 50;
  if (y0 + (rows - 1) * 95 > 750) {
    x0 = hub ? x0 : Math.min(1200 - 2 * step, Math.max(...here.map((n) => n.x)) + 230);
    y0 = hub ? Math.max(20, 750 - (rows - 1) * 95) : 50;
  }
  const add = (type, label, x, y, config = {}) => {
    const c = catalog[type];
    const n = {
      id: newNodeId(),
      ...(flow.tabs ? { tab: currentTab } : {}),
      type,
      label,
      x: Math.min(1200, x),
      y: Math.min(750, y),
      config: { ...Object.fromEntries(c.fields.map((f) => [f.key, f.default])), ...config },
    };
    return n;
  };
  const place = (list, x) =>
    list.map(({ part, sig }, k) => {
      const n = add(
        sig.dir === "in" ? "pin-in" : "pin-out",
        part.type === "dht" || part.type === "uart" ? `${part.name} · ${sig.label}` : part.name,
        x,
        y0 + k * 95,
      );
      setPinSignal(n, { part, sig });
      n.name = autoName(n);
      flow.nodes.push(n);
      return { n, sig };
    });
  const mid = y0 + ((rows - 1) * 95) / 2;
  const readers = place(ins, x0);
  loose.forEach((n, k) => {
    n.x = Math.min(1200, x0);
    n.y = Math.min(750, y0 + (ins.length + k) * 95);
    readers.push({ n });
  });
  const writers = place(outs, x0 + 2 * step);
  const wire = (from, to) => flow.edges.push({ from: from.id, to: to.id });
  let code = null;
  if (hub) {
    code = hub;
    for (const r of readers) wire(r.n, code);
    for (const w of writers) wire(code, w.n);
    autoCodeTemplate(code); // only while its code is still a template
  } else if (readers.length && writers.length) {
    code = add("arduino", "C/C++", x0 + step, mid);
    code.name = autoName(code);
    flow.nodes.push(code);
    for (const r of readers) wire(r.n, code);
    for (const w of writers) wire(code, w.n);
    autoCodeTemplate(code);
  } else if (readers.length)
    for (const r of readers) {
      // Library nodes keep their library name, so you find them in NODES.
      const d = add("debug", catalog.debug.label, x0 + step, r.n.y);
      d.name = autoName(d);
      flow.nodes.push(d);
      wire(r.n, d);
    }
  else
    for (const w of writers) {
      const i = add("inject", catalog.inject.label, x0 + step, w.n.y, {
        payload: STARTER_VALUE[w.sig.key] ?? "1",
        interval: 0,
      });
      i.name = autoName(i);
      flow.nodes.push(i);
      // Writers sit right of their Inject: move them one column in.
      w.n.x = Math.min(1200, x0 + 2 * step);
      wire(i, w.n);
    }
  selectedPart = null;
  selected = code?.id ?? null;
  selectedLink = null;
  changed();
  render();
  showNodesInView([...readers, ...writers].map((x) => x.n).concat(code ? [code] : []));
  showPaletteTab("library");
  const count = (k, what) => `${k} ${what} node${k === 1 ? "" : "s"}`;
  const made = [
    ins.length && count(ins.length, "Input pin"),
    loose.length && loose.map((n) => n.name).join(", "),
    writers.length && count(writers.length, "Output pin"),
    code &&
      (hub
        ? `wired to ${hub.name}${codeUntouched(hub) || templateOf(hub) ? "" : " (its code is yours: use the new names in it)"}`
        : "a C/C++ node with the code template from its wires"),
  ].filter(Boolean);
  toast(`CPU program made from the parts: ${made.join(", ")}. Undo takes it back.`);
  if (code) showNode(); // its code pop-up opens when you click it
}
// ── The part library (PARTS tab, left) ──
function buildPartPalette() {
  const box = $("partPalette");
  box.replaceChildren();
  const groups = { INPUTS: "INPUTS", SENSORS: "SENSORS", OUTPUTS: "OUTPUTS", PORTS: "PORTS" };
  for (const group of Object.keys(groups)) {
    box.append(periEl("div", "group-label", group));
    for (const [type, d] of Object.entries(partTypes)) {
      if (d.group !== group) continue;
      const b = periEl("button", "palette-node");
      b.style.cssText = `--color:${d.color};--tint:${d.color}1f`;
      b.title = d.help;
      b.append(periEl("span", "node-icon", d.icon), periEl("b", "", d.label), periEl("span", "", "+"));
      b.onclick = () => (type === "uart" ? addSerialPort() : addPart(type));
      box.append(b);
    }
    if (group === "INPUTS") box.append(usbPalette); // Inject, Terminal (app.js)
  }
}
// The library follows the pane you work in: PARTS for the board, NODE LIBRARY for
// the program. With EXAMPLES open, the examples of that pane (examples.js).
peri.body.addEventListener("pointerdown", () => {
  if (!$("productsPane").hidden) {
    // PRODUCTS stays open: it is for either pane (products.js).
  } else if (!$("examplesPane").hidden) {
    if (examplesSide !== "peripheral") showExamplesSide("peripheral");
  } else if ($("partsPane").hidden) showPaletteTab("parts");
  examplesSide = "peripheral";
});
$("panes").addEventListener("pointerdown", () => {
  if (!$("examplesPane").hidden) {
    if (examplesSide !== "program") showExamplesSide("program");
  } else if (!$("partsPane").hidden) showPaletteTab("library");
  examplesSide = "program";
});
// Tidy: moved parts go back into the automatic layout.
$("periTidy").onclick = () => {
  const moved = chipParts().filter((p) => p.x !== undefined);
  if (!moved.length) return toast("Nothing to tidy: no part has been moved.");
  remember("tidy the parts");
  for (const p of moved) {
    delete p.x;
    delete p.y;
  }
  changed();
  render();
};
// Clicking empty board space clears the part selection.
peri.body.addEventListener("click", (event) => {
  if (event.target.closest(".peri-part, .cpu-block") || !selectedPart) return;
  selectedPart = null;
  render();
  panel(false);
});

// ── Drawing ──
// Cards (parts and the program's hardware nodes) go in columns beside the CPU:
// inputs left, outputs right, or all left in a narrow pane; a part you dragged
// keeps its place. The CPU's pin rows then follow the cards: each row sits in the
// order of the height of the card pins wired to it, so the wires on each side run
// side by side and never cross (only a pin shared by parts far apart, or a card
// dragged to the other side, can make them cross).
let periLayout = null;
// Inject and Terminal (USB_PARTS in app.js) are parts on the CPU's USB serial port: a
// row of its own below the GPIOs, which all of them share.
const USB_ROW = 1000;
const usbPins = () => [{ key: "pin", pin: USB_ROW, use: "in", shared: "usb" }];
function renderPeripherals() {
  if (!peri.stage || !Object.keys(catalog).length) return; // types not loaded yet
  syncPinKinds();
  if (typeof phoneButtons === "function") phoneButtons(); // greyed out without an output (phonecontrol.js)
  const board = periBoard();
  const items = [
    ...chipParts().map((p) => {
      const def = partDef(p);
      return {
        id: p.id,
        part: p,
        title: p.name,
        icon: def.icon,
        color: def.color,
        kind: def.label,
        pins: partPins(p),
        input: def.group !== "OUTPUTS",
      };
    }),
    ...chipFlow()
      .nodes.map((n) => ({ n, pins: USB_PARTS.includes(n.type) ? usbPins() : nodePins(n) }))
      .filter((x) => x.pins.length)
      .map(({ n, pins }) => ({
        id: n.id,
        node: n,
        usb: USB_PARTS.includes(n.type),
        title: n.label || catalog[n.type]?.label,
        icon: catalog[n.type]?.icon || "◫",
        color: catalog[n.type]?.color || "#6d9baa",
        kind: summary(n),
        pins,
        input: !!catalog[n.type]?.source || pins.every((x) => pinRole(x.use) === "input"),
      })),
  ];
  const chipName = flow.chips?.length
    ? chipsOf().find((c) => c.id === currentChipId())?.name
    : "";
  const partCount = items.filter((it) => it.part || it.usb).length;
  peri.sub.textContent = `${board?.label || "board"}${chipName ? " · " + chipName : ""} · ${partCount} part${partCount === 1 ? "" : "s"}`;
  peri.stage.replaceChildren(peri.wires);
  peri.wires.replaceChildren();

  // Columns.
  const first = (it) => Math.min(...it.pins.map((x) => x.pin));
  const byPin = (a, b) => first(a) - first(b);
  const inputs = items.filter((it) => it.input).sort(byPin);
  const outputs = items.filter((it) => !it.input).sort(byPin);
  const avail = peri.body.clientWidth || 800;
  const both = inputs.length && outputs.length && avail >= 2 * (PART_W + GAP) + CPU_W + 40;
  const left = both ? inputs : [...inputs, ...outputs];
  const right = both ? outputs : [];
  const partW = both ? PART_W : Math.max(140, Math.min(PART_W, avail - CPU_W - GAP - 40));
  const leftW = left.length ? partW + GAP : 0;
  const rightW = right.length ? partW + GAP : 0;
  const width = leftW + CPU_W + rightW + 40;
  const x0 = Math.max(20, (avail - width) / 2 + 20);
  const cpuX = x0 + leftW;
  const top = 24;

  // Cards first (the CPU rows follow them).
  const cards = [];
  const column = (list, x, side) => {
    let y = top;
    for (const it of list) {
      const card = periEl("button", `peri-part ${side}${it.usb ? " usb" : it.node ? " program" : ""}`);
      const placed = it.part && it.part.x !== undefined;
      card.style.left = (placed ? it.part.x : x) + "px";
      card.style.top = (placed ? it.part.y : y) + "px";
      card.style.width = partW + "px";
      card.style.setProperty("--color", it.color);
      const title = periEl("div", "peri-part-title");
      title.append(periEl("span", "peri-part-icon", it.icon), periEl("strong", "", it.title));
      if (it.usb) title.append(periEl("span", "peri-tag", it.node.name));
      else if (it.node) title.append(periEl("span", "peri-tag", "program"));
      card.append(title, periEl("div", "peri-part-kind", it.kind));
      const lines = it.pins.map((x) => {
        const line = periEl("div", "peri-part-pin " + (pinRole(x.use) === "output" ? "out" : "in"));
        const label = x.key === "pin" || x.key === "data" ? "" : (x.label || x.key).replace(/ pin.*$/i, "").toUpperCase() + " ";
        line.append(
          periEl("span", "", label),
          periEl("b", "", periPinName(board, x.pin, x.use).split(" · ")[0]),
          periEl("span", "cpu-dot " + (side === "left" ? "right" : "left")),
        );
        card.append(line);
        return { line, x };
      });
      if (it.part) {
        // A pin taken by another part, or not usable this way on this board.
        const clash = it.pins
          .map(
            (x) =>
              partPinClash(it.part, x) ||
              (board && pinAdvice(board, x.pin, x.use, undefined, x.shared).find(([level]) => level === "bad")?.[1]),
          )
          .find(Boolean);
        if (clash) {
          card.classList.add("clash");
          card.title = clash;
        } else card.title = `${it.title}: click for its Properties, drag to move`;
        if (selectedPart === it.part.id) card.classList.add("selected");
        dragPart(card, it.part);
      } else {
        card.title = it.usb
          ? `${it.node.name}: triggered from the PC. Its node is in the CPU program; click to edit it.`
          : `${it.node.name}: a hardware node of the CPU program. Click to edit it there.`;
        card.onclick = () => {
          if (!onTab(it.node)) currentTab = tabOf(it.node);
          selectNodes([it.node.id], it.node.id);
        };
        if (selected === it.node.id) card.classList.add("selected");
      }
      peri.stage.append(card);
      cards.push({ card, lines, side });
      if (!placed) y += card.offsetHeight + 14;
    }
  };
  column(left, x0, "left");
  column(right, cpuX + CPU_W + GAP, "right");

  // The CPU, its rows in the order of the card pins wired to them.
  const users = new Map(); // gpio → [{ y, use }]
  for (const { card, lines } of cards)
    for (const { line, x } of lines) {
      const list = users.get(x.pin) || [];
      list.push({ y: card.offsetTop + line.offsetTop, use: x.use, shared: x.shared });
      users.set(x.pin, list);
    }
  const meanY = (g) => users.get(g).reduce((s, u) => s + u.y, 0) / users.get(g).length;
  const pinList = [...users.keys()].sort((a, b) => meanY(a) - meanY(b) || a - b);
  const cpu = periEl("div", "cpu-block");
  const head = periEl("div", "cpu-head");
  head.append(periEl("span", "cpu-icon", "▣"), periEl("strong", "", board?.label || "CPU"));
  if (chipName) head.append(periEl("span", "cpu-chip", chipName));
  head.title = "The CPU (board chosen in the Device panel), with the pins its parts use";
  cpu.append(head);
  const rows = new Map();
  for (const gpio of pinList) {
    const list = users.get(gpio);
    const row = periEl("div", "cpu-pin " + roleClass(list));
    row.append(
      periEl("span", "cpu-dot left"),
      periEl("b", "", periPinName(board, gpio, list[0].use)),
      periEl("span", "cpu-dot right"),
    );
    rows.set(gpio, row);
    cpu.append(row);
  }
  if (!pinList.length) cpu.append(periEl("div", "cpu-empty", "no pins in use yet"));
  // Click: the CPU program from these parts (pin nodes, and code between them).
  const make = periEl("div", "cpu-make", "▶ Click to make the CPU program");
  cpu.append(make);
  cpu.title = "Click: add an Input pin / Output pin node for each part to the CPU program, with a C/C++ node between them";
  cpu.onclick = () => generateProgram();
  // Built-in parts: on the board itself, so not wired (C: shown automatically).
  const builtins = [
    board?.display && `▭ Screen ${board.display.width}×${board.display.height}`,
    board?.camera && "📷 Camera",
  ].filter(Boolean);
  if (builtins.length) {
    const on = periEl("div", "cpu-builtin");
    on.append(periEl("span", "cpu-builtin-label", "ON THE BOARD"));
    for (const b of builtins) on.append(periEl("div", "", b));
    on.title = "Built into the board: the program uses them directly (Display node, camera nodes); their pins are not offered.";
    cpu.append(on);
  }
  // Rows line up with the cards: the CPU starts level with the first wired card.
  const firstY = pinList.length ? Math.min(...pinList.map(meanY)) : top;
  cpu.style.left = cpuX + "px";
  cpu.style.top = Math.max(top, firstY - 40) + "px";
  cpu.style.width = CPU_W + "px";
  peri.stage.append(cpu);

  const bottom = Math.max(
    cpu.offsetTop + cpu.offsetHeight,
    ...cards.map(({ card }) => card.offsetTop + card.offsetHeight),
  );
  const stageW = Math.max(avail, x0 + width, ...cards.map(({ card }) => card.offsetLeft + card.offsetWidth + 20));
  peri.stage.style.height = bottom + 40 + "px";
  peri.stage.style.width = stageW + "px";
  peri.wires.setAttribute("width", stageW);
  peri.wires.setAttribute("height", bottom + 40);
  periLayout = { cards, rows, cpu };
  drawPeriWires();

  if (!items.length) {
    const hint = periEl(
      "p",
      "peri-hint",
      "No peripheral devices yet. Add parts from PARTS (left): buttons, sensors, LEDs, motors. They go on free pins of the CPU.",
    );
    hint.style.top = cpu.offsetTop + cpu.offsetHeight + 24 + "px";
    hint.style.left = Math.max(10, cpuX - 60) + "px";
    peri.stage.append(hint);
  }
}
// The wires, from each card pin to its CPU row (also while a part is dragged).
function drawPeriWires() {
  if (!periLayout) return;
  const { cards, rows, cpu } = periLayout;
  peri.wires.replaceChildren();
  for (const row of rows.values())
    for (const dot of row.querySelectorAll(".cpu-dot")) dot.classList.remove("wired");
  const cpuMid = cpu.offsetLeft + cpu.offsetWidth / 2;
  for (const { card, lines } of cards)
    for (const { line, x } of lines) {
      const row = rows.get(x.pin);
      if (!row) continue;
      // The side of the CPU the card is on now (a dragged card can change sides).
      const onLeft = card.offsetLeft + card.offsetWidth / 2 < cpuMid;
      const fromX = card.offsetLeft + (onLeft ? card.offsetWidth : 0);
      const fromY = card.offsetTop + line.offsetTop + line.offsetHeight / 2;
      const toX = cpu.offsetLeft + (onLeft ? 0 : cpu.offsetWidth);
      const toY = cpu.offsetTop + row.offsetTop + row.offsetHeight / 2;
      const bend = onLeft ? 40 : -40;
      const cls = row.classList.contains("clash") ? "clash" : pinRole(x.use) === "output" ? "out" : "in";
      peri.wires.append(
        periSvg("path", {
          d: `M${fromX},${fromY} C${fromX + bend},${fromY} ${toX - bend},${toY} ${toX},${toY}`,
          class: "peri-wire " + cls,
          fill: "none",
          "data-card": card.dataset.id || "",
        }),
      );
      row.querySelector(".cpu-dot." + (onLeft ? "left" : "right")).classList.add("wired");
      line.querySelector(".cpu-dot").classList.add("wired");
    }
}
// Dragging a part card moves it (its place is saved); a click selects it.
function dragPart(card, p) {
  card.onpointerdown = (event) => {
    if (event.button !== 0) return;
    const sx = event.clientX,
      sy = event.clientY,
      x0 = card.offsetLeft,
      y0 = card.offsetTop;
    let moved = false;
    card.setPointerCapture(event.pointerId);
    card.onpointermove = (ev) => {
      const dx = ev.clientX - sx,
        dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) remember(`move ${p.name}`);
      moved = true;
      card.style.left = Math.max(0, x0 + dx) + "px";
      card.style.top = Math.max(0, y0 + dy) + "px";
      drawPeriWires();
    };
    card.onpointerup = () => {
      card.onpointermove = null;
      if (!moved) return selectPart(p.id);
      p.x = card.offsetLeft;
      p.y = card.offsetTop;
      changed();
      render(); // the CPU rows re-order to the new place
    };
  };
}

// ── A part's Properties (Node tab of the right panel) ──
function showPart() {
  const p = (flow.parts || []).find((q) => q.id === selectedPart);
  if (!p || !partDef(p)) {
    selectedPart = null;
    return panel(false);
  }
  panel(true);
  const def = partDef(p);
  const board = periBoard();
  const area = $("properties");
  area.replaceChildren();
  const kind = periEl("div", "node-kind");
  kind.style.cssText = `--color:${def.color};--tint:${def.color}1f`;
  const text = periEl("div");
  const name = periEl("div", "node-kind-name");
  name.append(periEl("strong", "", def.label), periEl("span", "node-kind-group", `PART · ${def.group}`));
  text.append(name, periEl("div", "node-kind-id mono", "part: " + p.id));
  kind.append(periEl("span", "node-icon", def.icon), text);
  area.append(kind);
  const edited = (rebuild) => {
    changed();
    render();
    if (rebuild) showPart();
  };
  // Name (shown on the board; the program names its own pin nodes).
  const nameLabel = periEl("label", "", "Name");
  const nameInput = periEl("input");
  nameInput.value = p.name;
  nameInput.maxLength = 60;
  nameInput.onchange = () => {
    const v = nameInput.value.trim();
    if (!v) return (nameInput.value = p.name);
    if (chipParts().some((q) => q.id !== p.id && q.name === v)) {
      toast(`Another part is already called ${v}.`);
      return (nameInput.value = p.name);
    }
    p.name = v;
    edited(false);
  };
  nameLabel.append(nameInput);
  area.append(nameLabel);

  // Pins: a number with the suitable pins as buttons, or the one pin the board allows.
  area.append(periEl("div", "group-label", "WIRING"));
  // I2C parts: the usual SDA / SCL pairs, both pins in one click.
  const i2c = def.pins.some((d) => d.shared === "i2c" && d.key === "sda") && def.pins.some((d) => d.key === "scl");
  if (board && i2c && i2cPairs(board).length) {
    area.append(periEl("div", "pin-pairs-label", "Common I2C pins (SDA · SCL):"), i2cPairChips(p, board, edited));
    for (const [level, t] of i2cBusNotes(p, board)) area.append(periEl("div", "pin-" + level, `${{ bad: "✗", info: "i" }[level]} ${t}`));
  }
  for (const d of def.pins) {
    if (!partWhen(p.config, d.when, def.fields)) continue;
    const label = periEl("label", "", d.label);
    const only = board && !d.shared ? fixedPin(board, d.use) : null;
    if (only !== null) {
      if (p.pins[d.key] !== only) {
        p.pins[d.key] = only;
        changed();
        queueMicrotask(render);
      }
      label.append(periEl("div", "pin-fixed", `${pinName(board, only, d.use)} · connected to the chip's only ${d.use === "adc" ? "analog input" : "usable pin"} (set automatically)`));
      area.append(label);
      continue;
    }
    const input = periEl("input");
    input.type = "number";
    input.min = d.optional ? -1 : 0;
    input.max = 54;
    input.step = 1;
    input.value = p.pins[d.key];
    input.onchange = () => {
      const v = Number(input.value);
      if (!Number.isInteger(v) || v < (d.optional ? -1 : 0) || v > 54) return (input.value = p.pins[d.key]);
      remember(`re-pin ${p.name}`);
      followPart(p, () => (p.pins[d.key] = v));
      edited(true);
    };
    label.append(input);
    area.append(label);
    const now = p.pins[d.key];
    if (now >= 0 && board) {
      const x = { pin: now, use: d.use, shared: d.shared };
      const ownSlot = p.type === "sdcard" && board.sd?.[d.key] === now;
      const lines = [
        ...(partPinClash(p, x) ? [["bad", partPinClash(p, x)]] : []),
        ...(ownSlot
          ? [["ok", `GPIO ${now}: the ${d.label.replace(/ pin$/, "")} line of the board's own card slot.`]]
          : pinAdvice(board, now, d.use, p.config.pull, d.shared)),
      ];
      for (const [level, t] of lines)
        area.append(periEl("div", "pin-" + level, `${{ bad: "✗", warn: "!", ok: "✓", info: "i" }[level]} ${t}`));
    }
    if (board && !d.shared) {
      const chips = periEl("div", "pin-chips");
      for (const g of suitablePins(board, d.use)) {
        const b = periEl("button", "", d.use === "adc" ? pinName(board, g, d.use).replace("GPIO ", "") : String(g));
        const takers = pinTakers(g, p.id).filter((u) => u.part);
        if (takers.length) {
          b.classList.add("clash");
          b.title = `used by ${takers.map((u) => u.who).join(", ")}`;
        } else b.title = board.notes?.[g] || board.strapping?.[g] || `GPIO ${g}`;
        if (board.strapping?.[g]) b.classList.add("caution");
        if (g === now) b.classList.add("current");
        b.onclick = () => {
          remember(`re-pin ${p.name}`);
          followPart(p, () => (p.pins[d.key] = g));
          edited(true);
        };
        chips.append(b);
      }
      area.append(chips);
    }
  }

  // Hardware settings.
  const shown = def.fields.filter((f) => partWhen(p.config, f.when, def.fields));
  if (shown.length) area.append(periEl("div", "group-label", "HARDWARE"));
  const controls = new Set(
    [...def.pins, ...def.fields, ...def.signals].flatMap((x) =>
      [x.when || {}].flat().flatMap((w) => Object.keys(w)),
    ),
  );
  for (const f of shown) {
    const label = periEl("label", "", f.label);
    let input;
    if (f.type === "select") {
      input = periEl("select");
      for (const [v, t] of Object.entries(f.options)) {
        const o = periEl("option", "", t);
        o.value = v;
        input.append(o);
      }
    } else {
      input = periEl("input");
      if (f.type === "number") {
        input.type = "number";
        if (f.min !== undefined) input.min = f.min;
        if (f.max !== undefined) input.max = f.max;
        input.step = f.integer ? "1" : "any";
      }
    }
    input.value = p.config[f.key] ?? f.default;
    input.onchange = () => {
      let v = input.value;
      if (f.type === "number") {
        v = Number(v);
        const bad =
          input.value === "" ||
          !Number.isFinite(v) ||
          (f.integer && !Number.isInteger(v)) ||
          (f.min !== undefined && v < f.min) ||
          (f.max !== undefined && v > f.max);
        if (bad) {
          toast(`${f.label}: ${f.min} to ${f.max}${f.integer ? ", whole numbers" : ""}.`);
          return (input.value = p.config[f.key]);
        }
      }
      followPart(p, () => (p.config[f.key] = v));
      edited(controls.has(f.key));
    };
    label.append(input);
    area.append(label);
  }

  // What the program gets (the pin nodes of step 2c read and write these).
  const sigs = partSignals(p, board);
  area.append(periEl("div", "group-label", "SIGNALS FOR THE CPU PROGRAM"));
  const list = periEl("div", "part-signals");
  for (const s of sigs) {
    const row = periEl(
      "div",
      "part-signal " + s.dir,
      `${s.dir === "in" ? "→ program reads" : "← program writes"} ${shortPin(board, s.gpio, "in")} · ${s.label} (${s.unit})`,
    );
    // Which pin node uses it, or a button that adds one to the program.
    const users = pinNodeUsers(p, s.key, s.dir).filter((n) => s.dir === "in" || n.config.signal === s.key);
    if (users.length) {
      const go = periEl("button", "sig-use", `in program: ${users[0].name}`);
      go.title = "Select that node in the CPU program";
      go.onclick = () => {
        const n = users[0];
        if (tabOf(n) !== currentTab) currentTab = tabOf(n);
        selectedPart = null;
        selected = n.id;
        render();
        showNode();
      };
      row.append(go);
    } else if (s.dir === "in" || !pinNodeUsers(p, s.key, "out").length) {
      const add = periEl("button", "sig-add", s.dir === "in" ? "+ Input pin" : "+ Output pin");
      add.title = `Add a ${s.dir === "in" ? "Input pin" : "Output pin"} node for this signal to the CPU program`;
      add.onclick = () => addPinNode(p, s);
      row.append(add);
    }
    list.append(row);
  }
  if (!sigs.length) list.append(periEl("div", "muted", "No signal: wire its pins first."));
  area.append(list);
  area.append(periEl("p", "muted device-help", def.help));
  const remove = periEl("button", "full danger", "Remove part");
  remove.onclick = () => deletePart(p.id);
  area.append(remove);
}

// The pane follows the window size (and the floated window's).
window.addEventListener("resize", () => renderPeripherals());
new ResizeObserver(() => renderPeripherals()).observe(peri.body);
layoutDesign();
