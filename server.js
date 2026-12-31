const express = require("express");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
// Windows: the tools this server starts need System32 (the ESP32 core's build runs
// cmd), and some PCs' PATH lacks it ("exec: cmd: executable file not found").
if (process.platform === "win32") {
  const sys32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
  const dirs = (process.env.PATH || "").split(";").map((d) => d.replace(/[\\/]+$/, "").toLowerCase());
  if (!dirs.includes(sys32.toLowerCase())) process.env.PATH = `${sys32};${process.env.PATH || ""}`;
}
const {
  validate,
  analyze,
  build,
  brokerReason,
  LIMITS,
  expandCustom,
  upgrade,
  upgradeForSave,
} = require("./lib/flow");
const ota = require("./lib/ota");
const brokerfw = require("./lib/brokerfw");
const chipcheck = require("./lib/chipcheck");
const chipinfo = require("./public/chipinfo");
const { mqttCommand } = require("./lib/terminal");
const { catalog, RESERVED } = require("./lib/nodes");
const { partCatalog } = require("./lib/parts");
const {
  boards,
  parseSize,
  publicBoards,
  uploadFailure,
} = require("./lib/boards");
const { openStore } = require("./lib/store");
const products = require("./lib/products");
const { setupAuth, proxied, loopback, localHost, cookies, https } = require("./lib/auth");
const webfw = require("./lib/webfw");
const { matches } = require("./lib/runtime");
const { SimGroup } = require("./lib/simgroup");
const { validateTest, runTest } = require("./lib/testrunner");
const { trimBlank } = require("./lib/flashimage");
const { verifyBoard, brokerLoopback } = require("./lib/verify");
const { PcBroker } = require("./lib/pcbroker");
const { checkResources, resourceLines } = require("./lib/resources");
const { diagnoseRemote } = require("./lib/diagnose");
const { LocalSerialMonitor } = require("./lib/serial");
const png = require("./lib/png");
const { BuildProgress, noise } = require("./lib/progress");
const linuxDeploy = require("./lib/linuxdeploy");
const remoteInstaller = require("./lib/remoteinstaller");
const mfManager = require("./lib/mfmanager");
const simPage = require("./lib/simpage");
const controlPanel = require("./lib/controlpanel");
const panelPins = require("./lib/panelpins");
const panelPhones = require("./lib/panelphones");
const { Trips, setupTrips } = require("./lib/trips");
const boardLink = require("./public/control/boardlink");
const phoneDevice = require("./lib/phonedevice");
const { remoteInstallerLink } = require("./public/remoteinstaller");
const app = express();
const dbPath = process.env.DB_PATH || "data/microflow.sqlite";
if (dbPath !== ":memory:")
  fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
const store = openStore(dbPath);
const db = store.db;
const phones = new panelPhones.PanelPhones(db);
const trips = new Trips(db, dbPath === ":memory:" ? null : path.join(path.dirname(path.resolve(dbPath)), "trips"));
// /sim/api takes raw JSON of any kind (numbers too), like the board does.
// A project of 8 chips × 64 nodes with code is several MB; a login is small.
const json = express.json({ limit: "10mb" });
const smallJson = express.json({ limit: "256kb" });
app.use((req, res, next) => {
  if (proxied(req) || localHost(req)) return next();
  res.status(403).type("text").send(
    "Microflow does not answer to this host name. Open http://127.0.0.1, or allow the name with MICROFLOW_HOSTS (see README).",
  );
});
app.use(simPage.open); // simulated pages, kept apart from the IDE (lib/simpage.js)
app.use((req, res, next) =>
  req.path.startsWith("/sim/")
    ? next()
    : (/^\/api\/auth\//i.test(req.path) ? smallJson : json)(req, res, next),
);
// Only pages of this server may call its API (http here, https behind a proxy).
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(Boolean);
  if (
    origin &&
    !req.simPage &&
    !hosts.some((h) => origin === `http://${h}` || origin === `https://${h}`)
  )
    return res
      .status(403)
      .json({ error: "Cross-origin requests are disabled." });
  next();
});
// Express 4 does not forward rejected promises; wrap async handlers.
const route = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).then(
    (r) => r !== undefined && res.json(r),
    next,
  );
// Accounts and login (lib/auth.js): req.user for everything below.
const auth = setupAuth(app, store, { route });
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
// Custom nodes (lib/custom.js) run as the nodes inside them: the flows sent to
// analysis, firmware, upload and the simulator are expanded here (saved flows,
// /api/flows…, keep their Custom boxes).
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/flows")) return next();
  try {
    if (req.body?.flow) req.body.flow = expandCustom(req.body.flow);
    if (Array.isArray(req.body?.chips))
      for (const c of req.body.chips) if (c?.flow) c.flow = expandCustom(c.flow);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  next();
});
// Long requests through Cloudflare (micrologiclink.com → tunnel → this server): Cloudflare
// gives up on a request that has not started its answer within 100 s (error 524, shown
// as "under maintenance" by site/worker.js) while the server goes on, e.g. an upload
// that compiles and flashes for 2 minutes then "fails" in the browser yet completes.
// These requests answer at once (200, JSON) and send a space every 20 s until the
// result, which says its real HTTP status as "httpStatus" when it is an error
// (public/api.js reads it; leading spaces are valid JSON). Direct requests (localhost,
// the LAN) are answered as before.
const LONG_REQUESTS = ["/api/compile", "/api/upload", "/api/broker-board/upload", "/api/verify", "/api/tests/run", "/api/linux/setup"];
function holdOpen(req, res, next) {
  if (req.method !== "POST" || !req.headers["cf-ray"]) return next();
  let status = 200;
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  res.write(" ");
  const timer = setInterval(() => res.write(" "), 20000);
  res.on("close", () => clearInterval(timer));
  res.status = (code) => ((status = code), res);
  res.set = res.header = () => res; // the headers are sent already
  res.json = (body) => {
    clearInterval(timer);
    const out = status >= 400 && body && typeof body === "object" ? { ...body, httpStatus: status } : body;
    res.end(JSON.stringify(out));
    return res;
  };
  next();
}
app.use(LONG_REQUESTS, holdOpen);
// Control panels (public/control.html) at a short address: /controlpanel; the phone
// app (public/phone.html) at /phone.
app.get(["/controlpanel", "/controlpanel/"], (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "public", "control.html"));
});
// The phones linked to control panels: pairs, data used, delete (public/phonelinks.html).
app.get(["/phonelinks", "/phonelinks/"], (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "public", "phonelinks.html"));
});
// Board Doctor, the board test program (public/diagnostic.html): /diagnostic or /doctor.
app.get(["/diagnostic", "/doctor"], (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "public", "diagnostic.html"));
});
// The phone app lives under /phone/ (its service worker's scope).
// (Express matches /phone and /phone/ alike: the path decides.)
app.get("/phone", (req, res) => {
  const [where, query] = req.originalUrl.split(/\?(.*)/s);
  if (!where.endsWith("/")) return res.redirect(301, "/phone/" + (query !== undefined ? "?" + query : ""));
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "public", "phone.html"));
});
app.use(
  express.static(path.join(__dirname, "public"), {
    setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
  }),
);
const notFound = (what) =>
  Object.assign(Error(`${what} not found`), { status: 404 });
