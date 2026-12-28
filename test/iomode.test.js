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
  const none = ioModel({ nodes: [{ id: "x", type: "status", config: {} }], edges: [] });
  assert.ok(Object.values(none).every((l) => !l.length));
});

test("an Inject is typed by hand, and Debug shows what came out", () => {
  const m = ioModel(require("./fixtures/two-rows.json").flow);
  assert.deepEqual(m.inputs.map((c) => [c.label, c.kind, c.value]), [["Temperature", "type", "22"], ["Door open or closed", "type", "open"]]);
  assert.deepEqual(m.outputs.map((c) => [c.label, c.kind]), [["Alarm", "value"], ["Door", "value"]]);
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

test("the board's own plain LED lights in Serial I/O mode too; a relay on that pin does not move", () => {
  const src = (type) => {
    const f = { name: "t", nodes: [{ id: "i", type: "inject", config: { payload: "1", interval: 0 } }, { id: "o", type: "pin-out", config: { kind: type, signal: "on", pin: 2, part: "p" } }], edges: [{ from: "i", to: "o" }], parts: [{ id: "p", type, name: "x", pins: { pin: 2 }, config: {} }] };
    return build(validate(f), { ...settings("freenove-s3cam-n16r8"), serialIo: true }).source;
  };
  const body = (s) => /void node1\(String value\) \{[\s\S]*?\n\}/.exec(s)[0];
  assert.match(body(src("led")), /digitalWrite\(2,/);
  assert.doesNotMatch(body(src("led")), /if \(!mfIo\)/);
  assert.match(body(src("relay")), /if \(!mfIo\)/);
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
    const f = new Function("ioState", "progWanted", "autoProgram", "chipLast", "PANE", "ioPanel", "ioSim", "emuSend", "window", "emuLinked", code + "return ioCommand;");
    return { sent, command: f(() => "io", screen, autoProgram, chip, "A", { anyway }, () => false, async (t) => sent.push(t), { parent: {} }, () => true) };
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

test("a Radio in can be tried without a sender: its field starts with a message that gets through", () => {
  const m = ioModel(require("./fixtures/two-rows.json").flow);
  assert.deepEqual(m.receives.map((r) => [r.label, r.value]), [["Door sensor", "open"]]);
  const { ioExample } = require("../public/iopanel");
  const to = (type, config) => ioExample({ nodes: [{ id: "a", type: "mqtt-in" }, { id: "b", type, config }], edges: [{ from: "a", to: "b" }] }, "a");
  assert.equal(to("threshold", { value: 30 }), "30");
  assert.equal(to("compare", { op: "gt", value: "5" }), "6");
  assert.equal(to("compare", { op: "lt", value: "5" }), "4");
  assert.equal(to("debug", {}), "1");
  assert.equal(to("pin-out", { kind: "led", signal: "on" }), "on");
  assert.equal(to("pin-out", { kind: "rgbled", signal: "color" }), "green");
});

test("an output that does not move on the board says why", () => {
  const { ioNotDriven } = require("../public/iopanel");
  const led = { pin: 2, plain: true }, rgb = { pin: 48, own: true }, relay = { pin: 5 }, text = { pin: null };
  const same = { state: "same" }, older = { state: "older" };
  assert.match(ioNotDriven(relay, "io", same, true), /Only on this screen.*GPIO 5/);
  assert.match(ioNotDriven(led, "io", same, false), /Only on this screen.*GPIO 2/); // an older server's program
  assert.equal(ioNotDriven(led, "io", same, true), "");
  assert.equal(ioNotDriven(rgb, "io", same, false), "");
  for (const r of [led, rgb, relay]) {
    assert.match(ioNotDriven(r, "io", older, true), /not on the board yet/);
    assert.equal(ioNotDriven(r, "real", same, true), "");
    for (const s of ["sim", "", "wait"]) assert.equal(ioNotDriven(r, s, null, true), "");
  }
  assert.equal(ioNotDriven(text, "io", older, true), "");
});

test("a knob read with 8 bits gives 0 to 255 in the simulation too", () => {
  const { ioReading } = require("../public/iopanel");
  assert.deepEqual([0, 2048, 4095].map((x) => ioReading(x, 8, "esp32")), [0, 128, 255]);
  assert.deepEqual([4095, 1023].map((x, k) => ioReading(x, null, ["esp32", "esp8266"][k])), [4095, 1023]);
  assert.equal(ioReading(1023, 8, "esp8266"), 255);
});

test("which topics a listening box takes, with + and #", () => {
  const { ioTopicTakes } = require("../public/iopanel");
  for (const [f, t, yes] of [["a/b", "a/b", true], ["a/b", "a/c", false], ["a/+", "a/c", true], ["a/+", "a/c/d", false], ["a/#", "a/c/d", true], ["#", "a", true], ["a/b/c", "a/b", false]]) assert.equal(ioTopicTakes(f, t), yes, f + " " + t);
});

test("Test board without a board, or with a silent one: what is typed starts the simulation", async () => {
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/iopanel.js"), "utf8").replace(/\r\n/g, "\n");
  const code = js.slice(js.indexOf("async function ioReady"), js.indexOf("async function ioCommand"));
  const run = async (linked, chipLast, answers, sim = false) => {
    const why = [];
    const f = new Function("PANE", "ioSim", "window", "emuLinked", "chipLast", "handshake", code + "return ioReady;");
    await f("A", () => sim, { parent: { simulateNow: async (w) => why.push(w) } }, () => linked, chipLast, async () => answers)();
    return why;
  };
  assert.deepEqual(await run(false, null, null), ["No board is connected"]);
  assert.deepEqual(await run(true, null, null), ["The board on USB does not answer"]);
  assert.deepEqual(await run(true, null, { id: "x" }), []); // it answered: the board gets it
  assert.deepEqual(await run(true, { id: "x" }, null), []);
  assert.deepEqual(await run(false, null, null, true), []); // simulated already
});
test("a pin the board does not have is said by name, with the pins that do", () => {
  const { misfitRows } = require("../public/iopanel");
  const { checkPin } = require("../lib/boards");
  const why = (pin, use) => misfitRows(checkPin("ttgo-t-display", pin, use, "Knob").errors)[0];
  assert.deepEqual([why(1, "adc").what, why(1, "adc").why], ["Knob", "GPIO 1 on this board has no analog input."]);
  assert.match(why(1, "adc").use, /GPIO 32, 33, .*39$/);
  assert.match(why(7, "out").why, /has no GPIO 7/);
  assert.match(why(36, "out").why, /only be an input/);
  assert.deepEqual(misfitRows(["Another problem."]), [{ what: "", why: "Another problem.", use: "" }]);
});
