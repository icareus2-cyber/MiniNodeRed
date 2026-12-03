// RGB LED / LED strip (WS2812, WS2812B, SK6812 "NeoPixel"): the part "rgbled"
// (lib/parts.js), written by an Output pin node through the node type "rgb-write"
// (lib/nodes.js). Uses the Adafruit NeoPixel library (installed on the first build).
//
// A colour message is one of:
//   red · green · blue · white · yellow · cyan · magenta · orange · purple · pink · off
//   #ff8000 · ff8000 · 255,128,0 · on / 1 / true (white) · off / 0 / false (dark)
//   3:red          only LED 3 (0 = the first); without "n:" every LED
//   {"r":255,"g":128,"b":0}  {"color":"#ff8000","led":3}  {"brightness":80}
// "brightness" (0–255) changes the strip's brightness; it may come with a colour.

const NAMES = {
  red: [255, 0, 0],
  green: [0, 255, 0],
  blue: [0, 0, 255],
  white: [255, 255, 255],
  yellow: [255, 255, 0],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  orange: [255, 128, 0],
  purple: [128, 0, 255],
  pink: [255, 64, 160],
  on: [255, 255, 255],
  off: [0, 0, 0],
  black: [0, 0, 0],
};
const ORDERS = {
  GRB: "GRB (WS2812 / WS2812B, most LEDs and strips)",
  RGB: "RGB",
  BRG: "BRG",
  RBG: "RBG",
  GBR: "GBR",
  BGR: "BGR",
};
const clamp = (x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0)));

// { rgb: [r, g, b] | null, led: -1 | n, brightness: -1 | 0–255 } or null (not a colour).
function parse(value) {
  let v = String(value ?? "").trim();
  let led = -1;
  let brightness = -1;
  if (v.startsWith("{")) {
    let j;
    try {
      j = JSON.parse(v);
    } catch {
      return null;
    }
    if (!j || typeof j !== "object") return null;
    if (Number.isFinite(Number(j.led)) && j.led !== null && j.led !== "") led = Math.max(0, Math.trunc(Number(j.led)));
    if (j.brightness !== undefined) brightness = clamp(j.brightness);
    if (j.r !== undefined || j.g !== undefined || j.b !== undefined)
      return { rgb: [clamp(j.r), clamp(j.g), clamp(j.b)], led, brightness };
    if (j.color !== undefined) {
      const c = parse(String(j.color));
      return c?.rgb ? { rgb: c.rgb, led, brightness } : null;
    }
    return brightness >= 0 ? { rgb: null, led, brightness } : null;
  }
  const m = /^(\d+)\s*:\s*(.*)$/.exec(v);
  if (m) {
    led = Number(m[1]);
    v = m[2];
  }
  const s = v.toLowerCase();
  if (s === "1" || s === "true") return { rgb: NAMES.on, led, brightness };
  if (s === "0" || s === "false") return { rgb: NAMES.off, led, brightness };
  if (NAMES[s]) return { rgb: NAMES[s], led, brightness };
  const hex = /^#?([0-9a-f]{6})$/.exec(s);
  if (hex) {
    const x = parseInt(hex[1], 16);
    return { rgb: [(x >> 16) & 255, (x >> 8) & 255, x & 255], led, brightness };
  }
  const parts = s.split(",").map((t) => t.trim());
  if (parts.length === 3 && parts.every((t) => /^\d{1,3}$/.test(t)))
    return { rgb: parts.map(clamp), led, brightness };
  return null;
}
const hexOf = (rgb) => "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("");

