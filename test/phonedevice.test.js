// Phone devices (lib/phonedevice.js, public/phone/): the hub with an in-memory broker,
// the API, the Map widget, the BLE phone node's firmware and checks, example #69 and
// the "Phone device" panel.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const path = require("node:path");
const mqtt = require("mqtt");
const { Aedes } = require("aedes");
process.env.DB_PATH = ":memory:";
const { app, db, stop } = require("../server");
const phone = require("../lib/phonedevice");
const cp = require("../lib/controlpanel");
const W = require("../public/control/widgets");
const { build, analyze, validate } = require("../lib/flow");
const { types } = require("../lib/nodes");

let broker, tcp, url;
before(async () => {
  broker = await Aedes.createBroker();
  tcp = net.createServer(broker.handle);
  await new Promise((r) => tcp.listen(0, "127.0.0.1", r));
  url = `mqtt://127.0.0.1:${tcp.address().port}`;
});
after(async () => {
  stop();
  db.close();
  await new Promise((r) => tcp.close(r));
  await new Promise((r) => broker.close(r));
});
const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};
const watcher = async (topic) => {
  const c = mqtt.connect(url);
  const got = [];
  c.on("message", (t, b) => got.push({ t, b, s: b.toString() }));
  await new Promise((r) => c.once("connect", r));
  await new Promise((r) => c.subscribe(topic, r));
  return { c, got };
};

test("phone IDs and picture parts", () => {
  assert.equal(phone.checkPhone("phone-1"), "phone-1");
  for (const bad of ["", "a/b", "a+b", "#", "x".repeat(33), "with space"]) assert.throws(() => phone.checkPhone(bad), /Phone ID/, bad);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(9000, 3), Buffer.from([0xff, 0xd9])]);
  const parts = phone.pictureParts(jpeg, 7);
  assert.equal(parts.length, 3);
  // The control panel's reassembly (the boards' format) gives the picture back.
  const pics = new cp.Pictures();
  let pic = null;
  for (const p of parts.reverse()) pic = pics.add("t", p) || pic;
  assert.deepEqual(pic.data, jpeg);
});

test("PhoneHub: online with a last will, commands in, values and pictures out", async () => {
  const hub = new phone.PhoneHub({ grace: 30 });
  const panel = { broker: { url, username: "", password: "" } };
  const w = await watcher("microflow/ph1/#");
  const events = [];
  const leave = hub.attach("p1", panel, "ph1", (e) => events.push(e));
  try {
    await waitFor(() => events.some((e) => e.kind === "broker" && e.connected));
    await waitFor(() => w.got.some((m) => m.t === "microflow/ph1/status" && m.s === "online"));
    // A panel's command reaches the page.
    await waitFor(() => hub.live.get("p1|ph1").client.connected);
    await new Promise((r) => setTimeout(r, 100)); // the hub's subscription
    w.c.publish("microflow/ph1/cmd/set", "torch on");
    const cmd = await waitFor(() => events.find((e) => e.kind === "command"));
    assert.equal(cmd.text, "torch on");
    // Values: retained ones stay for panels that open later.
    await hub.publish("p1", "ph1", "gps", { lat: 51.5, lon: -0.12, acc: 8 });
    await hub.publish("p1", "ph1", "state", { torch: 1 });
    await hub.publish("p1", "ph1", "log", "torch on: torch on");
    await assert.rejects(hub.publish("p1", "ph1", "status", "online"), /Unknown kind/);
    await assert.rejects(hub.publish("p1", "ph1", "cmd/set", "x"), /Unknown kind/);
    await assert.rejects(hub.publish("p1", "other", "gps", "1,2"), (e) => e.status === 409);
    const later = await watcher("microflow/ph1/gps");
    await waitFor(() => later.got.length);
    assert.deepEqual(JSON.parse(later.got[0].s), { lat: 51.5, lon: -0.12, acc: 8 });
    later.c.end(true);
    // A picture, in parts the panels put together.
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(5000, 9), Buffer.from([0xff, 0xd9])]);
    assert.equal((await hub.picture("p1", "ph1", jpeg)).parts, 2);
    await assert.rejects(hub.picture("p1", "ph1", Buffer.from("not a jpeg")), /JPEG/);
    const pics = new cp.Pictures();
    const whole = await waitFor(() => w.got.filter((m) => m.t === "microflow/ph1/cam").map((m) => pics.add("cam", m.b)).find(Boolean));
    assert.deepEqual(whole.data, jpeg);
    // The page goes: after the grace time, offline.
    leave();
    await waitFor(() => w.got.some((m) => m.t === "microflow/ph1/status" && m.s === "offline"));
    assert.equal(hub.live.size, 0);
  } finally {
    hub.stop();
    w.c.end(true);
  }
});

