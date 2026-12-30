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
// ── E-paper (lib/epaperfw.js, example #84) ──
const { PAPER } = require("../lib/epaperfw");
const { hasRedInk } = require("../public/displays");
const paper = (config = {}, lines = [{ line: 0 }], pins = {}) =>
  validate({
    name: "e",
    parts: [{ id: "p", type: "epaper", name: "Paper", pins: { sclk: 12, mosi: 11, dc: 9, cs: 10, rst: 8, busy: 7, ...pins }, config: { panel: "weact29r_128x296", ...config } }],
    nodes: [
      { id: "i", type: "inject", label: "I", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
      ...lines.map((c, k) => ({ id: "o" + k, type: "pin-out", label: "O" + k, x: 200, y: 100 * k, config: { kind: "epaper", signal: "text", pin: pins.dc ?? 9, ...c } })),
    ],
    edges: lines.map((c, k) => ({ from: "i", to: "o" + k })),
  });
test("e-paper: one class, one object, sent from loop(); only the GFX library", () => {
  const f = paper({}, [{ line: 0, ink: "red", tftSize: "3" }, { line: 2 }]);
  assert.deepEqual(analyze(f, "esp32s3-n16r8").errors, []);
  const { source, libraries } = made(f, "esp32s3-n16r8");
  assert.deepEqual(libraries, ["Adafruit GFX Library"]);
  assert.equal(source.match(/class MfEpaper/g).length, 1);
  assert.match(source, /MfEpaper mfTft9\(128, 296, true, false, 30000UL, 10, 9, 8, 7, 12, 11, &mfTftSpi\);/);
  assert.equal(source.match(/mfTft9\.tick\(\);/g).length, 1);
  assert.match(source, /setTextSize\(3\); mfTft9\.setTextColor\(0xF800, 0\)/);
  assert.match(source, /setTextSize\(2\); mfTft9\.setTextColor\(0xFFFF, 0\); mfTft9\.setCursor\(0, 36\)/);
  assert.match(made(paper({ panel: "weact213_122x250", refresh: "fast", every: 0 }, undefined, { sclk: 14, mosi: 13, dc: 4, cs: 15, rst: 2, busy: 5 }), "esp8266").source, /MfEpaper mfTft4\(122, 250, false, true, 0UL, 15, 4, 2, 5, 14, 13, nullptr\);/);
  assert.match(made(paper({ refresh: "fast" }), "esp32s3-n16r8").source, /true, false, 30000UL/, "red has no fast refresh");
});
test("e-paper: the page knows its size and which panel has red", () => {
  for (const [panel, p] of Object.entries(PAPER)) {
    assert.equal(hasRedInk({ panel }), p.red, panel);
    for (const rotation of ["0", "1"]) for (const size of [1, 2, 3]) assert.deepEqual(displayGridOf("epaper", { panel, rotation }, size), tft.gridOf({ panel, rotation, size }), panel);
  }
  assert.throws(() => made(paper({}, [{ line: 7 }]), "esp32s3-n16r8"), /Line must be 0 to 6/);
});
test("e-paper: an imitated SSD1680 gets the picture, rarely, and loop() never waits for it", { skip: require("node:child_process").spawnSync("g++", ["--version"]).error && "no g++ here" }, () => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "epd-"));
  const at = (f) => require("node:path").join(dir, f);
  require("node:fs").writeFileSync(at("cls.h"), require("../lib/epaperfw").CLASS);
  const run = (cmd, args) => require("node:child_process").spawnSync(cmd, args, { encoding: "utf8" });
  const made = run("g++", ["-std=c++17", "-I", dir, "-o", at("t"), require("node:path").join(__dirname, "fixtures/epaper.cpp")]);
  assert.equal(made.status, 0, made.stderr);
  const out = run(at("t"), []);
  assert.equal(out.status, 0, out.stdout);
  require("node:fs").rmSync(dir, { recursive: true, force: true });
});
