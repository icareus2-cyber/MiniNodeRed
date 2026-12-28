// Start-up look at the I2C wires (lib/i2ccheckfw.js, public/i2csays.js), the screen that
// says it works, and onChange().
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate } = require("../lib/flow");
const { CppNode } = require("../lib/cppsim");
const { i2cSays } = require("../public/i2csays");

const part = { id: "p1", type: "i2cdisplay", name: "Screen", pins: { sda: 21, scl: 22 }, config: { screen: "oled64", addr: "0x3C" } };
const flow = (board, parts = [part]) => validate({ name: "Look", board, parts, nodes: [
  { id: "i", type: "inject", label: "A", config: { payload: "a", interval: 0 } },
  ...(parts.length ? [{ id: "o", type: "pin-out", label: "Out", config: { pin: parts[0].pins.sda, signal: "text", part: "p1", kind: "i2cdisplay" } }] : []),
], edges: [] });
const src = (f, board, s = {}) => build(f, { board, profile: "debug", network: false, ...s }).source;

test("the board looks for its I2C parts before they start, in a Debug build only", () => {
  const s = src(flow("esp32"), "esp32");
  assert.match(s, /mfI2cCheckOne\(21, 22, 60\)/);
  assert.ok(s.indexOf("mfI2cCheck(); //") < s.lastIndexOf("Wire.begin(21, 22)"));
  assert.match(s, /\\"i2c\\":\\"" \+ mfI2cState/);
  assert.doesNotMatch(src(flow("esp32"), "esp32", { profile: "release" }), /mfI2cCheck/);
  assert.doesNotMatch(src(flow("esp32"), "esp32", { serialIo: true }), /mfI2cCheck/);
  assert.doesNotMatch(src(flow("esp32", []), "esp32"), /mfI2cCheck/);
});

test("the answer in words: which wire, swapped, another address, nothing", () => {
  const say = (x) => i2cSays([part], x)[0];
  assert.deepEqual(say("0"), { ok: true, text: "Screen: answers." });
  assert.match(say("1").text, /SDA wire \(GPIO 21\) is held low/);
  assert.match(say("3").text, /swapped/);
  assert.match(say("4:63").text, /0x3F answers/);
  assert.match(say("5").text, /nothing answers on SDA GPIO 21 \/ SCL GPIO 22/);
  assert.deepEqual(i2cSays([part], "-"), []);
  assert.deepEqual(i2cSays([part], undefined), []);
});

test("a board's own screen says that it works when no box writes on it", () => {
  assert.match(src(flow("ttgo-t-display", []), "ttgo-t-display"), /Screen works/);
  const f = flow("ttgo-t-display", []);
  f.nodes.push({ id: "d", type: "display", label: "D", config: {} });
  assert.doesNotMatch(src(validate(f), "ttgo-t-display"), /Screen works/);
});

const coder = (trigger) => validate({ name: "c", nodes: [
  { id: "k", type: "inject", label: "K", name: "K", config: { payload: "1", interval: 0 } },
  { id: "c", type: "arduino", label: "C", name: "C", config: { vars: "", setup: "", loop: "", error: "", message: "send(value);", ...(trigger ? { trigger } : {}) } },
], edges: [{ from: "k", to: "c" }] });
test("onChange(): the firmware skips the same value again; saved code runs for every value", () => {
  assert.match(src(coder("change"), "esp32"), /mfWas/);
  assert.doesNotMatch(src(coder(), "esp32"), /mfWas/);
});
test("onChange() in the simulator: a value equal to the last one of that input does not run it", () => {
  const run = (trigger) => {
    const sent = [];
    const n = new CppNode({ code: { vars: "", setup: "", loop: "", error: "", message: "send(value);", trigger }, inputs: [{ name: "K", type: "float" }, { name: "B", type: "float" }], send: (x) => sent.push(String(x)) });
    for (const [v, from] of [["1", "K"], ["1", "K"], ["1", "B"], ["2", "K"], ["1", "K"]]) n.message(v, from);
    return sent;
  };
  assert.equal(run("change").length, 4);
  assert.equal(run("message").length, 5);
});

