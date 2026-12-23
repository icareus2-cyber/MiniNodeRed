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
    // web page, or by ArduinoOTA with remote update over WiFi).
    const usb = build(partOf(p, c.id), { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId, profile: "debug", ota: false });
    assert.match(usb.source, /MDNS\.begin\(mfId/, c.name);
    assert.match(fw.source, /MDNS\.begin\(mfId/, `${c.name}: remote update over MQTT has no ArduinoOTA, so the page starts it`);
    const lan = build(partOf(p, c.id), { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId, profile: "debug", ota: true, otaVia: "lan" });
    assert.match(lan.source, /ArduinoOTA\.setHostname\(mfId/, c.name);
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
    // The C/C++ code runs: one line for all links, 3 s after the ping.
    const shown = () => events.filter((e) => e.kind === "debug" && /Chip 1 · Pinger · Links/.test(e.message)).map((e) => e.payload);
    for (let k = 0; k < 50 && !shown().some((x) => /MQTT/.test(x)); k++) await wait(100);
    const lines = shown().filter((x) => /MQTT/.test(x));
    assert.equal(lines.length, 1, shown().join(" / "));
    assert.match(lines[0], /^MQTT [0-9]+ ms [|] ESP-NOW [0-9]+ ms [|] I2C NO REPLY [|] Local MQTT [0-9]+ ms$/); // I2C runs on the boards only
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

// #53: ESP-NOW remote control — BOOT on one board steps the other's RGB LED colour.
const remote = require("../examples/esp32s3-two-chip-espnow-remote.json");
test("ESP-NOW remote: both chips build without MQTT on channel 1; on the PC a BOOT press reaches the other chip and its colour comes back", async () => {
  const p = validate(structuredClone(remote.flow));
  assert.equal(p.mqtt, false);
  assert.deepEqual(p.chips.map((c) => [c.board, c.deviceId]), [["esp32s3", "s3r-1"], ["esp32s3", "s3r-2"]]);
  for (const n of p.nodes.filter((n) => n.type === "mqtt-in" || n.type === "mqtt-out"))
    assert.deepEqual([n.config.protocol, n.config.channel], ["espnow", 1], n.id);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, mqtt: false, deviceId: c.deviceId, profile: "debug" });
    assert.equal(fw.features.net, false, "no broker");
    assert.match(fw.source, /esp_wifi_set_channel\(1, WIFI_SECOND_CHAN_NONE\)/);
    const k = c.id.slice(1);
    // Listens on its own topics, sends on the other chip's.
    assert.match(fw.source, new RegExp(`remote/to${k}/press`));
    assert.match(fw.source, new RegExp(`remote/to${3 - k}/press`));
    assert.ok(fw.libraries.includes("Adafruit NeoPixel"), "the onboard RGB LED");
  }
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push({ kind, message, ...extra }));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  try {
    await wait(50);
    sims.setPin(0, 0, "c1"); // BOOT pressed on chip 1 (pull-up: pressed reads 0)
    await wait(150);
    assert.ok(events.some((e) => e.kind === "debug" && /Chip 2 · Remote · My LED/.test(e.message)), events.map((e) => e.message).join("\n"));
    assert.ok(events.some((e) => e.kind === "debug" && /Chip 1 · Remote · Other board's LED/.test(e.message)));
    // Nothing pressed on chip 2: chip 1's LED is not stepped.
    assert.ok(!events.some((e) => e.kind === "debug" && /Chip 1 · Remote · My LED/.test(e.message)));
    assert.ok(!events.some((e) => e.kind === "warning" && /listens to/.test(e.message)), "every ESP-NOW in hears an out");
  } finally {
    sims.stop();
  }
});

// #54: a JSON message out by ESP-NOW, back by ESP-NOW and by MQTT, compared on chip 1.
const jsonlab = require("../examples/esp32s3-two-chip-espnow-mqtt-json.json");
test("JSON over ESP-NOW, returned by ESP-NOW and MQTT: both chips build; on the PC both returns reach chip 1's comparison", async () => {
  const p = validate(structuredClone(jsonlab.flow));
  assert.deepEqual(p.chips.map((c) => [c.board, c.deviceId]), [["esp32s3", "s3j-sender"], ["esp32s3", "s3j-relay"]]);
  const proto = (id) => p.nodes.find((n) => n.id === id).config.protocol;
  assert.deepEqual(["msgOut", "inMsg", "viaNow", "nowBack"].map(proto), ["espnow", "espnow", "espnow", "espnow"]);
  assert.deepEqual(["viaMqtt", "mqttBack", "statsOut"].map(proto), ["mqtt", "mqtt", "mqtt"]);
  for (const c of p.chips) {
    const flow = partOf(p, c.id);
    assert.deepEqual(analyze(structuredClone(flow), c.board).errors, [], c.name);
    const fw = build(flow, { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId, profile: "debug" });
    assert.equal(fw.features.net, true, "MQTT for the return path");
    assert.match(fw.source, /esp_now_init/);
    assert.match(fw.source, /ESP-NOW uses the router's channel/, "both chips on the router's channel");
  }
  // Chip 1's two nodes share the copies of what was sent (declared once).
  const one = build(partOf(p, "c1"), { board: "esp32s3", ssid: "n", host: "h", deviceId: "s3j-sender" }).source;
  assert.match(one, /namespace mfShared \{[\s\S]*String sentBody\[16\];[\s\S]*?\n\}/);
  assert.equal((one.match(/^String sentBody\[16\];$/gm) || []).length, 1);
  // The largest reply fits an ESP-NOW message (246 bytes with its topic).
  const body = JSON.stringify({ seq: 99999, t: 4294967295, reading: { temp_c: -24.9, humidity_pct: 45.1, uptime_s: 4294967 }, samples: [4095, 4095, 4095, 4095] });
  const back = `{"msg":{"body":${body},"sum":65535},"relay":{"rx_ms":4294967295,"count":99999,"sum_ok":false}}`;
  assert.ok(back.length <= 246 - "jsonlab/to1/now".length, `${back.length} bytes`);
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push({ kind, message, ...extra }));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  try {
    await wait(50);
    sims.inject("tick");
    await wait(250);
    // In the simulator the C/C++ passes values through: chip 2 hears it and both
    // returns reach chip 1's comparison (one "Each return" per path).
    assert.ok(events.some((e) => e.kind === "debug" && /Chip 2 · Relay · Received/.test(e.message)), events.map((e) => e.message).join("\n"));
    assert.equal(events.filter((e) => e.kind === "debug" && /Chip 1 · Sender · Each return/.test(e.message)).length, 2);
    assert.ok(!events.some((e) => e.kind === "warning" && /listens to/.test(e.message)), "every Radio in hears a Radio out");
  } finally {
    sims.stop();
  }
});

// #76: two Freenove ESP32-S3 boards, nothing wired: say, led and ping in the terminal of either.
// #77 and #78: the same over ESP-NOW and Bluetooth, with WiFi and MQTT off.
for (const [link, name] of [["MQTT", "chat"], ["ESP-NOW", "chat-espnow"], ["Bluetooth", "chat-bluetooth"]]) {
const chat = require(`../examples/freenove-s3-two-board-${name}.json`);
test(`two-board chat over ${link}: both boards build; say, led and ping reach the other board, both ways; no answer is reported`, async () => {
  const p = validate(structuredClone(chat.flow));
  for (const c of p.chips) {
    assert.deepEqual(analyze(partOf(p, c.id), c.board).errors, [], c.name);
    build(partOf(p, c.id), { board: c.board, ssid: "net", password: "pw", host: "192.168.1.10", deviceId: c.deviceId });
  }
  const events = [];
  const sims = new SimGroup((kind, message, extra = {}) => events.push(`${message} | ${extra.payload ?? ""}`));
  sims.start({ mode: "host", chip: "c1", chips: p.chips.map((c) => ({ chip: c.id, name: c.name, deviceId: c.deviceId, flow: partOf(p, c.id) })) });
  const type = async (chip, line, expected, ms = 2000) => {
    events.length = 0;
    sims.chips.get(chip).command(line);
    for (let t = 0; t < ms && !events.some((e) => expected.test(e)); t += 20) await wait(20);
    assert.ok(events.some((e) => expected.test(e)), `${chip} ${line}: ${events.join(" / ")}`);
  };
  try {
    await wait(100);
    for (const [chip, me, other] of [["c1", "A", "B"], ["c2", "B", "A"]]) {
      await type(chip, "say hello", new RegExp(`^Board ${other} · Board ${me} says \\| hello$`));
      await type(chip, "led red", new RegExp(`^Board ${other} · RGB LED.*#ff0000`));
      await type(chip, "ping", new RegExp(`Board ${other} answered in \\d+ ms`));
    }
    sims.chips.get("c2").stop();
    await type("c1", "ping", /No answer from Board B/, 5000);
  } finally {
    sims.stop();
  }
});
}
