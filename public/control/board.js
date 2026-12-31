// The panel's own board: widgets connected to GPIO pins, worked over Bluetooth without
// writing a program. In Design: what a widget is connected to, the board, its program and
// source code (made by lib/panelpins.js). In Run: 🔵 Connect the board (boardlink.js).
// Loaded before control.js, whose helpers it uses once a panel is open; not in the
// Windows program of a panel.
/* global $, W, state, el, select, dialog, api, attempt, toast, remember, markDirty, dirty, save, render, refresh, addPoint, inspector, BoardLink, TwoPhones */
const PanelBoard = {
  link: null,
  held: new Map(), // buttons held now: widget id → let it go
  infos: new Map(), // board → its pins
  mine: () => !!state.panel?.chip && !state.panel.demo,
  onPin: (w) => PanelBoard.mine() && BoardLink.isSet(w),
  used: () => PanelBoard.mine() && BoardLink.pinned(state.panel).length > 0,
  // The widget whose pin gives this one its value: itself, or one that reads the same topic
  // (a gauge and a chart of one sensor).
  source(w) {
    const reads = (x) => W.TYPES[x.type].read === "value";
    if (!PanelBoard.used() || !reads(w)) return null;
    if (PanelBoard.onPin(w)) return w;
    const same = (x) => !!w.read?.topic && x.read?.topic === w.read.topic && (x.read.device || "") === (w.read.device || "");
    return state.panel.widgets.find((x) => x !== w && PanelBoard.onPin(x) && reads(x) && same(x)) || null;
  },
  // The place of its value in state.live ("" = not from the board: by MQTT).
  topic(w) {
    // On a linked phone a camera and a map without a board show the other phone (phones.js).
    if (TwoPhones.me && !w.read?.device && !state.panel.device && !state.panel.demo) {
      // A switch that no pin and no broker answers for: where it was put (panelphones.js).
      if (TwoPhones.latches(w)) return "board/" + w.id;
      if (w.type === "camera") return "phone/cam";
      if (w.type === "map") return "phone/gps";
    }
    const from = PanelBoard.source(w);
    if (from) return "board/" + from.id;
    return W.TYPES[w.type].read === "status" && PanelBoard.used() && !w.read?.device && !state.panel.broker?.url ? "board/status" : "";
  },
  // ── Run ──
  button(text = "", cls = "") {
    const b = $("bleBtn"), on = PanelBoard.used() && state.mode === "run" && TwoPhones.me?.as !== "away";
    b.hidden = !on;
    $("link").hidden = !!TwoPhones.me || (on && !state.panel.broker?.url); // (it is about the broker)
    if (PanelBoard.link?.wanted && !text) return;
    b.textContent = text || "🔵 Connect the board";
    b.className = "ble " + cls;
  },
  letGo() {
    for (const release of [...PanelBoard.held.values()]) release();
  },
  close() {
    const link = PanelBoard.link;
    PanelBoard.letGo();
    PanelBoard.link = null;
    link?.close();
  },
  put(topic, payload) {
    const time = Date.now();
    state.live.set(topic, { payload, time });
    for (const w of state.panel?.widgets || []) if (w.type === "chart") addPoint(w, topic, payload, time);
    refresh(topic);
  },
  async connect() {
    if (PanelBoard.link) {
      PanelBoard.close();
      PanelBoard.put("board/status", TwoPhones.here.board ? "online" : "offline");
      TwoPhones.boardIs(false);
      return PanelBoard.button();
    }
    if (dirty()) throw Error("Save the panel first.");
    const link = PanelBoard.make();
    PanelBoard.link = link;
    try {
      await link.choose();
    } catch (e) {
      if (PanelBoard.link === link) PanelBoard.link = null;
      PanelBoard.button();
      if (e?.name !== "NotFoundError") throw e; // (else: the list was closed)
    }
  },
  // The board of last time, when the browser allows it: no list, no press.
  async comeBack() {
    if (!PanelBoard.used() || PanelBoard.link) return !!PanelBoard.link;
    const link = (PanelBoard.link = PanelBoard.make());
    const found = await link.again_().catch(() => false);
    if (!found && PanelBoard.link === link) (PanelBoard.link = null), PanelBoard.button();
    return found;
  },
  make() {
    const link = new BoardLink.Link(state.panel.chip.key, {
      state(text, cls) {
        if (PanelBoard.link !== link) return;
        PanelBoard.button(cls === "ok" ? "🔵 Connected ✓" : cls === "confirm" ? "👆 Press Button 1 on the TTGO" : /looking/.test(text) ? "🔵 Looking for the board…" : link.wanted ? "🔵 Connecting…" : "", cls === "confirm" ? "bad" : cls);
        TwoPhones.pairing(cls === "confirm" ? "confirm" : cls === "ok" || !link.wanted ? "" : "looking");
        PanelBoard.put("board/status", cls === "ok" ? "online" : "offline");
        if (cls === "bad") PanelBoard.letGo();
        if (cls || !link.wanted) TwoPhones.boardIs(cls === "ok");
      },
      value: (id, text) => PanelBoard.link === link && (PanelBoard.put("board/" + id, text), TwoPhones.boardSays(id, text)),
      ready(version) {
        if (version !== BoardLink.versionOf(state.panel)) toast("Connected, but the board has an older program of this panel. In Design: make the program again and upload it.", true);
      },
      fail(text) {
        if (PanelBoard.link === link) PanelBoard.link = null;
        PanelBoard.button();
        toast(text, true);
      },
    });
    return link;
  },
  // By Bluetooth from here, or through the passive phone (phones.js).
  ready() {
    if (!PanelBoard.link?.ok && !TwoPhones.canReach()) throw Error(TwoPhones.why());
  },
  use(w, input) {
    PanelBoard.ready();
    if (!PanelBoard.link?.ok) return TwoPhones.send(w, input);
    const write = W.TYPES[w.type].write;
    if (write === "toggle") return PanelBoard.link.send(w.id, input.on ? "1" : "0");
    if (write === "press") return PanelBoard.link.send(w.id, input.down ? "1" : "0");
    const n = Number(input.value), { min, max } = BoardLink.range(w);
    if (!Number.isFinite(n) || n < min || n > max) throw Error(`Enter a number from ${min} to ${max}.`);
    return PanelBoard.link.send(w.id, String(n));
  },
  // ── Design ──
  // The pins of a board; null while they are fetched (the right side is drawn again then).
  info(id) {
    const all = PanelBoard.infos, key = id || "";
    if (!all.has(key)) {
      all.set(key, null);
      api("control-panels/pins" + (id ? "?board=" + encodeURIComponent(id) : ""))
        .then((x) => (all.set(key, x), all.set(x.board, x), inspector()))
        .catch((e) => (all.delete(key), toast(e.message, true)));
    }
    return all.get(key);
  },
  last(id) {
    try {
      if (id) localStorage.setItem("mf.panel.board", id);
      return localStorage.getItem("mf.panel.board") || "";
    } catch {
      return "";
    }
  },
  board: () => state.panel.chip?.board || PanelBoard.last(),
  // The part of the properties of a widget.
  widget(box, w, change) {
    const p = state.panel, kinds = p.demo ? [] : BoardLink.kindsFor(w.type), KINDS = BoardLink.KINDS;
    if (!kinds.length) return;
    const info = PanelBoard.info(PanelBoard.board());
    box.append(el("h4", "", "🔌 Connected to"));
    if (!info) return void box.append(el("p", "help", "…"));
    const pin = w.pin || {};
    const what = select(box, `On the board (${info.boards.find((b) => b.id === info.board)?.label})`, pin.kind || "", { "": "Nothing (or by MQTT, below)", ...Object.fromEntries(kinds.map((k) => [k, KINDS[k].label])) });
    what.onchange = change((i) => {
      if (!i.value) return void delete w.pin;
      p.chip ||= { board: info.board };
      w.pin = i.value === "alloff" ? { kind: "alloff" } : { kind: i.value, gpio: pin.gpio ?? null, active: i.value === "in" ? "low" : "high" };
    });
    if (!pin.kind || pin.kind === "alloff") return;
    const k = KINDS[pin.kind];
    const taken = new Map(BoardLink.pinned(p).filter((x) => x !== w).map((x) => [x.pin.gpio, x.label || W.TYPES[x.type].label]));
    const l = el("label", "", "Pin (GPIO)"), s = el("select");
    s.append(Object.assign(el("option", "", "Choose a pin…"), { value: "" }));
    for (const x of info.pins) {
      if (x.use === "no" || (k.dir === "adc" && !x.adc) || (x.use === "input" && k.dir !== "in" && k.dir !== "adc")) continue;
      const note = x.use === "careful" ? " ⚠" : x.use === "input" ? " (input only)" : "";
      s.append(Object.assign(el("option", "", `GPIO ${x.gpio}${note}${taken.has(x.gpio) ? " · used: " + taken.get(x.gpio) : ""}`), { value: x.gpio, disabled: taken.has(x.gpio), title: x.why }));
    }
    s.value = pin.gpio ?? "";
    s.onchange = change((i) => (w.pin.gpio = i.value === "" ? null : Number(i.value)));
    l.append(s);
    box.append(l);
    const why = info.pins.find((x) => x.gpio === pin.gpio)?.why;
    if (why && !(k.dir === "adc" && /input only/.test(why))) box.append(el("p", "help", "⚠ " + why));
    if (["in", "out", "hold", "pulse", "pwm"].includes(pin.kind)) {
      const a = pin.kind === "in"
        ? select(box, "On when the pin is", pin.active, { low: "connected to GND", high: "connected to 3.3 V" })
        : select(box, "The part switches on with", pin.active, { high: "HIGH (3.3 V): LED, most modules", low: "LOW (0 V): many relay modules" });
      a.onchange = change((i) => (w.pin.active = i.value));
    }
    if (k.scale) {
      const { min, max } = BoardLink.range(w);
      box.append(el("p", "help", k.dir === "adc" ? `0 V shows ${min}, 3.3 V shows ${max}.` : pin.kind === "servo" ? `${min} is 0°, ${max} is 180°.` : `${min} is off, ${max} is full.`));
    }
  },
  // The part of the panel itself (no widget chosen).
  panel(box) {
    const p = state.panel;
    if (p.demo) return;
    const info = PanelBoard.info(PanelBoard.board());
    box.append(el("h4", "", "🔌 Board and pins"));
    if (!info) return void box.append(el("p", "help", "…"));
    box.append(el("p", "help", "No program to write: choose the board and the pin of each widget, and Microflow makes the board's program. The phone then works the board by Bluetooth."));
    const s = select(box, "Board", info.board, Object.fromEntries(info.boards.map((b) => [b.id, b.label])));
    s.onchange = attempt(async () => {
      const next = await api("control-panels/pins?board=" + encodeURIComponent(s.value));
      remember();
      PanelBoard.last(next.board);
      PanelBoard.infos.set(next.board, next);
      p.chip = { ...p.chip, board: next.board };
      // Pins this board does not have are chosen again.
      const ok = new Set(next.pins.filter((x) => x.use !== "no").map((x) => x.gpio));
      for (const w of p.widgets) if (w.pin && w.pin.kind !== "alloff" && !ok.has(w.pin.gpio)) w.pin.gpio = null;
      render();
      markDirty();
    });
    const list = p.widgets.filter((w) => BoardLink.kindsFor(w.type).length);
    if (!list.length) return void box.append(el("p", "help", "Add a switch, a button, a lamp or a slider first."));
    const row = el("div", "buttons");
    const add = (text, fn, cls = "") => {
      const b = el("button", cls, text);
      b.type = "button";
      b.onclick = attempt(fn);
      row.append(b);
      return b;
    };
    add("✨ Choose the pins for me", () => {
      remember();
      p.chip ||= { board: info.board };
      const left = BoardLink.autoPins(p, info.pins);
      render();
      markDirty();
      toast(left.length ? `No free pin left for: ${left.join(", ")}` : "Done. Sensors and numbers you choose yourself: click one.");
    });
    const some = BoardLink.pinned(p).some((w) => w.pin.kind !== "alloff") && PanelBoard.mine();
    add("Make the program", PanelBoard.program, "primary").disabled = !some;
    add("Source code", PanelBoard.code).disabled = !some;
    const table = el("div", "pinlist");
    for (const w of list) {
      const set = BoardLink.isSet(w), b = el("button", set ? "" : "none");
      b.type = "button";
      b.append(el("span", "", w.label || W.TYPES[w.type].label), el("b", "", set ? (w.pin.kind === "alloff" ? "all off" : "GPIO " + w.pin.gpio) : w.pin ? "choose a pin" : "–"));
      b.onclick = () => ((state.selected = w.id), render());
      table.append(b);
    }
    box.append(row, table);
  },
  async program() {
    if (dirty()) await save();
    const { id } = await api(`control-panels/${encodeURIComponent(state.panel.id)}/program`, {});
    await dialog("The program is ready", (form, done) => {
      const steps = el("ol");
      for (const t of [
        "Open it in the editor. Nothing needs to be written there, and no WiFi is needed.",
        "Connect the board with its USB cable and press Upload.",
        "With the power off, wire the parts to the pins of the list.",
        "Open this panel in Chrome on the phone beside the board. Press ▶ Run, then 🔵 Connect the board, and choose the board in the list.",
      ])
        steps.append(el("li", "", t));
      const row = el("div", "buttons"), a = el("a", "button primary", "Open in the editor"), close = el("button", "", "Close");
      a.href = "/?flow=" + encodeURIComponent(id);
      a.target = "_blank";
      close.type = "button";
      close.onclick = () => done(null);
      row.append(a, close);
      form.append(steps, el("p", "help", "Changed a pin, a minimum or a maximum, or added a widget with a pin? Make the program again and upload it."), row);
    });
  },
  async code() {
    if (dirty()) await save();
    const x = await api(`control-panels/${encodeURIComponent(state.panel.id)}/source`);
    await dialog("Source code", (form, done) => {
      const pre = el("pre", "source", x.panel), row = el("div", "buttons");
      const b = (text, fn) => {
        const k = el("button", "", text);
        k.type = "button";
        k.onclick = attempt(() => fn(k));
        row.append(k);
      };
      let whole = false;
      b("Show the whole program", (k) => {
        whole = !whole;
        pre.textContent = whole ? x.source : x.panel;
        pre.scrollTop = 0;
        k.textContent = whole ? "Show only this panel's part" : "Show the whole program";
      });
      b("Copy", async () => (await navigator.clipboard.writeText(pre.textContent), toast("Copied")));
      b("Close", () => done(null));
      form.append(el("p", "help", "Made from the panel. To change it by hand: Make the program, and open it in the editor."), pre, row);
    });
  },
};
// The page is left while a button is held: it does not stay on.
document.addEventListener("visibilitychange", () => document.hidden && PanelBoard.letGo());
