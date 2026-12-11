// The operator app (lib/panelapp.js, lib/panelapp/): a control panel as a program. The
// .exe itself is not built here; what runs in it is.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const vm = require("node:vm");
const mqtt = require("mqtt");
const panelApp = require("../lib/panelapp");
const { startApp } = require("../lib/panelapp/operator");
const { createBroker } = require("../lib/panelapp/broker");
const cp = require("../lib/controlpanel");

const asset = (name) => fs.readFileSync(path.join(__dirname, "..", "public", name), "utf8");
const lift = () => ({ ...cp.templates(path.join(__dirname, "..", "examples", "panels")).find((t) => t.name === "lifting-platform").panel, id: "p1" });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "mf-app-"));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const waitFor = async (fn, ms = 4000) => {
  for (const end = Date.now() + ms; ; ) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
};
// Opens the app as its window does: the key once, then the cookie.
async function enter(app) {
  const first = await fetch(app.url, { redirect: "manual" });
  assert.equal(first.status, 302);
  const cookie = first.headers.get("set-cookie").split(";")[0];
  const call = async (p, body) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${p}`, { method: body ? "POST" : "GET", headers: { cookie }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const events = [];
  const stop = new AbortController();
  const live = async () => {
    const res = await fetch(`http://127.0.0.1:${app.port}/api/control-panels/panel/live`, { headers: { cookie }, signal: stop.signal });
    let text = "";
    for await (const part of res.body) {
      text += Buffer.from(part).toString();
      const lines = text.split("\n\n");
      text = lines.pop();
      for (const l of lines) if (l.startsWith("data: ")) events.push(JSON.parse(l.slice(6)));
    }
  };
  live().catch(() => {});
  return { cookie, call, events, leave: () => stop.abort() };
}

test("app: what goes into the program", () => {
  const panel = lift();
  panel.broker = { url: "mqtts://b.example.com:8883", username: "u", password: "topsecret" };
  const of = (connection, more) => panelApp.payloadFor(panel, { connection, ...more });
  const plain = of({ mode: "broker", device: "lift-1", url: panel.broker.url, username: "u" });
  // The saved password only when asked, and only for its own broker.
  assert.doesNotMatch(JSON.stringify(plain), /topsecret/);
  assert.equal(of({ mode: "broker", device: "lift-1", url: panel.broker.url, savedPassword: true }).connection.password, "topsecret");
  assert.throws(() => of({ mode: "broker", device: "lift-1", url: "mqtt://other:1883", savedPassword: true }), /belongs to the panel's broker/);
  assert.equal(of({ mode: "broker", device: "lift-1", url: "192.168.1.10" }).connection.url, "mqtt://192.168.1.10");
  assert.throws(() => of({ mode: "own", device: "lift-1", username: "panel", password: "x" }), /at least 6/);
  assert.throws(() => of({ mode: "broker", device: "", url: "" }, { locked: true }), /fixed connection/);
  assert.throws(() => of({ mode: "broker", device: "no spaces!" }), /letters, digits/);
  const end = panelApp.trailer(plain);
  assert.equal(end.toString("latin1", end.length - 8), "MFPANEL1");
  assert.equal(Number(end.readBigUInt64LE(end.length - 16)), end.length - 16);
  assert.equal(panelApp.fileName('A/B: "lift" <1>.'), "A B lift 1.exe");
});

test("app: its code is one script, with everything it requires", () => {
  new vm.Script(`(function(require){${panelApp.bundle(path.join(__dirname, "..", "lib", "panelapp", "exe.js"))}})`);
});

test("app: only its own window gets in, and the simulated machine runs", async () => {
  const payload = panelApp.payloadFor(lift(), { connection: { mode: "demo", device: "lift-1" } });
  let ended = false;
  const app = await startApp({ payload, asset, dir: tmp(), empty: () => (ended = true), graceMs: 100 });
  try {
    const base = `http://127.0.0.1:${app.port}`;
    for (const p of ["/", "/?key=wrong", "/api/operator", "/control/control.js"]) assert.equal((await fetch(base + p)).status, 403, p);
    const w = await enter(app);
    // Another address for this PC (a web page pointing its name at 127.0.0.1): no.
    const other = await new Promise((resolve) => require("node:http").get({ port: app.port, path: "/", headers: { host: "evil.example", cookie: w.cookie } }, (r) => resolve(r.statusCode)));
    assert.equal(other, 403);
    const page = await (await fetch(base + "/", { headers: { cookie: w.cookie } })).text();
    assert.match(page, /<body class="run operator">/);
    assert.match(page, /control\/operator\.js/);
    assert.doesNotMatch(page, /control\/app\.js/);
    for (const [, src] of page.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g))
      assert.equal((await fetch(base + src, { headers: { cookie: w.cookie } })).status, 200, src);
    assert.equal((await fetch(base + "/server.js", { headers: { cookie: w.cookie } })).status, 404);
    await waitFor(() => w.events.some((e) => e.kind === "value" && /STOPPED/.test(e.payload)));
    const start = payload.panel.widgets.find((x) => x.write?.press === "start");
    assert.equal((await w.call("/api/control-panels/panel/send", { widget: start.id, input: { down: true } })).status, 200);
    await waitFor(() => w.events.some((e) => e.kind === "value" && /RAISING/.test(e.payload)));
    assert.equal(ended, false);
    w.leave();
    await waitFor(() => ended);
  } finally {
    await app.stop();
  }
});

