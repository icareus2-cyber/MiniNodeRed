// ── ⚙ Screen setup: how each box writes on a display ──
// The same for every display: the board's own screen (Display boxes) and the ones wired to
// it (Output pin boxes on an OLED, a character LCD or a colour TFT). The screen as it will
// look, large: drag a text to its place, choose its size, its colour and whether a new text
// replaces the old one or adds a line. The same settings are in the box's Properties.
// What a new text does with the ones before.
const LINE_WAYS = [["replace", "Replaces the old one"], ["down", "↧ On top, old ones move down"], ["scroll", "↥ At the bottom, old ones move up"]];
const LCD_ROW = 19; // as lib/displayfw.js (the OLED's rows are 9 px)
const screenPart = (n) => (n && isPinNode(n) ? [pinNodeSignal(n)?.part].find(isDisplayPart) || null : null);
const hasScreenSetup = (n) => (n.type === "display" ? !!boards.find((b) => b.id === $("board").value)?.display : !!screenPart(n));
// What the window needs to know of the display box n writes to: its size in pixels, which
// settings it has, and draw(n, texts) → [{ x, y, size, color, text }] after those texts.
function screenOf(n) {
  const part = screenPart(n);
  if (part) {
    const s = screenShape(part.config || {});
    const letters = s.cw === 1; // a character LCD: places are letters
    const sizeKey = isSpiDisplay(part) ? "tftSize" : "textSize";
    const options = (key) => Object.entries(catalog["pin-out"].fields.find((f) => f.key === key).options);
    const paper = part.type === "epaper", red = paper && hasRedInk(part.config);
    const boxes = displayBoxes(part);
    const size = (m) => (s.sizes ? Number(m.config[sizeKey] ?? (s.colors ? 2 : 1)) : 1);
    const pitch = (m) => s.ch * size(m) + s.gap;
    const top = (m) => Number(m.config.line || 0) * pitch(m);
    return {
      name: part.name, boxes, letters, left: s.wide,
      wide: letters ? s.wide * 6 : s.wide, high: letters ? s.high * 10 : s.high,
      ink: letters ? "#1d2a0c" : paper ? "#1a1a1a" : s.colors ? null : "#e8f4ff", paper: letters ? "#9bc23c" : paper ? PAPER_CSS : "#000", red,
      rowKey: "line", rows: (m) => Math.max(1, Math.floor((s.high + s.gap) / pitch(m))), rowHigh: (m) => (letters ? 10 : pitch(m)),
      sizeKey: s.sizes ? sizeKey : null, sizes: s.sizes ? options(sizeKey).map(([v, t]) => [v, t.split(" (")[0]]) : [],
      colors: s.colors && !paper ? options("color") : [],
      shown: (m, v) => String(m.config.text ?? "{{payload}}").replaceAll("{{payload}}", v),
      draw(m, texts) {
        const look = { y: top(m), size: size(m), color: paper ? (m.config.ink === "red" ? "red" : "white") : m.config.color || "white" };
        let out = [];
        const put = (list) => {
          for (const p of list) out = p.clear ? [] : [...out.filter((l) => l.y !== p.y || l.x < p.x), p];
        };
        if (addsLines(m.config)) {
          const log = [];
          const below = Math.min(s.high + s.gap, ...boxes.filter((o) => o !== m).map(top).filter((y) => y > top(m)));
          for (const t of texts) (out = []), put(screenAdd(log, t, look, s, below, m.config.lines === "down"));
        } else for (const t of texts) put(screenText(t, look, s));
        return out.map((l) => (letters ? { ...l, x: l.x * 6 + 1, y: l.y * 10 + 1 } : l));
      },
    };
  }
  const own = boards.find((b) => b.id === $("board").value)?.display;
  const boxes = flow.nodes.filter((m) => m.type === "display");
  if (!own || !boxes.length) return null;
  const oled = own.driver === "ssd1306"; // one colour, one size
  const rowH = oled ? 9 : LCD_ROW;
  const xOf = (m) => Number(m.config.x) || 0;
  return {
    name: "the board's screen", boxes, left: own.width, wide: own.width, high: own.height, ink: oled ? "#e8f4ff" : null, paper: "#000",
    rowKey: "row", rows: () => 7, rowHigh: () => rowH, xKey: "x",
    sizeKey: oled ? null : "size", sizes: [["1", "Small"], ["2", "Medium"], ["3", "Large"]],
    colors: oled ? [] : Object.entries(catalog.display.fields.find((f) => f.key === "color").options),
    shown: (m, v) => String(m.config.label || "") + v,
    draw(m, texts) {
      const box = { ...m.config, x: xOf(m) };
      const at = (l) => ({ ...l, size: oled ? 1 : l.size, x: l.x || (oled ? 1 : 4), y: l.row * rowH + (l.dy || 0) + (oled ? 1 : 3) });
      if (addsLines(m.config)) {
        const next = boxes.filter((o) => o !== m && Number(o.config.row) === Number(m.config.row) && xOf(o) > xOf(m)).map(xOf);
        const place = { below: lcdBelow(m.config, boxes), width: own.width, height: own.height, ...(next.length ? { to: Math.min(...next) } : {}) };
        const log = [];
        let lines = [];
        for (const t of texts) lines = lcdAdd(log, t, box, place, oled);
        return lines.map(at);
      }
      let lines = [];
      for (const t of texts) for (const p of lcdParts(t, box, oled)) lines = p.clear ? [] : [...lines.filter((l) => l.row !== p.row || l.x < p.x), p];
      return lines.map(at);
    },
  };
}
function screenSetup(id = "") {
  let now = flow.nodes.find((n) => n.id === id) || flow.nodes.find((n) => n.type === "display");
  const own = now && screenOf(now);
  if (!own) return;
  const { boxes } = own;
  const zoom = Math.min(430 / own.wide, 330 / own.high);
  const area = el("div", "screen-setup");
  const canvas = el("canvas", "screen-setup-view");
  canvas.width = own.wide * zoom;
  canvas.height = own.high * zoom;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  const which = el("div", "screen-setup-which");
  const controls = el("div", "screen-setup-controls");
  const guide = el("div", "screen-setup-guide");
  let tried = null; // a text of the guide, shown after the box's own
  const scrolls = (n) => addsLines(n.config);
  const texts = (n) => (scrolls(n) ? ["first", "second", "third"] : [String(nodeValues.get(n.id) ?? "123")]).map((v) => own.shown(n, v));
  // Where a box's text is, in the screen's own pixels.
  const place = (n) => {
    const l = own.draw(n, texts(n));
    if (!l.length) return { x: 0, y: 0, w: 0, h: 0 };
    const x = Math.min(...l.map((p) => p.x)), y = Math.min(...l.map((p) => p.y));
    return { x, y, w: Math.max(...l.map((p) => p.x + p.text.length * 6 * p.size)) - x, h: Math.max(...l.map((p) => p.y + 8 * p.size)) - y };
  };
  const write = (g, lines) => {
    for (const l of lines) {
      g.fillStyle = (own.red && isRedInk(l.color) && RED_INK) || own.ink || LCD_CSS[l.color] || "#fff";
      g.font = `bold ${8 * l.size}px Consolas, monospace`;
      // Each letter in its own cell, as the board draws them.
      [...l.text].forEach((c, k) => g.fillText(c, l.x + k * 6 * l.size, l.y));
    }
  };
  const draw = () => {
    const g = canvas.getContext("2d");
    g.setTransform(zoom, 0, 0, zoom, 0, 0);
    g.fillStyle = own.paper;
    g.fillRect(0, 0, own.wide, own.high);
    g.textBaseline = "top";
    if (tried !== null) return write(g, own.draw(now, [...texts(now), own.shown(now, tried)]));
    for (const n of boxes) {
      write(g, own.draw(n, texts(n)));
      if (n !== now) continue;
      const p = place(n);
      g.strokeStyle = own.letters ? "#1d2a0c" : "#8fd6a4";
      g.setLineDash([3, 2]);
      g.strokeRect(p.x - 1.5, p.y - 1.5, p.w + 2, p.h + 2);
      g.setLineDash([]);
    }
    canvas.setAttribute("aria-label", boxes.map((n) => `${nodeTitle(n)}: row ${n.config[own.rowKey] || 0}`).join("; "));
  };
  const set = (values, keep = true) => {
    if (Object.entries(values).every(([k, v]) => String(now.config[k] ?? "") === String(v))) return;
    if (keep) remember("Screen setup");
    Object.assign(now.config, values);
    tried = null;
    changed();
    draw();
  };
  const defaultOf = (key) => catalog[now.type].fields.find((f) => f.key === key)?.default;
  const choice = (label, list, key) => {
    const line = el("div", "screen-setup-line");
    line.append(el("span", "", label));
    for (const [value, text, style] of list) {
      const b = el("button", key === "color" ? "screen-swatch" : "", key === "color" ? "" : text);
      if (style) b.style.cssText = style;
      b.title = text;
      b.setAttribute("aria-label", `${label}: ${text}`);
      b.setAttribute("aria-pressed", String(String(now.config[key] ?? defaultOf(key)) === value));
      b.onclick = () => {
        const before = now.config[key];
        set({ [key]: value });
        // A larger text has fewer rows: the box stays on the screen.
        if (key === own.sizeKey && Number(now.config[own.rowKey] || 0) >= own.rows(now)) {
          now.config[key] = before;
          toast(`${b.title} does not fit on row ${now.config[own.rowKey]}: move the text up first.`);
        }
        fill();
      };
      line.append(b);
    }
    return line;
  };
  const number = (label, key, max, step) => {
    const input = Object.assign(el("input"), { type: "number", min: 0, max, step, value: now.config[key] || 0 });
    input.setAttribute("aria-label", label);
    input.onchange = () => {
      set({ [key]: Math.min(max, Math.max(0, Math.round(Number(input.value) || 0))) });
      input.value = now.config[key];
    };
    const l = el("label", "", label);
    l.append(input);
    return l;
  };
  const fill = () => {
    which.replaceChildren(
      ...(boxes.length < 2 ? [] : boxes.map((n) => {
        const b = el("button", "", nodeTitle(n));
        b.setAttribute("aria-pressed", String(n === now));
        b.onclick = () => ((now = n), fill());
        return b;
      })),
    );
    const at = el("div", "screen-setup-line");
    at.append(el("span", "", "Position"), number("Row (0 = top)", own.rowKey, own.rows(now) - 1, 1), ...(own.xKey ? [number("From the left", own.xKey, own.left - 10, 1)] : []));
    const text = el("div", "screen-setup-line");
    const key = own.xKey ? "label" : "text";
    const label = Object.assign(el("input"), { type: "text", value: now.config[key] ?? (own.xKey ? "" : "{{payload}}") });
    label.setAttribute("aria-label", own.xKey ? "Text before the value" : "Text; {{payload}} is the value");
    label.onchange = () => {
      set({ [key]: label.value });
      guide.replaceChildren(...guideParts());
    };
    text.append(el("span", "", own.xKey ? "Text before" : "Text"), label);
    if (!own.xKey) text.append(el("small", "muted", "{{payload}} is the value that comes in."));
    controls.replaceChildren(
      choice("New text", LINE_WAYS, "lines"),
      ...(own.sizeKey ? [choice("Size", own.sizes, own.sizeKey)] : []),
      ...(own.colors.length ? [choice("Colour", own.colors.map(([v, t]) => [v, t, `background:${LCD_CSS[v]}`]), "color")] : []),
      at,
      text,
    );
    guide.replaceChildren(...guideParts());
    draw();
  };
  // From a program: what the text itself can say.
  const guideParts = () => {
    const o = now.name;
    const show = (text) => ((tried = text), draw());
    const rows = scrolls(now) ? [
      ["Add a line", `${o} = "Hello";`, "Hello", now.config.lines === "down" ? "At the top; the others move down, and the oldest goes." : "Under the last one. When the screen is full, the oldest goes."],
      ["Several lines", `${o} = "One\\nTwo";`, "One\nTwo", "\\n is Enter: the next line. Long text goes on in the next line by itself."],
      ...(!own.colors.length ? [] : [["Colour", `${o} = "{yellow}Hello {red}hot";`, "{yellow}Hello {red}hot", LCD_TEXT_COLORS.join(", ") + "."]]),
      ...(own.sizeKey ? [["Size", `${o} = "{large}Hot {small}now";`, "{large}Hot {small}now", "small, medium, large: each line can have its own."]] : []),
      ["Empty it first", `${o} = "{clear}Hello";`, "{clear}Hello", "Then the lines start at the top again."],
      ["With a value", `${o} = String("Temp ") + 21.5;`, "Temp 21.5", "String( ) goes around the first text."],
    ] : [
      ["Write", `${o} = "Hello";`, "Hello", "At the place, size and colour set here."],
      ["Next line (Enter)", `${o} = "One\\nTwo";`, "One\nTwo", "\\n goes to the next row, under the start of the line before."],
      ["Where", `${o} = "{row 1}{left ${own.letters ? 6 : 60}}Hello";`, `{row 1}{left ${own.letters ? 6 : 60}}Hello`, `Row 0 (top) to ${own.rows(now) - 1}; left in ${own.letters ? "letters" : "pixels"}, 0 to ${own.left}.`],
      ...(own.colors.length ? [["Colour", `${o} = "{yellow}Hello {red}hot";`, "{yellow}Hello {red}hot", LCD_TEXT_COLORS.join(", ") + "."]] : []),
      ...(own.sizeKey ? [["Size", `${o} = "{large}Hello";`, "{large}Hello", "small, medium, large."]] : []),
      ["Empty the screen", `${o} = "{clear}Hello";`, "{clear}Hello", "Else the other rows stay as they are."],
      ["With a value", `${o} = String("{row 1}Temp ") + 21.5;`, "{row 1}Temp 21.5", "String( ) goes around the first text."],
    ];
    const wired = flow.edges.some((e) => e.to === now.id && flow.nodes.find((n) => n.id === e.from)?.type === "arduino");
    const parts = [el("strong", "", "From your C/C++ code"), el("p", "muted", wired ? `The C/C++ box before this one writes to it by its name, ${o}.` : `Put a C/C++ box before this one. It writes to it by its name, ${o}.`)];
    if (own.xKey && now.config.label) parts.push(el("p", "pin-bad", `“${now.config.label.trim()}” (Text before, on the left) always comes first. Empty it if your code writes everything itself.`));
    if (!wired && typeof codeBefore === "function") {
      const add = el("button", "", "＋ C/C++ box before it");
      add.onclick = () => {
        $("modal").close();
        codeBefore(now);
      };
      parts.push(add);
    }
    for (const [name, code, text, says] of rows) {
      const row = el("div", "screen-say");
      const see = el("button", "", "▶ Show");
      see.title = "Show on the screen at the left what this does";
      see.onclick = () => show(text);
      const head = el("div", "screen-say-head");
      head.append(el("b", "", name), see);
      row.append(head, el("code", "", code), el("small", "", says));
      parts.push(row);
    }
    const own_ = Object.assign(el("input"), { type: "text", placeholder: own.colors.length ? "{row 1}{green}Try your own\\ntext" : "{row 1}Try your own" });
    own_.setAttribute("aria-label", "Try a text");
    own_.oninput = () => show(textOfCode(own_.value) ?? own_.value);
    const label = el("label", "", "Try a text (without quotes)");
    label.append(own_);
    parts.push(label, el("p", "muted", `The same words work in a text that comes by MQTT, and in the message field of 🧪 Upload & Test. There you type only the text, without ${o} = and the quotes: {yellow}Hello\\nWorld`));
    return parts;
  };
  canvas.onpointerdown = (e) => {
    tried = null;
    draw();
    const at = (m) => {
      const r = canvas.getBoundingClientRect();
      return { x: ((m.clientX - r.left) / r.width) * own.wide, y: ((m.clientY - r.top) / r.height) * own.high };
    };
    const from = at(e);
    const hit = [...boxes].reverse().find((n) => {
      const p = place(n);
      return from.x >= p.x - 4 && from.x <= p.x + p.w + 4 && from.y >= p.y - 4 && from.y <= p.y + p.h + 4;
    });
    if (!hit) return;
    now = hit;
    fill();
    const start = place(now);
    let moved = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (m) => {
      const to = at(m);
      const x = Math.round(Math.max(0, Math.min(own.wide - 10, start.x + to.x - from.x)));
      const row = Math.max(0, Math.min(own.rows(now) - 1, Math.round((start.y + to.y - from.y) / own.rowHigh(now))));
      if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < 2) return;
      if (!moved) remember("Screen setup");
      moved = true;
      set({ ...(own.xKey ? { [own.xKey]: x <= 4 ? 0 : x } : {}), [own.rowKey]: row }, false);
    };
    canvas.onpointerup = canvas.onpointercancel = () => {
      canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null;
      if (moved) fill();
    };
  };
  const left = el("div", "screen-setup-left");
  left.append(which, canvas, el("p", "muted", "Drag a text to its place. ↥ Upload puts it on the board."), controls);
  area.append(left, guide);
  fill();
  modal(`Screen setup · ${own.name}`, area);
  // The box and its Properties show the new settings.
  $("modal").addEventListener("close", () => render(), { once: true });
}
// In 🧪 Upload & Test: the setup opens in ✎ Edit, where the program is changed; closed, the
// test is back, with the new settings.
async function screenSetupFromTest(id) {
  const page = window.parent;
  const editor = page.editorWindow?.();
  if (!editor?.screenSetupFor) return page.document.getElementById("edit" + PANE)?.click();
  await editor.screenSetupFor(flow.id, id);
}
async function screenSetupFor(project, id) {
  const view = document.body.classList.contains("dock-test") ? "test" : "";
  await dockEdit(project);
  if (flow.id !== project) return;
  screenSetup(id);
  if (view) $("modal").addEventListener("close", () => dockOpen(view), { once: true });
}
// The choice by itself, in Properties: it need not be looked for.
function lineWays(n) {
  const box = el("div", "line-ways");
  box.append(el("div", "group-label", `A NEW TEXT · ${n.name}`));
  for (const [value, text] of LINE_WAYS) {
    const b = el("button", "", text);
    b.setAttribute("aria-pressed", String((n.config.lines || "replace") === value));
    b.onclick = () => {
      remember("Screen setup");
      n.config.lines = value;
      changed();
      box.replaceWith(lineWays(n));
    };
    box.append(b);
  }
  return box;
}
function screenSetupButton(n, small = false) {
  const b = el("button", small ? "screen-gear" : "screen-open", small ? "⚙" : "⚙ Screen setup: place, look, lines");
  b.title = "Screen setup: position, size and colour of the text";
  b.setAttribute("aria-label", "Screen setup");
  b.onpointerdown = (e) => e.stopPropagation(); // not a drag of the box
  b.onclick = (e) => {
    e.stopPropagation();
    if (typeof PANE !== "undefined" && PANE) screenSetupFromTest(n.id);
    else screenSetup(n?.id);
  };
  return b;
}
