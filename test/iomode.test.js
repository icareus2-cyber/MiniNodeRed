// Serial I/O mode: the program on the real chip, its pins over the serial port, chosen by a
// jumper when the board starts (lib/iomodefw.js), and the panel that works it (iopanel.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate, build } = require("../lib/flow");
const { boards } = require("../lib/boards");
const { ioModel, ioOff, ioColour } = require("../public/iopanel");

const flow = () => ({
  name: "io",
  nodes: [
    { id: "b", type: "gpio-watch", label: "Door", config: { pin: 14, pull: "pullup" } },
    { id: "an", type: "analog-in", config: { pin: 1, interval: 500 } },
    { id: "gy", type: "input-device", config: { device: "gyro", sda: 21, scl: 40 } },
    { id: "led", type: "digital-write", label: "Lamp", config: { pin: 2 } },
    { id: "pw", type: "pwm-write", config: { pin: 47 } },
    { id: "pu", type: "pulse", config: { pin: 42 } },
    { id: "tx", type: "mqtt-out", config: { topic: "home/door" } },
  ],
  edges: [
    { from: "b", to: "led" },
    { from: "an", to: "pw" },
    { from: "b", to: "pu" },
    { from: "b", to: "tx" },
  ],
});
const settings = (board, profile = "debug") => ({ board, ssid: "n", password: "p", host: "h", profile });
const source = (board, profile) => build(validate(flow()), settings(board, profile)).source;