test("two Display boxes on one row: each has its own place, and clears only that", () => {
  const f = flow("ttgo-t-display", []);
  f.nodes.push({ id: "l", type: "display", label: "L", config: { row: 1 } }, { id: "r", type: "display", label: "R", config: { row: 1, x: 120, initial: "hi" } }, { id: "s", type: "display", label: "S", config: { row: 3 } });
  const s = src(validate(f), "ttgo-t-display");
  assert.match(s, /mfLcdText\(1, 2, ST77XX_WHITE, value, 0, 120\);/);
  assert.match(s, /mfLcdText\(1, 2, ST77XX_WHITE, value, 120\);/);
  assert.match(s, /mfLcd\(1, 2, ST77XX_WHITE, "hi", 120\);/);
  assert.match(s, /mfLcdText\(3, 2, ST77XX_WHITE, value\);/);
});

test("a text says where and how it is written: the words, new lines, and what is no word", () => {
  const { lcdParts } = require("../public/lcdtext");
  const box = { row: 0, x: 0, size: 2, color: "white" };
  assert.deepEqual(lcdParts("One\nTwo", box).map((p) => [p.row, p.text]), [[0, "One"], [1, "Two"]]);
  assert.deepEqual(lcdParts("{row 3}{left 60}{yellow}Hi", box), [{ row: 3, x: 60, size: 2, color: "yellow", text: "Hi" }]);
  assert.deepEqual(lcdParts("{large}A\nB", box).map((p) => p.row), [0, 2]);
  assert.deepEqual(lcdParts('{"a":1}', box).map((p) => p.text), ['{"a":1}']);
  assert.match(src(validate({ name: "x", nodes: [{ id: "d", type: "display", label: "D", config: {} }], edges: [] }), "ttgo-t-display"), /void mfLcdText\(/);
});

test("a box that adds lines: the old ones move up, long text goes on, the next box keeps its place", () => {
  const { lcdAdd } = require("../public/lcdtext");
  const log = [], box = { row: 0, x: 0, size: 2, color: "white" }, place = { below: 7, width: 240, height: 135 };
  let lines;
  for (let k = 1; k <= 9; k++) lines = lcdAdd(log, `line ${k}`, box, place);
  assert.deepEqual(lines.map((l) => l.text), [3, 4, 5, 6, 7, 8, 9].map((k) => `line ${k}`));
  assert.deepEqual(lcdAdd([], "{red}" + "x".repeat(25), box, place).map((l) => [l.text.length, l.color, l.dy]), [[19, "red", 0], [6, "red", 19]]);
  assert.equal(lcdAdd(log, "{clear}new\n", box, place).length, 1);
  assert.deepEqual(lcdAdd([], "{row 3}{left 60}hi", box, place).map((l) => [l.row, l.x, l.text]), [[0, 0, "hi"]]);
  assert.equal(lcdAdd([], "a\nb\nc", box, { ...place, below: 2 }).length, 2);
  const f = flow("ttgo-t-display", []);
  f.nodes.push({ id: "l", type: "display", label: "L", config: { row: 1, lines: "scroll", size: "1" } }, { id: "s", type: "display", label: "S", config: { row: 5 } });
  assert.match(src(validate(f), "ttgo-t-display"), /static MfLcdLog mfLog; mfLcdAdd\(mfLog, 1, 5, 1, ST77XX_WHITE, value\);/);
});

test("displays wired to the board: the same words and lines that move up, on the board and in the simulator", () => {
  const { FlowRuntime } = require("../lib/runtime");
  const { screenText, screenShape } = require("../public/lcdtext");
  const kinds = [
    ["i2cdisplay", { screen: "oled64" }, { sda: 21, scl: 22 }, /mfScr3C\.add\(mfLog, 0, 64, 1, 0xFFFF, t\);/],
    ["i2cdisplay", { screen: "lcd2004" }, { sda: 21, scl: 22 }, /mfScr27\.add\(mfLog, 0, 4, 1, 0xFFFF, t\);/],
    ["tftdisplay", { panel: "st7789_240x240" }, { sclk: 18, mosi: 23, dc: 2, cs: 5, rst: 4, bl: -1 }, /mfScr2T\.add\(mfLog, 0, 242, 2, 0xFFFF, t\);/],
  ];
  for (const [type, config, pins, want] of kinds) {
    const f = validate({ name: "S", board: "esp32", parts: [{ id: "p1", type, name: "S", pins, config }], nodes: [
      { id: "i", type: "inject", label: "A", config: { payload: "x", interval: 0 } },
      { id: "o", type: "pin-out", label: "Out", config: { pin: pins.sda ?? pins.dc, signal: "text", part: "p1", kind: type, lines: "scroll" } },
    ], edges: [{ from: "i", to: "o" }] });
    const s = src(f, "esp32");
    assert.match(s, want);
    assert.ok(s.indexOf("struct MfScreen {") < s.indexOf("const MfScreen mfScr"));
    const rt = new FlowRuntime(() => {});
    rt.start({ flow: f, offline: true });
    try {
      rt.run("i", "one");
      rt.run("i", "{yellow}two\nthree");
      assert.deepEqual([...rt.lcd.values()].map((l) => l.text), ["one", "two", "three"]);
      assert.equal(new Set([...rt.lcd.values()].map((l) => l.target)).size, 1);
    } finally {
      rt.stop();
    }
  }
  assert.deepEqual(screenText("{row 1}{left 5}hi", { y: 0, size: 1, color: "white" }, screenShape({ screen: "lcd1602" })), [{ x: 5, y: 1, size: 1, color: "white", text: "hi" }]);
});

test("the board's own screen needs no wires by hand: it shows the inputs, a line for each", () => {
  const { screenPlan } = require("../public/chipuses");
  const box = (id, config = {}) => ({ id, config });
  const plan = (...a) => screenPlan(...a).map((p) => [p.from.id, p.box?.id || "new"]);
  assert.deepEqual(plan([box("d")], [{ id: "a" }], [{ from: "a", to: "lamp" }]), [["a", "d"]]);
  assert.deepEqual(plan([box("d")], [{ id: "a" }, { id: "b" }], []), [["a", "d"], ["b", "new"]]);
  assert.deepEqual(plan([box("d")], [{ id: "a" }], [{ from: "code", to: "d" }]), []); // wired by you
  assert.deepEqual(plan([box("d", { initial: "Hi" })], [{ id: "a" }], []), []); // a text of its own
});

test("until the first value a display says so, and which one has no wire: no black screen", () => {
  const f = flow("ttgo-t-display", []);
  f.nodes.push({ id: "d", type: "display", label: "D", name: "LCD1", config: { label: "T: " } }, { id: "e", type: "display", label: "E", name: "LCD2", config: { row: 3 } });
  f.edges.push({ from: "i", to: "d" });
  const s = src(validate(f), "ttgo-t-display");
  assert.match(s, /mfLcdText\(0, 2, ST77XX_WHITE, "T: \.\.\."\);/);
  assert.match(s, /mfLcdText\(3, 2, ST77XX_WHITE, "No wire to LCD2"\);/);
  assert.match(src(flow("esp32"), "esp32"), /if \(mfOledOk3C\) \{ mfScr3C\.text\(0, 1, 0xFFFF, String\("No wire to /);
});

test("the newest line on top: the old ones move down, the parts of one text keep their order", () => {
  const { lcdAdd, screenAdd, screenShape } = require("../public/lcdtext");
  const log = [], box = { row: 0, x: 0, size: 2, color: "white", lines: "down" }, place = { below: 7, width: 240, height: 135 };
  lcdAdd(log, "one", box, place);
  assert.deepEqual(lcdAdd(log, "two\nthree", box, place).map((l) => [l.dy, l.text]), [[0, "two"], [19, "three"], [38, "one"]]);
  for (let k = 0; k < 9; k++) lcdAdd(log, `n${k}`, box, place);
  assert.deepEqual(log, ["n8", "n7", "n6", "n5", "n4", "n3", "n2"]);
  const lcd = [];
  for (const t of ["a", "b", "c"]) screenAdd(lcd, t, { y: 0, size: 1, color: "white" }, screenShape({ screen: "lcd1602" }), 2, true);
  assert.deepEqual(lcd, ["c", "b"]);
  const f = flow("ttgo-t-display", []);
  f.nodes.push({ id: "l", type: "display", label: "L", config: { lines: "down" } });
  assert.match(src(validate(f), "ttgo-t-display"), /static MfLcdLog mfLog; mfLog\.down = true; mfLcdAdd\(/);
});

test("a colour in a message: a screen writes in it, and a lamp on the same wire still knows off", () => {
  const { isOff, isOn } = require("../lib/statusfw");
  const { ioToColours, ioOff } = require("../public/iopanel");
  for (const off of [isOff, ioOff]) assert.deepEqual(["{red}off", "{green} 0", "{red}on", "{red}{large}no", '{"a":0}'].map(off), [true, true, false, true, false]);
  assert.ok(isOn("{red}on") && !isOn("{red}off"));
  const f = { nodes: [{ id: "m", type: "mqtt-in" }, { id: "l", type: "pin-out", config: { kind: "led" } }, { id: "d", type: "display", config: {} }], edges: [{ from: "m", to: "l" }, { from: "l", to: "d" }] };
  assert.equal(ioToColours(f, "m"), true);
  assert.equal(ioToColours(f, "m", false), false); // an OLED: one colour
  assert.equal(ioToColours({ ...f, edges: [f.edges[0]] }, "m"), false);
  assert.match(src(flow("esp32", []), "esp32"), /mfNoWords\(t\);/);
});

test("a line of code pasted where a text belongs, and \\n typed as two characters", () => {
  const { textOfCode, lcdParts, screenText, screenShape } = require("../public/lcdtext");
  assert.equal(textOfCode('LCD1 = "{yellow}Hello {red}hot";'), "{yellow}Hello {red}hot");
  assert.equal(textOfCode('LCD1 = String("Temp ") + 21.5; // now'), "Temp 21.5");
  assert.equal(textOfCode("\u201cHello\u201d;"), "Hello");
  assert.equal(textOfCode('LCD1 = "a"; LCD1 = "b";'), "a\\nb");
  for (const t of ["hello", '{"a":"b"}', 'say "hi" now', 'LCD1 = String("T") + x;', "on"]) assert.equal(textOfCode(t), null, t);
  assert.deepEqual(lcdParts("One\\nTwo", { row: 0, x: 0, size: 2, color: "white" }).map((p) => [p.row, p.text]), [[0, "One"], [1, "Two"]]);
  assert.deepEqual(screenText("One\\nTwo", { y: 0, size: 1, color: "white" }, screenShape({ screen: "oled64" })).map((p) => [p.y, p.text]), [[0, "One"], [8, "Two"]]);
});

test("sizes in a list of lines: each line its own height, and what has no room goes", () => {
  const { lcdAdd } = require("../public/lcdtext");
  const box = { row: 0, x: 0, size: 2, color: "white", lines: "down" }, place = { below: 7, width: 240, height: 135 };
  const log = [];
  lcdAdd(log, "{small}tiny", box, place);
  assert.deepEqual(lcdAdd(log, "{large}{red}Big", box, place).map((l) => [l.dy, l.size, l.color, l.text]), [[0, 3, "red", "Big"], [26, 1, "white", "tiny"]]);
  for (let k = 0; k < 8; k++) lcdAdd(log, `{large}n${k}`, box, place);
  assert.equal(log.length, 5); // 133 px / 26
  assert.deepEqual(lcdAdd([], "{large}" + "x".repeat(15), box, place).map((l) => [l.text.length, l.size]), [[13, 3], [2, 3]]);
});
