// The MQTT broker on this PC (lib/pcbroker.js) and the check that a broker really works.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
process.env.DB_PATH = ":memory:";
const { PcBroker, isPrivate } = require("../lib/pcbroker");
const { brokerLoopback } = require("../lib/verify");
const freePort = () =>
  new Promise((r) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });

test("only addresses of a private network may use the PC's broker", () => {
  for (const a of ["192.168.1.5", "::ffff:192.168.1.5", "10.1.2.3", "172.16.0.1", "172.31.9.9", "127.0.0.1", "::1", "fd00::1", "fe80::1", "169.254.1.1"]) assert.ok(isPrivate(a), a);
  for (const a of ["8.8.8.8", "::ffff:8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.1.1", "2001:4860::8888", "", undefined]) assert.ok(!isPrivate(a), String(a));
});
test("the PC's broker starts, carries messages, and stops", async () => {
  const port = await freePort();
  const b = new PcBroker({ port });
  assert.deepEqual(await b.state(), { running: false, mine: false, port, devices: [] });
  try {
    assert.equal((await b.start()).mine, true);
    assert.equal((await b.start()).mine, true); // twice: still one
    const loop = await brokerLoopback({ url: `mqtt://127.0.0.1:${port}` }, { count: 1, qos1: false });
    assert.equal(loop.ok, true, JSON.stringify(loop.steps));
    // A password left in the form without a user name.
    const left = await brokerLoopback({ url: `mqtt://127.0.0.1:${port}`, username: "", password: "x" }, { count: 1, qos1: false });
    assert.equal(left.ok, true, JSON.stringify(left.steps));
    // Another Microflow (or Mosquitto) on the port: that one is used.
    const second = new PcBroker({ port });
    const s = await second.start();
    assert.equal(s.running, true);
    assert.equal(s.mine, false);
  } finally {
    await b.stop();
  }
  assert.equal((await b.state()).running, false);
});
test("a port that opens but is no MQTT broker does not pass as one", async () => {
  const s = net.createServer((c) => c.end()).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  try {
    const loop = await brokerLoopback({ url: `mqtt://127.0.0.1:${s.address().port}` }, { count: 1, timeout: 1000, qos1: false });
    assert.equal(loop.ok, false);
  } finally {
    s.close();
  }
});
test("the server checks a broker with a message, and starts the PC's own one on request", async () => {
  const port = await freePort();
  process.env.PC_BROKER_PORT = String(port);
  const { app, pcBroker } = require("../server");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const call = async (path, body) =>
    (await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})).json();
  try {
    const before = await call("broker/pc");
    assert.equal(before.running, false);
    assert.match((await call("broker/ready", { host: "127.0.0.1", port })).message, /on the board itself/);
    if (!before.lan) return;
    assert.equal((await call("broker/ready", { host: before.lan, port })).ok, false);
    assert.equal((await call("broker/pc", { on: true })).mine, true);
    const ready = await call("broker/ready", { host: before.lan, port });
    assert.equal(ready.ok, true, ready.message);
    assert.deepEqual((await call("broker/pc")).devices, []); // this PC is no board
    assert.equal((await call("broker/pc", { on: false })).running, false);
  } finally {
    await pcBroker.stop();
    server.close();
  }
});