test("A panel without a broker and its phone talk directly, without MQTT", async () => {
  const { DirectBus } = require("../lib/directbus");
  const direct = new DirectBus();
  const connect = () => assert.fail("MQTT used");
  const phones = new phone.PhoneHub({ grace: 30, direct, connect });
  const panels = new cp.PanelHub({ direct, connect, linger: 10 });
  const panel = cp.checkPanel({ ...cp.templates(path.join(__dirname, "../examples/panels")).find((t) => t.name === "phone-device").panel, device: "ph9", broker: {} });
  const seen = [], other = [], got = [];
  const close = panels.watch("a", panel, (e) => seen.push(e));
  panels.watch("b", panel, (e) => other.push(e)); // another panel, the same phone ID
  try {
    await waitFor(() => seen.some((e) => e.kind === "broker" && e.connected));
    // No phone yet: said, not lost silently.
    assert.throws(() => panels.send("a", panel, "cam", {}), (e) => e.status === 409 && /No phone/.test(e.message));
    const leave = phones.attach("a", panel, "ph9", (e) => got.push(e));
    await waitFor(() => got.some((e) => e.kind === "broker" && e.connected && e.direct));
    await waitFor(() => seen.some((e) => e.topic === "microflow/ph9/status" && e.payload === "online"));
    await panels.send("a", panel, "cam", {});
    assert.equal((await waitFor(() => got.find((e) => e.kind === "command"))).text, "snap");
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(9000, 5)]);
    await phones.picture("a", "ph9", jpeg);
    const pic = await waitFor(() => seen.find((e) => e.kind === "picture"));
    assert.equal(pic.url, "data:image/jpeg;base64," + jpeg.toString("base64"));
    await phones.publish("a", "ph9", "gps", { lat: 1, lon: 2 });
    await waitFor(() => seen.some((e) => e.topic === "microflow/ph9/gps"));
    // The panel closes and opens again: the kept values come back.
    close();
    await waitFor(() => !panels.live.has("a"));
    const again = [];
    panels.watch("a", panel, (e) => again.push(e));
    await waitFor(() => again.some((e) => e.topic === "microflow/ph9/gps"));
    leave();
    await waitFor(() => again.some((e) => e.topic === "microflow/ph9/status" && e.payload === "offline"));
    assert.ok(!other.some((e) => e.kind === "value" || e.kind === "picture"), "another panel hears nothing");
    // A broker set later: no longer direct.
    assert.notEqual(panels.key(panel), panels.key({ ...panel, broker: { url } }));
  } finally {
    phones.stop();
    panels.stop();
  }
  assert.equal(direct.links.size, 0);
});

test("Map widget: positions, tiles and a link", () => {
  assert.deepEqual(W.position('{"lat":48.8584,"lon":2.2945,"acc":12}', { accField: "acc" }), { lat: 48.8584, lon: 2.2945, acc: 12 });
  assert.deepEqual(W.position("48.8584, 2.2945"), { lat: 48.8584, lon: 2.2945 });
  assert.deepEqual(W.position({ latitude: 1, longitude: 2 }), { lat: 1, lon: 2 });
  for (const bad of ["", "abc", '{"lat":"x"}', "95,10", undefined]) assert.equal(W.position(bad), null, String(bad));
  const w = W.create("map", 0, 0, "m");
  assert.equal(w.read.topic, "gps");
  const html = W.draw(w, { value: '{"lat":48.8584,"lon":2.2945,"acc":12}' });
  // The tile under the point (Eiffel Tower, zoom 16) is the middle one (offset 0..256).
  const middle = /src="https:\/\/tile\.openstreetmap\.org\/16\/33185\/22545\.png" style="left:(-?[\d.]+)px;top:(-?[\d.]+)px"/.exec(html);
  assert.ok(middle && middle[1] <= 0 && middle[1] > -256 && middle[2] <= 0 && middle[2] > -256, "middle tile");
  assert.match(html, /openstreetmap\.org\/\?mlat=48\.858400&amp;mlon=2\.294500/);
  assert.match(html, /± 12 m/);
  assert.match(W.draw(w, {}), /No position yet/);
  // The checks keep it, and drop a script in its fields.
  const p = cp.checkPanel({ name: "m", widgets: [{ ...w, props: { ...w.props, latField: "lat" } }] });
  assert.equal(p.widgets[0].type, "map");
  assert.doesNotMatch(W.draw({ ...w, label: "<script>" }, {}), /<script>/);
});

