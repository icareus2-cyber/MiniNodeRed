// Control panels (lib/controlpanel.js, public/control/): checks, the store, the live
// hub with an in-memory broker, the ready-made panels and the API.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const path = require("node:path");
const mqtt = require("mqtt");
const { Aedes } = require("aedes");
process.env.DB_PATH = ":memory:";
const { app, db, stop, store } = require("../server");
const machineIo = require("../lib/machineio");
const cp = require("../lib/controlpanel");
const W = require("../public/control/widgets");
const { openStore } = require("../lib/store");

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
const panelOf = (widgets, extra = {}) => ({
  name: "Test",
  device: "dev1",
  broker: { url, username: "", password: "" },
  widgets,
  ...extra,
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

test("widgets: every kind makes a widget the checks accept, and draws", () => {
  const widgets = Object.keys(W.TYPES).map((type, i) => W.create(type, i * 10, 0, "w" + i));
  const p = cp.checkPanel(panelOf(widgets));
  assert.equal(p.widgets.length, Object.keys(W.TYPES).length);
  for (const w of p.widgets) {
    const html = W.draw(w, { value: 1, on: true, online: true, now: Date.now() });
    assert.equal(typeof html, "string");
    assert.doesNotMatch(html, /undefined|NaN/, w.type);
  }
});

test("widgets: payloads, topics and on/off words", () => {
  const sw = { type: "switch", write: { topic: "panel/io/set", on: "out 0 on", off: "out 0 off" }, props: {} };
  assert.equal(W.payloadFor(sw, { on: true }), "out 0 on");
  assert.equal(W.payloadFor(sw, { on: false }), "out 0 off");
  const sl = { type: "slider", write: { topic: "t", payload: '{"speed":{value}}' }, props: { min: 0, max: 100 } };
  assert.equal(W.payloadFor(sl, { value: 42 }), '{"speed":42}');
  assert.throws(() => W.payloadFor(sl, { value: 500 }));
  assert.equal(W.fullTopic("panel/io", "dev1"), "microflow/dev1/panel/io");
  assert.equal(W.fullTopic("/plant/line1", "dev1"), "plant/line1");
  assert.equal(W.pick('{"out":[0,1]}', "out.1"), 1);
  for (const v of [1, "1", "on", "true", "running", "HIGH"]) assert.equal(W.isOn(v), true, String(v));
  for (const v of [0, "0", "off", "false", "", "closed"]) assert.equal(W.isOn(v), false, String(v));
});

test("checkPanel: refuses bad documents and keeps a saved password", () => {
  const ok = (w) => cp.checkPanel(panelOf([w]));
  const lamp = W.create("lamp", 10, 10, "a");
  assert.throws(() => cp.checkPanel({ ...panelOf([]), name: "" }), /name/);
  assert.throws(() => cp.checkPanel({ ...panelOf([]), device: "bad device!" }), /Device ID/);
  assert.throws(() => cp.checkPanel({ ...panelOf([]), broker: { url: "http://x" } }), /mqtt:\/\//);
  assert.throws(() => cp.checkPanel({ ...panelOf([]), size: { w: 100, h: 100 } }), /size/);
  assert.throws(() => ok({ ...lamp, type: "rocket" }), /unknown kind/);
  assert.throws(() => ok({ ...lamp, read: { topic: "a/#" } }), /wildcards/);
  assert.throws(() => ok({ ...lamp, read: { topic: "a", field: "x;y" } }), /field/);
  assert.throws(() => ok({ ...lamp, props: { onColor: "red; background:url(x)" } }), /colour/);
  assert.throws(() => cp.checkPanel(panelOf([lamp, { ...lamp }])), /same id/);
  assert.throws(() => ok({ ...W.create("image", 0, 0, "i"), props: { src: "javascript:alert(1)" } }), /picture/);
  // Unknown properties are dropped; the background picture must be a picture.
  assert.equal(ok({ ...lamp, props: { onclick: "x" } }).widgets[0].props.onclick, undefined);
  assert.throws(() => cp.checkPanel({ ...panelOf([]), background: { image: "data:text/html;base64,AAAA" } }), /Background/);
  // Password: blank keeps the stored one, clearPassword removes it; pages never see it.
  const saved = cp.checkPanel({ ...panelOf([]), broker: { url, password: "s3cret" } });
  assert.equal(cp.checkPanel({ ...panelOf([]), broker: { url, password: "" } }, saved).broker.password, "s3cret");
  assert.equal(cp.checkPanel({ ...panelOf([]), broker: { url, clearPassword: true } }, saved).broker.password, "");
  const pub = cp.publicPanel(saved);
  assert.equal(pub.broker.password, undefined);
  assert.equal(pub.broker.hasPassword, true);
  assert.doesNotMatch(JSON.stringify(pub), /s3cret/);
});

test("topicsOf: read topics and the status of each board used", () => {
  const p = cp.checkPanel(
    panelOf([
      { ...W.create("lamp", 0, 0, "a"), read: { device: "", topic: "panel/io", field: "in.0" } },
      { ...W.create("value", 0, 0, "b"), read: { device: "other", topic: "temp", field: "" } },
      { ...W.create("value", 0, 0, "c"), read: { device: "", topic: "/plant/level", field: "" } },
      W.create("status", 0, 0, "d"),
    ]),
  );
  assert.deepEqual(cp.topicsOf(p).sort(), [
    "microflow/dev1/panel/io",
    "microflow/dev1/status",
    "microflow/other/status",
    "microflow/other/temp",
    "plant/level",
  ]);
});

test("Pictures: camera parts in any order make one picture", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3000, 7), Buffer.from([0xff, 0xd9])]);
  const part = (shot, i, n, data) => Buffer.concat([Buffer.from([0x4d, 0x46, shot, i >> 8, i & 255, n >> 8, n & 255]), data]);
  const pics = new cp.Pictures();
  const chunks = [jpeg.subarray(0, 1000), jpeg.subarray(1000, 2000), jpeg.subarray(2000)];
  assert.equal(pics.add("t", part(1, 2, 3, chunks[2])), null);
  assert.equal(pics.add("t", part(1, 0, 3, chunks[0])), null);
  const pic = pics.add("t", part(1, 1, 3, chunks[1]));
  assert.equal(pic.type, "image/jpeg");
  assert.deepEqual(pic.data, jpeg);
  // A new shot drops the parts of the old one.
  assert.equal(pics.add("t", part(2, 0, 2, chunks[0])), null);
  assert.equal(pics.add("t", part(3, 1, 2, chunks[1])), null);
});

