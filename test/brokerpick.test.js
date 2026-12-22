// The broker drop-down (public/brokerpick.js): Username and Password are greyed out for
// the public brokers without a login.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { brokerNeedsNoLogin } = require("../public/brokerpick");

test("public brokers need no login; every other broker may", () => {
  for (const u of ["mqtt://test.mosquitto.org:1883", "mqtt://broker.emqx.io:1883/", "mqtts://broker.hivemq.com:8883", "MQTT://Broker.EMQX.io"])
    assert.ok(brokerNeedsNoLogin(u), u);
  for (const u of ["", "mqtt://127.0.0.1:1883", "mqtt://192.168.1.10:1883", "mqtts://abc.emqxsl.com:8883", "mqtt://test.mosquitto.org:1884", "mqtt://broker.emqx.io.example.com:1883"])
    assert.ok(!brokerNeedsNoLogin(u), u);
});
