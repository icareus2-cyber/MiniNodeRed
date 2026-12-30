// C++ for screens drawn as 7 text rows (each Display node owns one row):
//  • st7789: built-in colour LCD on SPI (LILYGO TTGO T-Display), Adafruit ST7789 + GFX,
//    used in landscape (240×135), rows 19 px high.
//  • ssd1306: 128×64 monochrome OLED on I2C (Heltec WiFi Kit 32, Lolin32 OLED, or an
//    OLED wired to the board), Adafruit SSD1306 + GFX, rows 9 px high, small text only.
//    The OLED is looked for at start-up (I2C address 0x3C, then 0x3D): when nothing
//    answers, every screen call does nothing, so the firmware runs without it.
// Every function takes the board (its .display) or a display description itself.
// Both drivers give the same calls: mfLcd(row, size, color, text), mfLcdClear(),
// mfLcdPower(on) and mfLcdFlush() (call it from loop(); the OLED sends its buffer
// there, at most every 50 ms). mfLcdFound says whether a screen is there.
const { quoted, LCD_COLORS, lcdPlace } = require("./nodes");
const ROW_HEIGHT = 19; // ST7789 rows (the OLED's are 9 px)
const OLED_ROW = 9;
const disp = (x) => x?.display || x;
const isOled = (x) => disp(x)?.driver === "ssd1306";
const rowHeight = (x) => (isOled(x) ? OLED_ROW : ROW_HEIGHT);
// Characters on one row at text size 1.
const rowChars = (x) => (isOled(x) ? 21 : 39);
const LIBRARIES = {
  st7789: ["Adafruit ST7735 and ST7789 Library", "Adafruit GFX Library"],
  ssd1306: ["Adafruit SSD1306", "Adafruit GFX Library"],
};
const libraries = (x) => LIBRARIES[disp(x)?.driver] || [];
const ST7789_INCLUDES =
  "#include <SPI.h>\n#include <Adafruit_GFX.h>\n#include <Adafruit_ST7789.h>\n";
const includesFor = (x) =>
  isOled(x)
    ? "#include <Wire.h>\n#include <Adafruit_GFX.h>\n#include <Adafruit_SSD1306.h>\n"
    : ST7789_INCLUDES;
// The ST77XX colour names the Display node uses: all "lit" on a monochrome OLED.
const OLED_COLORS = `#ifndef ST77XX_BLACK
#define ST77XX_BLACK 0
#endif
${Object.values(LCD_COLORS)
  .map((c) => `#ifndef ${c}\n#define ${c} 1\n#endif`)
  .join("\n")}`;
function oledGlobals(d) {
  const p = d.pins;
  return `// ${d.builtIn === false ? "I2C OLED, if one is connected" : "Built-in 128×64 SSD1306 OLED"} (I2C SDA ${p.sda}, SCL ${p.scl}${p.rst >= 0 ? `, reset ${p.rst}` : ""}${p.vext >= 0 ? `, power switch ${p.vext} (on when LOW)` : ""}; address 0x3C or 0x3D).
