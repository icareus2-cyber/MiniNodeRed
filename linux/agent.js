#!/usr/bin/env node
// Microflow runtime for a Linux board (Luckfox Pico Ultra W). It runs the same flow
// engine as the IDE's PC simulator (lib/runtime.js), with the pins on the board's
// real GPIO / ADC / PWM through Linux sysfs. Installed by tools/luckfox-setup.js as
// the "microflow" systemd service (root: only root may use the pins on this image).
//
// The IDE deploys a flow by writing deploy.json next to this file over SSH; the
// runtime sees the change and restarts the flow. Port 1880 serves the status
// (GET /mf), recent events (GET /mf/log), the test terminal (POST /terminal) and
// the flow's web API (GET /api, GET/POST /api/<name>), as the ESP32 boards do.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");

const LIB = fs.existsSync(path.join(__dirname, "lib", "runtime.js"))
  ? path.join(__dirname, "lib")
  : path.join(__dirname, "..", "lib");
const { FlowRuntime } = require(path.join(LIB, "runtime"));
const { pinsOf } = require(path.join(LIB, "nodes"));
const { boards } = require(path.join(LIB, "boards"));
const { SIZES } = require(path.join(LIB, "camerafw"));

const BOARD = "luckfox-pico-ultra-w";
const PERIOD_NS = 1000000; // PWM period: 1 kHz, as analogWrite on the ESP32
const POLL_MS = 10; // input pins (GPIO input nodes) are read this often

// The board's pins through sysfs. root: where /sys is (tests use a fake folder).
class LinuxPins {
  constructor({ root = "/", board = boards[BOARD], iio = "iio:device0" } = {}) {
    this.root = root;
    this.iio = iio; // the ADC's folder in /sys/bus/iio/devices
    this.board = board;
    this.open = new Map(); // pin → "in" | "out" | "pwm"
  }
  p(...parts) {
    return path.join(this.root, "sys", ...parts);
  }
  write(file, value) {
    fs.writeFileSync(file, String(value));
  }
  gpio(pin, dir) {
    const dirFile = this.p("class", "gpio", `gpio${pin}`, "direction");
    if (!fs.existsSync(dirFile)) {
      try {
        this.write(this.p("class", "gpio", "export"), pin);
      } catch (e) {
        if (!fs.existsSync(dirFile))
          throw Error(
            e.code === "EBUSY"
              ? `GPIO ${pin} is in use by the board's Linux (a driver holds it${this.board.notes?.[pin] ? ": " + this.board.notes[pin] : ""}): choose another pin, or free it in luckfox-config.`
              : `GPIO ${pin} cannot be used (${e.code || e.message})${this.board.gpio.includes(pin) ? "" : ": it is not a header pin of this board"}.`,
          );
      }
    }
    this.write(dirFile, dir === "out" ? "low" : "in");
    this.open.set(pin, dir);
  }
  pwm(pin) {
    const chip = this.board.pwmChip?.[pin];
    if (chip === undefined) throw Error(`GPIO ${pin} has no PWM on this board.`);
    const base = this.p("class", "pwm", `pwmchip${chip}`);
    if (!fs.existsSync(base))
      throw Error(`PWM on GPIO ${pin} is off: turn on PWM${chip} in luckfox-config (sudo luckfox-config → Advanced → PWM), then restart the board.`);
    const ch = path.join(base, "pwm0");
    if (!fs.existsSync(ch)) this.write(path.join(base, "export"), 0);
    this.write(path.join(ch, "period"), PERIOD_NS);
    this.write(path.join(ch, "duty_cycle"), 0);
    this.write(path.join(ch, "enable"), 1);
    this.open.set(pin, "pwm");
  }
  setup(pin, use) {
    if (use === "adc") {
      if (!this.board.adc.includes(pin)) throw Error(`GPIO ${pin} is not an ADC input (use 144 or 145).`);
      return;
    }
    if (use === "pwm") return this.pwm(pin);
    this.gpio(pin, use === "out" ? "out" : "in");
  }
  read(pin) {
    const adc = this.board.adc.indexOf(pin);
    if (adc >= 0)
      return Number(fs.readFileSync(this.p("bus", "iio", "devices", this.iio, `in_voltage${adc}_raw`), "utf8").trim());
    return Number(fs.readFileSync(this.p("class", "gpio", `gpio${pin}`, "value"), "utf8").trim()) ? 1 : 0;
  }
  set(pin, value) {
    if (this.open.get(pin) === "pwm") {
      const chip = this.board.pwmChip[pin];
      const duty = Math.round((Math.max(0, Math.min(255, value)) / 255) * PERIOD_NS);
      return this.write(this.p("class", "pwm", `pwmchip${chip}`, "pwm0", "duty_cycle"), duty);
    }
    this.write(this.p("class", "gpio", `gpio${pin}`, "value"), value ? 1 : 0);
  }
  // Leaves the pins as inputs (outputs off) when a flow stops.
  release() {
    for (const [pin, use] of this.open)
      try {
        if (use === "pwm") this.write(this.p("class", "pwm", `pwmchip${this.board.pwmChip[pin]}`, "pwm0", "enable"), 0);
        else this.write(this.p("class", "gpio", `gpio${pin}`, "direction"), "in");
      } catch {}
    this.open.clear();
  }
}