test("store: panels belong to their owner; the first account claims open-mode ones", () => {
  const s = openStore(":memory:");
  try {
    const doc = cp.checkPanel(panelOf([]));
    const open = s.savePanel(null, doc, undefined);
    const ann = s.createUser({ name: "ann", password: "password-ann-1" });
    const bob = s.createUser({ name: "bob", password: "password-bob-1" });
    assert.equal(ann.admin, true);
    assert.equal(bob.admin, false);
    const mine = s.savePanel(null, { ...doc, name: "Bob's" }, bob);
    assert.deepEqual(s.listPanels(bob).map((p) => p.name), ["Bob's"]);
    assert.equal(s.getPanel(open.id, bob), null);
    assert.ok(s.getPanel(open.id, ann), "claimed by the first account");
    assert.equal(s.listPanels(ann).length, 2, "an admin sees all");
    // Saving over someone else's id makes a new panel instead.
    const copy = s.savePanel(open.id, { ...doc, name: "Not yours" }, bob);
    assert.notEqual(copy.id, open.id);
    assert.equal(s.getPanel(open.id, ann).name, "Test");
    assert.equal(s.deletePanel(mine.id, { id: 999, admin: false }), false);
    assert.equal(s.deletePanel(mine.id, bob), true);
    assert.equal(s.getPanel(mine.id, bob), null);
  } finally {
    s.close();
  }
});

