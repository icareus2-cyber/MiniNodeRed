// Input pin / Output pin nodes (step 2c of docs/design-step2-peripheral-split.md):
// they name a GPIO and a signal of the part wired to it, and lib/parts.js
// expand() turns them into today's hardware nodes before anything runs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate, expandCustom } = require("../lib/flow");

const settings = { board: "esp32", ssid: "n", host: "broker.local", profile: "release" };
const sketch = (flow) => build(structuredClone(flow), settings).source;
const pinIn = (id, name, pin, signal, config = {}) => ({
  id, type: "pin-in", label: "Sensor", name, config: { pin, signal, ...config },
});
const pinOut = (id, name, pin, signal, config = {}) => ({
  id, type: "pin-out", label: "Actuator", name, config: { pin, signal, ...config },
});
const code = {
  id: "code",
  type: "arduino",
  label: "Brain",
  name: "CODE",
  config: { vars: "", setup: "", message: "FLAP = TEMP; LED = BTN;", loop: "" },
};
const edges = [["t", "code"], ["b", "code"], ["code", "s"], ["code", "l"]].map(
  ([from, to]) => ({ from, to }),
);
const newFlow = () => ({
  name: "new",
  nodes: [
    pinIn("t", "TEMP", 4, "temperature", { interval: 2000, decimals: 1 }),
    pinIn("b", "BTN", 5, "level", { startup: "level" }),
    code,
    pinOut("s", "FLAP", 13, "angle", { speed: 30 }),
    pinOut("l", "LED", 2, "on"),
  ],
  edges,
  parts: [
    { id: "p1", type: "ds18b20", name: "Air", pins: { data: 4 } },
    { id: "p2", type: "button", name: "Button", pins: { pin: 5 }, config: { pull: "pulldown", debounce: 20 } },
    { id: "p3", type: "servo", name: "Vent flap", pins: { pin: 13 }, config: { minUs: 600, maxUs: 2300, start: 0 } },
    { id: "p4", type: "led", name: "Lamp", pins: { pin: 2 } },
  ],
});
// The same board and program with today's hardware nodes.
const oldFlow = () => ({
  name: "new",
  nodes: [
    { id: "t", type: "input-device", label: "Sensor", name: "TEMP", config: { device: "temp", sensor: "ds18b20", pin: 4, interval: 2000, decimals: 1 } },
    { id: "b", type: "gpio-watch", label: "Sensor", name: "BTN", config: { pin: 5, pull: "pulldown", debounce: 20, startup: "level" } },
    code,
    { id: "s", type: "output-device", label: "Actuator", name: "FLAP", config: { device: "servo", pin: 13, minUs: 600, maxUs: 2300, start: 0, speed: 30 } },
    { id: "l", type: "digital-write", label: "Actuator", name: "LED", config: { pin: 2 } },
  ],
  edges,
});

