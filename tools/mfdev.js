#!/usr/bin/env node
// Microflow dev tool: drives boards built in debug with dev mode (lib/devfw.js) from
// the command line, for self-testing and debugging by a developer or an AI agent.
// Every command prints JSON on stdout and exits 1 when a check fails, so scripts and
// agents can act on the result. Targets: serial ports (COM3, /dev/ttyACM0) or a
// board's web server (http://192.168.4.1, flows with Web nodes), several at once.
//
//   node tools/mfdev.js ports
//   node tools/mfdev.js check COM3[,COM7,http://192.168.1.50]   status + self-test + crash, all boards
//   node tools/mfdev.js cmd COM3 dev tasks                      any test terminal command
//   node tools/mfdev.js crash COM3 [--elf file.elf]             last crash, as source lines
//   node tools/mfdev.js trace COM3                              the values the nodes received
//   node tools/mfdev.js watch COM3 [--seconds 30] [--elf …]     serial log; panics decoded
//   node tools/mfdev.js decode --elf file.elf 0x42001234 …      addresses → source lines
//   node tools/mfdev.js camtest COM3 [--pictures 3]             picture speed: camera, WiFi, upload, PC download
//
// Close Microflow's serial monitor for the port first (one program per port).
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const ROOT = path.join(__dirname, "..");
const BAUD = 115200;

// The PC downloads a picture from the board n times: bytes, time, and failures.
async function timeDownloads(url, n, ms = 20000) {
  const runs = [];
  for (let k = 0; k < n; k++) {
    const start = Date.now();
    try {
      const r = await fetch(`${url}?t=${start}`, { signal: AbortSignal.timeout(ms) });
      const bytes = (await r.arrayBuffer()).byteLength;
      runs.push({ ok: r.ok, bytes, ms: Date.now() - start });
    } catch (e) {
      runs.push({ ok: false, ms: Date.now() - start, error: e.name === "TimeoutError" ? `no picture in ${ms / 1000} s` : e.message });
    }
  }
  const good = runs.filter((x) => x.ok);
  const avg = good.length ? Math.round(good.reduce((a, x) => a + x.ms, 0) / good.length) : null;
  const kbs = good.length ? Math.round(good.reduce((a, x) => a + x.bytes, 0) / 1024 / (good.reduce((a, x) => a + x.ms, 0) / 1000)) : null;
  return { url, got: `${good.length} of ${n}`, avgMs: avg, kbPerS: kbs, runs };
}
// ── Arguments ──
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) (opts[k] = next), i++;
      else opts[k] = true;
    } else opts._.push(a);
  }
  return opts;
}

// ── Port kinds ──
// 303a:1001 is the ESP32-S3's own USB-Serial-JTAG: serial and a JTAG debugger
// (OpenOCD + GDB) on one cable. Other 303a ports are TinyUSB CDC (DTR must stay on).
function portKind(p) {
  const vid = parseInt(p.vendorId || "", 16);
  const pid = parseInt(p.productId || "", 16);
  if (vid === 0x303a && pid === 0x1001) return "usb-serial-jtag";
  if (vid === 0x303a) return "native-usb";
  if (vid === 0x1a86) return "ch340";
  if (vid === 0x10c4) return "cp210x";
  if (vid === 0x0403) return "ftdi";
  return vid ? "usb" : "other";
}

