// Secondary panels: virtual pins, MQTT tests, revision history, devices and builds.
// Shares globals (flow, api, el, modal, toast, attempt, broker, …) with app.js.
const ago = (iso) => {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  return s < 60
    ? `${s}s ago`
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : s < 86400
        ? `${Math.round(s / 3600)} h ago`
        : new Date(iso).toLocaleString();
};
const button = (text, onclick, cls = "") => {
  const b = el("button", cls, text);
  b.onclick = onclick;
  return b;
};
const targetDevice = () => $("deviceId").value.trim() || "sim";
// ── Virtual pins (host simulation) ──────────────────────────────
let simPins = null;
function pinRoles() {
  const roles = {};
  for (const n of flow.nodes)
    for (const p of nodePins(n)) if (p.sim) roles[p.pin] = p.use;
  return roles;
}
function showSimPins(pins, lcd) {
  if (emuActive) return showEmuPins(); // the strip shows the PC inputs (emulate.js)
  const before = simPins ? Object.keys(simPins).join() : null;
  simPins = pins ? { ...pins } : null;
  // GPIO input boxes show PUSH / SWITCH only while simulating: redraw when it starts,
  // stops or its pins change (not on every pin level, which would cut a press short).
  if (before !== (simPins ? Object.keys(simPins).join() : null)) render();
  updatePinLeds();
  updateSimSwitches();
  if (!simPins) simLcd = null;
  else if (lcd) simLcd = new Map(lcd.map((l, k) => [l.log ? `${l.log}:${k}` : l.x ? `${l.row}:${l.x}` : l.row, l]));
  else if (!simLcd && flowHasDisplay()) simLcd = new Map();
  const strip = $("simPins");
  // The virtual LCD appears only for boards that have a screen (e.g. not ESP8266).
  const lcdShown = !!simLcd && (boardHasDisplay() || flowHasI2cScreen());
  strip.hidden = !simPins || (!Object.keys(simPins).length && !lcdShown);
  if (strip.hidden) return;
  const roles = pinRoles();
  strip.replaceChildren(el("span", "sim-title", "VIRTUAL PINS"));
  for (const [pin, value] of Object.entries(simPins)) {
    const role = roles[pin] || "out";
    const chip = el("div", "sim-pin " + role);
    chip.id = "sim-pin-" + pin;
    if (role === "in") {
      const toggle = button(
        `GPIO ${pin} · ${value ? "HIGH" : "LOW"}`,
        attempt(() =>
          api("runtime/pin", {
            pin: Number(pin),
            value: simPins[pin] ? 0 : 1,
            chip: currentChipId(),
          }),
        ),
      );
      toggle.title = "Simulate an external signal on this input";
      toggle.setAttribute("aria-pressed", String(!!value));
      chip.append(toggle);
    } else if (role === "adc") {
      // The range of the Analog sample's Resolution (the board's own ADC by default:
      // ESP8266 10 bits, ESP32 12 bits).
      const native =
        boards.find((b) => b.id === $("board").value)?.family === "esp8266"
          ? 10
          : 12;
      const bits = Math.max(
        ...chipFlow()
          .nodes.filter(
            (n) =>
              (n.type === "analog-in" ||
                (n.type === "pin-in" && n.config.kind === "potentiometer")) &&
              String(n.config.pin) === String(pin),
          )
          .map((n) =>
            n.config.bits && n.config.bits !== "native"
              ? Number(n.config.bits)
              : native,
          ),
        0,
      );
      const max = 2 ** (bits || native) - 1;
      const slider = el("input");
      Object.assign(slider, { type: "range", min: 0, max, value });
      slider.setAttribute("aria-label", `Analog value for GPIO ${pin}`);
      const out = el("span", "", String(value));
      slider.oninput = () => (out.textContent = slider.value);
      slider.onchange = attempt(() =>
        api("runtime/pin", {
          pin: Number(pin),
          value: Number(slider.value),
          chip: currentChipId(),
        }),
      );
      chip.append(el("span", "", `ADC ${pin}`), slider, out);
    } else
      chip.append(
        el(
          "span",
          "",
          `GPIO ${pin} → ${role === "pwm" ? value : value ? "HIGH" : "LOW"}`,
        ),
      );
    strip.append(chip);
  }
  if (lcdShown) {
    // One virtual screen per display: the board's own (or the first I2C display),
    // then every other I2C display (two buses × 0x3C / 0x3D: up to 4 OLEDs).
    for (const s of simScreenList()) {
      const box = el("div", "sim-lcd");
      const canvas = el("canvas", "sim-screen");
      if (s.main) canvas.id = "simLcd";
      const [w, h, title] = SIM_SCREENS[s.kind];
      canvas.width = w;
      canvas.height = h;
      canvas.dataset.kind = s.kind;
      canvas.dataset.target = s.target || "";
      if (s.main) canvas.dataset.main = "1";
      if (!s.kind.startsWith("tft")) canvas.style.width = w * 2 + "px"; // small screens drawn twice as large
      canvas.setAttribute("aria-label", "Simulated " + title);
      box.append(el("span", "sim-title", s.title || title), canvas);
      strip.append(box);
    }
    drawLcd();
  }
}
function updateSimPin(pin, value) {
  if (!simPins || !(pin in simPins) || simPins[pin] === value) return;
  simPins[pin] = value;
  const slider = document.querySelector(`#sim-pin-${pin} input`);
  if (slider && document.activeElement === slider) return;
  showSimPins(simPins);
}
// ── Virtual LCD: what Display nodes draw, while the PC simulator runs ──
let simLcd = null; // Map row → { row, size, color, text }
// Adafruit ST77XX colours as CSS.
const LCD_CSS = {
  white: "#ffffff",
  green: "#00ff00",
  yellow: "#ffff00",
  cyan: "#00ffff",
  orange: "#ff8000",
  red: "#ff0000",
  magenta: "#ff00ff",
  blue: "#3b5bff",
};
// E-paper: ink on paper; what a colour display shows in a red tint is red there, all else black.
const PAPER_CSS = "#f3f1e8", RED_INK = "#c21a24";
const isRedInk = (color) => ["red", "orange", "magenta"].includes(color);
// The screens the simulation draws: [width, height, title].
const SIM_SCREENS = {
  tft: [240, 135, "LCD 240×135"],
  oled: [128, 64, "OLED 128×64"],
  oled32: [128, 32, "OLED 128×32"],
  lcd1602: [16 * 6 + 4, 2 * 10 + 4, "LCD 16×2"],
  lcd2004: [20 * 6 + 4, 4 * 10 + 4, "LCD 20×4"],
};
// The I2C display parts the flow on screen writes to (through Output pin boxes).
const i2cScreens = () =>
  chipFlow()
    .nodes.map((n) => (typeof pinNodeSignal === "function" ? pinNodeSignal(n)?.part : null))
    .filter(isDisplayPart);
const flowHasI2cScreen = () => i2cScreens().length > 0;
// The board's own screen (TTGO: colour LCD, Heltec / Lolin32: OLED), else the first
// I2C display part's.
function simScreenKind() {
  const b = boards.find((x) => x.id === $("board").value)?.display;
  if (b) return b.height === 64 ? "oled" : "tft";
  const p = i2cScreens()[0];
  if (isSpiDisplay(p)) return tftKind(p);
  const s = p?.config?.screen || "oled64";
  return s === "oled32" ? "oled32" : s.startsWith("lcd") ? s : "oled";
}
// The I2C display a part is: "sda,scl,address" (as lib/devices.js outputHost target).
// A colour display part: its kind of virtual screen, by its size as it is turned.
function tftKind(p) {
  const m = /_(\d+)x(\d+)$/.exec(p.config.panel) || [0, 240, 240];
  const [w, h] = Number(p.config.rotation) % 2 ? [+m[2], +m[1]] : [+m[1], +m[2]];
  const paper = p.type === "epaper";
  const kind = `tft${w}x${h}${paper ? (hasRedInk(p.config) ? "-red" : "-ink") : ""}`;
  SIM_SCREENS[kind] ||= [w, h, `${paper ? "E-paper" : "Colour LCD"} ${w}×${h}`];
  return kind;
}
const i2cTarget = (p) => {
  if (isSpiDisplay(p)) return `tft${p.pins.dc}`;
  const c = p.config || {};
  const addr = c.addr && c.addr !== "auto" ? c.addr : String(c.screen || "oled64").startsWith("oled") ? "0x3C" : "0x27";
  return `${p.pins.sda},${p.pins.scl},${addr}`;
};
const screenKindOf = (s) => (s === "oled32" ? "oled32" : String(s).startsWith("lcd") ? s : "oled");
// The virtual screens: [{ kind, target, title, main }]. The main one shows Display
// nodes and the board's own screen (an I2C box on the built-in OLED draws there).
function simScreenList() {
  const own = boards.find((x) => x.id === $("board").value)?.display;
  const ownTarget = own?.driver === "ssd1306" ? `${own.pins.sda},${own.pins.scl},0x3C` : null;
  const seen = new Map();
  for (const p of i2cScreens()) if (!seen.has(i2cTarget(p))) seen.set(i2cTarget(p), p);
  const list = own ? [{ kind: simScreenKind(), target: ownTarget, main: true }] : [];
  for (const [target, p] of seen) {
    if (target === ownTarget) continue;
    if (isSpiDisplay(p)) {
      list.push({ kind: tftKind(p), target, main: !list.length, title: `${SIM_SCREENS[tftKind(p)][2]} · ${p.name}` });
      continue;
    }
    const [sda, scl, addr] = target.split(",");
    list.push({
      kind: screenKindOf(p.config.screen),
      target,
      main: !list.length,
      title: `${SIM_SCREENS[screenKindOf(p.config.screen)][2]} · ${addr} · SDA ${sda} / SCL ${scl}`,
    });
  }
  return list.length ? list : [{ kind: simScreenKind(), target: null, main: true }];
}
// The lines a virtual screen shows: its own I2C display's, and on the main screen
// the lines without a display (Display nodes).
const linesFor = (canvas) =>
  [...simLcd.values()].filter((l) => (l.target ? l.target === canvas.dataset.target : !!canvas.dataset.main));
function drawLcd() {
  if (!simLcd) return;
  for (const c of document.querySelectorAll("canvas.sim-screen")) drawOneScreen(c);
}
function drawOneScreen(canvas) {
  const kind = canvas.dataset.kind || "tft";
  if (kind !== "tft") return drawSmallScreen(canvas, kind);
  const g = canvas.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = "top";
  // (Lines of I2C display boxes belong to their own screen.)
  const lines = linesFor(canvas).filter((l) => !l.screen);
  // A text ends where the next one on its row starts.
  const roomOf = (l) => Math.min(canvas.width, ...lines.filter((m) => m.row === l.row && (m.dy || 0) === (l.dy || 0) && (m.x || 0) > (l.x || 0)).map((m) => m.x)) - (l.x || 4);
  for (const l of lines.sort((a, b) => a.row - b.row)) {
    // Same layout as mfLcd(): 19 px rows, 6×8 px font scaled by size, clipped to the width.
    g.font = `bold ${8 * l.size}px Consolas, monospace`;
    g.fillStyle = LCD_CSS[l.color] || "#fff";
    g.fillText(
      l.text.slice(0, Math.floor(roomOf(l) / (6 * l.size))),
      l.x || 4,
      3 + l.row * 19 + (l.dy || 0),
    );
  }
}
// An OLED (white on black, 6×8 px letters) or a character LCD (dark on green): a
// Display node's row is 9 px high on the OLED; an I2C display box gives its own y.
function drawSmallScreen(canvas, kind) {
  const g = canvas.getContext("2d");
  if (kind.startsWith("tft")) {
    // A colour display part (lib/tftfw.js): 6×8 px letters × size, each line in its colour.
    const red = kind.endsWith("-red"), paper = red || kind.endsWith("-ink");
    g.fillStyle = paper ? PAPER_CSS : "#000";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.textBaseline = "top";
    for (const l of linesFor(canvas)) {
      g.font = `bold ${8 * l.size}px Consolas, monospace`;
      g.fillStyle = paper ? (red && isRedInk(l.color) ? RED_INK : "#1a1a1a") : LCD_CSS[l.color] || l.color || "#fff";
      g.fillText(String(l.text), l.x || 0, l.y);
    }
    return;
  }
  const lcd = kind.startsWith("lcd");
  g.fillStyle = lcd ? "#9bc23c" : "#000";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textBaseline = "top";
  g.fillStyle = lcd ? "#1d2a0c" : "#e8f4ff";
  const cols = lcd ? (kind === "lcd2004" ? 20 : 16) : 21;
  for (const l of linesFor(canvas)) {
    const size = lcd ? 1 : Number(l.size) || 1;
    const y = lcd ? 2 + (l.screen ? l.y : Number(l.row)) * 10 : l.screen ? l.y : Number(l.row) * 9 + 1 + (l.dy || 0);
    g.font = `${8 * size}px Consolas, monospace`;
    g.fillText(String(l.text).slice(0, Math.floor((cols - (l.x || 0) / (lcd && l.screen ? 1 : 6)) / size)), (lcd ? 2 : 1) + (l.x || 0) * (lcd && l.screen ? 6 : 1), y);
  }
}
function updateSimLcd(event) {
  if (!simLcd) return;
  if (event.clear && event.target) {
    for (const [k, l] of simLcd) if (l.target === event.target) simLcd.delete(k);
  } else if (event.clear) simLcd.clear();
  else if (event.whole) {
    // Everything on a display wired to the board, as it is now.
    for (const [k, l] of simLcd) if (l.target === event.target) simLcd.delete(k);
    for (const l of event.whole) simLcd.set(l.row, l);
  } else if (event.log) lcdLogInto(simLcd, event.drawn, event.log, event.row, event.below, event.x, event.to || Infinity); // lcdtext.js
  else {
    // (as lib/runtime.js: what stood to the right on this row is written over)
    if (event.target) for (const [k, l] of simLcd) if (l.target === event.target && l.y === event.y) simLcd.delete(k);
    if (!event.screen) for (const [k, l] of simLcd) if (!l.screen && l.row === event.row && (l.x || 0) >= (event.x || 0) && (l.x || 0) < (event.to || Infinity)) simLcd.delete(k);
    simLcd.set(event.x ? `${event.row}:${event.x}` : event.row, {
      row: event.row,
      ...(event.x ? { x: event.x } : {}),
      size: event.size,
      color: event.color,
      text: event.text,
      ...(event.screen ? { screen: event.screen, y: event.y } : {}),
      ...(event.target ? { target: event.target } : {}),
    });
  }
  drawLcd();
}
const flowHasDisplay = () => flow.nodes.some((n) => n.type === "display") || flowHasI2cScreen();
const boardHasDisplay = () =>
  !!boards.find((b) => b.id === $("board").value)?.features.includes("display");
// ── MQTT tests ──────────────────────────────────────────────────
const OPS = {
  publish: "Publish",
  expect: "Expect",
  "expect-none": "Expect none",
  wait: "Wait",
};
const MATCH = {
  equals: "equals",
  contains: "contains",
  regex: "regex",
  gte: "≥ number",
  lte: "≤ number",
  any: "any payload",
};
// Radio in/out boxes using MQTT (tests run over the broker).
const mqttRadio = (n, type) =>
  n.type === type && (n.config.protocol || "mqtt") === "mqtt";
