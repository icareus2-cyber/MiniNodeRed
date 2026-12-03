// onError(), error(), message() and signalTimeout in C/C++ nodes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, upgrade } = require("../lib/flow");
const { FlowRuntime } = require("../lib/runtime");

const flow = (config, more = {}) => ({
  name: "e",
  nodes: [
    { id: "i", type: "inject", label: "Temp", name: "TEMP", x: 60, y: 60, config: { payload: "5", interval: 0 } },
    { id: "c", type: "arduino", label: "Code", name: "CODE", x: 60, y: 60, config: { vars: "", setup: "", message: "", loop: "", ...config } },
    { id: "d", type: "debug", label: "Out", name: "OUT", x: 60, y: 60, config: {} },
  ],
  edges: [{ from: "i", to: "c" }, { from: "c", to: "d" }],
  ...more,
});
const source = (config, more, s = {}) => build(flow(config, more), { board: "esp32", ssid: "n", host: "h", ...s }).source;
const handler = { vars: "unsigned long signalTimeout = 80;", message: 'if (TEMP > 10) error("TooHot");\nelse OUT = TEMP;', error: 'message(errorText + " " + from);\nOUT = 0;' };

test("the firmware has onError() only when it is used, and the code's own names win", () => {
  const plain = source({ message: "send(value);" });
  assert.doesNotMatch(plain, /mfErr|mfWatch|mfSeen/);
  const full = source(handler);
  assert.match(full, /void mfError\(\) \{\n#line 1 "Code: on error"\nmessage\(errorText/);
  assert.match(full, /error\("NoSignalDetected"\)/);
  assert.match(full, /mfSeen\[0\] = millis\(\); mfLost\[0\] = false; TEMP =/);
  assert.match(full, /mfWatch\(\); mfLoopCode\(\);/);
  assert.match(full, /mfArduino1::mfLoop\(\);/); // also without loop() code
  assert.ok(full.indexOf("namespace mfErr1") < full.indexOf("using namespace ::mfErr1;"));
  const quiet = source({ ...handler, vars: "" });
  assert.doesNotMatch(quiet, /mfWatch/);
  assert.match(source({ ...handler, vars: "// signalTimeout = 5" }), /mfErr1/);
  assert.match(source({ message: 'message("hi"); error("x");' }), /\(none here: it is printed\)/);
  assert.match(source(handler, { language: "nodered" }), /mfSeen\[0\] = millis/);
  assert.throws(() => source({ error: "digitalWrite(2, 1);" }), /on error, line 1: digitalWrite accesses hardware/);
});
test("a node saved without the section still loads", () => {
  assert.equal(upgrade(flow({ message: "send(1);" })).nodes[1].config.error, "");
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test("in the simulation: silence once, error() from the code, again after the signal came back", async () => {
  const got = [];
  const rt = new FlowRuntime((kind, message, extra) => (kind === "debug" || kind === "error" || kind === "warning") && got.push(`${message}: ${extra?.payload ?? ""}`));
  rt.start({ flow: flow(handler), offline: true });
  try {
    await wait(300);
    assert.deepEqual(got.splice(0), ["Code: NoSignalDetected TEMP", "Out: 0"]);
    rt.inject("i", "5");
    assert.deepEqual(got.splice(0), ["Out: 5"]);
    rt.inject("i", "50");
    assert.deepEqual(got.splice(0), ["Code: TooHot TEMP", "Out: 0"]);
    await wait(300);
    assert.deepEqual(got.splice(0), ["Code: NoSignalDetected TEMP", "Out: 0"]);
  } finally {
    rt.stop();
  }
});
test("in the simulation: own names win, error() in onError() does nothing, no handler: printed", async () => {
  const got = [];
  const run = async (config) => {
    const rt = new FlowRuntime((kind, message, extra) => (kind === "debug" || kind === "error" || kind === "warning") && got.push(`${message}: ${extra?.payload ?? ""}`));
    rt.start({ flow: flow(config), offline: true });
    await wait(30);
    rt.inject("i", "5");
    rt.stop();
    return got.splice(0);
  };
  assert.deepEqual(await run({ vars: "int message = 3;\nvoid error(int x) { send(x); }", message: "error(message);" }), ["Out: 3"]);
  assert.deepEqual(await run({ message: 'error("a");', error: 'error("b"); message(errorText);' }), ["Code: a"]);
  assert.deepEqual(await run({ message: 'error("a"); message(21.5);' }), ["Code: a", "Code: 21.50"]);
});

test("problems of the board: watched only where the flow and the board have them", () => {
  const mqttNode = { id: "m", type: "mqtt-in", label: "In", name: "RADIO", x: 60, y: 60, config: { topic: "t/a" } };
  const withMqtt = { nodes: [...flow(handler).nodes, mqttNode], edges: [...flow(handler).edges, { from: "m", to: "c" }] };
  const full = source(handler, withMqtt);
  for (const name of ["WiFiLost", "MqttLost", "LowMemory", "RestartedAfterCrash"]) assert.match(full, new RegExp('mfSystemError."' + name));
  assert.match(full, /mfArduino1::mfSystem.text.;/);
  assert.ok(full.indexOf("mfSystemWatch(); //") > full.indexOf("void loop()"));
  // No network in the flow: a debug build without a broker is no error.
  const local = source(handler);
  assert.doesNotMatch(local, /WiFiLost"|MqttLost"/);
  assert.match(local, /LowMemory/);
  assert.doesNotMatch(source({ message: "send(1);" }, {}), /mfSystem/);
  assert.doesNotMatch(source({ message: 'error("x");' }, {}), /mfSystem/); // no onError()
  assert.match(source(handler, withMqtt, { board: "esp8266" }), /getResetInfoPtr/);
  const pico = source(handler, withMqtt, { board: "picow" });
  assert.doesNotMatch(pico, /RestartedAfterCrash|esp_reset_reason/);
  assert.match(pico, /LowMemory/);
});
test("in the simulation: MqttLost once, and again after the broker was back", async () => {
  const got = [];
  const client = Object.assign(new (require("node:events"))(), { connected: false, end() {}, publish() {}, subscribe() {} });
  const rt = new FlowRuntime((kind, message, extra) => kind === "debug" && got.push(message + ": " + extra?.payload), { connect: () => client });
  rt.lostAfter = 300;
  const f = flow({ message: "", error: 'message(errorText + "[" + from + "]");' });
  f.nodes.push({ id: "m", type: "mqtt-in", label: "In", name: "RADIO", x: 60, y: 60, config: { topic: "t/a" } });
  f.edges.push({ from: "m", to: "c" });
  rt.start({ flow: f, broker: { url: "mqtt://localhost:1883" } });
  try {
    await wait(1200);
    assert.deepEqual(got.splice(0), ["Code: MqttLost[]"]);
    client.connected = true;
    await wait(600);
    client.connected = false;
    await wait(1200);
    assert.deepEqual(got.splice(0), ["Code: MqttLost[]"]);
  } finally {
    rt.stop();
  }
});
