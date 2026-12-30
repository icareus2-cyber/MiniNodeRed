// E-paper displays on SPI with the SSD1680 chip: the part "epaper" (lib/parts.js). Its boxes
// run as "tft-write" (lib/tftfw.js), so lines, words and sizes are those of the colour
// displays; only the C++ class behind them is this one. No library but Adafruit GFX.
//
// Commands as in the SSD1680 data sheet and WeAct Studio's own examples
// (https://github.com/WeActStudio/WeActStudio.EpaperModule). What is written goes into the
// board's memory first; tick(), in loop(), sends it when the texts have been quiet for a
// moment and then only looks at BUSY now and then: the program never stands still for the
// 4 to 27 s that a refresh takes.
//
// wide: the dots that can be seen; the chip's memory always has rows of 128 (16 bytes).
const PAPER = {
  weact29r_128x296: { label: 'WeAct 2.9" black / white / red, 296×128', w: 128, h: 296, red: true, driver: "epaper" },
  weact29_128x296: { label: 'WeAct 2.9" black / white, 296×128', w: 128, h: 296, red: false, driver: "epaper" },
  weact213r_122x250: { label: 'WeAct 2.13" black / white / red, 250×122', w: 122, h: 250, red: true, driver: "epaper" },
  weact213_122x250: { label: 'WeAct 2.13" black / white, 250×122', w: 122, h: 250, red: false, driver: "epaper" },
};
const DEFAULT = "weact29r_128x296";
const CLASS = `#ifndef MF_EPAPER
#define MF_EPAPER
// E-paper with the SSD1680 (lib/epaperfw.js).
class MfEpaper : public Adafruit_GFX {
 public:
  MfEpaper(int w, int h, bool red, bool fast, uint32_t every, int cs, int dc, int rst, int busy, int sck, int mosi, SPIClass* spi)
    : Adafruit_GFX(w, h), red(red), fast(fast && !red), every(every), cs(cs), dc(dc), rst(rst), busy(busy), sck(sck), mosi(mosi), spi(spi) {}
  void begin() {
    size = 16u * HEIGHT;
    ink = (uint8_t*)malloc(size);
    if (red || fast) other = (uint8_t*)malloc(size); // the red dots, or the picture before this one
    if (!ink || ((red || fast) && !other)) { Serial.println("e-paper: not enough memory"); free(ink); ink = nullptr; return; }
    memset(ink, 0xFF, size);
    if (other) memset(other, red ? 0x00 : 0xFF, size);
    if (cs >= 0) { pinMode(cs, OUTPUT); digitalWrite(cs, HIGH); }
    pinMode(dc, OUTPUT);
    if (rst >= 0) { pinMode(rst, OUTPUT); digitalWrite(rst, HIGH); }
    if (busy >= 0) pinMode(busy, INPUT);
    if (!spi) { pinMode(sck, OUTPUT); pinMode(mosi, OUTPUT); digitalWrite(sck, LOW); }
    touch(); // the first picture after the start, also when it is empty
  }
  // Colours as on the colour displays: 0 is the paper, reds are red, all others black.
  void drawPixel(int16_t x, int16_t y, uint16_t c) override {
    if (!ink || x < 0 || y < 0 || x >= _width || y >= _height) return;
    int16_t t;
    if (rotation == 1) { t = x; x = WIDTH - 1 - y; y = t; }
    else if (rotation == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
    else if (rotation == 3) { t = x; x = y; y = HEIGHT - 1 - t; }
    const uint32_t at = 16u * y + x / 8;
    const uint8_t bit = 0x80 >> (x & 7);
    const bool r = red && (c >> 11) >= 24 && ((c >> 5) & 63) < 45;
    put(ink[at], bit, c == 0 || r); // 1: white
    if (red) put(other[at], bit, r);
  }
  void fillScreen(uint16_t c) override {
    for (int16_t y = 0; y < _height; y++) for (int16_t x = 0; x < _width; x++) drawPixel(x, y, c);
  }
  void tick() {
    if (!ink) return;
    const uint32_t now = millis();
    if (showing) {
      if (now - began < 200) return;
      const bool done = busy >= 0 ? digitalRead(busy) == LOW : now - began > (red ? 30000UL : 6000UL);
      if (!done && now - began < 60000UL) return;
      if (!done) Serial.println("e-paper: BUSY stays on. Check its wires and the panel chosen.");
      command(0x10); data(0x01); // sleep: the picture stays, without current
      showing = false;
      ended = now;
      return;
    }
    if (!dirty || (now - changed < 700 && now - first < 5000)) return; // more lines may follow
    if (painted && now - ended < every) return;
    dirty = false;
    const uint32_t is = sum();
    if (painted && is == shown) return; // the same picture as before
    shown = is;
    send();
  }

 private:
  bool red, fast;
  uint32_t every;
  int cs, dc, rst, busy, sck, mosi;
  SPIClass* spi;
  uint8_t *ink = nullptr, *other = nullptr;
  size_t size = 0;
  bool dirty = false, showing = false, painted = false;
  uint32_t first = 0, changed = 0, began = 0, ended = 0, shown = 0;
  int turn = 0;

  void touch() {
    changed = millis();
    if (!dirty) { dirty = true; first = changed; }
  }
  void put(uint8_t& b, uint8_t bit, bool on) {
    if (((b & bit) != 0) == on) return;
    b ^= bit;
    touch();
  }
  uint32_t sum() {
    uint32_t h = 2166136261UL;
    for (size_t i = 0; i < size; i++) { h = (h ^ ink[i]) * 16777619UL; if (red) h = (h ^ other[i]) * 16777619UL; }
    return h;
  }
  void bytes(const uint8_t* p, size_t n, bool isData) {
    digitalWrite(dc, isData ? HIGH : LOW);
    if (spi) spi->beginTransaction(SPISettings(4000000, MSBFIRST, SPI_MODE0));
    if (cs >= 0) digitalWrite(cs, LOW);
    for (size_t i = 0; i < n; i++) {
      if (spi) { spi->transfer(p[i]); continue; }
      for (uint8_t b = 0x80; b; b >>= 1) { digitalWrite(mosi, p[i] & b ? HIGH : LOW); digitalWrite(sck, HIGH); digitalWrite(sck, LOW); }
    }
    if (cs >= 0) digitalWrite(cs, HIGH);
    if (spi) spi->endTransaction();
  }
  void command(uint8_t c) { bytes(&c, 1, false); }
  void data(uint8_t d) { bytes(&d, 1, true); }
  void idle(uint32_t most) {
    const uint32_t t = millis();
    do delay(1); while (busy >= 0 && digitalRead(busy) == HIGH && millis() - t < most);
  }
  void home() {
    command(0x4E); data(0);
    command(0x4F); data(0); data(0);
  }
  void send() {
    // Every tenth time the slow way: it takes away what stays of older pictures.
    const bool quick = fast && painted && turn % 10 != 0;
    turn++;
    if (rst >= 0) { digitalWrite(rst, LOW); delay(10); digitalWrite(rst, HIGH); delay(10); idle(300); }
    command(0x12); // start afresh
    delay(10);
    idle(300);
    const int last = HEIGHT - 1;
    command(0x01); data(last & 255); data(last >> 8); data(0); // rows
    command(0x11); data(0x03); // left to right, top to bottom
    command(0x44); data(0); data(15);
    command(0x45); data(0); data(0); data(last & 255); data(last >> 8);
    command(0x3C); data(quick ? 0x80 : 0x05); // the edge
    command(0x18); data(0x80); // its own thermometer
    command(0x21); data(0x00); data(0x80);
    home(); command(0x24); bytes(ink, size, true);
    home(); command(0x26); bytes(red || quick ? other : ink, size, true);
    command(0x22); data(quick ? 0xFF : 0xF7);
    command(0x20);
    if (fast) memcpy(other, ink, size);
    began = millis();
    showing = painted = true;
  }
};
#endif`;
const everyOf = (c) => Math.max(0, Math.min(86400, Number(c.every ?? 30) || 0)) * 1000;
const object = (name, c, p, hard) =>
  `MfEpaper ${name}(${p.w}, ${p.h}, ${p.red}, ${c.refresh === "fast" && !p.red}, ${everyOf(c)}UL, ${c.cs}, ${c.dc}, ${c.rst}, ${c.busy ?? -1}, ${c.sclk}, ${c.mosi}, ${hard ? "&mfTftSpi" : "nullptr"});`;
const help =
  "E-paper display on SPI: the picture stays without current. Wires: VCC to 3.3 V, GND, SDA to the MOSI pin, SCL to the SCK pin, CS, D/C, RES and BUSY. One refresh takes about 15 to 27 s with red and about 4 s with black and white (the screen flashes meanwhile, which is normal), so it suits values that change slowly: temperature, a price tag, a name plate; not a clock with seconds. The program goes on during a refresh. For daily use let it refresh at most every 180 s or more, and at least once a day. Keep it out of strong sun.";
module.exports = { PAPER, DEFAULT, CLASS, object, help };
