// Control panels: screens of switches, lamps, gauges and mimic symbols (tanks, pumps,
// valves, pipes…) that control and watch Microflow boards over MQTT.
//
// A panel is a JSON document (checkPanel) saved per user in the store. While someone
// has it open, PanelHub keeps one MQTT client for it: it subscribes to the topics its
// widgets read, streams what arrives to the open pages (Server-Sent Events) and keeps
// the latest value of each topic for pages that open later. Pages never publish
// themselves: they say which widget was used and how (send()), and the hub builds the
// topic and payload from the saved panel, so a page can only send what its panel's
// widgets are set up to send. The broker password stays on the server. A panel without a
// broker is linked directly to the phones that chose it (lib/directbus.js), no MQTT.
//
// Board side: a Radio out publishes a value on microflow/<device>/<topic> (retained, so
// a panel that opens later shows it at once); a Radio in on …/<topic>/set receives
// commands; C/C++ code sends Camera pictures with cameraPublish("<topic>").
const mqtt = require("mqtt");
const { DirectBus } = require("./directbus");
const { createBus } = require("./localbus");
const { FlowRuntime } = require("./runtime");
const fs = require("node:fs");
const path = require("node:path");
const machineIo = require("./machineio");
const panelPins = require("./panelpins");
const W = require("../public/control/widgets");

