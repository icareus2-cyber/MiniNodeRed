// Direct link, no MQTT: what a control panel without a broker uses to talk to the phones
// that chose it. Messages go from one hub to the other inside this server. A client has
// the part of an MQTT client the hubs use (connected, publish, subscribe, end, events),
// so PanelHub and PhoneHub work the same over both.
//
// Each panel has its own link (scope = the panel's id): panels never hear each other's
// phones. Retained values last as long as a page or a phone is connected to the panel.
const { EventEmitter } = require("node:events");

class DirectBus {
  constructor() {
    this.links = new Map(); // scope → { clients: Set, retained: Map(topic → Buffer) }
  }
  connect(scope) {
    let link = this.links.get(scope);
    if (!link) this.links.set(scope, (link = { clients: new Set(), retained: new Map() }));
    const client = new EventEmitter();
    client.connected = true;
    client.topics = new Set();
    link.clients.add(client);
    const give = (to, topic, buf) => setImmediate(() => to.connected && to.emit("message", topic, buf));
    // Whether anyone else listens to the topic (nobody: no phone is connected).
    client.heard = (topic) => [...link.clients].some((c) => c !== client && c.topics.has(topic));
    client.subscribe = (topics, done) => {
      for (const t of [].concat(topics)) {
        client.topics.add(t);
        if (link.retained.has(t)) give(client, t, link.retained.get(t));
      }
      done?.(null);
    };
    client.publish = (topic, payload, opts, done) => {
      if (!client.connected) return done?.(Error("The link is closed."));
      const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
      if (opts?.retain) link.retained.set(topic, buf);
      for (const c of link.clients) if (c.topics.has(topic)) give(c, topic, buf);
      done?.(null);
    };
    client.end = () => {
      client.connected = false;
      link.clients.delete(client);
      if (!link.clients.size && this.links.get(scope) === link) this.links.delete(scope);
    };
    setImmediate(() => client.connected && client.emit("connect"));
    return client;
  }
}

module.exports = { DirectBus };
