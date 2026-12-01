// Example: two ESP32-S3 DevKits talking over MQTT (examples/esp32s3-two-chip-mqtt-test.json).
// Each chip fits its board and builds; on the PC both run at once on the built-in MQTT:
// chip 1's ping comes back from chip 2, and a typed message reaches the other chip.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate, analyze, build } = require("../lib/flow");
const { SimGroup } = require("../lib/simgroup");

const ex = require("../examples/esp32s3-two-chip-mqtt-test.json");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function partOf(p, chip) {
  const tabs = p.tabs.filter((t) => t.chip === chip);
  const ids = new Set(tabs.map((t) => t.id));
  const nodes = p.nodes.filter((n) => ids.has(n.tab));
  const keep = new Set(nodes.map((n) => n.id));
  const { chips, ...rest } = p;
  return { ...rest, tabs, nodes, parts: (p.parts || []).filter((x) => x.chip === chip), edges: p.edges.filter((e) => keep.has(e.from) && keep.has(e.to)) };
}

test("two ESP32-S3 DevKits: each chip fits its board and builds with the broker", () => {
  const p = validate(structuredClone(ex.flow));
  assert.deepEqual(p.chips.map((c) => [c.board, c.deviceId]), [["esp32s3", "s3-pinger"], ["esp32s3", "s3-echo"]]);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId });
    assert.match(fw.source, /mftest\/(ping|pong)/);
    assert.ok(fw.libraries.includes("Adafruit NeoPixel"), "the onboard RGB LED");
  }
  // The tests use fixed topics (both chips' Device IDs may change).
  assert.ok(ex.tests.every((t) => t.steps.every((s) => s.topic.startsWith("mftest/"))));
});

// #49: the same test over ESP-NOW (no router, no broker).
const espnow = require("../examples/esp32s3-two-chip-espnow-test.json");
test("ESP-NOW version: every Radio node on ESP-NOW channel 1, MQTT and WiFi off, both chips build", () => {
  const p = validate(structuredClone(espnow.flow));
  const radios = p.nodes.filter((n) => n.type === "mqtt-in" || n.type === "mqtt-out");
  assert.equal(radios.length, 8);
  for (const n of radios) assert.deepEqual([n.config.protocol, n.config.channel], ["espnow", 1], n.id);
  assert.equal(p.mqtt, false);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, mqtt: false, deviceId: c.deviceId, profile: "debug" });
    assert.equal(fw.features.net, false, "no broker");
    assert.match(fw.source, /esp_now/);
  }
});

// #50: every Radio protocol at once (MQTT, ESP-NOW, I2C, Local MQTT).
const all = require("../examples/esp32s3-two-chip-all-radios-test.json");
test("every-link version: four links per chip, I2C controller / peripheral, both chips build", () => {
  const p = validate(structuredClone(all.flow));
  const kinds = (chip, type) =>
    p.nodes.filter((n) => n.type === type && p.tabs.find((t) => t.id === n.tab).chip === chip).map((n) => n.config.protocol).sort();
  // Each chip hears on its own Local MQTT broker and sends to the other's with an
  // MQTT Radio out whose broker (Advanced) is the other chip.
  for (const c of ["c1", "c2"]) {
    assert.deepEqual(kinds(c, "mqtt-in"), ["espnow", "i2c", "local", "mqtt"], c);
    assert.deepEqual(kinds(c, "mqtt-out"), ["espnow", "i2c", "mqtt", "mqtt"], c);
  }
  assert.deepEqual(p.nodes.filter((n) => n.config.broker).map((n) => n.config.broker), ["s3x-echo.local", "s3x-pinger.local"]);
  const i2c = (chip) => p.nodes.filter((n) => n.config.protocol === "i2c" && p.tabs.find((t) => t.id === n.tab).chip === chip).map((n) => n.config.i2cRole);
  assert.deepEqual([...new Set(i2c("c1"))], ["controller"]);
  assert.deepEqual([...new Set(i2c("c2"))], ["peripheral"]);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId, profile: "debug" });
    for (const re of [/esp_now/, /Wire\.begin/, /sMQTTBroker/, /mftest\/ping/]) assert.match(fw.source, re, `${c.name}: ${re}`);
    // The other chip finds this one's broker as <device id>.local: mDNS starts (by the
    // web page, or by ArduinoOTA with remote update).
    const usb = build(partOf(p, c.id), { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId, profile: "debug", ota: false });
    assert.match(usb.source, /MDNS\.begin\(mfId/, c.name);
    assert.match(fw.source, /ArduinoOTA\.setHostname\(mfId|ArduinoOTA\.begin/, c.name);
  }
});