test("PanelHub: streams values, history and pictures, and sends only what widgets say", async () => {
  const hub = new cp.PanelHub({ linger: 50 });
  const panel = cp.checkPanel(
    panelOf([
      { ...W.create("switch", 0, 0, "sw"), read: { device: "", topic: "panel/io", field: "out.0" }, write: { device: "", topic: "panel/io/set", on: "out 0 on", off: "out 0 off" } },
      { ...W.create("chart", 0, 0, "ch"), read: { device: "", topic: "temp", field: "" } },
      { ...W.create("lamp", 0, 0, "lp"), read: { device: "", topic: "panel/io", field: "in.0" } },
      { ...W.create("camera", 0, 0, "cam"), read: { device: "", topic: "panel/cam", field: "" }, write: { device: "", topic: "panel/io/set", payload: "snap" } },
    ]),
  );
  const board = mqtt.connect(url);
  await new Promise((r) => board.once("connect", r));
  const got = [];
  board.subscribe("microflow/dev1/#");
  board.on("message", (t, b) => t.endsWith("/set") && got.push(`${t}=${b}`));
  board.publish("microflow/dev1/panel/io", JSON.stringify({ out: [1, 0, 0, 0], in: [0, 0, 0, 0] }), { retain: true });
  const events = [];
  const leave = hub.watch("p1", panel, (e) => events.push(e));
  try {
    await waitFor(() => events.some((e) => e.kind === "broker" && e.connected));
    await waitFor(() => events.some((e) => e.kind === "value" && e.topic === "microflow/dev1/panel/io"));
    board.publish("microflow/dev1/temp", "21.5");
    board.publish("microflow/dev1/temp", "22");
    await waitFor(() => events.filter((e) => e.topic === "microflow/dev1/temp").length === 2);
    // Pictures arrive whole.
    const jpeg = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
    board.publish("microflow/dev1/panel/cam", Buffer.concat([Buffer.from([0x4d, 0x46, 9, 0, 0, 0, 1]), jpeg]));
    const pic = await waitFor(() => events.find((e) => e.kind === "picture"));
    assert.equal(pic.url, "data:image/jpeg;base64," + jpeg.toString("base64"));
    // A second page gets the state at once, with the chart's history.
    const later = [];
    const leave2 = hub.watch("p1", panel, (e) => later.push(e));
    assert.deepEqual(later.find((e) => e.kind === "history").points.map((p) => p[1]), [21.5, 22]);
    assert.ok(later.some((e) => e.kind === "picture"));
    assert.ok(later.some((e) => e.kind === "value" && e.topic === "microflow/dev1/panel/io"));
    leave2();
    // Sending: the topic and payload come from the widget.
    assert.deepEqual(await hub.send("p1", panel, "sw", { on: true }), { ok: true, topic: "microflow/dev1/panel/io/set", payload: "out 0 on" });
    await hub.send("p1", panel, "sw", { on: false });
    await hub.send("p1", panel, "cam", {});
    await waitFor(() => got.length === 3);
    assert.deepEqual(got, [
      "microflow/dev1/panel/io/set=out 0 on",
      "microflow/dev1/panel/io/set=out 0 off",
      "microflow/dev1/panel/io/set=snap",
    ]);
    assert.throws(() => hub.send("p1", panel, "lp", { on: true }), /sends nothing/);
    assert.throws(() => hub.send("p1", panel, "nope", {}), /not on this panel/);
    assert.throws(() => hub.send("p2", panel, "sw", { on: true }), (e) => e.status === 409);
    // Saved with other topics: open pages are told to reload.
    hub.changed("p1", { ...panel, widgets: panel.widgets.slice(0, 1) });
    assert.ok(events.some((e) => e.kind === "reload"));
    assert.equal(hub.live.has("p1"), false);
  } finally {
    leave();
    hub.stop();
    board.end(true);
  }
});

test("ready-made panels load and match their example", () => {
  const list = cp.templates(path.join(__dirname, "..", "examples", "panels"));
  assert.ok(list.length >= 1);
  const io = list.find((t) => t.name === "freenove-s3cam-io");
  assert.equal(io.product, 68);
  const numbers = require("../examples/numbers.json");
  assert.equal(numbers["products/freenove-s3cam-control-panel"], 68);
  const product = require("../examples/products/freenove-s3cam-control-panel.json");
  const topics = JSON.stringify(product.flow.nodes.map((n) => n.config?.topic));
  // The panel reads and writes what the example's Radio nodes use.
  for (const w of io.panel.widgets) {
    if (w.read?.topic && w.read.topic !== "panel/cam") assert.ok(topics.includes(`{{device}}/${w.read.topic}`), w.id);
    if (w.write?.topic) assert.ok(topics.includes(`{{device}}/${w.write.topic}`), w.id);
  }
  assert.match(JSON.stringify(product.flow), /cameraPublish\(\\"panel\/cam\\"\)/);
});