// ── A target: serial port or the board's web server ──
class SerialTarget {
  constructor(name, { Port, list } = {}) {
    this.name = name;
    this.Port = Port || require("serialport").SerialPort;
    this.list = list || (() => this.Port.list());
    this.buf = "";
    this.lines = [];
    this.waiters = [];
  }
  async open() {
    const ports = await this.list();
    const info = ports.find((p) => p.path.toLowerCase() === this.name.toLowerCase());
    if (!info) throw Error(`${this.name} not found. Ports: ${ports.map((p) => p.path).join(", ") || "none"}`);
    this.kind = portKind(info);
    const port = new this.Port({ path: info.path, baudRate: BAUD, autoOpen: false, hupcl: false });
    await new Promise((resolve, reject) =>
      port.open((e) => (e ? reject(Error(`Cannot open ${this.name}: ${e.message}. Close Microflow's serial monitor (Disconnect) or other programs using it.`)) : resolve())),
    );
    // As Microflow's monitor: the running state of the auto-reset circuit, so opening
    // the port does not reset the board; TinyUSB ports need DTR on.
    const native = this.kind === "native-usb";
    await new Promise((r) => (port.set ? port.set(native ? { dtr: true, rts: false } : { dtr: false, rts: false }, () => r()) : r()));
    const decoder = new (require("node:string_decoder").StringDecoder)("utf8"); // a character may arrive in two parts
    port.on("data", (d) => this.feed(decoder.write(d)));
    // Node 26 on Windows: an idle event loop leaves serial data waiting until the next
    // event. A timer keeps it awake while the port is open.
    this.awake = setInterval(() => {}, 20);
    this.awake.unref?.();
    this.port = port;
  }
  feed(text) {
    this.buf += text;
    let k;
    while ((k = this.buf.search(/\r?\n/)) >= 0) {
      const line = this.buf.slice(0, k);
      this.buf = this.buf.slice(k + (this.buf[k] === "\r" ? 2 : 1));
      this.lines.push({ t: Date.now(), line });
      if (this.lines.length > 5000) this.lines.shift();
      for (const w of [...this.waiters]) w(line);
    }
  }
  write(text) {
    return new Promise((resolve, reject) => this.port.write(text, (e) => (e ? reject(e) : this.port.drain(() => resolve()))));
  }
  // Waits for a line that pick() accepts; returns pick's value, or null on timeout.
  waitFor(pick, ms) {
    return new Promise((resolve) => {
      const done = (v) => {
        clearTimeout(timer);
        this.waiters = this.waiters.filter((w) => w !== on);
        resolve(v);
      };
      const on = (line) => {
        const v = pick(line);
        if (v !== undefined && v !== null) done(v);
      };
      const timer = setTimeout(() => done(null), ms);
      this.waiters.push(on);
    });
  }
  // The board's status ("mf?": MF:{"build":…}), retried while it starts.
  async status(ms = 8000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const wait = this.waitFor((l) => {
        const m = /^MF:(\{.*"build".*\})\s*$/.exec(l);
        if (!m) return null;
        try { return JSON.parse(m[1]); } catch { return null; }
      }, 1200);
      await this.write("mf?\n");
      const s = await wait;
      if (s) return s;
    }
    return null;
  }
  // Sends a test terminal command; the reply is the "» " lines that follow.
  // One listener takes every reply line: several often arrive in the same chunk (help,
  // wifi scan, camtest), and a listener added after the first line would miss the rest.
  async command(text, ms = 6000) {
    const reply = [];
    let last = 0;
    let wake = null;
    const on = (l) => {
      if (!l.startsWith("» ")) return;
      reply.push(l.slice(2));
      last = Date.now();
      wake?.();
    };
    this.waiters.push(on);
    try {
      await this.write(text + "\n");
      const end = Date.now() + ms;
      // Up to ms for the first line, then until 250 ms pass without another.
      for (;;) {
        const wait = reply.length ? last + 250 - Date.now() : end - Date.now();
        if (wait <= 0) break;
        let timer;
        await new Promise((r) => {
          wake = r;
          timer = setTimeout(r, wait);
        });
        clearTimeout(timer); // woken by a line: no timer left to keep the process up
        wake = null;
      }
    } finally {
      this.waiters = this.waiters.filter((w) => w !== on);
    }
    return reply.length ? reply.join("\n") : null;
  }
  async close() {
    clearInterval(this.awake);
    if (this.port?.isOpen) await new Promise((r) => this.port.close(() => r()));
  }
}
class WebTarget {
  constructor(url) {
    this.name = url;
    this.base = url.replace(/\/+$/, "");
    this.kind = "lan";
    this.lines = [];
  }
  async open() {}
  async status() {
    try {
      const r = await fetch(this.base + "/mf", { signal: AbortSignal.timeout(5000) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }
  async command(text) {
    try {
      const r = await fetch(this.base + "/terminal", { method: "POST", body: text, signal: AbortSignal.timeout(8000) });
      return r.ok ? await r.text() : null;
    } catch { return null; }
  }
  async close() {}
}
const targetFor = (name, deps) => (/^https?:\/\//i.test(name) ? new WebTarget(name) : new SerialTarget(name, deps));
const json = (text) => {
  try { return JSON.parse(text); } catch { return null; }
};

// ── ELF and addr2line ──
function arduinoDirs() {
  const home = os.homedir();
  return [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Arduino15"),
    path.join(home, ".arduino15"),
    path.join(home, "Library", "Arduino15"),
  ].filter(Boolean);
}
function findAddr2line() {
  const exe = process.platform === "win32" ? ".exe" : "";
  for (const dir of arduinoDirs()) {
    const tools = path.join(dir, "packages", "esp32", "tools", "esp-x32");
    if (!fs.existsSync(tools)) continue;
    for (const v of fs.readdirSync(tools).sort().reverse())
      for (const name of ["xtensa-esp32s3-elf-addr2line", "xtensa-esp-elf-addr2line"]) {
        const p = path.join(tools, v, "bin", name + exe);
        if (fs.existsSync(p)) return p;
      }
  }
  return null;
}
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// The ELF Microflow compiled for a board: builds/<board>/out/microflow.ino.elf.
// match: the board's own ELF SHA-256 (dev info / dev crash) agrees with the file.
function findElf({ elf, board, sha }) {
  const file = elf || (board && path.join(ROOT, "builds", board, "out", "microflow.ino.elf"));
  if (!file || !fs.existsSync(file)) return { file: null, match: false, note: board ? `no ELF in builds/${board}/out: upload the flow from Microflow first, or pass --elf` : "pass --elf <file>" };
  const have = sha256(file);
  const match = sha ? have.startsWith(String(sha).toLowerCase()) : null;
  return {
    file,
    match,
    note: match === false ? "this ELF is not the program that ran (rebuilt since?): source lines may be wrong" : undefined,
  };
}
function decode(elf, addrs, tool = findAddr2line()) {
  if (!tool) return { error: "addr2line not found (install the esp32 core in Arduino CLI)" };
  const list = addrs.filter((a) => /^0x[0-9a-f]+$/i.test(a) && !/^0x0+$/i.test(a));
  if (!list.length) return { frames: [] };
  const r = spawnSync(tool, ["-pfiaC", "-e", elf, ...list], { encoding: "utf8" });
  if (r.status !== 0) return { error: (r.stderr || "addr2line failed").trim() };
  // "0x42001234: loop() at C:/…/microflow.ino:123" (inlined frames: " (inlined by) …").
  const frames = r.stdout.split(/\r?\n/).filter(Boolean).map((l) => {
    const m = /^(0x[0-9a-f]+): (.*?) at (.*?):(\d+|\?)/i.exec(l);
    return m ? { addr: m[1], fn: m[2], file: m[3], line: m[4] === "?" ? null : +m[4] } : { text: l.trim() };
  });
  return { frames };
}
// Addresses in an ESP32 panic print: "PC      : 0x4200…" and "Backtrace: 0xPC:0xSP …".
function panicAddrs(lines) {
  const out = [];
  for (const l of lines) {
    const pc = /^PC\s*:\s*(0x[0-9a-f]{8})/i.exec(l);
    if (pc) out.push(pc[1]);
    if (/^Backtrace:/i.test(l)) for (const m of l.matchAll(/(0x[0-9a-f]{8}):0x[0-9a-f]{8}/gi)) out.push(m[1]);
  }
  return [...new Set(out)];
}

// ── Commands ──
async function withTarget(name, fn, deps) {
  const t = targetFor(name, deps);
  try {
    await t.open();
    return await fn(t);
  } catch (e) {
    return { target: name, ok: false, error: e.message };
  } finally {
    await t.close();
  }
}
// Status, dev info, self-test and the last crash of one board.
async function checkOne(name, opts = {}, deps) {
  return withTarget(name, async (t) => {
    const status = await t.status();
    if (!status) return { target: name, kind: t.kind, ok: false, error: "no answer to mf?: is a Microflow debug build running, at 115200 baud?" };
    if (!status.dev) return { target: name, kind: t.kind, ok: false, status, error: "this build has no dev mode: build the flow in debug for an ESP32-S3 board with PSRAM (Freenove S3 CAM N8R8 / N16R8)" };
    const info = json(await t.command("dev info"));
    const selftest = json(await t.command("dev selftest", 10000));
    const crash = json(await t.command("dev crash"));
    const result = { target: name, kind: t.kind, ok: !!selftest?.ok, status, info, selftest, crash };
    if (crash?.coredump) result.crashFrames = crashFrames(crash, info, opts);
    if (!selftest) result.error = "dev selftest did not answer";
    return result;
  }, deps);
}
function crashFrames(crash, info, opts) {
  const elf = findElf({ elf: opts.elf, board: info?.board, sha: crash.dumpSha || info?.elfSha });
  if (!elf.file) return { error: elf.note };
  return { elf: elf.file, elfMatch: elf.match, note: elf.note, ...decode(elf.file, [crash.pc, ...(crash.backtrace || [])]) };
}
async function main(argv, out = (o) => console.log(JSON.stringify(o, null, 2)), deps) {
  const opts = parseArgs(argv);
  const [what, target, ...rest] = opts._;
  const targets = String(target || "").split(",").filter(Boolean);
  switch (what) {
    case "ports": {
      const { SerialPort } = require("serialport");
      const ports = await SerialPort.list();
      out({
        ports: ports.map((p) => ({
          path: p.path,
          kind: portKind(p),
          vid: p.vendorId || null,
          pid: p.productId || null,
          name: p.friendlyName || p.manufacturer || null,
          jtag: portKind(p) === "usb-serial-jtag" || undefined,
        })),
        note: "kind usb-serial-jtag: the ESP32-S3's own USB, with its built-in JTAG debugger (OpenOCD / GDB) on the same cable",
      });
      return 0;
    }
    case "check": {
      if (!targets.length) throw Error("check <port>[,<port>…]");
      const results = await Promise.all(targets.map((t) => checkOne(t, opts, deps)));
      const ok = results.every((r) => r.ok);
      out({ ok, boards: results });
      return ok ? 0 : 1;
    }
    case "cmd": {
      if (!targets.length || !rest.length) throw Error("cmd <port>[,<port>…] <command…>");
      const text = rest.join(" ");
      const results = await Promise.all(
        targets.map((name) =>
          withTarget(name, async (t) => {
            const reply = await t.command(text, +opts.timeout || 6000);
            return { target: name, ok: reply !== null, command: text, reply: json(reply) ?? reply };
          }, deps),
        ),
      );
      out(results.length === 1 ? results[0] : { ok: results.every((r) => r.ok), boards: results });
      return results.every((r) => r.ok) ? 0 : 1;
    }
    case "crash": {
      const results = await Promise.all(
        targets.map((name) =>
          withTarget(name, async (t) => {
            const info = json(await t.command("dev info"));
            const crash = json(await t.command("dev crash"));
            if (!crash) return { target: name, ok: false, error: "no answer to dev crash (no dev mode in this build?)" };
            return { target: name, ok: true, crash, frames: crash.coredump ? crashFrames(crash, info, opts) : undefined };
          }, deps),
        ),
      );
      out(results.length === 1 ? results[0] : { boards: results });
      return results.every((r) => r.ok) ? 0 : 1;
    }
    case "trace": {
      const r = await withTarget(targets[0], async (t) => {
        const events = [];
        let after = opts.after ?? 0;
        for (let page = 0; page < 60; page++) {
          const p = json(await t.command(`dev trace ${after}`));
          if (!p || p.error) return { target: targets[0], ok: false, error: p?.error || "no answer to dev trace" };
          events.push(...p.events.map(([seq, ms, node, value]) => ({ seq, ms, node, value })));
          after = p.next;
          if (!p.more) break;
        }
        return { target: targets[0], ok: true, count: events.length, next: after, events };
      }, deps);
      out(r);
      return r.ok ? 0 : 1;
    }
    case "watch": {
      if (/^https?:/i.test(targets[0] || "")) throw Error("watch reads a serial port");
      const seconds = +opts.seconds || 30;
      const r = await withTarget(targets[0], async (t) => {
        const start = Date.now();
        const printed = (l) => process.stderr.write(l + "\n");
        t.waiters.push(printed); // the log on stderr; the JSON summary on stdout
        await new Promise((r) => setTimeout(r, seconds * 1000));
        const lines = t.lines.map((l) => l.line);
        const addrs = panicAddrs(lines);
        const panics = lines.filter((l) => /Guru Meditation|panic|abort\(\)|Backtrace:|Brownout|rst:0x/i.test(l));
        const result = { target: targets[0], ok: !panics.some((l) => /Guru Meditation|abort\(\)|Backtrace:/i.test(l)), seconds, lines: lines.length, panics, startedAt: new Date(start).toISOString() };
        if (addrs.length) {
          const elf = findElf({ elf: opts.elf, board: opts.board });
          result.frames = elf.file ? { elf: elf.file, ...decode(elf.file, addrs) } : { error: elf.note };
        }
        return result;
      }, deps);
      out(r);
      return r.ok ? 0 : 1;
    }
    case "camtest": {
      // The board's own test (camtest: camera, WiFi round trips, upload to the broker),
      // then the PC downloads the picture from the board's web server, as a phone on the
      // same WiFi would (no download when the PC cannot reach the board).
      if (/^https?:/i.test(targets[0] || "")) throw Error("camtest <serial port>");
      const r = await withTarget(targets[0], async (t) => {
        const hello = (await t.command("hello", 6000)) || "";
        const reply = await t.command(`camtest ${+opts.pictures || 3}`, (+opts.timeout || 150) * 1000);
        const result = { target: targets[0], ok: reply !== null && !/^error/.test(reply), board: reply === null ? null : reply.split("\n") };
        if (reply === null) result.error = "no reply: a build without camtest (upload the new firmware), or the test took too long";
        const pic = /Camera picture: (http:\/\/[^\s]+)\.png/.exec(hello);
        if (pic) result.pcDownload = await timeDownloads(pic[1] + ".jpg", +opts.pictures || 3);
        return result;
      }, deps);
      out(r);
      return r.ok ? 0 : 1;
    }
    case "decode": {
      const addrs = [target, ...rest].filter(Boolean);
      if (!opts.elf) throw Error("decode --elf <file> <0xaddr…>");
      out(decode(opts.elf, addrs));
      return 0;
    }
    default:
      out({
        usage: [
          "ports",
          "check <port|http://ip>[,…]",
          "cmd <port>[,…] <command…>   (e.g. dev info | dev heap | dev tasks | dev nodes | dev selftest | gpio read 2 | send <node> <value>)",
          "crash <port>[,…] [--elf file]",
          "trace <port> [--after seq]",
          "watch <port> [--seconds 30] [--elf file | --board id]",
          "decode --elf <file> <0xaddr…>",
          "camtest <port> [--pictures 3] [--timeout 150]",
        ],
      });
      return what ? 1 : 0;
  }
}
module.exports = { main, timeDownloads, parseArgs, portKind, panicAddrs, decode, findElf, findAddr2line, SerialTarget, WebTarget, checkOne };
if (require.main === module)
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
      process.exit(2);
    },
  );