const found = (value, what) => {
  if (!value) throw notFound(what);
  return value;
};
const streams = new Set();
const emit = (kind, message, extra = {}) => {
  const data = JSON.stringify({
    kind,
    message,
    time: new Date().toISOString(),
    ...extra,
  });
  for (const res of streams) res.write(`data: ${data}\n\n`);
};
const serialMonitor = new LocalSerialMonitor(emit);
// One chip, or every chip of a project at once (lib/simgroup.js).
const runtime = new SimGroup(emit, {
  onDevice: (id, patch) => {
    try {
      store.touchDevice(id, patch);
    } catch (e) {
      emit("error", `Device store: ${e.message}`);
    }
  },
});
const { StopJob, stoppedError, spawnOptions, dropFresh, HALF } = require("./lib/stopjob");
let job = null; // the running compile or upload, which ■ Stop ends (lib/stopjob.js)
let busy = null; // "compile" | "upload" while Arduino CLI runs
// The PC simulator as one script, for visitors without an account (lib/simbundle.js).
app.get("/simbundle.js", (req, res) =>
  res.type("js").set("Cache-Control", "no-cache").send(require("./lib/simbundle").bundle()),
);
app.get("/api/catalog", (req, res) =>
  res.json({
    nodes: catalog(),
    parts: partCatalog(), // peripheral part types (lib/parts.js)
    boards: publicBoards(),
    limits: LIMITS,
    reserved: [...RESERVED], // names a node's variable name may not take
    ownLed: true, // With Simulate drives the board's plain onboard LED too (lib/flow.js ownLed)
  }),
);
// ── Serial monitor ──────────────────────────────────────────────
app.get(
  "/api/serial/ports",
  route(() => serialMonitor.list()),
);
app.get("/api/serial/status", (req, res) => res.json(serialMonitor.status()));
// What this server knows about each port, for the page's 🔌 Connections window: the
// job using it now (upload, chip info) and the chip last found on it (by esptool, or
// the board last uploaded there). A port whose USB serial number changed has another
// board on it now: its old chip is not shown.
const portJobs = new Map(); // path → "upload" | "chip info"
const portChips = new Map(); // path → { chip, memory, mac, board, build, usbSerial, at }
function notePortChip(path, info, ports) {
  const usbSerial = ports?.find((p) => p.path === path)?.serialNumber || null;
  const was = portChips.get(path);
  const same = was && (!was.usbSerial || !usbSerial || was.usbSerial === usbSerial);
  portChips.set(path, { ...(same ? was : {}), ...info, usbSerial: usbSerial || was?.usbSerial || null, at: Date.now() });
}
app.get(
  "/api/serial/connections",
  route(async () => {
    const ports = await serialMonitor.list();
    return {
      monitor: serialMonitor.status(),
      busy,
      ports: ports.map((p) => {
        const chip = portChips.get(p.path);
        const fits = chip && (!chip.usbSerial || !p.serialNumber || chip.usbSerial === p.serialNumber);
        return {
          path: p.path,
          vendorId: p.vendorId || null,
          productId: p.productId || null,
          manufacturer: p.manufacturer || null,
          usb: chipinfo.usbDescription(p.vendorId),
          job: portJobs.get(p.path) || null,
          chip: fits ? { ...chip, boardLabel: boards[chip.board]?.label || null } : null,
        };
      }),
    };
  }),
);
app.post(
  "/api/serial/connect",
  route((req) => {
    if (busy === "upload")
      throw Object.assign(
        Error("An upload is in progress. Try again after it finishes."),
        { status: 409 },
      );
    return serialMonitor.connect(req.body.path, Number(req.body.baudRate));
  }),
);
app.post(
  "/api/serial/disconnect",
  route(() => serialMonitor.disconnect()),
);
// Chip status poll: sends "mf?" when the port is free; never fails, because a poll
// racing a disconnect is normal and the next one simply tries again.
app.post(
  "/api/serial/poll",
  route(async () => {
    const { connected } = serialMonitor.status();
    if (!connected || serialMonitor.busy) return { sent: false };
    try {
      await serialMonitor.send("mf?\n");
      return { sent: true };
    } catch {
      return { sent: false };
    }
  }),
);
// After an upload error: is the port missing, held by our monitor, or held elsewhere?
app.post(
  "/api/serial/check",
  route(async (req) => checkPort(String(req.body?.path || ""))),
);
// 🔍 Chip info (Device panel): the chip on a port (public/chipinfo.js). esptool
// needs the port, so Microflow's serial monitor lets go of it first (the reply says
// so and the page connects again).
app.post(
  "/api/chip/info",
  route(async (req) => {
    const port = String(req.body?.path || "");
    if (!/^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(port))
      throw Error("Choose the board's serial port first (↻), or enter one such as COM3.");
    if (busy)
      throw Object.assign(Error(`A ${busy} is in progress. Try again after it finishes.`), { status: 409 });
    const ports = await serialMonitor.list();
    const found = ports.find((p) => p.path === port);
    if (!found)
      throw Error(
        `${port} is not connected. ${ports.length ? `Ports found: ${ports.map((p) => p.path).join(", ")}.` : "No serial ports found: check the USB data cable."}`,
      );
    const usb = chipinfo.usbDescription(found.vendorId);
    const ids = found.vendorId ? `USB ${found.vendorId}:${found.productId}`.toUpperCase() : null;
    // A Pico (or another non-Espressif board): only its USB is known.
    if (/^2e8a$/i.test(found.vendorId || ""))
      return { port, chip: null, usb, ids, rows: [["USB", usb]], boards: [], note: "A Raspberry Pi Pico: esptool reads only ESP8266 / ESP32 chips." };
    const mine = serialMonitor.status();
    const monitorClosed = !!(mine.connected && mine.path === port);
    if (monitorClosed) await serialMonitor.disconnect();
    portJobs.set(port, "chip info");
    let info;
    try {
      info = await chipcheck.readChipInfo({ port, esptool: chipcheck.findEsptool(await arduinoDataDir()) });
    } finally {
      portJobs.delete(port);
    }
    notePortChip(port, {
      chip: info.chip,
      memory: [info.flashMB && `${info.flashMB} MB flash`, info.psramMB && `${info.psramMB} MB PSRAM`].filter(Boolean).join(" · ") || null,
      mac: info.mac || null,
    }, ports);
    const list = Object.entries(boards).map(([id, b]) => ({ id, ...b }));
    return {
      port,
      ...info,
      usb,
      ids,
      rows: chipinfo.chipRows(info, [usb, ids].filter(Boolean).join(" · ")),
      boards: chipinfo.matchBoards(info, list).map((b) => ({ id: b.id, label: b.label })),
      monitorClosed,
    };
  }),
);
app.post(
  "/api/serial/baud",
  route((req) => serialMonitor.setBaud(Number(req.body?.baudRate))),
);
app.post(
  "/api/serial/autobaud",
  route(() => serialMonitor.detectBaud()),
);
app.post(
  "/api/serial/reset",
  route(async () => {
    await serialMonitor.reset();
    emit("serial", "Board reset over USB (RTS pulse)");
    return { ok: true };
  }),
);
app.post(
  "/api/serial/send",
  route(async (req) => {
    await serialMonitor.send(req.body.text);
    return { ok: true };
  }),
);
// Two boards joined by wires (Board Doctor's Two boards tab, lib/pairtest.js): opens
// both ports itself (the serial monitor lets go of them), checks every wire and its
// speed. A test program can call it too, before it starts: { ok, state, wires, … }.
const pairTest = require("./lib/pairtest");
let pairRun = null; // { stopped } while a check runs
let pairLast = null;
app.post(
  "/api/doctor/pair",
  route(async (req) => {
    const { a, b, speed, expect, minHz } = req.body || {};
    for (const p of [a, b])
      if (!pairTest.PORT.test(String(p || ""))) throw Error("Choose a USB port for each board.");
    if (a === b) throw Error("Choose two different ports.");
    if (pairRun || busy)
      throw Object.assign(Error(pairRun ? "A two-board check is running." : `A ${busy} is in progress. Try again after it finishes.`), { status: 409 });
    pairTest.parseExpect(expect);
    const run = (pairRun = { stopped: false });
    try {
      const mine = serialMonitor.status();
      if (mine.connected && [a, b].includes(mine.path)) await serialMonitor.disconnect();
      for (const p of [a, b]) portJobs.set(p, "two-board check");
      pairLast = await pairTest.pairTest(a, b, {
        speed: speed !== false,
        expect: expect || null,
        minHz: Number(minHz) > 0 ? Number(minHz) : null,
        stopped: () => run.stopped,
        log: (text, done) => emit("pair", text, { done }),
      });
      return pairLast;
    } finally {
      for (const p of [a, b]) portJobs.delete(p);
      pairRun = null;
    }
  }),
);
app.post("/api/doctor/pair/stop", (req, res) => {
  if (pairRun) pairRun.stopped = true;
  res.json({ stopping: !!pairRun });
});
// The last result (null before the first check since the server started).
app.get("/api/doctor/pair", (req, res) => res.json({ running: !!pairRun, last: pairLast }));
app.get("/api/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  streams.add(res);
  const beat = setInterval(() => res.write(": heartbeat\n\n"), 20000);
  req.on("close", () => {
    clearInterval(beat);
    streams.delete(res);
  });
});
// ── Control panels (lib/controlpanel.js, public/control.html) ───
// Screens that control and watch boards over MQTT, one account's each. Guests have
// none (lib/auth.js answers them 403). A page watches a panel over Server-Sent Events
// and uses its widgets through /send: the server publishes what the saved panel says.
// A panel without a broker and the phones that chose it talk over this, without MQTT.
const directBus = new (require("./lib/directbus").DirectBus)();
const panelHub = new controlPanel.PanelHub({ direct: directBus });
const machineIo = require("./lib/machineio");
const PANEL_TEMPLATES = path.join(__dirname, "examples", "panels");
const panelOrThrow = (req) => found(store.getPanel(req.params.id, req.user), "Control panel");
app.get("/api/control-panels", (req, res) => res.json(store.listPanels(req.user)));
app.get(
  "/api/control-panels/templates",
  route(() =>
    controlPanel.templates(PANEL_TEMPLATES).map((t) => ({ ...t, panel: controlPanel.publicPanel(t.panel) })),
  ),
);
// A machine panel's devices, the boards it can run on, and a board's pins.
app.get(
  "/api/control-panels/machine/:machine",
  route((req) => {
    const m = found(Object.hasOwn(machineIo.MACHINES, req.params.machine) && machineIo.MACHINES[req.params.machine], "Machine");
    const boards = machineIo.boards();
    const board = boards.some((b) => b.id === req.query.board) ? req.query.board : machineIo.DEFAULT_BOARD;
    return { ...m, roles: machineIo.ROLES, boards, board, pins: machineIo.boardPins(board), defaults: machineIo.defaultPins(req.params.machine, board) };
  }),
);
// The boards a panel can use by Bluetooth, and the pins of one (lib/panelpins.js).
app.get(
  "/api/control-panels/pins",
  route((req) => {
    const all = panelPins.boards();
    const board = all.some((b) => b.id === req.query.board) ? req.query.board : panelPins.DEFAULT_BOARD;
    return { boards: all, board, pins: panelPins.pinsOf(board) };
  }),
);
app.get("/api/control-panels/:id", route((req) => controlPanel.publicPanel(panelOrThrow(req))));
app.post(
  "/api/control-panels",
  route((req) => {
    const id = typeof req.body?.id === "string" ? req.body.id : null;
    const was = id ? store.getPanel(id, req.user) : null;
    const saved = store.savePanel(was ? id : null, controlPanel.checkPanel(req.body, was), req.user);
    panelHub.changed(saved.id, saved);
    phoneHub.changed(saved.id, saved);
    phones.tell(saved.id, { kind: "panel" }); // the linked phones draw it again
    return controlPanel.publicPanel(saved);
  }),
);
app.delete(
  "/api/control-panels/:id",
  route((req) => {
    panelOrThrow(req);
    const ok = store.deletePanel(req.params.id, req.user);
    panelHub.changed(req.params.id, null);
    phoneHub.changed(req.params.id, null);
    for (const place of panelPhones.PLACES) phones.drop(req.params.id, place);
    return { ok };
  }),
);
// The operator app: the panel as a Windows program (lib/panelapp.js). Made first, then
// fetched by a one-time address, so that no password is in an address.
const panelApp = require("./lib/panelapp");
const panelApps = new Map(); // ticket → { user, base, end, file, until }
app.post(
  "/api/control-panels/:id/app",
  route(async (req) => {
    const panel = panelOrThrow(req);
    const payload = panelApp.payloadFor(panel, req.body);
    const base = await panelApp.base(path.join(BUILDS, "panel-app"));
    for (const [k, v] of panelApps) if (v.until < Date.now()) panelApps.delete(k);
    const ticket = require("node:crypto").randomBytes(18).toString("hex");
    const file = panelApp.fileName(panel.name);
    panelApps.set(ticket, { user: req.user?.id, base, end: panelApp.trailer(payload), file, until: Date.now() + 10 * 60_000 });
    return { url: "/api/control-panels/app/" + ticket, file };
  }),
);
app.get("/api/control-panels/app/:ticket", (req, res, next) => {
  const t = panelApps.get(req.params.ticket);
  const size = t && t.user === req.user?.id && t.until > Date.now() && require("node:fs").statSync(t.base, { throwIfNoEntry: false })?.size;
  if (!size) return res.status(404).type("text").send("This download has ended. Make the program again.");
  panelApps.delete(req.params.ticket);
  res.set({ "Content-Type": "application/octet-stream", "Content-Length": String(size + t.end.length), "Cache-Control": "no-store" });
  res.attachment(t.file);
  const from = require("node:fs").createReadStream(t.base);
  from.on("error", next);
  from.on("end", () => res.end(t.end));
  res.on("close", () => from.destroy());
  from.pipe(res, { end: false });
});
// The program for the panel's board, with its I/O pins, saved as a new flow.
app.post(
  "/api/control-panels/:id/program",
  route((req) => {
    const saved = store.saveFlow(upgradeForSave(controlPanel.machineProgram(panelOrThrow(req))), req.user);
    return { id: saved.id };
  }),
);
// The same program to read: the panel's own part, and the whole program of the board.
app.get(
  "/api/control-panels/:id/source",
  route((req) => {
    const flow = upgradeForSave(controlPanel.machineProgram(panelOrThrow(req)));
    const c = flow.nodes.find((n) => n.type === "arduino").config;
    const { source } = build(validate(structuredClone(flow)), { board: flow.board, ssid: "", password: "", mqtt: false, profile: "release" });
    return { name: flow.name, panel: [c.vars, "// ── In setup() ──\n" + c.setup, "// ── For every message ──\n" + c.message, "// ── In loop() ──\n" + c.loop].filter((t) => !/──\n$/.test(t)).join("\n\n"), source };
  }),
);
// The live stream of a panel: its MQTT values (panelHub), and the two phones and the board
// behind the one at home (phones). place: "home" and "away" are the phones, "owner" the page
// of the panel's owner.
function panelStream(req, res, panel, place) {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const say = (text) => res.writableEnded || res.destroyed || res.write(text); // (a phone put out has ended)
  const write = (event) => say(`data: ${JSON.stringify(event)}\n\n`);
  const leave = panelHub.watch(panel.id, panel, write);
  const part = phones.attach(panel.id, place, write, () => res.end());
  const beat = setInterval(() => say(": heartbeat\n\n"), 20000);
  res.on("close", () => {
    clearInterval(beat);
    leave();
    part();
  });
}
function panelSend(req, panel, place = "owner") {
  // "Press to test" on the active phone: a number on the passive one.
  if (place === "away" && req.body?.test === true) return phones.test(panel.id);
  const id = typeof req.body?.widget === "string" ? req.body.widget : "";
  const input = req.body?.input && typeof req.body.input === "object" ? req.body.input : {};
  const w = panel.widgets.find((x) => x.id === id);
  if (w && panel.chip && !panel.demo && boardLink.isSet(w))
    return phones.order(panel.id, w, input, { from: req.body.from, seq: Number.isSafeInteger(req.body.seq) ? req.body.seq : 0, widgets: panel.widgets });
  // No pin, no broker, no board: on a linked phone the press shows on the other phone.
  if (w && place === "away" && !panel.demo && !panel.device && !panel.broker?.url && !w.write?.device)
    return phones.test(panel.id, { label: w.label || w.type, value: panelPhones.PanelPhones.valueOf(w, input), w, widgets: panel.widgets });
  return panelHub.send(panel.id, panel, id, input);
}
app.get("/api/control-panels/:id/live", (req, res, next) => {
  try {
    panelStream(req, res, panelOrThrow(req), "owner");
  } catch (e) {
    next(e);
  }
});
// 🔗 Two phones: the address of each (made when missing; renew: "home" or "away" gives that
// place a new one, and the phone that had it is out).
app.post(
  "/api/control-panels/:id/phones",
  route((req) => {
    const panel = panelOrThrow(req), renew = req.body?.renew;
    return { phones: phones.addresses(panel.id, panelPhones.isPlace(renew) ? renew : null), board: phones.presence(panel.id).board };
  }),
);
// All linked phones of this user's panels, with their reference numbers.
app.get(
  "/api/panel-phones",
  route((req) => (phones.flush(), phones.linked(new Set(store.listPanels(req.user).map((p) => p.id))))),
);
// Delete a link by its number (?both=1: the pair).
app.delete(
  "/api/panel-phones/:ref",
  route((req) => {
    const row = phones.q.byRef.get(req.params.ref);
    if (!row || !store.getPanel(row.panel, req.user)) throw notFound("Phone link");
    return { ok: phones.remove(row.ref, req.query.both === "1") };
  }),
);
// Road trips: phones only (lib/trips.js, public/trips.html, public/trip.html).
setupTrips(app, trips, { route, cookies, https });
// An address opened on a phone. Looking changes nothing; Yes (POST) spends it.
const linkPage = (res, status, ...args) =>
  res.status(status).set({ "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" }).type("html").send(panelPhones.page(...args));
