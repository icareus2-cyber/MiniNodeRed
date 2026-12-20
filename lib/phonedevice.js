// Phone devices: an Android phone running the phone app (public/phone.html) acts like
// a board for control panels. It sends camera pictures, its GPS position and what a
// Bluetooth device (an ESP32 with a BLE phone node) answers, and it carries out the
// commands a panel sends it.
//
// The phone talks to Microflow only (an event stream and POSTs); Microflow publishes for
// it over the broker of the control panel the phone chose, so the broker password never
// reaches the phone. While a phone page is open, PhoneHub keeps one MQTT client for it,
// with a last will: when the page goes, microflow/<phone>/status turns "offline".
// A panel without a broker is linked to the phone directly, inside this server
// (lib/directbus.js): the same topics, no MQTT.
//
// Topics, all under microflow/<phone id>/:
//   status    online / offline (retained)
//   state     what the phone is doing, JSON (retained): picture interval, GPS, torch,
//             Bluetooth, battery, last command
//   gps       {"lat":…,"lon":…,"acc":…,"time":…} (retained)
//   cam       camera pictures, in the boards' parts (lib/camerafw.js: "MF", shot, part,
//             parts, then the bytes), like cameraPublish()
//   ble       the last line the Bluetooth device sent (retained)
//   log       what the phone did (a line per command)
//   cmd/set   commands for the phone (subscribed): snap, every <s> | off, gps, torch on|off,
//             vibrate [ms], say <text>, ble <text>, status
const mqtt = require("mqtt");
const { DirectBus } = require("./directbus");

const PHONE = /^[A-Za-z0-9_-]{1,32}$/;
// What a phone may publish, and whether it is kept (retained) for panels that open later.
const KINDS = { state: true, gps: true, ble: true, log: false };
const PART = 4096; // bytes of picture per MQTT message, as the boards send
const MAX_PICTURE = 3_000_000;
const bad = (message, status = 400) => Object.assign(Error(message), { status });

function checkPhone(id) {
  const s = String(id ?? "");
  if (!PHONE.test(s)) throw bad("Phone ID: letters, digits, - and _ only (1 to 32).");
  return s;
}
// A picture as the boards send it: "MF", shot, part and parts (2 bytes each), the bytes.
function pictureParts(jpeg, shot) {
  const parts = Math.max(1, Math.ceil(jpeg.length / PART));
  if (parts > 2048) throw bad("The picture is too large.");
  return Array.from({ length: parts }, (_, p) =>
    Buffer.concat([Buffer.from([0x4d, 0x46, shot & 255, p >> 8, p & 255, parts >> 8, parts & 255]), jpeg.subarray(p * PART, (p + 1) * PART)]),
  );
}

