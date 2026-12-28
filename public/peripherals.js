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
// ratio: the left pane's part of the width. While no program is written yet the board has
// nearly all of it (start), and the program pane gets its place when there is one.
const design = { ratio: 0.4, start: 0.8, swapped: false, floated: null, words: false };
const noProgram = () => !design.words && (!flow.nodes.length || noLogic());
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
  const bare = noProgram();
  const ratio = bare ? design.start : design.ratio;
  $("progPane").classList.toggle("bare", bare && !floated);
  peri.pane.style.flex = floated ? "" : `${ratio} 1 0`;
  $("progPane").style.flex = floated ? "1 1 0" : `${1 - ratio} 1 0`;
  // The boxes that came by themselves (a web page …) are to be seen without dragging the
  // bar: wide enough for them, up to 60 %, until the bar has been dragged.
  const right = Math.max(0, ...flow.nodes.filter(onTab).map((n) => n.x + nodeArea(n).w + 40));
  $("progPane").style.minWidth = bare && !floated && !design.dragged && right ? `min(${Math.round(right)}px, 60%)` : "";
}
// ── The vertical bar ──
(() => {
  const grip = $("designGrip");
  const setRatio = (r) => {
    if (noProgram()) design.dragged = true;
    design[noProgram() ? "start" : "ratio"] = Math.max(0.15, Math.min(0.85, r));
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
    setRatio(noProgram() ? 0.8 : 0.4);
    design.dragged = false;
    layoutDesign();
    saveDesign();
    renderPeripherals();
  };
  grip.onkeydown = (event) => {
    const step = { ArrowLeft: -0.03, ArrowRight: 0.03 }[event.key];
    if (!step) return;
    event.preventDefault();
    setRatio((noProgram() ? design.start : design.ratio) + (design.swapped ? -step : step));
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
  holder.append(peri.head, peri.body); // moved, with their handlers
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
  peri.pane.append(peri.head, peri.body);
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
const PART_W = 196; // the widest card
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
  if (gpio === CAMERA_ROW) return "Camera connector";
  if (gpio === WIFI_ROW) return "WiFi";
  if (gpio === BLE_ROW) return "Bluetooth";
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
// and modules.
const I2C_PAIRS = {
  esp32: [[21, 22], [4, 15], [5, 4], [32, 33], [25, 26], [13, 14], [16, 17], [18, 19]],
  esp32s3: [[8, 9], [1, 2], [4, 5], [17, 18], [41, 42], [47, 21], [38, 39]],
  esp32c3: [[8, 9], [4, 5], [6, 7], [0, 1], [2, 3]],
  esp32c6: [[20, 19], [23, 22], [6, 7], [4, 5]],
  esp8266: [[4, 5], [0, 2], [12, 14], [13, 14]],
};
function i2cChip(board) {
  const m = /:(esp32s3|esp32c3|esp32c6)\b/.exec(board.fqbn || "");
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
// Best first: pins with no catch, then those of the SD card slot, the I2C bus, boot pins,
// and last UART (serial log) and the like.
const pinCatch = (board, g) =>
  (!board.notes?.[g] ? 0 : /\bSD\b/.test(board.notes[g]) ? 3 : 9) +
  (board.strapping?.[g] ? 7 : 0) +
  (g === board.i2c?.sda || g === board.i2c?.scl ? 8 : 0) + // (the last to go: a display or sensor will want them)
  (Object.values(board.sd || {}).includes(g) ? 4 : 0); // the card slot's
// Pins taken on this chip, by parts and by nodes (but: not by this one).
const pinsTaken = (but = null) => new Set([...chipParts().flatMap(partPins), ...chipFlow().nodes.filter((n) => n !== but).flatMap(nodePins), ...(linkOnBoard() ? linkPins() : [])].map((x) => x.pin));
// The pins of a part that is a node (microphone, speaker, Status display …): a screen on
// the board's I2C bus, the others on free pins that suit them.
function freeNodePins(n, board) {
  if (!board) return;
  const taken = pinsTaken(n);
  for (const x of nodePins(n)) {
    if ((x.key === "sda" || x.key === "scl") && board.i2c?.[x.key] !== undefined) {
      n.config[x.key] = board.i2c[x.key];
      continue;
    }
    const pin = suitablePins(board, x.use)
      .filter((g) => !taken.has(g))
      .sort((a, b) => pinCatch(board, a) - pinCatch(board, b))[0];
    if (pin === undefined) toast(`${n.label}: no free pin that suits ${x.label || x.key} on this board. Choose one in its Properties.`);
    else {
      n.config[x.key] = pin;
      taken.add(pin);
    }
  }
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
  const taken = pinsTaken(); // (a bus too: only its own kind of part joins it)
  const pins = {};
  const short = [];
  for (const d of def.pins) {
    const wanted = want?.pins?.[d.key];
    if (d.optional && !d.choose) {
      pins[d.key] = wanted ?? d.default;
      continue;
    }
    if (slot && Number.isInteger(slot[d.key])) {
      pins[d.key] = slot[d.key];
      continue;
    }
    // I2C parts join the board's bus; the others take a free pin that suits them
    // (the one wanted first).
    const same = d.shared === "tft" && chipParts().find((q) => q.type === type); // displays share SCK and MOSI
    // (the usual I2C pins, unless a part that is not on the bus has one of them)
    const bus = d.shared === "i2c" && board?.i2c && !chipParts().some((q) => partPins(q).some((x) => x.shared !== "i2c" && (x.pin === board.i2c.sda || x.pin === board.i2c.scl)));
    let pin = same ? same.pins[d.key] : bus && board.i2c[d.key] !== undefined ? board.i2c[d.key] : null;
    if (
      pin === null &&
      Number.isInteger(wanted) &&
      !taken.has(wanted) &&
      (!board || suitablePins(board, d.use).includes(wanted))
    )
      pin = wanted;
    if (pin === null) {
      // The part's usual pin first, then the best of the others.
      const fits = board
        ? suitablePins(board, d.use)
            .filter((g) => !taken.has(g))
            .sort((a, b) => (a === d.default ? -1 : b === d.default ? 1 : pinCatch(board, a) - pinCatch(board, b)))
        : [];
      pin = fits[0] ?? d.default;
      if (board && !fits.length) short.push(d.label);
    }
    pins[d.key] = pin;
    if (d.shared !== "i2c" && partWhen(config, d.when, def.fields)) taken.add(pin);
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
  autoBoxes(); // its box in the program
  showPart(); // with the list of what can be added to it (extras.js)
  $("properties").querySelector(".every-row input")?.select(); // how often? asked at once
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
  selectPart(part.id);
}
function deletePart(id) {
  if (id === "phone") return removePhone(); // phonecontrol.js
  if (id.startsWith("use:")) return setUse(CHIP_USES.find((u) => u.id === id.slice(4)), false); // chipuses.js
  const p = (flow.parts || []).find((q) => q.id === id);
  if (!p) return;
  remember(`delete ${p.name}`);
  // Its boxes in the program go with it.
  const boxes = new Set(chipFlow().nodes.filter((n) => isPinNode(n) && pinNodeSignal(n)?.part?.id === id).map((n) => n.id));
  for (const n of flow.nodes) if (n.extra && boxes.has(n.extra)) boxes.add(n.id); // what was added to it
  const asked = boxes.size;
  alsoGone(flow.nodes, flow.edges, boxes, staysAlone); // what is left without a value (nextstep.js)
  const hubs = flow.edges.filter((e) => boxes.has(e.from) || boxes.has(e.to)).map((e) => flow.nodes.find((n) => n.id === (boxes.has(e.from) ? e.to : e.from)));
  flow.nodes = flow.nodes.filter((n) => !boxes.has(n.id));
  flow.edges = flow.edges.filter((e) => !boxes.has(e.from) && !boxes.has(e.to));
  autoCodeTemplate(...hubs);
  flow.parts = flow.parts.filter((q) => q.id !== id);
  if (!flow.parts.length) delete flow.parts;
  if (selectedPart === id) selectedPart = null;
  changed();
  render();
  panel(false);
  toast(`${p.name} removed from the board${boxes.size ? ", and its box from the program" : ""}${goneWords(boxes.size - asked)}. Undo brings it back.`);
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
  if (isPolled(n)) return `${shortPin(board, x.sig.gpio, "in")} · ${n.config.kind === "potentiometer" && n.config.send === "change" ? "when it changes" : `every ${everyText(n.config.interval)}`}${n.config.kind === "potentiometer" ? ` · 0–${2 ** readBits(n) - 1}` : ""}`;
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
  // (A display takes several boxes: each writes its own line.)
  const twin = isDisplayPart(x.part) ? null : pinNodeUsers(x.part, x.sig.key, pinDir(n)).find((m) => m.id !== n.id);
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
  if (n.type === "pin-in" && kindChanged && x.part.type === "potentiometer") n.config.send = "change"; // not the same number again and again
  if (followName) setName(n, autoName(n));
}
// ── How often a knob or a sensor sends its value ──
// Such a part has no value “of its own accord”: the program reads it every so often, and
// that is how often a message goes out. So the time is asked where the part is added, not in
// a box behind it that drops what was read too often.
const isPolled = (n) => n.type === "pin-in" && !!pinNodeSignal(n) && partWhen(n.config, catalog["pin-in"].fields.find((f) => f.key === "interval").when, catalog["pin-in"].fields);
const everyText = (ms) => (ms % 60000 === 0 ? `${ms / 60000} min` : `${ms / 1000} s`);
// A knob, how finely it is read: with 8 bits it gives 0 to 255, just what a lamp's brightness
// takes; no box behind it that changes the range.
const readBits = (n) => Number(n.config.bits) || (periBoard()?.family === "esp8266" ? 10 : 12);
function rangeLabel(n, done) {
  const label = periEl("label", "", "Read it as");
  const pick = periEl("select");
  pick.setAttribute("aria-label", "Range of the reading");
  const now = readBits(n);
  for (const [bits, text] of [[8, "0 to 255"], [10, "0 to 1023"], [12, "0 to 4095"]]) pick.append(new Option(text, bits));
  pick.value = now;
  pick.onchange = () => {
    const old = 2 ** readBits(n) - 1,
      top = 2 ** Number(pick.value) - 1;
    remember("the range of the reading");
    n.config.bits = pick.value;
    // A Change the range right behind it that took the whole turn still does.
    for (const e of flow.edges.filter((e) => e.from === n.id)) {
      const m = flow.nodes.find((x) => x.id === e.to);
      if (m?.type === "scale" && Number(m.config.inMin) === 0 && Number(m.config.inMax) === old) m.config.inMax = top;
    }
    changed();
    render();
    done();
  };
  label.append(pick);
  return label;
}
// A knob: the same number again and again, or only a new one.
function sendLabel(n, done) {
  const label = periEl("label", "", "Send");
  const pick = periEl("select");
  pick.setAttribute("aria-label", "When the value is sent");
  pick.append(new Option("only when it changes", "change"), new Option("every time", "every"));
  pick.value = n.config.send || "every";
  pick.onchange = () => {
    remember("when it sends");
    n.config.send = pick.value;
    changed();
    render();
    done();
  };
  label.append(pick);
  return label;
}
// The question, for the boxes of one part (a DHT has two). done: after a new time.
function everyRow(boxes, done = () => {}) {
  const least = boxes.some((n) => n.config.kind === "dht") ? 2 : 0.05;
  const row = periEl("div", "every-row");
  const knob = boxes.length === 1 && boxes[0].config.kind === "potentiometer";
  const label = periEl("label", "", knob ? "Look every" : "Send a value every");
  const input = Object.assign(periEl("input"), { type: "number", min: least, max: 86400, step: "any", value: boxes[0].config.interval / 1000 });
  input.setAttribute("aria-label", "Seconds between two values");
  label.append(input, periEl("span", "", "seconds"));
  const quick = periEl("div", "every-quick");
  const set = (s) => {
    if (!Number.isFinite(s) || s < least || s > 86400) {
      input.value = boxes[0].config.interval / 1000;
      return toast(`From ${least} second${least === 1 ? "" : "s"} to a day (86400).`);
    }
    const ms = Math.round(s * 1000);
    input.value = s;
    if (boxes.every((n) => n.config.interval === ms)) return;
    remember("how often it sends");
    for (const n of boxes) n.config.interval = ms;
    changed();
    render();
    done();
  };
  for (const s of [0.2, 1, 10, 60].filter((s) => s >= least)) {
    const b = periEl("button", "", everyText(s * 1000));
    b.type = "button";
    b.onclick = () => set(s);
    quick.append(b);
  }
  input.onchange = () => set(input.value === "" ? NaN : Number(input.value));
  const range = knob ? rangeLabel(boxes[0], done) : null;
  row.append(...(knob ? [sendLabel(boxes[0], done)] : []), label, quick, ...(range ? [range] : []), periEl("p", "muted", `Short: it follows quickly. Long: fewer messages for MQTT, a display or an SD card.${knob ? " Only when it changes: nothing goes out while the knob stands still." : ""}${range ? " 0 to 255 is what a lamp's brightness takes; 0 to 4095 has the finest steps." : ""}`));
  return row;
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
    case "tftdisplay":
      return as("tft-write", { ...x.part.pins, ...h });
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
// ── The program's boxes come by themselves from the board (left → right) ──
// The board decides which boxes the program has: each part its Input pin / Output pin
// (both readings of a DHT, both directions of a serial port), each tick on the CPU its
// boxes (chipuses.js), and the camera, Inject and Terminal are boxes themselves. Inputs
// stand left, outputs right; the first of each are wired together, and after that each
// output's Properties say what controls it (sources.js). A program you wired yourself is left
// as it is: a new part's box is then only put beside it (or joined to its one C/C++ node).
const AUTO_X = { in: 40, hub: 280, out: 520 };
const ownBoxes = () => new Set(Object.values(phoneLogicNodes()).filter(Boolean)); // of the phone
const fromBoard = (n, phone = ownBoxes()) => nodeIsPart(n) || isPinNode(n) || !!chipUseOf(n) || isTestTool(n) || !!n.extra || phone.has(n);
// Nothing but what the board put there: no program written yet.
function noLogic() {
  const phone = ownBoxes();
  const hub = (n) => n.type === "arduino" && !phone.has(n) && codeUntouched(n);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  return (
    flow.nodes.every((n) => fromBoard(n, phone) || hub(n)) &&
    flow.edges.every((e) => {
      const ends = [byId.get(e.from), byId.get(e.to)];
      return ends.some((n) => n && (phone.has(n) || n.extra || hub(n))) || ends.every((n) => n && fromBoard(n, phone)); // (sources.js)
    })
  );
}
// The boxes the board asks for that are not in the program yet: [{ dir, … }].
function missingBoxes() {
  const board = periBoard();
  const list = [];
  for (const part of chipParts()) {
    const sigs = partSignals(part, board);
    const all = part.type === "dht" || part.type === "uart";
    // One is enough when there is any (another signal may have been chosen).
    if (!all && sigs.some((s) => pinNodeUsers(part, s.key, s.dir).length)) continue;
    for (const sig of all ? sigs : sigs.slice(0, 1)) if (!pinNodeUsers(part, sig.key, sig.dir).length) list.push({ dir: sig.dir, part, sig });
  }
  return [...list, ...usesPending()];
}
const boxDir = (n) =>
  n.type === "status" ? ""
  : ["speak", "display", "debug", "test-scope", "test-screen", "usb-out"].includes(n.type) ? "out"
  : ["camera", "test-switch", "test-button", "func-gen", "pulse-train", "voice-in"].includes(n.type) ? "in"
  : n.type === "terminal" ? "in"
  : chipUseOf(n) || /^mqtt-/.test(n.type) ? { in: "in", ut: "out" }[n.type.slice(-2)] || "" : isPinNode(n) ? (pinDir(n) === "in" ? "in" : "out") : catalog[n.type].source ? "in" : catalog[n.type].sink ? "out" : "";
// ── C/C++ in front of one output ──
// Does this C/C++ box work for one part alone (extras.js)?
const codeForOne = (n) => !!n.extra;
// Puts one there. What came to the output goes through it; from a C/C++ box that is still
// empty, it gets that box's inputs instead, to work out the value from them.
function codeBefore(out) {
  remember(`C/C++ before ${nodeTitle(out)}`);
  const into = flow.edges.filter((e) => e.to === out.id);
  const empty = into.length === 1 ? flow.nodes.find((n) => n.id === into[0].from && n.type === "arduino" && codeUntouched(n) && !/^\s*[^\s/]/m.test(n.config.message || "")) : null;
  const n = {
    id: newNodeId(),
    ...(out.tab ? { tab: out.tab } : {}),
    type: "arduino",
    extra: out.id,
    label: `${nodeTitle(out)} · before it`,
    x: Math.max(30, out.x - 190),
    y: out.y,
    config: Object.fromEntries(catalog.arduino.fields.map((f) => [f.key, f.default])),
  };
  n.name = autoName(n);
  flow.nodes.push(n);
  const sources = empty ? flow.edges.filter((e) => e.to === empty.id) : into;
  flow.edges = flow.edges.filter((e) => e.to !== out.id);
  for (const e of sources) flow.edges.push({ ...e, to: n.id });
  flow.edges.push({ from: n.id, to: out.id });
  Object.assign(n.config, codeTemplate(n, !empty && sources.length > 0));
  if (empty) {
    // The empty one goes once it has no output left.
    if (!flow.edges.some((e) => e.from === empty.id)) {
      flow.nodes = flow.nodes.filter((m) => m !== empty);
      flow.edges = flow.edges.filter((e) => e.to !== empty.id);
    } else autoCodeTemplate(empty);
  }
  selected = n.id;
  selectedLink = selectedPart = null;
  changed();
  render();
  extraPlace(out);
  render();
  showNode();
  openCodeEditor(n);
}
// Adds what is missing; added: boxes just put there by a click in PARTS, to place and wire.
// Part of the edit under way (its undo step), without selecting anything.
// wantHub: with a C/C++ box between them all, to write the program in.
const onlyShows = (n) => ["display", "debug"].includes(n.type) || (isPinNode(n) && isDisplayPart(pinNodeSignal(n)?.part));
function autoBoxes(added = [], wantHub = false) {
  const fresh = [...added];
  const plain = noLogic();
  for (const want of missingBoxes()) {
    const type = want.type || (want.dir === "in" ? "pin-in" : "pin-out");
    if (chipFlow().nodes.length >= 63) {
      toast("The program has 64 boxes, the most a chip takes: no box was added for this.");
      break;
    }
    const n = {
      id: newNodeId(),
      ...(flow.tabs ? { tab: currentTab } : {}),
      type,
      label: want.label || (want.part.type === "dht" || want.part.type === "uart" ? `${want.part.name} · ${want.sig.label}` : want.part.name),
      x: AUTO_X.hub,
      y: 40,
      config: { ...Object.fromEntries(catalog[type].fields.map((f) => [f.key, f.default])), ...want.config },
    };
    if (want.part) setPinSignal(n, want);
    n.name = autoName(n);
    flow.nodes.push(n);
    fresh.push(n);
  }
  const dir = new Map(fresh.map((n) => [n, boxDir(n)]));
  const phone = ownBoxes();
  const codes = flow.nodes.filter((n) => onTab(n) && n.type === "arduino" && !phone.has(n));
  // (a C/C++ box in front of one output, codeBefore(), is not the one for all)
  const main = codes.filter((n) => !codeForOne(n));
  let hub = main.length === 1 ? main[0] : null;
  if (wantHub && !hub && !main.length && plain && !periBoard()?.linux) {
    const loose = (n) => ({ in: !flow.edges.some((e) => e.from === extraEnd(n).id), out: !flow.edges.some((e) => e.to === extraEnd(n).id) })[boxDir(n)];
    const mine = flow.nodes.filter((n) => onTab(n) && !n.extra && !phone.has(n) && loose(n));
    if (mine.some((n) => boxDir(n) === "in") && mine.some((n) => boxDir(n) === "out")) {
      hub = { id: newNodeId(), ...(flow.tabs ? { tab: currentTab } : {}), type: "arduino", label: catalog.arduino.label, x: AUTO_X.hub, y: 40, config: Object.fromEntries(catalog.arduino.fields.map((f) => [f.key, f.default])) };
      hub.name = autoName(hub);
      flow.nodes.push(hub);
      for (const n of mine) dir.set(n, boxDir(n));
      fresh.push(hub);
    }
  }
  if (!fresh.length) return;
  if (hub) {
    for (const [n, d] of dir)
      if (d === "in" && !flow.edges.some((e) => e.from === extraEnd(n).id)) flow.edges.push({ from: extraEnd(n).id, to: hub.id });
      else if (d === "out" && !flow.edges.some((e) => e.to === extraEnd(n).id)) flow.edges.push({ from: hub.id, to: extraEnd(n).id });
    autoCodeTemplate(hub); // only while its code is still a template
  }
  changed();
  render(); // their real sizes
  const x0 = hub && !fresh.includes(hub) ? hub.x : AUTO_X.hub;
  for (const n of fresh) {
    const d = dir.get(n);
    const right = d === "out" || n.type === "web-page"; // (what people see: with the outputs)
    n.x = Math.max(30, Math.min(1200, d === "in" ? x0 - 240 : right ? x0 + 240 : x0));
    const others = flow.nodes.filter((m) => m !== n && onTab(m) && !(fresh.includes(m) && fresh.indexOf(m) > fresh.indexOf(n))).map(nodeArea);
    n.y = n === hub ? 130 : 40;
    while (n.y < 740 && others.some((o) => areasTouch(nodeArea(n), o))) n.y += 10;
    if (n.y >= 740) Object.assign(n, freeSpot(nodeArea(n), n));
  }
  // One input and one output: they belong together. With more, the output's Properties ask
  // what controls it (sources.js).
  const both = flow.nodes.filter((n) => !n.extra && !phone.has(n) && n.type !== "arduino" && n.type !== "camera");
  const ins = both.filter((n) => boxDir(n) === "in"),
    outs = both.filter((n) => boxDir(n) === "out");
  if (!hub && plain && !periBoard()?.linux && ins.length === 1 && outs.length === 1 && (!chipUseOf(ins[0]) || chipUseOf(ins[0]) !== chipUseOf(outs[0])) && !flow.edges.some((e) => e.from === extraEnd(ins[0]).id || e.to === extraEnd(outs[0]).id)) asOneStep(() => connectNodes(ins[0], outs[0]));
  // What only shows a value (a screen, Debug): with one input in the program it shows that,
  // also when the input controls something already.
  else if (!hub && plain && !periBoard()?.linux && ins.length === 1 && !flow.nodes.some((n) => n.type === "camera"))
    for (const n of outs)
      if (fresh.includes(n) && n.type !== "display" && onlyShows(n) && chipUseOf(ins[0]) !== (chipUseOf(n) || 0) && !flow.edges.some((e) => e.to === extraEnd(n).id)) {
        asOneStep(() => connectNodes(ins[0], n));
        toast(`${nodeTitle(n)} shows what comes from ${nodeTitle(ins[0])}.`);
      }
  // The camera: its picture goes to the web page (or what else shows it). With only a
  // button on the board, the button is its trigger.
  const cam = plain && !hub && !periBoard()?.linux && flow.nodes.find((n) => n.type === "camera" && onTab(n) && !phone.has(n));
  if (cam) {
    const to = outs.filter((n) => (fresh.includes(n) || fresh.includes(cam)) && !flow.edges.some((e) => e.to === extraEnd(n).id) && (["web-out", "test-screen", "debug", "usb-out"].includes(n.type) || (n.type === "mqtt-out" && (n.config.protocol || "mqtt") === "mqtt")));
    for (const n of to) {
      if (n.type === "mqtt-out" && n.config.topic === catalog["mqtt-out"].fields.find((f) => f.key === "topic").default) n.config.topic = CAMERA_TOPIC;
      asOneStep(() => connectNodes(cam, n));
    }
    if (!to.length && !outs.length && ins.length === 1 && isPinNode(ins[0]) && extraKind(ins[0]) === "digital" && !flow.edges.some((e) => e.to === cam.id || e.from === extraEnd(ins[0]).id)) {
      asOneStep(() => connectNodes(ins[0], cam));
      Object.assign(cam, { x: x0 + 240, y: ins[0].y }); // after its trigger
    }
  }
  screenShowsInputs(); // the board's own screen (chipuses.js)
  for (const n of fresh) if (onlyShows(n)) rollMessages(n);
  render();
}
// ── The part library (PARTS tab, left) ──
function buildPartPalette() {
  const box = $("partPalette");
  box.replaceChildren();
  const groups = { INPUTS: "INPUTS", SENSORS: "SENSORS", OUTPUTS: "OUTPUTS", PORTS: "PORTS" };
  for (const group of Object.keys(groups)) {
    box.append(periEl("div", "group-label", group));
    for (const [type, d] of Object.entries(partTypes)) {
      if (d.group !== group || type === "i2cdisplay" || type === "tftdisplay") continue;
      const b = periEl("button", "palette-node");
      b.style.cssText = `--color:${d.color};--tint:${d.color}1f`;
      b.title = d.help;
      const icon = periEl("span", "node-icon", d.icon);
      const pic = partPic(type);
      if (pic) icon.replaceChildren(pic);
      b.append(icon, periEl("b", "", d.label), periEl("span", "", "+"));
      b.onclick = () => (type === "uart" ? addSerialPort() : addPart(type));
      box.append(b);
    }
    if (group === "INPUTS") box.append(usbPalette, terminalPart()); // Inject (app.js), Terminal (chipuses.js)
    if (group === "SENSORS") box.append(cameraPalette); // the camera (app.js)
    if (nodePalettes[group]) box.append(nodePalettes[group]); // microphone, speaker … (app.js)
    if (group === "PORTS") box.append(linkPart()); // chipuses.js
    if (group === "OUTPUTS") box.append(periEl("div", "group-label", "DISPLAYS"), displayPalette()); // displays.js
    if (group === "OUTPUTS") box.append(periEl("div", "group-label", "PHONE"), phonePalette);
  }
}
// The library follows the pane you work in: PARTS for the board, NODE LIBRARY for
// the program. With EXAMPLES open, the examples of that pane (examples.js).
peri.body.addEventListener("pointerdown", () => {
  if (!$("examplesPane").hidden) {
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
// Clicking empty board space clears the part selection.
peri.body.addEventListener("click", (event) => {
  if (event.target.closest(".peri-part, .cpu-block") || !selectedPart) return;
  selectedPart = null;
  render();
  panel(false);
});

// ── Drawing ──
// Cards (parts and the program's hardware nodes) go in columns beside the CPU:
// inputs left, outputs right; a part you dragged keeps its place. The CPU's pins then
// follow the cards: each on the side of its part and level with it, so the wires run
// straight and never cross (only a pin shared by several parts can make them cross).
let periLayout = null;
// Inject and Terminal (USB_PARTS in app.js) are parts on the CPU's USB serial port: a
// row of its own below the GPIOs, which all of them share.
const USB_ROW = 1000;
const usbPins = () => [{ key: "pin", pin: USB_ROW, use: "in", shared: "usb" }];
// The camera's flat cable goes into the board's camera connector: one row as well.
const CAMERA_ROW = 1001;
const cameraPins = () => [{ key: "pin", pin: CAMERA_ROW, use: "in", shared: "camera" }];
// A phone reaches the board through the air.
const WIFI_ROW = 1002,
  BLE_ROW = 1003;
const phonePins = (row) => [{ key: "pin", pin: row, use: "in", shared: "air" + row }];
// Nodes that are a part themselves (no pin node between).
const nodeIsPart = (n) => USB_PARTS.includes(n.type) || isCamera(n) || isPhoneNode(n) || !!partNode(n);
const nodePartPins = (n) =>
  isCamera(n) ? cameraPins() : n.type === "pwa" ? phonePins(WIFI_ROW) : n.type === "ble-phone" ? phonePins(BLE_ROW) : partNode(n) ? nodePins(n) : usbPins();
// Width of a part's card: small things small.
const WIDE_PARTS = ["stepper", "uart", "sdcard", "i2cdisplay", "tftdisplay", "mpu6050"];
function renderPeripherals() {
  if (!peri.stage || !Object.keys(catalog).length) return; // types not loaded yet
  layoutDesign(); // the first program node, or the last one deleted
  syncPinKinds();
  const board = periBoard();
  // The phone with switches for the outputs (phonecontrol.js): one card, with the PWA
  // node that its set-up made.
  const phone = phoneOnBoard();
  const phoneNode = phone ? phoneLogicNodes().pwa : null;
  const items = [
    ...(phone
      ? [{ id: "phone", phone: true, usb: true, pic: "phone", title: "Phone", icon: "📱", color: "#2f8a5b", kind: "switches the outputs from a phone", pins: phonePins(WIFI_ROW), input: true }]
      : []),
    // Another board over I2C: one card for its boxes (chipuses.js).
    ...(linkOnBoard()
      ? [{ id: "i2c", use: "use:i2c", usb: true, pic: "board", title: "Another board", icon: "▣", color: "#5d7681", kind: "I2C link", pins: linkPins(), input: true }]
      : []),
    // The terminal: one card for what comes in and what goes out.
    ...(terminalOnBoard()
      ? [{ id: "terminal", use: "use:terminal", usb: true, pic: "terminal", title: "Terminal", icon: ">_", color: "#8b9d57", kind: "typed and shown on the PC", pins: usbPins(), input: true }]
      : []),
    ...chipParts().map((p) => {
      const def = partDef(p);
      return {
        id: p.id,
        part: p,
        pic: partLook(p),
        title: p.name,
        icon: def.icon,
        color: def.color,
        kind: def.label,
        pins: partPins(p),
        input: def.group !== "OUTPUTS" && p.type !== "sdcard", // (values are written to a card)
      };
    }),
    ...chipFlow()
      .nodes.filter((n) => n !== phoneNode && !chipUseOf(n)?.part)
      .map((n) => ({ n, pins: nodeIsPart(n) ? nodePartPins(n) : nodePins(n) }))
      .filter((x) => x.pins.length)
      .map(({ n, pins }) => ({
        id: n.id,
        node: n,
        usb: nodeIsPart(n),
        pic: isCamera(n) ? "camera" : isPhoneNode(n) ? "phone" : partNode(n)?.pic || n.type,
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
  // Inputs left, outputs right, the CPU between them: always, also in a narrow pane (its
  // wires, CPU and cards are then smaller).
  const roomy = avail >= 640;
  peri.stage.classList.toggle("compact", !roomy);
  const cpuW = roomy ? 200 : 140,
    gap = roomy ? 84 : 26;
  const partW = Math.max(116, Math.min(PART_W, Math.floor((avail - 16 - cpuW - 2 * gap) / 2)));
  const width = 2 * (partW + gap) + cpuW;
  const x0 = Math.max(8, Math.round((avail - width) / 2));
  const cpuX = x0 + partW + gap;
  const top = 32;

  // Cards first (the CPU rows follow them).
  const cards = [];
  const column = (list, x, side) => {
    let y = top;
    for (const it of list) {
      const card = periEl("button", `peri-part ${side}${it.usb ? " usb" : it.node ? " program" : ""}`);
      // Where you dragged it: with the part, or for a node in flow.places.
      const at = it.part ? it.part : it.usb ? placeOf(it.id) : null;
      const placed = at?.x !== undefined;
      const pic = it.node && !it.usb ? null : partPic(it.pic);
      const wide = pic && (it.usb || WIDE_PARTS.includes(it.pic));
      const w = !pic ? partW : Math.min(partW, wide ? 156 : 132);
      // Small cards stand next to the CPU.
      card.style.left = (placed ? at.x : side === "left" ? x + partW - w : x) + "px";
      card.style.top = (placed ? at.y : y) + "px";
      card.style.width = w + "px";
      card.style.setProperty("--color", it.color);
      const title = periEl("div", "peri-part-title");
      const body = pic ? periEl("div", "peri-part-body") : card; // beside the drawing
      if (pic) {
        card.classList.add("pictured");
        card.append(pic, body);
        title.append(periEl("strong", "", it.title));
        body.append(title);
      } else {
        title.append(periEl("span", "peri-part-icon", it.icon), periEl("strong", "", it.title));
        if (it.node) title.append(periEl("span", "peri-tag", it.usb ? it.node.name : "program"));
        body.append(title, periEl("div", "peri-part-kind", it.kind));
      }
      const lines = it.pins.map((x) => {
        const line = periEl("div", "peri-part-pin " + (pinRole(x.use) === "output" ? "out" : "in"));
        const label = x.key === "pin" || x.key === "data" ? "" : (x.label || x.key).replace(/ pin.*$/i, "").toUpperCase() + " ";
        line.append(
          periEl("span", "", label),
          periEl("b", "", periPinName(board, x.pin, x.use).split(" · ")[0]),
          periEl("span", "cpu-dot " + (side === "left" ? "right" : "left")),
        );
        body.append(line);
        return { line, x };
      });
      // What is added to it (extras.js), under its pins.
      const mine = (it.use === "use:terminal" ? useNodes(TERMINAL) : it.node ? [it.node] : it.part ? chipFlow().nodes.filter((n) => isPinNode(n) && pinNodeSignal(n, board)?.part?.id === it.part.id) : []).filter((n) => fromBoard(n));
      const added = mine.flatMap(extrasOf);
      for (const n of added) if (!isJoin(n)) body.append(periEl("div", "peri-extra", `+ ${n.label.split(" · ").at(-1).replace(/^(before|after) it$/, "C/C++")}`));
      // … and what controls it (sources.js).
      for (const n of mine.filter((m) => boxDir(m) === "out")) {
        const from = sourcesOf(n).map((c) => nodeTitle(c));
        const join = extrasOf(n).find(isJoin);
        const other = flow.edges.some((e) => e.to === extraEnd(n).id);
        const line = periEl("div", "peri-from" + (from.length || other ? "" : " none"), from.length ? `← ${from.join(join && extraEntry(join).id === "allOn" ? " + " : ", ")}` : other ? "← program" : "← what controls it?");
        line.title = from.join(", ") || "Click, and tick what controls it";
        body.append(line);
      }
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
        } else card.title = `${it.title} (${it.kind}): click for its Properties, drag to move`;
        if (selectedPart === it.part.id) card.classList.add("selected");
        dragCard(card, it.title, (x, y) => Object.assign(it.part, { x, y }), () => selectPart(it.part.id));
      } else {
        card.title = it.id === "terminal"
          ? "Terminal: what you type comes in, what the board says goes out. Click for its command words and what it shows; drag to move."
          : it.use
          ? "Another board, over I2C (SDA, SCL, GND). Click for its pins, role and address; drag to move."
          : it.phone
          ? "Phone: switches the outputs of this board. Click to set it up, for its QR codes and its security; drag to move."
          : isPhoneNode(it.node)
          ? `${it.node.name}: a phone. Its node is in the CPU program; click for its Properties.`
          : isCamera(it.node)
          ? `${it.node.name}: in the board's camera connector. Its node is in the CPU program; click for its Properties.`
          : it.usb
          ? `${it.node.name}: triggered from the PC. Its node is in the CPU program; click to edit it.`
          : `${it.node.name}: a hardware node of the CPU program. Click to edit it there.`;
        const open = it.phone ? selectPhone : it.use ? () => selectPart(it.use) : () => {
          if (!onTab(it.node)) currentTab = tabOf(it.node);
          selectNodes([it.node.id], it.node.id);
          // In 🧪 Test board: straight to where its value is typed (iopanel.js).
          if (typeof PANE !== "undefined" && PANE) document.querySelector(`.io-panel [data-inject="${it.node.id}"]`)?.select();
        };
        if (it.usb) dragCard(card, it.title, (x, y) => setPlace(it.id, x, y), open);
        else card.onclick = open;
        if (it.phone || it.use ? selectedPart === (it.use || "phone") : selected === it.node.id) card.classList.add("selected");
      }
      peri.stage.append(card);
      cards.push({ card, lines, side, it });
      if (!placed) y += card.offsetHeight + 14;
    }
  };
  column(inputs, x0, "left");
  column(outputs, cpuX + cpuW + gap, "right");

  // The CPU, its rows in the order of the card pins wired to them.
  // Its pins can be anywhere, so each stands on the side of its parts: a pin with parts on
  // both sides (a bus) on both.
  const cpuAt = placeOf("cpu");
  const cpuMid = (cpuAt?.x ?? cpuX) + cpuW / 2;
  const users = { left: new Map(), right: new Map() }; // gpio → [{ y, use }]
  const everyUse = new Map();
  for (const { card, lines } of cards) {
    const mine = users[periSide(card, cpuMid)];
    for (const { line, x } of lines) {
      const u = { y: card.offsetTop + line.offsetTop + line.offsetHeight / 2, use: x.use, shared: x.shared };
      mine.set(x.pin, [...(mine.get(x.pin) || []), u]);
      everyUse.set(x.pin, [...(everyUse.get(x.pin) || []), u]);
    }
  }
  const meanY = (list) => list.reduce((s, u) => s + u.y, 0) / list.length;
  const firstY = Math.min(...Object.values(users).flatMap((m) => [...m.values()].map(meanY)));
  const cpu = periEl("div", "cpu-block");
  const head = periEl("div", "cpu-head");
  head.append(periEl("span", "cpu-icon", "▣"), periEl("strong", "", board?.label || "CPU"));
  if (chipName) head.append(periEl("span", "cpu-chip", chipName));
  head.title = "The CPU (board chosen in the Device panel), with the pins its parts use";
  cpu.append(head);
  const rows = { left: new Map(), right: new Map() };
  // The CPU grows with its parts: each row stands level with the parts it goes to, so the
  // wires run straight and have room (parts dragged far apart do not stretch it forever).
  const cols = periEl("div", "cpu-cols");
  for (const side of ["left", "right"]) {
    const col = periEl("div", "cpu-col " + side);
    let end = 0; // of the row above, from the first row's top
    const list = [...users[side]].map(([gpio, us]) => ({ gpio, us, y: meanY(us) })).sort((a, b) => a.y - b.y || a.gpio - b.gpio);
    for (const { gpio, us, y } of list) {
      const row = periEl("div", "cpu-pin " + roleClass(everyUse.get(gpio)));
      const name = periPinName(board, gpio, us[0].use);
      row.append(periEl("span", "cpu-dot " + side), periEl("b", "", gpio === CAMERA_ROW ? "Camera" : name));
      row.title = name;
      const space = Math.max(end ? 4 : 0, Math.min(90, Math.round(y - firstY) - end));
      row.style.marginTop = space + "px";
      end += space + 22;
      rows[side].set(gpio, row);
      col.append(row);
    }
    cols.append(col);
  }
  if (everyUse.size) cpu.append(cols);
  else cpu.append(periEl("div", "cpu-empty", "no pins in use yet"));
  cpu.title = "The board. Drag to move; click for its settings (Device panel).";
  // Moving the CPU leaves the parts where they are now.
  const keepParts = () => {
    for (const { card, it } of cards)
      if (it.part) Object.assign(it.part, { x: card.offsetLeft, y: card.offsetTop });
      else if (it.usb) setPlace(it.id, card.offsetLeft, card.offsetTop);
  };
  dragCard(cpu, "the CPU", (x, y) => (keepParts(), setPlace("cpu", x, y)), () => {
    selectedPart = selected = selectedLink = null;
    render();
    panel(false); // the Device panel: which board it is
  });
  // Built-in parts: on the board itself, so not wired (C: shown automatically).
  const builtins = [
    board?.display && `▭ Screen ${board.display.width}×${board.display.height}`,
    // (a camera that is in use is drawn as a part, wired to its connector)
    board?.camera && !everyUse.has(CAMERA_ROW) && "📷 Camera connector (free)",
  ].filter(Boolean);
  if (builtins.length) {
    const on = periEl("div", "cpu-builtin");
    on.append(periEl("span", "cpu-builtin-label", "ON THE BOARD"));
    for (const b of builtins) on.append(periEl("div", "", b));
    on.title = "Built into the board: the program uses them directly (Display node, camera nodes); their pins are not offered.";
    cpu.append(on);
  }
  // What the chip has inside, to tick (chipuses.js).
  const uses = chipUsesBlock(board);
  if (uses) cpu.append(uses);
  cpu.style.left = (cpuAt?.x ?? cpuX) + "px";
  cpu.style.width = cpuW + "px";
  peri.stage.append(cpu);
  // Its first row level with the first wired pin.
  cpu.style.top = (cpuAt?.y ?? (everyUse.size ? Math.max(4, Math.round(firstY - cpu.clientTop - cols.offsetTop - 11)) : top)) + "px";

  const bottom = Math.max(
    cpu.offsetTop + cpu.offsetHeight,
    ...cards.map(({ card }) => card.offsetTop + card.offsetHeight),
  );
  const stageW = Math.max(avail, x0 + width + 8, cpu.offsetLeft + cpuW + 8, ...cards.map(({ card }) => card.offsetLeft + card.offsetWidth + 8));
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
      "No peripheral devices yet. Add parts from PARTS (left): buttons, sensors, LEDs, motors, a camera, a phone. They go on free pins of the CPU.",
    );
    hint.style.top = cpu.offsetTop + cpu.offsetHeight + 24 + "px";
    hint.style.left = Math.max(10, cpuX - 60) + "px";
    peri.stage.append(hint);
  }
}
// Which side of the CPU a card is on.
const periSide = (card, cpuMid) => (card.offsetLeft + card.offsetWidth / 2 < cpuMid ? "left" : "right");
// The wires, from each card pin to its CPU row (also while a part is dragged).
function drawPeriWires() {
  if (!periLayout) return;
  const { cards, rows, cpu } = periLayout;
  peri.wires.replaceChildren();
  for (const row of [...rows.left.values(), ...rows.right.values()])
    for (const dot of row.querySelectorAll(".cpu-dot")) dot.classList.remove("wired");
  const cpuMid = cpu.offsetLeft + cpu.offsetWidth / 2;
  for (const { card, lines } of cards) {
    // Its pins are on the side of the CPU, also after either was dragged past the other.
    const side = periSide(card, cpuMid);
    card.classList.toggle("left", side === "left");
    card.classList.toggle("right", side === "right");
    for (const { line, x } of lines) {
      line.querySelector(".cpu-dot").className = "cpu-dot " + (side === "left" ? "right" : "left");
      // (while it is dragged across the CPU its row is still on the other side)
      const rowSide = rows[side].has(x.pin) ? side : side === "left" ? "right" : "left";
      const row = rows[rowSide].get(x.pin);
      if (!row) continue;
      // The side of the CPU the card is on now (a dragged card can change sides).
      const onLeft = side === "left";
      const fromX = card.offsetLeft + (onLeft ? card.offsetWidth : 0);
      const fromY = card.offsetTop + line.offsetTop + line.offsetHeight / 2;
      const toX = cpu.offsetLeft + (rowSide === "left" ? 0 : cpu.offsetWidth);
      const toY = cpu.offsetTop + cpu.clientTop + row.offsetTop + row.offsetHeight / 2;
      const bend = (onLeft ? 1 : -1) * Math.min(40, Math.max(12, Math.abs(toX - fromX) / 2));
      const cls = row.classList.contains("clash") ? "clash" : pinRole(x.use) === "output" ? "out" : "in";
      peri.wires.append(
        periSvg("path", {
          d: `M${fromX},${fromY} C${fromX + bend},${fromY} ${toX - bend},${toY} ${toX},${toY}`,
          class: "peri-wire " + cls + (x.pin === WIFI_ROW || x.pin === BLE_ROW ? " air" : ""),
          fill: "none",
          "data-card": card.dataset.id || "",
        }),
      );
      row.querySelector(".cpu-dot").classList.add("wired");
      line.querySelector(".cpu-dot").classList.add("wired");
    }
  }
}
// Places on the board of what is not in flow.parts: the CPU ("cpu"), and nodes that are
// parts themselves (Inject, Terminal, the camera), by node id.
const placeOf = (id) => flow.places?.[id];
const setPlace = (id, x, y) => (flow.places = { ...flow.places, [id]: { x, y } });
// Dragging a card moves it (put saves its place); a click is click().
function dragCard(card, name, put, click) {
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
      if (!moved) remember(`move ${name}`);
      moved = true;
      card.style.left = Math.max(0, x0 + dx) + "px";
      card.style.top = Math.max(0, y0 + dy) + "px";
      drawPeriWires();
    };
    card.onpointerup = () => {
      card.onpointermove = card.onpointerup = null;
      if (!moved) return click();
      put(card.offsetLeft, card.offsetTop);
      changed();
      render(); // the CPU rows re-order to the new place
    };
  };
}

// ── A part's Properties (Node tab of the right panel) ──
function showPart() {
  if (selectedPart?.startsWith("use:")) return showUse(selectedPart.slice(4)); // chipuses.js
  if (selectedPart === "phone" && phoneOnBoard()) return showPhone(); // phonecontrol.js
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
  const icon = periEl("span", "node-icon", def.icon);
  if (partPic(partLook(p))) icon.replaceChildren(partPic(partLook(p)));
  kind.append(icon, text);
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

  const polled = chipFlow().nodes.filter((n) => isPolled(n) && pinNodeSignal(n).part.id === p.id);
  if (polled.length) area.append(everyRow(polled));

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
  // A timer, counter, limit … after it, or something before it (extras.js).
  const boxes = chipFlow().nodes.filter((n) => isPinNode(n) && pinNodeSignal(n, board)?.part?.id === p.id);
  const top = [...area.children].find((x) => x.classList.contains("group-label")); // WIRING
  if (isDisplayPart(p) && !board?.linux) area.insertBefore(displayLines(p, showPart), top); // displays.js
  for (const n of boxes) {
    const which = boxes.length < 2 ? "" : isDisplayPart(p) ? `line ${(Number(n.config.line) || 0) + 1}` : pinNodeSignal(n, board).sig.label;
    for (const block of [isDisplayPart(p) ? null : sourcesBlock(n, showPart, which), extrasBlock(n, showPart, which)]) if (block) area.insertBefore(block, top);
  }
  area.append(periEl("p", "muted device-help", def.help));
  const remove = periEl("button", "full danger", "Remove part");
  remove.onclick = () => deletePart(p.id);
  area.append(remove);
}

// The pane follows the window size (and the floated window's).
window.addEventListener("resize", () => renderPeripherals());
new ResizeObserver(() => renderPeripherals()).observe(peri.body);
layoutDesign();
