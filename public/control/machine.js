// The I/O pins of a machine panel (its `demo` is one of the machine examples), on the
// right of the page: the board, the pins of every device (output, loopback, condition),
// which pins can be used, and the program for that board (lib/machineio.js).
// Loaded before control.js, whose helpers it uses once a panel is open.
/* global $, state, el, select, dialog, api, attempt, toast, remember, markDirty, dirty, save, inspector, fit, W */
const Machine = {
  tab: "io", // io | props (Design mode)
  wide: innerWidth > 900, // shown in Run mode too
  info: new Map(), // "machine|board" → what the server knows about it
  asked: new Set(),
  is: () => !!state.panel?.demo,
  // Is the I/O list what the right side shows now?
  shown: () => Machine.is() && (state.mode === "edit" ? Machine.tab === "io" : Machine.wide),
  board: () => state.panel.io?.board || "esp32s3-n16r8",
  async load(board) {
    const key = `${state.panel.demo}|${board}`;
    if (!Machine.info.has(key))
      Machine.info.set(key, await api(`control-panels/machine/${encodeURIComponent(state.panel.demo)}?board=${encodeURIComponent(board)}`));
    return Machine.info.get(key);
  },
  // A panel saved before it had pins gets the suggested ones.
  io(info) {
    return state.panel.io || { board: info.board, active: "high", pins: { ...info.defaults } };
  },
  // Tabs and whether the right side shows; called whenever the page is drawn.
  frame() {
    const on = Machine.is();
    document.body.classList.toggle("machine", on && Machine.wide);
    const button = $("ioPins");
    button.hidden = !on || state.mode === "edit";
    button.setAttribute("aria-pressed", String(Machine.wide));
    $("pinDiagram").hidden = !on;
    const tabs = $("ioTabs");
    tabs.replaceChildren();
    if (!on || state.mode !== "edit") return;
    for (const [id, text] of [["io", "🔌 I/O pins"], ["props", "Properties"]]) {
      const b = el("button", "", text);
      b.type = "button";
      b.setAttribute("aria-pressed", String(Machine.tab === id));
      b.onclick = () => {
        Machine.tab = id;
        inspector();
      };
      tabs.append(b);
    }
  },
  toggle() {
    Machine.wide = !Machine.wide;
    inspector();
    fit();
  },
  change(fn, info) {
    remember();
    state.panel.io = structuredClone(Machine.io(info));
    fn(state.panel.io);
    markDirty();
    inspector();
  },
  // key → its name, for every pin of the machine.
  names(info) {
    const m = new Map();
    for (const d of info.devices) for (const r of info.roles) m.set(`${d.key}.${r.role}`, `${d.label}: ${r.label}`);
    for (const s of info.sensors || []) m.set(s.key + ".sensor", s.label);
    for (const b of info.buttons) m.set(b.key + ".button", b.label);
    for (const l of info.lamps) m.set(l.key + ".lamp", l.label);
    return m;
  },
  draw(box) {
    const key = `${state.panel.demo}|${Machine.board()}`;
    const info = Machine.info.get(key);
    if (!info) {
      box.replaceChildren(el("p", "help", "Loading the pins…"));
      const panel = state.panel;
      Machine.load(Machine.board()).then(
        () => state.panel?.demo === panel.demo && inspector(),
        (e) => box.replaceChildren(el("p", "help", e.message)),
      );
      return;
    }
    const side = box.parentElement;
    const scroll = side.scrollTop;
    const io = Machine.io(info);
    const names = Machine.names(info);
    const usedBy = new Map(Object.entries(io.pins).filter(([k, v]) => v !== null && names.has(k)).map(([k, v]) => [v, k]));
    const missing = [...names.keys()].filter((k) => !Number.isInteger(io.pins[k]));
    box.replaceChildren(el("h2", "", "I/O pins"));
    const boards = select(box, "Board (device to control)", info.board, Object.fromEntries(info.boards.map((b) => [b.id, b.label])));
    boards.id = "ioBoard";
    boards.onchange = attempt(async () => {
      const next = await Machine.load(boards.value);
      Machine.change((x) => Object.assign(x, { board: next.board, pins: { ...next.defaults } }), info);
      toast("Pins suggested for this board");
    });

    // Which pins can be used.
    box.append(el("h4", "", "Pins you can use"));
    const free = info.pins.filter((p) => p.use === "good" && !usedBy.has(p.gpio));
    const sum = el("p", "io-sum" + (missing.length ? " warn" : ""));
    sum.textContent = `${names.size - missing.length} of ${names.size} connected · ${free.length} free pin${free.length === 1 ? "" : "s"} left` + (missing.length ? ` · ⚠ ${missing.length} without a pin` : "");
    box.append(sum);
    const chips = el("div", "io-chips");
    for (const p of info.pins) {
      const by = usedBy.get(p.gpio);
      const c = el("span", "io-chip " + (by ? "used" : p.use), String(p.gpio));
      c.title = `GPIO ${p.gpio}: ` + [by ? "used by " + names.get(by) : { good: "free to use", input: "free, inputs only", careful: "usable with care", no: "do not use" }[p.use], p.why].filter(Boolean).join(" · ");
      chips.append(c);
    }
    box.append(chips);
    const key4 = el("div", "io-key");
    for (const [cls, text] of [["good", "free"], ["used", "in use"], ["input", "input only"], ["careful", "with care"], ["no", "do not use"]]) {
      if (cls !== "used" && !info.pins.some((p) => p.use === cls)) continue;
      const k = el("span");
      k.append(el("i", "io-chip " + cls), document.createTextNode(text));
      key4.append(k);
    }
    box.append(key4);
    const why = el("details", "io-why");
    why.append(el("summary", "", "Why not the others?"));
    for (const p of info.pins) if (p.why) why.append(el("div", "", `GPIO ${p.gpio}: ${p.why}`));
    if (why.childElementCount > 1) box.append(why);

    const pinSelect = (parent, key, label, dir) => {
      const row = el("label", "io-pin");
      row.append(el("span", "", label));
      const s = el("select");
      s.dataset.pin = key;
      s.append(Object.assign(el("option", "", "— no pin"), { value: "" }));
      const groups = [["Free pins", []], ["With care", []], ["Used (moves it here)", []]];
      for (const p of info.pins) {
        if (p.use === "no" || (p.use === "input" && dir === "out")) continue;
        const by = usedBy.get(p.gpio);
        const o = Object.assign(el("option", "", `GPIO ${p.gpio}` + (by && by !== key ? ` · ${names.get(by)}` : p.use === "careful" ? ` · ${p.why}` : p.use === "input" ? " · input only" : "")), { value: String(p.gpio) });
        groups[by && by !== key ? 2 : p.use === "careful" ? 1 : 0][1].push(o);
      }
      for (const [title, list] of groups) {
        if (!list.length) continue;
        const g = el("optgroup");
        g.label = title;
        g.append(...list);
        s.append(g);
      }
      const now = io.pins[key];
      s.value = Number.isInteger(now) ? String(now) : "";
      if (s.value === "") s.classList.add("none");
      s.onchange = () => {
        const pin = s.value === "" ? null : Number(s.value);
        const by = pin === null ? null : usedBy.get(pin);
        Machine.change((x) => {
          if (by && by !== key) x.pins[by] = null;
          x.pins[key] = pin;
        }, info);
        if (by && by !== key) toast(`GPIO ${pin} moved here: ${names.get(by)} has no pin now.`, true);
      };
      row.append(s);
      parent.append(row);
    };
    box.append(el("h4", "", "Devices"));
    if (info.note) box.append(el("p", "help", info.note));
    info.devices.forEach((d, i) => {
      const card = el("div", "io-card");
      const top = el("div", "io-top");
      top.append(el("b", "", d.label));
      for (const [k, text, tip] of [["on", "on", "The output is on"], ["loop", "confirmed", "The loopback input says it is on"], ["limit", "limit", "The condition input says it reached its limit"]]) {
        const l = el("i", "io-light", text);
        l.title = tip;
        l.dataset.live = `${k}.${i}`;
        top.append(l);
      }
      card.append(top, el("p", "help", "At limit = " + d.limit));
      for (const r of info.roles) pinSelect(card, `${d.key}.${r.role}`, r.label, r.dir);
      const lost = info.roles.filter((r) => !Number.isInteger(io.pins[`${d.key}.${r.role}`])).map((r) => r.role);
      if (lost.length) card.append(el("p", "io-warn", lost.includes("out") ? "⚠ No output pin: this device is not switched on." : `⚠ ${lost.includes("loop") && lost.includes("limit") ? "Loopback and condition are" : lost.includes("loop") ? "Loopback is" : "Condition is"} only simulated: not checked on the real machine.`));
      box.append(card);
    });
    const group = (title, list, role, dir) => {
      box.append(el("h4", "", title));
      const card = el("div", "io-card");
      for (const x of list) pinSelect(card, `${x.key}.${role}`, x.label, dir);
      box.append(card);
    };
    if (info.sensors) group("Sensors", info.sensors, "sensor", "in");
    group("Buttons on the machine", info.buttons, "button", "in");
    group("Lamps on the machine", info.lamps, "lamp", "out");

    box.append(el("h4", "", "Wiring"));
    const act = select(box, "Outputs switch on with", io.active, { high: "HIGH (3.3 V): most driver boards", low: "LOW (0 V): many relay modules" });
    act.onchange = () => Machine.change((x) => (x.active = act.value), info);
    box.append(
      el("p", "help", "Inputs: a contact between the pin and GND. Closed = loopback confirmed, at the limit, or button pressed. Never more than 3.3 V on a pin. Outputs: to a relay module or driver, never to a motor directly."),
      el("p", "help", "No loopback within 1 second, or no limit in time: all outputs go off and the machine waits for RESET. This is not an emergency stop: that must be a hard-wired switch."),
    );
    const buttons = el("div", "buttons");
    const b = (text, fn, cls = "") => {
      const x = el("button", cls, text);
      x.type = "button";
      x.onclick = attempt(fn);
      buttons.append(x);
    };
    b("Make the program", Machine.program, "primary");
    b("Pin diagram", Machine.diagram);
    b("Suggest pins", () => Machine.change((x) => (x.pins = { ...info.defaults }), info));
    box.append(buttons);
    side.scrollTop = scroll;
    Machine.live();
  },
  // The lights of the devices, from the topic machine/io.
  live(topic) {
    if (!Machine.shown()) return;
    const mine = W.fullTopic("machine/io", state.panel.device);
    if (topic && topic !== mine) return;
    let v = {};
    try {
      v = JSON.parse(state.live.get(mine)?.payload || "{}");
    } catch {}
    for (const l of $("inspector").querySelectorAll("[data-live]")) {
      const [k, i] = l.dataset.live.split(".");
      l.classList.toggle("lit", String(v[k] ?? "")[i] === "1");
    }
  },
  // The pin diagram (pins.html), in its own tab. It shows the panel as saved.
  // (A link: control.js has a function of its own called open.)
  async diagram() {
    if (dirty()) await save();
    const a = el("a");
    a.href = "/control/pins.html?panel=" + encodeURIComponent(state.panel.id);
    a.target = "microflow-pins";
    document.body.append(a);
    a.click();
    a.remove();
  },
  async program() {
    if (dirty()) await save();
    const p = state.panel;
    const { id } = await api(`control-panels/${encodeURIComponent(p.id)}/program`, {});
    await dialog("The program is ready", (form, done) => {
      const steps = el("ol");
      for (const t of [
        "Open it in the editor.",
        `In its Device panel: your WiFi, an MQTT broker and the Device ID “${p.device}”.`,
        "Upload it to the board with the machine's power off, and check the wiring.",
        "Here, in ⚙ Panel settings, enter the same broker. Until then the panel shows the simulated machine.",
      ])
        steps.append(el("li", "", t));
      const row = el("div", "buttons");
      const a = el("a", "button primary", "Open in the editor");
      a.href = "/?flow=" + encodeURIComponent(id);
      a.target = "_blank";
      const close = el("button", "", "Close");
      close.type = "button";
      close.onclick = () => done(null);
      row.append(a, close);
      form.append(steps, row);
    });
  },
};