test("pin nodes + parts build the same firmware as today's hardware nodes", () => {
  // The build id is a hash of the saved flow, which differs; the code may not.
  const code = (f) => sketch(f).replace(/\b[0-9a-f]{10}\b/g, "BUILD");
  assert.equal(code(newFlow()), code(oldFlow()));
});
test("GPIO input / GPIO output parts build as plain GPIO nodes", () => {
  const io = (outSignal, outConfig = {}) => ({
    name: "gpio",
    nodes: [
      pinIn("i", "IN5", 5, "level", { startup: "level" }),
      { ...code, config: { ...code.config, message: "OUT2 = IN5;" } },
      pinOut("o", "OUT2", 2, outSignal, outConfig),
    ],
    edges: [["i", "code"], ["code", "o"]].map(([from, to]) => ({ from, to })),
    parts: [
      { id: "g1", type: "gpio-in", name: "GPIO input", pins: { pin: 5 }, config: { pull: "none", debounce: 0 } },
      { id: "g2", type: "gpio-out", name: "GPIO output", pins: { pin: 2 }, config: { active: "low" } },
    ],
  });
  const old = (type, config) => ({
    name: "gpio",
    nodes: [
      { id: "i", type: "gpio-watch", label: "Sensor", name: "IN5", config: { pin: 5, pull: "none", debounce: 0, startup: "level" } },
      { ...code, config: { ...code.config, message: "OUT2 = IN5;" } },
      { id: "o", type, label: "Actuator", name: "OUT2", config: { pin: 2, active: "low", ...config } },
    ],
    edges: [["i", "code"], ["code", "o"]].map(([from, to]) => ({ from, to })),
  });
  const same = (f) => sketch(f).replace(/\b[0-9a-f]{10}\b/g, "BUILD");
  assert.equal(same(io("on")), same(old("digital-write")));
  assert.equal(same(io("brightness")), same(old("pwm-write")));
  assert.equal(
    same(io("on", { mode: "pulse", width: 200 })),
    same(old("pulse", { width: 200, retrigger: "restart", fromPayload: "no" })),
  );
  // In C/C++ code the input is a bool, like a button's level.
  assert.match(sketch(io("on")), /bool IN5 = false;/);
});
test("Serial port part: lines in, text out, on each board family's UART", () => {
  const uart = (board, config = {}) => ({
    name: "uart",
    nodes: [
      pinIn("i", "RX4", 4, "rx"),
      { ...code, config: { ...code.config, message: "TX5 = String(\"got \") + RX4;" } },
      pinOut("o", "TX5", 5, "tx"),
    ],
    edges: [["i", "code"], ["code", "o"]].map(([from, to]) => ({ from, to })),
    parts: [{ id: "u", type: "uart", name: "GPS", pins: { rx: 4, tx: 5 }, config: { baud: "38400", ...config } }],
    board,
  });
  const src = (board, config) => build(uart(board, config), { ...settings, board }).source;
  const esp32 = src("esp32");
  // One port, begun once, read into lines; the input is a String in C/C++ code.
  assert.equal(esp32.match(/#define MF_UART/g).length, 2); // declared by both nodes, kept once (#ifndef)
  assert.match(esp32, /HardwareSerial& mfUart = Serial1;/);
  assert.match(esp32, /mfUart\.begin\(38400, SERIAL_8N1, 4, 5\);/);
  assert.match(esp32, /while \(mfUart\.available\(\)\)/);
  assert.match(esp32, /String RX4 = "";/);
  assert.match(esp32, /mfUart\.print\(value\); mfUart\.print\("\\n"\);/);
  assert.match(src("esp32", { ending: "none" }), /mfUart\.print\(value\);\s*\n/);
  assert.match(src("esp32", { ending: "crlf" }), /mfUart\.print\("\\r\\n"\);/);
  // Never SoftwareSerial: the ESP8266 has no hardware UART to spare.
  assert.throws(() => build(uart("esp8266"), { ...settings, board: "esp8266" }), /cannot use a Serial port part: its only hardware UART/);
  const { boards } = require("../lib/boards");
  const ofFamily = (family) => Object.keys(boards).find((b) => boards[b].family === family);
  // Pico: a hardware UART when both pins belong to it, else the PIO (TX first).
  assert.match(src(ofFamily("rp2040")), /SerialPIO mfUart\(5, 4\);/);
  const pico = uart(ofFamily("rp2040"));
  pico.parts[0].pins = { rx: 5, tx: 4 };
  pico.nodes[0].config.pin = 5;
  pico.nodes[2].config.pin = 4;
  const hw = build(pico, { ...settings, board: pico.board }).source;
  assert.match(hw, /SerialUART& mfUart = Serial2;/);
  assert.match(hw, /mfUart\.setTX\(4\); mfUart\.setRX\(5\); mfUart\.begin\(38400\);/);
  // As a terminal: "<command> <data>" sends data and is answered; saved parts read lines.
  const term = src("esp32", { mode: "terminal", command: "Led" });
  assert.match(term, /if \(cmd == "led"\) \{\s*node0\(data\);/);
  assert.doesNotMatch(esp32, /unknown command \(say/);
  assert.throws(() => src("esp32", { mode: "terminal", command: "two words" }), /Command word/);
  // BW16 has no Serial port part yet; a board has one at most.
  const bw = ofFamily("ameba");
  assert.throws(() => build(uart(bw), { ...settings, board: bw }), /cannot use a Serial port part yet/);
  const two = uart("esp32");
  two.parts.push({ id: "u2", type: "uart", name: "Second", pins: { rx: 18, tx: 19 } });
  assert.throws(() => validate(two), /one Serial port part/);
});
test("expand keeps ids, names and labels, and leaves the flow given alone", () => {
  const f = newFlow();
  const out = expandCustom(f);
  assert.deepEqual(out.nodes.map((n) => [n.id, n.type, n.name]), [
    ["t", "input-device", "TEMP"],
    ["b", "gpio-watch", "BTN"],
    ["code", "arduino", "CODE"],
    ["s", "output-device", "FLAP"],
    ["l", "digital-write", "LED"],
  ]);
  assert.equal(f.nodes[0].type, "pin-in");
  // A flow without pin nodes comes back as it is.
  const plain = oldFlow();
  assert.equal(expandCustom(plain), plain);
});
test("saved flows keep their pin nodes; names follow the signal", () => {
  const f = newFlow();
  f.nodes[0].name = "";
  f.nodes[4].name = "";
  const saved = validate(f);
  assert.equal(saved.nodes[0].type, "pin-in");
  assert.equal(saved.nodes[0].name, "TEMP1");
  assert.equal(saved.nodes[4].name, "LED2");
});
test("a pin node needs a part with that signal on its pin", () => {
  const f = newFlow();
  f.parts = f.parts.filter((p) => p.type !== "servo");
  assert.throws(() => build(f, settings), /GPIO 13 has no output signal "angle": wire a part to it in Peripheral devices/);
  const g = newFlow();
  g.nodes[0].config.pin = -1;
  assert.throws(() => build(g, settings), /choose a pin with an input signal/);
  // An LED has no "angle": a signal the part does not give is refused too.
  const h = newFlow();
  h.nodes[4].config.signal = "angle";
  assert.throws(() => build(h, settings), /GPIO 2 has no output signal "angle"/);
});
test("one Input pin node per signal, one Output pin node per output part", () => {
  const f = newFlow();
  f.nodes.push(pinIn("t2", "TEMP2", 4, "temperature"));
  assert.throws(() => build(f, settings), /both read the temperature of GPIO 4: one Input pin node per signal/);
  const g = newFlow();
  g.nodes.push(pinOut("l2", "DIM", 2, "on"));
  assert.throws(() => build(g, settings), /both write GPIO 2: one Output pin node per output part/);
  // DHT: temperature and humidity are two signals, each with its own Input pin node.
  const h = {
    name: "dht",
    nodes: [pinIn("a", "T", 4, "temperature"), pinIn("b", "H", 4, "humidity")],
    edges: [],
    parts: [{ id: "d", type: "dht", pins: { data: 4 }, config: { model: "dht11" } }],
  };
  const out = expandCustom(h);
  assert.deepEqual(out.nodes.map((n) => [n.config.sensor, n.config.dhtOut]), [
    ["dht11", "temp"],
    ["dht11", "humidity"],
  ]);
});
test("active-LOW parts invert the pin; LED brightness and pulses", () => {
  const f = newFlow();
  f.parts[3].config = { active: "low" };
  assert.match(sketch(f), /digitalWrite\(2, \(value == "0" \|\| value == "false"\) \? HIGH : LOW\)/);
  assert.match(sketch(newFlow()), /digitalWrite\(2, \(value == "0" \|\| value == "false"\) \? LOW : HIGH\)/);
  const pwm = newFlow();
  pwm.nodes[4].config.signal = "brightness";
  pwm.parts[3].config = { active: "low" };
  assert.match(sketch(pwm), /analogWrite\(2, 255 - \(x < 0/);
  const pulse = newFlow();
  pulse.nodes[4].config = { pin: 2, signal: "on", mode: "pulse", width: 250 };
  pulse.parts[3].config = { active: "low" };
  const out = expandCustom(pulse).nodes[4];
  assert.equal(out.type, "pulse");
  assert.deepEqual([out.config.width, out.config.active], [250, "low"]);
});
test("stepper, MPU-6050 and I2C display take their pins from the part", () => {
  const f = {
    name: "m",
    nodes: [
      pinOut("st", "STEPPER", 25, "angleTo", { rpm: 10 }),
      pinIn("g", "PITCH", 21, "pitch"),
      pinOut("d", "SCREEN", 21, "text", { line: 1, text: "T {{payload}}" }),
    ],
    edges: [],
    parts: [
      { id: "s", type: "stepper", pins: { in1: 25, in2: 26, in3: 27, in4: 14 }, config: { driver: "uln2003" } },
      { id: "m", type: "mpu6050", pins: { sda: 21, scl: 22 } },
      { id: "o", type: "i2cdisplay", pins: { sda: 21, scl: 22 }, config: { screen: "lcd1602" } },
    ],
  };
  const [st, g, d] = expandCustom(f).nodes;
  assert.deepEqual(
    [st.config.driver, st.config.in1, st.config.in4, st.config.input, st.config.rpm],
    ["uln2003", 25, 14, "angleTo", 10],
  );
  assert.deepEqual([g.config.device, g.config.sda, g.config.scl, g.config.gyroOut], ["gyro", 21, 22, "pitch"]);
  assert.deepEqual([d.config.screen, d.config.line, d.config.text], ["lcd1602", 1, "T {{payload}}"]);
  assert.doesNotThrow(() => sketch(f));
});
test("a multi-chip project: each chip's pin nodes use that chip's parts", () => {
  const f = {
    name: "two",
    chips: [{ id: "c1", name: "A", board: "esp32" }, { id: "c2", name: "B", board: "esp32" }],
    tabs: [{ id: "t1", name: "A", chip: "c1" }, { id: "t2", name: "B", chip: "c2" }],
    nodes: [
      { ...pinOut("a", "LA", 2, "on"), tab: "t1" },
      { ...pinOut("b", "LB", 2, "on"), tab: "t2" },
    ],
    edges: [],
    parts: [
      { id: "p1", type: "led", pins: { pin: 2 }, chip: "c1" },
      { id: "p2", type: "relay", pins: { pin: 2 }, chip: "c2", config: { active: "low" } },
    ],
  };
  const [a, b] = expandCustom(f).nodes;
  assert.deepEqual([a.config.active, b.config.active], ["high", "low"]);
  // Not one Output pin node per part across chips: each chip has its own GPIO 2.
  assert.doesNotThrow(() => validate(structuredClone(f)));
});
test("the PC simulation runs pin nodes as their hardware nodes", async () => {
  let FlowRuntime;
  try {
    ({ FlowRuntime } = require("../lib/runtime"));
  } catch {
    return; // mqtt not installed
  }
  const f = {
    name: "sim",
    nodes: [pinIn("b", "BTN", 5, "level", { startup: "level" }), pinOut("l", "LED", 6, "on")],
    edges: [{ from: "b", to: "l" }],
    parts: [
      { id: "p1", type: "button", pins: { pin: 5 }, config: { debounce: 5 } },
      { id: "p2", type: "led", pins: { pin: 6 } },
    ],
  };
  const seen = [];
  const rt = new FlowRuntime((kind, msg) => kind === "gpio" && /^GPIO 6 = /.test(msg) && seen.push(msg), {});
  rt.start({ flow: validate(f), offline: true, deviceId: "pc" });
  await new Promise((r) => setTimeout(r, 40));
  rt.stop();
  assert.deepEqual(seen, ["GPIO 6 = 1"]); // pull-up: idle HIGH, the LED follows
});
