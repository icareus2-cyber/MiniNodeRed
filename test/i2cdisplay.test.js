// Output device → I2C display: SSD1306 OLED or PCF8574 character LCD, one screen
// per address shared by several boxes (each writes its own line).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, analyze, validate } = require("../lib/flow");

const settings = { board: "esp32", ssid: "n", host: "h", profile: "release", ota: false };
const screen = (id, config) => ({
  id,
  type: "output-device",
  label: id,
  config: { device: "i2cdisplay", ...config },
});
const flowOf = (...screens) => ({
  name: "d",
  nodes: [
    { id: "b", type: "test-button", config: {} },
    { id: "t", type: "inject", config: { payload: "21.5", interval: 0 } },
    ...screens,
  ],
  edges: screens.map((s, k) => ({ from: k ? "t" : "b", to: s.id })),
});

test("OLED: two boxes share one screen at 0x3C, each on its own line", () => {
  const r = build(
    flowOf(
      screen("Btn", { line: 0, text: "Button {{payload}}" }),
      screen("Temp", { line: 2, text: "T = {{payload}} C", textSize: "2" }),
    ),
    settings,
  );
  assert.deepEqual(r.libraries, ["Adafruit SSD1306", "Adafruit GFX Library"]);
  assert.match(r.source, /#include <Adafruit_SSD1306.h>/);
  assert.equal(r.source.match(/Adafruit_SSD1306 mfOled3C\(128, 64, &Wire, -1\)/g).length, 2); // guarded by #ifndef
  assert.match(r.source, /#ifndef MF_OLED_3C/);
  assert.equal(r.source.match(/mfOled3C\.begin\(SSD1306_SWITCHCAPVCC, 0x3C\)/g).length, 1); // one setup
  assert.match(r.source, /Wire\.begin\(21, 22\); \/\/ I2C for the display/);
  assert.match(r.source, /mfOled3C\.fillRect\(0, 32, 128, 16, SSD1306_BLACK\)/); // line 2, size 2
  assert.match(r.source, /t\.replace\("\{\{payload\}\}", value\)/);
});

test("LCD 16×2 at 0x27: padded line, a logic value is allowed", () => {
  const r = build(flowOf(screen("Lcd", { screen: "lcd1602", line: 1 })), settings);
  assert.deepEqual(r.libraries, ["LiquidCrystal I2C"]);
  assert.match(r.source, /LiquidCrystal_I2C mfLcd27\(0x27, 16, 2\)/);
  assert.match(r.source, /mfLcd27\.init\(\); mfLcd27\.backlight\(\);/);
  assert.match(r.source, /while \(t\.length\(\) < 16\) t \+= ' ';/);
  assert.match(r.source, /mfLcd27\.setCursor\(0, 1\)/);
  // A push button (on / off) may feed a display (not a motor).
  assert.equal(analyze(flowOf(screen("Lcd", { screen: "lcd1602" })), "esp32").errors.length, 0);
});

test("checks: lines, shared bus and addresses", () => {
  assert.throws(() => validate(flowOf(screen("S", { screen: "lcd1602", line: 2 }))), /Line must be 0 to 1/);
  assert.throws(() => validate(flowOf(screen("S", { textSize: "3", line: 2 }))), /Line must be 0 to 1/);
  // Two pairs of pins: the ESP32's second I2C bus; chips with one controller cannot.
  const pairs = flowOf(screen("A", { sda: 21, scl: 22 }), screen("B", { sda: 16, scl: 17, addr: "0x3D" }));
  assert.deepEqual(analyze(pairs, "esp32").errors, []);
  assert.match(analyze(pairs, "esp8266").errors.join(" "), /share one bus on this board/);
  const three = flowOf(screen("A", { sda: 21, scl: 22 }), screen("B", { sda: 16, scl: 17 }), screen("C", { sda: 25, scl: 26 }));
  assert.match(analyze(three, "esp32").errors.join(" "), /on 3 pairs of pins, but the chip has two I2C buses/);
  const mixed = analyze(flowOf(screen("A", {}), screen("B", { screen: "lcd1602", addr: "0x3C" })), "esp32");
  assert.match(mixed.errors.join(" "), /same I2C address 0x3C but different displays/);
  const same = analyze(flowOf(screen("A", {}), screen("B", {})), "esp32");
  assert.match(same.warnings.join(" "), /write the same line 0/);
});

test("four OLEDs: 0x3C and 0x3D on each of two I2C buses (Wire, Wire1)", () => {
  const oled = (id, sda, scl, addr, line = 0) => screen(id, { sda, scl, addr, line });
  const flow = flowOf(oled("A", 21, 22, "0x3C"), oled("B", 21, 22, "0x3D"), oled("C", 32, 33, "0x3C"), oled("D", 32, 33, "0x3D", 1));
  assert.deepEqual(analyze(flow, "esp32").errors, []);
  const src = build(flow, settings).source;
  assert.match(src, /Adafruit_SSD1306 mfOled3C\(128, 64, &Wire, -1\)/);
  assert.match(src, /Adafruit_SSD1306 mfOled3D\(128, 64, &Wire, -1\)/);
  assert.match(src, /Adafruit_SSD1306 mfOledB3C\(128, 64, &Wire1, -1\)/);
  assert.match(src, /Adafruit_SSD1306 mfOledB3D\(128, 64, &Wire1, -1\)/);
  assert.match(src, /Wire\.begin\(21, 22\);/);
  assert.match(src, /Wire1\.begin\(32, 33\); \/\/ second I2C bus, for the displays on it/);
  assert.match(src, /mfOledB3D\.setCursor\(0, 8\); mfOledB3D\.print\(t\)/);
  assert.match(src, /no OLED at 0x3D on SDA 32 \/ SCL 33/);
  // The second bus is for OLEDs only; a gyroscope or an LCD stays on the first.
  const lcd = flowOf(oled("A", 21, 22, "0x3C"), screen("L", { sda: 32, scl: 33, screen: "lcd1602" }));
  assert.match(analyze(lcd, "esp32").errors.join(" "), /character LCD works on the first I2C bus only/);
  // The ESP32-C3 has one I2C controller.
  assert.match(analyze(flow, "esp32c3").errors.join(" "), /one I2C controller/);
});