class PhoneHub {
  constructor({ connect = mqtt.connect, grace = 15_000, direct = new DirectBus() } = {}) {
    this.connect = connect;
    this.direct = direct; // shared with the PanelHub
    this.grace = grace; // a page that reconnects within this time keeps the phone online
    this.live = new Map(); // "<panel id>|<phone>" → session
  }
  key(panelId, phone) {
    return `${panelId}|${phone}`;
  }
  // A phone page opens: write(event) gets { kind: "broker" | "command", … }.
  attach(panelId, panel, phone, write) {
    phone = checkPhone(phone);
    const k = this.key(panelId, phone);
    let s = this.live.get(k);
    if (s && JSON.stringify(s.broker) !== JSON.stringify(panel.broker)) {
      this.end(k);
      s = null;
    }
    if (!s) s = this.start(k, panelId, panel, phone);
    clearTimeout(s.idle);
    s.pages.add(write);
    write({ kind: "broker", ...s.state });
    return () => {
      s.pages.delete(write);
      if (!s.pages.size && this.live.get(k) === s) s.idle = setTimeout(() => this.live.get(k) === s && this.end(k), this.grace);
    };
  }
  start(k, panelId, panel, phone) {
    const base = `microflow/${phone}`;
    const s = { base, broker: panel.broker, direct: !panel.broker?.url, pages: new Set(), shot: 0, state: { connected: false, message: "Connecting…" }, client: null };
    this.live.set(k, s);
    const say = (connected, message) => {
      s.state = { connected, message, direct: s.direct };
      this.tell(s, { kind: "broker", connected, message, direct: s.direct });
    };
    const where = s.direct ? "the panel" : new URL(panel.broker.url).host;
    try {
      s.client = s.direct ? this.direct.connect(panelId) : this.connect(panel.broker.url, {
        username: panel.broker.username || undefined,
        password: panel.broker.password || undefined,
        connectTimeout: 8000,
        reconnectPeriod: 4000,
        clientId: `mf-phone-${phone}-${Math.random().toString(16).slice(2, 8)}`.slice(0, 64),
        will: { topic: `${base}/status`, payload: "offline", retain: true, qos: 0 },
      });
    } catch (e) {
      say(false, `Broker: ${e.message}`);
      return s;
    }
    s.client.on("connect", () => {
      s.client.publish(`${base}/status`, "online", { retain: true });
      s.client.subscribe(`${base}/cmd/set`);
      say(true, s.direct ? `Direct to the panel (no MQTT) as ${phone}` : `Connected to ${where} as ${phone}`);
    });
    s.client.on("error", (err) => say(false, `${where}: ${err.message}`));
    s.client.on("offline", () => say(false, `${where}: offline, retrying…`));
    s.client.on("message", (topic, buf) => {
      if (topic === `${base}/cmd/set`) this.tell(s, { kind: "command", text: buf.toString("utf8").slice(0, 500), time: Date.now() });
    });
    return s;
  }
  tell(s, event) {
    for (const write of s.pages) write(event);
  }
  session(panelId, phone) {
    const s = this.live.get(this.key(panelId, checkPhone(phone)));
    if (!s) throw bad("The phone is not connected: open the phone app first.", 409);
    if (!s.client?.connected) throw bad("Not connected to the broker.", 409);
    return s;
  }
  publishOn(client, topic, payload, retain) {
    return new Promise((resolve, reject) => client.publish(topic, payload, { qos: 0, retain }, (err) => (err ? reject(err) : resolve())));
  }
  // The phone sends one of its values (KINDS).
  async publish(panelId, phone, kind, payload) {
    if (!(kind in KINDS)) throw bad("Unknown kind of value.");
    const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? "");
    if (text.length > 4000) throw bad("The value is too long.");
    const s = this.session(panelId, phone);
    const topic = `${s.base}/${kind}`;
    await this.publishOn(s.client, topic, text, KINDS[kind]);
    return { ok: true, topic };
  }
  // A camera picture (JPEG), sent in parts on …/cam.
  async picture(panelId, phone, jpeg) {
    if (!Buffer.isBuffer(jpeg) || jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw bad("The picture is not a JPEG.");
    if (jpeg.length > MAX_PICTURE) throw bad("The picture is too large.");
    const s = this.session(panelId, phone);
    s.shot = (s.shot + 1) & 255;
    const parts = pictureParts(jpeg, s.shot);
    for (const part of parts) await this.publishOn(s.client, `${s.base}/cam`, part, false);
    return { ok: true, topic: `${s.base}/cam`, bytes: jpeg.length, parts: parts.length };
  }
  // The panel was saved (panel) or deleted (null): its phones reconnect when its broker
  // changed or it is gone.
  changed(panelId, panel) {
    for (const [k, s] of [...this.live]) {
      if (!k.startsWith(panelId + "|")) continue;
      if (panel && JSON.stringify(panel.broker) === JSON.stringify(s.broker)) continue;
      const pages = [...s.pages];
      this.end(k);
      for (const p of pages) p({ kind: "reload" });
    }
  }
  end(k) {
    const s = this.live.get(k);
    if (!s) return;
    clearTimeout(s.idle);
    this.live.delete(k);
    const c = s.client;
    if (c?.connected) c.publish(`${s.base}/status`, "offline", { retain: true }, () => c.end(true));
    else c?.end(true);
  }
  stop() {
    for (const k of [...this.live.keys()]) this.end(k);
  }
}

module.exports = { PhoneHub, checkPhone, pictureParts, KINDS, PHONE };
