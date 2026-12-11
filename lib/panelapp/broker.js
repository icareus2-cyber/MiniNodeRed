// A small MQTT 3.1.1 broker for the operator app ("this PC is the broker"): boards on
// the Ethernet or WiFi network connect to this PC, nothing else to install. One login
// for all; retained messages and last wills; delivers at QoS 0 (as Microflow's boards
// use). Messages are kept only while it runs.
const net = require("node:net");
const crypto = require("node:crypto");
const mqttPacket = require("mqtt-packet");
const { matches } = require("../localbus");

const MAX_BUFFER = 1_000_000; // bytes waiting, in or out, per connection
const MAX_RETAINED = 2000; // topics
const same = (a, b) => {
  const h = (s) => crypto.createHash("sha256").update(String(s ?? "")).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
function createBroker({ port = 1883, host = "0.0.0.0", username = "", password = "" } = {}) {
  const clients = new Map(); // client id → connection
  const sockets = new Set();
  const retained = new Map(); // topic → payload
  const send = (c, packet) => {
    if (c.socket.destroyed) return;
    if (c.socket.writableLength > MAX_BUFFER) return c.socket.destroy(); // too slow
    c.socket.write(mqttPacket.generate(packet, { protocolVersion: 4 }));
  };
  const give = (c, topic, payload, retain) => send(c, { cmd: "publish", topic, payload, qos: 0, retain, dup: false });
  const publish = (topic, payload, retain) => {
    if (!topic || /[#+]/.test(topic)) return;
    if (retain) {
      if (!payload.length) retained.delete(topic);
      else if (retained.has(topic) || retained.size < MAX_RETAINED) retained.set(topic, payload);
    }
    for (const c of clients.values()) if ([...c.filters].some((f) => matches(f, topic))) give(c, topic, payload, false);
  };
  const server = net.createServer((socket) => {
    const c = { socket, id: null, filters: new Set(), will: null };
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.setTimeout(10_000); // until it has logged in
    socket.on("timeout", () => socket.destroy());
    socket.on("error", () => {});
    const parser = mqttPacket.parser({ protocolVersion: 4 });
    const refuse = (returnCode) => {
      send(c, { cmd: "connack", returnCode, sessionPresent: false });
      socket.end();
    };
    const handle = (p) => {
      if (!c.id && p.cmd !== "connect") return socket.destroy();
      if (p.cmd === "connect") {
        if (c.id) return socket.destroy();
        if (![3, 4].includes(p.protocolVersion)) return refuse(1);
        if (!same(p.username, username) || !same(p.password, password)) return refuse(5);
        c.id = p.clientId || "anonymous-" + crypto.randomUUID();
        c.will = p.will || null;
        clients.get(c.id)?.socket.destroy(); // the same board again: the new connection counts
        clients.set(c.id, c);
        socket.setTimeout(p.keepalive ? p.keepalive * 1500 : 0);
        send(c, { cmd: "connack", returnCode: 0, sessionPresent: false });
      } else if (p.cmd === "publish") {
        publish(p.topic, Buffer.from(p.payload), p.retain);
        if (p.qos === 1) send(c, { cmd: "puback", messageId: p.messageId });
        if (p.qos === 2) send(c, { cmd: "pubrec", messageId: p.messageId });
      } else if (p.cmd === "pubrel") send(c, { cmd: "pubcomp", messageId: p.messageId });
      else if (p.cmd === "subscribe") {
        for (const s of p.subscriptions) c.filters.add(s.topic);
        send(c, { cmd: "suback", messageId: p.messageId, granted: p.subscriptions.map(() => 0) });
        for (const s of p.subscriptions)
          for (const [topic, payload] of retained) if (matches(s.topic, topic)) give(c, topic, payload, true);
      } else if (p.cmd === "unsubscribe") {
        for (const f of p.unsubscriptions) c.filters.delete(f);
        send(c, { cmd: "unsuback", messageId: p.messageId });
      } else if (p.cmd === "pingreq") send(c, { cmd: "pingresp" });
      else if (p.cmd === "disconnect") {
        c.will = null;
        socket.end();
      }
    };
    parser.on("packet", (p) => {
      try {
        if (!socket.destroyed) handle(p);
      } catch {
        socket.destroy();
      }
    });
    parser.on("error", () => socket.destroy());
    socket.on("data", (buf) => {
      try {
        // (what it returns: the bytes of a packet that is not whole yet)
        if (parser.parse(buf) > MAX_BUFFER) socket.destroy();
      } catch {
        socket.destroy();
      }
    });
    socket.on("close", () => {
      sockets.delete(socket);
      if (c.id && clients.get(c.id) === c) clients.delete(c.id);
      if (c.id && c.will) publish(c.will.topic, Buffer.from(c.will.payload || ""), c.will.retain);
      c.will = null;
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      server.on("error", () => {});
      resolve({
        port: server.address().port,
        clients,
        close: () => {
          for (const s of sockets) s.destroy();
          return new Promise((done) => server.close(done));
        },
      });
    });
  });
}
module.exports = { createBroker };
