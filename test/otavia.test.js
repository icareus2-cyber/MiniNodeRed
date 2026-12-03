// Remote update: off by default in the Device panel; when ticked, via MQTT (through the
// broker, encrypted and signed) or via WiFi (ArduinoOTA on the same network, no MQTT).
// A build has only the one chosen (lib/flow.js features, lib/otafw.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validate, build } = require("../lib/flow");

const flow = () => validate(structuredClone(require("../examples/freenove-s3-wifi-camera.json").flow));
const make = (s) => build(flow(), { board: "freenove-s3cam-n16r8", ssid: "net", password: "pw", profile: "debug", ...s }); // debug: the status line names the update path

test("off: neither update path", () => {
  const fw = make({ ota: false, mqtt: false });
  assert.equal(fw.features.ota, false);
  assert.doesNotMatch(fw.source, /ArduinoOTA|\/ota\/\+|MF_KEY_ENC/);
  assert.match(fw.source, /\\"ota\\":0/);
});

test("via MQTT: the encrypted MQTT path only (no ArduinoOTA); the board needs the broker", () => {
  const fw = make({ ota: true, otaVia: "mqtt", mqtt: true, host: "broker" });
  assert.deepEqual([fw.features.otaMqtt, fw.features.otaLan, fw.features.net], [true, false, true]);
  assert.match(fw.source, /mqtt\.subscribe\(\(mfBase \+ "\/ota\/\+"\)\.c_str\(\)\);/);
  assert.match(fw.source, /MF_KEY_ENC/);
  assert.doesNotMatch(fw.source, /ArduinoOTA/);
  assert.match(fw.source, /\\"ota\\":1,\\"otaVia\\":\\"mqtt\\"/);
  assert.match(fw.source.split("\n")[0], /DEBUG \+ remote update \(MQTT\)/);
  // A web page still answers by name (no ArduinoOTA to start mDNS).
  assert.match(fw.source, /MDNS\.begin\(mfId\.c_str\(\)\)/);
});

test("via WiFi: ArduinoOTA only, with MQTT off the board still joins WiFi for it", () => {
  for (const mqtt of [false, true]) {
    const fw = make({ ota: true, otaVia: "lan", mqtt, host: "broker" });
    assert.deepEqual([fw.features.otaMqtt, fw.features.otaLan, fw.features.online], [false, true, true], `mqtt ${mqtt}`);
    assert.match(fw.source, /ArduinoOTA\.setPassword\(MF_OTA_PASS\); ArduinoOTA\.begin\(\);/);
    assert.match(fw.source, /ArduinoOTA\.handle\(\);/);
    assert.doesNotMatch(fw.source, /\/ota\/\+|MF_KEY_ENC/, "no MQTT update path");
    assert.match(fw.source, /\\"ota\\":1,\\"otaVia\\":\\"lan\\"/);
    assert.match(fw.source.split("\n")[0], /remote update \(WiFi\)/);
  }
  // Release, MQTT off, nothing else on the network: WiFi starts only for the update.
  const bare = build(validate({ name: "blink", nodes: [{ id: "i", type: "inject", label: "I", x: 0, y: 0, config: { interval: 1000 } }], edges: [] }),
    { board: "esp32", ssid: "net", password: "pw", profile: "release", ota: true, otaVia: "lan", mqtt: false });
  assert.equal(bare.features.online, true);
  assert.equal(bare.features.net, false);
  assert.match(bare.source, /WiFi\.begin\(MF_SSID, MF_PASS\);/);
  // Not on boards that update over USB only.
  assert.equal(build(validate(structuredClone(bare.flow ?? { name: "b", nodes: [], edges: [] })), { board: "bw16", ssid: "n", password: "p", ota: true, otaVia: "lan", mqtt: false }).features.ota, false);
});

test("the choice changes the build ID", () => {
  const a = make({ ota: true, otaVia: "mqtt", mqtt: true, host: "b" }).build;
  const b = make({ ota: true, otaVia: "lan", mqtt: true, host: "b" }).build;
  assert.notEqual(a, b);
});

test("Device panel: Remote update starts unticked; its 'via' choice shows while ticked", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /<input id="ota" type="checkbox" \/> Remote update/);
  assert.match(html, /<select\s+id="otaVia"\s+hidden[\s\S]*?<option value="mqtt">via MQTT \(broker\)<\/option>\s*<option value="lan">via WiFi \(same network\)<\/option>/);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8").replace(/\r\n/g, "\n");
  assert.match(app, /otaVia: \$\("otaVia"\)\.value,/);
  assert.match(app, /\$\("ota"\)\.checked = typeof data\.ota === "boolean" && data\.otaVia !== undefined \? data\.ota : false;/);
  assert.match(app, /\$\("otaVia"\)\.hidden = !\$\("ota"\)\.checked \|\| \$\("ota"\)\.disabled;/);
});
