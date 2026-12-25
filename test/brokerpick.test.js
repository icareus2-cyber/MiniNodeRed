// The broker drop-down (public/brokerpick.js): Username and Password are greyed out for
// the public brokers without a login.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { brokerNeedsNoLogin, boardSideOf } = require("../public/brokerpick");

test("public brokers need no login; every other broker may", () => {
  for (const u of ["mqtt://test.mosquitto.org:1883", "mqtt://broker.emqx.io:1883/", "mqtts://broker.hivemq.com:8883", "MQTT://Broker.EMQX.io"])
    assert.ok(brokerNeedsNoLogin(u), u);
  for (const u of ["", "mqtt://127.0.0.1:1883", "mqtt://192.168.1.10:1883", "mqtts://abc.emqxsl.com:8883", "mqtt://test.mosquitto.org:1884", "mqtt://broker.emqx.io.example.com:1883"])
    assert.ok(!brokerNeedsNoLogin(u), u);
});

test("the board's host and port follow the Broker URL", () => {
  assert.deepEqual(boardSideOf("mqtt://broker.emqx.io:1883"), { host: "broker.emqx.io", port: 1883 });
  assert.deepEqual(boardSideOf("mqtts://abc.emqxsl.com"), { host: "abc.emqxsl.com", port: 8883 });
  assert.deepEqual(boardSideOf("mqtt://user:pw@192.168.1.10:1884/"), { host: "192.168.1.10", port: 1884 });
  assert.equal(boardSideOf("mqtt://127.0.0.1:1883").host, ""); // this PC: its network address
  assert.equal(boardSideOf("wss://x.example/mqtt").port, null);
  assert.equal(boardSideOf("mqtt:/"), null);
});
