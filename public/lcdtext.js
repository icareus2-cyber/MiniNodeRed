// What a Display box can be told inside its text, from C/C++, MQTT or the terminal:
//   \n next line (Enter) · {row 3} · {left 60} (pixels) · {yellow} … · {small} {medium}
//   {large} · {clear} the whole screen first
// The board does the same in lib/displayfw.js mfLcdText(). Used by the simulation
// (lib/runtime.js) and by ⚙ Screen setup.
const LCD_WORDS = { small: 1, medium: 2, large: 3 };
const LCD_TEXT_COLORS = ["white", "green", "yellow", "cyan", "orange", "red", "magenta", "blue"];
// \n typed as two characters (in a message, in the terminal) is a new line too.
const lcdLines = (text) => String(text).replaceAll("\\n", "\n");
// A line of code typed where a text belongs: LCD1 = "{red}Hi"; is {red}Hi. Also
// String("Temp ") + 21.5 and several such lines. null: it is no such code, or it has a
// variable in it, which only the program knows.
function textOfCode(typed) {
  const text = String(typed).trim().replace(/[\u201c\u201d\u201e\uff02]/g, '"'); // “ ” of a phone or a document
  const word = String.raw`(?:String\s*\(\s*)?(?:"(?:[^"\\]|\\.)*"|[-+]?\d+(?:\.\d+)?)(?:\s*\))?`;
  const line = String.raw`(?:[A-Za-z_]\w*\s*=\s*)?${word}(?:\s*\+\s*${word})*\s*(?:;|$)\s*(?:\/\/[^\n]*|\/\*.*?\*\/)?\s*`;
  if (!text.includes('"') || !new RegExp(`^(?:${line})+$`).test(text)) return null;
  const out = [];
  for (const [one] of text.matchAll(new RegExp(line, "g"))) {
    if (!one) continue;
    const body = one.replace(/^[A-Za-z_]\w*\s*=\s*/, "");
    let said = "";
    for (const [, quoted, number] of body.replace(/;\s*(?:\/\/.*|\/\*.*?\*\/)?\s*$/, "").matchAll(/"((?:[^"\\]|\\.)*)"|([-+]?\d+(?:\.\d+)?)/g))
      said += quoted === undefined ? number.replace(/^\+/, "") : quoted.replace(/\\(["\\])/g, "$1");
    out.push(said);
  }
  return out.join("\\n");
}
// box: { row, x, size, color, to } → [{ clear: true } | { row, x, size, color, text, to }]
function lcdParts(text, box, oled = false) {
  text = lcdLines(text);
  let { row, size, color } = box;
  row = Number(row) || 0;
  size = Number(size) || 2;
  const home = row, edge = oled ? 1 : 4, out = [];
  let start = Number(box.x) || 0, at = start, part = "", drawn = false;
  const put = (always) => {
    if (part || always) {
      if (row <= 6) out.push({ row, x: at, size, color, text: part, ...(row === home && box.to && at < box.to ? { to: box.to } : {}) });
      at = (at || edge) + part.length * 6 * (oled ? 1 : size);
      drawn = true;
    }
    part = "";
  };
  for (const [piece] of text.matchAll(/\{(?:row \d{1,2}|left \d{1,3}|small|medium|large|white|green|yellow|cyan|orange|red|magenta|blue|clear)\}|[\s\S]/g)) {
    if (piece === "\r") continue;
    if (piece === "\n") {
      put(!drawn); // an empty line clears its row
      row += size === 3 && !oled ? 2 : 1;
      at = start;
      drawn = false;
    } else if (piece.length === 1) part += piece;
    else {
      put(false);
      const [word, n] = piece.slice(1, -1).split(" ");
      if (word === "row") (row = Number(n)), (at = start), (drawn = false);
      else if (word === "left") start = at = Number(n);
      else if (word === "clear") out.push({ clear: true }), (drawn = true);
      else if (LCD_WORDS[word]) size = LCD_WORDS[word];
      else color = word;
    }
  }
  put(!drawn);
  return out;
}
// The size a line of such a list needs: its largest letters; without any, the last word.
function lineSize(line, size, base = 1) {
  let tall = 0;
  for (const [piece] of line.matchAll(SCREEN_WORD))
    if (piece.length < 3) tall = Math.max(tall, size);
    else if (LCD_WORDS[piece.slice(1, -1)]) size = base + LCD_WORDS[piece.slice(1, -1)] - 1;
  return tall || size;
}
// Adds a text to such a list (as lib/displayfw.js mfLcdAdd() and lib/screenfw.js add()):
// log is its lines so far, changed here. wide, high: the room, in pixels. cell: the width of
// a letter of size 1. pitch(size): a line's height. sizes: does it know {large}?
function listAdd(log, text, { size, down, wide, high, cell, pitch, sizes, base = 1, max }) {
  let line = "", tint = "", big = "", used = 0, added = 0, now = size, open = true;
  const height = (l) => pitch(sizes ? lineSize(l, size, base) : size);
  const put = () => {
    if (down) {
      if (added < max) log.splice(added++, 0, line);
      log.length = Math.min(log.length, max);
    } else {
      log.push(line);
      if (log.length > max) log.shift();
    }
    while (log.length > 1 && log.reduce((sum, l) => sum + height(l), 0) > high) down ? log.pop() : log.shift();
    if (down && added > log.length) added = max;
    line = big + tint;
    used = 0;
    open = false;
  };
  for (const [piece] of lcdLines(text).matchAll(SCREEN_WORD)) {
    if (piece === "\r") continue;
    if (piece === "\n") {
      put();
      continue;
    }
    if (piece.length > 2) {
      const word = piece.slice(1, -1);
      if (LCD_TEXT_COLORS.includes(word)) line += tint = piece;
      if (sizes && LCD_WORDS[word]) (now = base + LCD_WORDS[word] - 1), (line += big = piece);
      if (word === "clear") (log.length = added = 0), (line = big + tint), (used = 0);
    } else {
      if (used + cell * now > wide) put();
      line += piece;
      used += cell * now;
    }
    open = true;
  }
  if (open) put();
  let at = 0;
  return log.map((l) => ({ line: l, at: (at += height(l)) - height(l) }));
}
// A Display box whose text adds lines (config.lines "scroll"; "down": the new one comes at
// the top, and the old ones move down). place: { below: the next box's row (7: the bottom),
// width, height, to }. Gives what the board draws: { row, dy (pixels lower), x, size, … }.
const LCD_LOG_MAX = 13;
function lcdAdd(log, text, box, place, oled = false) {
  const size = oled ? 1 : Number(box.size) || 2;
  const row = Number(box.row) || 0, x = Number(box.x) || 0, rowH = oled ? 9 : 19;
  const list = listAdd(log, text, {
    size, down: box.lines === "down", cell: 6, sizes: !oled, max: LCD_LOG_MAX,
    pitch: (s) => (oled ? 9 : [10, 19, 26][s - 1]),
    high: (place.below > 6 ? place.height - (oled ? 0 : 2) : place.below * rowH) - row * rowH,
    wide: (place.to || place.width) - (x || (oled ? 1 : 4)),
  });
  return list.flatMap(({ line, at }) => lcdParts(line, { row, x, size, color: box.color, ...(place.to ? { to: place.to } : {}) }, oled).map((p) => ({ ...p, dy: at })));
}
// The row where the next Display box below starts: a box's lines go no further.
const addsLines = (config) => ["scroll", "down"].includes(config?.lines);
const lcdBelow = (box, displays) => Math.min(7, ...displays.map((n) => Number(n.config.row)).filter((r) => r > Number(box.row)));
// ── Displays wired to the board (OLED, character LCD, colour TFT): as lib/screenfw.js ──
const SCREEN_LOG_MAX = 32;
// c: a display box's settings, or its part's. base: the size called "small" (as in its list).
function screenShape(c) {
  const p = /_(\d+)x(\d+)$/.exec(c.panel || "");
  if (p) {
    const [w, h] = Number(c.rotation) % 2 ? [+p[2], +p[1]] : [+p[1], +p[2]];
    return { wide: w, high: h, cw: 6, ch: 8, gap: 2, base: 2, sizes: true, colors: true };
  }
  if (String(c.screen).startsWith("lcd")) return { wide: c.screen === "lcd2004" ? 20 : 16, high: c.screen === "lcd2004" ? 4 : 2, cw: 1, ch: 1, gap: 0, base: 1, sizes: false, colors: false };
  return { wide: 128, high: c.screen === "oled32" ? 32 : 64, cw: 6, ch: 8, gap: 0, base: 1, sizes: true, colors: false };
}
const SCREEN_WORD = /\{(?:row \d{1,2}|left \d{1,3}|small|medium|large|white|green|yellow|cyan|orange|red|magenta|blue|clear)\}|[\s\S]/g;
// → [{ clear: true } | { x, y, size, color, text }], cut off at the edge
function screenText(text, { y, size, color }, s) {
  const pitch = (n) => s.ch * n + s.gap, own = pitch(size), out = [];
  let start = 0, at = 0, part = "", drawn = false;
  const write = (always) => {
    if (!part && !always) return;
    const room = Math.floor((s.wide - at) / (s.cw * size));
    if (room > 0 && y + s.ch * size <= s.high) out.push({ x: at, y, size, color, text: part.slice(0, room) });
    at += part.length * s.cw * size;
    part = "";
    drawn = true;
  };
  for (const [piece] of lcdLines(text).matchAll(SCREEN_WORD)) {
    if (piece === "\r") continue;
    if (piece === "\n") {
      write(!drawn);
      y += pitch(size);
      at = start;
      drawn = false;
    } else if (piece.length < 3) part += piece;
    else {
      write(false);
      const [word, n] = piece.slice(1, -1).split(" ");
      if (word === "row") (y = Number(n) * own), (at = start), (drawn = false);
      else if (word === "left") start = at = Number(n);
      else if (word === "clear") out.push({ clear: true }), (drawn = true);
      else if (!LCD_WORDS[word]) color = word;
      else if (s.sizes) size = s.base + LCD_WORDS[word] - 1;
    }
  }
  write(!drawn);
  return out;
}
// A box that adds lines, down to pixel "below": log is changed. → what is drawn, as above.
function screenAdd(log, text, { y, size, color }, s, below, down = false) {
  const list = listAdd(log, text, { size, down, cell: s.cw, sizes: s.sizes, base: s.base, max: SCREEN_LOG_MAX, pitch: (n) => s.ch * n + s.gap, high: below - y, wide: s.wide });
  return list.flatMap(({ line, at }) => screenText(line, { y: y + at, size, color }, s));
}
// Puts such a box's lines into the screen's (a Map), in place of what was there.
function lcdLogInto(screen, drawn, log, row, below, x = 0, to = Infinity) {
  for (const [k, l] of screen) if (l.log === log || (!l.screen && l.row >= row && l.row < below && (l.x || 0) >= x && (l.x || 0) < to)) screen.delete(k);
  drawn.forEach((l, k) => screen.set(`${log}:${k}`, l));
}
if (typeof module !== "undefined") module.exports = { textOfCode, addsLines, screenShape, screenText, screenAdd, SCREEN_LOG_MAX, lcdLogInto, lcdAdd, lcdBelow, lcdParts, LCD_WORDS, LCD_TEXT_COLORS };
