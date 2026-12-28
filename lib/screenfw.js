// The words a text for a display may hold ({row 2}, {yellow}, \n …) and boxes that add lines,
// for the displays wired to a board: I2C OLED, character LCD (lib/devices.js) and colour
// TFT (lib/tftfw.js). The board's own screen has the same in lib/displayfw.js. The
// simulation: public/lcdtext.js screenText() and screenAdd().
const { screenShape, SCREEN_LOG_MAX } = require("../public/lcdtext");
const COLORS = { white: "0xFFFF", yellow: "0xFFE0", green: "0x07E0", cyan: "0x07FF", red: "0xF800", orange: "0xFD20", magenta: "0xF81F", blue: "0x001F" };

const isScreen = (n) => n.type === "tft-write" || (n.type === "output-device" && n.config?.device === "i2cdisplay");
// (a flow whose nodes are lowered already: lib/parts.js)
const screensOf = (nodes) => nodes.filter(isScreen);
// Which display a box is on.
const sameScreen = (a, b) =>
  a.type === b.type && ["dc", "sda", "scl", "addr", "screen"].every((k) => a.config[k] === b.config[k]);
const sizeOf = (c) => Number(c.size ?? c.textSize) || 1;
const pitchOf = (shape, size) => shape.ch * (shape.sizes ? size : 1) + shape.gap;
// A box that adds lines stops where the next box below on its display starts (pixels).
function belowOf(n, screens) {
  const shape = screenShape(n.config);
  const top = (m) => Number(m.config.line || 0) * pitchOf(shape, sizeOf(m.config));
  return Math.min(shape.high + shape.gap, ...screens.filter((m) => m !== n && m.id !== n.id && sameScreen(m, n)).map(top).filter((y) => y > top(n)));
}

