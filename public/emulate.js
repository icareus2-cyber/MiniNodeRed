// ── PC input emulation (hardware-in-the-loop) ───────────────────
// The flow runs on the real board: outputs and communication are real, but the
// board's input nodes read the values set here ("emu <pin> <value>" over the USB
// serial port). Needs a Debug build with "PC input emulation" ticked. The board
// reports every node's output as MF:{"n":…,"v":…}, which drives the GPIO circles,
// the Oscilloscope and the node flashes, so the real board's behaviour shows here.
// While emulating, every box has a yellow outline, and the boxes themselves are the
// controls (nothing in the flow changes between emulation and the real circuit):
// GPIO input boxes get PUSH (held = pressed), SWITCH and REAL (the real pin again);
// Analog sample boxes a slider; Input device boxes a value field (the PC stands in
// for the sensor: "emu node <id> <value>"); GPIO output, PWM and Pulse boxes show
// HIGH / LOW, the duty or PULSE as the real board reports it; Output devices show
// the value they act on (servo angle, display text…).
// Loaded before app.js (its state is read there); functions run only after load.
let emuActive = false;
// USB serial, or the LAN link of panels.js (absent where only this file is loaded).
const emuLan = () => typeof lanConnected === "function" && lanConnected();
const emuLinked = () => serialConnected() || emuLan();
const emuInputs = new Map(); // input pin → { role: "in" | "adc", value: null = real pin }
const emuLevels = new Map(); // pin → last level seen on the real board (from reports)
const emuDevices = new Map(); // input device node id → value sent by the PC (null = sensor)
const emuPulsing = new Set(); // Pulse output pins in their pulse now
// Serial writes share the port with the status poll: queue them, retry when busy.
let emuQueue = Promise.resolve();
function emuSend(line) {
  const send = async () => {
    for (let attempt = 0; ; attempt++)
      try {
        return await chipSend(line + "\n");
      } catch (e) {
        if (attempt >= 10 || !/busy|in progress/i.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, 30));
      }
  };
  const next = emuQueue.then(send, send);
  emuQueue = next.catch(() => {});
  return next;
}
// The node as hardware (an Input pin node as the GPIO / analog / sensor node it becomes).
const emuHardware = (n) => (typeof pinNodeHardware === "function" ? pinNodeHardware(n) : n);
// Input pin nodes set to I/O "Simulated" (Properties): the PC gives their values.
// (Older flows' hardware input nodes count too when they are set to Simulated.)
const emuSimulated = (n) => n.config?.io === "sim";
// Input pins the PC can drive: digital inputs and ADC. A real pin is read as wired until
// a control here sets a value, and again after REAL; a Simulated one is never read.
function emuInputPins() {
  const pins = new Map();
  for (const raw of chipFlow().nodes) {
    const n = emuHardware(raw);
    const role = catalog[n.type]?.pin;
    if (role === "in" || role === "adc")
      pins.set(n.config.pin, {
        role,
        // Pressing a pull-up button pulls the pin LOW, so LOW is its "active" level.
        active: role === "in" && n.config.pull === "pullup" ? 0 : 1,
      });
  }
  return pins;
}
async function startEmulation() {
  if (!emuLinked())
    throw Error(
      "Connect the board first: its serial port, or Connect LAN (Device panel), then start again.",
    );
  if (chipLast && !chipLast.emu)
    throw Error(
      "The firmware on this board has no test channel (a release build, or older). Upload a Debug build, then start again.",
    );
  await api("runtime/stop", {}).catch(() => {}); // the PC simulator would compete
  emuInputs.clear();
  emuLevels.clear();
  emuDevices.clear();
  emuPulsing.clear();
  for (const [pin, info] of emuInputPins())
    emuInputs.set(pin, { ...info, value: null });
  await emuSend("emu off"); // start from the real pins
  await emuSend("sim on"); // node reports on (older firmware: the line above did it)
  emuActive = true;
  // Over the LAN the node reports are fetched (USB serial sends them by itself).
  if (typeof lanTraces === "function") lanTraces(true);
  document.body.classList.add("emulating");
  resetTestDevices();
  showEmuPins();
  render(); // the boxes get their emulation controls
  $("runtimeStatus").textContent = serialConnected()
    ? "Real board · PC inputs over USB"
    : `Real board · PC inputs over the LAN (${lanHost})`;
  $("connectionDot").style.background = "#c08a3e";
  toast(
    chipLast
      ? "Emulation started (yellow boxes): use PUSH or the OFF / ON switch on Input pin boxes, the slider on analog inputs and PC values on input devices; outputs show what the real board does."
      : "Emulation started. Waiting for the board's status: if inputs do not react, upload a Debug build with “PC input emulation” ticked.",
  );
}
async function stopEmulation() {
  if (!emuActive) return;
  emuActive = false;
  if (typeof lanTraces === "function") lanTraces(false);
  emuInputs.clear();
  emuLevels.clear();
  emuDevices.clear();
  emuPulsing.clear();
  document.body.classList.remove("emulating");
  nodeValues.clear();
  showSimPins(null);
  render();
  updatePinLeds();
  $("runtimeStatus").textContent = "Runtime idle";
  $("connectionDot").style.background = "#a5b0a4";
  if (emuLinked()) await emuSend("emu off").catch(() => {});
  if (typeof syncSerialLinkSoon === "function") syncSerialLinkSoon(); // another chip on screen by now
}
// The board restarted during emulation (its uptime went back): a reset forgets that
// the IDE listens (node reports on USB serial) and the PC's input values. Send them
// again, or the outputs on screen freeze.
async function emuBoardRestarted() {
  if (!emuActive || !emuLinked()) return;
  await emuSend("emu").catch(() => {});
  for (const [pin, info] of emuInputs)
    if (info.value !== null && info.value !== undefined)
      await emuSend(`emu ${pin} ${info.value}`).catch(() => {});
  for (const [id, value] of emuDevices)
    if (value !== null) await emuSend(`emu node ${id} ${value}`).catch(() => {});
}
// The board was restarted from here (⟲ Reboot, Reset board) during ▶ Start real: it goes
// on by itself. The board is asked for its node reports again as soon as it listens
// (every 0.15 s: a flow's first pulses come right after the start),
// then gets the PC's input values. True when it answered.
let emuResuming = 0;
async function emuResume(ms = 15000) {
  if (!emuActive) return false;
  const run = ++emuResuming; // a second reset meanwhile: only the latest goes on
  emuLevels.clear();
  emuPulsing.clear();
  nodeValues.clear();
  updatePinLeds();
  $("runtimeStatus").textContent = "Real board · restarting…";
  const end = Date.now() + ms;
  let heard = false;
  while (!heard && emuActive && run === emuResuming && Date.now() < end) {
    const reply = waitForSerial(/sim on: node reports on/, 150);
    // The empty line first ends whatever half a line the starting board caught.
    const sent = await emuSend("\nsim on").then((r) => r ?? "", () => null);
    heard = (await reply) || /sim on: node reports on/.test(String(sent ?? "")); // the LAN answers directly
  }
  if (!emuActive || run !== emuResuming) return false;
  if (heard) await emuBoardRestarted();
  $("runtimeStatus").textContent = heard
    ? serialConnected() ? "Real board · PC inputs over USB" : `Real board · PC inputs over the LAN (${lanHost})`
    : "Real board · no answer after the restart: press ▶ Start real";
  return heard;
}
async function emuSet(pin, value) {
  const info = emuInputs.get(pin);
  await emuSend(`emu ${pin} ${value === null ? "off" : value}`);
  if (info) info.value = value;
  // A digital input the PC drives shows that level at once (the board reports it too).
  if (info?.role === "in" && value !== null) emuLevels.set(pin, value ? 1 : 0);
  showEmuPins();
  updatePinLeds();
  updateEmuControls();
}
// An input device's value from the PC (null: read the real sensor again).
async function emuDevice(id, value) {
  await emuSend(`emu node ${id} ${value === null ? "off" : value}`);
  emuDevices.set(id, value);
  updateEmuControls();
}
// ── Controls on the boxes while emulating (called by render() in app.js) ──
const EMU_GPIO_INPUTS = new Set(["digital-read", "gpio-watch"]);
const EMU_SAMPLES = {
  temp: "21.5",
  volt: "1.65",
  scope: "1.65",
  gyro: '{"pitch":10,"roll":-5}',
};
function emuControls(n, e) {
  // Every input has them: a real pin works as wired until one is used.
  if (!emuActive) return;
  const real = (cls, key, id, release) => {
    const b = el("button", "emu-real " + cls, "REAL");
    b.dataset[key] = id;
    b.title = "Use the real pin or sensor again";
    b.onclick = (event) => {
      event.stopPropagation();
      attempt(release)();
    };
    return b;
  };
  const pin = Number(n.config.pin);
  const info = emuInputs.get(pin);
  if (EMU_GPIO_INPUTS.has(n.type) && info) {
    const box = el("div", "sim-controls emu-controls");
    const push = el("button", "test-push", "PUSH");
    push.title = `Hold to press: GPIO ${pin} reads ${info.active ? "HIGH" : "LOW"} on the board while held`;
    push.onpointerdown = (event) => {
      event.stopPropagation();
      push.classList.add("down");
      attempt(() => emuSet(pin, info.active))();
      document.addEventListener(
        "pointerup",
        () => {
          push.classList.remove("down");
          attempt(() => emuSet(pin, 1 - info.active))();
        },
        { once: true },
      );
    };
    const toggle = el("button", "test-toggle emu-switch");
    toggle.dataset.pin = pin;
    toggle.title = `Switch: ON = GPIO ${pin} ${info.active ? "HIGH" : "LOW"} (pressed), OFF = released`;
    toggle.onclick = (event) => {
      event.stopPropagation();
      const now = emuInputs.get(pin);
      attempt(() =>
        emuSet(pin, now.value === now.active ? 1 - now.active : now.active),
      )();
    };
    box.append(push, toggle);
    // (I/O Simulated: no real pin to go back to)
    if (!emuSimulated(n)) box.append(real("emu-pin-real", "pin", pin, () => emuSet(pin, null)));
    e.append(box);
  } else if (n.type === "analog-in" && info) {
    const max =
      boards.find((b) => b.id === $("board").value)?.family === "esp8266"
        ? 1023
        : 4095;
    const box = el("div", "sim-controls emu-controls");
    const slider = Object.assign(el("input", "emu-slider"), {
      type: "range",
      min: 0,
      max,
      value: info.value ?? 0,
    });
    slider.dataset.pin = pin;
    slider.setAttribute("aria-label", `PC value for analog pin ${pin}`);
    slider.onpointerdown = (event) => event.stopPropagation();
    slider.onchange = attempt(() => emuSet(pin, Number(slider.value)));
    box.append(slider);
    if (!emuSimulated(n)) box.append(real("emu-pin-real", "pin", pin, () => emuSet(pin, null)));
    e.append(box);
  } else if (n.type === "input-device" && n.config.device !== "camera") {
    const box = el("div", "sim-controls emu-controls emu-device");
    const field = Object.assign(el("input", "emu-value"), {
      placeholder: EMU_SAMPLES[n.config.device] || "value",
      value: emuDevices.get(n.id) ?? "",
    });
    field.dataset.node = n.id;
    field.setAttribute("aria-label", `Value the PC sends for ${n.label}`);
    field.title = "Type a value and press Enter (or PC); the board's node sends it at its interval.";
    const send = () => {
      const v = field.value.trim();
      if (v) attempt(() => emuDevice(n.id, v))();
    };
    field.onpointerdown = (event) => event.stopPropagation();
    field.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Enter") send();
    };
    const pc = el("button", "test-toggle", "PC");
    pc.onclick = (event) => {
      event.stopPropagation();
      send();
    };
    box.append(field, pc);
    if (!emuSimulated(n)) box.append(real("emu-node-real", "node", n.id, () => emuDevice(n.id, null)));
    e.append(box);
  }
}
// Keeps the box controls in step with the emulated pins and devices.
function updateEmuControls() {
  for (const t of document.querySelectorAll(".emu-switch")) {
    const info = emuInputs.get(Number(t.dataset.pin));
    const on = !!info && info.value === info.active;
    t.textContent = on ? "ON" : "OFF";
    t.classList.toggle("on", on);
    t.setAttribute("aria-pressed", String(on));
  }
  for (const r of document.querySelectorAll(".emu-pin-real")) {
    const info = emuInputs.get(Number(r.dataset.pin));
    r.classList.toggle("active", !info || info.value === null);
  }
  for (const r of document.querySelectorAll(".emu-node-real"))
    r.classList.toggle("active", !emuDevices.get(r.dataset.node));
}
// Inject ▶, Switch and Push button: in emulation they fire on the board through the
// test terminal's "send <node> <payload>"; otherwise through the runtime (simulator or
// MQTT). With nothing running on the PC but a board linked (USB or the LAN, e.g. just
// after an upload), they fire on the board; with no board either, a clear message
// instead of the server's "Start the runtime first".
async function triggerNode(id, payload) {
  if (emuActive) return emuSend(`send ${id} ${payload}`);
  try {
    return await api("runtime/inject", payload === undefined ? { id } : { id, payload });
  } catch (e) {
    if (!/Start the runtime first/.test(e.message)) throw e;
    if (emuLinked()) {
      const n = flow.nodes.find((m) => m.id === id);
      await emuSend(`send ${id} ${payload ?? n?.config?.payload ?? "1"}`);
      toast("Nothing runs on this PC, so this went to the board (Debug build). ▶ Start real also shows what the board does.");
      return;
    }
    throw Error(
      "Nothing is running yet: press ▶ Simulate to run the flow on this PC, or connect the board and press ▶ Start real, then click ▶ again.",
    );
  }
}
function showEmuPins() {
  const strip = $("simPins");
  strip.hidden = !emuActive;
  if (!emuActive) return;
  strip.replaceChildren(el("span", "sim-title", "PC INPUTS · REAL BOARD"));
  if (!emuInputs.size)
    strip.append(
      el(
        "span",
        "muted",
        "This flow has no input pins. Switch and Push button boxes still fire on the board.",
      ),
    );
  for (const [pin, info] of [...emuInputs].sort((a, b) => a[0] - b[0])) {
    const chip = el("div", "sim-pin emu " + info.role);
    const real = info.value === null;
    if (info.role === "in") {
      const next = real ? info.active : info.value ? 0 : 1;
      const toggle = button(
        `GPIO ${pin} · ${real ? "real pin" : info.value ? "HIGH" : "LOW"}`,
        attempt(() => emuSet(pin, next)),
      );
      toggle.title = real
        ? `Reading the real pin. Click to drive it ${next ? "HIGH" : "LOW"} from the PC.`
        : "Click to flip the emulated level";
      toggle.setAttribute("aria-pressed", String(!real && !!info.value));
      chip.append(toggle);
    } else {
      const max =
        boards.find((b) => b.id === $("board").value)?.family === "esp8266"
          ? 1023
          : 4095; // ESP32 boards read 12 bits
      const slider = el("input");
      Object.assign(slider, {
        type: "range",
        min: 0,
        max,
        value: info.value ?? 0,
      });
      slider.setAttribute(
        "aria-label",
        `Emulated analog value for GPIO ${pin}`,
      );
      const out = el("span", "", real ? "real" : String(info.value));
      slider.oninput = () => (out.textContent = slider.value);
      slider.onchange = attempt(() => emuSet(pin, Number(slider.value)));
      chip.append(el("span", "", `ADC ${pin}`), slider, out);
    }
    if (!real) {
      const release = button(
        "real",
        attempt(() => emuSet(pin, null)),
        "emu-real",
      );
      release.title = "Stop emulating: read the real pin again";
      chip.append(release);
    }
    strip.append(chip);
  }
}
// A node report from the board: flash the node and follow pins and scopes.
function emuTrace(id, value) {
  const n = flow.nodes.find((n) => n.id === id);
  if (!n) return;
  const box = $("node-" + id);
  if (box && !consolePaused) {
    box.classList.add("flash");
    setTimeout(() => box.classList.remove("flash"), 250);
  }
  const v = String(value);
  if (typeof autoKeep === "function") autoKeep(0, id, v); // autorun.js
  // The value each box handled on the board (servo angle, display text…).
  nodeValues.set(id, v.slice(0, 60));
  if (typeof ioValue === "function") ioValue(id, v); // iopanel.js
  if (typeof servoValue === "function") servoValue(id, v); // the servo arm follows
  const shown = box?.querySelector?.(".node-value");
  if (shown) shown.textContent = nodeValues.get(id);
  const off = /^\s*(?:\{[a-z]+\}\s*)*(off|false|no|[-+]?(0+\.?0*|\.0+)(e[-+]?\d+)?)\s*$/i.test(v); // as lib/statusfw.js isOff()
  const c = n.config;
  if (n.type === "digital-write") emuLevels.set(c.pin, off ? 0 : 1);
  else if (n.type === "gpio-watch" || n.type === "digital-read")
    emuLevels.set(c.pin, off ? 0 : 1);
  else if (n.type === "pwm-write" && Number.isFinite(Number(v)))
    emuLevels.set(c.pin, Math.max(0, Math.min(255, Math.trunc(Number(v)))));
  else if (n.type === "pulse" && (v === "1" || v === "0")) {
    emuLevels.set(c.pin, c.active === "low" ? 1 - Number(v) : Number(v));
    if (v === "1") emuPulsing.add(c.pin);
    else emuPulsing.delete(c.pin);
  }
  else if (n.type === "test-scope") scopeSample(id, v);
  // A Screen (simulation only: the board has none) shows on the PC what reaches it
  // on the board, as in the simulator.
  else if (n.type === "test-screen" && typeof screenEvent === "function") screenEvent(id, v);
  // A Debug node on the real board: its message in the Debug console, as in the
  // simulator (it came over USB serial, or the LAN, in the node reports).
  if ((n.type === "debug" || n.type === "terminal-out") && typeof log === "function")
    log({ kind: "debug", node: id, message: `${n.label || "Debug"} (board)`, payload: v, time: new Date().toISOString() });
  if (emuActive) updatePinLeds();
}
// ── Start Real Simulation: check the board, then start PC input emulation ──
// Serial text seen after the chip-status parser (app.js log) — for reply checks.
const serialWaiters = new Set();
function emuSerialText(text) {
  for (const w of serialWaiters) {
    w.seen = (w.seen + text).slice(-2048);
    if (w.pattern.test(w.seen)) w.done(true);
  }
}
function waitForSerial(pattern, ms) {
  return new Promise((resolve) => {
    const w = { pattern, seen: "" };
    const timer = setTimeout(() => w.done(false), ms);
    w.done = (ok) => {
      clearTimeout(timer);
      serialWaiters.delete(w);
      resolve(ok);
    };
    serialWaiters.add(w);
  });
}
// Asks "mf?" until a fresh status report arrives (chipLast is set by panels.js).
async function handshake(tries = 3, ms = 1500) {
  const since = Date.now();
  // Over the LAN: the board's GET /mf (panels.js).
  if (!serialConnected() && emuLan()) {
    for (let i = 0; i < tries; i++)
      try {
        chipStatusIn(await (await lanFetch("/mf", {}, ms * 2)).json());
        return chipLast;
      } catch {}
    return null;
  }
  for (let i = 0; i < tries; i++) {
    await emuSend("mf?").catch(() => {});
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (chipLast && chipLast.at >= since) return chipLast;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  return null;
}
async function realSimulation(connecting) {
  const list = el("div", "verify-list");
  const note = el("p", "muted", "Checking the board before starting…");
  const actions = el("div", "step-row");
  const box = el("div");
  box.append(note, list, actions);
  modal("Start Real Simulation", box);
  const step = (name) => {
    const row = list.appendChild(el("div", "verify-step"));
    const set = (ok, detail) => {
      row.className =
        "verify-step " + (ok === null ? "skip" : ok ? "pass" : "fail");
      row.replaceChildren(
        el("b", "", `${ok === null ? "–" : ok ? "✓" : "✗"} ${name}`),
        el("span", "", detail),
      );
      return ok !== false;
    };
    set(null, "checking…");
    return set;
  };
  // Marks a step failed and stops: the note says what to do, with a retry button.
  const stop = (set, detail) => {
    set(false, detail);
    note.textContent = "Not started. Fix the ✗ step, then check again.";
    note.className = "bad";
    actions.replaceChildren(
      button(
        "↻ Check again",
        () =>
          realSimulation(
            emuLinked() ? null : $("serialConnect").onclick(),
          ),
        "primary",
      ),
      button("🔍 Test serial port", () => serialPortTest()),
    );
    return false;
  };
  await stopEmulation();
  await connecting;
  // Over the LAN (Connect LAN, no USB serial): no port or baud rate to check.
  const lan = !serialConnected() && emuLan();
  if (lan) step("Board on the LAN")(true, `http://${lanHost}/`);
  else {
    // 1. Serial port
    const port = step("Serial port connected");
    const where =
      $("serialTransport").value === "browser"
        ? "Web Serial"
        : `Local serial ${$("serialPort").value.trim() || "(no port chosen)"}`;
    if (!serialConnected())
      return stop(
        port,
        `${where}: not connected. Choose the board's port in the Device panel (↻ lists ports) and connect, or use Connect LAN.`,
      );
    port(true, where);
    // 2. Baud rate
    const baud = step("Baud rate");
    if ($("baudRate").value !== "115200")
      return stop(
        baud,
        `${$("baudRate").value} baud: Microflow firmware talks at 115200. Set Baud rate to 115200 and check again.`,
      );
    baud(true, "115200");
  }
  // 3. Handshake
  const hello = step("Device answers (handshake)");
  const status = await handshake();
  if (!status)
    return stop(
      hello,
      lan
        ? `No answer from http://${lanHost}/mf. Is the board on and on the same network, running a Debug build with its web server?`
        : chipParser.garbled()
        ? "Unreadable data: wrong baud rate or the chip is crash-looping. Try Auto-detect baud or reset the board."
        : "No answer to mf?. Is this the board's port, is it powered, and does it run a Microflow Debug build? Try resetting the board.",
    );
  hello(true, `device ${status.id} · build ${status.build}`);
  // 4. Emulation support
  const emu = step("Firmware has the PC test channel");
  if (!status.emu)
    return stop(
      emu,
      "This firmware has no test channel: it is a release build, or older. Upload a Debug build, then check again.",
    );
  emu(true, "debug build");
  // 5. Same flow as on screen (a warning only: the board may run an older build)
  const same = step("Board runs this flow");
  try {
    const { build } = await api("firmware", {
      flow: chipFlow(),
      settings: { ...settings(), emulate: true },
    });
    same(
      build === status.build ? true : null,
      build === status.build
        ? `build ${build}`
        : `board has build ${status.build}, this flow builds ${build}. Inputs follow the flow on the board; upload to test the flow on screen.`,
    );
  } catch (e) {
    same(null, `could not compare builds: ${e.message}`);
  }
  // 6. Command round trip over the same port
  const cmd = step("Commands reach the board");
  if (lan) {
    const answer = await lanCommand("emu").catch((e) => "");
    if (!/^emu[: ]/.test(answer))
      return stop(cmd, `The board answered /mf but not the emu command over the LAN${answer ? ` ("${answer.slice(0, 60)}")` : ""}. Check again.`);
  } else {
    const reply = waitForSerial(/» emu[: ]/, 2500);
    await emuSend("emu").catch(() => {});
    if (!(await reply))
      return stop(
        cmd,
        "The board answered mf? but not the emu command. Close other programs using the port and check again.",
      );
  }
  cmd(true, "emu command answered");
  // 7. Start
  const start = step("Running on the board");
  try {
    $("runtimeMode").value = "emulate";
    saveSettings();
    await startEmulation();
  } catch (e) {
    return stop(start, e.message);
  }
  const simulated = chipFlow().nodes.filter((n) => n.config?.io === "sim").length;
  start(
    true,
    simulated
      ? `${simulated} pin node${simulated > 1 ? "s" : ""} set to I/O Simulated: use the buttons on ${simulated > 1 ? "them" : "it"}`
      : "simulation on: inputs read their real pins until you use a control on a node",
  );
  note.textContent =
    "Running on the board with the simulation on: outputs are real; an input takes the PC's value once you use its control (REAL gives it back). ■ Stop switches the simulation off.";
  note.className = "";
  actions.replaceChildren(button("Close", () => $("modal").close(), "primary"));
  return true;
}