const phonePage = (l) => `/controlpanel?phone=${encodeURIComponent(l.panel)}&as=${l.place}&remote=1`;
app.get("/p/:token", (req, res) => {
  const l = phones.look(req.params.token), panel = l && store.getPanel(l.panel);
  if (!panel) return linkPage(res, 404, "old");
  if (l.state === "used" && phones.known(cookies(req), l.panel, l.place)) return res.redirect(303, phonePage(l));
  linkPage(res, l.state === "new" ? 200 : 410, l.state, { name: panel.name, place: l.place, action: "/p/" + encodeURIComponent(req.params.token) });
});
app.post("/p/:token", (req, res) => {
  const l = phones.look(req.params.token);
  if (l?.state === "used" && phones.known(cookies(req), l.panel, l.place)) return res.redirect(303, phonePage(l));
  const joined = phones.join(req.params.token);
  if (!joined) return linkPage(res, 410, l?.state === "used" ? "used" : "old");
  phones.setCookie(res, joined.name, joined.secret, https(req));
  res.set("Cache-Control", "no-store").redirect(303, phonePage(joined));
});
// What a linked phone may do: read, watch and work its own panel; nothing else.
function phonePanel(req) {
  const { id, place } = req.params;
  const panel = phones.known(cookies(req), id, place) && store.getPanel(id);
  if (!panel) throw Object.assign(Error("This phone is not linked to the panel. Ask for a new address (🔗 Two phones)."), { status: 403 });
  return panel;
}
app.use("/api/panel-phone/:id/:place", (req, res, next) => {
  const { id, place } = req.params;
  if (phones.known(cookies(req), id, place)) phones.meter(req, res, id, place);
  next();
});
app.get(
  "/api/panel-phone/:id/:place",
  route((req, res) => {
    const panel = controlPanel.publicPanel(phonePanel(req)), { id, place } = req.params;
    delete panel.other; // (only the editor needs the drawing of the other screen)
    // The board's key is for the phone that speaks with the board.
    if (panel.chip && place !== "home") panel.chip = { board: panel.chip.board };
    const name = panelPhones.cookieName(id, place);
    phones.setCookie(res, name, cookies(req)[name], https(req)); // kept while it is used
    return panel;
  }),
);
app.get("/api/panel-phone/:id/:place/live", (req, res, next) => {
  try {
    panelStream(req, res, phonePanel(req), req.params.place);
  } catch (e) {
    next(e);
  }
});
app.post("/api/panel-phone/:id/:place/send", route((req) => panelSend(req, phonePanel(req), req.params.place)));
// The active phone starts or allows the Bluetooth connection of the passive one.
app.post(
  "/api/panel-phone/:id/:place/pair",
  route((req) => {
    const panel = phonePanel(req);
    if (req.params.place !== "away") throw Object.assign(Error("Only the active phone asks for this."), { status: 403 });
    return phones.pair(panel.id);
  }),
);
// The camera of the passive phone, and where each phone is (only what its person allowed).
app.post(
  "/api/panel-phone/:id/:place/share",
  route((req) => {
    const panel = phonePanel(req), { place } = req.params, b = req.body || {};
    if (place === "home" && typeof b.cam === "boolean") phones.camera(panel.id, b.cam);
    if (place === "away" && typeof b.look === "boolean") phones.lookAt(panel.id, b.look, b.facing);
    if (place === "away" && "gyro" in b) phones.gyro(panel.id, b.gyro);
    if (place === "away" && typeof b.gyroAsk === "boolean") phones.gyroAsk(panel.id, b.gyroAsk);
    if ("gps" in b) phones.position(panel.id, place, b.gps);
    return { ok: true };
  }),
);
app.post(
  "/api/panel-phone/:id/:place/picture",
  express.raw({ type: "image/jpeg", limit: "600kb" }),
  route((req) => {
    const panel = phonePanel(req);
    if (req.params.place !== "home") throw Object.assign(Error("Only the passive phone sends pictures."), { status: 403 });
    return phones.picture(panel.id, req.body);
  }),
);
app.get("/api/panel-phone/:id/:place/picture", (req, res, next) => {
  try {
    const pic = req.params.place === "away" && phones.rooms.get(phonePanel(req).id)?.pic;
    if (!pic) return res.status(404).json({ error: "No picture now." });
    res.set({ "Content-Type": "image/jpeg", "Cache-Control": "no-store" }).send(pic.body);
  } catch (e) {
    next(e);
  }
});
app.post(
  "/api/panel-phone/:id/:place/relay",
  route((req) => {
    const panel = phonePanel(req);
    if (req.params.place !== "home") throw Object.assign(Error("Only the passive phone speaks for the board."), { status: 403 });
    return phones.relay(panel.id, new Set(["gyro", ...boardLink.pinned(panel).map((w) => w.id)]), req.body);
  }),
);
app.post(
  "/api/control-panels/:id/send",
  route((req) => {
    return panelSend(req, panelOrThrow(req));
  }),
);
// ── Phone devices (lib/phonedevice.js, public/phone.html) ───────
// An Android phone acts like a board for control panels, over the broker of the panel
// it chose (the panel's owner only): it gets its commands over Server-Sent Events and
// sends its values and pictures here; the server publishes them on microflow/<phone>/….
const phoneHub = new phoneDevice.PhoneHub({ direct: directBus });
app.get("/api/phone/:id/live", (req, res, next) => {
  let panel, phone;
  try {
    panel = panelOrThrow(req);
    phone = phoneDevice.checkPhone(req.query.phone);
  } catch (e) {
    return next(e);
  }
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const write = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  let leave = () => {};
  try {
    leave = phoneHub.attach(panel.id, panel, phone, write);
  } catch (e) {
    write({ kind: "broker", connected: false, message: e.message });
  }
  const beat = setInterval(() => res.write(": heartbeat\n\n"), 20000);
  req.on("close", () => {
    clearInterval(beat);
    leave();
  });
});
app.post(
  "/api/phone/:id/publish",
  route((req) => {
    const panel = panelOrThrow(req);
    return phoneHub.publish(panel.id, req.body?.phone, String(req.body?.kind || ""), req.body?.payload);
  }),
);
app.post(
  "/api/phone/:id/picture",
  express.raw({ type: "image/jpeg", limit: "3mb" }),
  route((req) => {
    const panel = panelOrThrow(req);
    return phoneHub.picture(panel.id, req.query.phone, req.body);
  }),
);
// ── Flows, revisions ────────────────────────────────────────────
// Each user sees their own flows and the shared examples (an admin sees all).
const canRead = (req, flowId) => {
  if (!store.canReadFlow(flowId, req.user)) throw notFound("Flow");
};
const canWrite = (req, flowId) => {
  canRead(req, flowId);
  if (!store.canWriteFlow(flowId, req.user))
    throw Object.assign(
      Error("This is a shared example: save it to get your own copy, then change that."),
      { status: 403 },
    );
};
// A saved flow as the IDE opens it: one saved before the peripheral split comes
// with its hardware nodes converted (the next save stores that). A flow that
// no longer passes today's checks opens as it was, so it can still be fixed.
function opened(flow) {
  try {
    return upgrade(structuredClone(flow));
  } catch {
    return flow;
  }
}
app.get("/api/flows", (req, res) => res.json(store.listFlows(req.user)));
app.get(
  "/api/flows/:id",
  route((req) => opened(found(store.getFlow(req.params.id, req.user), "Flow"))),
);
app.post(
  "/api/flows",
  route((req) => store.saveFlow(upgradeForSave(req.body), req.user)),
);
// Shared examples (admin): every user sees the flow and can save a copy of it.
app.post(
  "/api/flows/:id/share",
  route((req) => {
    if (req.user && !req.user.admin)
      throw Object.assign(Error("Only an admin can share examples."), { status: 403 });
    canRead(req, req.params.id);
    return { ok: store.shareFlow(req.params.id, req.body?.shared === true) };
  }),
);
app.post(
  "/api/flows/delete",
  route((req) => {
    const ids = req.body?.ids;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 500 ||
      ids.some((id) => typeof id !== "string")
    )
      throw Error("Choose 1–500 flows to delete.");
    return { deleted: store.deleteFlows([...new Set(ids)], req.user) };
  }),
);
app.delete(
  "/api/flows/:id",
  route((req) => {
    if (store.canReadFlow(req.params.id, req.user)) canWrite(req, req.params.id);
    return { ok: store.deleteFlow(req.params.id, req.user) };
  }),
);
app.get(
  "/api/flows/:id/revisions",
  route((req) => {
    canRead(req, req.params.id);
    return store.listRevisions(req.params.id);
  }),
);
app.get(
  "/api/flows/:id/revisions/:rev",
  route((req) => {
    canRead(req, req.params.id);
    return found(
      store.getRevision(req.params.id, Number(req.params.rev)),
      "Revision",
    );
  }),
);
// ── Example flows (examples/*.json: { description, flow, tests }) ──
const EXAMPLES = path.join(__dirname, "examples");
const readExample = (name) => {
  if (!/^[a-z0-9-]{1,64}$/.test(name) || name === "numbers") throw notFound("Example"); // numbers.json: the list's numbers
  const file = path.join(EXAMPLES, name + ".json");
  if (!fs.existsSync(file)) throw notFound("Example");
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
// One board in several memory sizes (freenove-s3cam and freenove-s3cam-n16r8).
const sameBoard = (a, b) => (boards[a]?.variantOf || a) === (boards[b]?.variantOf || b);
function exampleProblem(flow, board) {
  if (!boards[board]) return null;
  // Several chips: each chip has its board; listed for those boards.
  if (flow.chips?.length) {
    const own = [...new Set(flow.chips.map((c) => c.board).filter((b) => boards[b]))];
    return !own.length || own.some((b) => sameBoard(b, board))
      ? null
      : `Made for ${own.map((b) => boards[b].label).join(" and ")}.`;
  }
  // Saved with a board: written for that board (its buttons, screen, camera, pins),
  // so it is listed for that board only, even where it would also compile (the TTGO
  // examples on another board with a screen). Examples for any board save none.
  const madeFor = boards[flow.board];
  if (madeFor && !sameBoard(flow.board, board)) return `Made for ${madeFor.label}.`;
  try {
    return analyze(validate(structuredClone(flow)), board).errors[0] || null;
  } catch (e) {
    return e.message;
  }
}
// Each example's fixed number (examples/numbers.json: name → number; board designs as
// "parts/<name>"), shown as #N in the list so people can name an example in a word.
// A new example takes the next free number there (test/examples.test.js checks).
const exampleNumbers = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(EXAMPLES, "numbers.json"), "utf8"));
  } catch {
    return {};
  }
};
app.get(
  "/api/examples",
  route((req) => {
    const numbers = exampleNumbers();
    return fs
      .readdirSync(EXAMPLES)
      .filter((f) => f.endsWith(".json") && f !== "numbers.json")
      .map((f) => {
        const name = f.slice(0, -5);
        const e = readExample(name);
        return {
          name,
          number: numbers[name] ?? null,
          title: e.flow.name,
          description: e.description,
          tests: e.tests.length,
          // ?board=: why it does not run on that board (null: it does; multi-chip
          // projects choose a board per chip, so they are not checked).
          problem: exampleProblem(e.flow, req.query.board),
        };
      })
      .sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
  }),
);
// Peripheral examples (examples/parts/*.json: { title, description, parts }):
// board designs, only parts. The IDE adds them to the board on screen, each on
// its pin when that pin is free and suits the board, else on a free one.
const PART_EXAMPLES = path.join(EXAMPLES, "parts");
app.get(
  "/api/part-examples",
  route(() => {
    const numbers = exampleNumbers();
    return fs
      .readdirSync(PART_EXAMPLES)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        const e = JSON.parse(fs.readFileSync(path.join(PART_EXAMPLES, f), "utf8"));
        const name = f.slice(0, -5);
        return { name, number: numbers["parts/" + name] ?? null, title: e.title, description: e.description, parts: e.parts };
      })
      .sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
  }),
);
// Products: a complete circuit (a board with its parts wired, wiring steps, a safety
// note and a starter flow), kept in the store's products table (lib/products.js). The
// ones in examples/products/*.json are added once; an admin saves more from the editor.
// The PRODUCTS tab opens one as a new flow; the Device panel's Product choice sets its
// board and adds its parts.
const added = store.seedProducts(products.shippedProducts(EXAMPLES));
if (added) console.log(`Products: added ${added} from examples/products to the database.`);
const productOrThrow = (name) => {
  const p = products.NAME.test(name) ? store.getProduct(name) : null;
  if (!p) throw notFound("Product");
  return p;
};
// Saving, changing and deleting products: an admin (or this PC before any account).
const productAdmin = (req) => {
  if (req.user?.admin || (!req.user && req.openMode && !proxied(req) && loopback(req))) return;
  throw Object.assign(Error("Only an admin can save products."), { status: 403 });
};
app.get(
  "/api/products",
  route(() => store.listProducts().map(products.summary)),
);
app.get(
  "/api/products/:name",
  route((req) => {
    const p = productOrThrow(req.params.name);
    return { ...products.summary(p), flow: p.flow, tests: p.tests };
  }),
);
// Opens a product as a new saved flow (its starter flow), like an example.
app.post(
  "/api/products/:name",
  route((req) => {
    const product = productOrThrow(req.params.name);
    const flow = store.saveFlow(
      upgradeForSave({ ...structuredClone(product.flow), product: product.name }),
      req.user,
    );
    for (const test of product.tests) store.saveTest(flow.id, validateTest(test));
    return flow;
  }),
);
// Saves the flow on screen as a new product: { title, description, wiring, safety, flow }.
app.post(
  "/api/products",
  route((req) => {
    productAdmin(req);
    return products.summary(store.saveProduct(products.checkProduct(req.body), req.user));
  }),
);
// Changes a product: its texts, and its circuit and flow when a flow is sent (else
// the stored one stays).
app.put(
  "/api/products/:name",
  route((req) => {
    productAdmin(req);
    const was = productOrThrow(req.params.name);
    const p = products.checkProduct({ ...req.body, flow: req.body?.flow || was.flow });
    return products.summary(store.saveProduct({ ...p, tests: req.body?.flow ? [] : was.tests }, req.user, was.name));
  }),
);
app.delete(
  "/api/products/:name",
  route((req) => {
    productAdmin(req);
    productOrThrow(req.params.name);
    return { deleted: store.deleteProduct(req.params.name) };
  }),
);
// Device IDs the 📱 PWA button gives boards, kept per account (lib/store.js
// device_ids): one board each, unique on this server, so phones never reach the
// wrong board. Guests keep theirs in the browser (public/guest.js).
const DEVICE_ID = /^[A-Za-z0-9_-]{1,32}$/;
app.get(
  "/api/device-ids",
  route((req) => store.listDeviceIds(req.user)),
);
// A phone's QR link: the phone app (https://), or a board on the home WiFi by its name
// (http://<device id>.local/) or its home-network IP (http://192.168.1.145/), which
// Android phones open when they can't open .local names.
const PHONE_LINK =
  /^(https:\/\/|http:\/\/([a-z0-9-]+\.local|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\/)/i;
// { id, flowId, chip, move, link } → { ok: true, id } or { ok: false, taken, flowName }.
// link: the board's QR link (it carries the access key), kept for its owner only.
app.post(
  "/api/device-ids",
  route((req) => {
    const { id, flowId, chip = "", move = false, link = null } = req.body || {};
    if (!DEVICE_ID.test(String(id))) throw Error("Device ID: letters, digits, - and _ (up to 32).");
    if (typeof chip !== "string" || chip.length > 64) throw Error("Bad chip.");
    if (link !== null && (typeof link !== "string" || link.length > 4000 || !PHONE_LINK.test(link)))
      throw Error("Bad link.");
    if (!flowId || !store.canWriteFlow(String(flowId), req.user)) throw notFound("Flow");
    return store.claimDeviceId(String(id), String(flowId), chip, req.user, !!move, link);
  }),
);
// The phones that may switch the board: [{ name, key, link }] (each its own access
// key; the board's firmware lists them). Replaces the list.
const PHONE_KEY = /^[a-z0-9]{12,40}$/;
app.put(
  "/api/device-ids/:id/phones",
  route((req) => {
    const list = req.body?.phones;
    if (!Array.isArray(list) || list.length > 20) throw Error("Up to 20 phones per board.");
    const phones = list.map((p) => ({
      name: String(p?.name ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 30),
      key: String(p?.key ?? ""),
      link: String(p?.link ?? ""),
    }));
    for (const p of phones) {
      if (!p.name) throw Error("Give each phone a name.");
      if (!PHONE_KEY.test(p.key)) throw Error("Bad phone key.");
      if (p.link.length > 4000 || !PHONE_LINK.test(p.link)) throw Error("Bad link.");
    }
    if (new Set(phones.map((p) => p.key)).size !== phones.length) throw Error("Each phone needs its own key.");
    if (!store.setPhones(req.params.id, req.user, phones)) throw notFound("Device ID");
    return { ok: true };
  }),
);
app.delete(
  "/api/device-ids/:id",
  route((req) => ({ deleted: store.releaseDeviceId(req.params.id, req.user) })),
);
// One example as it is (guests keep it in their browser instead of saving it).
app.get(
  "/api/examples/:name",
  route((req) => readExample(req.params.name)),
);
// Adds an example to the saved flows (as a new copy) together with its tests.
app.post(
  "/api/examples/:name",
  route((req) => {
    const example = readExample(req.params.name);
    const flow = store.saveFlow(upgradeForSave(structuredClone(example.flow)), req.user);
    for (const test of example.tests)
      store.saveTest(flow.id, validateTest(test));
    return flow;
  }),
);
// ── MQTT test cases ─────────────────────────────────────────────
// A test belongs to its flow: read it where the flow is visible, change it where
// the flow may be changed.
const testOf = (req, id, write) => {
  const test = store.getTest(String(id));
  if (!test || !store.canReadFlow(test.flowId, req.user)) throw notFound("Test");
  if (write) canWrite(req, test.flowId);
  return test;
};
app.get(
  "/api/flows/:id/tests",
  route((req) => {
    canRead(req, req.params.id);
    return store.listTests(req.params.id);
  }),
);
app.post(
  "/api/flows/:id/tests",
  route((req) => {
    if (store.canReadFlow(req.params.id, req.user)) canWrite(req, req.params.id);
    return store.saveTest(req.params.id, validateTest(req.body));
  }),
);
app.delete(
  "/api/tests/:id",
  route((req) => {
    testOf(req, req.params.id, true);
    return { ok: store.deleteTest(req.params.id) };
  }),
);
app.get(
  "/api/tests/:id/runs",
  route((req) => {
    testOf(req, req.params.id);
    return store.listRuns(req.params.id);
  }),
);
let testing = false;
app.post(
  "/api/tests/run",
  route(async (req) => {
    const { ids, broker, device } = req.body;
    if (!Array.isArray(ids) || !ids.length || ids.length > 100)
      throw Error("Choose tests to run.");
    if (device && !/^[A-Za-z0-9_-]{1,32}$/.test(device))
      throw Error("Invalid Device ID.");
    if (testing)
      throw Object.assign(Error("Tests are already running."), { status: 409 });
    const tests = ids.map((id) => testOf(req, id));
    testing = true;
    const results = [];
    try {
      for (const test of tests) {
        emit("test", `▶ ${test.name} on ${device || "sim"}`);
        const result = await runTest(test, { broker, device: device || "sim" });
        store.recordRun(test.id, result);
        results.push({ id: test.id, ...result });
        emit(
          result.passed ? "test" : "error",
          `${result.passed ? "✓ PASS" : "✗ FAIL"} ${test.name} · ${result.durationMs} ms`,
          {
            payload:
              result.error || result.steps.find((s) => s.ok === false)?.detail,
          },
        );
      }
    } finally {
      testing = false;
    }
    return {
      passed: results.filter((r) => r.passed).length,
      failed: results.filter((r) => !r.passed).length,
      results,
    };
  }),
);
// ── Runtime (host simulation / device monitor) ──────────────────
app.get("/api/runtime/status", (req, res) =>
  res.json(runtime.status(req.query.chip)),
);
// ── Camera node pictures: PNG files saved on this PC in captures/ ──
const CAPTURES = path.join(__dirname, "captures");
// ── PWA phone pages (lib/pwafw.js) ──────────────────────────────
// Published to <project>/pwa/<name>/ and served at /pwa/<name>/. Served here, the
// page talks through these routes (simulator, or the board being monitored).
const pwafw = require("./lib/pwafw");
const PWA_DIR = path.join(__dirname, "pwa");
// The published pages: [{ folder, node, name, title, device }].
function pwaPages() {
  try {
    return fs
      .readdirSync(PWA_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        let cfg = {};
        try {
          cfg = JSON.parse(
            fs.readFileSync(path.join(PWA_DIR, d.name, "pwa.json"), "utf8"),
          );
        } catch {}
        return { folder: d.name, ...cfg };
      });
  } catch {
    return [];
  }
}
// /pwa/ : the published pages, with links (folder = the node's variable name).
app.get(["/pwa", "/pwa/"], (req, res) => {
  const pages = pwaPages().map((p) => ({
    ...p,
    stale: p.node ? runtime.pwaState(p.node, p.folder).problem : "",
  }));
  const esc = (t) =>
    String(t ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  res.type("html").send(`<!doctype html><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Microflow phone pages</title>
<style>body{font:15px system-ui,sans-serif;margin:24px;max-width:640px}a{font-weight:600}li{margin:10px 0}small{color:#667}</style>
<h1>Phone pages (PWA nodes)</h1>
${
  pages.length
    ? `<ul>${pages
        .map(
          (p) =>
            `<li><a href="/pwa/${encodeURIComponent(p.folder)}/">/pwa/${esc(p.folder)}/</a> · ${esc(p.title)}<br><small>node ${esc(p.name)} (${esc(p.node)})${p.device ? ` · device ${esc(p.device)}` : ""} · folder ${esc(path.join(PWA_DIR, p.folder))}${p.stale ? `<br><b style="color:#b45309">Not in the running flow</b>` : ""}</small></li>`,
        )
        .join("")}</ul>`
    : "<p>None published yet. In Microflow, select a PWA node and click <b>📱 Publish test page</b> in Properties.</p>"
}`);
});
app.use(
  "/pwa",
  express.static(PWA_DIR, {
    setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
  }),
);
app.post(
  "/api/pwa/publish",
  route((req) => {
    const n = req.body?.node;
    if (!n || n.type !== "pwa") throw Error("Choose a PWA node.");
    validate({ nodes: [n], edges: [] }); // checks its settings
    const deviceId = String(req.body.deviceId || "").trim();
    if (deviceId && !/^[A-Za-z0-9_-]{1,32}$/.test(deviceId))
      throw Error("Device ID may use letters, digits, - and _.");
    const folder = pwafw.folderOf(n);
    const dir = path.join(PWA_DIR, folder);
    // Renamed node (new variable name): its page moves to the new folder, keeping
    // files added there (images); an old copy beside an existing one is merged.
    let moved = null;
    for (const p of pwaPages()) {
      if (p.node !== n.id || p.folder === folder) continue;
      const old = path.join(PWA_DIR, p.folder);
      if (!fs.existsSync(dir)) fs.renameSync(old, dir);
      else {
        fs.cpSync(old, dir, { recursive: true, force: false });
        fs.rmSync(old, { recursive: true, force: true });
      }
      moved = p.folder;
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(
      pwafw.files(n, { device: deviceId }),
    ))
      fs.writeFileSync(path.join(dir, name), text);
    return { url: `/pwa/${folder}/`, folder: dir, moved };
  }),
);
app.get(
  "/api/pwa/pages",
  route(() => pwaPages().map(({ folder, node }) => ({ folder, node }))),
);
app.get(
  "/api/pwa/state",
  route((req) =>
    runtime.pwaState(String(req.query.node || ""), String(req.query.folder || "")),
  ),
);
app.post(
  "/api/pwa/key",
  route((req) => {
    const json = String(req.body?.payload ?? "");
    if (json.length > 1000) throw Error("Key message too long.");
    runtime.pwaKey(
      String(req.body?.node || ""),
      json,
      String(req.body?.folder || ""),
    );
    return { ok: true };
  }),
);
const SIM_STILL = /^\/api\/camera\/sim\/([A-Za-z0-9_-]+)\.png(\?shot=\d+)?$/;
const BOARD_STILL =
  /^http:\/\/[A-Za-z0-9.-]+(:\d+)?\/camera\/[A-Za-z0-9_-]+\.png$/;
// The simulator's latest picture of a Camera node.
app.get("/api/camera/sim/:file", (req, res) => {
  const picture = runtime.stills.get(req.params.file.replace(/\.png$/, ""));
  if (!picture) return res.status(404).type("text").send("no picture yet");
  res.set("Cache-Control", "no-store").type("png").send(picture);
});
// Fetches a picture (from the simulator or a board) and saves it as a PNG file.
app.post(
  "/api/camera/save",
  route(async (req) => {
    const url = String(req.body?.url || "");
    let picture;
    const sim = SIM_STILL.exec(url);
    if (sim) picture = runtime.stills.get(sim[1]);
    else if (BOARD_STILL.test(url)) {
      let r;
      try {
        r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      } catch (e) {
        throw Error(
          `The board did not send the picture (${e.cause?.code || e.message}). Is it on this network?`,
        );
      }
      if (!r.ok)
        throw Error(`The board answered ${r.status}: ${await r.text()}`);
      picture = Buffer.from(await r.arrayBuffer());
    } else
      throw Object.assign(Error("Not the address of a Camera picture."), {
        status: 400,
      });
    // A PNG, or a JPEG from a camera set to Colour JPEG (saved as .jpg).
    const head = png.info(picture);
    const jpeg = !head && png.jpegInfo(picture);
    if (!head && !jpeg) throw Error("The picture is not a PNG or JPEG file.");
    const ext = head ? ".png" : ".jpg";
    fs.mkdirSync(CAPTURES, { recursive: true });
    const base = `${String(req.body?.label || "camera")
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .slice(
        0,
        40,
      )}-${new Date().toISOString().replace(/[:T]/g, "-").replace(/\..+/, "")}`;
    let name = base + ext;
    for (let k = 2; fs.existsSync(path.join(CAPTURES, name)); k++)
      name = `${base}-${k}${ext}`;
    fs.writeFileSync(path.join(CAPTURES, name), picture);
    return { name, bytes: picture.length, ...(head || jpeg), folder: CAPTURES };
  }),
);
// A picture the board sent over USB serial (JPEG, put together and checked by the
// IDE, public/usbpics.js): saved beside the others in captures/.
app.post(
  "/api/camera/usb",
  express.raw({ type: "image/jpeg", limit: "8mb" }),
  route((req) => {
    const picture = req.body;
    if (!Buffer.isBuffer(picture) || picture.length < 4 || picture[0] !== 0xff || picture[1] !== 0xd8)
      throw Object.assign(Error("The picture is not a JPEG file."), { status: 400 });
    fs.mkdirSync(CAPTURES, { recursive: true });
    const base = `${String(req.query.label || "camera")
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .slice(0, 40)}-${new Date().toISOString().replace(/[:T]/g, "-").replace(/\..+/, "")}`;
    let name = base + ".jpg";
    for (let k = 2; fs.existsSync(path.join(CAPTURES, name)); k++)
      name = `${base}-${k}.jpg`;
    fs.writeFileSync(path.join(CAPTURES, name), picture);
    const size = (key) => Math.max(0, Math.min(10000, Number(req.query[key]) || 0));
    return { name, bytes: picture.length, width: size("width"), height: size("height"), folder: CAPTURES };
  }),
);
// A saved picture.
app.get("/api/camera/file/:name", (req, res) => {
  const name = req.params.name;
  const file = path.join(CAPTURES, name);
  if (!/^[A-Za-z0-9_-]+\.(png|jpg)$/.test(name) || !fs.existsSync(file))
    return res.status(404).type("text").send("no such picture");
  res.type(name.endsWith(".jpg") ? "jpeg" : "png").sendFile(file);
});
app.post(
  "/api/runtime/start",
  // The answer holds what the displays show: a moment later, when the setup() of the C/C++
  // boxes has written on them (else the page keeps the "..." from before).
  route(async (req) => {
    const started = runtime.start(req.body);
    await new Promise((done) => setTimeout(done, 40));
    return { ...started, ...runtime.status(req.body?.chip) };
  }),
);
app.post(
  "/api/runtime/restart",
  route((req) => runtime.restart(req.body.chip)),
);
app.post(
  "/api/runtime/stop",
  route(() => {
    runtime.stop();
    return { ok: true };
  }),
);
app.post(
  "/api/runtime/inject",
  route((req) => {
    runtime.inject(req.body.id, req.body.payload, req.body.chip);
    return { ok: true };
  }),
);
app.post(
  "/api/runtime/pin",
  route((req) => {
    runtime.setPin(req.body.pin, req.body.value, req.body.chip);
    return runtime.status(req.body.chip);
  }),
);
// Simulated board web API (Web in/out and Terminal nodes), same paths as the board.
const simBody = express.text({ type: () => true, limit: "16kb" });
// Returns nothing, so route() does not try to send a second response.
const simJson = (res, code, text) => {
  res.status(code).type("application/json").send(text);
};
// The board's own page and Web page nodes, served for the simulator under /sim
// (they use relative URLs, so api/… and camera/… land on the routes below).
app.get(/^\/sim(\/[A-Za-z0-9_.\/-]*)?$/, (req, res, next) => {
  const path = req.path.slice(4) || "/";
  if (/^\/(api|terminal|camera)(\/|$)/.test(path)) return next();
  try {
    runtime.webAll(); // throws unless a host simulation runs
  } catch (e) {
    return next(e);
  }
  // Shown at its secret address, where it runs apart from the IDE (lib/simpage.js).
  if (!req.simPage) return res.redirect(302, simPage.address(path));
  simPage.isolate(res);
  const nodes = runtime.flow.nodes;
  const own = webfw.pages(nodes).find((n) => n.config.path === path);
  if (own)
    return res.type("html").set("Cache-Control", "no-store").send(own.config.html);
  if (path === webfw.builtinPath(nodes))
    return res.type("html").send(webfw.page(webfw.ins(nodes)));
  res.status(404).type("text").send("No Web page node at " + path);
});
// A Camera node's latest picture, at the same address as on the board.
app.get("/sim/camera/:file", (req, res) => {
  // (.jpg as on the board; the simulator's picture is a PNG, which browsers show either way)
  const picture = runtime.stills.get(req.params.file.replace(/\.(png|jpg)$/, ""));
  if (!picture) return res.status(404).type("text").send("no picture yet");
  res.set("Cache-Control", "no-store").type("png").send(picture);
});
app.get(
  ["/sim/api", "/sim/api/"],
  route((req, res) => simJson(res, 200, runtime.webAll())),
);
app.get(
  "/sim/api/:name",
  route((req, res) => {
    const out = runtime.webGet(req.params.name);
    if (out === null)
      return simJson(
        res,
        404,
        JSON.stringify({ error: `no Web out node named '${req.params.name}'` }),
      );
    simJson(res, 200, out);
  }),
);
app.post(
  "/sim/api/:name",
  simBody,
  route((req, res) => {
    const out = runtime.webPost(
      req.params.name,
      typeof req.body === "string" ? req.body : "",
    );
    if (out === null)
      return simJson(
        res,
        404,
        JSON.stringify({ error: `no Web in node named '${req.params.name}'` }),
      );
    simJson(res, 200, out);
  }),
);
app.post(
  "/sim/terminal",
  simBody,
  route((req, res) => {
    if (!runtime.flow) throw Error("Start the runtime first.");
    res
      .type("text/plain")
      .send(runtime.command(typeof req.body === "string" ? req.body : "", req.query.chip));
  }),
);
// ── Devices, deployments ────────────────────────────────────────
app.get("/api/devices", (req, res) => res.json(store.listDevices()));
app.delete(
  "/api/devices/:id",
  route((req) => ({ ok: store.deleteDevice(req.params.id) })),
);
app.get("/api/deployments", (req, res) =>
  res.json(store.listDeployments(30, req.user)),
);
// Saved device setup (WiFi credentials). Stored locally in SQLite; the API is loopback-only.
// language: the default for new flows ("nodered" or "arduino", app Settings ⚙).
// customNodes: the library of Custom nodes (JSON text, public/custom.js).
const SETTINGS = { ssid: 32, password: 64, language: 16, customNodes: 200000 };
// With accounts, each user has their own settings; without, the PC's.
const settingsOf = (req) =>
  req.user ? store.getUserSettings(req.user.id) : store.getSettings();
app.get("/api/settings", (req, res) => {
  const all = settingsOf(req);
  res.json(
    Object.fromEntries(
      Object.keys(SETTINGS)
        .filter((k) => k in all)
        .map((k) => [k, all[k]]),
    ),
  );
});
app.put(
  "/api/settings",
  route((req) => {
    const values = {};
    for (const [key, max] of Object.entries(SETTINGS)) {
      const value = req.body?.[key];
      if (value === undefined) continue;
      if (typeof value !== "string" || Buffer.byteLength(value) > max)
        throw Error(`${key} must be text of at most ${max} bytes.`);
      if (key === "language" && !["nodered", "arduino"].includes(value))
        throw Error("language must be nodered or arduino.");
      if (key === "customNodes") {
        let list;
        try {
          list = JSON.parse(value);
        } catch {
          throw Error("customNodes must be JSON.");
        }
        if (!Array.isArray(list) || list.length > 100)
          throw Error("customNodes: a list of at most 100 custom nodes.");
      }
      values[key] = value;
    }
    if (req.user) store.saveUserSettings(req.user.id, values);
    else store.saveSettings(values);
    return settingsOf(req);
  }),
);
// ── Firmware, compile, upload ───────────────────────────────────
app.post(
  "/api/firmware",
  route((req) => {
    const flow = validate(req.body.flow);
    if (!req.body.settings?.board || !boards[req.body.settings.board])
      return { flow };
    // Preview uses placeholder OTA keys; real keys are only added when compiling.
    const { otaKeys, ...settings } = req.body.settings;
    const { source, build: id, warnings, features } = build(flow, settings);
    const clash = deviceIdClash(settings);
    if (clash) warnings.unshift(clash);
    return {
      source,
      build: id,
      warnings,
      features,
      flow,
      // Why the board needs a broker (null: it does not), and this PC's LAN IP.
      broker: brokerReason(flow, settings),
      lan: lanAddress(),
    };
  }),
);
// Checks that an MQTT broker accepts TCP connections, as the board would connect.
app.post(
  "/api/broker/probe",
  route(async (req) => {
    const host = String(req.body.host || "").trim();
    const port = Number(req.body.port || 1883);
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(host))
      throw Error("Enter a broker host name or IP address.");
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw Error("Invalid broker port.");
    if (/^(127\.|localhost$|0\.0\.0\.0$)/.test(host))
      return {
        ok: false,
        message: `${host} means “this device” on the board itself, not this PC. Use this PC's LAN IP or a public broker.`,
      };
    const started = Date.now();
    return new Promise((resolve) => {
      const socket = require("node:net").connect({ host, port });
      const finish = (ok, message) => {
        socket.destroy();
        resolve({ ok, message });
      };
      socket.setTimeout(4000, () =>
        finish(false, `${host}:${port} did not answer within 4 s.`),
      );
      socket.once("connect", () =>
        finish(true, `${host}:${port} answers (${Date.now() - started} ms).`),
      );
      socket.once("error", (e) =>
        finish(
          false,
          e.code === "ECONNREFUSED"
            ? `Nothing is listening at ${host}:${port}. Start an MQTT broker there (e.g. Mosquitto) or choose another broker.`
            : e.code === "ENOTFOUND"
              ? `${host} was not found (check the spelling and the internet connection).`
              : `${host}:${port} cannot be reached: ${e.message}`,
        ),
      );
    });
  }),
);
// Does a broker really work? A message is sent through it and must come back, at the
// address the board will use. (The probe above only sees whether something listens.)
app.post(
  "/api/broker/ready",
  route(async (req) => {
    const host = String(req.body.host || "").trim();
    const port = Number(req.body.port || 1883);
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) throw Error("Enter a broker host name or IP address.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid broker port.");
    const lan = lanAddress();
    if (/^(127\.|localhost$|0\.0\.0\.0$)/.test(host))
      return { ok: false, lan, message: `${host} means “this device” on the board itself, not this PC.${lan ? ` This PC is ${lan}.` : ""}` };
    const started = Date.now();
    const report = await brokerLoopback(
      { url: `${port === 8883 ? "mqtts" : "mqtt"}://${host}:${port}`, username: String(req.body.username || ""), password: String(req.body.password || "") },
      { count: 1, timeout: 4000, qos1: false },
    );
    const bad = report.steps.find((x) => x.ok === false);
    return { ok: report.ok, lan, message: report.ok ? `${host}:${port} works: a test message came back (${Date.now() - started} ms).` : `${host}:${port}: ${bad?.detail || "does not answer"}` };
  }),
);
// The MQTT broker on this PC (lib/pcbroker.js). It opens a port of this PC to the local
// network, so with accounts only an admin starts or stops it. Started again with Microflow.
const PC_BROKER = "pcBroker";
const pcBroker = new PcBroker({ port: Number(process.env.PC_BROKER_PORT) || 1883, own: ownAddresses });
const mayBroker = (req) => !req.guest && !!(req.openMode || req.user?.admin);
const pcBrokerState = async (req) => ({ ...(await pcBroker.state()), lan: lanAddress(), may: mayBroker(req) });
app.get("/api/broker/pc", route(pcBrokerState));
app.post(
  "/api/broker/pc",
  route(async (req) => {
    if (!mayBroker(req))
      throw Object.assign(Error("Only an admin can start or stop the MQTT broker of the PC that runs Microflow."), { status: 403 });
    const on = req.body?.on === true;
    if (on && !lanAddress()) throw Error("The PC that runs Microflow is on no local network, so no board could reach its broker.");
    await (on ? pcBroker.start() : pcBroker.stop());
    store.saveSettings({ [PC_BROKER]: on && pcBroker.running ? "on" : "" });
    return pcBrokerState(req);
  }),
);
app.post(
  "/api/validate",
  route((req) => upgrade(req.body)),
);
app.post(
  "/api/analyze",
  route((req) => analyze(req.body.flow, req.body.board)),
);
const CLI_TIMEOUT = Number(process.env.ARDUINO_CLI_TIMEOUT) || 300000;
// ARDUINO_CLI wins; otherwise use the copy bundled with Arduino IDE 2, or the
// standalone Arduino CLI's install folder (winget / its MSI: found even when this
// terminal started before the install added it to PATH), falling back to
// arduino-cli on PATH.
function findCli() {
  if (process.env.ARDUINO_CLI) return process.env.ARDUINO_CLI;
  const bundled = "resources/app/lib/backend/resources/arduino-cli";
  const candidates =
    process.platform === "win32"
      ? [
          process.env.ProgramFiles,
          process.env["ProgramFiles(x86)"],
          process.env.LOCALAPPDATA &&
            path.join(process.env.LOCALAPPDATA, "Programs"),
        ]
          .filter(Boolean)
          .flatMap((dir) => [
            path.join(dir, "Arduino IDE", bundled + ".exe"),
            path.join(dir, "Arduino CLI", "arduino-cli.exe"),
          ])
      : process.platform === "darwin"
        ? [
            "/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli",
          ]
        : ["/opt/arduino-ide/" + bundled, "/usr/share/arduino-ide/" + bundled];
  return candidates.find((file) => fs.existsSync(file)) || "arduino-cli";
}
const CLI_PATH = findCli();
// Two boards sharing a Device ID also share an MQTT client ID and keep
// disconnecting each other, so warn when the ID was seen on another board type.
function deviceIdClash(settings) {
  if (!settings?.deviceId) return null;
  const seen = store.listDevices().find((d) => d.id === settings.deviceId);
  const other = seen?.telemetry?.board;
  if (!other || other === settings.board) return null;
  return `Device ID ${settings.deviceId} already belongs to another board (${boards[other]?.label || other}, last seen ${new Date(seen.last_seen).toLocaleString()}). Two boards with one ID disconnect each other on the broker: leave Device ID blank for an automatic, unique ID, or choose a new one.`;
}
// Every failed USB upload reminds the user that the port may still be held (usually
// by the USB driver after Microflow's own earlier connection: unplug and replug).
function withPortHint(message, port) {
  if (/ is in use/.test(message)) return message;
  return `${message}\n\nReminder: if ${port} seems busy, it is usually Microflow's own earlier connection still held by the USB driver: unplug the board, plug it back in, and try again. If not, close any other program using ${port} (Arduino IDE Serial Monitor, PuTTY, another Microflow window).`;
}
// Arduino CLI's data folder (where the board cores and their tools are).
let arduinoData;
async function arduinoDataDir() {
  if (arduinoData) return arduinoData;
  let dir = "";
  try {
    await cli(["config", "get", "directories.data"], {
      quiet: () => true,
      onLine: (l) => l.trim() && (dir = l.trim()),
      timeout: 15000,
    });
  } catch {}
  return (arduinoData = dir || null);
}
// Before a USB upload compiles anything: the port must be there, and the chip on it
// must be the chosen board's (lib/chipcheck.js). Throws with the reason otherwise.
async function uploadPreflight(port, boardId) {
  const board = boards[boardId];
  emit("build", `Checking ${port} and the chip on it…\n`);
  let r;
  try {
    r = await chipcheck.checkUploadTarget({
      port,
      board,
      boards,
      listPorts: () => serialMonitor.list(),
      esptool: chipcheck.findEsptool(await arduinoDataDir()),
    });
  } catch (e) {
    throw Object.assign(e, { stage: "board" }); // the upload window explains it
  }
  if (r.chip)
    emit("build", `Found an ${r.memory || r.chip} on ${r.port || port}: it matches ${board.label}.\n`);
  for (const note of r.notes) emit("build", `⚠ ${note}\n`);
  return r;
}
async function checkPort(path) {
  if (!/^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(path))
    throw Error("Enter a serial port such as COM3.");
  const mine = serialMonitor.status();
  if (mine.connected && mine.path === path)
    return {
      path,
      state: "monitor",
      message: `${path} is open in Microflow's serial monitor. Click Disconnect serial, then upload.`,
    };
  const ports = await serialMonitor.list();
  if (!ports.some((p) => p.path === path))
    return {
      path,
      state: "missing",
      message: `${path} is not connected. Plug the board in with a data cable and refresh the port list (↻).`,
    };
  const { SerialPort } = require("serialport");
  const probe = new SerialPort({ path, baudRate: 115200, autoOpen: false });
  const error = await new Promise((resolve) => probe.open((e) => resolve(e)));
  if (error)
    return {
      path,
      state: "busy",
      message: `${chipcheck.portBusy(path)} (${error.message.replace(/^Opening [^:]+: /, "")})`,
    };
  await new Promise((resolve) => probe.close(() => resolve()));
  return {
    path,
    state: "free",
    message: `${path} is free now. Try the upload again; if it fails the same way, hold the board's FLASH/BOOT button while uploading.`,
  };
}
// The board's port, kept open by the server from the check before compiling until the
// flashing starts: a compile takes minutes, and meanwhile nothing else may take the
// port (a browser's Web Serial reconnecting after the check restarted the board, a
// serial monitor in another program), or the upload would fail after the compile
// with "in use". DTR and RTS are released, so the chip keeps running; what it prints
// is dropped. Returns release(), or null when the port could not be opened (the
// upload then goes on as before).
async function holdPort(path) {
  const { SerialPort } = require("serialport");
  const port = new SerialPort({ path, baudRate: 115200, autoOpen: false, hupcl: false });
  const error = await new Promise((resolve) => port.open((e) => resolve(e)));
  if (error) return null;
  port.on("data", () => {});
  port.on("error", () => {});
  await new Promise((resolve) => port.set({ dtr: false, rts: false }, () => resolve()));
  let released = null;
  return () =>
    (released ??= new Promise((resolve) => (port.isOpen ? port.close(() => resolve()) : resolve())).then(
      () => new Promise((resolve) => setTimeout(resolve, 200)), // the driver lets it go
    ));
}
// opts.onLine(line): each output line (progress); opts.quiet(line): true for lines
// kept out of the console and the error message (verbose compiler commands).
// The compiler's error lines come early in a long output; repeat them at the end, so
// the message (and its last 500 characters in the deployment log) shows the cause.
function withErrors(output) {
  const errors = [
    ...new Set(
      output
        .replace(/\x1b\[[0-9;]*m/g, "")
        .split(/\r?\n/)
        .filter((l) => /\b(fatal )?error:/.test(l))
        .map((l) => l.replace(/^.*[\\/]([^\\/]+:\d+:\d+:)/, "$1").trim()),
    ),
  ].slice(0, 8);
  const tail = output.slice(-3000);
  return errors.length
    ? `${tail}\nCompiler errors:\n${errors.join("\n")}`
    : tail;
}
function cli(args, opts = {}) {
  // Compiling and flashing end with ■ Stop; installing a core or library does not (it
  // would be left half installed), only what comes after it.
  const mine = /^(compile|upload|core|lib)$/.test(args[0]) ? job : null;
  const stops = mine && /^(compile|upload)$/.test(args[0]);
  return new Promise((resolve, reject) => {
    if (mine?.stopped) return reject(stoppedError());
    const p = spawn(CLI_PATH, args, {
      shell: false,
      windowsHide: true,
      ...(stops ? spawnOptions : {}),
    });
    if (stops) mine.own(p);
    let output = "";
    const partial = new Map(); // per stream: the line not yet ended
    const limit = opts.timeout || CLI_TIMEOUT;
    const timeout = setTimeout(() => {
      p.kill();
      reject(Error(`Arduino CLI timed out after ${limit / 1000} seconds.`));
    }, limit);
    for (const s of [p.stdout, p.stderr])
      s.on("data", (d) => {
        if (!opts.onLine && !opts.quiet) {
          output = (output + d).slice(-50000);
          emit("build", d.toString());
          return;
        }
        // Line by line (\r too: esptool's progress), keeping a partial last line.
        const lines = ((partial.get(s) || "") + d).split(/\r\n|\n|\r/);
        partial.set(s, lines.pop());
        const shown = [];
        for (const line of lines) {
          opts.onLine?.(line);
          if (!opts.quiet?.(line)) shown.push(line);
        }
        if (shown.length) {
          const text = shown.join("\n") + "\n";
          output = (output + text).slice(-50000);
          emit("build", text);
        }
      });
    p.on("error", (err) => {
      clearTimeout(timeout);
      reject(
        Error(
          err.code === "ENOENT"
            ? `Arduino CLI not found (tried ${CLI_PATH}). Install Arduino IDE 2 or Arduino CLI, or set ARDUINO_CLI to its full path, then restart npm start.`
            : err.message,
        ),
      );
    });
    p.on("close", (code) => {
      clearTimeout(timeout);
      // The last lines, if they had no newline (line mode only).
      for (const rest of partial.values())
        if (rest) {
          opts.onLine?.(rest);
          if (!opts.quiet?.(rest)) {
            output = (output + rest + "\n").slice(-50000);
            emit("build", rest + "\n");
          }
        }
      partial.clear();
      if (stops && mine.stopped) return reject(stoppedError());
      code === 0
        ? resolve(output)
        : reject(Error(withErrors(output) || `Arduino CLI exited ${code}`));
    });
  });
}
app.get(
  "/api/boards",
  route(async () =>
    JSON.parse(await cli(["board", "list", "--format", "json"])),
  ),
);
// One sketch folder per board, overwritten each build, and a persistent build cache
// so repeat compiles are incremental and credentials do not pile up in old folders.
// This PC's IPv4 address on the LAN, for a broker running here (null if none).
const lanAdapters = () =>
  Object.entries(require("node:os").networkInterfaces()).flatMap(([name, list]) =>
    (list || []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => ({ name, address: a.address })),
  );
function ownAddresses() {
  return lanAdapters().map((a) => a.address);
}
// The adapters of virtual machines and VPNs come last: no board is on their network.
const VIRTUAL_NET = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|tailscale|zerotier|vpn|^br-|^veth|^tun|^tap/i;
function lanAddress() {
  const all = lanAdapters().filter((a) => /^(10|172|192)\./.test(a.address));
  return (all.find((a) => !VIRTUAL_NET.test(a.name)) || all[0])?.address || null;
}
// Progress bar for a compile or an upload (lib/progress.js), sent as "progress"
// events; stage times are kept per board for the next estimate.
// Where sketches are built (builds/<board>/…). BUILDS_DIR: another folder, e.g. for a
// second server on this PC (tests), so it never replaces the main one's last build.
const BUILDS = process.env.BUILDS_DIR ? path.resolve(process.env.BUILDS_DIR) : path.join(__dirname, "builds");
function buildProgress(action, settings, method) {
  return new BuildProgress({
    action,
    method,
    family: boards[settings.board]?.family,
    timingFile: path.join(BUILDS, String(settings.board), "timing.json"),
    send: (p) => emit("progress", p.label, { ...p, action, quiet: true }),
  });
}
// Microflow's own server code, as loaded at start and as it is on disk now. When
// the files are updated while npm start runs, the old code would build old firmware
// (new options ignored), so builds stop and ask for a restart.
function codeHash() {
  const h = require("node:crypto").createHash("sha256");
  const lib = path.join(__dirname, "lib");
  const files = [
    path.join(__dirname, "server.js"),
    ...fs.readdirSync(lib).filter((f) => f.endsWith(".js")).sort().map((f) => path.join(lib, f)),
  ];
  for (const f of files) {
    h.update(path.basename(f));
    try {
      h.update(fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
    } catch {}
  }
  return h.digest("hex").slice(0, 12);
}
const CODE_LOADED = codeHash();
const RESTART_NEEDED =
  "Microflow's files were updated after it started, so this server still runs the old code (it would build old firmware and ignore new options). Restart it: in its window press Ctrl+C, then run npm start again, and reload this page.";
app.get("/api/version", (req, res) => {
  const disk = codeHash();
  res.json({ loaded: CODE_LOADED, disk, stale: disk !== CODE_LOADED, restart: RESTART_NEEDED });
});
// Never flash the placeholder host: the board would silently fail to reach MQTT.
function checkBrokerHost(flow, settings) {
  const reason = brokerReason(flow, settings);
  if (!reason || String(settings.host || "").trim()) return;
  const lan = lanAddress();
  throw Object.assign(
    Error(
      `Firmware broker host is empty. The upload method does not matter (USB too): ${reason}, so once the firmware runs, the board connects to an MQTT broker, and that address is built into the firmware. Enter the Firmware broker host in the Device panel: test.mosquitto.org (public test broker) or ${lan ? `${lan} (this PC)` : "this PC's LAN IP"} if a broker runs here.${/^Debug|^Remote/.test(reason) ? " For firmware without MQTT, choose Release and untick Remote update." : ""}`,
    ),
    { stage: "settings", lan },
  );
}
// check: only to find errors (the C/C++ node's ⚙ Check with compiler): nothing is
// uploaded, so an empty broker host does not matter (the build uses a placeholder).
async function compile(flow, rawSettings, progress, guest = false, check = false) {
  if (codeHash() !== CODE_LOADED)
    throw Object.assign(Error(RESTART_NEEDED), { status: 409 });
  // Real OTA keys are added only here (never in previews or responses). A guest's
  // firmware never has remote update, so it never carries this project's keys.
  const settings = guest
    ? { ...rawSettings, ota: false, otaKeys: undefined }
    : { ...rawSettings, otaKeys: ota.projectKeys(store) };
  if (!check) checkBrokerHost(flow, settings);
  const fw = build(flow, settings);
  await ensureCore(fw.fqbn);
  await ensureLibraries(fw.libraries);
  try {
    return {
      ...fw,
      ...(await compileSketch(settings.board, "microflow", fw, progress)),
    };
  } catch (e) {
    // Dev mode (lib/devfw.js) adds about 17 KB. When the program does not fit with it
    // (a full 1.25 MB slot on 8 MB boards), build it once more without dev mode.
    if (!fw.features.dev || !/text section exceeds|Sketch too big|\(1\d\d%\) of program storage/i.test(e.message)) throw e;
    emit("build", "The program does not fit with dev mode (about 17 KB). Building again without it: the dev commands will not be on this board. A board with 16 MB flash (N16R8) has room for both.\n");
    const lean = build(flow, { ...settings, devMode: false });
    return {
      ...lean,
      devDropped: true,
      ...(await compileSketch(settings.board, "microflow", lean, progress)),
    };
  }
}
// Board packages Microflow installs itself on first use, when Arduino IDE / CLI has not.
const EXTRA_CORES = [
  {
    core: "esp32:esp32",
    url: "https://espressif.github.io/arduino-esp32/package_esp32_index.json",
    note: "Espressif's ESP32 Arduino core (first time only: a few hundred MB, several minutes)",
  },
  {
    core: "esp8266:esp8266",
    url: "https://arduino.esp8266.com/stable/package_esp8266com_index.json",
    note: "the ESP8266 Arduino core (first time only: about 150 MB, a few minutes)",
  },
];
async function ensureCore(fqbn) {
  const extra = EXTRA_CORES.find((c) => String(fqbn).startsWith(c.core + ":"));
  if (!extra) return;
  // The whole list, line by line: it is hundreds of KB (every board of every core),
  // and cli()'s output keeps only its last 50 KB, which missed an installed core and
  // started an upgrade of it (hundreds of MB) before every build.
  let have = "";
  await cli(["core", "list", "--format", "json"], { onLine: (l) => (have += l + "\n"), quiet: () => true });
  if (have.includes(`"${extra.core}"`)) return;
  emit("build", `Installing ${extra.note}…
`);
  const urls = ["--additional-urls", extra.url];
  await cli(["core", "update-index", ...urls], { timeout: 300000 });
  await cli(["core", "install", extra.core, ...urls], { timeout: 1800000 });
}
// Installs Arduino libraries a build needs (e.g. DS18B20 / DHT sensors) once.
async function ensureLibraries(names = []) {
  if (!names.length) return;
  let have = ""; // the whole list (as ensureCore: cli() keeps only the last 50 KB)
  await cli(["lib", "list", "--format", "json"], { onLine: (l) => (have += l + "\n"), quiet: () => true });
  for (const name of names)
    if (!have.includes(`"${name}"`)) {
      emit("build", `Installing the ${name} library (first time only)…\n`);
      await cli(["lib", "install", name]);
    }
}
// Compiles generated source as builds/<folder>/<name>/<name>.ino (persistent cache).
async function compileSketch(folder, name, fw, progress) {
  const root = path.join(BUILDS, folder);
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name + ".ino"), fw.source);
  emit(
    "build",
    `Compiling build ${fw.build} for ${boards[fw.board || folder]?.label || folder}…\n`,
  );
  // With a progress bar: --verbose names the stages (its command lines are hidden).
  const output = await cli(
    [
      "compile",
      "--fqbn",
      fw.fqbn,
      "--build-path",
      path.join(root, "cache"),
      "--output-dir",
      path.join(root, "out"),
      ...(progress ? ["--verbose"] : []),
      dir,
    ],
    progress ? { onLine: (l) => progress.compileLine(l), quiet: noise } : {},
  ).catch((e) => {
    if (e.stage === "stopped") dropFresh(path.join(root, "cache"));
    throw e;
  });
  return {
    dir,
    root,
    bin: path.join(root, "out", name + ".ino.bin"),
    size: parseSize(output),
  };
}
const exclusive = (kind, fn) =>
  route(async (req) => {
    if (busy)
      throw Object.assign(Error(`A ${busy} is already running.`), {
        status: 409,
      });
    busy = kind;
    const mine = (job = new StopJob(kind, req.body?.job));
    try {
      return await fn(req);
    } finally {
      busy = null;
      if (job === mine) job = null;
      mine.end();
      compileLine.next(); // who waited meanwhile
    }
  });