test("with the jumper on, no pin is set up, read or driven; the PC's values and reports stand in", () => {
  const s = source("freenove-s3cam-n16r8");
  const setup = s.slice(s.indexOf("void setup() {"), s.indexOf("void loop() {"));
  // Read first, once, before anything touches a pin.
  assert.ok(setup.indexOf("mfIo = mfIoJumper();") < setup.search(/pinMode|Wire\.begin/));
  assert.equal(s.split("mfIo = ").length, 3); // its start value, and setup()
  assert.match(setup, /mfEmu\[14\] = mfEmuIdle\[14\] = 1;/); // pull-up: not pressed
  assert.match(setup, /mfEmu\[1\] = mfEmuIdle\[1\] = 0;/);
  assert.match(setup, /mfEmuOn\[2\] = mfEmuLock\[2\] = true;/); // the sensor
  // Every line that touches a pin is inside "if (!mfIo) {".
  const from = s.indexOf("void setup() {");
  let real = 0;
  let depth = 0;
  for (const line of s.slice(from).split("\n")) {
    if (/^\s*if \(!mfIo\) \{ \/\/ real pins only/.test(line)) {
      real = depth + 1;
    }
    const pins = /\b(pinMode|digitalWrite|analogWrite|ledcWrite)\((14|1|21|40|2|47|42)\b|Wire\.begin\(/.test(line);
    if (pins) assert.ok(real, `outside: ${line}`);
    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
    if (real && depth < real) real = 0;
  }
  // Communication does not depend on it, and the value is reported either way.
  assert.match(s, /void node6\(String value\) \{[^}]*\n  mqtt\.publish\("home\/door"/);
  assert.match(s, /void node3\(String value\) \{[\s\S]*?if \(!mfIo\) \{[\s\S]*?digitalWrite\(2[\s\S]*?\n  \}\n  mfTrace\(3, value\);/);
  // The board says which it is, and "sim off" does not end it.
  assert.ok(s.includes('\\"io\\":" + (mfIo ? 1 : 0)'));
  assert.ok(s.includes("mfEmuLive = mfEmuAlways;"));
  assert.match(s, /if \(mfIo && \(cmd == "gpio"/);
});

test("release builds and boards without a jumper pin have none of it", () => {
  assert.doesNotMatch(source("freenove-s3cam-n16r8", "release"), /mfIo\b/);
  assert.doesNotMatch(source("esp32s3-n16r8"), /mfIo\b/);
  assert.equal(boards["freenove-s3cam"].ioJumper, 19);
  // Its only USB socket is on GPIO 19/20: a jumper there would cut it off.
  assert.equal(boards["esp32s3-eth"].ioJumper, undefined);
});

test("the panel shows what the flow uses: messages with protocol and topic, pins with GPIO", () => {
  const f = {
    nodes: [
      { id: "t", type: "terminal", label: "Say", config: { command: "say" } },
      { id: "o", type: "mqtt-out", config: { protocol: "espnow", topic: "a/b" } },
      { id: "p", type: "mqtt-out", config: { topic: "a/pong" } },
      { id: "i", type: "mqtt-in", config: { protocol: "i2c", address: 8 } },
      ...flow().nodes.slice(0, 5),
    ],
    edges: [
      { from: "t", to: "o" },
      { from: "i", to: "p" },
    ],
  };
  const m = ioModel(f);
  assert.deepEqual(m.commands.map((c) => [c.word, c.protocol, c.to]), [["say", "ESP-NOW", "a/b"]]);
  assert.deepEqual(m.sends.map((c) => [c.id, c.protocol, c.to]), [["p", "MQTT", "a/pong"]]); // "o" is told at say
  assert.deepEqual(m.receives.map((c) => [c.protocol, c.to]), [["I2C", "address 8"]]);
  assert.deepEqual(m.inputs.map((c) => [c.kind, c.pin, c.active]), [["button", 14, 0], ["slider", 1, undefined], ["value", null, undefined]]);
  assert.deepEqual(m.outputs.map((c) => [c.kind, c.pin]), [["lamp", 2], ["value", 47]]);
  const none = ioModel({ nodes: [{ id: "d", type: "debug", config: {} }], edges: [] });
  assert.ok(Object.values(none).every((l) => !l.length));
});

test("lamps: off words, and the colours an RGB LED takes", () => {
  assert.deepEqual(["0", "off", "0.0", "1", "on"].map(ioOff), [true, true, true, false, false]);
  assert.deepEqual(["red", "#ff8000", "00ff00", "255,0,10", "off", "{}"].map(ioColour), ["red", "#ff8000", "#00ff00", "rgb(255, 0, 10)", "", ""]);
});

test("a command whose text the program does not use is a button, with its answer beside it", () => {
  const { ioTakesText } = require("../public/iopanel");
  const { splitChips } = require("../public/onechip");
  const ex = require("../examples/freenove-s3-two-board-chat.json");
  for (const f of splitChips(validate(structuredClone(ex.flow)))) {
    const by = Object.fromEntries(ioModel(f).commands.map((c) => [c.word, c]));
    assert.equal(by.ping.button, true);
    assert.equal(f.nodes.find((n) => n.id === by.ping.answer).label, "Ping");
    assert.ok(!by.say.button && !by.led.button);
  }
  const uses = (message, loop = "") =>
    ioTakesText({ nodes: [{ id: "t", type: "terminal", name: "GO" }, { id: "c", type: "arduino", config: { message, loop } }], edges: [{ from: "t", to: "c" }] }, { id: "t", name: "GO" });
  assert.equal(uses('if (from == "GO") { n++; }'), false);
  assert.equal(uses('if (from == "GO") { n = value.toInt(); }'), true);
  assert.equal(uses('if (from == "GO") { n++; }\nsend(value);'), true);
  assert.equal(uses('if (from == "X") { n++; } else { n = 1; }'), true);
  assert.equal(uses('if (from == "GO") { n++; }', "send(GO);"), true);
  assert.equal(uses('if (from == "GO") n++;'), false); // without { }
  assert.equal(uses('if (from == "GO") n = value.toInt();'), true);
  assert.equal(uses('if (from == "X") n++; else n = 1;'), true);
  assert.equal(uses("n++;"), true); // not certain: the field stays
});

test("the board's own RGB LED lights in Serial I/O mode too, and in a test on real pins", () => {
  const { autoTests } = require("../public/autotest");
  const rgb = (pin) => ({ name: "r", nodes: [{ id: "t", type: "terminal", config: { command: "led" } }, { id: "r", type: "rgb-write", label: "LED", config: { pin, count: 1 } }], edges: [{ from: "t", to: "r" }] });
  const code = (pin) => {
    const s = build(validate(rgb(pin)), settings("freenove-s3cam-n16r8")).source;
    return { body: s.slice(s.indexOf("void node1(String value) {")).split("\n}\n")[0], pins: /MF_PC\[\] = (.*);/.exec(s)[1] };
  };
  assert.doesNotMatch(code(48).body, /if \(!mfIo\)/);
  assert.doesNotMatch(code(48).pins, /\b48\b/); // it works: the pin check leaves it alone
  assert.match(code(14).body, /if \(!mfIo\)/); // one wired to a pin: as every pin
  const moves = (pin) => {
    const f = validate(rgb(pin));
    const { tests } = autoTests([{ name: "b", flow: f }], { model: (x) => ioModel(x, undefined, boards["freenove-s3cam"]), simulated: false });
    return { moves: tests.map((t) => t.moves), text: tests[0].steps[0].text };
  };
  assert.deepEqual(moves(48), { moves: [false, false], text: "led green" });
  assert.deepEqual(moves(14).moves, [true, true]);
});

test("With Simulate: always in Serial I/O mode, on any board, without a jumper; never in a Release build", () => {
  const make = (board, x = {}) => build(validate({ ...flow(), nodes: flow().nodes.filter((n) => ["b", "led", "tx"].includes(n.id)).map((n) => (n.id === "b" ? { ...n, config: { pin: board === "esp8266" ? 5 : 14, pull: "pullup" } } : n)), edges: [{ from: "b", to: "led" }] }), { ...settings(board), ...x }).source;
  for (const board of ["freenove-s3cam", "esp32", "esp8266", "esp32s3"]) {
    const s = make(board, { serialIo: true });
    assert.match(s, /bool mfIo = true;/, board);
    assert.doesNotMatch(s, /mfIoJumper/, board);
    assert.match(s, /void node1\(String value\) \{[\s\S]*?if \(!mfIo\)/, board);
    assert.ok(s.includes('\\"ioby\\":1'), board);
    assert.match(s, /built With Simulate/);
    assert.equal(/String mfPinCheck\(\) \{/.test(s), /s3/.test(board), board);
    assert.doesNotMatch(make(board, { serialIo: true, profile: "release" }), /mfIo\b/, board);
  }
  // Not ticked: real pins (a board with a jumper pin still reads it).
  assert.doesNotMatch(make("esp32"), /mfIo\b/);
  assert.match(make("freenove-s3cam"), /mfIo = mfIoJumper\(\);/);
});

test("the panel's RGB LED is a button: it lights this board's LED without MQTT", () => {
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/iopanel.js"), "utf8");
  assert.match(js, /ioCommand\(`send \$\{r\.id\} \$\{colour\}`\)/);
  assert.match(js, /lamp\.onclick = \(\) => light\(lit \? "off" : "green"\)/);
  assert.match(js, /emuSend\("sim on"\)/); // real pins: the board is asked to report
});

test("the board runs another program than the screen shows: nothing is sent or tested", async () => {
  const { autoProgram } = require("../public/autotest");
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/iopanel.js"), "utf8").replace(/\r\n/g, "\n");
  const code = js.slice(js.indexOf("function ioMismatch"), js.indexOf("async function ioPin"));
  const page = (chip, screen, anyway) => {
    const sent = [];
    const f = new Function("ioState", "progWanted", "autoProgram", "chipLast", "PANE", "ioPanel", "ioSim", "emuSend", code + "return ioCommand;");
    return { sent, command: f(() => "io", screen, autoProgram, chip, "A", { anyway }, () => false, async (t) => sent.push(t)) };
  };
  const on77 = { prog: "77", flow: "ESP-NOW chat", ex: "77A" };
  const other = page(on77, { hash: "78", name: "Bluetooth chat", ex: "78A" });
  await assert.rejects(other.command("say hello"), /Not sent\. The board runs #77A.*on screen is #78A/);
  assert.deepEqual(other.sent, []);
  const same = page(on77, { hash: "77", name: "ESP-NOW chat", ex: "77A" });
  await same.command("say hello");
  assert.deepEqual(same.sent, ["say hello"]);
  const older = { hash: "77b", name: "ESP-NOW chat", ex: "77A" };
  await assert.rejects(page(on77, older).command("ping"), /another version/);
  const chosen = page(on77, older, "77" + "77b");
  await chosen.command("ping");
  assert.deepEqual(chosen.sent, ["ping"]);
});