// ── Firmware ──
const includes = "#include <Adafruit_NeoPixel.h>\n";
const LIBRARY = "Adafruit NeoPixel";
// The colour parser, once in the sketch (C++ version of parse() above).
const PARSER = `#ifndef MF_RGB_PARSE
#define MF_RGB_PARSE
// A colour from a message (lib/rgbfw.js): red, #ff8000, ff8000, 255,128,0, on / off,
// "3:red" (LED 3 only), {"r":255,"g":128,"b":0}, {"color":"red","led":3}, {"brightness":80}.
// Returns 0: not a colour; 1: a colour in r, g, b; 2: only a brightness. led -1 = every LED.
long mfRgbKey(const String& v, const char* key, long missing) {
  int at = v.indexOf(String("\\"") + key + "\\"");
  if (at < 0) return missing;
  at = v.indexOf(':', at);
  if (at < 0) return missing;
  return v.substring(at + 1).toInt();
}
int mfRgbParse(String v, uint8_t& r, uint8_t& g, uint8_t& b, int& led, int& bright) {
  v.trim();
  led = -1;
  bright = -1;
  if (v.startsWith("{")) {
    long n = mfRgbKey(v, "led", -1);
    if (n >= 0) led = n;
    long br = mfRgbKey(v, "brightness", -1);
    if (br >= 0) bright = br > 255 ? 255 : br;
    if (v.indexOf("\\"r\\"") >= 0 || v.indexOf("\\"g\\"") >= 0 || v.indexOf("\\"b\\"") >= 0) {
      r = constrain(mfRgbKey(v, "r", 0), 0, 255); g = constrain(mfRgbKey(v, "g", 0), 0, 255); b = constrain(mfRgbKey(v, "b", 0), 0, 255);
      return 1;
    }
    int at = v.indexOf("\\"color\\"");
    if (at >= 0) {
      int q1 = v.indexOf('"', v.indexOf(':', at) + 1), q2 = q1 < 0 ? -1 : v.indexOf('"', q1 + 1);
      int keepLed = led, keepBright = bright, ignored;
      if (q2 > q1 && mfRgbParse(v.substring(q1 + 1, q2), r, g, b, ignored, ignored) == 1) { led = keepLed; bright = keepBright; return 1; }
      return 0;
    }
    return bright >= 0 ? 2 : 0;
  }
  int colon = v.indexOf(':');
  if (colon > 0 && v[0] >= '0' && v[0] <= '9') { led = v.substring(0, colon).toInt(); v = v.substring(colon + 1); v.trim(); }
  String s = v;
  s.toLowerCase();
  static const struct { const char* name; uint8_t r, g, b; } names[] = {
${Object.entries(NAMES)
  .map(([n, [r, g, b]]) => `    {"${n}", ${r}, ${g}, ${b}},`)
  .join("\n")}
    {"1", 255, 255, 255}, {"true", 255, 255, 255}, {"0", 0, 0, 0}, {"false", 0, 0, 0},
  };
  for (const auto& c : names)
    if (s == c.name) { r = c.r; g = c.g; b = c.b; return 1; }
  if (s.startsWith("#")) s = s.substring(1);
  bool hex = s.length() == 6;
  for (unsigned k = 0; hex && k < s.length(); k++) hex = isxdigit((unsigned char)s[k]);
  if (hex) { uint32_t x = strtoul(s.c_str(), NULL, 16); r = x >> 16; g = x >> 8; b = x; return 1; }
  int c1 = s.indexOf(','), c2 = c1 < 0 ? -1 : s.indexOf(',', c1 + 1);
  if (c1 > 0 && c2 > c1 && s.indexOf(',', c2 + 1) < 0) {
    r = constrain(s.substring(0, c1).toInt(), 0, 255); g = constrain(s.substring(c1 + 1, c2).toInt(), 0, 255); b = constrain(s.substring(c2 + 1).toInt(), 0, 255);
    return 1;
  }
  return 0;
}
#endif`;
const label = (n) => String(n.label || "RGB LED").replace(/[\r\n*/]/g, " ");
function globals(n, i) {
  const c = n.config;
  return `${PARSER}
// ${label(n)}: ${c.count} WS2812 LED${c.count > 1 ? "s" : ""} on GPIO ${c.pin} (${c.order}).
Adafruit_NeoPixel mfRgb${i}(${c.count}, ${c.pin}, NEO_${c.order} + NEO_KHZ800);`;
}
const setup = (n, i) =>
  `mfRgb${i}.begin(); mfRgb${i}.setBrightness(${n.config.brightness}); mfRgb${i}.clear(); mfRgb${i}.show();`;
const body = (n, i) => `uint8_t r = 0, g = 0, b = 0; int led, bright;
  int got = mfRgbParse(value, r, g, b, led, bright);
  if (!got) return; // not a colour
  if (bright >= 0) mfRgb${i}.setBrightness(bright);
  if (got == 1) {
    uint32_t c = mfRgb${i}.Color(r, g, b);
    if (led < 0) mfRgb${i}.fill(c);
    else if (led < (int)mfRgb${i}.numPixels()) mfRgb${i}.setPixelColor(led, c);
  }
  mfRgb${i}.show();`;

// Boards: ESP32 / ESP8266 / Pico (Arduino builds). Not the Realtek BW16 (the library
// has no Ameba support) or Linux boards (their runtime has no WS2812 driver yet).
function check(nodes, board) {
  const errors = [];
  const rgb = nodes.filter((n) => n.type === "rgb-write");
  if (!rgb.length) return errors;
  if (board.family === "ameba" || board.linux)
    errors.push(`${rgb[0].label}: RGB LEDs (WS2812) work on ESP32, ESP8266 and Raspberry Pi Pico boards, not on ${board.label}.`);
  const byPin = new Map();
  for (const n of rgb) {
    const other = byPin.get(n.config.pin);
    if (other) errors.push(`${n.label} and ${other.label} both drive the RGB LEDs on GPIO ${n.config.pin}: wire every colour into one Output pin node.`);
    byPin.set(n.config.pin, n);
  }
  return errors;
}

module.exports = { NAMES, ORDERS, parse, hexOf, includes, LIBRARY, PARSER, globals, setup, body, check };