${OLED_COLORS}
Adafruit_SSD1306 mfTft(128, 64, &Wire, -1);
bool mfLcdFound = false, mfLcdDirty = false;
int16_t mfLcdShift = 0; // pixels lower than the row: the lines of mfLcdAdd()
// Writes one line of small text on a row (21 characters), clearing that row first.
void mfLcd(uint8_t row, uint8_t size, uint16_t color, const String& text, int16_t x = 0, int16_t to = 0) {
  if (!mfLcdFound || row > 6) return;
  const int16_t y = row * ${OLED_ROW} + mfLcdShift;
  if (!to || to > mfTft.width()) to = mfTft.width();
  if (x >= to) return;
  mfTft.fillRect(x, y, to - x, ${OLED_ROW}, SSD1306_BLACK);
  if (!x) x = 1;
  mfTft.setTextSize(1);
  mfTft.setTextColor(SSD1306_WHITE);
  mfTft.setCursor(x, y + 1);
  mfTft.print(text.substring(0, (to - x) / 6));
  mfLcdDirty = true;
}
void mfLcdClear() {
  if (!mfLcdFound) return;
  mfTft.clearDisplay();
  mfLcdDirty = true;
}
void mfLcdPower(bool on) {
  if (mfLcdFound) mfTft.ssd1306_command(on ? SSD1306_DISPLAYON : SSD1306_DISPLAYOFF);
}
// Sends the drawing to the OLED (from loop(), at most every 50 ms).
void mfLcdFlush() {
  static unsigned long at = 0;
  if (!mfLcdFound || !mfLcdDirty || millis() - at < 50) return;
  at = millis();
  mfLcdDirty = false;
  mfTft.display();
}
// Looks for the OLED; true when one answered.
bool mfLcdBegin() {
${p.vext >= 0 ? `  pinMode(${p.vext}, OUTPUT);\n  digitalWrite(${p.vext}, LOW); // screen power on\n  delay(50);\n` : ""}${p.rst >= 0 ? `  pinMode(${p.rst}, OUTPUT);\n  digitalWrite(${p.rst}, LOW);\n  delay(10);\n  digitalWrite(${p.rst}, HIGH);\n  delay(10);\n` : ""}  Wire.begin(${p.sda}, ${p.scl});
  for (uint8_t addr : { 0x3C, 0x3D }) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() != 0) continue;
    if (!mfTft.begin(SSD1306_SWITCHCAPVCC, addr, false, false)) return false;
    mfLcdFound = true;
    mfTft.clearDisplay();
    mfTft.setTextWrap(false);
    mfTft.display();
    Serial.printf("OLED found at I2C 0x%02X\\n", addr);
    return true;
  }
  Serial.println(${quoted(d.builtIn === false ? "No I2C OLED found (it is optional)." : "The built-in OLED did not answer on I2C.")});
  return false;
}
`;
}
function tftGlobals(d) {
  const p = d.pins;
  return `// Built-in ${d.width}×${d.height} ST7789 LCD (SPI: MOSI ${p.mosi}, SCLK ${p.sclk}, CS ${p.cs}, DC ${p.dc}, RST ${p.rst}, backlight ${p.backlight}).
Adafruit_ST7789 mfTft(&SPI, ${p.cs}, ${p.dc}, ${p.rst});
const bool mfLcdFound = true;
int16_t mfLcdShift = 0; // pixels lower than the row: the lines of mfLcdAdd()
// Writes one line of text on a row, clearing that row first; long text is cut off.
void mfLcd(uint8_t row, uint8_t size, uint16_t color, const String& text, int16_t x = 0, int16_t to = 0) {
  const int16_t y = 2 + row * ${ROW_HEIGHT} + mfLcdShift;
  const int16_t end = to && to < mfTft.width() ? to : mfTft.width();
  if (x >= end) return;
  mfTft.fillRect(x, y, end - x, 8 * size + 2, ST77XX_BLACK);
  if (!x) x = 4; // a little off the edge
  mfTft.setTextSize(size);
  mfTft.setTextColor(color, ST77XX_BLACK);
  mfTft.setCursor(x, y + 1);
  mfTft.print(text.substring(0, (end - x) / (6 * size)));
}
void mfLcdClear() { mfTft.fillScreen(ST77XX_BLACK); }
void mfLcdPower(bool on) { digitalWrite(${p.backlight}, on ? HIGH : LOW); } // backlight
void mfLcdFlush() {} // drawn at once
`;
}
// A text with places, colours and new lines in it: "{row 3}{left 60}{yellow}Hello\\nWorld".
// The simulation does the same in public/lcdtext.js, where the words are explained.
const LOG_MAX = 13; // small text on the 135 px LCD
const textGlobals = (x) => {
  const oled = isOled(x);
  return `// Writes a text that may hold \\n (next line), {row 3}, {left 60}, {yellow} …, {small}