// ✓ Compile waits for its turn (lib/compileline.js) instead of failing while another runs.
const { CompileLine } = require("./lib/compileline");
const compileLine = new CompileLine();
compileLine.blocked = () => !!busy;
const addressOf = (req) =>
  req.headers["cf-connecting-ip"] ||
  String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
  req.socket.remoteAddress;
const inLine = (kind, fn) => {
  const run = async (req) => {
    const id = /^[\w-]{8,64}$/.test(req.body?.job || "") ? req.body.job : null;
    const done = await compileLine.enter({
      id,
      who: req.guest ? addressOf(req) : null,
      gone: (leave) => req.res.on("close", () => leave()), // the page was closed
    });
    busy = kind;
    const mine = (job = new StopJob(kind, id));
    try {
      return await fn(req);
    } finally {
      busy = null;
      if (job === mine) job = null;
      mine.end();
      done();
    }
  };
  return route(run);
};
// How many are before this one, for the page that waits.
app.get("/api/compile/line", (req, res) => res.json({ ahead: compileLine.ahead(String(req.query.job || "")) }));
// ■ Stop: ends the compile or upload with this id (made by the page that started it).
// Answers when it has ended, so the next one can start at once.
app.post(
  "/api/build/stop",
  route(async (req) => {
    if (compileLine.stop(req.body?.job, stoppedError())) return { ok: true, running: false };
    const mine = job;
    if (!mine?.id || mine.id !== req.body?.job) return { ok: false, running: false };
    mine.stop();
    await Promise.race([mine.ended, new Promise((r) => setTimeout(r, 10000))]);
    return { ok: true, running: job === mine };
  }),
);
const record = (req, action, fw, ok, message, size) =>
  store.addDeployment({
    owner: req.user?.id ?? null,
    flowId: req.body.flow?.id || null,
    flowName: String(req.body.flow?.name || "flow").slice(0, 100),
    action,
    board: req.body.settings.board,
    port: action === "upload" ? String(req.body.settings.serialPort) : null,
    build: fw?.build || "-",
    ok,
    size,
    message: message ? String(message).slice(-500) : null,
  });