test("app: this PC as the broker, and a connection the operator changes", async () => {
  const dir = tmp();
  const port = await freePort();
  const payload = panelApp.payloadFor(lift(), { connection: { mode: "broker", device: "lift-1", url: "" } });
  const app = await startApp({ payload, asset, dir });
  let board;
  try {
    const w = await enter(app);
    await waitFor(() => w.events.some((e) => /⚙ Connection/.test(e.message)));
    assert.equal((await w.call("/api/control-panels/panel/send", { widget: "x", input: {} })).status, 409);
    const own = { mode: "own", device: "lift-1", port, username: "panel", password: "secret99" };
    assert.equal((await w.call("/api/operator", { ...own, password: "x" })).status, 400);
    assert.deepEqual((await w.call("/api/operator", own)).body, { ok: true, problem: "" });
    assert.equal((await w.call("/api/operator")).body.password, "secret99");
    w.leave();
    const w2 = await enter(app);
    await waitFor(() => w2.events.some((e) => e.connected && /This PC is the broker/.test(e.message)));
    // A wrong password stays out.
    const wrong = mqtt.connect(`mqtt://127.0.0.1:${port}`, { username: "panel", password: "no", reconnectPeriod: 0 });
    await new Promise((r) => wrong.on("error", r));
    wrong.end(true);
    board = mqtt.connect(`mqtt://127.0.0.1:${port}`, { username: "panel", password: "secret99", will: { topic: "microflow/lift-1/status", payload: "offline", retain: true } });
    await new Promise((r) => board.on("connect", r));
    const got = [];
    board.on("message", (t, m) => got.push(`${t}=${m}`));
    await new Promise((r) => board.subscribe("microflow/lift-1/machine/cmd/set", r));
    board.publish("microflow/lift-1/status", "online", { retain: true, qos: 1 });
    await waitFor(() => w2.events.some((e) => e.payload === "online"));
    const start = payload.panel.widgets.find((x) => x.write?.press === "start");
    await w2.call("/api/control-panels/panel/send", { widget: start.id, input: { down: true } });
    await waitFor(() => got.includes("microflow/lift-1/machine/cmd/set=start"));
    // The board is gone: its last will says so.
    board.stream.destroy();
    await waitFor(() => w2.events.some((e) => e.payload === "offline"));
    w2.leave();
  } finally {
    board?.end(true);
    await app.stop();
  }
  // Kept for the next start; with a fixed connection it does not count.
  const again = await startApp({ payload, asset, dir });
  assert.equal((await (await enter(again)).call("/api/operator")).body.mode, "own");
  await again.stop();
  const fixed = { ...payload, locked: true, connection: { ...payload.connection, url: "mqtt://127.0.0.1:1/", password: "hidden" } };
  const app3 = await startApp({ payload: fixed, asset, dir });
  const w3 = await enter(app3);
  const op = await w3.call("/api/operator");
  assert.deepEqual([op.body.mode, op.body.locked, op.body.url], ["broker", true, undefined]);
  assert.equal((await w3.call("/api/operator", { mode: "demo", device: "x" })).status, 403);
  w3.leave();
  await app3.stop();
});

test("app broker: retained messages, wildcards, and garbage", async () => {
  const b = await createBroker({ port: 0, host: "127.0.0.1", username: "u", password: "p" });
  const url = `mqtt://127.0.0.1:${b.port}`;
  const one = mqtt.connect(url, { username: "u", password: "p" });
  const two = mqtt.connect(url, { username: "u", password: "p" });
  try {
    await Promise.all([one, two].map((c) => new Promise((r) => c.on("connect", r))));
    await new Promise((r) => one.publish("a/b/c", "kept", { retain: true, qos: 2 }, r));
    const got = [];
    two.on("message", (t, m, p) => got.push([t, String(m), p.retain]));
    await new Promise((r) => two.subscribe(["a/+/c", "x/#"], r));
    await waitFor(() => got.length === 1);
    assert.deepEqual(got[0], ["a/b/c", "kept", true]);
    const picture = Buffer.alloc(60_000, 7);
    one.publish("x/y/z", picture.toString("latin1"));
    await waitFor(() => got.length === 2);
    assert.equal(got[1][1].length, 60_000);
    // Not MQTT: thrown out, the others stay.
    const s = net.connect(b.port, "127.0.0.1", () => s.write("GET / HTTP/1.1\r\n\r\n"));
    s.on("error", () => {});
    await new Promise((r) => s.on("close", r));
    one.publish("a/1/c", "still here");
    await waitFor(() => got.some((g) => g[1] === "still here"));
  } finally {
    one.end(true);
    two.end(true);
    await b.close();
  }
});