function scaffoldTest() {
  const steps = [];
  const input = flow.nodes.find((n) => mqttRadio(n, "mqtt-in"));
  const manual = flow.nodes.find(
    (n) => n.type === "inject" && !Number(n.config.interval),
  );
  if (input)
    steps.push({
      op: "publish",
      topic: input.config.topic.replaceAll("+", "test").replace(/#$/, "test"),
      payload: "1",
    });
  else if (manual)
    steps.push({
      op: "publish",
      topic: `microflow/{{device}}/inject/${manual.id}`,
      payload: "",
    });
  for (const n of flow.nodes) {
    if (mqttRadio(n, "mqtt-out"))
      steps.push({
        op: "expect",
        topic: n.config.topic,
        match: "any",
        value: "",
        timeout: 2000,
      });
    if (n.type === "debug")
      steps.push({
        op: "expect",
        topic: `microflow/{{device}}/debug/${n.id}`,
        match: "any",
        value: "",
        timeout: 2000,
      });
  }
  if (!steps.length)
    steps.push({ op: "publish", topic: "test/topic", payload: "1" });
  return { name: "New test", steps };
}
function stepRow(step, rows) {
  const row = el("div", "step-row");
  const op = el("select");
  for (const [v, t] of Object.entries(OPS)) {
    const o = el("option", "", t);
    o.value = v;
    op.append(o);
  }
  op.value = step.op;
  const topic = Object.assign(el("input"), {
    value: step.topic ?? "",
    placeholder: "topic (+/# allowed for expect)",
  });
  const match = el("select");
  for (const [v, t] of Object.entries(MATCH)) {
    const o = el("option", "", t);
    o.value = v;
    match.append(o);
  }
  match.value = step.match || "equals";
  const value = Object.assign(el("input"), {
    value: step.op === "publish" ? (step.payload ?? "") : (step.value ?? ""),
  });
  const timeout = Object.assign(el("input"), {
    type: "number",
    min: 10,
    max: 60000,
    value: step.timeout ?? 2000,
    title: "Timeout / duration (ms)",
  });
  const sync = () => {
    topic.hidden = op.value === "wait";
    match.hidden = op.value !== "expect";
    value.hidden = !(
      op.value === "publish" ||
      (op.value === "expect" && match.value !== "any")
    );
    value.placeholder = op.value === "publish" ? "payload" : "expected value";
    timeout.hidden = op.value === "publish";
  };
  op.onchange = match.onchange = sync;
  sync();
  const remove = button("✕", () => row.remove());
  remove.title = "Remove step";
  row.append(op, topic, match, value, timeout, remove);
  row.read = () => {
    const s = { op: op.value };
    if (s.op !== "wait") s.topic = topic.value.trim();
    if (s.op === "publish") s.payload = value.value;
    if (s.op === "expect")
      Object.assign(s, { match: match.value, value: value.value });
    if (s.op !== "publish") s.timeout = Number(timeout.value);
    return s;
  };
  rows.append(row);
}
function editTest(test) {
  const area = el("div", "test-editor");
  const name = Object.assign(el("input"), { value: test.name });
  const label = el("label", "", "Test name");
  label.append(name);
  const rows = el("div", "steps");
  test.steps.forEach((s) => stepRow(s, rows));
  area.append(
    label,
    el(
      "p",
      "muted",
      "Steps run in order against the broker. {{device}} becomes the Device ID (or sim). Expectations only count messages after the latest publish; retained messages are ignored.",
    ),
    rows,
    button("+ Add step", () =>
      stepRow({ op: "expect", match: "equals", timeout: 2000 }, rows),
    ),
  );
  const actions = el("div", "actions spaced-top");
  actions.append(
    button("Cancel", () => openTests()),
    button(
      "Save test",
      attempt(async () => {
        await api(`flows/${encodeURIComponent(flow.id)}/tests`, {
          id: test.id,
          name: name.value,
          steps: [...rows.children].map((r) => r.read()),
        });
        toast("Test saved");
        openTests();
      }),
      "primary",
    ),
  );
  area.append(actions);
  modal(test.id ? "Edit test" : "New test", area);
}
function resultView(results) {
  const box = el("div", "test-results");
  for (const r of results) {
    box.append(
      el(
        "div",
        "result-head " + (r.passed ? "pass" : "fail"),
        `${r.passed ? "✓ PASS" : "✗ FAIL"} · ${r.name} · ${r.device} · ${r.durationMs} ms`,
      ),
    );
    if (r.error) box.append(el("div", "check-error", r.error));
    for (const s of r.steps)
      box.append(
        el(
          "div",
          "result-step " + (s.ok === null ? "skip" : s.ok ? "pass" : "fail"),
          `${s.ok === null ? "–" : s.ok ? "✓" : "✗"} ${s.text} — ${s.detail}${s.ms !== undefined ? ` (${s.ms} ms)` : ""}`,
        ),
      );
  }
  return box;
}
async function runTests(ids, area) {
  const status = el(
    "p",
    "muted",
    `Running ${ids.length} test(s) against ${targetDevice()} via ${$("brokerUrl").value}…`,
  );
  area.replaceChildren(status);
  const r = await api("tests/run", {
    ids,
    broker: broker(),
    device: targetDevice(),
  });
  status.textContent = `${r.passed} passed, ${r.failed} failed.`;
  area.append(
    resultView(r.results),
    button("← Back to tests", () => openTests()),
  );
}
// Shows how many tests the open flow has on the toolbar button.
async function updateTestsButton() {
  let n = 0;
  if (flow.id)
    try {
      n = (await api(`flows/${encodeURIComponent(flow.id)}/tests`)).length;
    } catch {}
  $("tests").textContent = n ? `Tests (${n})` : "Tests";
}
// Lists other saved flows that have tests, so they are one click away.
async function otherFlowsWithTests() {
  const flows = (await api("flows")).filter((f) => f.tests && f.id !== flow.id);
  if (!flows.length) return null;
  const box = el("div", "spaced-top");
  box.append(el("p", "muted", "These saved flows have tests:"));
  for (const f of flows) {
    const row = el("div", "saved-row");
    row.append(
      el(
        "strong",
        "",
        `${f.name} · ${f.tests} test${f.tests === 1 ? "" : "s"}`,
      ),
      button(
        "Open and show tests",
        attempt(async () => {
          if (await loadFlow(f.id)) await openTests();
        }),
        "primary",
      ),
    );
    box.append(row);
  }
  return box;
}
async function openTests() {
  if (!flow.id) {
    // Unsaved flow: explain and offer to save, rather than a fleeting error.
    const area = el("div");
    area.append(
      el(
        "p",
        "",
        "Tests are stored with a saved flow in SQLite. This flow has not been saved yet.",
      ),
      el("div", "actions", ""),
    );
    area.lastChild.append(
      button(
        "Save now and add tests",
        attempt(async () => {
          await saveFlow();
          await openTests();
        }),
        "primary",
      ),
    );
    const others = await otherFlowsWithTests();
    if (others) area.append(others);
    return modal(`MQTT tests · ${flow.name}`, area);
  }
  const tests = await api(`flows/${encodeURIComponent(flow.id)}/tests`);
  const area = el("div");
  const target = el(
    "p",
    "muted",
    `Target: ${targetDevice()} on ${$("brokerUrl").value}. ${$("runtimeMode").value === "host" ? "Start the simulation (▶ Start MQTT test) first to test on this PC" : "The board must be online"}; set Device ID to test a specific board.`,
  );
  area.append(target);
  if (dirty)
    area.append(
      el(
        "div",
        "check-warning",
        "! Unsaved edits: the running simulation and tests use the last started/saved flow.",
      ),
    );
  const list = el("div");
  if (!tests.length)
    list.append(
      el(
        "p",
        "",
        "No tests yet. A new test is pre-filled from this flow's MQTT inputs and outputs.",
      ),
    );
  for (const t of tests) {
    const row = el("div", "saved-row");
    const badge = el(
      "span",
      "badge " + (t.last ? (t.last.passed ? "pass" : "fail") : ""),
      t.last ? (t.last.passed ? "PASS" : "FAIL") : "NEW",
    );
    if (t.last) badge.title = `${t.last.device} · ${ago(t.last.started)}`;
    row.append(
      badge,
      el("strong", "", `${t.name} · ${t.steps.length} steps`),
      button(
        "Run",
        attempt(() => runTests([t.id], area)),
      ),
      button("Edit", () => editTest(t)),
      button(
        "History",
        attempt(async () => {
          const runs = await api(`tests/${t.id}/runs`);
          const view = el("div");
          view.append(button("← Back", () => openTests()));
          if (!runs.length) view.append(el("p", "", "Not run yet."));
          for (const run of runs)
            view.append(
              el(
                "p",
                "muted",
                `${new Date(run.started).toLocaleString()} · ${ago(run.started)}`,
              ),
              resultView([run.result]),
            );
          modal(`Runs · ${t.name}`, view);
        }),
      ),
      button(
        "Delete",
        attempt(async () => {
          if (!confirm(`Delete test “${t.name}”?`)) return;
          await api(`tests/${t.id}`, null, "DELETE");
          openTests();
        }),
        "danger",
      ),
    );
    list.append(row);
  }
  const actions = el("div", "actions spaced-top");
  const runAll = button(
    tests.length ? `▶ Run all (${tests.length})` : "▶ Run all",
    attempt(() =>
      runTests(
        tests.map((t) => t.id),
        area,
      ),
    ),
    "primary",
  );
  runAll.disabled = !tests.length;
  if (!tests.length) runAll.title = "Add a test first";
  actions.append(
    button("+ New test", () => editTest(scaffoldTest())),
    runAll,
  );
  area.append(list, actions);
  if (!tests.length) {
    const others = await otherFlowsWithTests();
    if (others) area.append(others);
  }
  modal(`MQTT tests · ${flow.name}`, area);
  updateTestsButton();
}
$("tests").onclick = attempt(openTests);
// ── Revision history ────────────────────────────────────────────
$("history").onclick = attempt(async () => {
  if (!flow.id)
    throw Error("Save the flow first; each save keeps a revision in SQLite.");
  const revisions = await api(`flows/${encodeURIComponent(flow.id)}/revisions`);
  const area = el("div");
  area.append(
    el(
      "p",
      "muted",
      "Each save that changes the flow keeps a revision (latest 50). Restoring loads it onto the canvas; save to keep it.",
    ),
  );
  revisions.forEach((r, i) => {
    const row = el("div", "saved-row");
    row.append(
      el("strong", "", `${i === 0 ? "Current · " : ""}${r.name}`),
      el(
        "span",
        "muted",
        `${r.nodes} nodes · ${r.edges} links · ${new Date(r.created).toLocaleString()}`,
      ),
      button(
        "Restore",
        attempt(async () => {
          if (dirty && !confirm("Discard unsaved changes?")) return;
          const doc = await api(
            `flows/${encodeURIComponent(flow.id)}/revisions/${r.id}`,
          );
          remember("restore a revision");
          flow = { ...doc, id: flow.id };
          $("flowName").value = flow.name;
          selected = selectedLink = pending = null;
          changed();
          render();
          undoRebase();
          $("modal").close();
          toast("Revision restored. Save to make it current.");
        }),
      ),
    );
    area.append(row);
  });
  modal(`History · ${flow.name}`, area);
});
// ── Devices ─────────────────────────────────────────────────────
let devicesOpen = false,
  devicesTimer;
function devicesChanged() {
  if (!devicesOpen) return;
  clearTimeout(devicesTimer);
  devicesTimer = setTimeout(() => openDevices().catch(() => {}), 500);
}
async function openDevices() {
  const devices = await api("devices");
  const area = el("div");
  area.append(
    el(
      "p",
      "muted",
      "Boards running Microflow firmware publish status and telemetry to microflow/<id>/… Start the runtime (either mode) to listen. Records are kept in SQLite.",
    ),
  );
  // The broker this list comes from, whether the app listens on it, and a ping.
  const run = await api("runtime/status").catch(() => ({}));
  const brokerBox = el("div", "broker-choice");
  const listening = !run.running
    ? "Not listening: details (IP, uptime, heap…) arrive only while the app listens. Press Listen for devices."
    : !run.connected
      ? "Runtime started, but not connected to this broker."
      : run.mode === "host" || run.mode === "monitor"
        ? "Listening for all boards on this broker (heartbeats every 30 s)."
        : `Listening for ${run.deviceId} only (Real board mode). Listen for devices shows every board.`;
  // Listen-only runtime: subscribes to every board's status/telemetry, runs no flow.
  const listen = button(
    run.running && run.mode === "monitor"
      ? "Listen again"
      : "Listen for devices",
    attempt(async () => {
      await stopEmulation();
      await api("runtime/start", {
        flow: chipFlow(),
        broker: broker(),
        mode: "monitor",
      });
      toast(
        `Listening on ${$("brokerUrl").value}. Boards appear as they report (status at once, telemetry within 30 s).`,
      );
      setTimeout(() => devicesOpen && openDevices(), 2500);
      openDevices();
    }),
  );
  // A Broker URL on this PC cannot reach a broker board on the LAN.
  const local = /^mqtt:\/\/(127\.|localhost|\[?::1)/.test($("brokerUrl").value);
  const boardBroker = devices.find(
    (d) => d.telemetry?.broker === 1 || d.id.startsWith("broker-"),
  );
  const pingBroker = button(
    "Ping broker",
    attempt(async () => {
      devicesOpen = false;
      const view = el("div"),
        checks = el("div");
      view.append(checks, button("← Devices", attempt(openDevices)));
      modal("Ping broker", view);
      await runBrokerTest(checks);
    }),
  );
  const buttons = el("div", "step-row");
  buttons.append(listen, pingBroker);
  brokerBox.append(
    el("b", "", `MQTT broker: ${$("brokerUrl").value || "(no Broker URL)"}`),
    el("p", run.running && run.connected ? "muted" : "bad", listening),
  );
  if (local && boardBroker)
    brokerBox.append(
      el(
        "p",
        "bad",
        `This Broker URL is this PC, not your broker board ${boardBroker.id}${boardBroker.telemetry?.ip ? ` (${boardBroker.telemetry.ip})` : ""}. Press Use as broker on its row, then Listen for devices.`,
      ),
    );
  brokerBox.append(buttons);
  area.append(brokerBox);
  if (!devices.length) area.append(el("p", "", "No devices seen yet."));
  const table = el("table", "devices");
  if (devices.length) {
    const head = el("tr");
    for (const h of [
      "",
      "Device",
      "Seen",
      "Uptime",
      "Heap",
      "RSSI",
      "IP",
      "Firmware",
      "",
    ])
      head.append(el("th", "", h));
    table.append(head);
  }
  for (const d of devices) {
    const t = d.telemetry || {};
    const tr = el("tr");
    const dot = el("span", "status-dot");
    dot.style.background = d.status === "online" ? "#68a35e" : "#a5b0a4";
    dot.title = d.status || "unknown";
    // A broker board (⇄) reports "broker":1 with its port, clients and traffic.
    // Broker boards are named broker-xxxxxx, so they are known before telemetry.
    const isBroker = t.broker === 1 || d.id.startsWith("broker-");
    const fw = isBroker
      ? `${t.build || "build ?"} · MQTT broker :${t.port || 1883} · ${t.clients ?? "?"} clients · ${t.messages ?? "?"} msgs`
      : d.deployment
        ? `${t.build} · ${d.deployment.flow_name}`
        : t.build
          ? `${t.build}${t.flow ? " · " + t.flow : ""}`
          : "–";
    const name = el("span", "", d.id);
    if (isBroker) name.append(" ", el("span", "tag", "BROKER"));
    const cells = [
      dot,
      name,
      ago(d.last_seen),
      t.uptime !== undefined
        ? `${Math.floor(t.uptime / 3600)}h ${Math.floor((t.uptime % 3600) / 60)}m`
        : "–",
      t.heap ? `${(t.heap / 1024).toFixed(1)} KB` : "–",
      t.rssi ? `${t.rssi} dBm` : "–",
      t.ip || "–",
      fw,
    ];
    for (const c of cells) {
      const td = el("td");
      td.append(c);
      tr.append(td);
    }
    const actions = el("td", "row-actions");
    const brokerUrl =
      isBroker && t.ip ? `mqtt://${t.ip}:${t.port || 1883}` : "";
    actions.append(
      button(
        "Ping",
        attempt(async () => {
          devicesOpen = false;
          const checks = el("div");
          const view = el("div");
          view.append(checks, button("← Devices", attempt(openDevices)));
          modal(`Ping · ${d.id}`, view);
          // A broker board is pinged directly at its own address (QoS 0 only).
          if (brokerUrl)
            await runBrokerTest(checks, {
              broker: { ...broker(), url: brokerUrl },
              qos1: false,
            });
          else if (isBroker)
            checks.append(
              el(
                "p",
                "bad",
                "This broker board's IP address is not known yet. Connect it by USB and use Verify board, or press Listen for devices while the Broker URL points at it.",
              ),
            );
          else await verifyInto(checks, { deviceId: d.id }, { usb: false });
        }),
      ),
    );
    if (brokerUrl)
      actions.append(
        button(
          "Use as broker",
          attempt(async () => {
            await useBrokerBoard({ ip: t.ip, port: t.port || 1883 }); // brokerboard.js
            toast(
              `Broker set to ${brokerUrl}. Upload flows again so boards use it.`,
            );
            openDevices();
          }),
        ),
      );
    else
      actions.append(
        button("Use", async () => {
          if (!(await saveBeforeDeviceChange(d.id))) return;
          $("deviceId").value = d.id;
          $("runtimeMode").value = d.id === "sim" ? "host" : "device";
          saveSettings();
          toast(
            `Tests and ▶ inject now target ${d.id}. Restart the runtime to apply.`,
          );
        }),
      );
    actions.append(
      button(
        "Forget",
        attempt(async () => {
          await api(`devices/${encodeURIComponent(d.id)}`, null, "DELETE");
          openDevices();
        }),
      ),
    );
    tr.append(actions);
    table.append(tr);
  }
  area.append(table);
  devicesOpen = true;
  modal("Devices", area);
}
$("devices").onclick = attempt(openDevices);
// Control panels open in their own tab (/controlpanel, public/control.html), next to the editor.
$("controlPanels").onclick = () => window.open("/controlpanel", "microflow-control");
// The Robot page: a phone and an ESP32 driven from here (public/robot.html).
$("robotPage").onclick = () => window.open("/robot.html", "microflow-robot");
$("phoneLinks").onclick = () => window.open("/phonelinks", "microflow-phones");
$("roadTrips").onclick = () => window.open("/trips", "microflow-trips");
// Board Doctor: the board test program (/diagnostic, public/diagnostic.html), in its own tab.
$("boardDoctor").onclick = () => window.open("/diagnostic", "microflow-doctor");
$("modal").addEventListener("close", () => (devicesOpen = false));
// ── Build & upload history ──────────────────────────────────────
$("deployments").onclick = attempt(async () => {
  const rows = await api("deployments");
  const area = el("div");
  if (!rows.length) area.append(el("p", "", "No compiles or uploads yet."));
  for (const d of rows) {
    const box = el("div", "deploy-row");
    box.append(
      el(
        "div",
        "result-head " + (d.ok ? "pass" : "fail"),
        `${d.ok ? "✓" : "✗"} ${d.action} · ${d.flow_name} · ${d.board}${d.port ? " · " + d.port : ""} · build ${d.build} · ${new Date(d.created).toLocaleString()}`,
      ),
    );
    if (d.size) box.append(sizeReport(d.size));
    if (d.message) box.append(el("pre", "check-error", d.message));
    area.append(box);
  }
  modal("Builds & uploads", area);
});
// ── Board verification ──────────────────────────────────────────
// Live checklist fed by "verify" events (see log() in app.js) while /api/verify runs.
let activeVerify = null;
async function verifyInto(container, options, { usb = true } = {}) {
  const list = el("div", "verify-list");
  const status = el(
    "p",
    "muted",
    "Running checks (can take up to a minute while the board joins WiFi)…",
  );
  container.replaceChildren(status, list);
  const rows = [];
  const view = {
    update(index, step) {
      rows[index] ||= list.appendChild(el("div", "verify-step"));
      rows[index].className =
        "verify-step " +
        (step.ok === null ? "skip" : step.warn ? "warn" : step.ok ? "pass" : "fail");
      rows[index].replaceChildren(
        el(
          "b",
          "",
          `${step.ok === null ? "–" : step.warn ? "⚠" : step.ok ? "✓" : "✗"} ${step.name}`,
        ),
        el("span", "", step.detail),
      );
    },
  };
  activeVerify = view;
  const runAgain = button(
    "↻ Verify again",
    attempt(() => verifyInto(container, options, { usb })),
  );
  try {
    if (usb && options.serialPort && browserSerial.port)
      await browserSerial.disconnect();
    const report = await api("verify", {
      ...options,
      serialPort: usb ? options.serialPort : undefined,
      broker: $("brokerUrl").value ? broker() : undefined,
      board: $("board").value,
    });
    report.steps.forEach((s, i) => view.update(i, s));
    const d = report.device;
    status.className = "result-head " + (report.ok ? "pass" : "fail");
    status.textContent = report.ok
      ? `✓ Board ${d.id || ""} is alive${d.build ? " · build " + d.build : ""}`
      : "✗ Board check failed — see the first ✗ below";
    // Runs, but the hardware does not match the flow: said at the top, and as a toast.
    if (report.warnings?.length) {
      status.textContent += ` · ⚠ ${report.warnings.length === 1 ? "a hardware warning" : `${report.warnings.length} hardware warnings`} below`;
      toast(`⚠ Board ${d.id || ""}: ${report.warnings[0]}`);
    }
    const actions = el("div", "actions spaced-top");
    actions.append(runAgain);
    if (d.id && d.id !== $("deviceId").value.trim())
      actions.append(
        button(`Target ${d.id} in tests`, async () => {
          if (!(await saveBeforeDeviceChange(d.id))) return;
          $("deviceId").value = d.id;
          saveSettings();
          toast(`Device ID set to ${d.id}`);
        }),
      );
    container.append(actions);
    return report;
  } catch (e) {
    status.className = "result-head fail";
    status.textContent = "✗ " + e.message;
    container.append(runAgain);
  } finally {
    if (activeVerify === view) activeVerify = null;
  }
}
$("verifyBoard").onclick = attempt(async () => {
  // The server checks its own ports: not those of another computer (serverpc.js).
  const serialPort = usbIsHere() ? "" : $("serialPort").value.trim();
  const deviceId = $("deviceId").value.trim();
  if (usbIsHere() && !deviceId)
    throw Error(
      "Verify board runs on the server PC, which cannot reach this computer's USB. Enter the Device ID to check the board over MQTT, or use 🔍 Detect chip and the terminal below for the board on this computer.",
    );
  if (!serialPort && !deviceId)
    throw Error(
      "Enter the board's serial port (or a Device ID to ping it over MQTT).",
    );
  const checks = el("div");
  modal("Verify board", checks);
  await verifyInto(checks, {
    serialPort: serialPort || undefined,
    deviceId: deviceId || undefined,
  });
});
// ── Public test broker preset ───────────────────────────────────
$("publicBroker").onclick = () => {
  $("brokerUrl").value = "mqtt://test.mosquitto.org:1883";
  $("host").value = "test.mosquitto.org";
  $("mqttPort").value = "1883";
  $("username").value = "";
  $("mqttPassword").value = "";
  saveSettings();
  toast(
    "Using test.mosquitto.org. It is public: anyone can read these topics. Use {{device}} in topics and a unique Device ID; re-upload so the board uses it.",
  );
};
// ── Broker loopback test (no board) ─────────────────────────────
// target: another broker than the Broker URL (e.g. a broker board from Devices),
// with qos1: false for QoS 0-only brokers.
async function runBrokerTest(container, target = null) {
  const url = target?.broker.url || $("brokerUrl").value;
  const status = el("p", "muted", `Testing ${url}…`);
  container.replaceChildren(status);
  const again = button(
    "↻ Test again",
    attempt(() => runBrokerTest(container, target)),
  );
  try {
    const r = await api("broker/test", {
      broker: target?.broker || broker(),
      qos1: target?.qos1 ?? true,
    });
    status.className = "result-head " + (r.ok ? "pass" : "fail");
    status.textContent = r.ok
      ? `✓ Broker works: ${r.url}`
      : "✗ Broker test failed — see the first ✗ below";
    const list = el("div", "verify-list");
    for (const s of r.steps) {
      const row = el(
        "div",
        "verify-step " + (s.ok === null ? "skip" : s.ok ? "pass" : "fail"),
      );
      row.append(
        el("b", "", `${s.ok === null ? "–" : s.ok ? "✓" : "✗"} ${s.name}`),
        el("span", "", s.detail),
      );
      list.append(row);
    }
    container.append(
      list,
      el(
        "p",
        "muted",
        target
          ? "Checks this PC ↔ broker with the username/password from the Device panel."
          : "Uses the Broker URL and username/password above. It checks this PC ↔ broker only; the board must also be able to reach the Firmware broker host.",
      ),
    );
  } catch (e) {
    status.className = "result-head fail";
    status.textContent = "✗ " + e.message;
  }
  container.append(again);
}
$("brokerTest").onclick = () => {
  const area = el("div");
  modal("Broker loopback test", area);
  runBrokerTest(area);
};
// ── Chip status over the serial terminal (Local serial or Web Serial) ──
let chipLast = null,
  chipMissed = 0,
  chipTimer = null,
  chipQuietUntil = 0, // ignore boot-ROM noise right after connect/reset
  lastUploadedBuild = null;
function chipStatusIn(status) {
  // Node reports from PC input emulation builds (emulate.js), not chip status.
  if (typeof status.n === "string") return emuTrace(status.n, status.v);
  if (status.pincheck) return void (autoPinsFound = status); // autorun.js
  brokerFromSerial(status); // a broker board reports its address (brokerboard.js)
  const ipChanged = status.ip !== chipLast?.ip;
  const restarted =
    typeof status.uptime === "number" &&
    typeof chipLast?.uptime === "number" &&
    status.uptime < chipLast.uptime;
  const newBoard = status.id !== chipLast?.id || status.prog !== chipLast?.prog;
  chipLast = { ...status, at: Date.now() };
  // A COM number typed for this port belongs to this board from now on.
  if (browserSerial.port?.comTyped && status.id && typeof setComNote === "function" && comNotes()[status.id] !== browserSerial.port.comName) setComNote(status.id, browserSerial.port.comName);
  if (newBoard && typeof testWin !== "undefined") for (const p of testWin.panes) p.showConnect?.(); // its name
  if (restarted && typeof emuBoardRestarted === "function") emuBoardRestarted();
  chipMissed = 0;
  // The LAN address for next time (Connect LAN), as USB serial reports it.
  if (status.ip && status.ip !== "0.0.0.0" && !lanHost && $("lanHost").value.trim() !== status.ip) {
    $("lanHost").value = status.ip;
    saveSettings();
  }
  renderChip();
  ioFollow(chipLast); // iopanel.js: Serial I/O mode or its own pins
  if (ipChanged) webUrlsChanged();
}
const chipParser = new ChipStatusParser(chipStatusIn);
// ── The board over the LAN (HTTP) ──
// A Debug build with the board's web server answers GET /mf (the status that "mf?"
// gives on USB), POST /terminal (commands, "emu …") and, with PC input emulation,
// GET /mf/trace?after=<seq> (node reports). USB serial, when connected, comes first.
let lanHost = "", // "192.168.1.50" while connected over the LAN
  lanTraceSeq = 0,
  lanTraceTimer = null;
const lanConnected = () => !!lanHost;
// The board reachable for status, commands and emulation: USB serial or the LAN.
const boardLinked = () => serialConnected() || lanConnected();
async function lanFetch(path, init = {}, ms = 3000, host = lanHost) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`http://${host}${path}`, { ...init, cache: "no-store", signal: ctl.signal });
    if (!r.ok) throw Object.assign(Error(`HTTP ${r.status}`), { status: r.status });
    return r;
  } catch (e) {
    if (e.name === "AbortError") throw Error(`no answer from ${host} within ${ms / 1000} s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
// One command line over the LAN; resolves to the board's reply.
async function lanCommand(line) {
  const r = await lanFetch("/terminal", { method: "POST", headers: { "Content-Type": "text/plain" }, body: line.trim() });
  return r.text();
}
// Commands go to USB serial when connected, else over the LAN (one line each).
const chipSend = (text) =>
  serialConnected()
    ? $("serialTransport").value === "browser"
      ? browserSerial.send(text)
      : api("serial/send", { text })
    : lanConnected()
      ? Promise.all(text.split("\n").filter((l) => l.trim()).map(lanCommand))
      : Promise.reject(Error("The board is not connected (USB serial or LAN)."));
function chipPoll() {
  if (serialBusy) return; // not while connecting/disconnecting
  if (serialConnected()) {
    chipMissed++;
    ($("serialTransport").value === "browser"
      ? browserSerial.send("mf?\n")
      : api("serial/poll", {})
    ).catch(() => {}); // a busy writer just skips this poll
  } else if (lanConnected()) {
    chipMissed++;
    lanFetch("/mf")
      .then((r) => r.json())
      .then((s) => {
        chipStatusIn(s);
        lanState(`Connected · http://${lanHost}/`);
      })
      .catch((e) => lanState(`No answer: ${e.message}`, true));
  } else return;
  renderChip();
}
// Node reports for PC input emulation over the LAN, 4 times a second.
function lanTraces(on) {
  clearInterval(lanTraceTimer);
  lanTraceTimer = null;
  if (!on) return;
  let busy = false;
  lanTraceTimer = setInterval(async () => {
    if (busy || serialConnected() || !lanConnected()) return; // USB serial reports itself
    busy = true;
    try {
      const r = await (await lanFetch(`/mf/trace?after=${lanTraceSeq}`, {}, 2000)).json();
      if (r.seq < lanTraceSeq) lanTraceSeq = 0; // the board restarted
      for (const t of r.t || []) emuTrace(t.n, t.v);
      lanTraceSeq = r.seq;
    } catch {}
    busy = false;
  }, 250);
}
function lanState(text, bad) {
  $("lanStatus").textContent = text;
  $("lanStatus").classList.toggle("bad", !!bad);
}
async function lanConnect() {
  if (lanConnected()) {
    lanHost = "";
    lanTraces(false);
    $("lanConnect").textContent = "Connect LAN";
    lanState("");
    if (typeof emuActive !== "undefined" && emuActive && !serialConnected()) await stopEmulation();
    chipMonitor();
    serialBadge();
    termInfo();
    return;
  }
  const host = $("lanHost").value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(host))
    throw Error("Enter the board's address on the LAN, e.g. 192.168.1.50 (USB serial fills it in once the board is connected).");
  if (location.protocol === "https:")
    throw Error("This page is opened over https, so the browser does not allow plain http requests to the board. Open Microflow over http (e.g. http://localhost) to use the LAN link.");
  lanState(`Connecting to http://${host}/ …`);
  let status;
  try {
    status = await (await lanFetch("/mf", {}, 4000, host)).json();
  } catch (e) {
    const why =
      e.status === 404
        ? `http://${host}/ answers, but its firmware has no LAN status (/mf): upload a Debug build of this version of Microflow (a release build has none).`
        : `${e.message}. Check that the board is on (Chip status over USB shows its IP), that this PC is on the same network, and that its Debug build has the board's web server (Web, Camera or Web page nodes, or Use MQTT unticked).`;
    lanState("✗ " + why, true);
    throw Error(why);
  }
  lanHost = host;
  lanTraceSeq = 0;
  $("lanConnect").textContent = "Disconnect LAN";
  saveSettings();
  lanState(`Connected · http://${host}/`);
  chipStatusIn(status);
  chipMonitor();
  serialBadge();
  termInfo();
  if (typeof emuActive !== "undefined" && emuActive) lanTraces(true);
}
$("lanConnect").onclick = attempt(lanConnect);
$("lanHost").addEventListener("change", () => saveSettings());
function chipMonitor() {
  const on = boardLinked();
  const appearing = on && $("chipCard").hidden;
  $("chipCard").hidden = !on;
  if (appearing)
    $("chipCard").scrollIntoView({ block: "nearest", behavior: "smooth" });
  clearInterval(chipTimer);
  chipTimer = null;
  if (on && !serialBusy) {
    chipMissed = 0;
    chipQuietUntil = Date.now() + 3000;
    if ($("chipAuto").checked) {
      chipPoll();
      chipTimer = setInterval(chipPoll, 2000);
    }
  } else chipLast = null;
  renderChip();
}
function renderChip() {
  if ($("chipCard").hidden) return;
  const s = chipLast;
  const family =
    boards.find((b) => b.id === $("board").value)?.family || "esp8266";
  const age = s ? Math.round((Date.now() - s.at) / 1000) : null;
  const rows = s
    ? [
        ["Link", serialConnected() ? "USB serial" : `LAN (HTTP) · http://${lanHost}/`],
        ["Device", s.id],
        [
          "Build",
          s.build +
            (lastUploadedBuild
              ? s.build === lastUploadedBuild
                ? " ✓ last upload"
                : " ≠ last upload"
              : ""),
        ],
        // "net":0 = firmware built for a board without WiFi.
        ...(s.net === 0
          ? [["Network", "none (board has no WiFi)"]]
          : [
              s.eth
                ? [
                    "Ethernet",
                    s.wifi === 3
                      ? `connected · ${s.ip} (W5500)`
                      : "not connected: check the cable to the router and the W5500's wiring (USB serial says which)",
                  ]
                : [
                    "WiFi",
                    s.wifi === 3
                      ? `connected · ${s.ip} · ${s.rssi} dBm`
                      : describeWifi(s.wifi, family),
                  ],
              ["MQTT", describeMqtt(s.mqtt)],
            ]),
        ...(s.emu ? [["Simulation", s.sim === undefined ? "available (sim on)" : s.sim ? "ON · ■ Stop or “sim off” ends it" : "off · normal operation"]] : []),
        ...(s.io === undefined ? [] : [["Pins", s.io ? `Serial I/O: worked from the PC (${s.ioby ? "built With Simulate" : "jumper on"})` : "real pins"]]),
        ["Heap", `${(s.heap / 1024).toFixed(1)} KB free${s.minHeap ? ` · lowest ${(s.minHeap / 1024).toFixed(0)} KB` : ""}${s.psram ? ` · PSRAM ${(s.psram / 1048576).toFixed(1)} MB free` : ""}`],
        // ESP32 debug builds: how busy the CPU is (loop() rate, longest pause).
        ...(s.loopHz
          ? [["CPU", `loop() ${s.loopHz}/s · longest pause ${s.loopMaxMs} ms${s.loopMaxMs >= 1000 ? " ⚠ stalls" : ""}`]]
          : []),
        [
          "Uptime",
          `${Math.floor(s.uptime / 3600)}h ${Math.floor((s.uptime % 3600) / 60)}m ${s.uptime % 60}s`,
        ],
        ["Updated", age < 2 ? "just now" : `${age} s ago`],
      ]
    : [["Status", "waiting for the board…"]];
  $("chipFields").replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dd = el("dd", "", v);
      if ((k === "WiFi" && s.wifi !== 3) || (k === "MQTT" && s.mqtt !== 0))
        dd.className = "bad";
      if (k === "Build" && v.includes("≠")) dd.className = "bad";
      return [el("dt", "", k), dd];
    }),
  );
  const quiet = Date.now() < chipQuietUntil;
  let hint = "";
  if ($("baudRate").value !== "115200")
    hint = "Microflow firmware talks at 115200 baud; status needs that rate.";
  else if (!quiet && chipParser.garbled())
    hint =
      "Receiving unreadable data: the baud rate may not match (Microflow firmware uses 115200; try Auto-detect baud), or the chip is stuck in a crash loop (its boot ROM prints at 74880). Press Reset board if the rate is right.";
  else if (chipMissed >= 3)
    hint = `No status reply for ${chipMissed * 2} s: the board may be busy (e.g. retrying an unreachable broker), crashed, or not running Microflow firmware. Try Reset board, or upload again.`;
  else if (s && s.wifi === 3 && s.mqtt !== 0)
    hint =
      "WiFi works but MQTT does not: check the Firmware broker host, then upload again.";
  $("chipHint").textContent = hint;
}
$("chipAuto").onchange = chipMonitor;
$("chipRefresh").onclick = attempt(async () => {
  await chipSend("mf?\n");
});
// Pulses RST over the open serial connection (GPIO0 released: normal boot).
async function resetBoard() {
  if ($("serialTransport").value === "browser") await browserSerial.reset();
  else await api("serial/reset", {});
  chipLast = null;
  chipMissed = 0;
  chipQuietUntil = Date.now() + 3000;
  chipParser.samples = [];
  renderChip();
  emuResume().catch(() => {}); // ▶ Start real goes on after the restart (emulate.js)
}
// ⟲ Reboot beside ▶ Start real: the program on the board starts from the beginning. The
// reset line over USB (works on a hung board too); the chip's own USB without one, or
// the LAN: the "reboot" command.
function rebootButton() {
  const linked = boardLinked();
  $("reboot").disabled = !linked;
  $("reboot").title = linked
    ? "Restart the board: its program starts from the beginning"
    : "Connect the board first (🧪 Test board → 🔌 Connect terminal)";
}
$("reboot").onclick = attempt(async () => {
  if (!boardLinked()) throw Error("Connect the board first: 🧪 Test board → 🔌 Connect terminal.");
  const native = $("serialTransport").value === "browser" && browserSerial.port?.native;
  if (serialConnected() && !native) await resetBoard();
  else {
    await chipSend("reboot\n");
    // It answers once more before it restarts (0.3 s later).
    setTimeout(() => emuResume(30000).catch(() => {}), 600);
  }
  toast(
    emuActive
      ? "Board restarted: its program starts from the beginning, and ▶ Start real goes on showing it."
      : "Board restarted: its program starts from the beginning. Press ▶ Start real to see it on the screen.",
  );
});
rebootButton();
$("chipReset").onclick = attempt(async () => {
  await resetBoard();
  toast("Board reset (RTS pulse). Boot output appears in the console.");
});
// After an upload: watch the board instead of the PC simulation, so test nodes
// (Push button, Switch, ▶ inject) trigger the real board and its Debug / Camera
// messages arrive. Debug builds with MQTT only. Returns a note, or "".
let boardTarget = ""; // the board last uploaded to (its Device ID)
async function useBoardNow(id, r) {
  if (!id || !r?.features?.debug || !r.features.net || !$("brokerUrl").value)
    return "";
  boardTarget = id;
  try {
    await stopEmulation();
    await api("runtime/start", {
      flow: chipFlow(),
      broker: broker(),
      mode: "device",
      deviceId: id,
    });
  } catch (e) {
    toast(`Could not connect to ${id}: ${e.message}`);
    return "";
  }
  // The bar shows what the board now runs: with PC inputs if it was built so.
  $("runtimeMode").value = $("emulate").checked && settings().profile !== "release" ? "emulate" : "device";
  showSimPins(null);
  resetTestDevices();
  render();
  const note = `Now working with the board ${id}: Push button, Switch, ▶ and 🖼 go to it (▶ Simulate switches back to the PC).`;
  toast(note);
  return note;
}
// Upload window: choose USB, over MQTT (no open ports) or over the LAN.
let otaView = null; // progress bar fed by "ota" events (see log())
let showUploadFailure = async () => {}; // set by the open upload window
async function knownBoard(id) {
  // Best guesses for a remote target: chip status, then the Devices list.
  const out = {
    id: id || chipLast?.id || "",
    ip: chipLast?.ip && chipLast.ip !== "(IP unset)" ? chipLast.ip : "",
  };
  try {
    const d = (await api("devices")).find((d) => d.id === out.id);
    if (d?.telemetry?.ip && !out.ip) out.ip = d.telemetry.ip;
  } catch {}
  return out;
}
// After an upload with no error (no ✗ check): the window closes itself after 10 s,
// counting down. Keep open, or any click in the window, stops it; an error keeps it.
const UPLOAD_CLOSE_S = 10;
function autoCloseUpload(area) {
  if (area.querySelector(".verify-step.fail, .result-head.fail, .bad")) return;
  let left = UPLOAD_CLOSE_S;
  const text = el("span", "", "");
  const line = el("p", "result-head pass auto-close");
  const keep = button("Keep open", () => stop());
  line.append(text, " ", keep);
  area.append(line);
  const show = () => (text.textContent = `✓ No errors. This window closes in ${left} s.`);
  show();
  const timer = setInterval(() => {
    if (!area.isConnected || !$("modal").open) return stop(); // replaced or closed already
    if (--left <= 0) {
      stop();
      $("modal").close();
    } else show();
  }, 1000);
  const box = $("modal");
  const onClick = (event) => {
    if (event.target !== keep) stop(true);
  };
  box.addEventListener("pointerdown", onClick);
  function stop(byUser) {
    clearInterval(timer);
    box.removeEventListener("pointerdown", onClick);
    if (line.isConnected) line.replaceChildren(el("span", "", byUser || left > 0 ? "Kept open." : ""));
    if (!left) line.remove();
  }
}
// Like attempt(), and the error also shows in box (an Upload & Test pane), when given.
// A serial port connected (Device panel or a Test window pane): the "Enter the
// board's serial port first" results no longer apply.
function clearPortMissing() {
  const boxes = [document, ...(typeof testWin !== "undefined" ? testWin.panes.map((p) => p.upload) : [])];
  for (const b of boxes) for (const p of b?.querySelectorAll?.(".port-missing") || []) p.remove();
}
function attemptIn(box, fn) {
  if (!box) return attempt(fn);
  return async () => {
    try {
      await fn();
    } catch (e) {
      // "Enter the serial port" goes away once a port connects (clearPortMissing).
      const stopped = typeof wasStopped === "function" && wasStopped(e); // stopupload.js
      box.replaceChildren(el("p", `result-head ${stopped ? "" : "fail"}${e.portMissing ? " port-missing" : ""}`, (stopped ? "■ " : "✗ ") + e.message));
      toast(e.message);
    }
  };
}
const PUBLIC_BROKER = "test.mosquitto.org";
// 🧪 Test board: the board on this PC's USB (testwindow.js): its port and chip, terminal and
// tests. Uploading is done in 🧪 Upload & Test (goUpload). Without Web Serial there is no
// such window: the button opens the upload window as before.
$("upload").onclick = attempt(async () => (canTestHere() ? openTestWindow() : goUpload()));
const canTestHere = () => typeof openTestWindow === "function" && webSerialSupported;
// To where a program is uploaded, from anywhere in the editor.
async function goUpload() {
  // A phone-control flow is uploaded only after 📱 PWA has set it up (phonecontrol.js).
  if (typeof pwaReadyCheck === "function" && !(await pwaReadyCheck())) return;
  if (!PANE && canTestHere()) return dockOpen("test"); // testdock.js; its ↥ Upload asks what is missing
  if (!(await readyToBuild("Upload"))) return; // beforebuild.js
  return uploadArea(false);
}
// The upload section of the chip on screen. compact: for the Upload & Test window
// (returned, not shown in a window): the method, ↥ Upload, progress and the result;
// warnings, nodes, sizes and the code only under "Program details". Its MQTT broker
// section is brokerChooser() in brokerboard.js.
let uploadOnServerPc = false; // away from the server: the board is on that PC after all
async function uploadArea(compact = false) {
  const details = el("details", "upload-details");
  details.append(el("summary", "", "Program details (warnings, nodes, size, code)"));
  // Guests cannot use this server's ports: the browser flashes the board on their own
  // USB (webflash.js), or they download the firmware.
  if (await isGuest()) {
    const area = el("div");
    const go = el("button", "primary", "⚡ Compile and upload to my board (USB)");
    const progress = el("div", "ota-progress");
    progress.hidden = true;
    const result = el("div");
    go.onclick = attempt(() => browserUploadInto({ go, progress, result, compact, details }));
    const download = el("button", "", "⬇ Download firmware only");
    download.onclick = () => {
      $("modal").close();
      $("compile").click();
    };
    if (compact) {
      // The chip's upload status in its pane's header (testwindow.js).
      const chipAt = currentChipId();
      const status = (kind, text, detail) => typeof twUploadStatus === "function" && twUploadStatus(chipAt, kind, text, detail);
      go.onclick = attemptIn(result, async () => {
        if ($("upload").disabled) throw Error("Another upload is running: wait for it to finish.");
        if (typeof pwaUploadGuard === "function") pwaUploadGuard(); // phonecontrol.js
        status("busy", "⏳ Uploading…");
        try {
          await browserUploadInto({ go, progress, result, compact, details });
        } catch (e) {
          wasStopped(e) ? status("warn", "■ Stopped", e.message) : status("fail", "✗ Upload failed", e.message);
          throw e;
        }
        status("done", "✓ Upload completed");
      });
      go.textContent = "↥ Upload (USB, this computer)";
      go.disabled = !webFlashSupported();
      details.append(
        el("p", "muted", `${$("board").selectedOptions[0].text}. Upload replaces the board's current program; it asks which board first: unplug and plug it in, or choose its COM port.`),
        el("p", "muted", "Log in to save on the server and upload over WiFi (MQTT or LAN). Guest firmware has no remote update."),
        download,
      );
      area.append(simulateBox(), go, progress, result, details);
      return area;
    }
    area.append(
      el(
        "p",
        "",
        `${$("board").selectedOptions[0].text} · flow “${flow.name}”. Plug the board into this computer's USB, click the button and pick its port (e.g. COM4) in the browser's list. Upload replaces the board's current program.`,
      ),
      el(
        "p",
        "muted",
        webFlashSupported()
          ? "Uses Chrome or Edge's Web Serial. Close the Arduino Serial Monitor or other programs using the port first."
          : "⚠ This browser cannot reach USB ports: open this page in Chrome or Edge (on https:// or localhost), or download the firmware and flash it yourself.",
      ),
      simulateBox(),
      go,
      progress,
      result,
      el("p", "muted", "Log in to save on the server and upload over WiFi (MQTT or LAN). Guest firmware has no remote update."),
      download,
    );
    go.disabled = !webFlashSupported();
    return modal("Upload to my board", area);
  }
  // Old server code would build old firmware: stop here (checkServerCode, app.js).
  if (!(await checkServerCode()))
    throw Error(document.getElementById("restartBanner")?.textContent.replace(/^⚠ /, "") || "Restart npm start.");
  const base = { flow: structuredClone(chipFlow()), settings: settings() };
  // A Linux board (Luckfox) runs the flow itself: nothing to compile, sent over SSH.
  if (boards.find((b) => b.id === base.settings.board)?.linux) {
    if (!compact) return linuxUploadDialog(base);
    const box = el("div");
    box.append(button("↥ Upload to the Linux board…", () => linuxUploadDialog(base), "primary"));
    return box;
  }
  // brokerNeed: why the board needs a broker (null: it does not). Not named
  // "broker": that would hide the global broker() used for the upload request.
  const {
    source,
    warnings,
    features,
    broker: brokerNeed,
    lan,
  } = await api("firmware", base);
  const known = await knownBoard($("deviceId").value.trim());
  const area = el("div");
  const s = base.settings;
  const devices = brokerNeed ? await api("devices").catch(() => []) : [];
  const chooser = brokerNeed ? brokerChooser(brokerNeed, lan, devices) : null;
  // Only a debug build or remote update needs the broker (no MQTT nodes): one click
  // builds without MQTT instead (Device panel: Use MQTT unticked), Debug and the USB
  // test terminal kept.
  if (chooser && !/^this flow uses MQTT/.test(brokerNeed) && !$("mqttOn").disabled) {
    const off = button("Upload without MQTT (USB only)", attempt(async () => {
      $("mqttOn").checked = false;
      $("mqttOn").dispatchEvent(new Event("change"));
      toast("Use MQTT is unticked in the Device panel: no broker needed. Tick it again for telemetry over WiFi, MQTT tests or remote update.");
      if (compact) return testWinUploads();
      $("modal").close();
      await uploadArea(false);
    }));
    off.title =
      "Unticks Use MQTT in the Device panel: the board needs no broker. Debug and the test terminal keep working over USB; no telemetry over WiFi, MQTT tests or remote update.";
    chooser.box.append(
      el("p", "muted", "Uploading over USB only? The board does not need a broker without MQTT:"),
      off,
    );
  }
  area.append(
    el(
      "p",
      compact ? "upload-line" : "",
      compact
        ? `${shortBoard(s.board) || $("board").selectedOptions[0].text} · ${s.profile === "release" ? "Release" : "Debug"}${features?.ota ? ` + remote update (${features.otaLan ? "WiFi" : "MQTT"})` : ""}${s.usbTest ? " · USB test" : features?.eth ? " · Ethernet" : features?.online ? ` · WiFi “${s.ssid || "(none)"}”${features.net ? "" : " (no MQTT)"}` : " · WiFi off"}${s.serialPort && !usbIsHere() ? ` · ${s.serialPort}` : ""}`
        : `${$("board").selectedOptions[0].text} · flow “${flow.name}” · ${s.profile === "release" ? "RELEASE" : "DEBUG"} build${features?.ota ? ` with remote update via ${features.otaLan ? "WiFi" : "MQTT"}` : ""}${s.usbTest ? " · USB test (WiFi off, status on serial)" : features?.eth ? " · Ethernet (W5500)" : features?.online ? ` · WiFi “${s.ssid || "(none)"}”${features.net ? "" : " (no MQTT)"}` : " · offline (WiFi off)"}. Upload replaces the board’s current program.`,
    ),
  );
  (compact ? details : area).append(warningList(warnings));
  if (compact && warnings?.length)
    details.querySelector("summary").textContent = `Program details (${warnings.length} note${warnings.length === 1 ? "" : "s"}, nodes, size, code)`;
  // Which nodes go to the board.
  {
    const nodes = base.flow.nodes;
    const what = el(
      "p",
      "upload-what",
      `Uploading: ${nodes.length} node${nodes.length === 1 ? "" : "s"} · ${nodes
        .slice(0, 8)
        .map((n) => `${n.label} (${catalog[n.type]?.label || n.type})`)
        .join(", ")}${nodes.length > 8 ? ", …" : ""}`,
    );
    (compact ? details : area).append(what);
  }
  if (chooser && compact) {
    // Folded to one line once a broker is chosen; open while the board still needs one.
    const fold = el("details", "upload-broker");
    const host = chooser.host();
    fold.append(el("summary", "", host ? `MQTT broker: ${host}` : "MQTT broker: choose one (the board needs it)"), chooser.box);
    fold.open = !host && !PANE; // the Test board asks above its boards (mqttcheck.js)
    area.append(fold);
  } else if (chooser) area.append(chooser.box);
  const methods = [
    [
      "web",
      "USB on this computer (in the browser)",
      "The board plugged into the computer you are using now: pick its port in the browser's list (Chrome or Edge). Use this when you open Microflow from another computer (micrologiclink.com).",
    ],
    [
      "usb",
      awayFromServer() ? `USB on the server PC${s.serialPort ? ` (its ${s.serialPort})` : ""}, not this computer` : "USB cable on the server PC",
      `Serial port ${s.serialPort || "(not set)"} of the PC running Microflow. Always works there; needed for the first install.${awayFromServer() ? " Not for a board plugged into the computer you are using now." : ""}`,
    ],
    [
      "mqtt",
      "Over MQTT (no open ports)",
      "Through the broker, encrypted and signed. Works across networks; the board must run firmware built with Remote update via MQTT.",
    ],
    [
      "lan",
      "Over LAN (ArduinoOTA)",
      "Direct to the board's IP on this network; the board must run firmware built with Remote update via WiFi. Windows Firewall must allow espota/python to accept the board's connection.",
    ],
  ].filter(
    ([m]) =>
      m !== "web" || webFlashSupported(),
  );
  // Another computer whose browser reaches its USB: the server PC's cable (its COM
  // number) is not in the list, so it is not taken for this computer's; Program details
  // has a button for it.
  if (awayFromServer() && methods.some(([m]) => m === "web")) {
    if (!uploadOnServerPc) methods.splice(methods.findIndex(([m]) => m === "usb"), 1);
    details.append(
      button(uploadOnServerPc ? "The board is on this computer" : "The board is plugged into the server PC, not this computer…", () => {
        uploadOnServerPc = !uploadOnServerPc;
        testWinUploads(true).catch((e) => toast(e.message));
      }),
    );
  } else if (awayFromServer())
    area.append(
      el(
        "p",
        "result-head fail",
        `⚠ This page cannot use this computer's USB ports: ${window.isSecureContext ? "open it in Chrome or Edge on a computer" : "open it by its https:// address (https://micrologiclink.com) in Chrome or Edge"}. The port below is that of the PC running Microflow, not this computer's.`,
      ),
    );
  const choice = el("div", "method-list");
  const targetBox = el("div", "two");
  const idInput = Object.assign(el("input"), {
    value: known.id,
    placeholder: "e.g. microflow-102fbb",
  });
  const ipInput = Object.assign(el("input"), {
    value: known.ip,
    placeholder: "e.g. 192.168.1.132",
  });
  const idLabel = el("label", "", "Board Device ID");
  idLabel.append(idInput);
  const ipLabel = el("label", "", "Board IP address");
  ipLabel.append(ipInput);
  targetBox.append(idLabel, ipLabel);
  // Away from the server: this computer's USB, also when the server PC's was used last.
  let method = uploadOnServerPc && methods.some(([m]) => m === "usb")
    ? "usb"
    : firstUploadMethod(localStorage.getItem("microflow.uploadMethod"), methods.map(([m]) => m), awayFromServer()); // serverpc.js
  const sync = () => {
    idLabel.hidden = method !== "mqtt";
    ipLabel.hidden = method !== "lan";
    targetBox.hidden = compact && idLabel.hidden && ipLabel.hidden;
    for (const r of choice.querySelectorAll("input"))
      r.checked = r.value === method;
    if (compact) {
      picker.value = method;
      picker.title = methods.find(([m]) => m === method)?.[2] || "";
    }
  };
  // Compact: a drop-down list instead of the explained choices.
  const picker = el("select", "method-select");
  for (const [value, title] of methods) picker.append(Object.assign(el("option", "", title), { value }));
  picker.onchange = () => {
    method = picker.value;
    try {
      localStorage.setItem("microflow.uploadMethod", method);
    } catch {}
    sync();
  };
  for (const [value, title, help] of methods) {
    const label = el("label", "method");
    const radio = Object.assign(el("input"), {
      type: "radio",
      name: "uploadMethod",
      value,
    });
    radio.onchange = () => {
      method = value;
      try {
        localStorage.setItem("microflow.uploadMethod", value);
      } catch {}
      sync();
    };
    const text = el("span");
    text.append(el("b", "", title), el("small", "", help));
    label.append(radio, text);
    choice.append(label);
  }
  sync();
  // What the firmware is for: PC input emulation is built only into debug builds
  // with "PC input emulation (USB)" ticked in the Device panel (as lib/flow.js).
  const buildFor = () => {
    const s = settings();
    return (
      (s.profile !== "release" && s.emulate
        ? "Real board + PC input (USB)"
        : "Real board") + (s.usbTest ? " · USB test, WiFi off" : s.network === false ? " · WiFi off" : s.mqtt === false ? " · no MQTT" : "")
    );
  };
  const chipAt = currentChipId(); // the chip this upload section is for
  // Compact: the chip's upload status (✓ completed / ✗ failed …) in its pane's header
  // (testwindow.js), kept while the window is open.
  const status = (kind, text, detail = "") => {
    if (compact && typeof twUploadStatus === "function") twUploadStatus(chipAt, kind, text, detail);
  };
  // (Always "Upload": the chip's header says whether, and when, the last one completed.)
  const approveText = () =>
    compact ? "↥ Upload" : `Compile and upload for ${buildFor()}`;
  const approve = el("button", "primary", approveText());
  const resultBox = el("div", "upload-result");
  approve.title =
    "Real board: the flow runs on its own. Real board + PC input (USB): a debug build where this PC can set the input nodes over USB (Device panel → PC input emulation).";
  const progress = el("div", "ota-progress");
  // Shown when a USB upload fails: the error, a reminder that another program may
  // hold the port, and a live check of the port.
  const failure = el("div", "upload-failure");
  failure.hidden = true;
  const showFailure = (showUploadFailure = async (error, port) => {
    // A missing setting (the broker host) stops the build before the port is
    // touched: explain it and offer the fix instead of port advice.
    if (error.stage === "settings") {
      const use = (host) =>
        button(`Use ${host} and upload`, () => {
          $("host").value = host;
          saveSettings();
          failure.hidden = true;
          toast(`Firmware broker host set to ${host}.`);
          approve.onclick(); // reads the new host (settings() at click time)
        });
      const fixes = el("div", "step-row");
      fixes.append(use("test.mosquitto.org"));
      if (error.lan) fixes.append(use(error.lan));
      failure.replaceChildren(
        el("b", "", "✗ Not uploaded: a setting is missing"),
        el("p", "", error.detail || error.message),
        fixes,
        el(
          "p",
          "muted",
          port
            ? `Nothing was sent to ${port}; the port was not used.`
            : "Nothing was sent to the board.",
        ),
      );
      failure.hidden = false;
      failure.scrollIntoView({ block: "nearest" });
      return;
    }
    // The resource check after compiling (lib/resources.js): the build does not fit
    // the chip. Nothing was sent; the board keeps its program.
    if (error.stage === "resources") {
      failure.replaceChildren(
        el("b", "", "✗ Not uploaded: the program does not fit this chip"),
        resourceReport(error.resources),
        el("p", "muted", "Nothing was sent to the board; it keeps its current program."),
      );
      failure.hidden = false;
      failure.scrollIntoView({ block: "nearest" });
      return;
    }
    // The check before compiling: the port is missing, or the chip on it is not the
    // chosen board's (lib/chipcheck.js). Nothing was compiled or sent.
    if (error.stage === "board") {
      const fixes = el("div", "step-row");
      for (const id of (error.fits || []).slice(0, 4)) {
        const b = boards.find((x) => x.id === id);
        if (!b) continue;
        fixes.append(
          button(`Use ${b.label}`, async () => {
            $("board").value = id;
            await $("board").onchange?.();
            if ($("board").value !== id) return; // switching was cancelled
            failure.hidden = true;
            toast(`Board set to ${b.label}. Press Upload again.`);
            $("modal").close();
          }),
        );
      }
      failure.replaceChildren(
        el(
          "b",
          "",
          /MB of flash/.test(error.message)
            ? `✗ Not uploaded: the module on ${port} needs another board choice (flash size)`
            : error.chip
            ? `✗ Not uploaded: the board on ${port} is an ${error.chip}`
            : `✗ Not uploaded: check ${port}`,
        ),
        el("p", "", error.detail || error.message),
        fixes,
      );
      failure.hidden = false;
      failure.scrollIntoView({ block: "nearest" });
      return;
    }
    const portStatus = el("p", "muted", `Checking ${port}…`);
    failure.replaceChildren(
      el("b", "", "✗ Upload failed"),
      el("pre", "", error.detail || error.message),
      el(
        "p",
        "port-reminder",
        error.stage === "upload"
          ? `If the board does not answer, there are two cures: unplug its USB cable and plug it in again, or reset it (hold BOOT, press RESET once, let go of BOOT). Then upload again. If ${port} is busy, it is usually Microflow's own earlier connection, still held by the USB driver: unplug the board, plug it back in, and upload again. If it stays busy, close any other program using it (Arduino IDE Serial Monitor, PuTTY, another Microflow window).`
          : error.stage === "compile"
            ? `The firmware did not build, so nothing was sent to ${port}: the board keeps its program. The reason is in the last lines above${/Access is denied|being used by another process/i.test(error.detail || error.message) ? " (a file in the build folder is locked or read-only: close other programs using Microflow's builds folder, or delete that board's folder under builds, then upload again)" : ""}.`
            : "The upload stopped before flashing. If the message says the port is in use, unplug the board, plug it back in, and upload again.",
      ),
      portStatus,
    );
    failure.hidden = false;
    failure.scrollIntoView({ block: "nearest" });
    try {
      const check = await api("serial/check", { path: port });
      portStatus.textContent = check.message;
      portStatus.className = "port-" + check.state;
    } catch (e) {
      portStatus.textContent = e.message;
    }
  });
  progress.hidden = true;
  approve.onclick = attemptIn(compact && resultBox, async () => {
    if (compact && $("upload").disabled) throw Error("Another upload is running: wait for it to finish.");
    if (typeof pwaUploadGuard === "function") pwaUploadGuard(); // phonecontrol.js
    if (compact && resultBox && typeof PANE !== "undefined" && PANE && !looseAsked(resultBox, () => approve.click())) return; // beforebuild.js
    showConsole("upload"); // the console follows the upload
    // Current settings, not the ones from when the dialog opened: the fix buttons
    // (e.g. Use test.mosquitto.org) change them while the dialog is open.
    if (chooser && !chooser.host())
      throw Error(
        "Choose the MQTT broker the board connects to (MQTT broker section above).",
      );
    if (chooser) {
      if (chooser.state.ok === null) await chooser.check();
      const missing = [
        wifiMissing(), // mqttready.js
        chooser.state.ok === false && `The MQTT broker ${chooser.state.host} does not work.`,
      ].filter(Boolean);
      if (
        missing.length &&
        !confirm(
          `${/^this flow uses MQTT/.test(brokerNeed) ? "This program uses MQTT, and MQTT cannot be tested like this" : "The board will not reach MQTT after this upload"}:\n\n• ${missing.join("\n• ")}\n\nOK = upload anyway · Cancel = put it right first`,
        )
      )
        return;
    }
    chooser?.commit(); // the broker chosen here becomes the Device panel setting
    // The Upload & Test window stays open while the flow is edited: this pane's chip,
    // as it is now (the editor may show another chip by then).
    if (compact) {
      base.flow = structuredClone(chipFlow());
      resultBox.replaceChildren();
    }
    if (method === "web") {
      const result = el("div");
      (compact ? resultBox : area).append(result);
      if (!compact) return browserUploadInto({ go: approve, progress, result, compact, details });
      status("busy", "⏳ Uploading…");
      try {
        await browserUploadInto({ go: approve, progress, result, compact, details });
      } catch (e) {
        wasStopped(e) ? status("warn", "■ Stopped", e.message) : status("fail", "✗ Upload failed", e.message);
        throw e;
      }
      status("done", "✓ Upload completed");
      approve.textContent = approveText();
      return;
    }
    const request = { ...base, settings: settings(), method, broker: broker() };
    // Connected in the Test window: that pane's COM port, when the Device panel has none
    // (found from the port it has open, so it is not asked for again). This chip then
    // remembers it in the Device panel.
    let preLent = null;
    if (method === "usb" && !request.settings.serialPort && typeof testWinComForUpload === "function") {
      const found = await testWinComForUpload(chipAt);
      preLent = found.lent;
      if (found.com) {
        request.settings.serialPort = found.com;
        if (currentChipId() === chipAt) {
          $("serialPort").value = found.com;
          saveSettings();
        }
      } else if (preLent) {
        testWinAfterUpload(chipAt, preLent); // not found: the pane gets its port back
        preLent = null;
      }
    }
    if (method === "usb" && !request.settings.serialPort)
      throw Object.assign(
        Error(
          typeof testWinOpen === "function" && testWin.panes.some((p) => p.chip.id === chipAt && p.mon.port)
            ? "This chip's pane is connected, but Microflow cannot tell which COM port it is (another board alike is plugged in). Choose it once in the Device panel (Serial port): this chip remembers it."
            : "Enter the board’s serial port first.",
        ),
        { portMissing: true },
      );
    if (method === "mqtt") request.target = { deviceId: idInput.value.trim() };
    if (method === "lan")
      request.target = {
        ip: ipInput.value.trim(),
        deviceId: idInput.value.trim() || known.id,
      };
    approve.disabled = true;
    $("upload").disabled = true;
    approve.textContent = compact ? "Compiling and uploading…" : `${method === "usb" ? "Compiling and uploading" : "Compiling and sending"} for ${buildFor()}…`;
    progress.hidden = false; // compile + upload, fed by "progress" events (app.js)
    otaView = {
      update: (pct) => {
        progress.style.setProperty("--pct", pct + "%");
        status("busy", `⏳ Uploading… ${Math.round(pct)} %`);
      },
    };
    otaView.update(0);
    const job = newStopJob(); // stopupload.js
    job.usb = method === "usb"; // while it writes, ■ Stop asks first (app.js)
    request.job = job.id;
    const stop = stopButton(job, approve.ownerDocument);
    approve.after(stop);
    // USB on the server PC: the port must be free, also of this chip's Test pane.
    let lent = null;
    let ended = false; // the status says completed (or not) by the end
    // This chip's connection: the pane takes it back after the upload. Local serial (the
    // server closes it for the upload) is opened again too.
    if (method === "usb") syncSerialLink(true); // seriallink.js
    const localWas = method === "usb" && localSerialFor(chipAt) && localSerialPath === request.settings.serialPort;
    try {
      if (method === "usb" && typeof testWinTakePort === "function") lent = preLent || (await testWinTakePort(chipAt));
      if (method === "usb" && browserSerial.port)
        await browserSerial.disconnect();
      // Every other connection of this page too (other chips, ▶ Start real, the console).
      if (method === "usb" && typeof releaseAllPorts === "function") await releaseAllPorts();
      failure.hidden = true;
      let r;
      try {
        r = await api("upload", request);
        job.set("after");
      } catch (e) {
        if (wasStopped(e)) throw Object.assign(Error(e.detail || e.message), { stopped: true });
        if (method === "usb" || e.stage === "settings")
          await showFailure(
            e,
            method === "usb" ? request.settings.serialPort : null,
          );
        throw e;
      }
      toast(`Firmware ${r.build} uploaded`);
      ended = true;
      status("done", "✓ Upload completed", `Build ${r.build}`);
      // Uploaded to another port (the Device panel's was not there, the only board's
      // was): the Device panel follows, and the checks below use it.
      if (method === "usb" && r.port && r.port !== request.settings.serialPort) {
        toast(`${request.settings.serialPort} was not connected: uploaded to ${r.port}, the only board found. The Device panel now uses ${r.port}.`);
        request.settings.serialPort = r.port;
        if (currentChipId() === chipAt) {
          $("serialPort").value = r.port;
          saveSettings();
        }
      }
      // The module needed another version of this board (its flash size): the
      // Device panel follows, and the flow is saved with it from now on.
      if (r.board && r.board !== $("board").value && boards.some((b) => b.id === r.board)) {
        setBoard(r.board); // app.js
        flow.board = r.board;
        toast(`Board set to ${boards.find((b) => b.id === r.board).label}: the module's flash size.`);
      }
      lastUploadedBuild = r.build;
      markUploaded(); // the board now runs this flow (runcheck.js)
      const checks = el("div");
      const headline = el(
        "p",
        compact ? "result-head pass" : "",
        method === "usb"
          ? `${r.board ? `Built for ${boards.find((b) => b.id === r.board)?.label || r.board} (the module's flash size; the Device panel is set to it now). ` : ""}${compact ? "✓ " : ""}Build ${r.build} uploaded over USB. Checking that the board is alive…`
          : `${compact ? "✓ " : ""}Build ${r.build} installed ${method === "mqtt" ? "over MQTT" : "over the LAN"}${r.features?.net && request.broker.url ? " and confirmed running (ping)" : ""}.`,
      );
      // Compact: the result stays short; sizes go under Program details.
      if (compact) {
        resultBox.replaceChildren(headline, checks);
        details.append(sizeReport(r.size), resourceReport(r.resources));
      } else
        area.replaceChildren(
          headline,
          sizeReport(r.size),
          resourceReport(r.resources), // app.js: checked before flashing
          checks,
        );
      const target = compact ? resultBox : area;
      const report =
        method === "usb"
          ? await verifyInto(checks, {
              serialPort: request.settings.serialPort,
              build: r.build,
              deviceId: request.settings.deviceId,
            })
          : null;
      // Written, but the board's check after the restart failed.
      if (checks.querySelector(".verify-step.fail"))
        status("warn", "⚠ Uploaded · board check failed", `Build ${r.build}: see the checks below`);
      else if (report?.warnings?.length)
        status("warn", "⚠ Uploaded · check the hardware", `Build ${r.build} runs: ${report.warnings[0]}`);
      // Now work with the board itself: PUSH, ▶, Switch and 🖼 go to it.
      const id =
        request.settings.deviceId ||
        report?.device?.id ||
        request.target?.deviceId ||
        "";
      const using = await useBoardNow(id, r);
      if (using) target.append(el("p", compact ? "muted" : "result-head pass", using));
      // The chip's Test pane connects again, after the server's check let go of the port.
      if (lent) {
        testWinAfterUpload(chipAt, lent);
        lent = null;
      }
      // A USB to PC node sends to the PC's Screen over USB: switch the Screen on,
      // after checking the serial connection (usbpics.js). Local serial connects by
      // itself; Web Serial needs a click to choose the port.
      if (method === "usb" && r.features?.debug && usbPicturesWanted()) {
        $("runtimeMode").value = "device";
        const go = () => usbPictureTest(serialConnected() ? null : $("serialConnect").onclick());
        if ($("serialTransport").value === "browser" && !serialConnected())
          target.append(
            el("p", "muted", "This build sends to the PC's Screen over USB serial."),
            button("▭ Switch the Screen on (USB)", go, "primary"),
          );
        else setTimeout(go, 1500); // the board restarts after the upload
      }
      if (!compact) autoCloseUpload(area);
    } finally {
      if (!ended) job.ctl.signal.aborted ? status("warn", "■ Stopped", "See the message below") : status("fail", "✗ Upload failed", "See the message below");
      // Failed: the Test pane gets its port back.
      if (lent) testWinAfterUpload(chipAt, lent);
      if (localWas && !serialConnected() && !serialBusy && currentChipId() === chipAt && $("serialTransport").value === "local")
        $("serialConnect").onclick();
      otaView = null;
      stop.remove();
      if (stopJob === job) stopJob = null;
      approve.disabled = false;
      $("upload").disabled = false;
      approve.textContent = approveText();
    }
  });
  if (compact) {
    const row = el("div", "upload-row");
    row.append(picker, approve);
    area.append(simulateBox()); // iopanel.js
    details.append(el("pre", "", source));
    area.append(row, targetBox, progress, failure, resultBox, details);
    return area;
  }
  area.append(
    el("b", "", "Upload method"),
    choice,
    targetBox,
    simulateBox(),
    approve,
    progress,
    failure,
    el("pre", "", source),
  );
  modal("Upload to board", area);
}
// ── Remote Installer on this PC: open / close it, and where it is ──
// board: () => ({ host, user }) to fill in a board when opening (Luckfox dialog), or null.
function remoteInstallerPanel(board = null) {
  const box = el("div", "ri-panel");
  const state = el("div", "ri-state muted", "Looking for Remote Installer…");
  const where = el("div", "ri-where muted", "");
  const note = el("div", "ri-note", "");
  const openBtn = el("button", "primary", "▶ Open Remote Installer");
  const closeBtn = el("button", "", "■ Close Remote Installer");
  const forceBtn = el("button", "danger", "Force close");
  forceBtn.hidden = true;
  const pathBtn = el("button", "", "Set path…");
  const pathInput = el("input");
  pathInput.placeholder = "C:\\Projects\\remote-installer\\dist\\RemoteInstaller.exe  (or its app.py, or the folder)";
  pathInput.spellcheck = false;
  const saveBtn = el("button", "primary", "Save path");
  const defaultBtn = el("button", "", "Use the default places");
  const pathBox = el("div", "ri-path");
  pathBox.append(el("label", "", "Remote Installer's program"), pathInput, saveBtn, defaultBtn);
  pathBox.hidden = true;
  const row = el("div", "ri-buttons");
  row.append(openBtn, closeBtn, forceBtn, pathBtn);
  box.append(state, row, where, note, pathBox);
  let last = null;
  const say = (text, cls = "") => {
    note.className = "ri-note " + cls;
    note.textContent = text;
  };
  const show = (s) => {
    last = s;
    const n = s.running.length;
    state.className = "ri-state " + (n ? "pass" : "muted");
    state.textContent = n ? `● Running (${s.running.map((p) => `pid ${p.pid}`).join(", ")})` : "○ Not running";
    closeBtn.disabled = !n;
    openBtn.disabled = !s.path;
    if (!n) forceBtn.hidden = true;
    where.textContent = s.path
      ? `Program: ${s.path}${s.kind === "py" ? " (Python source)" : ""}${s.saved ? "" : " · found in a default place"}`
      : `Not found. Looked in: ${s.tried.join(" · ")}`;
    where.className = "ri-where " + (s.path ? "muted" : "warn");
    if (!s.path) {
      pathBox.hidden = false; // not found: ask where it is
      if (!pathInput.value) pathInput.value = s.saved || "";
    }
  };
  const refresh = () =>
    api("remote-installer")
      .then(show)
      .catch((e) => {
        state.className = "ri-state warn";
        state.textContent = e.detail || e.message;
        for (const b of [openBtn, closeBtn, pathBtn]) b.disabled = true;
      });
  openBtn.onclick = attempt(async () => {
    openBtn.disabled = true;
    try {
      const b = board?.() || {};
      const r = await api("remote-installer/open", b.host ? { host: b.host, user: b.user } : {});
      say(
        b.host
          ? `Opening with ${b.host} filled in (Luckfox → Microflow tab). Enter the password there and Connect.`
          : "Opening… its window appears in a few seconds.",
      );
      show(r);
      setTimeout(refresh, 2500);
    } catch (e) {
      if (e.status === 404) pathBox.hidden = false;
      say(e.detail || e.message, "fail");
    } finally {
      openBtn.disabled = !last?.path;
    }
  });
  const close = (force) =>
    attempt(async () => {
      closeBtn.disabled = forceBtn.disabled = true;
      say(force ? "Ending Remote Installer…" : "Asking Remote Installer to close…");
      try {
        const r = await api("remote-installer/close", { force });
        show(r);
        if (r.still.length) {
          forceBtn.hidden = false;
          say("It is still open: it may be asking something (an operation is running). Answer it there, or Force close (an operation in progress is cut off).", "warn");
        } else say(r.closed ? "Remote Installer closed." : "It was not running.");
      } finally {
        forceBtn.disabled = false;
        closeBtn.disabled = !last?.running.length;
      }
    });
  closeBtn.onclick = close(false);
  forceBtn.onclick = close(true);
  pathBtn.onclick = () => {
    pathBox.hidden = !pathBox.hidden;
    if (!pathBox.hidden) {
      pathInput.value = last?.saved || last?.path || "";
      pathInput.focus();
    }
  };
  const savePath = (value) =>
    attempt(async () => {
      try {
        const r = await api("remote-installer/path", { path: value() });
        show(r);
        say(r.saved ? `Saved: ${r.path}` : "Using the default places.");
        if (r.path) pathBox.hidden = true;
      } catch (e) {
        say(e.detail || e.message, "fail");
      }
    });
  saveBtn.onclick = savePath(() => pathInput.value);
  defaultBtn.onclick = savePath(() => "");
  pathInput.onkeydown = (e) => e.key === "Enter" && saveBtn.click();
  refresh();
  // While it is shown: follow Remote Installer being opened or closed by hand.
  const timer = setInterval(() => (box.isConnected ? refresh() : clearInterval(timer)), 6000);
  return box;
}
// ── Microflow Manager: Remote Installer's Microflow-only app. Install, download, open, close ──
function microflowManagerPanel() {
  const box = el("div", "ri-panel");
  const state = el("div", "ri-state muted", "Looking for Microflow Manager…");
  const where = el("div", "ri-where muted", "");
  const note = el("div", "ri-note", "");
  const installBtn = el("button", "primary", "⬇ Install");
  const openBtn = el("button", "", "▶ Open");
  const closeBtn = el("button", "", "■ Close");
  const forceBtn = el("button", "danger", "Force close");
  forceBtn.hidden = true;
  const removeBtn = el("button", "", "Uninstall");
  const download = el("button", "", "⬇ Download .exe");
  download.onclick = () => {
    const a = el("a");
    a.href = "/api/microflow-manager/download";
    a.download = "MicroflowManager.exe";
    document.body.append(a);
    a.click();
    a.remove();
  };
  download.title = "Save MicroflowManager.exe, e.g. to use it on another Windows PC (no installation needed: it runs as it is)";
  const row = el("div", "ri-buttons");
  row.append(installBtn, openBtn, closeBtn, forceBtn, download, removeBtn);
  box.append(state, row, where, note);
  let last = null;
  const say = (text, cls = "") => {
    note.className = "ri-note " + cls;
    note.textContent = text;
  };
  const show = (s) => {
    last = s;
    const n = s.running.length;
    const inst = s.installed;
    state.className = "ri-state " + (n ? "pass" : inst ? "" : "muted");
    state.textContent = !s.supported
      ? "Microflow Manager is a Windows program: on this computer, use Remote Installer."
      : `${inst ? (s.update ? "Installed (a newer build is ready: Update)" : "Installed") : "Not installed"} · ${n ? `● running (pid ${s.running.map((p) => p.pid).join(", ")})` : "○ not running"}`;
    installBtn.textContent = inst ? (s.update ? "⬆ Update" : "Reinstall") : "⬇ Install";
    installBtn.className = !inst || s.update ? "primary" : "";
    installBtn.disabled = !s.supported || !s.source || n > 0;
    installBtn.title = n ? "Close it first" : "";
    openBtn.disabled = !s.supported || !(inst || s.source);
    closeBtn.disabled = !n;
    removeBtn.disabled = !inst || n > 0;
    download.hidden = !s.source;
    if (!n) forceBtn.hidden = true;
    const kb = (f) => `${(f.size / 1048576).toFixed(1)} MB, ${new Date(f.time).toLocaleString()}`;
    where.textContent = [
      s.source ? `Build: ${s.source.path} (${kb(s.source)})` : `Build not found (looked in: ${s.tried.join(" · ")}). Run build.ps1 in the remote-installer folder, or set Remote Installer's path above.`,
      inst ? `Installed: ${inst.path}${s.shortcut ? " · Start menu: Microflow Manager" : ""}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    where.className = "ri-where " + (s.source ? "muted" : "warn");
  };
  const refresh = () =>
    api("microflow-manager")
      .then(show)
      .catch((e) => {
        state.className = "ri-state warn";
        state.textContent = e.detail || e.message;
        for (const b of [installBtn, openBtn, closeBtn, removeBtn]) b.disabled = true;
      });
  const act = (name, busy, done) =>
    attempt(async () => {
      say(busy);
      for (const b of [installBtn, openBtn, removeBtn]) b.disabled = true;
      try {
        const r = await api("microflow-manager/" + name, {});
        show(r);
        say(done(r));
        if (name === "open") setTimeout(refresh, 2500);
      } catch (e) {
        say(e.detail || e.message, "fail");
        refresh();
      }
    });
  installBtn.onclick = act("install", "Installing…", () => "Installed. Open it here or from the Start menu (Microflow Manager). It connects to the board over SSH and has ⬇ Download & install for Microflow's runtime.");
  openBtn.onclick = act("open", "Opening…", () => "Opening… its window appears in a few seconds.");
  const remove = act("remove", "Uninstalling…", () => "Uninstalled from this PC (its build in the remote-installer folder stays).");
  removeBtn.onclick = () => confirm("Uninstall Microflow Manager from this PC? Its program and Start menu shortcut are removed; the build in the remote-installer folder stays.") && remove();
  const close = (force) =>
    attempt(async () => {
      closeBtn.disabled = forceBtn.disabled = true;
      say(force ? "Ending Microflow Manager…" : "Asking Microflow Manager to close…");
      try {
        const r = await api("microflow-manager/close", { force });
        show(r);
        if (r.still.length) {
          forceBtn.hidden = false;
          say("It is still open: it may be asking whether to quit while work runs on the board. Answer it there, or Force close.", "warn");
        } else say(r.closed ? "Microflow Manager closed." : "It was not running.");
      } finally {
        forceBtn.disabled = false;
        closeBtn.disabled = !last?.running.length;
      }
    });
  closeBtn.onclick = close(false);
  forceBtn.onclick = close(true);
  refresh();
  const timer = setInterval(() => (box.isConnected ? refresh() : clearInterval(timer)), 6000);
  return box;
}
function remoteInstallerDialog() {
  const area = el("div");
  area.append(
    el(
      "p",
      "",
      "Remote Installer (a desktop app on this PC) looks after Linux boards: Wi-Fi, password, remote access, the camera, and the Microflow runtime (Luckfox → Microflow tab). To open it with a Luckfox filled in, use the Luckfox upload dialog's button.",
    ),
    remoteInstallerPanel(),
    el("h3", "ri-head", "Microflow Manager"),
    el(
      "p",
      "",
      "A small app made from Remote Installer's parts that only looks after Microflow's runtime on a Linux board: download & install it, update, check, restart, log, uninstall.",
    ),
    microflowManagerPanel(),
  );
  modal("Remote Installer", area);
}
// ── Linux board (Luckfox Pico Ultra W): set up once, then upload flows over SSH ──
// The board runs Microflow's runtime (linux/agent.js) as a service, with real pins.
function linuxUploadDialog(base) {
  const b = boards.find((x) => x.id === base.settings.board);
  const saved = (k, d) => localStorage.getItem("microflow.linux." + k) || d;
  const host = el("input");
  host.value = saved("host", b.linux?.usbIp || "");
  host.placeholder = "192.168.1.188";
  const user = el("input");
  user.value = saved("user", b.linux?.user || "pico");
  const remember = () => {
    localStorage.setItem("microflow.linux.host", host.value.trim());
    localStorage.setItem("microflow.linux.user", user.value.trim());
  };
  const target = () => ({ host: host.value.trim(), user: user.value.trim() || "pico" });
  const state = el("div", "linux-state muted", "");
  const result = el("div");
  const showStatus = (s) => {
    const real = Object.entries(s.real || {}).map(([p, u]) => `GPIO ${p} ${u}`);
    state.className = "linux-state " + (s.problem ? "fail" : "pass");
    state.replaceChildren(
      el("b", "", s.flow ? `${s.problem ? "✗" : "●"} ${s.host} runs “${s.flow.name}”` : `● ${s.host}: runtime ready, no flow yet`),
      el(
        "p",
        "muted",
        `Node.js ${s.node} · runtime ${s.version || "?"} · free memory ${Math.round(s.mem.free / 1048576)} of ${Math.round(s.mem.total / 1048576)} MB · ${s.connected ? "MQTT connected" : "no MQTT"}`,
      ),
      ...(s.flow ? [el("p", "", `Real pins: ${real.join(" · ") || "none"}`)] : []),
      ...(s.problem ? [el("p", "fail", s.problem)] : []),
    );
  };
  const check = async () => {
    const t = target();
    if (!t.host) return;
    state.className = "linux-state muted";
    state.textContent = `Checking ${t.host}…`;
    const r = await api("linux/status", { host: t.host }).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) return showStatus(r.status);
    state.className = "linux-state warn";
    state.textContent = `No Microflow runtime answers on ${t.host}:1880 (${r.error}). First time? Set the board up below.`;
  };
  const go = el("button", "primary", "⬆ Upload flow over SSH");
  go.onclick = attempt(async () => {
    remember();
    showConsole("upload");
    go.disabled = true;
    go.textContent = "Sending…";
    try {
      const r = await api("upload", { ...base, settings: settings(), method: "ssh", target: target(), broker: broker() });
      toast(`Flow running on ${target().host}`);
      markUploaded();
      showStatus(r.linux);
      result.replaceChildren(el("p", "result-head pass", `✓ The flow runs on the board (runtime ${r.build.replace(/^linux-/, "")}). Board status: http://${target().host}:1880/mf`));
    } catch (e) {
      result.replaceChildren(el("b", "", "✗ Not uploaded"), el("p", "", e.message));
      throw e;
    } finally {
      go.disabled = false;
      go.textContent = "⬆ Upload flow over SSH";
    }
  });
  // First-time setup: the password is sent to this server for this request only.
  const pass = el("input");
  pass.type = "password";
  pass.placeholder = "board password (luckfox on a new board)";
  pass.autocomplete = "off";
  const setupBtn = el("button", "", "⚙ Set up the board for Microflow");
  setupBtn.onclick = attempt(async () => {
    remember();
    if (!pass.value) throw Error("Enter the board's password (luckfox on a new Luckfox Ubuntu image).");
    showConsole("upload");
    setupBtn.disabled = true;
    setupBtn.textContent = "Setting up… (first time: a few minutes, see the console)";
    try {
      const r = await api("linux/setup", { ...target(), password: pass.value });
      pass.value = "";
      toast(r.ok ? "Board set up: upload flows now" : "Set up, but the runtime does not answer yet");
      if (r.status) showStatus(r.status);
      else check();
    } finally {
      setupBtn.disabled = false;
      setupBtn.textContent = "⚙ Set up the board for Microflow";
    }
  });
  const label = (text, input) => {
    const l = el("label", "linux-field", text);
    l.append(input);
    return l;
  };
  const setupBox = el("details", "linux-setup");
  setupBox.append(
    el("summary", "", "First time: set up the board (once)"),
    el(
      "p",
      "muted",
      "Logs in once with the password, installs an SSH key for this PC, Node.js (from nodejs.org, about 25 MB: the board needs internet) and the Microflow runtime as the “microflow” service. After that, uploads need no password. The password is not saved.",
    ),
    label("Password", pass),
    setupBtn,
  );
  // Remote Installer (a desktop app) looks after the board around the runtime: Wi-Fi,
  // password, Tailscale, camera, and its Luckfox > Microflow tab (public/remoteinstaller.js).
  const riLink = el("a", "linux-ri-link", "or open it by link");
  const riNote = el(
    "p",
    "muted",
    "Board tools beside Microflow: Wi-Fi, password, remote access, the camera, the runtime's status, log and restart. Open fills in this board's address and user; enter the password there and Connect. (The link works from another PC's browser too, once Remote Installer allows it: Tools → Allow web pages to open this program.)",
  );
  const riUpdate = () => {
    const href = remoteInstallerLink(target());
    riLink.toggleAttribute("href", !!href);
    if (href) riLink.href = href;
    riLink.title = href ? "" : "Enter the board's address first";
  };
  riLink.onclick = () => remember();
  const riBox = el("div", "linux-ri");
  const mfm = el("details", "linux-mfm");
  mfm.append(
    el("summary", "", "Microflow Manager: only the runtime (install, update, restart, log)"),
    el("p", "muted", "Remote Installer's Microflow-only app: ⬇ Download & install puts Microflow's runtime on a board. Install it on this PC, or download the .exe for another PC."),
  );
  mfm.addEventListener("toggle", () => mfm.open && mfm.childElementCount === 2 && mfm.append(microflowManagerPanel()), { once: true });
  riBox.append(el("b", "", "🧰 Remote Installer"), remoteInstallerPanel(target), riNote, riLink, mfm);
  user.addEventListener("input", riUpdate);
  host.addEventListener("input", riUpdate);
  riUpdate();
  host.onchange = () => (remember(), check());
  const area = el("div");
  area.append(
    el(
      "p",
      "",
      `${b.label} · flow “${flow.name}”. The board runs the flow itself (Linux, Node.js): nothing is compiled. Nodes set to Real pin use the board's GPIO, PWM and ADC; Simulated ones stay virtual.`,
    ),
    el("div", "linux-fields", label("Board address (IP)", host), label("User", user)),
    state,
    go,
    result,
    setupBox,
    riBox,
  );
  modal("Upload to Linux board", area);
  check().then(() => {
    if (state.classList.contains("warn")) setupBox.open = true;
  });
}
// ── Test terminal: commands to the chip over USB serial or MQTT ──
// Debug firmware understands: help, status, wifi [scan], gpio read|write|mode, adc,
// pwm, nodes, send <node> <payload>, inject <name> [payload], pub <topic> <payload>, echo, reboot.
const termHistory = (() => {
  try {
    return JSON.parse(localStorage.getItem("microflow.termHistory") || "[]");
  } catch {
    return [];
  }
})();
let termIndex = termHistory.length;
function termAppend(text, cls = "") {
  const out = $("termOut");
  for (const line of String(text).replace(/\r/g, "").split("\n")) {
    if (!line) continue;
    out.append(el("div", "term-line " + cls, line));
  }
  while (out.children.length > 400) out.firstChild.remove();
  out.scrollTop = out.scrollHeight;
}
// Serial output appears in the terminal while it is open on USB.
// A USB command waiting for its "» " reply (see termSend).
let termAwaiting = 0;
function termSerial(text) {
  if ($("terminal").hidden || $("termVia").value !== "usb") return;
  if (/^» /m.test(text)) termAwaiting = 0;
  termAppend(text, /^» /m.test(text) ? "reply" : "");
  if (chipParser.garbled() && Date.now() > chipQuietUntil) termGarbleHint();
}
// Offered when the terminal receives unreadable bytes (at most every 15 s).
let termHintAt = 0;
function termGarbleHint(message, force = false) {
  if (!force && Date.now() - termHintAt < 15000) return;
  termHintAt = Date.now();
  const box = el("div", "term-line hint");
  box.append(
    el(
      "span",
      "",
      message ||
        `Unreadable data at ${$("baudRate").value} baud: the baud rate probably does not match. Microflow firmware uses 115200. (After a reset the ESP8266 boot ROM prints briefly at 74880; a short burst of garbage then is normal.) `,
    ),
    button(
      "Use 115200",
      attempt(() => applyBaud(115200)),
    ),
    button("Auto-detect baud", attempt(autoBaud)),
    button(
      "Reset board",
      attempt(async () => {
        await resetBoard();
        termAppend("Board reset (RTS pulse).", "note");
      }),
    ),
  );
  $("termOut").append(box);
  $("termOut").scrollTop = $("termOut").scrollHeight;
}
function termInfo() {
  $("termInfo").textContent =
    $("termVia").value === "lan" || ($("termVia").value === "usb" && !serialConnected() && lanConnected())
      ? lanConnected()
        ? `LAN · http://${lanHost}/terminal`
        : "LAN · not connected (Device panel → Connect LAN)"
      : $("termVia").value === "usb"
      ? serialConnected()
        ? `USB · ${$("serialTransport").value === "browser" ? "Web Serial" : $("serialPort").value} · ${$("baudRate").value} baud`
        : "USB · not connected (Device panel → Connect serial)"
      : `MQTT · ${$("deviceId").value.trim() || chipLast?.id || targetDevice()} via ${$("brokerUrl").value}`;
}
// Applies a baud rate to the open connection (either transport).
async function applyBaud(rate) {
  $("baudRate").value = String(rate);
  saveSettings();
  if (!serialConnected()) return termInfo();
  if ($("serialTransport").value === "browser")
    await browserSerial.setBaud(rate);
  else await api("serial/baud", { baudRate: rate });
  chipParser.samples = [];
  chipQuietUntil = Date.now() + 1500;
  termInfo();
  termAppend(`Baud rate set to ${rate}.`, "note");
}
async function autoBaud() {
  if (!serialConnected())
    throw Error("Connect serial first, then auto-detect the baud rate.");
  $("baudAuto").disabled = true;
  termAppend("Detecting the baud rate (about 6 s)…", "note");
  toast("Detecting the baud rate…");
  try {
    const r =
      $("serialTransport").value === "browser"
        ? await browserSerial.detectBaud(
            detectBaud,
            Number($("baudRate").value),
          )
        : await api("serial/autobaud", {});
    const summary = r.results
      .map(
        (x) =>
          `${x.rate}: ${x.microflow ? "Microflow ✓" : x.bytes ? x.readable + "% readable" : "silent"}`,
      )
      .join(" · ");
    if (r.rom) {
      // Only the boot ROM was readable: the chip is crash-looping (or was booting).
      const crash = /Fatal exception/.test(r.sample);
      termAppend(
        crash
          ? `The only readable text is the ESP8266 boot ROM at 74880 baud reporting a crash ("${(r.sample.match(/Fatal exception[^\n]*/) || [""])[0]}"). This is not a baud problem: the chip is stuck in a crash loop. Reset it; Microflow firmware then talks at 115200.`
          : "The only readable text was the ESP8266 boot ROM at 74880 baud (the chip was restarting). Microflow firmware talks at 115200.",
        "error",
      );
      const box = el("div", "term-line hint");
      box.append(
        button(
          "Reset board and detect again",
          attempt(async () => {
            await resetBoard();
            termAppend("Board reset; waiting for it to boot…", "note");
            await new Promise((resolve) => setTimeout(resolve, 2500));
            await autoBaud();
          }),
        ),
      );
      $("termOut").append(box);
      toast(
        crash
          ? "The chip is crash-looping: reset it."
          : "The chip was restarting; try again.",
      );
    } else if (r.rate) {
      $("baudRate").value = String(r.rate);
      saveSettings();
      const msg = `Baud rate ${r.rate}${r.microflow ? ": Microflow firmware answered" : ""}.`;
      termAppend(msg, "reply");
      toast(msg);
    } else {
      const msg =
        "No readable data at any common baud rate. The board may be silent or crash-looping: press its RST button (or Reset board) and try again, or upload Microflow firmware.";
      termAppend(msg, "error");
      toast(msg);
    }
    termAppend(summary, "note");
    chipParser.samples = [];
    chipQuietUntil = Date.now() + 1500;
  } finally {
    baudControls();
    termInfo();
  }
}
$("baudAuto").onclick = attempt(autoBaud);
$("baudRate").addEventListener(
  "change",
  attempt(() => applyBaud(Number($("baudRate").value))),
);
$("termVia").addEventListener("change", termInfo);
function termShow(open) {
  termInfo();
  $("terminal").hidden = !open;
  $("logArea").hidden = open;
  $("termToggle").setAttribute("aria-pressed", String(open));
  document.querySelector(".console").classList.toggle("term-open", open);
  if (open) {
    if (!$("termOut").children.length)
      termAppend(
        'Test terminal. Commands go to the chip via USB serial (connect it in the Device panel), via MQTT (uses Device ID and Broker URL) or via the LAN (Connect LAN). Type "help". Needs a Debug build.',
        "note",
      );
    $("termLine").focus();
  }
}
$("termToggle").onclick = () => termShow($("terminal").hidden);
async function termSend(line) {
  line = line.trim();
  if (!line) return;
  termHistory.push(line);
  termHistory.splice(0, Math.max(0, termHistory.length - 30));
  termIndex = termHistory.length;
  try {
    localStorage.setItem("microflow.termHistory", JSON.stringify(termHistory));
  } catch {}
  termAppend("> " + line, "cmd");
  try {
    // LAN: chosen, or USB chosen while only the LAN is connected.
    if ($("termVia").value === "lan" || ($("termVia").value === "usb" && !serialConnected() && lanConnected())) {
      if (!lanConnected())
        throw Error("The LAN link is not connected: Device panel → Connect LAN.");
      const t0 = Date.now();
      termAppend((await lanCommand(line)) || "(no reply)", "reply");
      termAppend(`  (${lanHost} over the LAN, ${Date.now() - t0} ms)`, "note");
    } else if ($("termVia").value === "usb") {
      if (!serialConnected())
        throw Error(
          "Serial is not connected: connect it in the Device panel, or switch to MQTT.",
        );
      await chipSend(line + "\n");
      // No readable reply soon: usually a baud mismatch (replies arrive as junk).
      const sent = (termAwaiting = Date.now());
      const wait = line.trim() === "wifi scan" ? 6000 : 1500;
      setTimeout(() => {
        if (termAwaiting !== sent) return;
        termAwaiting = 0;
        termGarbleHint(
          `No readable reply at ${$("baudRate").value} baud. Most likely the baud rate does not match (Microflow firmware uses 115200). Otherwise the board is not running a Debug Microflow build, is busy, or is crash-looping.`,
          true,
        );
      }, wait);
    } else {
      const deviceId =
        $("deviceId").value.trim() || chipLast?.id || targetDevice();
      const r = await api("terminal", { broker: broker(), deviceId, line });
      termAppend(r.reply, "reply");
      termAppend(`  (${deviceId} via MQTT, ${r.ms} ms)`, "note");
    }
  } catch (e) {
    termAppend(e.message, "error");
  }
}
$("termForm").onsubmit = (event) => {
  event.preventDefault();
  const line = $("termLine").value;
  $("termLine").value = "";
  termSend(line);
};
$("termLine").onkeydown = (event) => {
  if (event.key === "ArrowUp" && termIndex > 0)
    $("termLine").value = termHistory[--termIndex];
  else if (event.key === "ArrowDown")
    $("termLine").value =
      termHistory[++termIndex] ?? ((termIndex = termHistory.length), "");
  else return;
  event.preventDefault();
};
for (const cmd of [
  "help",
  "status",
  "wifi",
  "nodes",
  "gpio read 2",
  "adc",
  "wifi scan",
  "reboot",
]) {
  const b = button(cmd, () =>
    cmd === "reboot" && !confirm("Reboot the chip?") ? null : termSend(cmd),
  );
  $("termQuick").append(b);
}
$("termQuick").append(button("Clear", () => $("termOut").replaceChildren()));
// ── Pin guide in Node properties ────────────────────────────────
// Board-specific advice for the node's pin, and the pins that suit this node.
// Mirrors checkPin() in lib/boards.js (errors) plus pull-up and boot-pin hints.
function pinAdvice(board, pin, use, pull, shared) {
  const lines = []; // [level, text]: "bad" | "warn" | "ok" | "info"
  if (!Number.isInteger(pin)) return [["bad", "Enter a GPIO number."]];
  const reserved = board.reserved?.[pin];
  // An I2C part on the built-in screen's bus shares it (as lib/boards.js checkPin).
  if (reserved && shared === "i2c" && /^display (SDA|SCL)$/.test(reserved))
    return [["info", `GPIO ${pin} is the I2C bus of the built-in display (${reserved.slice(8)}): shared with it. An OLED at 0x3C here is the built-in screen.`]];
  if (reserved)
    return [
      [
        "bad",
        `GPIO ${pin} is used by the built-in ${reserved}. Pick another pin.`,
      ],
    ];
  if (use === "adc") {
    if (!board.adc.length)
      return [["bad", `${board.label} has no usable analog input.`]];
    if (!board.adc.includes(pin))
      return [
        [
          "bad",
          `GPIO ${pin} is not an analog input here. Analog pins: ${board.family === "esp8266" ? "A0 (enter 17)" : board.adc.join(", ")}.`,
        ],
      ];
    lines.push([
      "ok",
      `${pinName(board, pin, use)} is an analog input (${board.family === "esp8266" ? "0–1023" : "0–4095"}).`,
    ]);
  } else if (!board.gpio.includes(pin)) {
    return [
      [
        "bad",
        `GPIO ${pin} is not available on ${board.label} (flash, missing or reserved).`,
      ],
    ];
  } else if (
    (use === "out" || use === "pwm") &&
    board.inputOnly.includes(pin)
  ) {
    return [
      [
        "bad",
        `GPIO ${pin} is input-only: it cannot drive an output (no LED, relay or PWM).`,
      ],
    ];
  } else if (use === "pwm" && !board.pwm.includes(pin)) {
    return [["bad", `GPIO ${pin} cannot output PWM on this board.`]];
  } else if (use === "in") {
    if (board.noPull.includes(pin) && pull !== "none")
      lines.push([
        "warn",
        `GPIO ${pin} has no internal pull-up: wire a 10 kΩ resistor to 3.3 V (or GND) and choose "Floating / external resistor", otherwise it floats (often stuck at 0).`,
      ]);
    else
      lines.push([
        "ok",
        `GPIO ${pin} can be read${board.inputOnly.includes(pin) ? " (input-only pin)" : ""}.`,
      ]);
  } else
    lines.push([
      "ok",
      `GPIO ${pin} can drive an output${use === "pwm" ? " with PWM" : ""}.`,
    ]);
  if (board.strapping[pin])
    lines.push([
      "warn",
      `Boot pin (${board.strapping[pin]}): what is wired to it can stop the board from booting.`,
    ]);
  if (board.notes[pin])
    lines.push(["info", `Shared with ${board.notes[pin]}.`]);
  return lines;
}
// Pins that suit the node, best first (boot pins last).
function suitablePins(board, use) {
  const pool =
    use === "adc"
      ? board.adc
      : use === "pwm"
        ? board.pwm.filter((p) => !board.inputOnly.includes(p))
        : use === "out"
          ? board.gpio.filter((p) => !board.inputOnly.includes(p))
          : board.gpio;
  const free = pool.filter((p) => !board.reserved?.[p]);
  return [
    ...free.filter((p) => !board.strapping[p]),
    ...free.filter((p) => board.strapping[p]),
  ];
}
// A pin the board leaves no choice about (ESP8266 analog input: A0 only), or null.
function fixedPin(board, use) {
  const fits = board && use ? suitablePins(board, use) : [];
  return fits.length === 1 ? fits[0] : null;
}
// A pin as the board names it: ESP8266 analog GPIO 17 is A0.
const pinName = (board, p, use) =>
  p === 17 && board?.family === "esp8266" && use === "adc" ? "A0" : `GPIO ${p}`;
