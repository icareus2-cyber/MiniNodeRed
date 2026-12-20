// Control panel widgets: what each kind of box is (its properties, how it reads a board
// value and what it sends) and how it is drawn. Shared by the browser (control.js draws
// with it) and the server (lib/controlpanel.js checks panels against TYPES), so the
// drawing functions only build text (SVG / HTML), never touch the DOM.
//
// Values come from MQTT, on the board's own topics microflow/<device>/<topic> (a topic
// that starts with "/" is used as it is, without the leading "/"). A field such as
// "out.1" picks a value out of a JSON payload ("" = the whole payload).
//
// read:  "value" a board value · "status" the board's online/offline · "picture" a
//        camera picture (parts sent by cameraPublish) · null nothing.
// write: "toggle" on/off payloads · "press" press/release payloads · "value" a number
//        put into the payload template ({value}) · "send" one fixed payload · null.
(function (root) {
  const GROUPS = ["Controls", "Indicators", "Mimic", "Decoration"];
  const color = (key, label, def) => ({ key, label, type: "color", default: def });
  const num = (key, label, def, min = -1e9, max = 1e9) => ({ key, label, type: "number", default: def, min, max });
  const text = (key, label, def = "", max = 120) => ({ key, label, type: "text", default: def, max });
  const select = (key, label, def, options) => ({ key, label, type: "select", default: def, options });
  const bool = (key, label, def) => ({ key, label, type: "bool", default: def });
  const RANGE = [num("min", "Minimum", 0), num("max", "Maximum", 100), text("unit", "Unit", "", 12), num("decimals", "Decimals", 1, 0, 6)];
  const ONOFF = [color("onColor", "On colour", "#2f9e5b"), color("offColor", "Off colour", "#9aa5a0")];
  const TYPES = {
    // ── Controls ──
    switch: {
      group: "Controls", label: "Switch", icon: "⏻", w: 150, h: 70, read: "value", write: "toggle",
      help: "An on/off switch. It shows the board's real state (its read value) and sends the On or Off payload when clicked.",
      props: [...ONOFF],
    },
    button: {
      group: "Controls", label: "Push button", icon: "◉", w: 140, h: 60, read: null, write: "press",
      help: "Sends the Press payload while held down, and the Release payload (if any) when let go.",
      props: [color("color", "Colour", "#2f5d46")],
    },
    slider: {
      group: "Controls", label: "Slider", icon: "⎯", w: 260, h: 70, read: "value", write: "value",
      help: "Sets a number: the payload template with {value} replaced, sent when the slider is let go.",
      props: [...RANGE, num("step", "Step", 1, 0)],
    },
    setpoint: {
      group: "Controls", label: "Setpoint", icon: "⌨", w: 220, h: 70, read: "value", write: "value",
      help: "A number to type and send (Set), for example a temperature or a level to keep.",
      props: [...RANGE, num("step", "Step", 0.5, 0)],
    },
    // ── Indicators ──
    lamp: {
      group: "Indicators", label: "Lamp", icon: "●", w: 120, h: 70, read: "value", write: null,
      help: "A signal lamp: the On colour when the value is on (1, on, true, open, run or a number above 0).",
      props: [color("onColor", "On colour", "#2fbf5b"), color("offColor", "Off colour", "#c8d0cb"), text("onText", "Text when on", ""), text("offText", "Text when off", "")],
    },
    value: {
      group: "Indicators", label: "Value", icon: "123", w: 170, h: 80, read: "value", write: null,
      help: "Shows a number or text from the board.",
      props: [text("unit", "Unit", "", 12), num("decimals", "Decimals", 1, 0, 6), color("color", "Colour", "#17302a"), num("low", "Alarm below (blank: none)", null), num("high", "Alarm above (blank: none)", null)],
    },
    gauge: {
      group: "Indicators", label: "Gauge", icon: "◔", w: 180, h: 160, read: "value", write: null,
      help: "A dial from Minimum to Maximum. Warning and alarm levels colour the end of the scale.",
      props: [...RANGE, color("color", "Colour", "#2f9e5b"), num("warn", "Warning from (blank: none)", null), num("alarm", "Alarm from (blank: none)", null)],
    },
    bar: {
      group: "Indicators", label: "Bar", icon: "▮", w: 70, h: 200, read: "value", write: null,
      help: "A level bar, filled from Minimum to Maximum.",
      props: [...RANGE, color("color", "Colour", "#3c8dbc"), select("orient", "Direction", "v", { v: "Vertical", h: "Horizontal" })],
    },
    chart: {
      group: "Indicators", label: "Trend chart", icon: "📈", w: 380, h: 200, read: "value", write: null,
      help: "A line of the value over time, while the panel is open.",
      props: [num("span", "Time shown (s)", 120, 10, 86400), num("min", "Minimum (blank: automatic)", null), num("max", "Maximum (blank: automatic)", null), text("unit", "Unit", "", 12), color("color", "Colour", "#2f6db5")],
    },
    camera: {
      group: "Indicators", label: "Camera picture", icon: "📷", w: 340, h: 280, read: "picture", write: "send",
      help: "Shows the pictures a board sends with cameraPublish(\"<topic>\"). The 📷 button sends the payload set here (for example \"snap\") to ask for a new one.",
      props: [text("buttonText", "Button text (blank: no button)", "📷 Take a picture", 40)],
    },
    status: {
      group: "Indicators", label: "Board status", icon: "📶", w: 200, h: 44, read: "status", write: null,
      help: "Online or offline: the board's own retained status (microflow/<device>/status).",
      props: [],
    },
    map: {
      group: "Indicators", label: "Map", icon: "📍", w: 340, h: 260, read: "value", write: null,
      help: "Where something is: a position as JSON ({\"lat\":…,\"lon\":…}, e.g. a phone's GPS on phone/gps) or \"lat,lon\" text, on an OpenStreetMap map (needs the internet).",
      props: [num("zoom", "Zoom (3-19)", 16, 3, 19), text("latField", "Latitude field", "lat", 30), text("lonField", "Longitude field", "lon", 30), text("accField", "Accuracy field, m (blank: none)", "acc", 30), color("color", "Marker", "#d6336c")],
    },
    // ── Mimic symbols ──
    tank: {
      group: "Mimic", label: "Tank", icon: "🛢", w: 140, h: 200, read: "value", write: null,
      help: "A tank filled to the value, between Minimum (empty) and Maximum (full).",
      props: [...RANGE, color("color", "Liquid", "#3c8dbc"), num("low", "Low alarm (blank: none)", null), num("high", "High alarm (blank: none)", null)],
    },
    pump: {
      group: "Mimic", label: "Pump", icon: "⚙", w: 110, h: 110, read: "value", write: "toggle",
      help: "A pump: turns while on. With a write topic, a click switches it.",
      props: [...ONOFF],
    },
    valve: {
      group: "Mimic", label: "Valve", icon: "⧓", w: 100, h: 80, read: "value", write: "toggle",
      help: "A valve: green when open, red when closed. With a write topic, a click switches it.",
      props: [color("onColor", "Open colour", "#2f9e5b"), color("offColor", "Closed colour", "#c0392b")],
    },
    pipe: {
      group: "Mimic", label: "Pipe", icon: "═", w: 200, h: 40, read: "value", write: null,
      help: "A pipe. While its value is on, the flow moves along it. Corners join pipes at right angles.",
      props: [select("shape", "Shape", "h", { h: "Horizontal", v: "Vertical", ne: "Corner ┗", nw: "Corner ┛", se: "Corner ┏", sw: "Corner ┓" }), color("color", "Pipe", "#8a979c"), color("flowColor", "Flow", "#3c8dbc"), bool("reverse", "Flow the other way", false)],
    },
    motor: {
      group: "Mimic", label: "Motor", icon: "Ⓜ", w: 150, h: 100, read: "value", write: "toggle",
      help: "A motor: green and turning while on. With a write topic, a click switches it.",
      props: [...ONOFF],
    },
    fan: {
      group: "Mimic", label: "Fan", icon: "✣", w: 110, h: 110, read: "value", write: "toggle",
      help: "A fan: spins while on. With a write topic, a click switches it.",
      props: [...ONOFF],
    },
    heater: {
      group: "Mimic", label: "Heater", icon: "♨", w: 130, h: 90, read: "value", write: "toggle",
      help: "A heating element: glows while on. With a write topic, a click switches it.",
      props: [color("onColor", "On colour", "#e8590c"), color("offColor", "Off colour", "#9aa5a0")],
    },
    bulb: {
      group: "Mimic", label: "Light", icon: "💡", w: 90, h: 110, read: "value", write: "toggle",
      help: "A light bulb: lit while on. With a write topic, a click switches it.",
      props: [color("onColor", "Light colour", "#ffd43b")],
    },
    // ── Decoration ──
    text: {
      group: "Decoration", label: "Text", icon: "T", w: 240, h: 50, read: null, write: null,
      help: "A title or a note.",
      props: [text("text", "Text", "Text", 500), num("size", "Size", 22, 8, 120), color("color", "Colour", "#17302a"), bool("bold", "Bold", true), select("align", "Align", "left", { left: "Left", center: "Centre", right: "Right" })],
    },
    image: {
      group: "Decoration", label: "Picture", icon: "🖼", w: 240, h: 180, read: null, write: null,
      help: "A picture of your own (PNG, JPEG, WebP or GIF, up to 2 MB): a photo of the machine, a plan, a logo.",
      props: [{ key: "src", label: "Picture", type: "image", default: "" }, select("fit", "Fit", "contain", { contain: "Whole picture", cover: "Fill the box" })],
    },
    frame: {
      group: "Decoration", label: "Frame", icon: "▭", w: 320, h: 220, read: null, write: null,
      help: "A box with a title, to group widgets. It stays behind them.",
      props: [text("title", "Title", "Section", 80), color("color", "Border", "#9fb0a6"), color("fill", "Fill", "#ffffff"), num("opacity", "Fill opacity (0-1)", 0.6, 0, 1)],
    },
  };
  const ON_WORDS = new Set(["1", "on", "true", "yes", "open", "run", "running", "high"]);
  // A board value as on/off: 1, on, true, … or a number above 0.
  function isOn(v) {
    if (v === true) return true;
    if (v === false || v === null || v === undefined) return false;
    if (typeof v === "number") return v > 0;
    const s = String(v).trim().toLowerCase();
    if (ON_WORDS.has(s)) return true;
    const n = Number(s);
    return s !== "" && Number.isFinite(n) && n > 0;
  }
  // The value a widget reads from a payload: the whole text, or one field of its JSON
  // ("out.1", "temp", "a.b.c").
  function pick(payload, field) {
    if (!field) {
      const t = String(payload ?? "").trim();
      if (t.startsWith("{") || t.startsWith("[") || t.startsWith('"')) {
        try {
          const j = JSON.parse(t);
          return typeof j === "object" && j !== null ? JSON.stringify(j) : j;
        } catch {}
      }
      return payload;
    }
    let v;
    try {
      v = JSON.parse(payload);
    } catch {
      return undefined;
    }
    for (const k of String(field).split(".")) {
      if (v === null || typeof v !== "object") return undefined;
      v = v[Array.isArray(v) ? Number(k) : k];
    }
    return v;
  }
  const number = (v) => {
    if (typeof v === "boolean") return v ? 1 : 0;
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    return Number.isFinite(n) ? n : null;
  };
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = (v, decimals, unit) => {
    const n = number(v);
    const t = n === null ? (v === undefined || v === null || v === "" ? "–" : String(v)) : n.toFixed(Math.max(0, Math.min(6, decimals ?? 1)));
    return unit ? `${t} ${unit}` : t;
  };
  const frac = (v, min, max) => {
    const n = number(v);
    if (n === null || !(max > min)) return 0;
    return Math.max(0, Math.min(1, (n - min) / (max - min)));
  };
  const has = (n) => n !== null && n !== undefined && n !== "" && Number.isFinite(Number(n));
  // A position from a value: JSON with latitude / longitude fields, or "lat,lon" text.
  // { lat, lon, acc? } or null.
  function position(v, p = {}) {
    let o = v;
    if (typeof o === "string") {
      const t = o.trim();
      const m = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(t);
      if (m) o = { lat: Number(m[1]), lon: Number(m[2]) };
      else if (t.startsWith("{"))
        try {
          o = JSON.parse(t);
        } catch {
          return null;
        }
      else return null;
    }
    if (!o || typeof o !== "object") return null;
    const get = (f, ...alt) => [f, ...alt].map((k) => (k ? o[k] : undefined)).find((x) => x !== undefined);
    const lat = Number(get(p.latField || "lat", "lat", "latitude")), lon = Number(get(p.lonField || "lon", "lon", "lng", "longitude"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
    const acc = p.accField ? Number(o[p.accField]) : NaN;
    return Number.isFinite(acc) ? { lat, lon, acc } : { lat, lon };
  }
  // Properties with their defaults filled in.
  function propsOf(w) {
    const t = TYPES[w.type];
    const p = { ...(w.props || {}) };
    for (const d of t?.props || []) if (p[d.key] === undefined) p[d.key] = d.default;
    return p;
  }
  // A new widget of a kind, at x, y.
  function create(type, x, y, id) {
    const t = TYPES[type];
    const w = { id, type, x, y, w: t.w, h: t.h, label: type === "text" || type === "frame" || type === "image" ? "" : t.label, props: {} };
    for (const d of t.props) w.props[d.key] = d.default;
    if (t.read) w.read = { device: "", topic: t.read === "picture" ? "panel/cam" : t.read === "status" ? "" : type === "map" ? "gps" : "panel/value", field: "" };
    if (t.write === "toggle") w.write = { device: "", topic: "", on: "1", off: "0" };
    if (t.write === "press") w.write = { device: "", topic: "panel/button/set", press: "1", release: "0" };
    if (t.write === "value") w.write = { device: "", topic: "", payload: "{value}" };
    if (t.write === "send") w.write = { device: "", topic: "", payload: "snap" };
    return w;
  }
  // ── Drawing ── Each returns the inside of the widget's box (SVG or HTML text).
  // live: { value, on, online, pic, history: [[time ms, number], …], pending }.
  const label = (w, y = 0) =>
    w.label ? `<div class="w-label" style="top:${y}px">${esc(w.label)}</div>` : "";
  const svg = (body, vb = "0 0 100 100", extra = "") =>
    `<svg class="w-svg" viewBox="${vb}" preserveAspectRatio="xMidYMid meet" ${extra}>${body}</svg>`;
  const DRAW = {
    switch(w, p, l) {
      const on = l.on;
      return `<div class="w-switch${on ? " on" : ""}${l.pending ? " pending" : ""}" style="--on:${esc(p.onColor)};--off:${esc(p.offColor)}">
        <span class="knob"></span></div><div class="w-caption">${esc(w.label)}<b>${l.pending ? "…" : l.value === undefined ? "–" : on ? "ON" : "OFF"}</b></div>`;
    },
    button(w, p, l) {
      return `<button class="w-button${l.pending ? " down" : ""}" style="--c:${esc(p.color)}" type="button">${esc(w.label || "Press")}</button>`;
    },
    slider(w, p, l) {
      const v = number(l.value);
      return `${label(w)}<div class="w-slider"><input type="range" min="${esc(p.min)}" max="${esc(p.max)}" step="${esc(p.step || "any")}" value="${v ?? p.min}"><output>${esc(fmt(l.value, p.decimals, p.unit))}</output></div>`;
    },
    setpoint(w, p, l) {
      return `${label(w)}<form class="w-setpoint"><input type="number" min="${esc(p.min)}" max="${esc(p.max)}" step="${esc(p.step || "any")}" placeholder="${esc(fmt(l.value, p.decimals, ""))}"><span>${esc(p.unit)}</span><button type="submit">Set</button><small>now ${esc(fmt(l.value, p.decimals, p.unit))}</small></form>`;
    },
    lamp(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      const t = l.on ? p.onText : p.offText;
      return `<div class="w-lamp"><span class="led${l.on ? " on" : ""}" style="--c:${esc(c)}"></span><span>${esc(w.label)}${t ? `<b>${esc(t)}</b>` : ""}</span></div>`;
    },
    value(w, p, l) {
      const n = number(l.value);
      const alarm = n !== null && ((has(p.low) && n < Number(p.low)) || (has(p.high) && n > Number(p.high)));
      return `<div class="w-value${alarm ? " alarm" : ""}" style="--c:${esc(p.color)}"><small>${esc(w.label)}</small><b>${esc(fmt(l.value, p.decimals, p.unit))}</b></div>`;
    },
    gauge(w, p, l) {
      const f = frac(l.value, p.min, p.max);
      const a0 = -225, sweep = 270;
      const pt = (deg, r) => {
        const a = (deg * Math.PI) / 180;
        return `${(50 + r * Math.cos(a)).toFixed(2)},${(52 + r * Math.sin(a)).toFixed(2)}`;
      };
      const arc = (from, to, r) => `M${pt(a0 + sweep * from, r)} A${r},${r} 0 ${sweep * (to - from) > 180 ? 1 : 0} 1 ${pt(a0 + sweep * to, r)}`;
      const n = number(l.value);
      let c = p.color;
      if (n !== null && has(p.alarm) && n >= Number(p.alarm)) c = "#c0392b";
      else if (n !== null && has(p.warn) && n >= Number(p.warn)) c = "#e6a700";
      const zone = (from, col) => {
        if (!has(from)) return "";
        const s = frac(from, p.min, p.max);
        return s < 1 ? `<path d="${arc(s, 1, 44)}" stroke="${col}" stroke-width="3" fill="none"/>` : "";
      };
      return svg(
        `<path d="${arc(0, 1, 38)}" stroke="#dfe5e1" stroke-width="10" fill="none" stroke-linecap="round"/>` +
          (f > 0.002 ? `<path d="${arc(0, f, 38)}" stroke="${esc(c)}" stroke-width="10" fill="none" stroke-linecap="round"/>` : "") +
          zone(p.warn, "#e6a700") + zone(p.alarm, "#c0392b") +
          `<text x="50" y="56" class="g-val">${esc(fmt(l.value, p.decimals, ""))}</text><text x="50" y="68" class="g-unit">${esc(p.unit)}</text>` +
          `<text x="22" y="92" class="g-end">${esc(p.min)}</text><text x="78" y="92" class="g-end">${esc(p.max)}</text>` +
          (w.label ? `<text x="50" y="99" class="g-label">${esc(w.label)}</text>` : ""),
        "0 0 100 100",
      );
    },
    bar(w, p, l) {
      const f = frac(l.value, p.min, p.max);
      const v = p.orient === "h";
      return `<div class="w-bar ${v ? "h" : "v"}"><small>${esc(w.label)}</small><div class="track"><div class="fill" style="--c:${esc(p.color)};${v ? "width" : "height"}:${(f * 100).toFixed(1)}%"></div></div><b>${esc(fmt(l.value, p.decimals, p.unit))}</b></div>`;
    },
    chart(w, p, l) {
      const now = l.now || Date.now();
      const span = Math.max(10, Number(p.span) || 120) * 1000;
      const pts = (l.history || []).filter(([t]) => t >= now - span);
      let lo = has(p.min) ? Number(p.min) : Infinity, hi = has(p.max) ? Number(p.max) : -Infinity;
      if (!has(p.min) || !has(p.max))
        for (const [, v] of pts) {
          if (!has(p.min)) lo = Math.min(lo, v);
          if (!has(p.max)) hi = Math.max(hi, v);
        }
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) (lo = 0), (hi = 1);
      if (hi === lo) (lo -= 1), (hi += 1);
      const W = 300, H = 120, x = (t) => (((t - (now - span)) / span) * W).toFixed(1), y = (v) => (H - ((v - lo) / (hi - lo)) * H).toFixed(1);
      const line = pts.map(([t, v], i) => `${i ? "L" : "M"}${x(t)},${y(v)}`).join("");
      const last = pts.at(-1);
      return `<div class="w-chart"><small>${esc(w.label)}<b>${last ? esc(fmt(last[1], 2, p.unit)) : "–"}</b></small>${svg(
        `<rect x="0" y="0" width="${W}" height="${H}" fill="#f6f8f7"/>` +
          [0.25, 0.5, 0.75].map((g) => `<line x1="0" x2="${W}" y1="${H * g}" y2="${H * g}" stroke="#e3e8e5"/>`).join("") +
          (line ? `<path d="${line}" stroke="${esc(p.color)}" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>` : "") +
          `<text x="3" y="11" class="c-ax">${esc(+hi.toFixed(2))}</text><text x="3" y="${H - 3}" class="c-ax">${esc(+lo.toFixed(2))}</text>`,
        `0 0 ${W} ${H}`,
        'preserveAspectRatio="none"',
      ).replace('preserveAspectRatio="xMidYMid meet" ', "")}</div>`;
    },
    camera(w, p, l) {
      return `<div class="w-camera"><small>${esc(w.label)}${l.picTime ? `<i>${l.picTook ? `took ${(l.picTook / 1000).toFixed(2)} s · ` : ""}${esc(new Date(l.picTime).toLocaleTimeString())}</i>` : ""}</small><div class="pic">${
        l.pic ? `<img alt="${esc(w.label || "camera")}" src="${esc(l.pic)}">` : `<span>No picture yet${p.buttonText ? ": press the button" : ""}</span>`
      }</div>${p.buttonText ? `<button type="button" class="snap"${l.pending ? " disabled" : ""}>${l.pending ? "Taking…" : esc(p.buttonText)}</button>` : ""}</div>`;
    },
    status(w, p, l) {
      const s = l.online === true ? "online" : l.online === false ? "offline" : "unknown";
      return `<div class="w-status ${s}"><span class="dot"></span>${esc(w.label || "Board")}<b>${s === "unknown" ? "waiting…" : s}</b></div>`;
    },
    map(w, p, l) {
      const at = position(l.value, p);
      const head = `<small>${esc(w.label)}${at?.acc !== undefined ? `<i>± ${esc(Math.round(at.acc))} m</i>` : ""}</small>`;
      if (!at) return `<div class="w-map">${head}<div class="tiles"><span class="none">No position yet</span></div></div>`;
      // OpenStreetMap tiles (256 px) around the point, the point in the middle.
      const z = Math.max(3, Math.min(19, Math.round(Number(p.zoom) || 16)));
      const n = 2 ** z;
      const fx = ((at.lon + 180) / 360) * n;
      const r = (at.lat * Math.PI) / 180;
      const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      let tiles = "";
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = (((tx + dx) % n) + n) % n, y = ty + dy;
          if (y < 0 || y >= n) continue;
          tiles += `<img alt="" draggable="false" src="https://tile.openstreetmap.org/${z}/${x}/${y}.png" style="left:${(dx - (fx - tx)) * 256}px;top:${(dy - (fy - ty)) * 256}px">`;
        }
      const link = `https://www.openstreetmap.org/?mlat=${at.lat.toFixed(6)}&mlon=${at.lon.toFixed(6)}#map=${z}/${at.lat.toFixed(5)}/${at.lon.toFixed(5)}`;
      return `<div class="w-map">${head}<div class="tiles"><div class="origin">${tiles}</div><span class="pin" style="--c:${esc(p.color)}"></span>
        <a class="open" href="${esc(link)}" target="_blank" rel="noopener">${esc(at.lat.toFixed(5))}, ${esc(at.lon.toFixed(5))} ↗</a><span class="osm">© OpenStreetMap</span></div></div>`;
    },
    tank(w, p, l) {
      const f = frac(l.value, p.min, p.max);
      const n = number(l.value);
      const alarm = n !== null && ((has(p.low) && n <= Number(p.low)) || (has(p.high) && n >= Number(p.high)));
      const top = 12 + 76 * (1 - f);
      return svg(
        `<defs><clipPath id="tk${esc(w.id)}"><rect x="14" y="10" width="72" height="80" rx="10"/></clipPath>
         <linearGradient id="tg${esc(w.id)}" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient></defs>
         <rect x="14" y="10" width="72" height="80" rx="10" fill="#eef2f0" stroke="${alarm ? "#c0392b" : "#6d7b75"}" stroke-width="${alarm ? 3 : 2}"/>
         <g clip-path="url(#tk${esc(w.id)})"><rect class="liquid" x="10" y="${top.toFixed(1)}" width="80" height="${(92 - top).toFixed(1)}" fill="${esc(p.color)}"/>
         <rect x="14" y="10" width="72" height="80" fill="url(#tg${esc(w.id)})"/></g>
         ${[0.25, 0.5, 0.75].map((g) => `<line x1="80" x2="86" y1="${10 + 80 * g}" y2="${10 + 80 * g}" stroke="#6d7b75"/>`).join("")}
         <text x="50" y="55" class="t-val">${esc(fmt(l.value, p.decimals, p.unit))}</text>
         ${w.label ? `<text x="50" y="99" class="g-label">${esc(w.label)}</text>` : ""}`,
      );
    },
    pump(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      return svg(
        `<rect x="66" y="16" width="26" height="14" fill="${esc(c)}" stroke="#4b5652" stroke-width="2"/>
         <circle cx="44" cy="46" r="30" fill="${esc(c)}" stroke="#4b5652" stroke-width="3"/>
         <g class="${l.on ? "spin" : ""}" style="transform-origin:44px 46px"><path d="M44 22 L64 58 L24 58 Z" fill="#fff" fill-opacity=".85"/></g>
         <rect x="22" y="80" width="44" height="8" fill="#4b5652"/>
         ${w.label ? `<text x="50" y="99" class="g-label">${esc(w.label)}</text>` : ""}`,
      );
    },
    valve(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      return svg(
        `<line x1="50" y1="40" x2="50" y2="14" stroke="#4b5652" stroke-width="4"/><rect x="34" y="8" width="32" height="10" rx="3" fill="#4b5652"/>
         <path d="M14 30 L50 50 L14 70 Z M86 30 L50 50 L86 70 Z" fill="${esc(c)}" stroke="#4b5652" stroke-width="3" stroke-linejoin="round"/>
         <text x="50" y="88" class="g-label">${esc(w.label ? `${w.label} · ` : "")}${l.value === undefined ? "–" : l.on ? "open" : "closed"}</text>`,
      );
    },
    pipe(w, p, l) {
      const flow = l.on;
      const d = {
        h: "M0 50 L100 50",
        v: "M50 0 L50 100",
        ne: "M50 0 L50 50 L100 50",
        nw: "M50 0 L50 50 L0 50",
        se: "M50 100 L50 50 L100 50",
        sw: "M50 100 L50 50 L0 50",
      }[p.shape] || "M0 50 L100 50";
      return `<svg class="w-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${d}" stroke="${esc(p.color)}" stroke-width="34" fill="none" stroke-linejoin="miter" vector-effect="non-scaling-stroke" style="stroke-width:min(80%,26px)"/>
        <path d="${d}" stroke="${esc(flow ? p.flowColor : "#cfd6d9")}" stroke-width="14" fill="none" vector-effect="non-scaling-stroke" class="${flow ? (p.reverse ? "flow rev" : "flow") : ""}" stroke-dasharray="${flow ? "14 10" : "0"}" style="stroke-width:min(40%,12px)"/></svg>`;
    },
    motor(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      return svg(
        `<rect x="8" y="22" width="62" height="46" rx="6" fill="${esc(c)}" stroke="#4b5652" stroke-width="3"/>
         ${[30, 40, 50, 60].map((x) => `<line x1="${x - 14}" x2="${x - 14}" y1="26" y2="64" stroke="#000" stroke-opacity=".15" stroke-width="3"/>`).join("")}
         <rect x="70" y="40" width="22" height="10" fill="#4b5652"/>
         <g class="${l.on ? "spin" : ""}" style="transform-origin:39px 45px"><circle cx="39" cy="45" r="13" fill="#fff" fill-opacity=".9"/><text x="39" y="50" class="m-m">M</text></g>
         <rect x="16" y="68" width="46" height="8" fill="#4b5652"/>
         ${w.label ? `<text x="50" y="93" class="g-label">${esc(w.label)}</text>` : ""}`,
      );
    },
    fan(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      const blade = (a) => `<path d="M50 44 C40 30 44 14 54 14 C62 16 60 32 50 44 Z" fill="${esc(c)}" transform="rotate(${a} 50 44)"/>`;
      return svg(
        `<circle cx="50" cy="44" r="38" fill="#f4f7f5" stroke="#4b5652" stroke-width="3"/>
         <g class="${l.on ? "spin fast" : ""}" style="transform-origin:50px 44px">${blade(0) + blade(120) + blade(240)}</g>
         <circle cx="50" cy="44" r="6" fill="#4b5652"/>
         ${w.label ? `<text x="50" y="97" class="g-label">${esc(w.label)}</text>` : ""}`,
      );
    },
    heater(w, p, l) {
      const c = l.on ? p.onColor : p.offColor;
      return svg(
        `<rect x="6" y="20" width="88" height="46" rx="8" fill="#f4f7f5" stroke="#4b5652" stroke-width="3"/>
         <path d="M14 43 L22 28 L30 58 L38 28 L46 58 L54 28 L62 58 L70 28 L78 58 L86 43" stroke="${esc(c)}" stroke-width="5" fill="none" stroke-linejoin="round" class="${l.on ? "glow" : ""}"/>
         ${w.label ? `<text x="50" y="86" class="g-label">${esc(w.label)}</text>` : ""}`,
        "0 0 100 92",
      );
    },
    bulb(w, p, l) {
      return svg(
        `${l.on ? `<circle cx="50" cy="38" r="34" fill="${esc(p.onColor)}" opacity=".35" class="glow"/>` : ""}
         <path d="M50 10 C32 10 22 24 22 38 C22 50 30 56 34 64 L66 64 C70 56 78 50 78 38 C78 24 68 10 50 10 Z" fill="${l.on ? esc(p.onColor) : "#eef1ef"}" stroke="#4b5652" stroke-width="3"/>
         <rect x="36" y="66" width="28" height="12" rx="3" fill="#9aa5a0" stroke="#4b5652" stroke-width="2"/>
         ${w.label ? `<text x="50" y="96" class="g-label">${esc(w.label)}</text>` : ""}`,
      );
    },
    text(w, p) {
      return `<div class="w-text" style="color:${esc(p.color)};font-size:${Number(p.size) || 22}px;font-weight:${p.bold ? 700 : 400};text-align:${esc(p.align)}">${esc(p.text)}</div>`;
    },
    image(w, p) {
      return p.src
        ? `<img class="w-image" alt="${esc(w.label)}" src="${esc(p.src)}" style="object-fit:${p.fit === "cover" ? "cover" : "contain"}">`
        : `<div class="w-image empty">🖼 Choose a picture in the properties</div>`;
    },
    frame(w, p) {
      return `<div class="w-frame" style="border-color:${esc(p.color)};--fill:${esc(p.fill)};--op:${Number(p.opacity) || 0}"><span>${esc(p.title)}</span></div>`;
    },
  };
  function draw(w, live = {}) {
    const fn = DRAW[w.type];
    return fn ? fn(w, propsOf(w), live) : `<div class="w-unknown">${esc(w.type)}</div>`;
  }
  // The payload a widget sends: "toggle" (on: true/false), "press" (down: true/false),
  // "value" (a number in the template), "send" (its payload). null: nothing to send.
  function payloadFor(w, input) {
    const t = TYPES[w.type];
    const wr = w.write;
    if (!t || !t.write || !wr || !wr.topic) return null;
    if (t.write === "toggle") return input?.on ? wr.on ?? "1" : wr.off ?? "0";
    if (t.write === "press") return input?.down ? wr.press ?? "1" : wr.release || null;
    if (t.write === "send") return wr.payload || null;
    if (t.write === "value") {
      const p = propsOf(w);
      const n = Number(input?.value);
      if (!Number.isFinite(n)) throw Error("Enter a number.");
      if ((has(p.min) && n < Number(p.min)) || (has(p.max) && n > Number(p.max)))
        throw Error(`Enter a number from ${p.min} to ${p.max}.`);
      return String(wr.payload || "{value}").replaceAll("{value}", String(n));
    }
    return null;
  }
  // The full MQTT topic of a relative one: microflow/<device>/<topic>, or the topic as
  // it is when it starts with "/".
  function fullTopic(topic, device) {
    const t = String(topic || "");
    if (t.startsWith("/")) return t.slice(1);
    return `microflow/${device}/${t}`;
  }
  const api = { TYPES, GROUPS, isOn, pick, number, esc, fmt, propsOf, create, draw, payloadFor, fullTopic, position };
  if (typeof module !== "undefined") module.exports = api;
  else root.Widgets = api;
})(typeof window !== "undefined" ? window : globalThis);