test("machine panels: tried without a board, their example runs simulated", async () => {
  const list = cp.templates(path.join(__dirname, "..", "examples", "panels")).filter((t) => t.panel.demo);
  assert.deepEqual(list.map((t) => t.product).sort(), [70, 71, 72, 73, 74]);
  assert.equal(cp.checkPanel({ ...panelOf([]), demo: "../server" }).demo, undefined);
  const hub = new cp.PanelHub({ linger: 0 });
  try {
    await Promise.all(
      list.map(async ({ name, panel, product }) => {
        assert.equal(require("../examples/numbers.json")[name], product);
        let got = null, io = null, n = 0;
        const status = [];
        const leave = hub.watch(name, panel, (e) => {
          if (e.kind !== "value") return;
          if (e.topic.endsWith("/status")) return status.push(e.payload);
          // (a board's MQTT packet holds 512 bytes, topic included)
          assert.ok(Buffer.byteLength(e.payload) < 420, name);
          if (e.topic.endsWith("/machine/io")) return (io = JSON.parse(e.payload));
          got = JSON.parse(e.payload);
          n++;
        });
        await waitFor(() => got);
        assert.equal(status.at(-1), "online");
        // Every value the panel shows is in the machine's state.
        for (const w of panel.widgets)
          if (w.read?.field) assert.notEqual(W.pick(JSON.stringify(got), w.read.field), undefined, `${name} ${w.id}`);
        const before = got.text;
        const start = panel.widgets.find((w) => w.write?.press === "start");
        await hub.send(name, panel, start.id, { down: true });
        await waitFor(() => got.text !== before);
        await waitFor(() => io?.on.includes("1")); // a device is on (the I/O list)
        assert.equal(io.on.length, machineIo.MACHINES[name].devices.length);
        const was = n;
        await waitFor(() => n > was + 1, 4000);
        leave();
      }),
    );
  } finally {
    hub.stop();
  }
});

test("machine panels: I/O pins are checked, and every board gets a program", () => {
  const { validate, analyze } = require("../lib/flow");
  for (const name of Object.keys(machineIo.MACHINES)) {
    const { flow } = require(`../examples/${name}.json`);
    // The example has the default pins: ESP32-S3 development kit, every component wired.
    const io = machineIo.defaultIo(name);
    assert.equal(io.board, "esp32s3-n16r8");
    assert.equal(flow.board, "esp32s3-n16r8");
    assert.ok(Object.values(io.pins).every(Number.isInteger), name);
    assert.deepEqual(machineIo.applyIo(name, flow, io), flow);
    assert.deepEqual(cp.checkPanel({ ...panelOf([]), demo: name }).io, io);
    for (const b of machineIo.boards()) {
      const out = machineIo.checkIo(name, machineIo.defaultIo(name, b.id));
      assert.deepEqual(analyze(validate(machineIo.applyIo(name, flow, out)), b.id).errors, [], `${name} ${b.id}`);
    }
  }
  const io = (pins, board) => machineIo.checkIo("bottle-filling-line", { board, pins });
  assert.throws(() => io({ "pump.out": 4, "pump.loop": 4 }), /used twice/);
  assert.throws(() => io({ "pump.out": 35 }), /PSRAM/);
  assert.throws(() => io({ "pump.out": 34 }, "esp32"), /input only/);
  assert.throws(() => io({}, "nope"), /cannot run/);
  assert.equal(io({ "pump.loop": 34 }, "esp32").pins["pump.loop"], 34);
  assert.equal(cp.checkPanel(panelOf([])).io, undefined);
});

test("machine program: the limit ends a move, a missing loopback stops everything", async () => {
  const { createBus } = require("../lib/localbus");
  const { FlowRuntime } = require("../lib/runtime");
  const bus = createBus(), pins = {}, machine = {};
  const rt = new FlowRuntime((kind, text, data) => kind === "gpio" && (pins[data.pin] = Number(data.value)), { connect: bus.connect });
  const client = bus.connect("mqtt://x");
  client.on("connect", () => client.subscribe(["microflow/dev1/machine/state"]));
  client.on("message", (t, buf) => Object.assign(machine, JSON.parse(buf)));
  try {
    rt.start({ flow: require("../examples/auto-loader-unloader.json").flow, mode: "host", deviceId: "dev1", broker: { url: "mqtt://simulated" } });
    const { pins: p } = machineIo.defaultIo("auto-loader-unloader");
    const input = (node, closed) => rt.run(node, closed ? "0" : "1");
    await waitFor(() => machine.text === "STOPPED");
    input("key1", false);
    input("key1", true);
    await waitFor(() => pins[p["loader.out"]] === 1);
    input("d1loop", true);
    await waitFor(() => machine.text === "RUNNING");
    input("d1limit", true); // the pusher reached the end
    await waitFor(() => pins[p["loader.out"]] === 0 && pins[p["belt1.out"]] === 1);
    input("d1loop", false);
    // Conveyor 1 is switched on but never confirms it.
    await waitFor(() => machine.alarm === "NO LOOPBACK: Conveyor 1", 4000);
    await waitFor(() => machine.text === "ALARM" && pins[p["belt1.out"]] === 0 && pins[p["red.lamp"]] === 1);
    input("key1", false);
    input("key1", true);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(machine.text, "ALARM"); // only RESET ends it
    input("key3", false);
    input("key3", true);
    await waitFor(() => machine.text === "STOPPED" && machine.alarm === "none");
  } finally {
    rt.stop();
    client.end(true);
  }
});

