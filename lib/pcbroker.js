// The MQTT broker on this PC (🧪 Test board, and "This PC" in the broker lists), so that
// boards on this network can talk without Mosquitto or an internet broker. It starts only
// when someone asks for it, and answers only addresses of a private network: no login is
// asked, so it must never face the internet. Messages are kept in memory only.
const net = require("node:net");
const PORT = 1883;

// 10.x, 172.16–31.x, 192.168.x, 169.254.x, this PC itself, and the same in IPv6.
function isPrivate(address) {
  const a = String(address || "").replace(/^::ffff:/i, "").toLowerCase();
  if (net.isIPv4(a)) {
    const [x, y] = a.split(".").map(Number);
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  return a === "::1" || /^f[cd]/.test(a) || /^fe[89ab]/.test(a);
}
// Is a program listening there already (Mosquitto, for example)?
const taken = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    const done = (yes) => (s.destroy(), resolve(yes));
    s.setTimeout(1500, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });

class PcBroker {
  constructor({ port = PORT, own = () => [] } = {}) {
    this.port = port;
    this.own = own; // this PC's own addresses: a client from there is not a board
    this.tcp = this.aedes = null;
    this.outside = new Set(); // addresses of other devices that connected
    this.sockets = new Set();
  }
  get running() {
    return !!this.tcp;
  }
  // mine: this broker; running without mine: another program's broker on the same port.
  async state() {
    return { running: this.running || (await taken(this.port)), mine: this.running, port: this.port, devices: [...this.outside] };
  }
  async start() {
    if (this.starting) await this.starting;
    if (this.running || (await taken(this.port))) return this.state();
    this.starting = this.#listen();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
    return this.state();
  }
  async #listen() {
    const { Aedes } = require("aedes");
    const aedes = await Aedes.createBroker({ concurrency: 100 });
    aedes.on("clientError", () => {});
    aedes.on("connectionError", () => {});
    const tcp = net.createServer((socket) => {
      const from = String(socket.remoteAddress || "").replace(/^::ffff:/i, "");
      if ((!isPrivate(from) && !this.own().includes(from)) || this.sockets.size >= 200) return socket.destroy();
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
      socket.on("error", () => {});
      if (!/^127\.|^::1$/.test(from) && !this.own().includes(from) && this.outside.size < 100) this.outside.add(from);
      aedes.handle(socket);
    });
    try {
      await new Promise((resolve, reject) => {
        tcp.once("error", reject);
        tcp.listen(this.port, "0.0.0.0", resolve);
      });
    } catch (e) {
      aedes.close();
      throw Error(
        e.code === "EADDRINUSE"
          ? `Port ${this.port} on this PC is used by another program that is not an MQTT broker.`
          : e.code === "EACCES"
            ? `Windows does not let Microflow open port ${this.port} on this PC.`
            : `The broker did not start: ${e.message}`,
      );
    }
    tcp.on("error", () => {});
    this.tcp = tcp;
    this.aedes = aedes;
  }
  async stop() {
    const { tcp, aedes } = this;
    if (!tcp) return;
    this.tcp = this.aedes = null;
    this.outside.clear();
    const closed = new Promise((r) => tcp.close(r));
    for (const s of this.sockets) s.destroy();
    await new Promise((r) => aedes.close(r));
    await closed;
  }
}
module.exports = { PcBroker, isPrivate, PORT };