const EXAMPLES = path.join(__dirname, "..", "examples");
const LIMITS = {
  widgets: 300,
  image: 2_000_000, // one picture (data URL characters)
  background: 3_000_000,
  document: 8_000_000,
  history: 600, // trend points kept per topic
};
const DEVICE = /^[A-Za-z0-9_-]{0,32}$/;
const IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;
const FIELD = /^[A-Za-z0-9_.-]{0,64}$/;
const DEMO = /^[a-z0-9-]{1,60}$/;
const bad = (message) => Object.assign(Error(message), { status: 400 });
const str = (v, max, what) => {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" && typeof v !== "number") throw bad(`${what}: text expected.`);
  const s = String(v);
  if (s.length > max) throw bad(`${what}: at most ${max} characters.`);
  if (s.includes("\0")) throw bad(`${what}: invalid character.`);
  return s;
};
// A topic of the board (relative) or "/" + a whole topic: no wildcards here.
function checkTopic(t, what) {
  const s = str(t, 128, what);
  if (/[#+]/.test(s)) throw bad(`${what}: wildcards (+ #) are not allowed.`);
  if (s && !s.replace(/^\//, "")) throw bad(`${what}: empty topic.`);
  return s;
}
function checkDevice(d, what) {
  const s = str(d, 32, what);
  if (!DEVICE.test(s)) throw bad(`${what}: letters, digits, - and _ only (up to 32).`);
  return s;
}
function checkBrokerUrl(url) {
  const s = str(url, 300, "Broker URL");
  if (!s) return "";
  let u;
  try {
    u = new URL(s);
  } catch {
    throw bad("Broker URL: e.g. mqtt://192.168.1.10:1883 or mqtts://<address>.emqxsl.com:8883");
  }
  if (!["mqtt:", "mqtts:", "ws:", "wss:"].includes(u.protocol))
    throw bad("Broker URL: use mqtt://, mqtts://, ws:// or wss://");
  return u.href;
}
// A widget's properties: only the ones its kind has, of the right type.
function checkProps(type, props, id) {
  const out = {};
  for (const d of W.TYPES[type].props) {
    const v = props?.[d.key];
    const what = `Widget ${id}: ${d.label}`;
    if (v === undefined || v === null || v === "") {
      out[d.key] = d.type === "number" ? (v === "" || v === null ? null : d.default) : v === "" ? "" : d.default;
      continue;
    }
    if (d.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n) || n < d.min || n > d.max) throw bad(`${what}: a number from ${d.min} to ${d.max}.`);
      out[d.key] = n;
    } else if (d.type === "bool") out[d.key] = v === true;
    else if (d.type === "color") {
      if (!COLOR.test(String(v))) throw bad(`${what}: a colour such as #2f9e5b.`);
      out[d.key] = String(v);
    } else if (d.type === "select") {
      if (!(String(v) in d.options)) throw bad(`${what}: not one of the choices.`);
      out[d.key] = String(v);
    } else if (d.type === "image") {
      const s = String(v);
      if (s.length > LIMITS.image) throw bad(`${what}: the picture is too large (2 MB at most).`);
      if (!IMAGE.test(s)) throw bad(`${what}: a PNG, JPEG, WebP or GIF picture.`);
      out[d.key] = s;
    } else out[d.key] = str(v, d.max || 200, what);
  }
  return out;
}
function checkWidget(w, i, size) {
  if (!w || typeof w !== "object") throw bad(`Widget ${i + 1}: not a widget.`);
  const id = str(w.id, 40, `Widget ${i + 1} id`);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw bad(`Widget ${i + 1}: invalid id.`);
  const t = W.TYPES[w.type];
  if (!t) throw bad(`Widget ${id}: unknown kind “${String(w.type).slice(0, 30)}”.`);
  const n = (v, min, max, what) => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < min || x > max) throw bad(`Widget ${id}: ${what} out of range.`);
    return Math.round(x);
  };
  const out = {
    id,
    type: w.type,
    x: n(w.x, -2000, size.w + 2000, "x"),
    y: n(w.y, -2000, size.h + 2000, "y"),
    w: n(w.w, 10, 4000, "width"),
    h: n(w.h, 10, 4000, "height"),
    label: str(w.label, 80, `Widget ${id}: label`),
    props: checkProps(w.type, w.props, id),
  };
  if (t.read && w.read) {
    out.read = {
      device: checkDevice(w.read.device, `Widget ${id}: device`),
      topic: t.read === "status" ? "" : checkTopic(w.read.topic, `Widget ${id}: topic`),
      field: str(w.read.field, 64, `Widget ${id}: field`),
    };
    if (!FIELD.test(out.read.field)) throw bad(`Widget ${id}: field: letters, digits, _ - and . only.`);
  }
  if (t.write && w.write) {
    const p = (k) => str(w.write[k], 256, `Widget ${id}: ${k} payload`);
    out.write = { device: checkDevice(w.write.device, `Widget ${id}: device`), topic: checkTopic(w.write.topic, `Widget ${id}: write topic`) };
    if (t.write === "toggle") Object.assign(out.write, { on: p("on"), off: p("off") });
    if (t.write === "press") Object.assign(out.write, { press: p("press"), release: p("release") });
    if (t.write === "value" || t.write === "send") out.write.payload = p("payload");
  }
  // What it is connected to on the panel's own board (lib/panelpins.js).
  const pin = panelPins.checkPin(w);
  if (pin) out.pin = pin;
  return out;
}
// The flow of a simulated machine: the example of a ready-made panel, or null.
function demoFlow(name) {
  if (!DEMO.test(name) || !fs.existsSync(path.join(EXAMPLES, "panels", name + ".json"))) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(EXAMPLES, name + ".json"), "utf8")).flow;
  } catch {
    return null;
  }
}
// The I/O pins of a machine panel (lib/machineio.js).
function ioOf(doc) {
  const io = machineIo.checkIo(String(doc.demo), doc.io);
  return io ? { io } : {};
}
// The program of a machine panel for its board: the example with the chosen pins.
function machineProgram(panel) {
  if (!panel.demo && panel.chip) return panelPins.programOf(panel);
  if (!machineIo.MACHINES[panel.demo]) throw bad("This panel has no machine program.");
  const io = machineIo.checkIo(panel.demo, panel.io);
  return { ...machineIo.applyIo(panel.demo, demoFlow(panel.demo), io), name: panel.name };
}
const isDemo = (panel) => !!panel.demo && !panel.broker.url && !!panel.device;
// The panel as saved. keep: the stored panel, whose broker password stays when the new
// one is left blank (pages never see it).
function checkPanel(doc, keep = null) {
  if (!doc || typeof doc !== "object") throw bad("Not a control panel.");
  const name = str(doc.name, 80, "Name").trim();
  if (!name) throw bad("Give the panel a name.");
  const size = {
    w: Math.round(Number(doc.size?.w) || 1280),
    h: Math.round(Number(doc.size?.h) || 720),
  };
  if (size.w < 320 || size.w > 3840 || size.h < 240 || size.h > 2160)
    throw bad("Panel size: 320×240 to 3840×2160.");
  const background = {
    color: COLOR.test(String(doc.background?.color || "")) ? doc.background.color : "#eef2ef",
    image: "",
    fit: doc.background?.fit === "contain" ? "contain" : "cover",
  };
  if (doc.background?.image) {
    const s = String(doc.background.image);
    if (s.length > LIMITS.background) throw bad("Background picture: 3 MB at most.");
    if (!IMAGE.test(s)) throw bad("Background picture: PNG, JPEG, WebP or GIF.");
    background.image = s;
  }
  const b = doc.broker || {};
  const broker = {
    url: checkBrokerUrl(b.url),
    username: str(b.username, 100, "Broker user"),
    password: str(b.password, 200, "Broker password") || (keep?.broker?.url ? keep.broker.password || "" : ""),
  };
  if (b.clearPassword === true) broker.password = "";
  if (!Array.isArray(doc.widgets ?? [])) throw bad("Widgets: a list expected.");
  const widgets = (doc.widgets || []).map((w, i) => checkWidget(w, i, size));
  if (widgets.length > LIMITS.widgets) throw bad(`At most ${LIMITS.widgets} widgets on one panel.`);
  if (new Set(widgets.map((w) => w.id)).size !== widgets.length) throw bad("Two widgets have the same id.");
  const chip = panelPins.checkChip(doc.chip);
  const out = {
    name,
    description: str(doc.description, 500, "Description"),
    device: checkDevice(doc.device, "Device ID"),
    // The example (examples/<demo>.json) this panel's machine is simulated with while
    // it has no broker.
    ...(doc.demo && demoFlow(String(doc.demo)) ? { demo: String(doc.demo), ...ioOf(doc) } : {}),
    broker,
    size,
    background,
    ...(chip ? { chip } : {}), // the board of widgets connected to pins, over Bluetooth
    ...(doc.look === "cards" ? { look: "cards" } : {}), // rounded cards (control.css)
    widgets,
  };
  // The drawing for the other screen (computer or phone), kept with the panel.
  if (doc.other && typeof doc.other === "object") {
    const o = checkPanel({ name, size: doc.other.size, background: doc.other.background, look: doc.other.look, widgets: doc.other.widgets });
    out.other = { size: o.size, background: o.background, ...(o.look ? { look: o.look } : {}), widgets: o.widgets };
  }
  if (JSON.stringify(out).length > LIMITS.document) throw bad("The panel is too large (8 MB at most): use smaller pictures.");
  return out;
}
// What a page gets: the broker password replaced by whether there is one.
function publicPanel(p) {
  if (!p) return p;
  const { password, ...broker } = p.broker || {};
  return { ...p, broker: { ...broker, hasPassword: !!password } };
}
// The device of a widget's read or write (its own, else the panel's).
const deviceOf = (panel, part) => part?.device || panel.device;
// Every topic a panel listens to: values and pictures of its widgets, and the status
// of each board it uses.
function topicsOf(panel) {
  const topics = new Set();
  for (const w of panel.widgets) {
    const t = W.TYPES[w.type];
    if (!t?.read || !w.read) continue;
    const dev = deviceOf(panel, w.read);
    if (!dev && !w.read.topic.startsWith("/")) continue;
    if (t.read === "status") topics.add(`microflow/${dev}/status`);
    else if (w.read.topic) topics.add(W.fullTopic(w.read.topic, dev));
  }
  for (const w of panel.widgets) {
    const dev = deviceOf(panel, w.read) || deviceOf(panel, w.write);
    if (dev) topics.add(`microflow/${dev}/status`);
  }
  // A machine panel's I/O list shows its devices.
  if (panel.demo && panel.device) topics.add(W.fullTopic("machine/io", panel.device));
  return [...topics];
}
// Camera pictures come in parts (lib/camerafw.js): "MF", shot, part and parts (2 bytes
// each, high first), then that part of the picture. Pictures puts them together.
class Pictures {
  constructor() {
    this.open = new Map(); // topic → { shot, parts, got: Map(part → Buffer) }
  }
  static isPart(buf) {
    return Buffer.isBuffer(buf) && buf.length > 7 && buf[0] === 0x4d && buf[1] === 0x46;
  }
  // A whole picture { type, data } once its last part arrived, else null.
  add(topic, buf) {
    const shot = buf[2], part = (buf[3] << 8) | buf[4], parts = (buf[5] << 8) | buf[6];
    if (!parts || part >= parts || parts > 2048) return null;
    let p = this.open.get(topic);
    if (!p || p.shot !== shot || p.parts !== parts) this.open.set(topic, (p = { shot, parts, got: new Map() }));
    p.got.set(part, buf.subarray(7));
    if (p.got.size < parts) return null;
    this.open.delete(topic);
    const data = Buffer.concat([...Array(parts).keys()].map((i) => p.got.get(i)));
    const type = data[0] === 0x89 && data[1] === 0x50 ? "image/png" : "image/jpeg";
    return { type, data };
  }
}
// The live side: one MQTT client per open panel, shared by the pages showing it.
class PanelHub {
  constructor({ connect = mqtt.connect, linger = 30_000, direct = new DirectBus() } = {}) {
    this.connect = connect;
    this.direct = direct; // shared with the PhoneHub
    this.linger = linger; // keep a panel's client this long after its last page closed
    this.live = new Map(); // panel id → session
  }
  // A page opens the panel: write(event) receives { kind, … } objects.
  watch(id, panel, write) {
    let s = this.live.get(id);
    if (s && s.key !== this.key(panel)) {
      this.end(id);
      s = null;
    }
    if (!s) s = this.start(id, panel);
    clearTimeout(s.idle);
    s.viewers.add(write);
    write({ kind: "broker", ...s.state });
    for (const [topic, v] of s.last) write({ kind: "value", topic, payload: v.payload, time: v.time });
    for (const [topic, h] of s.history) if (h.length) write({ kind: "history", topic, points: h });
    for (const [topic, pic] of s.pics) write({ kind: "picture", topic, ...pic });
    return () => {
      s.viewers.delete(write);
      if (!s.viewers.size && this.live.get(id) === s)
        s.idle = setTimeout(() => this.live.get(id) === s && this.end(id), this.linger);
    };
  }
  // The things that need a new connection when they change.
  key(panel) {
    return JSON.stringify([panel.broker, topicsOf(panel), isDemo(panel) && [panel.demo, panel.device]]);
  }
  start(id, panel) {
    const s = {
      panel,
      key: this.key(panel),
      viewers: new Set(),
      last: new Map(),
      history: new Map(),
      pics: new Map(),
      pictures: new Pictures(),
      state: { connected: false, message: "Connecting…" },
      direct: !panel.broker.url && !isDemo(panel),
      client: null,
      machine: null, // the simulated machine of a ready-made panel
    };
    this.live.set(id, s);
    const say = (connected, message) => {
      s.state = { connected, message };
      this.tell(s, { kind: "broker", connected, message });
    };
    const demo = isDemo(panel);
    const where = s.direct || demo ? "" : new URL(panel.broker.url).host;
    let client;
    try {
      client = s.client = demo ? this.simulate(s, panel) : s.direct ? this.direct.connect(id) : this.connect(panel.broker.url, {
        username: panel.broker.username || undefined,
        password: panel.broker.password || undefined,
        connectTimeout: 8000,
        reconnectPeriod: 4000,
        clientId: `mf-panel-${String(id).slice(0, 8)}-${Math.random().toString(16).slice(2, 8)}`,
      });
    } catch (e) {
      say(false, `Broker: ${e.message}`);
      return s;
    }
    client.on("connect", () => {
      say(true, demo ? "Simulated machine · no board needed" : s.direct ? "Direct · no MQTT (phones only)" : `Connected to ${where}`);
      const topics = topicsOf(panel);
      if (topics.length) client.subscribe(topics, (err) => err && say(true, `Connected to ${where} · subscribe failed: ${err.message}`));
    });
    client.on("error", (err) => say(false, `${where}: ${err.message}`));
    client.on("offline", () => say(false, `${where}: offline, retrying…`));
    client.on("message", (topic, buf) => this.message(s, topic, buf));
    return s;
  }
  // A ready-made panel without a broker: its example runs here, in the PC simulator,
  // on a bus of its own, so the panel can be tried without a board.
  simulate(s, panel) {
    const bus = createBus();
    s.machine = new FlowRuntime(() => {}, { connect: bus.connect });
    // (no pins: the program simulates every device without them)
    const flow = demoFlow(panel.demo);
    s.machine.start({ flow: machineIo.MACHINES[panel.demo] ? machineIo.applyIo(panel.demo, flow, null) : flow, mode: "host", deviceId: panel.device, broker: { url: "mqtt://simulated" } });
    return bus.connect("mqtt://simulated");
  }
  message(s, topic, buf) {
    if (Pictures.isPart(buf)) {
      const pic = s.pictures.add(topic, buf);
      if (!pic) return;
      const entry = { url: `data:${pic.type};base64,${pic.data.toString("base64")}`, time: Date.now() };
      s.pics.set(topic, entry);
      this.tell(s, { kind: "picture", topic, ...entry });
      return;
    }
    const payload = buf.toString("utf8").slice(0, 20_000);
    const time = Date.now();
    s.last.set(topic, { payload, time });
    // Numbers are kept for trend charts (the whole payload, or each number field of
    // a JSON object, as "topic|field").
    const keep = (k, v) => {
      const n = W.number(v);
      if (n === null || typeof v === "object") return;
      let h = s.history.get(k);
      if (!h) s.history.set(k, (h = []));
      h.push([time, n]);
      if (h.length > LIMITS.history) h.splice(0, h.length - LIMITS.history);
    };
    for (const w of s.panel.widgets)
      if (w.type === "chart" && w.read && W.fullTopic(w.read.topic, deviceOf(s.panel, w.read)) === topic)
        keep(`${topic}|${w.read.field}`, W.pick(payload, w.read.field));
    this.tell(s, { kind: "value", topic, payload, time });
  }
  tell(s, event) {
    for (const write of s.viewers) write(event);
  }
  // A page used a widget: input is { on } (toggle), { down } (press), { value } or {}.
  // The topic and payload come from the saved panel only.
  send(id, panel, widgetId, input) {
    const w = panel.widgets.find((x) => x.id === widgetId);
    if (!w) throw bad("That widget is not on this panel (save the panel first).");
    const payload = W.payloadFor(w, input);
    if (payload === null) throw bad("This widget sends nothing: give it a write topic.");
    const dev = deviceOf(panel, w.write);
    if (!dev && !w.write.topic.startsWith("/")) throw bad("Set the Device ID (panel or widget) first.");
    const s = this.live.get(id);
    if (!s?.client?.connected) throw Object.assign(Error("Not connected to the broker."), { status: 409 });
    const topic = W.fullTopic(w.write.topic, dev);
    if (s.direct && !s.client.heard(topic))
      throw Object.assign(Error(`No phone “${dev}” is connected to this panel. Without a broker, a panel reaches only phones; for boards, set a broker in ⚙ Panel settings.`), { status: 409 });
    return new Promise((resolve, reject) =>
      s.client.publish(topic, payload, { qos: 0, retain: false }, (err) => (err ? reject(err) : resolve({ ok: true, topic, payload }))),
    );
  }
  // The panel was saved or deleted: open pages get the new one (reconnecting if its
  // broker or topics changed).
  changed(id, panel) {
    const s = this.live.get(id);
    if (!s) return;
    if (!panel) {
      this.tell(s, { kind: "deleted" });
      return this.end(id);
    }
    if (s.key === this.key(panel)) {
      s.panel = panel;
      return;
    }
    const viewers = [...s.viewers];
    this.end(id);
    for (const v of viewers) {
      v({ kind: "reload" });
    }
  }
  end(id) {
    const s = this.live.get(id);
    if (!s) return;
    clearTimeout(s.idle);
    this.live.delete(id);
    s.client?.end(true);
    s.machine?.stop();
  }
  stop() {
    for (const id of [...this.live.keys()]) this.end(id);
  }
}
// Ready-made panels (examples/panels/*.json): { name, title, description, product, panel }.
function templates(dir) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return files.map((f) => {
    const t = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    return { name: f.slice(0, -5), title: t.title, description: t.description, product: t.product || null, panel: checkPanel(t.panel) };
  });
}
module.exports = { checkPanel, demoFlow, machineProgram, publicPanel, topicsOf, Pictures, PanelHub, templates, LIMITS };