test("lifting platform: the empty sensor sends it back to the start, UP and DOWN by hand", async () => {
  const { createBus } = require("../lib/localbus");
  const { FlowRuntime } = require("../lib/runtime");
  const bus = createBus(), pins = {}, machine = {};
  const { pins: p } = machineIo.defaultIo("lifting-platform");
  const up = p["up.out"], down = p["down.out"];
  const rt = new FlowRuntime((kind, text, data) => {
    if (kind !== "gpio") return;
    pins[data.pin] = Number(data.value);
    assert.ok(!(pins[up] && pins[down]), "UP and DOWN on together");
  }, { connect: bus.connect });
  const client = bus.connect("mqtt://x");
  client.on("connect", () => client.subscribe(["microflow/dev1/machine/state"]));
  client.on("message", (t, buf) => Object.assign(machine, JSON.parse(buf)));
  const command = (text) => client.publish("microflow/dev1/machine/cmd/set", text);
  const input = (node, closed) => rt.run(node, closed ? "0" : "1");
  try {
    rt.start({ flow: require("../examples/lifting-platform.json").flow, mode: "host", deviceId: "dev1", broker: { url: "mqtt://simulated" } });
    await waitFor(() => machine.text === "STOPPED");
    input("d2limit", true); // at the start position
    command("start");
    await waitFor(() => pins[up] === 1);
    input("d1loop", true);
    input("d2limit", false);
    // The empty sensor: UP off, then (after a rest) DOWN on.
    input("sensor1", true);
    await waitFor(() => pins[up] === 0);
    input("d1loop", false);
    const off = Date.now();
    await waitFor(() => pins[down] === 1);
    assert.ok(Date.now() - off >= 350, "a rest between the directions");
    input("d2loop", true);
    input("sensor1", false);
    assert.equal(pins[p["belt.out"]] || 0, 0);
    input("d2limit", true); // back at the start
    await waitFor(() => pins[down] === 0 && machine.text === "LOAD BOARDS");
    input("d2loop", false);
    // By hand: up while the button is held; DOWN is refused at the start position.
    command("down 1");
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(pins[down], 0);
    command("up 1");
    await waitFor(() => pins[up] === 1);
    input("d1loop", true);
    command("up 0");
    await waitFor(() => pins[up] === 0);
    input("d1loop", false);
    // The button on the machine: not past the top.
    input("key4", false);
    input("key4", true);
    await waitFor(() => pins[up] === 1);
    input("d1loop", true);
    input("d2limit", false);
    input("d1limit", true);
    await waitFor(() => pins[up] === 0);
    assert.equal(machine.alarm, "none");
  } finally {
    rt.stop();
    client.end(true);
  }
});

test("API: save, list, read without the password, send, delete", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api/control-panels`;
  const call = async (p, body, method) => {
    const res = await fetch(base + p, {
      method: method || (body ? "POST" : "GET"),
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    // The page at its short address, with absolute asset paths (works at /controlpanel/ too).
    for (const p of ["/controlpanel", "/controlpanel/"]) {
      const page = await fetch(`http://127.0.0.1:${server.address().port}${p}`);
      assert.equal(page.status, 200, p);
      assert.match(await page.text(), /<script src="\/control\/control\.js">/);
    }
    assert.ok((await call("/templates")).body.length >= 1);
    const sw = { ...W.create("switch", 0, 0, "sw"), write: { device: "", topic: "panel/io/set", on: "1", off: "0" } };
    const made = await call("", { ...panelOf([sw]), broker: { url, password: "pw" } });
    assert.equal(made.status, 200);
    assert.equal(made.body.broker.password, undefined);
    assert.equal(made.body.broker.hasPassword, true);
    const id = made.body.id;
    assert.equal(store.getPanel(id).broker.password, "pw");
    // Saved again from the page (no password): the stored one stays.
    const again = await call("", { ...made.body, name: "Renamed" });
    assert.equal(again.body.id, id);
    assert.equal(store.getPanel(id).broker.password, "pw");
    assert.deepEqual((await call("")).body.map((p) => p.name), ["Renamed"]);
    assert.equal((await call("", { ...panelOf([]), name: "" })).status, 400);
    // Not connected yet (no page has the panel open): 409.
    assert.equal((await call(`/${id}/send`, { widget: "sw", input: { on: true } })).status, 409);
    assert.equal((await call("/nope")).status, 404);
    assert.equal((await call(`/${id}`, undefined, "DELETE")).body.ok, true);
    assert.equal((await call(`/${id}`)).status, 404);
  } finally {
    server.close();
  }
});
