// What a program still needs, asked before it is compiled (public/beforebuild.js), and a
// Camera's picture sent over MQTT.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { networkNeeds, looseOutputs } = require("../public/beforebuild");
const { build, validate } = require("../lib/flow");
const { FlowRuntime } = require("../lib/runtime");
const n = (type, config = {}, id = type) => ({ id, type, config });

test("which programs need WiFi and a broker", () => {
  const needs = (...nodes) => Object.values(networkNeeds(nodes)).map(Number).join("");
  assert.equal(needs(n("pin-in"), n("pin-out")), "00"); // a lamp and a button: nothing asked
  assert.equal(needs(n("camera"), n("mqtt-out")), "11");
  assert.equal(needs(n("camera"), n("web-page")), "10");
  assert.equal(needs(n("camera"), n("usb-out")), "00");
  assert.equal(needs(n("web-page"), n("hotspot", { mode: "ap" })), "00");
  assert.equal(needs(n("mqtt-out"), n("hotspot", { mode: "apsta" })), "11");
  assert.equal(needs(n("mqtt-out", { protocol: "espnow" })), "00");
  assert.equal(needs(n("mqtt-in", { protocol: "local" })), "10");
  assert.equal(needs(n("pwa")), "11");
});
test("outputs that get nothing", () => {
  const dir = (x) => ({ camera: "in", "mqtt-out": "out", debug: "out" })[x.type] || "";
  const nodes = [n("camera"), n("mqtt-out"), n("debug"), n("web-page")];
  const loose = looseOutputs(nodes, [{ from: "camera", to: "debug" }], dir);
  assert.deepEqual(loose.map((x) => [x.node.id, x.from.map((m) => m.id)]), [["mqtt-out", ["camera"]]]);
  assert.deepEqual(looseOutputs([n("mqtt-out")], [], dir), []); // nothing there to wire to it
});
const flow = (config) => validate({ name: "t", nodes: [n("camera", { sensor: "ov5640", size: "QVGA", color: "jpeg", every: 100 }, "cam"), n("mqtt-out", { topic: "microflow/{{device}}/picture", ...config }, "o")], edges: [{ from: "cam", to: "o" }] });
test("firmware: Camera to Radio out sends the picture, or its address", () => {
  const source = (config) => build(flow(config), { board: "freenove-s3cam", ssid: "n", host: "h", profile: "release" }).source;
  assert.match(source({}), /cameraPublish\(""\)\) \{ mfPicTopic = mfTopic\("microflow\/\{\{device\}\}\/picture"\)\.c_str\(\); mfPicNext = millis\(\) \+ 2000UL; \}/);
  assert.match(source({ cameraEvery: 500 }), /\+ 500UL/);
  assert.doesNotMatch(source({ camera: "address" }), /mfPicNext/);
  assert.doesNotMatch(source({ protocol: "espnow" }), /mfPicNext/);
});
test("simulator: the picture goes out in parts, not more often than set", async () => {
  const sent = [];
  const client = { connected: true, on() { return this; }, once() { return this; }, removeAllListeners() {}, subscribe() {}, end() {}, publish: (t, p) => Buffer.isBuffer(p) && p[0] === 0x4d && sent.push([t, p]) };
  const rt = new FlowRuntime(() => {}, { connect: () => client });
  rt.start({ flow: flow({ cameraEvery: 10000 }), broker: { url: "mqtt://127.0.0.1:1" }, deviceId: "dev1" });
  await new Promise((ok) => setTimeout(ok, 700));
  rt.stop();
  assert.ok(sent.length > 0);
  assert.deepEqual([...new Set(sent.map(([t]) => t))], ["microflow/dev1/picture"]);
  assert.equal(new Set(sent.map(([, p]) => p[2])).size, 1, "one picture in 10 s");
  assert.equal(sent.length, sent[0][1].readUInt16BE(5), "all its parts");
});
