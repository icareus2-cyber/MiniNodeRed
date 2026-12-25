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
    if (n?.type === "debug") return at;
    if (n && !/^(mqtt|ble)-/.test(n.type)) todo.push(...flow.edges.filter((e) => e.from === at).map((e) => e.to));
  }
  return null;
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
    } else if (/^(mqtt|ble)-in$/.test(raw.type)) m.receives.push({ ...row, ...link(raw) });
    else if (n.type === "gpio-watch" || n.type === "digital-read")
      m.inputs.push({ ...row, kind: "button", pin, active: n.config.pull === "pullup" ? 0 : 1 });
    else if (n.type === "analog-in") m.inputs.push({ ...row, kind: "slider", pin });
    else if (n.type === "input-device" && n.config?.device !== "camera") m.inputs.push({ ...row, kind: "value", pin, device: n.config?.device });
    else if (n.type === "digital-write" || n.type === "pulse") m.outputs.push({ ...row, kind: "lamp", pin });
    else if (n.type === "rgb-write") m.outputs.push({ ...row, kind: "colour", pin, ...(/onboard RGB LED/.test(board?.notes?.[pin] || "") ? { own: true } : {}) });
    else if (n.type === "pwm-write" || n.type === "output-device") m.outputs.push({ ...row, kind: "value", pin });
  }
  return m;
}
// Off for an output (as lib/statusfw.js isOff()).
const ioOff = (v) => /^\s*(off|false|no|[-+]?(0+\.?0*|\.0+)(e[-+]?\d+)?)\s*$/i.test(String(v));
// The colour of an RGB LED's value for the lamp: "" when it is off or not a colour name.
function ioColour(v) {
  const t = String(v).trim().toLowerCase();
  if (!t || t === "off" || ioOff(t)) return "";
  const rgb = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(t);
  return rgb ? `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})` : /^(#?[0-9a-f]{6}|[a-z]+)$/.test(t) ? (/^[0-9a-f]{6}$/.test(t) ? "#" + t : t) : "";
}

// ── "With Simulate", the box beside ↥ Upload ──
// Ticked: the uploaded program leaves all pins to the PC (lib/iomodefw.js), so 🧪 Test board
// can work them, on any board and without a jumper. Not ticked: the finished program, with
// its real pins. In 🧪 Test board it starts ticked; in the editor as it was last.
let simulateBuild = null; // null: not chosen on this page yet
function simulateOn() {
  if ($("buildProfile").value === "release") return false;
  if (simulateBuild !== null) return simulateBuild;
  try {
    return PANE ? true : localStorage.getItem("mf.withSimulate") === "1";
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
const ioPanel = { box: null, sig: "", rows: new Map(), sent: new Map() }; // rows: node id → { show(value) }
const ioSim = () => typeof PANE !== "undefined" && PANE && paneIs === "sim";
// "sim" (simulated on this PC), "io" (Serial I/O mode), "real" (its own pins), "wait" (linked,
// no answer yet), "" (not connected).
const ioState = () => (ioSim() ? "sim" : !emuLinked() ? "" : !chipLast ? "wait" : chipLast.io ? "io" : "real");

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
async function ioCommand(text) {
  const wrong = ioMismatch();
  if (wrong) throw Error(`Not sent. ${wrong.text}`);
  if (!ioSim()) return emuSend(text);
  if (!text.startsWith("send ")) window.paneLine?.("cmd", "› " + text); // as typed in its terminal
  const r = await fetch("/sim/terminal?chip=" + PANE, { method: "POST", body: text });
  const reply = await r.text();
  if (!r.ok || /^error/.test(reply)) throw Error(reply.replace(/^\{"error":"(.*)"\}$/, "$1"));
}
async function ioPin(pin, value) {
  const wrong = ioMismatch();
  if (wrong) throw Error(`Not sent. ${wrong.text}`);
  if (ioSim()) await api("runtime/pin", { pin, value });
  else await emuSet(pin, value);
}
// A value a node handled (app.js log in the simulator, emulate.js emuTrace on the board).
function ioValue(id, value) {
  ioPanel.rows.get(id)?.show(String(value));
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
    ioPanel.box.append(ioPanel.mode, ioPanel.wrong, ioPanel.body);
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
      const row = el("div", "io-row");
      row.append(el("span", "io-from", `${r.protocol} ← ${ioTopic(r.to)}`), v, at);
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
      } else if (r.kind === "slider") {
        const s = Object.assign(el("input", "io-pin"), { type: "range", min: 0, max: selectedBoard()?.family === "esp8266" ? 1023 : 4095, value: 0 });
        s.setAttribute("aria-label", `${r.label}, GPIO ${r.pin}`);
        s.onchange = () => attempt(() => ioPin(r.pin, Number(s.value)))();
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
      row.append(...(r.kind === "value" ? [] : [lamp]), el("span", "io-name", r.label), v, gpio(r));
      g.append(row);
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
  const key = [state, live, jumper, prog?.state, prog?.text, !!wrong].join();
  if (key === ioPanel.shown) return;
  ioPanel.shown = key;
  ioPanel.box.dataset.mode = state || "none";
  const how = `To work all pins from here: tick With Simulate and ↥ Upload${jumper === null ? "" : `, or join GPIO ${jumper} and GND and ⟲ Reboot`}.`;
  const [name, text] = {
    sim: ["Simulated", "The program runs on this PC."],
    io: ["Serial I/O", "The program runs on the chip, communication is real, and all pins are worked from here (the board's own RGB LED still lights)."],
    real: ["Real pins", `The chip works its own pins. ${live ? "Inputs you use here take over from the pin until ■ Stop." : how}`],
    wait: ["Waiting for the board", "It has not answered yet. It answers once this program (Debug build) is uploaded to it."],
    "": ["Not connected", `Connect the terminal below, or upload first. ${how}`],
  }[state];
  ioPanel.mode.replaceChildren(el("b", "", name), el("span", "", text));
  ioPanel.mode.title = text;
  // Which program the board has.
  if (prog) ioPanel.mode.append(el("span", `io-prog io-prog-${prog.state}`, prog.state === "same" ? `✓ On the board: ${prog.text}` : `⚠ ${prog.text}`));
  for (const c of ioPanel.body.querySelectorAll(".io-act, .io-pin")) c.disabled = !!wrong || (c.classList.contains("io-pin") ? !live : !state);
  // In large letters: what is on screen, and what is on the board.
  ioPanel.wrong.hidden = !wrong;
  ioPanel.box.classList.toggle("wrong", !!wrong);
  if (!wrong) return;
  const named = (ex, name) => (ex ? `#${ex}` : `“${name || "no name"}”`);
  const screen = named(progWanted.ex, progWanted.name),
    has = chipLast?.prog ? named(chipLast.ex, chipLast.flow) : "a program without a name";
  const buttons = el("div", "io-wrong-do");
  const up = el("button", "primary", `↥ Upload ${wrong.state === "older" ? "this version" : screen} to the board`);
  up.onclick = () => (ioPanel.box.closest(".test-pane")?.querySelector(".tw-upload button.primary") || $("upload")).click();
  buttons.append(up);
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
if (typeof module !== "undefined") module.exports = { ioTakesText, ioModel, ioOff, ioColour };