test("BLE phone node: firmware, checks and the simulator", () => {
  const flow = (extra = []) => ({
    name: "p",
    board: "esp32",
    nodes: [
      { id: "p", type: "ble-phone", label: "Phone", config: { name: "Bench 1" } },
      { id: "d", type: "debug", label: "Log", config: {} },
      { id: "i", type: "inject", label: "Hi", config: { payload: "hello" } },
      ...extra,
    ],
    edges: [
      { from: "p", to: "d" },
      { from: "i", to: "p" },
    ],
  });
  assert.deepEqual(analyze(flow(), "esp32").errors, []);
  const { source, fqbn } = build(flow(), { board: "esp32", ssid: "n", host: "h", profile: "release" });
  assert.match(source, /BLEStream mfPhone;/);
  assert.match(source, /mfPhone\.begin\("Bench 1"\)/);
  assert.match(source, /BLE\.begin\("Bench 1"\)/);
  assert.match(source, /BLEDevice::init\("Bench 1"\)/);
  assert.match(source, /mfPhoneLoop\(\);/);
  assert.match(source, /6E400001-B5A3-F393-E0A9-E50E24DCCA9E/);
  assert.match(source, /mfPhoneSend\(value\); return;/);
  assert.match(fqbn, /PartitionScheme=min_spiffs/);
  // One per board, and not with BLE out (both advertise).
  assert.match(analyze(flow([{ id: "p2", type: "ble-phone", label: "Phone 2", config: { name: "B" } }]), "esp32").errors.join(), /one BLE phone node per board/);
  assert.match(analyze(flow([{ id: "o", type: "ble-out", label: "Broadcast", config: { link: "l" } }]), "esp32").errors.join(), /cannot share the radio with BLE out/);
  assert.deepEqual(analyze(flow([{ id: "b", type: "ble-in", label: "Hear", config: { link: "l" } }]), "esp32").errors, []);
  // Not on boards without the ESP32's BLE.
  assert.ok(analyze({ ...flow(), board: "esp8266" }, "esp8266").errors.length);
  // Names.
  const def = types["ble-phone"];
  assert.throws(() => def.validate({ name: "" }));
  assert.throws(() => def.validate({ name: 'a"b' }));
  assert.throws(() => def.validate({ name: "x".repeat(21) }));
  // Simulator: a marked line passes on; anything else would go to the phone (logged).
  const logged = [];
  const ctx = { ble: (to, v) => logged.push([to, v]) };
  assert.equal(def.host("\x1eout 1 on", { config: { name: "B" } }, ctx), "out 1 on");
  assert.equal(def.host('{"out":[1]}', { config: { name: "B" } }, ctx), undefined);
  assert.deepEqual(logged, [["phone B", '{"out":[1]}']]);
});

