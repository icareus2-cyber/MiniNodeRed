// MQTT over TLS on port 8883 (lib/mqtttlsfw.js): HiveMQ Cloud and other public brokers.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { build } = require("../lib/flow");
const tls = require("../lib/mqtttlsfw");

const flow = (board) => ({
  name: "tls",
  board,
  nodes: [
    { id: "a", type: "inject", config: { payload: "1", interval: 0 } },
    { id: "b", type: "mqtt-out", config: { topic: "x" } },
  ],
  edges: [{ from: "a", to: "b" }],
});
const settings = (board, port) => ({ board, ssid: "n", password: "p", host: "abc.s1.eu.hivemq.cloud", port, username: "u", mqttPassword: "pw" });

test("port 8883: the ESP32 firmware connects with TLS and checks the broker's certificate", () => {
  const src = build(flow("esp32c3"), settings("esp32c3", 8883)).source;
  assert.match(src, /#include <WiFiClientSecure\.h>/);
  assert.match(src, /WiFiClientSecure network;/);
  assert.doesNotMatch(src, /setInsecure/); // never without a certificate check
  assert.ok(src.indexOf("network.setCACert(MF_MQTT_CA);") < src.indexOf('mqtt.setServer("abc.s1.eu.hivemq.cloud", 8883);'));
  assert.equal(src.match(/-----BEGIN CERTIFICATE-----/g).length, tls.ROOTS.length);
  // Port 1883 stays plain.
  const plain = build(flow("esp32c3"), settings("esp32c3", 1883)).source;
  assert.match(plain, /WiFiClient network;/);
  assert.doesNotMatch(plain, /WiFiClientSecure|MF_MQTT_CA/);
});

test("TLS roots: valid certificates for Let's Encrypt, Amazon, DigiCert and Google", () => {
  const names = tls.ROOTS.map(([n]) => n);
  assert.deepEqual(names, ["ISRG Root X1", "ISRG Root X2", "Amazon Root CA 1", "DigiCert Global Root G2", "GTS Root R1"]);
  for (const [name, pem] of tls.ROOTS) {
    const cert = new crypto.X509Certificate(pem);
    assert.match(cert.subject, new RegExp(`CN=${name}`), name);
    assert.ok(cert.ca, name);
    assert.ok(new Date(cert.validTo) > new Date("2035-01-01"), name);
  }
  // The C string carries the PEMs unchanged.
  const lines = tls.globals().split("\n").filter((l) => /^  "/.test(l));
  const text = lines.map((l) => JSON.parse(l.trim().replace(/;$/, ""))).join("");
  assert.equal(text, tls.ROOTS.map(([, pem]) => pem + "\n").join(""));
});

test("TLS is refused, with the reason, on boards other than ESP32", () => {
  assert.throws(() => build(flow("esp8266"), settings("esp8266", 8883)), /ESP8266 · NodeMCU cannot use MQTT over TLS \(port 8883\) yet: it works on ESP32 boards/);
  assert.doesNotThrow(() => build(flow("esp8266"), settings("esp8266", 1883)));
});