test("on the PC (every link): MQTT, ESP-NOW and Local MQTT pongs come back; a broker named after a chip is that chip's", async () => {
  const p = validate(structuredClone(all.flow));
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push({ kind, message, ...extra }));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  try {
    await wait(50);
    // Nothing runs until the test command (no timer): the terminal stays quiet.
    await wait(300);
    assert.ok(!events.some((e) => e.kind === "mqtt" && /mftest\/ping/.test(e.message)), "no ping before test");
    sims.command("test");
    await wait(200);
    // In the simulator C/C++ passes values through: Links shows the start (from Ping)
    // and each pong; nothing loops back out (Ping and Links are separate nodes).
    const lines = events.filter((e) => e.kind === "debug" && /Chip 1 · Pinger · Links/.test(e.message));
    assert.equal(lines.length, 4, events.map((e) => e.message).join("\n")); // I2C runs on the boards only
    const pings = events.filter((e) => e.kind === "mqtt" && /→ mftest\/ping$/.test(e.message));
    assert.equal(pings.length, 1, "one ping per test");
    assert.ok(events.some((e) => e.kind === "mqtt" && /s3x-echo\.local:1883 mftest\/local\/ping \(that chip's Local MQTT broker\)/.test(e.message)));
    assert.ok(!events.some((e) => e.kind === "warning" && /listens to|not connected/.test(e.message)), events.filter((e) => e.kind === "warning").map((e) => e.message).join("\n"));
  } finally {
    sims.stop();
  }
});

for (const [name, example] of [["MQTT", ex], ["ESP-NOW", espnow]])
test(`on the PC (${name}): chip 1's ping comes back from chip 2, and msg reaches the other chip`, async () => {
  const p = validate(structuredClone(example.flow));
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push({ kind, message, ...extra }));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  try {
    await wait(50); // both chips connect and subscribe
    sims.inject("tick");
    await wait(150);
    const back = events.find((e) => e.kind === "debug" && /Chip 1 · Pinger · Round trip/.test(e.message));
    assert.ok(back, events.map((e) => e.message).join("\n"));
    sims.command("msg hello");
    await wait(100);
    assert.ok(events.some((e) => e.kind === "debug" && /Chip 2 · Echo · From chip 1/.test(e.message) && e.payload === "hello"));
    assert.ok(!events.some((e) => e.kind === "warning" && /listens to/.test(e.message)), "every Radio in hears a Radio out");
  } finally {
    sims.stop();
  }
});

// #52: each chip loops its own MQTT messages back (own topics, no cross-talk).
const loopback = require("../examples/esp32s3-two-chip-mqtt-loopback.json");
test("two-chip MQTT loopback: both chips build; on the PC each gets its own pings back, msg stays on its chip", async () => {
  const p = validate(structuredClone(loopback.flow));
  assert.deepEqual(p.chips.map((c) => [c.board, c.deviceId]), [["esp32s3", "s3-loop1"], ["esp32s3", "s3-loop2"]]);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId });
    const k = c.id.slice(1);
    assert.match(fw.source, new RegExp(`mfloop/chip${k}/ping`));
    assert.doesNotMatch(fw.source, new RegExp(`mfloop/chip${3 - k}/`), "only its own topics");
  }
  assert.ok(loopback.tests.every((t) => t.steps.every((s) => s.topic.startsWith("mfloop/"))));
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push({ kind, message, ...extra }));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  try {
    await wait(50);
    sims.inject("tick1");
    sims.inject("tick2");
    await wait(150);
    for (const k of [1, 2])
      assert.ok(
        events.some((e) => e.kind === "debug" && e.message.includes(`Chip ${k} · Loopback · Round trip`)),
        events.map((e) => e.message).join("\n"),
      );
    sims.command("msg hello");
    await wait(100);
    const msgs = events.filter((e) => e.kind === "debug" && /Message looped back/.test(e.message));
    assert.deepEqual(msgs.map((e) => [e.message.startsWith("Chip 1"), e.payload]), [[true, "hello"]]);
    assert.ok(!events.some((e) => e.kind === "warning" && /listens to/.test(e.message)), "every Radio in hears a Radio out");
  } finally {
    sims.stop();
  }
});