test("example #69 and the Phone device panel go together", () => {
  const numbers = require("../examples/numbers.json");
  assert.equal(numbers["products/esp32-ble-phone-4out"], 69);
  const product = require("../examples/products/esp32-ble-phone-4out.json");
  validate(structuredClone(product.flow));
  assert.deepEqual(analyze(structuredClone(product.flow), "esp32").errors, []);
  const code = product.flow.nodes.find((n) => n.type === "arduino").config.message;
  assert.match(code, /from == "PHONE"/);
  assert.match(code, /STATE = ioState\(\);/);
  const t = cp.templates(path.join(__dirname, "..", "examples", "panels")).find((x) => x.name === "phone-device");
  assert.equal(t.product, 69);
  const ws = t.panel.widgets;
  // Every command the panel sends is one the phone app knows.
  const words = ["snap", "every", "gps", "torch", "vibrate", "say", "ble", "camera", "status"];
  for (const w of ws) for (const k of ["on", "off", "press", "payload"]) if (w.write?.[k]) assert.ok(words.includes(w.write[k].split(" ")[0]), `${w.id}: ${w.write[k]}`);
  // The Bluetooth switches send what #69 understands, and read its answer.
  const out2 = ws.find((w) => w.id === "out2");
  assert.equal(out2.write.on, "ble out 2 on");
  assert.deepEqual(out2.read, { device: "", topic: "ble", field: "out.1" });
  assert.equal(W.isOn(W.pick('{"out":[0,1,0,0]}', out2.read.field)), true);
  assert.ok(ws.some((w) => w.type === "map" && w.read.topic === "gps"));
  assert.ok(ws.some((w) => w.type === "camera" && w.read.topic === "cam" && w.write.payload === "snap"));
});

test("API: the phone app's page, event stream, values and pictures", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, type = "application/json") =>
    fetch(base + p, { method: "POST", headers: { "Content-Type": type }, body: type === "application/json" ? JSON.stringify(body) : body });
  const w = await watcher("microflow/tab-1/#");
  const ctrl = new AbortController();
  try {
    const page = await fetch(base + "/phone/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<script src="\/phone\/phone\.js(\?v=[\d.]+)?">/);
    const redirect = await fetch(base + "/phone?start", { redirect: "manual" });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), "/phone/?start");
    for (const f of ["/phone/manifest.webmanifest", "/phone/sw.js", "/phone/icon.svg", "/phone/phone.css"]) assert.equal((await fetch(base + f)).status, 200, f);
    const panel = await (await post("/api/control-panels", { name: "Phones", broker: { url } })).json();
    // Not open yet: 409.
    assert.equal((await post(`/api/phone/${panel.id}/publish`, { phone: "tab-1", kind: "gps", payload: "1,2" })).status, 409);
    assert.equal((await fetch(`${base}/api/phone/${panel.id}/live?phone=bad/id`)).status, 400);
    assert.equal((await fetch(`${base}/api/phone/nope/live?phone=tab-1`)).status, 404);
    // The phone app opens its stream: online, then a command arrives.
    const res = await fetch(`${base}/api/phone/${panel.id}/live?phone=tab-1`, { signal: ctrl.signal });
    const events = [];
    (async () => {
      const dec = new TextDecoder();
      let buf = "";
      for await (const chunk of res.body) {
        buf += dec.decode(chunk);
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
        }
      }
    })().catch(() => {});
    await waitFor(() => events.some((e) => e.kind === "broker" && e.connected));
    await waitFor(() => w.got.some((m) => m.t === "microflow/tab-1/status" && m.s === "online"));
    await new Promise((r) => setTimeout(r, 100));
    w.c.publish("microflow/tab-1/cmd/set", "snap");
    await waitFor(() => events.some((e) => e.kind === "command" && e.text === "snap"));
    // Values and a picture.
    const ok = await post(`/api/phone/${panel.id}/publish`, { phone: "tab-1", kind: "state", payload: { every: 10, torch: 0 } });
    assert.equal(ok.status, 200);
    assert.equal((await post(`/api/phone/${panel.id}/publish`, { phone: "tab-1", kind: "telemetry", payload: 1 })).status, 400);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(100, 1), Buffer.from([0xff, 0xd9])]);
    const pic = await post(`/api/phone/${panel.id}/picture?phone=tab-1`, jpeg, "image/jpeg");
    assert.deepEqual(await pic.json(), { ok: true, topic: "microflow/tab-1/cam", bytes: jpeg.length, parts: 1 });
    await waitFor(() => w.got.some((m) => m.t === "microflow/tab-1/state" && JSON.parse(m.s).every === 10));
    await waitFor(() => w.got.some((m) => m.t === "microflow/tab-1/cam"));
  } finally {
    ctrl.abort();
    w.c.end(true);
    server.close();
  }
});