// Test terminal over MQTT: one command line in, the board's reply out.
app.post(
  "/api/terminal",
  route(async (req) => {
    const { broker, deviceId, line } = req.body || {};
    return mqttCommand({ broker, deviceId, line });
  }),
);
// Broker-only loopback test (no board involved).
app.post(
  "/api/broker/test",
  route(async (req) => {
    const report = await brokerLoopback(req.body?.broker, {
      qos1: req.body?.qos1 !== false,
    });
    emit(
      report.ok ? "test" : "error",
      `${report.ok ? "✓" : "✗"} Broker loopback · ${report.url}`,
      {
        payload:
          report.steps.find((s) => s.ok === false)?.detail ||
          report.steps[2].detail,
      },
    );
    return report;
  }),
);
// Confirms the board is alive: USB status probe (build, WiFi, MQTT) and/or MQTT ping.
app.post(
  "/api/verify",
  exclusive("verify", async (req) => {
    const { serialPort, deviceId, build, broker, board } = req.body || {};
    if (serialPort && !/^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(serialPort))
      throw Error("Enter a serial port such as COM3 or /dev/ttyUSB0.");
    if (deviceId && !/^[A-Za-z0-9_-]{1,32}$/.test(deviceId))
      throw Error("Invalid Device ID.");
    if (build && !/^[a-f0-9]{10}$/.test(build))
      throw Error("Invalid build ID.");
    if (serialPort) await serialMonitor.disconnect(); // the probe needs the port
    emit("verify", `Verifying ${deviceId || serialPort}…`);
    const report = await verifyBoard({
      serialPort,
      deviceId,
      build,
      broker: broker?.url ? broker : null,
      family: boards[board]?.family,
      onStep: (index, step) =>
        emit(
          step.ok ? "verify" : "error",
          `${step.ok ? "✓" : "✗"} ${step.name}`,
          {
            payload: step.detail,
            index,
            step,
          },
        ),
    });
    if (boards[board])
      store.addDeployment({
        flowName: report.device.id || deviceId || serialPort,
        action: "verify",
        board,
        port: serialPort || null,
        build: report.device.build || build || "-",
        ok: report.ok,
        message: report.steps
          .map(
            (s) =>
              `${s.ok ? "✓" : s.ok === false ? "✗" : "–"} ${s.name}: ${s.detail}`,
          )
          .join("\n"),
      });
    if (report.device.id && report.ok) {
      // Keep what the board reported over USB (IP, build, heap…), so Devices shows
      // it before any MQTT heartbeat arrives; a broker board adds port and traffic.
      const d = report.device;
      const telemetry = d.ip
        ? Object.fromEntries(
            Object.entries({
              uptime: d.uptime,
              heap: d.heap,
              rssi: d.rssi,
              ip: d.ip,
              build: d.build,
              board: boards[board] ? board : undefined,
              ota: d.ota,
              broker: d.broker,
              port: d.port,
              login: d.login,
              clients: d.clients,
              messages: d.messages,
              flow: d.broker ? "MQTT broker" : undefined,
            }).filter(([, v]) => v !== undefined),
          )
        : undefined;
      store.touchDevice(d.id, { status: "online", telemetry });
    }
    return report;
  }),
);
// ── MQTT broker board: an ESP32 programmed as this network's broker ──
app.post(
  "/api/broker-board/upload",
  exclusive("upload", async (req) => {
    const fw = brokerfw.generate(req.body || {});
    const port = String(req.body.serialPort || "");
    if (!/^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(port))
      throw Error("Enter the broker board's serial port, such as COM3.");
    const deploy = (ok, message, size) =>
      store.addDeployment({
        owner: req.user?.id ?? null,
        flowId: null,
        flowName: "MQTT broker board",
        action: "upload",
        board: fw.settings.board,
        port,
        build: fw.build,
        ok,
        size,
        message: message ? String(message).slice(-500) : null,
      });
    try {
      // The broker (and screen) libraries are not part of the ESP32 core: install once.
      await ensureLibraries(fw.libraries || [brokerfw.LIBRARY]);
      await serialMonitor.disconnect();
      await uploadPreflight(port, fw.settings.board); // before compiling
      const out = await compileSketch(
        "broker-" + fw.settings.board,
        "microflow_broker",
        { ...fw, board: fw.settings.board },
      );
      emit("build", `Uploading the broker to ${port}…\n`);
      let output;
      try {
        output = await cli([
          "upload",
          "--fqbn",
          fw.fqbn,
          "--port",
          port,
          "--input-dir",
          path.join(out.root, "out"),
          out.dir,
        ]);
      } catch (e) {
        throw Object.assign(
          Error(
            withPortHint(uploadFailure(e.message, port, boards[fw.settings.board]?.family, boards[fw.settings.board]) || e.message, port),
          ),
          { stage: "upload" },
        );
      }
      const failure = uploadFailure(output, port, boards[fw.settings.board]?.family, boards[fw.settings.board]);
      if (failure)
        throw Object.assign(Error(withPortHint(failure, port)), {
          stage: "upload",
        });
      deploy(true, null, out.size);
      return {
        ok: true,
        build: fw.build,
        size: out.size,
        port: fw.settings.port,
      };
    } catch (e) {
      deploy(false, e.message);
      throw e;
    }
  }),
);
// The firmware image to flash at address 0: ESP32 cores write a merged image
// (bootloader + partitions + app); an ESP8266 .bin already starts at 0.
function firmwareImage(fw, since) {
  const merged = fw.bin.replace(/\.bin$/, ".merged.bin");
  const file = [merged, fw.bin].find(
    (f) => fs.existsSync(f) && fs.statSync(f).mtimeMs >= since,
  );
  if (!file) return null;
  return {
    name: `microflow-${fw.board}-${fw.build}.bin`,
    // Where it goes in flash: a merged image (bootloader + partitions + app) and an
    // ESP8266 image at 0x0; an ESP32 app alone at 0x10000 (the browser flasher uses it).
    address: file === merged || boards[fw.board]?.family !== "esp32" ? 0 : 0x10000,
    // Without the blank end of a merged image (16 MB on a 16 MB board, for a 1 MB program).
    base64: trimBlank(fs.readFileSync(file)).toString("base64"),
  };
}
app.post(
  "/api/compile",
  // (Wrong settings are told at once, before the line.)
  (req, res, next) => {
    try {
      const flow = validate(req.body?.flow);
      if (!req.body.check) checkBrokerHost(flow, { ...req.body.settings, ...(req.guest && { ota: false }) });
      next();
    } catch (e) {
      next(e);
    }
  },
  inLine("compile", async (req) => {
    let fw;
    const started = Date.now() - 1000;
    const progress = buildProgress("compile", req.body.settings || {});
    try {
      fw = await compile(
        validate(req.body.flow),
        req.body.settings || {},
        progress,
        !!req.guest,
        !!req.body.check && !req.body.download,
      );
      progress.finish(true);
      if (!req.guest) record(req, "compile", fw, true, null, fw.size);
      // What it needs from the chip (as checked before an upload).
      const resources = checkResources(fw, validate(req.body.flow), req.body.settings || {});
      emit("build", `Resources:\n${resourceLines(resources).map((l) => "  " + l).join("\n")}\n`);
      return {
        ok: true,
        build: fw.build,
        size: fw.size,
        resources,
        warnings: fw.warnings,
        // download: the image to flash yourself (always for guests, who cannot upload).
        firmware:
          req.body.download || req.guest ? firmwareImage(fw, started) : undefined,
      };
    } catch (e) {
      progress.finish(false, e.stage === "stopped");
      if (req.body.settings?.board && !req.guest)
        record(req, "compile", fw, false, e.message);
      throw e;
    }
  }),
);
// Linux board (Luckfox) setup, once, with its password: SSH key, Node.js, runtime
// service (lib/linuxdeploy.js). The password is used for this request only.
app.post(
  "/api/linux/setup",
  exclusive("setup", async (req) => {
    if (req.guest) throw Error("Guests cannot set up boards on this server's network.");
    const { host, user, password } = req.body || {};
    emit("build", `Setting up the Linux board ${user || "pico"}@${host} for Microflow…\n`);
    try {
      const r = await linuxDeploy.setup({ host, user: user || "pico", password }, (line) => emit("build", line + "\n"));
      return { ok: r.ok, version: r.version, status: r.status };
    } catch (e) {
      emit("build", `✗ Setup stopped: ${e.message}\n`);
      throw e;
    }
  }),
);
app.post(
  "/api/linux/status",
  route(async (req) => {
    const { host } = req.body || {};
    linuxDeploy.checkTarget({ host, user: "pico" });
    try {
      return { ok: true, status: await linuxDeploy.status(host) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }),
);
// ── Remote Installer on this PC (lib/remoteinstaller.js): open / close, its path ──
// It opens a window on this PC, so only someone using Microflow on this PC (not a
// guest, not through a proxy) may open or close it; changing its path needs an admin.
const RI_PATH = "remoteInstaller.path";
function riLocal(req) {
  if (req.guest || proxied(req) || !loopback(req))
    throw Object.assign(
      Error("Remote Installer opens on the PC that runs Microflow: use Microflow on that PC (http://localhost:3500)."),
      { status: 403 },
    );
}
const riState = async () => {
  const saved = store.getSettings()[RI_PATH] || "";
  const found = remoteInstaller.find(saved);
  return { path: found.path, kind: found.kind, saved, tried: found.tried, running: await remoteInstaller.running() };
};
app.get("/api/remote-installer", route(async (req) => (riLocal(req), riState())));
app.post(
  "/api/remote-installer/path",
  route(async (req) => {
    riLocal(req);
    if (!req.openMode && !req.user?.admin)
      throw Object.assign(Error("Only an admin can change where Remote Installer is."), { status: 403 });
    const p = String(req.body?.path || "").trim();
    store.saveSettings({ [RI_PATH]: p ? remoteInstaller.checkPath(p).path : "" }); // empty: back to the default places
    return riState();
  }),
);
app.post(
  "/api/remote-installer/open",
  route(async (req) => {
    riLocal(req);
    const state = await riState();
    if (!state.path)
      throw Object.assign(Error(`Remote Installer was not found (looked in: ${state.tried.join(", ")}). Set its path.`), { status: 404, notFound: true });
    // A board to fill in (Luckfox upload dialog): the same link as the browser's.
    const { host, user } = req.body || {};
    const link = host ? remoteInstallerLink({ host, user }) : null;
    const pid = await remoteInstaller.open(state, link);
    emit("build", `Remote Installer opened (${state.path})${link ? ` with ${host}` : ""}\n`);
    return { ...state, pid, link };
  }),
);
app.post(
  "/api/remote-installer/close",
  route(async (req) => {
    riLocal(req);
    const r = await remoteInstaller.close({ force: req.body?.force === true });
    return { ...r, ...(await riState()) };
  }),
);
// ── Microflow Manager (lib/mfmanager.js): Remote Installer's Microflow-only app ──
// Its build is found beside Remote Installer's program. Installing, opening and closing
// work on this PC only (as above); the download is for any signed-in user, to put it
// on another Windows PC.
const mfmState = () => mfManager.state(remoteInstaller.find(store.getSettings()[RI_PATH] || ""));
app.get("/api/microflow-manager", route(async (req) => (riLocal(req), mfmState())));
for (const [name, act] of Object.entries({
  install: async () => {
    const to = await mfManager.install(remoteInstaller.find(store.getSettings()[RI_PATH] || ""));
    emit("build", `Microflow Manager installed: ${to} (Start menu: Microflow Manager)\n`);
  },
  remove: () => mfManager.remove(),
  open: () => mfManager.open(remoteInstaller.find(store.getSettings()[RI_PATH] || "")),
}))
  app.post(
    `/api/microflow-manager/${name}`,
    route(async (req) => {
      riLocal(req);
      await act();
      return mfmState();
    }),
  );
app.post(
  "/api/microflow-manager/close",
  route(async (req) => {
    riLocal(req);
    const r = await mfManager.close({ force: req.body?.force === true });
    return { ...r, ...(await mfmState()) };
  }),
);
app.get("/api/microflow-manager/download", (req, res) => {
  if (req.guest) return res.status(403).type("text").send("Sign in to download Microflow Manager.");
  const src = mfManager.source(remoteInstaller.find(store.getSettings()[RI_PATH] || ""));
  if (!src.path) return res.status(404).type("text").send("MicroflowManager.exe was not found: build it with build.ps1 in the remote-installer folder.");
  res.download(src.path, mfManager.EXE);
});
// Upload methods: "usb" (serial cable), "mqtt" (through the broker, no open ports,
// encrypted) and "lan" (ArduinoOTA push on the local network).
app.post(
  "/api/upload",
  exclusive("upload", async (req) => {
    const settings = req.body.settings || {};
    const method = req.body.method || "usb";
    const target = req.body.target || {};
    // A Linux board (Luckfox): the flow itself goes over SSH, nothing is compiled.
    if (method === "ssh") {
      if (req.guest) throw Error("Guests cannot upload to boards on this server's network.");
      if (boards[settings.board]?.family !== "linux") throw Error("SSH upload is for Linux boards (Luckfox).");
      const flow = validate(req.body.flow);
      const report = analyze(structuredClone(flow), settings.board);
      if (report.errors.length)
        throw Object.assign(Error(`Not uploaded: ${report.errors.join(" ")}`), { stage: "settings" });
      emit("build", `Sending flow “${flow.name || "flow"}” to ${target.user || "pico"}@${target.host} over SSH…\n`);
      const r = await linuxDeploy.deploy(
        {
          host: target.host,
          user: target.user || "pico",
          flow,
          broker: req.body.broker,
          deviceId: settings.deviceId || undefined,
          name: flow.name,
        },
        (line) => emit("build", line + "\n"),
      );
      const real = Object.entries(r.status.real || {}).map(([p, u]) => `${p} ${u}`);
      emit("build", `Running on ${target.host} · real pins: ${real.join(", ") || "none"}\n`);
      return { ok: true, build: "linux-" + r.version, board: settings.board, linux: r.status };
    }
    if (!["usb", "mqtt", "lan"].includes(method))
      throw Error("Unknown upload method.");
    let port = String(settings.serialPort || "");
    if (method === "usb" && !/^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(port))
      throw Error("Enter a serial port such as COM3 or /dev/ttyUSB0.");
    if (
      method === "mqtt" &&
      !/^[A-Za-z0-9_-]{1,32}$/.test(target.deviceId || "")
    )
      throw Error(
        "Enter the Device ID of the board to update (see Devices or Verify board).",
      );
    if (method === "mqtt" && !req.body.broker?.url)
      throw Error("Enter the Broker URL.");
    const flow = validate(req.body.flow);
    // Fail fast on validation and settings before touching the board.
    checkBrokerHost(flow, settings);
    build(flow, settings);
    // The board version the module needs (Freenove N8R8 / N16R8: its flash size).
    let boardSwitched = null;
    let pre = null; // the chip on the port (its real flash and PSRAM), USB uploads
    const jobPort = port; // the port the upload started on (the job is shown there)
    let releasePort = null; // holdPort(): the port kept open while compiling
    if (method === "usb") portJobs.set(jobPort, "upload");
    try {
    if (method === "usb") {
      await serialMonitor.disconnect();
      pre = await uploadPreflight(port, settings.board); // before compiling
      job.check();
      if (pre?.chip) notePortChip(pre.port || port, { chip: pre.chip, memory: pre.memory || null }, await serialMonitor.list());
      // The chosen port was not there, the only board's is used (the reply names it).
      if (pre?.port && pre.port !== port) {
        settings.serialPort = port = pre.port;
        portJobs.delete(jobPort);
        portJobs.set(port, "upload");
      }
      // The chip's own USB (Espressif's vendor 303A): the build puts Serial on it on
      // boards whose Serial is the UART socket (lib/flow.js usbCdc).
      const usb = (await serialMonitor.list()).find((p) => p.path === port);
      settings.usbCdc = /^303a$/i.test(usb?.vendorId || "");
      if (pre?.switchTo) {
        emit("build", `${pre.switchNote}\n`);
        settings.board = boardSwitched = pre.switchTo;
      }
      // Checked and free: the server keeps it until the flashing starts (holdPort).
      releasePort = await holdPort(port).catch(() => null);
      if (releasePort) emit("build", `${port} is held for this upload while the firmware compiles.\n`);
    }
    let fw;
    const where =
      method === "usb"
        ? port
        : method === "mqtt"
          ? "mqtt:" + target.deviceId
          : "lan:" + target.ip;
    const progressBar = buildProgress("upload", settings, method);
    let resources;
    try {
      // A build that fails (core install, compiler, build folder) never reached the
      // port: say so (the upload window then does not blame the port).
      fw = await compile(flow, settings, progressBar).catch((e) => {
        throw e.stage || e.status ? e : Object.assign(e, { stage: "compile" });
      });
      try {
        progressBar.appBytes = fs.statSync(fw.bin).size;
      } catch {}
      // Before anything is sent: does the build fit the chip? (lib/resources.js) Over
      // USB with the module's real PSRAM, as esptool measured it.
      resources = checkResources(fw, flow, settings, pre || {});
      emit(
        "build",
        `Resources (checked before uploading):\n${resourceLines(resources).map((l) => "  " + l).join("\n")}\n`,
      );
      if (!resources.ok)
        throw Object.assign(
          Error(
            `Not uploaded, the board keeps its program: ${resources.items
              .filter((i) => i.level === "fail")
              .map((i) => `${i.name}: ${i.text}`)
              .join("; ")}`,
          ),
          { stage: "resources", resources },
        );
      job.check(); // the last moment at which the board keeps its program
      if (method === "usb") {
        await releasePort?.(); // the uploader opens it now
        emit("build", `Uploading to ${port}…\n`);
        let output;
        try {
          output = await cli(
            [
              "upload",
              "--fqbn",
              fw.fqbn,
              "--port",
              port,
              "--input-dir",
              path.join(fw.root, "out"),
              fw.dir,
            ],
            { onLine: (l) => progressBar.uploadLine(l) },
          );
        } catch (e) {
          if (e.stage === "stopped") throw stoppedError(HALF);
          throw Object.assign(
            Error(
              withPortHint(uploadFailure(e.message, port, boards[settings.board]?.family, boards[settings.board]) || e.message, port),
            ),
            { stage: "upload" },
          );
        }
        // ESP8266's upload.py exits 0 even when esptool fails, so read the output.
        const failure = uploadFailure(output, port, boards[settings.board]?.family, boards[settings.board]);
        if (failure)
          throw Object.assign(Error(withPortHint(failure, port)), {
            stage: "upload",
          });
      } else {
        const image = fs.readFileSync(fw.bin);
        const keys = ota.projectKeys(store);
        let shown = -1;
        const progress = (done, total) => {
          const pct = Math.floor((100 * done) / total);
          progressBar.remote(pct);
          if (pct !== shown && (pct % 5 === 0 || pct === 100)) {
            shown = pct;
            emit("ota", `Remote update ${pct} %`, { pct, done, total });
          }
        };
        if (method === "mqtt") {
          emit(
            "build",
            `Sending ${image.length} bytes to ${target.deviceId} through ${req.body.broker.url} (encrypted)…\n`,
          );
          let r;
          try {
            r = await ota.overMqtt({
              broker: req.body.broker,
              deviceId: target.deviceId,
              image,
              keys,
              onProgress: progress,
              signal: job.signal,
            });
          } catch (e) {
            if (e.stage === "stopped" || !/did not answer the update request/.test(e.message)) throw e;
            // Find out why instead of guessing: ping, stored status, USB.
            emit("build", `${target.deviceId} did not answer; checking why…\n`);
            const port = /^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/.test(
              settings.serialPort || "",
            )
              ? settings.serialPort
              : null;
            if (port) await serialMonitor.disconnect().catch(() => {});
            throw Error(
              "Remote update not started. " +
                (await diagnoseRemote({
                  broker: req.body.broker,
                  deviceId: target.deviceId,
                  serialPort: port,
                  family: boards[settings.board].family,
                })),
            );
          }
          emit(
            "build",
            `Transferred in ${r.seconds.toFixed(1)} s; the board is restarting…\n`,
          );
        } else {
          emit("build", `Uploading to ${target.ip} over the LAN…\n`);
          await ota.overLan({
            ip: target.ip,
            family: boards[settings.board].family,
            bin: fw.bin,
            password: keys.lan,
            signal: job.signal,
            onOutput: (text) => {
              const m = /(\d+)%/.exec(text);
              if (m) progress(Number(m[1]), 100);
            },
          });
        }
        // Confirm the new build is running (needs the broker; LAN-only setups may skip).
        if (req.body.broker?.url && fw.features.net) {
          const id = settings.deviceId || target.deviceId;
          if (id) {
            const check = await verifyBoard({
              deviceId: id,
              build: fw.build,
              broker: req.body.broker,
              limits: { ping: 60000 },
            });
            const step = check.steps.at(-1);
            if (!check.ok)
              throw Error(
                `Upload finished, but the new build was not confirmed: ${step.detail}`,
              );
            emit("verify", `✓ ${id} runs build ${fw.build}`, {
              payload: step.detail,
            });
          }
        }
      }
      store.addDeployment({
        flowId: req.body.flow?.id || null,
        flowName: String(req.body.flow?.name || "flow").slice(0, 100),
        action: "upload",
        board: settings.board,
        port: where,
        build: fw.build,
        ok: true,
        size: fw.size,
      });
      progressBar.finish(true);
      if (method === "usb") notePortChip(port, { board: settings.board, build: fw.build }, await serialMonitor.list());
      return {
        ok: true,
        method,
        port: method === "usb" ? port : null,
        build: fw.build,
        size: fw.size,
        resources,
        // The board version used instead of the Device panel's (its module's flash).
        board: boardSwitched,
        warnings: fw.warnings,
        features: fw.features,
      };
    } catch (e) {
      store.addDeployment({
        flowId: req.body.flow?.id || null,
        flowName: String(req.body.flow?.name || "flow").slice(0, 100),
        action: "upload",
        board: settings.board || "-",
        port: where,
        build: fw?.build || "-",
        ok: false,
        size: fw?.size,
        message: String(e.message).slice(-500),
      });
      progressBar.finish(false, e.stage === "stopped");
      throw e;
    }
    } finally {
      await releasePort?.(); // a failed compile: the port is free again
      portJobs.delete(jobPort);
      portJobs.delete(port);
    }
  }),
);
app.use("/api", (req, res) =>
  res.status(404).json({
    error: `Unknown API endpoint: ${req.method} ${req.originalUrl}. Check that the backend and app files are up to date.`,
  }),
);
app.use((err, req, res, next) =>
  err.stage
    ? res
        .status(err.status || 400)
        .json({
          error: err.message,
          stage: err.stage,
          lan: err.lan,
          chip: err.chip,
          fits: err.fits,
          resources: err.resources,
        })
    : res.status(err.status || 400).json({
        error:
          err.type === "entity.too.large"
            ? `Too large for Microflow: ${(err.length / 1e6).toFixed(1)} MB, the limit is ${(err.limit / 1e6).toFixed(1)} MB.`
            : err.message,
      }),
);
const stop = () => {
  runtime.stop();
  panelHub.stop();
  phoneHub.stop();
  pcBroker.stop().catch(() => {});
};
if (require.main === module) {
  if (store.getSettings()[PC_BROKER] === "on") pcBroker.start().catch((e) => console.error("MQTT broker: " + e.message));
  const port = Number(process.env.PORT) || 3500;
  app.listen(port, "127.0.0.1", () =>
    console.log(`Microflow → http://127.0.0.1:${port}`),
  );
}
module.exports = {
  app,
  db,
  store,
  runtime,
  panelHub,
  phoneHub,
  pcBroker,
  matches,
  stop,
  withPortHint,
  checkPort,
};