function engine(nodes) {
  if (!screensOf(nodes).length) return "";
  return `// Displays: words in a text ({row 2}, {left 40}, {yellow}, {large}, {clear}, \\\\n) and lines
// that move up (lib/screenfw.js).
struct MfScreenLog { String line[${SCREEN_LOG_MAX}]; uint8_t size[${SCREEN_LOG_MAX}]; int n = 0; bool down = false, mixed = false; };
struct MfScreen {
  int wide, high, cw, ch, gap, base; // pixels, one letter of size 1, between lines, "small"
  bool sizes;
  void (*put)(int x, int y, int size, uint16_t color, const String& text);
  void (*wipe)();
  int pitch(int size) const { return ch * size + gap; }
  // A word at text[i] ('{')? Its kind (0: none), its value and where it ends.
  static int word(const String& text, int i, int& end, long& v) {
    end = text.indexOf('}', i);
    if (end < 0 || end - i > 9) return 0;
    const String w = text.substring(i + 1, end);
    const int n = w.length();
    const bool digits = n > 4 && isDigit(w[n - 1]);
${Object.entries(COLORS).map(([k, x]) => `    if (w == "${k}") { v = ${x}; return 1; }`).join("\n")}
    if (w == "small" || w == "medium" || w == "large") { v = w == "small" ? 0 : w == "medium" ? 1 : 2; return 2; }
    if (digits && n < 7 && w.startsWith("row ") && isDigit(w[4])) { v = w.substring(4).toInt(); return 3; }
    if (digits && n > 5 && n < 9 && w.startsWith("left ") && isDigit(w[5])) { v = w.substring(5).toInt(); return 4; }
    return w == "clear" ? 5 : 0;
  }
  void text(int y, int size, uint16_t color, const String& typed) const {
    String text = typed;
    text.replace("\\\\n", "\\n"); // typed as two characters
    const int own = pitch(size);
    int start = 0, at = 0, end = 0;
    long v = 0;
    bool drawn = false;
    String part;
    auto write = [&](bool always) {
      if (!part.length() && !always) return;
      const int room = (wide - at) / (cw * size);
      if (room > 0 && y >= 0 && y + ch * size <= high) {
        String t = part.substring(0, room);
        while ((int)t.length() < room) t += ' '; // over what was there
        put(at, y, size, color, t);
      }
      at += part.length() * cw * size;
      part = "";
      drawn = true;
    };
    for (int i = 0; i < (int)text.length(); i++) {
      const char c = text[i];
      if (c == '\\r') continue;
      if (c == '\\n') {
        write(!drawn);
        y += pitch(size);
        at = start;
        drawn = false;
        continue;
      }
      const int kind = c == '{' ? word(text, i, end, v) : 0;
      if (!kind) { part += c; continue; }
      write(false);
      if (kind == 1) color = v;
      if (kind == 2 && sizes) size = base + v;
      if (kind == 3) { y = v * own; at = start; drawn = false; }
      if (kind == 4) start = at = v;
      if (kind == 5) { wipe(); drawn = true; }
      i = end;
    }
    write(!drawn);
  }
  // The new text under the others; when there is no room (down to pixel "below") they move up.
  void add(MfScreenLog& log, int y, int below, int size, uint16_t color, const String& typed) const {
    String text = typed;
    text.replace("\\\\n", "\\n");
    const int high = below - y;
    String line, tint, big;       // big: the size word that counts, for the next lines too
    int used = 0, end = 0, added = 0;
    uint8_t now = size, tall = 0; // the size here, and the largest in this line
    long v = 0;
    bool open = true;
    auto keep = [&]() {
      int at = log.down ? added : log.n; // down: under the ones of this text, over the older ones
      if (at < ${SCREEN_LOG_MAX}) {
        if (log.n < ${SCREEN_LOG_MAX}) log.n++;
        for (int k = log.n - 1; k > at; k--) { log.line[k] = log.line[k - 1]; log.size[k] = log.size[k - 1]; }
      } else if (log.down) at = -1;
      else {
        for (int k = 1; k < log.n; k++) { log.line[k - 1] = log.line[k]; log.size[k - 1] = log.size[k]; }
        at = log.n - 1;
      }
      if (at >= 0) { log.line[at] = line; log.size[at] = tall ? tall : now; added++; }
      int all = 0; // what has no room any more goes: the oldest
      for (int k = 0; k < log.n; k++) all += pitch(log.size[k]);
      while (log.n > 1 && all > high) {
        all -= pitch(log.size[log.down ? log.n - 1 : 0]);
        if (!log.down) for (int k = 1; k < log.n; k++) { log.line[k - 1] = log.line[k]; log.size[k - 1] = log.size[k]; }
        log.n--;
      }
      if (added > log.n) added = ${SCREEN_LOG_MAX}; // the rest of this text has no room
      line = big + tint;
      used = tall = 0;
      open = false;
    };
    for (int i = 0; i < (int)text.length(); i++) {
      const char c = text[i];
      if (c == '\\r') continue;
      if (c == '\\n') { keep(); continue; }
      const int kind = c == '{' ? word(text, i, end, v) : 0;
      if (kind) {
        if (kind == 1) { tint = text.substring(i, end + 1); line += tint; }
        if (kind == 2 && sizes) { now = base + v; big = text.substring(i, end + 1); line += big; log.mixed = true; }
        if (kind == 5) { log.n = added = 0; line = big + tint; used = tall = 0; }
        i = end;
        open = true;
        continue;
      }
      if (used + cw * now > wide) keep();
      line += c;
      used += cw * now;
      if (now > tall) tall = now;
      open = true;
    }
    if (open) keep();
    // Lines of other heights may leave parts of the old ones: that place is emptied first.
    if (log.mixed) for (int at = 0; at < high; at += ch) this->text(min(y + at, this->high - ch), 1, color, String(""));
    int at = 0;
    for (int k = 0; k < log.n || (!log.mixed && at + pitch(size) <= high); k++) {
      this->text(y + at, size, color, k < log.n ? log.line[k] : String(""));
      at += pitch(k < log.n ? log.size[k] : size);
    }
  }
};
`;
}
// One display's MfScreen. put: C++ that writes t at x, y; wipe: that clears it.
function object(name, c, put, wipe) {
  const s = screenShape(c);
  return `const MfScreen ${name} = { ${s.wide}, ${s.high}, ${s.cw}, ${s.ch}, ${s.gap}, ${s.base}, ${s.sizes},
  [](int x, int y, int size, uint16_t color, const String& t) { ${put} },
  []() { ${wipe} } };`;
}
// The C++ that writes String t with the words in it, or adds it as lines ("" : not needed).
const scrolls = (c) => c.lines === "scroll" || c.lines === "down"; // new lines at the bottom, or at the top
function draw(name, n, build) {
  const c = n.config;
  const s = screenShape(c);
  const size = s.sizes ? sizeOf(c) : 1;
  const y = Number(c.line || 0) * pitchOf(s, size);
  const color = COLORS[c.color] || COLORS.white;
  return scrolls(c)
    ? `static MfScreenLog mfLog; ${c.lines === "down" ? "mfLog.down = true; " : ""}${name}.add(mfLog, ${y}, ${belowOf(n, build?.screens || [])}, ${size}, ${color}, t);`
    : `static bool mfWait = true; if (mfWait) { mfWait = false; ${name}.text(${y}, ${size}, ${color}, String("")); } ${c.clear === "screen" ? `${name}.wipe(); ` : ""}${name}.text(${y}, ${size}, ${color}, t);`;
}
// The same on the PC.
function host(v, n, ctx, target, kind) {
  const c = n.config;
  const s = screenShape(c);
  ctx.textScreen?.({
    text: String(c.text ?? "{{payload}}").replaceAll("{{payload}}", String(v)),
    box: n.id, target, kind, shape: s,
    y: Number(c.line || 0) * pitchOf(s, sizeOf(c)),
    size: s.sizes ? sizeOf(c) : 1,
    color: COLORS[c.color] ? c.color : "white",
    wipe: c.clear === "screen",
    below: scrolls(c) ? belowOf(n, screensOf(ctx.nodes || [])) : null,
    down: c.lines === "down",
  });
}
// What a box shows until its first value: its text with "..." for the value, or that no wire
// goes to it. A black screen looked like a broken one.
const idleText = (n, edges, text) => (edges.some((e) => e.to === n.id) ? text("...") : `No wire to ${n.name || n.label}`);
const idleOf = (n, edges) => idleText(n, edges, (v) => String(n.config.text ?? "{{payload}}").replaceAll("{{payload}}", v));
const quote = (s) => JSON.stringify(String(s)).replace(/[^\x20-\x7e]/g, (ch) => [...Buffer.from(ch, "utf8")].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join(""));
function idle(name, n, edges) {
  const c = n.config, s = screenShape(c), size = s.sizes ? sizeOf(c) : 1;
  return `${name}.text(${Number(c.line || 0) * pitchOf(s, size)}, ${size}, ${COLORS[c.color] || COLORS.white}, String(${quote(idleOf(n, edges))}));`;
}
const hasWords = (text) => /[{\n]|\\n/.test(text);
module.exports = { idle, idleOf, idleText, COLORS, screensOf, engine, object, draw, host, scrolls, hasWords };