function pinGuide(n) {
  const def = catalog[n.type];
  const board = boards.find((b) => b.id === $("board").value);
  const box = el("div", "pin-guide");
  if (!mainPinUse(n) || !board) return box;
  const update = () => {
    const pin = Number(n.config.pin);
    const use = mainPinUse(n);
    if (!use) return box.replaceChildren();
    box.replaceChildren(el("b", "", `PIN GUIDE · ${board.label}`));
    // Another node on this pin (input + output, or two outputs) comes first.
    for (const text of pinClashesOf(n))
      box.append(el("div", "pin-bad", "✗ " + text));
    for (const [level, text] of pinAdvice(
      board,
      Number.isInteger(pin) ? pin : NaN,
      use,
      n.config.pull,
    ))
      box.append(
        el(
          "div",
          "pin-" + level,
          `${{ bad: "✗", warn: "!", ok: "✓", info: "i" }[level]} ${text}`,
        ),
      );
    // Only one pin can do this (ESP8266 A0): nothing to choose, so no pin buttons.
    if (fixedPin(board, use) === pin) return;
    const chips = el("div", "pin-chips");
    for (const p of suitablePins(board, use)) {
      const chip = button(
        String(
          p === 17 && board.family === "esp8266" && use === "adc" ? "A0" : p,
        ),
        () => {
          const follow = isDefaultName(n); // GPIO4 → GPIO26 with the pin
          n.config.pin = p;
          if (follow) setName(n, autoName(n));
          changed();
          render();
          showNode();
        },
      );
      chip.title =
        [
          board.strapping[p] && `boot pin: ${board.strapping[p]}`,
          board.notes[p],
          board.noPull.includes(p) && use === "in" && "no internal pull-up",
        ]
          .filter(Boolean)
          .join(" · ") || `GPIO ${p}`;
      if (board.strapping[p] || (use === "in" && board.noPull.includes(p)))
        chip.classList.add("caution");
      // Pins other nodes use: red if taking it would clash, else marked as shared.
      const users = pinUsers(p, n);
      if (users.length) {
        const clash = p !== pin && pinClash(n, p, use);
        chip.classList.add(clash ? "clash" : "taken");
        chip.title = `${clash ? "✗ " : ""}in use: ${users.map((u) => `${u.role} of ${nodeWho(u.m)}`).join(", ")}${chip.title ? " · " + chip.title : ""}`;
      }
      if (p === pin) chip.classList.add("current");
      chips.append(chip);
    }
    box.append(
      el(
        "span",
        "muted",
        use === "adc"
          ? "Analog pins:"
          : use === "in"
            ? "Pins you can read (amber: boot pin or no pull-up; red: used by another node as an output):"
            : "Pins that can drive an output (amber: boot pin; red: used by another node):",
      ),
      chips,
    );
    const groups = [];
    if (board.inputOnly.length)
      groups.push(`input-only, no pull-up: ${board.inputOnly.join(", ")}`);
    const reserved = Object.entries(board.reserved || {});
    if (reserved.length)
      groups.push(
        `display: ${reserved.map(([p, r]) => `${p} (${r.replace("display ", "")})`).join(", ")}`,
      );
    const boot = Object.keys(board.strapping);
    if (boot.length) groups.push(`boot pins: ${boot.join(", ")}`);
    if (groups.length)
      box.append(el("p", "muted", "This board: " + groups.join(" · ") + "."));
  };
  update();
  box.refresh = update;
  return box;
}
