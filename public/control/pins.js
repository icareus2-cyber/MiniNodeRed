// The pin diagram of a machine panel (/control/pins.html?panel=<id>): the board with
// every assigned pin and what it is connected to, how one device is wired, and the same
// as a table. The wires light up with the machine (topic machine/io).
/* global api, Widgets */
(async () => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const svg = (tag, attrs = {}, ...children) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...children);
    return e;
  };
  const fail = (text, link) => {
    const p = el("p", "help", text + " ");
    if (link) p.append(link);
    $("main").replaceChildren(p);
  };
  const id = new URLSearchParams(location.search).get("panel");
  if (!id) return fail("No control panel chosen: open this page with the Pin diagram button of a machine panel.");
  $("back").href = "/controlpanel?panel=" + encodeURIComponent(id);
  $("print").onclick = () => print();

  let panel, info, board;
  try {
    panel = await api("control-panels/" + encodeURIComponent(id));
    if (!panel.demo) return fail("This panel has no machine: only the machine examples have assigned pins.");
    info = await api(`control-panels/machine/${encodeURIComponent(panel.demo)}?board=${encodeURIComponent(panel.io?.board || "")}`);
    board = (await api("catalog")).boards.find((b) => b.id === info.board);
  } catch (e) {
    const a = el("a", "", "Log in");
    a.href = "/login.html?next=" + encodeURIComponent(location.pathname + location.search);
    return fail(e.status === 403 ? "Log in to see this panel." : e.message, e.status === 403 ? a : null);
  }
  const pins = panel.io?.pins || info.defaults;
  const active = panel.io?.active || "high";
  const look = board.look || {};
  $("name").textContent = "Pin diagram · " + panel.name;
  $("sub").textContent = board.label;
  document.title = "Pin diagram · " + panel.name;

  // ── What is connected where ──
  const SHORT = { out: "OUTPUT", loop: "LOOPBACK", limit: "CONDITION" };
  const all = [];
  info.devices.forEach((d, i) => {
    for (const r of info.roles) all.push({ key: `${d.key}.${r.role}`, cls: r.role, tag: SHORT[r.role], name: d.label, live: `${{ out: "on", loop: "loop", limit: "limit" }[r.role]}.${i}` });
  });
  for (const s of info.sensors || []) all.push({ key: s.key + ".sensor", cls: "button-in", tag: "SENSOR", name: s.label });
  for (const b of info.buttons) all.push({ key: b.key + ".button", cls: "button-in", tag: "BUTTON", name: b.label });
  for (const l of info.lamps) all.push({ key: l.key + ".lamp", cls: "lamp", tag: "LAMP", name: l.label });
  const at = new Map();
  for (const c of all) if (Number.isInteger(pins[c.key])) at.set(pins[c.key], c);
  const missing = all.filter((c) => !Number.isInteger(pins[c.key]));
  const use = new Map(info.pins.map((p) => [p.gpio, p]));

  // ── The board ──
  let left = look.left, right = look.right;
  const real = !!left;
  if (!real) {
    const list = info.pins.filter((p) => p.use !== "no").map((p) => `${p.gpio}:${p.gpio}`);
    left = list.slice(0, Math.ceil(list.length / 2));
    right = [...list.slice(Math.ceil(list.length / 2)), "GND"];
  }
  function drawBoard() {
    const W = 1160, P = 31, BX = 440, BW = 280, TOP = 66;
    const rows = Math.max(left.length, right.length);
    const usbTop = look.usbAt === "top";
    const y0 = TOP + 92;
    const BH = 92 + rows * P + 52;
    const s = svg("svg", { viewBox: `0 0 ${W} ${TOP + BH + 46}`, role: "img", "aria-label": `Pins of the ${look.name || board.label} and what they are connected to` });
    const text = (x, y, t, a = {}) => svg("text", { x, y, "font-size": 13, fill: "#17302a", ...a }, t);
    const usbY = usbTop ? TOP - 16 : TOP + BH - 16;
    const ports = look.ports?.filter((p) => !/header/.test(p.via || "")) || [{ label: look.usb || "USB" }];
    s.append(svg("rect", { x: BX, y: TOP, width: BW, height: BH, rx: 14, fill: "#173a30" }));
    ports.forEach((p, i) => {
      const w = 64, gap = 30, x = BX + BW / 2 - (ports.length * w + (ports.length - 1) * gap) / 2 + i * (w + gap);
      s.append(svg("rect", { x, y: usbY, width: w, height: 32, rx: 6, fill: "#c7ccd0", stroke: "#868e96" }), text(x + w / 2, usbTop ? usbY - 6 : usbY + 47, p.label, { "text-anchor": "middle", "font-size": 12 }));
    });
    s.append(
      svg("rect", { x: BX + 62, y: TOP + 24, width: BW - 124, height: 58, rx: 6, fill: "#c7ccd0" }),
      text(BX + BW / 2, TOP + 50, look.chip || "ESP32", { "text-anchor": "middle", "font-size": 17, "font-weight": 700 }),
      text(BX + BW / 2, TOP + 69, look.module || board.family.toUpperCase(), { "text-anchor": "middle", "font-size": 11 }),
      text(BX, 24, look.name || board.label, { "font-size": 16, "font-weight": 700 }),
      text(W - 8, 24, usbTop ? "USB at the top" : "USB at the bottom", { "text-anchor": "end", fill: "#5d6a60" }),
    );
    const side = (list, isLeft) =>
      list.forEach((label, i) => {
        const m = /^(.*?):(\d+)$/.exec(label) || /^((\d+))$/.exec(label); // (a bare number: not usable)
        const mark = m ? m[1] : label;
        const gpio = m ? Number(m[2]) : null;
        const y = y0 + i * P + P / 2;
        const edge = isLeft ? BX : BX + BW;
        const dir = isLeft ? -1 : 1;
        const c = gpio === null ? null : at.get(gpio);
        const u = gpio === null ? null : use.get(gpio);
        const ground = /^GND$/i.test(mark);
        const g = svg("g", c ? { class: c.cls } : ground ? { class: "gnd" } : {});
        if (c?.live) g.dataset.live = c.live;
        g.append(svg("circle", { cx: edge - dir * 12, cy: y, r: 6, fill: c ? "#ffd43b" : ground ? "#111" : "#b9a65a", stroke: "#0d241d", opacity: c || ground ? 1 : 0.5 }));
        g.append(text(edge - dir * 25, y + 5, gpio !== null && mark !== String(gpio) ? `${mark} · GPIO ${gpio}` : mark, { "text-anchor": isLeft ? "start" : "end", fill: c || ground ? "#fff" : "#93aaa1", "font-weight": c ? 700 : 400 }));
        const X = (d) => edge + dir * d; // d from the board's edge
        if (c) {
          const box = [isLeft ? 8 : BX + BW + 60, 372];
          g.append(svg("path", { d: `M${X(-12)} ${y} H${X(60)}`, class: "wire" }));
          g.append(svg("rect", { x: box[0], y: y - 13, width: box[1], height: 26, rx: 6, class: "box" }));
          const tagX = isLeft ? box[0] + box[1] - 88 : box[0];
          g.append(svg("rect", { x: tagX, y: y - 13, width: 88, height: 26, rx: 6, class: "tag" }), svg("text", { x: tagX + 44, y: y + 4, class: "tagtext", "text-anchor": "middle" }, c.tag));
          const inner = isLeft ? tagX - 10 : tagX + 98;
          g.append(text(inner, y + 5, c.name + (u?.use === "careful" ? "  ⚠ with care" : u?.use === "input" ? "  + 10 kΩ to 3.3 V" : ""), { "text-anchor": isLeft ? "end" : "start", "font-weight": 600 }));
          if (c.live) g.append(svg("circle", { cx: isLeft ? box[0] + 14 : box[0] + box[1] - 14, cy: y, r: 6, class: "dot" }));
        } else if (ground) {
          g.append(svg("path", { d: `M${X(-12)} ${y} H${X(24)}`, class: "wire" }), text(X(30), y + 5, "GND: common wire of all contacts", { "text-anchor": isLeft ? "end" : "start", "font-size": 12 }));
        } else {
          const t = u ? { good: "free", input: "free, input only", careful: "with care", no: "do not use" }[u.use] : "";
          if (t) {
            const label = text(X(14), y + 4, t, { "text-anchor": isLeft ? "end" : "start", "font-size": 11, fill: u.use === "good" ? "#17643a" : u.use === "no" ? "#8d8482" : "#93600b" });
            label.append(svg("title", {}, `GPIO ${gpio}: ${u.why || "free to use"}`));
            g.append(label);
          }
        }
        s.append(g);
      });
    side(left, true);
    side(right, false);
    return s;
  }

  // ── How one device is wired ──
  function drawDevice() {
    const s = svg("svg", { viewBox: "0 0 1100 300", role: "img", "aria-label": "How one device is wired: output to a relay, loopback and condition contacts to GND" });
    const t = (x, y, v, a = {}) => svg("text", { x, y, "font-size": 14, fill: "#17302a", ...a }, v);
    const box = (x, y, w, h, title, sub, fill = "#f4f7f5") => {
      s.append(svg("rect", { x, y, width: w, height: h, rx: 8, fill, stroke: "#9aa79f" }), t(x + w / 2, y + h / 2 + (sub ? -2 : 5), title, { "text-anchor": "middle", "font-weight": 700 }));
      if (sub) s.append(t(x + w / 2, y + h / 2 + 17, sub, { "text-anchor": "middle", "font-size": 12, fill: "#5d6a60" }));
    };
    const wire = (cls, d) => s.append(svg("g", { class: cls }, svg("path", { d, class: "wire" })));
    s.append(svg("rect", { x: 10, y: 20, width: 190, height: 260, rx: 12, fill: "#173a30" }), t(105, 48, look.chip || "Board", { "text-anchor": "middle", fill: "#fff", "font-weight": 700, "font-size": 16 }));
    for (const [y, v] of [[90, "Output pin"], [150, "Loopback pin"], [210, "Condition pin"], [260, "GND"]]) s.append(t(188, y + 5, v, { "text-anchor": "end", fill: "#fff" }), svg("circle", { cx: 200, cy: y, r: 6, fill: "#ffd43b" }));
    box(400, 62, 190, 56, "Relay / driver", active === "low" ? "IN: switches on with LOW" : "IN: switches on with HIGH");
    box(790, 62, 200, 56, "Device", "motor, valve, heater …");
    wire("out", "M206 90 H400");
    wire("out", "M590 90 H790");
    s.append(t(690, 82, "its own power supply", { "text-anchor": "middle", "font-size": 12, fill: "#5d6a60" }));
    // A contact: the pin's wire, an open blade, then down to the common GND.
    const contact = (cls, y, title, sub, gx) => {
      wire(cls, `M206 ${y} H440`);
      s.append(svg("g", { class: cls }, svg("path", { d: `M440 ${y} L482 ${y - 18}`, class: "wire" }), svg("circle", { cx: 440, cy: y, r: 4, class: "tag" }), svg("circle", { cx: 488, cy: y, r: 4, class: "tag" })));
      wire("gnd", `M488 ${y} H${gx} V260`);
      s.append(t(620, y - 1, title, { "font-weight": 700 }), t(620, y + 17, sub, { "font-size": 12, fill: "#5d6a60" }));
    };
    contact("loop", 150, "Loopback contact", "spare contact of the relay or contactor: closed = it really is on", 600);
    contact("limit", 210, "Condition contact", "limit switch or sensor contact: closed = limit position reached", 540);
    wire("gnd", "M206 260 H600");
    s.append(t(220, 284, "Buttons: the same, a contact between the pin and GND.", { "font-size": 12, fill: "#5d6a60" }));
    return s;
  }

  // ── The table ──
  const pinText = (key) => (Number.isInteger(pins[key]) ? el("b", "", "GPIO " + pins[key]) : el("span", "none", "no pin"));
  const row = (...cells) => {
    const r = el("tr");
    for (const c of cells) {
      const d = el("td");
      d.append(c);
      r.append(d);
    }
    return r;
  };
  const table = (heads, rows) => {
    const tb = el("table"), h = el("tr");
    for (const x of heads) h.append(el("th", "", x));
    tb.append(h, ...rows);
    return tb;
  };
  const section = (title, ...content) => {
    const s = el("section");
    s.append(el("h2", "", title), ...content);
    return s;
  };
  const key = el("div", "key");
  for (const [cls, label] of [["out", "Output: switches the device on"], ["loop", "Loopback: it really is on"], ["limit", "Condition: at its limit"], ["button-in", info.sensors ? "Button or sensor" : "Button"], ["lamp", "Lamp"], ["gnd", "GND"]]) {
    const k = el("span", cls);
    k.append(el("i"), document.createTextNode(label));
    key.append(k);
  }
  const notes = [];
  if (!real) notes.push(el("p", "help warn", "⚠ Microflow has no drawing of this board: pins are in number order, not where they are on the board."));
  if (look.note) notes.push(el("p", "help", look.note));
  if (missing.length) notes.push(el("p", "help warn", `⚠ Without a pin: ${missing.map((c) => `${c.name} (${c.tag.toLowerCase()})`).join(", ")}.`));
  $("main").replaceChildren(
    section("Board and connections", key, drawBoard(), ...notes),
    section("How to wire each device", drawDevice(), ...(info.note ? [el("p", "help warn", "⚠ " + info.note)] : []), el("p", "help", "At most 3.3 V on an input pin. Outputs go to a relay module or driver, never directly to a motor. Lamps: through a relay, or an LED with a 330 Ω resistor. Have mains voltage wired by a qualified person. The emergency stop must be a hard-wired switch that cuts the power.")),
    section(
      "Pin list",
      table(["Device", "Output", "Loopback", "Condition", "Condition means"], info.devices.map((d) => row(d.label, pinText(d.key + ".out"), pinText(d.key + ".loop"), pinText(d.key + ".limit"), d.limit))),
      table([info.sensors ? "Sensors, buttons and lamps" : "Buttons and lamps", "Pin"], [...(info.sensors || []).map((s) => row(s.label, pinText(s.key + ".sensor"))), ...info.buttons.map((b) => row(b.label, pinText(b.key + ".button"))), ...info.lamps.map((l) => row(l.label, pinText(l.key + ".lamp")))]),
    ),
  );

  // ── Live ──
  if (!panel.device) return;
  const topic = Widgets.fullTopic("machine/io", panel.device);
  const live = new EventSource(`/api/control-panels/${encodeURIComponent(id)}/live`);
  const state = $("live");
  live.onmessage = (e) => {
    let ev, v;
    try {
      ev = JSON.parse(e.data);
      if (ev.kind === "value" && ev.topic === topic) v = JSON.parse(ev.payload);
    } catch {
      return;
    }
    if (ev.kind === "reload") return location.reload(); // saved with another board or broker
    if (ev.kind === "deleted") live.close();
    if (ev.kind === "broker") {
      state.hidden = false;
      state.textContent = ev.message;
      state.classList.toggle("ok", !!ev.connected);
      if (!ev.connected) v = {};
    }
    if (!v) return;
    for (const g of document.querySelectorAll("[data-live]")) {
      const [k, i] = g.dataset.live.split(".");
      g.classList.toggle("lit", String(v[k] ?? "")[i] === "1");
    }
  };
})();
