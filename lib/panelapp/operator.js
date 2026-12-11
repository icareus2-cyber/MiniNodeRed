// The operator app: one control panel as a program of its own (lib/panelapp.js makes
// the .exe). It serves the panel's page to a window on this PC only, and talks to the
// machine over the network: through an MQTT broker, or being the broker itself.
//
// Only a page opened with the secret key gets in (a cookie after that), and only under
// the address 127.0.0.1, so other programs' web pages cannot press the machine's buttons.
const http = require("node:http");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { PanelHub, checkPanel, publicPanel } = require("../controlpanel");
const { FlowRuntime } = require("../runtime");
const { createBus } = require("../localbus");
const { createBroker } = require("./broker");

const TYPES = { html: "text/html", js: "text/javascript", css: "text/css" };
const FILES = ["api.js", ...["control.css", "control.js", "widgets.js", "machine.js", "operator.js", "operator.css"].map((f) => "control/" + f)];
const bad = (message, status = 400) => Object.assign(Error(message), { status });

// How the app reaches the machine: { mode: broker | own | demo, device, url, username,
// password, port }. Checked the same for the maker's dialog and the operator's.
function checkConnection(x, payload) {
  const mode = ["broker", "own", "demo"].includes(x?.mode) ? x.mode : "broker";
  if (mode === "demo" && !payload.flow) throw bad("This panel has no simulated machine.");
  const port = Number(x?.port ?? 1883);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad("Port: a number from 1 to 65535.");
  const text = (v, max, what) => {
    const s = String(v ?? "").trim();
    if (s.length > max) throw bad(`${what}: at most ${max} characters.`);
    return s;
  };
  const c = {
    mode,
    port,
    device: text(x?.device, 32, "Device ID"),
    url: text(x?.url, 300, "Broker address"),
    username: text(x?.username, 100, "User"),
    password: String(x?.password ?? "").slice(0, 200),
  };
  // "192.168.1.10" is enough.
  if (c.url && !/^[a-z]+:\/\//i.test(c.url)) c.url = "mqtt://" + c.url;
  if (mode === "own" && (!c.username || c.password.length < 6))
    throw bad("The PC as the broker needs a user and a password of at least 6 characters.");
  // (checks the device ID and the address)
  c.url = checkPanel({ ...payload.panel, device: c.device, broker: { url: c.url } }).broker.url;
  return c;
}
class OperatorHub extends PanelHub {
  constructor(flow) {
    super();
    this.flow = flow;
  }
  // The machine's example is in the app, not in a file.
  simulate(s, panel) {
    const bus = createBus();
    s.machine = new FlowRuntime(() => {}, { connect: bus.connect });
    s.machine.start({ flow: this.flow, mode: "host", deviceId: panel.device, broker: { url: "mqtt://simulated" } });
    return bus.connect("mqtt://simulated");
  }
}
// payload: { panel, flow, connection, locked }. asset(name): a file of public/. dir:
// where the operator's settings are kept. empty(): called when the last window closed.
async function startApp({ payload, asset, dir, empty = () => {}, graceMs = 12_000, firstMs = 120_000 }) {
  const settingsFile = path.join(dir, "connection.json");
  let connection = checkConnection({ device: payload.panel.device, ...payload.connection }, payload);
  if (!payload.locked)
    try {
      connection = checkConnection(JSON.parse(fs.readFileSync(settingsFile, "utf8")), payload);
    } catch {}
  let panel, hub, broker, problem;
  async function connect() {
    hub?.stop();
    await broker?.close();
    broker = null;
    problem = "";
    const c = connection;
    const url = c.mode === "own" ? `mqtt://127.0.0.1:${c.port}` : c.mode === "broker" ? c.url : "";
    panel = checkPanel({ ...payload.panel, device: c.device, broker: { url, username: c.username, password: c.password } });
    panel.id = "panel";
    if (c.mode === "demo") panel.demo = payload.panel.demo;
    else delete panel.demo;
    hub = new OperatorHub(payload.flow);
    if (!c.device) problem = "No Device ID yet: open ⚙ Connection";
    else if (c.mode === "broker" && !c.url) problem = "Not connected yet: open ⚙ Connection";
    else if (c.mode === "own")
      try {
        broker = await createBroker({ port: c.port, username: c.username, password: c.password });
      } catch (e) {
        problem = e.code === "EADDRINUSE" ? `Port ${c.port} is already used by another program on this PC` : `Broker: ${e.message}`;
      }
  }
  await connect();
  // "Connected to 127.0.0.1" says little when this PC is the broker.
  const reword = (ev) =>
    ev.kind === "broker" && ev.connected && connection.mode === "own" ? { ...ev, message: `This PC is the broker · port ${connection.port}` } : ev;

  const key = crypto.randomBytes(24).toString("hex");
  let port = 0;
  let cookie = "";
  let viewers = 0;
  let timer = setTimeout(empty, firstMs);
  const count = (n) => {
    viewers += n;
    clearTimeout(timer);
    if (!viewers) timer = setTimeout(empty, graceMs);
  };
  const page = () =>
    asset("control.html")
      .replace('<body class="edit">', '<body class="run operator">')
      .replace("<title>", '<link rel="stylesheet" href="/control/operator.css" /><title>')
      .replace("/control/app.js", "/control/operator.js");
  const read = (req) =>
    new Promise((resolve, reject) => {
      let s = "";
      req.setEncoding("utf8");
      req.on("data", (d) => {
        s += d;
        if (s.length > 100_000) (reject(bad("Too large.", 413)), req.destroy());
      });
      req.on("end", () => {
        try {
          resolve(s ? JSON.parse(s) : {});
        } catch {
          reject(bad("Not JSON."));
        }
      });
      req.on("error", reject);
    });
  async function handle(req, res) {
    const json = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.host !== `127.0.0.1:${port}`) return json(403, { error: "Not allowed." });
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/" && url.searchParams.get("key") === key) {
      res.writeHead(302, { Location: "/?run", "Set-Cookie": `${cookie}=${key}; Path=/; HttpOnly; SameSite=Strict` });
      return res.end();
    }
    if (!(req.headers.cookie || "").split(/;\s*/).includes(`${cookie}=${key}`)) return json(403, { error: "Open this panel with its program." });
    const at = `${req.method} ${url.pathname}`;
    if (at === "GET /") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(page());
    }
    const file = url.pathname.slice(1);
    if (req.method === "GET" && FILES.includes(file)) {
      res.writeHead(200, { "Content-Type": TYPES[file.split(".").pop()] + "; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(asset(file));
    }
    if (at === "GET /api/control-panels") return json(200, [{ id: panel.id, name: panel.name }]);
    if (at === "GET /api/control-panels/panel") return json(200, publicPanel(panel));
    if (at === "GET /api/control-panels/panel/live") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.flushHeaders();
      const write = (ev) => res.write(`data: ${JSON.stringify(reword(ev))}\n\n`);
      let leave = () => {};
      if (problem) write({ kind: "broker", connected: false, message: problem });
      else leave = hub.watch(panel.id, panel, write);
      const beat = setInterval(() => res.write(": heartbeat\n\n"), 20_000);
      count(1);
      res.on("close", () => {
        clearInterval(beat);
        leave();
        count(-1);
      });
      return;
    }
    if (at === "POST /api/control-panels/panel/send") {
      const body = await read(req);
      if (problem) throw bad(problem, 409);
      const input = body.input && typeof body.input === "object" ? body.input : {};
      return json(200, await hub.send(panel.id, panel, String(body.widget || ""), input));
    }
    if (at === "GET /api/operator") {
      const { password, ...c } = connection;
      // The board needs the password of this PC's own broker: the operator may see it.
      const shown = payload.locked ? { mode: c.mode } : { ...c, hasPassword: !!password, ...(c.mode === "own" ? { password } : {}) };
      return json(200, {
        ...shown,
        name: payload.panel.name,
        locked: !!payload.locked,
        demo: !!payload.flow,
        problem,
        boards: broker ? Math.max(0, broker.clients.size - 1) : null,
        addresses: Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
          list.filter((a) => a.family === "IPv4" && !a.internal).map((a) => ({ name, address: a.address })),
        ),
      });
    }
    if (at === "POST /api/operator") {
      if (payload.locked) throw bad("The connection of this program is fixed.", 403);
      const body = await read(req);
      // A blank password keeps the saved one, for the same broker only.
      const keep = body.mode === connection.mode && body.url === connection.url;
      connection = checkConnection({ ...body, password: body.password || (keep ? connection.password : "") }, payload);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify(connection, null, 2));
      await connect();
      return json(200, { ok: true, problem });
    }
    json(404, { error: "Not found." });
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      res.writeHead(e.status || 500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  port = server.address().port;
  cookie = "panel" + port; // (cookies are shared by all ports of an address)
  return {
    port,
    url: `http://127.0.0.1:${port}/?key=${key}`,
    async stop() {
      clearTimeout(timer);
      hub.stop();
      const closed = new Promise((done) => server.close(done));
      server.closeAllConnections();
      await Promise.all([broker?.close(), closed]);
      clearTimeout(timer); // (closing the windows started it again)
    },
  };
}
module.exports = { startApp, checkConnection, FILES };
