// RGB LED / strip part (WS2812, lib/rgbfw.js): colours, firmware, boards, simulator.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const rgbfw = require("../lib/rgbfw");
const { build, analyze, validate } = require("../lib/flow");

const flowOf = (pin = 21, config = {}, board = "esp32s3-eth") => ({
  name: "rgb",
  board,
  mqtt: false,
  nodes: [
    { id: "t", type: "terminal", label: "Terminal", x: 0, y: 0, config: { command: "rgb" } },
    { id: "o", type: "pin-out", label: "RGB LED", x: 200, y: 0, name: `RGB${pin}`, config: { kind: "rgbled", signal: "color", pin } },
  ],
  edges: [{ from: "t", to: "o" }],
  parts: [{ id: "p1", type: "rgbled", name: "RGB LED", pins: { pin }, config }],
});

test("colours: names, #rrggbb, r,g,b, on / off, one LED, JSON and brightness", () => {
  const p = rgbfw.parse;
  assert.deepEqual(p("red"), { rgb: [255, 0, 0], led: -1, brightness: -1 });
  assert.deepEqual(p(" Orange ").rgb, [255, 128, 0]);
  assert.deepEqual(p("#00ff80").rgb, [0, 255, 128]);
  assert.deepEqual(p("00FF80").rgb, [0, 255, 128]);
  assert.deepEqual(p("255, 300,7").rgb, [255, 255, 7]);
  assert.deepEqual(p("1").rgb, [255, 255, 255]);
  assert.deepEqual(p("off").rgb, [0, 0, 0]);
  assert.deepEqual(p("3:blue"), { rgb: [0, 0, 255], led: 3, brightness: -1 });
  assert.deepEqual(p('{"r":10,"g":20,"b":30,"brightness":80}'), { rgb: [10, 20, 30], led: -1, brightness: 80 });
  assert.deepEqual(p('{"color":"#ff0000","led":2}'), { rgb: [255, 0, 0], led: 2, brightness: -1 });
  assert.deepEqual(p('{"brightness":300}'), { rgb: null, led: -1, brightness: 255 });
  for (const bad of ["", "hello", "#12345", "1,2", "{}", "{bad"]) assert.equal(p(bad), null, bad);
  assert.equal(rgbfw.hexOf([255, 128, 0]), "#ff8000");
});

test("firmware: one NeoPixel object per part, the parser once, the library installed", () => {
  const two = flowOf(21, { count: 8, order: "RGB", brightness: 120 });
  two.nodes.push(
    { id: "t2", type: "terminal", label: "T2", x: 0, y: 100, config: { command: "strip" } },
    { id: "o2", type: "pin-out", label: "Strip", x: 200, y: 100, name: "RGB38", config: { kind: "rgbled", signal: "color", pin: 38 } },
  );
  two.edges.push({ from: "t2", to: "o2" });
  two.parts.push({ id: "p2", type: "rgbled", name: "Strip", pins: { pin: 38 }, config: { count: 30 } });
  const fw = build(validate(structuredClone(two)), { board: "esp32s3-eth", mqtt: false, network: false });
  assert.ok(fw.libraries.includes("Adafruit NeoPixel"));
  assert.match(fw.source, /#include <Adafruit_NeoPixel\.h>/);
  assert.match(fw.source, /Adafruit_NeoPixel mfRgb\d+\(8, 21, NEO_RGB \+ NEO_KHZ800\);/);
  assert.match(fw.source, /Adafruit_NeoPixel mfRgb\d+\(30, 38, NEO_GRB \+ NEO_KHZ800\);/);
  assert.match(fw.source, /mfRgb\d+\.begin\(\); mfRgb\d+\.setBrightness\(120\);/);
  // Each part's globals carry the parser; the guard keeps it to one copy in the sketch.
  const copies = fw.source.split("#ifndef MF_RGB_PARSE\n#define MF_RGB_PARSE").length - 1;
  assert.equal(fw.source.match(/int mfRgbParse\(/g).length, copies);
});

test("boards: ESP32, ESP8266 and Pico; not the BW16 or Linux boards; no 'shared' warning on the onboard LED", () => {
  const { errors, warnings } = analyze(validate(flowOf(21)), "esp32s3-eth");
  assert.deepEqual({ errors, warnings }, { errors: [], warnings: [] });
  assert.deepEqual(analyze(validate(flowOf(4, {}, "esp8266")), "esp8266").errors, []);
  assert.deepEqual(analyze(validate(flowOf(2, {}, "pico")), "pico").errors, []);
  assert.ok(analyze(validate(flowOf(8, {}, "bw16")), "bw16").errors.some((e) => /not on Realtek/.test(e)));
  assert.ok(analyze(validate(flowOf(48, {}, "luckfox-pico-ultra-w")), "luckfox-pico-ultra-w").errors.some((e) => /RGB LEDs/.test(e)));
});

test("simulator: the colour is logged and the pin lights", async () => {
  const { FlowRuntime } = require("../lib/runtime");
  const logs = [];
  const rt = new FlowRuntime((kind, message) => kind === "output" && logs.push(message));
  const flow = flowOf(21, { count: 4 });
  flow.nodes[0] = { id: "t", type: "inject", label: "Colour", x: 0, y: 0, config: { payload: "red", interval: 0 } };
  rt.start({ flow: validate(flow), offline: true, deviceId: "rgb" });
  try {
    rt.inject("t", "2:#00ff80");
    assert.equal(rt.status().pins[21], 1);
    rt.inject("t", "off");
    assert.equal(rt.status().pins[21], 0);
    rt.inject("t", "not a colour");
    assert.ok(logs.some((l) => /RGB LED: LED 2 #00ff80/.test(l)), logs.join(" | "));
    assert.ok(logs.some((l) => /all LEDs #000000/.test(l)), logs.join(" | "));
  } finally {
    rt.stop();
  }
});
