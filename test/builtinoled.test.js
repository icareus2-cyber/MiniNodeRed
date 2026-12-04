// Boards with a built-in OLED (Heltec WiFi Kit 32, Lolin32 OLED): I2C parts share the
// screen's bus, and an I2C display there is the built-in screen.
const test = require("node:test");
const assert = require("node:assert");
const { build, validate, analyze } = require("../lib/flow");
const { checkPin } = require("../lib/boards");
const { FlowRuntime } = require("../lib/runtime");

const heltec = (box = {}) =>
  validate({
    name: "heltec oled",
    board: "heltec-wifi-kit-32",
    parts: [{ id: "p1", type: "i2cdisplay", name: "I2C display", pins: { sda: 4, scl: 15 }, config: { screen: "oled64", addr: "auto" } }],
    nodes: [
      { id: "i1", type: "inject", label: "Hello", x: 0, y: 0, config: { payload: "hello", interval: 0 } },
      { id: "o1", type: "pin-out", label: "Output pin", x: 200, y: 0, config: { pin: 4, signal: "text", ...box } },
    ],
    edges: [{ from: "i1", to: "o1" }],
  });

test("an I2C part may use the built-in screen's bus, not its other pins", () => {
  assert.deepEqual(checkPin("heltec-wifi-kit-32", 4, "out", "Screen", "i2c").errors, []);
  assert.deepEqual(checkPin("heltec-wifi-kit-32", 15, "out", "Screen", "i2c").errors, []);
  assert.match(checkPin("heltec-wifi-kit-32", 4, "out", "LED").errors[0], /built-in display \(SDA\)/);
  assert.match(checkPin("heltec-wifi-kit-32", 21, "out", "Screen", "i2c").errors[0], /built-in display \(VEXT\)/);
  assert.deepEqual(analyze(heltec(), "heltec-wifi-kit-32").errors, []);
});

test("an I2C OLED at 0x3C on the built-in bus draws through the built-in driver", () => {
  for (const profile of ["debug", "release"]) {
    const src = build(heltec(), { board: "heltec-wifi-kit-32", profile, network: false }).source;
    assert.match(src, /#define mfOled3C mfTft/, profile);
    assert.match(src, /mfLcdBegin\(\);/, profile); // powers the screen (Vext) and resets it
    assert.match(src, /digitalWrite\(21, LOW\)/, profile);
    assert.doesNotMatch(src, /mfOled3C\.begin|Adafruit_SSD1306 mfOled3C/, profile);
    // (Not counting the terminal's i2c scan, which moves the bus and gives it back.)
    const flowOnly = src.replace(/static void mfI2cRestore\(\) \{[\s\S]*?\n\}/, "");
    assert.equal(flowOnly.match(/Wire\.begin\((?!sda, scl)/g).length, 1, profile);
  }
  // Another address is another screen on the same bus: its own driver.
  const other = validate({ ...heltec(), parts: [{ ...heltec().parts[0], config: { screen: "oled64", addr: "0x3D" } }] });
  const src = build(other, { board: "heltec-wifi-kit-32", profile: "release", network: false }).source;
  assert.match(src, /Adafruit_SSD1306 mfOled3D\(/);
});

test("in the simulator an I2C display box draws on the virtual screen", async () => {
  const shown = [];
  const rt = new FlowRuntime((kind, message, extra) => kind === "display" && shown.push(extra));
  rt.start({ flow: heltec({ line: 2, textSize: "2" }), offline: true });
  try {
    rt.inject("i1", "hello");
    const line = [...rt.lcd.values()].find((l) => l.screen === "oled");
    assert.ok(line, "a line on the virtual OLED");
    assert.equal(line.text, "hello");
    assert.equal(line.y, 2 * 8 * 2); // line 2 at text size 2
    assert.ok(shown.some((e) => e.text === "hello" && e.screen === "oled"), "the IDE is told");
  } finally {
    rt.stop();
  }
});

test("two I2C displays on one bus (0x3C, 0x3D): each Output pin node writes its own screen", () => {
  const two = (part2) =>
    validate({
      name: "two screens",
      board: "esp32",
      parts: [
        { id: "p1", type: "i2cdisplay", name: "Screen A", pins: { sda: 21, scl: 22 }, config: { screen: "oled64", addr: "0x3C" } },
        { id: "p2", type: "i2cdisplay", name: "Screen B", pins: { sda: 21, scl: 22 }, config: { screen: "oled64", addr: "0x3D" } },
      ],
      nodes: [
        { id: "i1", type: "inject", label: "A", x: 0, y: 0, config: { payload: "a", interval: 0 } },
        { id: "i2", type: "inject", label: "B", x: 0, y: 100, config: { payload: "b", interval: 0 } },
        { id: "o1", type: "pin-out", label: "Output pin", x: 200, y: 0, config: { pin: 21, signal: "text", line: 0, part: "p1" } },
        { id: "o2", type: "pin-out", label: "Output pin", x: 200, y: 100, config: { pin: 21, signal: "text", line: 3, ...part2 } },
      ],
      edges: [{ from: "i1", to: "o1" }, { from: "i2", to: "o2" }],
    });
  const src = build(two({ part: "p2" }), { board: "esp32", profile: "release", network: false }).source;
  assert.match(src, /mfOled3C\.setCursor\(0, 0\); mfOled3C\.print/);
  assert.match(src, /mfOled3D\.setCursor\(0, 24\); mfOled3D\.print/);
  assert.equal(src.match(/Wire\.begin\(/g).length, 1);
  // Flows saved before config.part: the first screen on that pin, as before.
  assert.doesNotMatch(build(two({}), { board: "esp32", profile: "release", network: false }).source, /mfOled3D/);
});
