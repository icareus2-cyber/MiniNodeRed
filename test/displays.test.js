// Displays: OLED, LCD and colour displays on SPI (lib/tftfw.js, public/displays.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate, analyze } = require("../lib/flow");
const { partCatalog } = require("../lib/parts");
const tft = require("../lib/tftfw");
const { DISPLAY_KINDS, displayGridOf, partLook, shortName } = require("../public/displays");
const { PART_PICS } = require("../public/partpics");
const flow = (type, config, pins, lines = [{ line: 0 }]) =>
  validate({
    name: "d",
    parts: [{ id: "p", type, name: "Screen", pins, config }],
    nodes: [
      { id: "i", type: "inject", label: "I", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
      ...lines.map((c, k) => ({ id: "o" + k, type: "pin-out", label: "O" + k, x: 200, y: 100 * k, config: { kind: type, signal: "text", pin: type === "tftdisplay" ? (pins.dc ?? 2) : pins.sda, ...c } })),
    ],
    edges: lines.map((c, k) => ({ from: "i", to: "o" + k })),
  });
const TFT = { sclk: 18, mosi: 23, dc: 2, cs: 5, rst: 4, bl: -1 };
const made = (f, board = "esp32") => build(f, { board, ssid: "", password: "", host: "", network: false, profile: "release" });

test("each display in PARTS is a part with settings there are, and a picture", () => {
  const parts = Object.fromEntries((Array.isArray(partCatalog()) ? partCatalog() : Object.entries(partCatalog()).map(([type, d]) => ({ type, ...d }))).map((d) => [d.type, d]));
  for (const [label, type, config, pic] of DISPLAY_KINDS) {
    for (const [key, v] of Object.entries(config)) assert.ok(Object.hasOwn(parts[type].fields.find((f) => f.key === key).options, v), label);
    assert.ok(PART_PICS[pic] && PART_PICS[partLook({ type, config })], label);
  }
});
test("the page and the firmware count the same lines and characters", () => {
  for (const panel of Object.keys(tft.PANELS))
    for (const rotation of ["0", "1"])
      for (const size of [1, 2, 3, 5]) assert.deepEqual(displayGridOf("tftdisplay", { panel, rotation }, size), tft.gridOf({ panel, rotation, size }), panel);
  assert.deepEqual(displayGridOf("i2cdisplay", { screen: "oled13" }, 1), [8, 21]);
  assert.equal(shortName("temperature", "DHT22"), "Temp");
  assert.equal(shortName("level", "Button"), "Button");
});
test("a colour display: its driver, one start for all its lines, each line in its place", () => {
  const f = flow("tftdisplay", { panel: "ili9341_240x320" }, TFT, [{ line: 0, text: "T {{payload}}" }, { line: 1, color: "red", tftSize: "2" }]);
  assert.deepEqual(analyze(f, "esp32").errors, []);
  const fw = made(f);
  assert.deepEqual(fw.libraries, ["Adafruit ILI9341", "Adafruit GFX Library"]);
  assert.match(fw.source, /Adafruit_ILI9341 mfTft2\(&mfTftSpi, 2, 5, 4\);/); // DC before CS
  assert.equal(fw.source.match(/mfTft2\.begin\(\)/g).length, 1);
  assert.match(fw.source, /setTextColor\(0xF800, 0\); mfTft2\.setCursor\(0, 18\)/);
  assert.match(made(flow("tftdisplay", { panel: "st7789_240x240" }, { ...TFT, cs: -1 })).source, /init\(240, 240, SPI_MODE3\)/);
  assert.match(made(flow("tftdisplay", { panel: "st7735_128x160" }, { sclk: 14, mosi: 13, dc: 2, cs: 5, rst: 4, bl: -1 }), "esp8266").source, /Adafruit_ST7735 mfTft2\(5, 2, 13, 14, 4\);/);
});
test("a line below the display is refused", () => {
  assert.throws(() => made(flow("tftdisplay", { panel: "st7735_80x160", rotation: "1" }, TFT, [{ line: 9 }])), /Line must be 0 to/);
});
test("the 1.3 inch OLED has the SH1106 driver", () => {
  const fw = made(flow("i2cdisplay", { screen: "oled13" }, { sda: 21, scl: 22 }));
  assert.ok(fw.libraries.includes("Adafruit SH110X") && !fw.libraries.includes("Adafruit SSD1306"));
  assert.match(fw.source, /Adafruit_SH1106G mfOled3C\(128, 64, &Wire, -1\)/);
  assert.match(fw.source, /mfOled3C\.begin\(0x3C, true\)/);
});