// {medium} {large} and {clear}.
void mfLcdText(int row, uint8_t size, uint16_t color, const String& text, int16_t x = 0, int16_t to = 0) {
  if (text.indexOf("\\\\n") >= 0) { // typed as two characters
    String t = text;
    t.replace("\\\\n", "\\n");
    mfLcdText(row, size, color, t, x, to);
    return;
  }
  if (text.indexOf('{') < 0 && text.indexOf('\\n') < 0) { mfLcd(row, size, color, text, x, to); return; }
  const int home = row;
  int16_t start = x, at = x;
  bool drawn = false;
  String part;
  auto put = [&](bool always) {
    if (!part.length() && !always) return;
    if (row <= 6) mfLcd(row, size, color, part, at, row == home && at < to ? to : 0);
    at = (at ? at : ${oled ? 1 : 4}) + part.length() * 6${oled ? "" : " * size"};
    drawn = true;
    part = "";
  };
  for (unsigned int i = 0; i < text.length(); i++) {
    const char c = text[i];
    if (c == '\\r') continue;
    if (c == '\\n') {
      put(!drawn); // an empty line clears its row
      row += ${oled ? "1" : "size == 3 ? 2 : 1"};
      at = start;
      drawn = false;
      continue;
    }
    const int end = c == '{' ? text.indexOf('}', i) : -1;
    if (end > 0 && end - (int)i <= 9) {
      const String w = text.substring(i + 1, end);
      const bool toRow = w.startsWith("row ") && w.length() > 4 && w.length() < 7 && isDigit(w[4]) && isDigit(w[w.length() - 1]);
      const bool toLeft = w.startsWith("left ") && w.length() > 5 && w.length() < 9 && isDigit(w[5]) && isDigit(w[w.length() - 1]);
      const int newSize = w == "small" ? 1 : w == "medium" ? 2 : w == "large" ? 3 : 0;
      bool known = true;
      uint16_t newColor = color;
      if (toRow || toLeft || newSize || w == "clear") {}
${Object.entries(LCD_COLORS).map(([k, v]) => `      else if (w == "${k}") newColor = ${v};`).join("\n")}
      else known = false;
      if (known) {
        put(false); // what came before keeps its own colour and size
        if (toRow) { row = w.substring(4).toInt(); at = start; drawn = false; }
        if (toLeft) start = at = w.substring(5).toInt();
        if (newSize) size = newSize;
        if (w == "clear") { mfLcdClear(); drawn = true; }
        color = newColor;
        i = end;
        continue;
      }
    }
    part += c;
  }
  put(!drawn);
}
// A box whose text adds lines: the new one comes under the others, and when its place is
// full they move up; or (down) it comes at the top, and they move down. From its row to row "below" (the next box's; 7: the bottom). Long
// text goes on in the next line. (The simulation: public/lcdtext.js lcdAdd().)
struct MfLcdLog { String line[${LOG_MAX}]; uint8_t size[${LOG_MAX}]; uint8_t n = 0; bool down = false, mixed = false; };
void mfLcdAdd(MfLcdLog& log, int row, int below, uint8_t size, uint16_t color, const String& typed, int16_t x = 0, int16_t to = 0) {
  String text = typed;
  text.replace("\\\\n", "\\n"); // typed as two characters
${oled ? `  size = 1;
  const int high = (below > 6 ? mfTft.height() : below * ${OLED_ROW}) - row * ${OLED_ROW};
  auto pitch = [](int) { return ${OLED_ROW}; };` : `  const int high = (below > 6 ? mfTft.height() - 2 : below * ${ROW_HEIGHT}) - row * ${ROW_HEIGHT};
  auto pitch = [](int s) { return s == 1 ? 10 : s == 2 ? ${ROW_HEIGHT} : 26; };`}
  const int wide = (to ? to : mfTft.width()) - (x ? x : ${oled ? 1 : 4});
  String line, tint, big;       // big: the size word that counts, for the next lines too
  int used = 0, added = 0;      // pixels in this line; lines of this text
  uint8_t now = size, tall = 0; // the size here, and the largest in this line
  bool open = true; // a line that is not in the log yet
  auto put = [&]() {
    int at = log.down ? added : log.n; // down: under the ones of this text, over the older ones
    if (at < ${LOG_MAX}) {
      if (log.n < ${LOG_MAX}) log.n++;
      for (int k = log.n - 1; k > at; k--) { log.line[k] = log.line[k - 1]; log.size[k] = log.size[k - 1]; }
    } else if (log.down) at = -1;
    else {
      for (int k = 1; k < log.n; k++) { log.line[k - 1] = log.line[k]; log.size[k - 1] = log.size[k]; }
      at = log.n - 1;
    }
    if (at >= 0) { log.line[at] = line; log.size[at] = tall ? tall : now; added++; }
    // What has no room any more goes: the oldest.
    int all = 0;
    for (int k = 0; k < log.n; k++) all += pitch(log.size[k]);
    while (log.n > 1 && all > high) {
      all -= pitch(log.size[log.down ? log.n - 1 : 0]);
      if (!log.down) for (int k = 1; k < log.n; k++) { log.line[k - 1] = log.line[k]; log.size[k - 1] = log.size[k]; }
      log.n--;
    }
    if (added > log.n) added = ${LOG_MAX}; // the rest of this text has no room
    line = big + tint;
    used = tall = 0;
    open = false;
  };
  for (unsigned int i = 0; i < text.length(); i++) {
    const char c = text[i];
    if (c == '\\r') continue;
    if (c == '\\n') { put(); continue; }
    const int end = c == '{' ? text.indexOf('}', i) : -1;
    if (end > 0 && end - (int)i <= 9) {
      const String w = text.substring(i + 1, end);
      const bool tinted = ${Object.keys(LCD_COLORS).map((k) => `w == "${k}"`).join(" || ")};
      if (tinted) line += tint = "{" + w + "}";
      if (w == "clear") { log.n = added = 0; line = big + tint; used = tall = 0; }
      const int newSize = ${oled ? "0" : `w == "small" ? 1 : w == "medium" ? 2 : w == "large" ? 3 : 0`};
      if (newSize) { now = newSize; big = "{" + w + "}"; line += big; log.mixed = true; }
      // (places: not in a list of lines)
      const bool place = (w.startsWith("row ") && w.length() > 4 && w.length() < 7 && isDigit(w[4]) && isDigit(w[w.length() - 1])) ||
                    (w.startsWith("left ") && w.length() > 5 && w.length() < 9 && isDigit(w[5]) && isDigit(w[w.length() - 1]));
      if (tinted || place || w == "clear" || w == "small" || w == "medium" || w == "large") { i = end; open = true; continue; }
    }
    if (used + 6 * now > wide) put();
    line += c;
    used += 6 * now;
    if (now > tall) tall = now;
    open = true;
  }
  if (open) put();
  // Lines of other heights may leave parts of the old ones: that place is emptied first.
  if (log.mixed) mfTft.fillRect(x, ${oled ? "" : "2 + "}row * ${oled ? OLED_ROW : ROW_HEIGHT}, (to ? to : mfTft.width()) - x, high, ${oled ? "SSD1306_BLACK" : "ST77XX_BLACK"});
  int y = 0;
  for (int k = 0; k < log.n || (!log.mixed && y + pitch(size) <= high); k++) {
    mfLcdShift = y;
    mfLcdText(row, size, color, k < log.n ? log.line[k] : String(""), x, to);
    y += pitch(k < log.n ? log.size[k] : size);
  }
  mfLcdShift = 0;
}
`;
};
const globals = (x) => (isOled(x) ? oledGlobals(disp(x)) : tftGlobals(disp(x))) + textGlobals(x);
// Start-up: the screen, then the boot text of Display nodes.
const { idleText } = require("./screenfw");
function setup(x, flow = { nodes: [] }) {
  const d = disp(x);
  const boot = flow.nodes
    .filter((n) => n.type === "display" && n.config.initial)
    .map(
      (n) =>
        `  ${/[{\n]/.test(bootText(n)) ? "mfLcdText" : "mfLcd"}(${n.config.row}, ${n.config.size}, ${LCD_COLORS[n.config.color]}, ${quoted(bootText(n))}${lcdPlace(n, flow.nodes.filter((m) => m.type === "display"))});`,
    );
  // Nothing in the program writes on it: it says so. A dark screen looked like a broken one.
  const drawn = flow.nodes.some((n) => n.type === "display" || (n.type === "output-device" && n.config?.device === "i2cdisplay") || (n.type === "arduino" && /\bmf(?:Lcd|Tft)/.test(Object.values(n.config || {}).join("\n"))));
  for (const n of flow.nodes)
    if (n.type === "display" && !n.config.initial)
      boot.push(`  mfLcdText(${n.config.row}, ${n.config.size}, ${LCD_COLORS[n.config.color]}, ${quoted(idleText(n, flow.edges || [], (v) => (n.config.label || "") + v))}${lcdPlace(n, flow.nodes.filter((m) => m.type === "display"))});`);
  if (!drawn && flow.nodes.length)
    boot.push(
      `  mfLcd(0, 2, ${LCD_COLORS.cyan}, ${quoted("Screen works")});`,
      `  mfLcd(2, 1, ${LCD_COLORS.white}, ${quoted(String(flow.name || "").normalize("NFKD").replace(/[^\x20-\x7e]/g, "-").slice(0, 38))});`,
      `  mfLcd(4, 1, ${LCD_COLORS.white}, ${quoted("No Display box in it")});`,
    );
  if (isOled(d)) return `  mfLcdBegin();\n${boot.join("\n")}`;
  const p = d.pins;
  return `  SPI.begin(${p.sclk}, -1, ${p.mosi}, ${p.cs});
  mfTft.init(${d.height}, ${d.width}); // panel is ${d.height}×${d.width} in portrait
  mfTft.setRotation(1); // landscape 240×135
  mfTft.setTextWrap(false);
  mfTft.fillScreen(ST77XX_BLACK);
  pinMode(${p.backlight}, OUTPUT);
  digitalWrite(${p.backlight}, HIGH); // backlight on
${boot.join("\n")}`;
}
const loop = () => "mfLcdFlush();";
// {address} in a Display's boot text: the board's IP address, once it has one and each time
// it changes, so that its web page can be opened from what the screen says.
const ADDRESS = "{address}";
const wantsAddress = (n) => n.type === "display" && String(n.config.initial || "").includes(ADDRESS);
const bootText = (n) => (wantsAddress(n) ? "Joining WiFi..." : n.config.initial);
// hotspot: the board's own network, at its own address until it has joined a router.
function addressLoop(nodes, hotspot = false) {
  const list = nodes.filter(wantsAddress);
  if (!list.length) return "";
  const shows = nodes.filter((m) => m.type === "display");
  const draw = list.map((n) => {
    const [before, ...rest] = n.config.initial.split(ADDRESS);
    return ` mfLcd(${n.config.row}, ${n.config.size}, ${LCD_COLORS[n.config.color]}, String(${quoted(before)}) + mfNow + ${quoted(rest.join(ADDRESS))}${lcdPlace(n, shows)});`;
  });
  return `{ static String mfShown; static unsigned long mfAt = 0; if (millis() - mfAt >= 1000UL) { mfAt = millis(); String mfNow = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : ${hotspot ? "WiFi.softAPIP().toString()" : 'String("")'}; if (mfNow.length() && mfNow != mfShown) { mfShown = mfNow;${draw.join("")} } } }`;
}
// Test-terminal commands for the screen (debug builds).
const shell = `  if (cmd == "lcd") {
    String a = mfWord(rest);
    if (a == "clear") { mfLcdClear(); return "display cleared"; }
    long row;
    if (!mfInt(a, row) || row < 0 || row > 6) return "error: lcd <row 0-6> <text> | lcd clear";
    mfLcdText(row, 2, ST77XX_WHITE, rest);
    return String("row ") + row + " = " + rest;
  }
`;
// Kept for older callers: the ST7789 includes.
const includes = ST7789_INCLUDES;
module.exports = {
  includes,
  includesFor,
  globals,
  setup,
  loop,
  addressLoop,
  shell,
  libraries,
  isOled,
  rowHeight,
  rowChars,
  ROW_HEIGHT,
};