// ── The camera ─────────────────────────────────────────────────────
// Luckfox's Ubuntu image has the CSI camera drivers (MIS5001, SC3336) but not Luckfox's
// camera program (rkipc). Remote Installer's camera server, ri-cam (Luckfox > Camera >
// Start camera, or Start camera at boot), reads the camera and serves JPEG pictures on
// port 8080: the Camera node takes its pictures from there. ?width= asks for the node's
// size (newer ri-cam makes small pictures much faster; older ones send full size).
const CAMERA_URL = process.env.MF_CAMERA_URL || "http://127.0.0.1:8080/snapshot.jpg";
// Width × height from a JPEG's frame header (SOF0–SOF2), or null.
function jpegSize(buf) {
  if (!buf || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buf.length; ) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
class BoardCamera {
  constructor({ url = CAMERA_URL, fetch: get = globalThis.fetch, timeout = 10000 } = {}) {
    this.url = url;
    this.get = get;
    this.timeout = timeout;
  }
  // One picture: { data (JPEG), width, height, ms }. Throws with what to do.
  async grab(width) {
    const started = Date.now();
    let res;
    try {
      res = await this.get(`${this.url}${width ? `?width=${width}` : ""}`, { signal: AbortSignal.timeout(this.timeout) });
    } catch (e) {
      throw Error(
        e.name === "TimeoutError"
          ? `the camera server did not answer within ${this.timeout / 1000} s`
          : "no camera server on the board (in Remote Installer: Luckfox > Camera > Start camera at boot)",
      );
    }
    if (!res.ok) throw Error(`the camera server answered ${res.status}: ${(await res.text()).trim().slice(0, 120)}`);
    const data = Buffer.from(await res.arrayBuffer());
    const size = jpegSize(data);
    if (!size) throw Error("the camera server sent something that is not a JPEG picture");
    return { data, ...size, ms: Date.now() - started };
  }
}

// The flow runtime with real pins: nodes whose I/O is "Real pin" use the board;
// "Simulated" ones keep the simulator's virtual pins (set from the IDE's terminal).
class BoardRuntime extends FlowRuntime {
  constructor(emit, { hw = new LinuxPins(), camera = new BoardCamera(), ...options } = {}) {
    super(emit, options);
    this.hw = hw;
    this.real = new Map(); // pin → use
    this.poll = null;
    // Camera node pictures, served by main() at /camera/<node id>.jpg: the real camera's
    // (photos), or the simulated test picture (stills) while there is no camera server.
    this.stillBase = "/camera/";
    this.camera = camera;
    this.photos = new Map(); // Camera node id → { data, width, height, ms, at, shot }
    this.cam = null; // { source: "real" | "simulated", error, busy, skipped, last }
  }
  start(opts) {
    this.photos.clear();
    this.cam = null;
    const r = super.start(opts);
    if (this.flow.nodes.some((n) => n.type === "camera"))
      this.cam = { source: "checking", error: null, busy: false, skipped: 0, last: null };
    try {
      this.openPins();
    } catch (e) {
      this.stop("Runtime stopped");
      throw e;
    }
    return r;
  }
  stop(message) {
    clearInterval(this.poll);
    this.poll = null;
    this.hw?.release();
    this.real?.clear();
    super.stop(message);
  }
  openPins() {
    for (const n of this.flow.nodes) {
      if (n.config?.io === "sim") continue;
      for (const { pin, use } of pinsOf(n)) {
        if (!["in", "out", "pwm", "adc"].includes(use)) continue;
        const had = this.real.get(pin);
        if (had && had !== use && !(had === "in" && use === "in"))
          throw Error(`GPIO ${pin} is used as ${had} and as ${use}.`);
        this.real.set(pin, use);
        this.pins.delete(pin); // a real pin: no virtual value
      }
    }
    for (const [pin, use] of this.real) this.hw.setup(pin, use);
    // GPIO input (change) nodes: watch their pins.
    const watched = this.flow.nodes.filter((n) => n.type === "gpio-watch" && this.real.get(n.config.pin) === "in");
    if (!watched.length) return;
    const last = new Map(watched.map((n) => [n.config.pin, this.hw.read(n.config.pin)]));
    const since = new Map();
    this.poll = setInterval(() => {
      for (const n of watched) {
        const pin = n.config.pin;
        let level;
        try {
          level = this.hw.read(pin);
        } catch {
          continue;
        }
        if (level === last.get(pin)) {
          since.delete(n.id);
          continue;
        }
        // Debounce: the new level must hold for the node's debounce time.
        if (!since.has(n.id)) since.set(n.id, Date.now());
        if (Date.now() - since.get(n.id) < (Number(n.config.debounce) || 0)) continue;
        since.delete(n.id);
        last.set(pin, level);
        this.emit("gpio", `GPIO ${pin} = ${level}`, { pin, value: level });
        this.run(n.id, String(level));
      }
    }, POLL_MS);
  }
  readPin(pin) {
    if (this.real?.has(pin)) return this.hw.read(pin);
    // An ADC input the flow does not use (e.g. the terminal's "adc 144"): reading
    // it changes nothing on the board.
    if (!this.pins.has(pin) && this.hw.board.adc.includes(pin))
      try {
        return this.hw.read(pin);
      } catch {}
    return super.readPin(pin);
  }
  writePin(pin, value) {
    if (this.real?.has(pin)) {
      try {
        this.hw.set(pin, value);
      } catch (e) {
        this.emit("warning", `GPIO ${pin}: ${e.message}`);
      }
      this.emit("gpio", `GPIO ${pin} = ${value}`, { pin, value });
      return;
    }
    super.writePin(pin, value);
  }
  // Camera nodes: each picture the node takes also asks the camera server for a real
  // one. Its address ends in .jpg; until the real picture arrives (or without a camera
  // server) the same address serves the simulated test picture.
  context(n) {
    const ctx = super.context(n);
    if (n.type !== "camera" || !this.cam) return ctx;
    const still = ctx.still;
    ctx.still = (buffer, shot) => {
      const url = still(buffer, shot);
      this.takePhoto(n, shot);
      return url.replace(/\.png\?/, ".jpg?");
    };
    return ctx;
  }
  takePhoto(n, shot) {
    const cam = this.cam;
    // One picture at a time: a shot while the last is still being made is left out.
    if (cam.busy) return void cam.skipped++;
    cam.busy = true;
    const flow = this.flow;
    const width = (SIZES[n.config?.size] || [0])[0];
    this.camera
      .grab(width)
      .then((p) => {
        if (this.flow !== flow) return; // the flow was replaced meanwhile
        this.photos.set(n.id, { ...p, at: new Date().toISOString(), shot });
        if (cam.source !== "real")
          this.emit("status", `${n.label || "Camera"}: real camera, ${p.width} × ${p.height} pictures (${p.ms} ms each)`);
        Object.assign(cam, { source: "real", error: null, last: { width: p.width, height: p.height, ms: p.ms, shot } });
      })
      .catch((e) => {
        if (this.flow !== flow) return;
        if (cam.error !== e.message)
          this.emit("warning", `${n.label || "Camera"}: simulated pictures, ${e.message}`);
        this.photos.delete(n.id);
        Object.assign(cam, { source: "simulated", error: e.message });
      })
      .finally(() => (cam.busy = false));
  }
  // The latest picture of a Camera node: { type, data } (real JPEG, else the test PNG).
  picture(id) {
    const photo = this.photos.get(id);
    if (photo) return { type: "image/jpeg", data: photo.data };
    const still = this.stills.get(id);
    return still ? { type: "image/png", data: still } : null;
  }
  status() {
    const { busy, ...camera } = this.cam || {};
    return { ...super.status(), real: Object.fromEntries(this.real), ...(this.cam ? { camera } : {}) };
  }
  command(line) {
    const words = String(line).trim().split(/\s+/);
    if (/^status$/i.test(words[0] || ""))
      return `id ${this.deviceId} · ${os.hostname()} · Linux ${os.release()} · up ${Math.round(os.uptime() / 60)} min`;
    if (/^wifi$/i.test(words[0] || ""))
      return Object.entries(os.networkInterfaces())
        .flatMap(([k, v]) => v.filter((a) => a.family === "IPv4" && !a.internal).map((a) => `${k} ${a.address}`))
        .join(" · ");
    if (/^reboot$/i.test(words[0] || "")) return "reboot: restart from SSH (sudo reboot)";
    return super.command(line);
  }
}

// ── The service ───────────────────────────────────────────────────
function main() {
  const dir = __dirname;
  const deployFile = path.join(dir, "deploy.json");
  const port = Number(process.env.MF_PORT) || 1880;
  const log = [];
  const started = Date.now();
  let deployed = null,
    problem = null;
  const emit = (kind, message, extra = {}) => {
    if (kind === "trace") return; // too many to keep; /mf shows the pins
    const line = { time: new Date().toISOString(), kind, message: String(message), ...extra };
    log.push(line);
    if (log.length > 200) log.shift();
    if (kind !== "gpio") console.log(`[${kind}] ${message}`);
  };
  const runtime = new BoardRuntime(emit);
  const load = () => {
    let d;
    try {
      d = JSON.parse(fs.readFileSync(deployFile, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") emit("error", `deploy.json: ${e.message}`);
      return;
    }
    if (d.at && d.at === deployed?.at) return;
    deployed = { name: d.name || "flow", at: d.at || new Date().toISOString(), deviceId: d.deviceId };
    try {
      const broker = d.broker?.url ? d.broker : null;
      runtime.start({ flow: d.flow, broker, mode: "host", deviceId: d.deviceId || os.hostname().replace(/[^A-Za-z0-9_-]/g, "") || "luckfox", offline: !broker });
      problem = null;
      emit("status", `Running "${deployed.name}" with real pins`);
    } catch (e) {
      problem = e.message;
      emit("error", `Flow not started: ${e.message}`);
    }
  };
  load();
  fs.watchFile(deployFile, { interval: 500 }, load);
  // The IDE copied a newer runtime: exit, and systemd starts the new one.
  const versionFile = path.join(dir, "VERSION");
  const version = () => (fs.existsSync(versionFile) ? fs.readFileSync(versionFile, "utf8").trim() : "");
  const mine = version();
  fs.watchFile(versionFile, { interval: 1000 }, () => {
    if (version() && version() !== mine) {
      console.log("New runtime copied: restarting");
      runtime.stop("Runtime stopped");
      process.exit(0);
    }
  });

  const json = (res, code, body) => {
    res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const body = (req) =>
    new Promise((ok, fail) => {
      let s = "";
      req.on("data", (c) => {
        s += c;
        if (s.length > 65536) req.destroy();
      });
      req.on("end", () => ok(s));
      req.on("error", fail);
    });
  http
    .createServer(async (req, res) => {
      const url = new URL(req.url, "http://x");
      try {
        if (req.method === "GET" && url.pathname === "/mf")
          return json(res, 200, {
            board: BOARD,
            runtime: "linux",
            host: os.hostname(),
            node: process.version,
            version: mine,
            uptime: Math.round((Date.now() - started) / 1000),
            flow: deployed,
            problem,
            mem: { free: os.freemem(), total: os.totalmem() },
            load: os.loadavg(),
            ...runtime.status(),
          });
        if (req.method === "GET" && url.pathname === "/mf/log") return json(res, 200, log);
        if (req.method === "POST" && url.pathname === "/terminal") {
          if (!runtime.flow) return json(res, 200, { reply: problem ? `no flow running: ${problem}` : "no flow deployed" });
          return json(res, 200, { reply: runtime.command(await body(req)) });
        }
        if (url.pathname === "/api" && req.method === "GET") return json(res, 200, runtime.webAll());
        const m = /^\/api\/([A-Za-z0-9_-]{1,40})$/.exec(url.pathname);
        if (m) {
          const out = req.method === "POST" ? runtime.webPost(m[1], await body(req)) : runtime.webGet(m[1]);
          return out === null ? json(res, 404, { error: "no such value" }) : json(res, 200, out);
        }
        // A Camera node's latest picture (as /camera/<node id>.jpg on the ESP32-S3): the
        // real camera's JPEG, or the simulated PNG while there is no camera server.
        const cam = /^\/camera\/([A-Za-z0-9_-]{1,40})\.(png|jpg)$/.exec(url.pathname);
        if (req.method === "GET" && cam) {
          const picture = runtime.picture(cam[1]);
          if (!picture) return json(res, 404, { error: "no picture yet" });
          res.writeHead(200, { "content-type": picture.type, "cache-control": "no-store", "access-control-allow-origin": "*" });
          return res.end(picture.data);
        }
        // Web page nodes, at their own address (as on the ESP32 boards).
        if (req.method === "GET" && runtime.flow) {
          const page = runtime.flow.nodes.find((n) => n.type === "web-page" && n.config.path === url.pathname);
          if (page) {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            return res.end(page.config.html);
          }
        }
        if (req.method === "GET" && url.pathname === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(`<!doctype html><meta charset="utf-8"><title>Microflow · ${os.hostname()}</title><body style="font:16px system-ui;margin:20px"><h1>Microflow on ${os.hostname()}</h1><p>${deployed ? `Running “${String(deployed.name).replace(/[<&>]/g, "")}”` : "No flow deployed yet"}.</p><p><a href="/mf">Status</a> · <a href="/mf/log">Log</a> · <a href="/api">Values (/api)</a></p>`);
        }
        json(res, 404, { error: "not found" });
      } catch (e) {
        json(res, 500, { error: e.message });
      }
    })
    .listen(port, () => console.log(`Microflow runtime on port ${port}`));
  const quit = () => {
    runtime.stop("Runtime stopped");
    process.exit(0);
  };
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
}

if (require.main === module) main();
module.exports = { LinuxPins, BoardRuntime, BoardCamera, jpegSize };
