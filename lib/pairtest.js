// Two boards joined by wires (Board Doctor's Two boards tab, tools/mfpair.js): before a
// test program uses both boards, which pins are wired to which, whether each wire works
// both ways, and how fast a signal can switch on it. Both boards run Board Doctor and
// are on this PC's USB; the board side is in lib/doctorfw.js (doctor one, wave, count).
const { SerialPort } = require("serialport");
const { StringDecoder } = require("node:string_decoder");
const { portKeepsDtr } = require("./usbotg");
const { lineReader, parse, answers, chipFamily } = require("../public/diagnostic/core");

const PORT = /^(COM\d+|\/dev\/[a-zA-Z0-9._/-]+)$/;
// The square waves of the speed test, slowest first.
const STEPS = [1e3, 1e4, 1e5, 1e6, 2e6, 5e6, 1e7, 2e7, 4e7];
const COUNTER_MAX = 1e5; // counting by interrupt (a chip without a pulse counter)
const GATE_MS = 50;
const BATCH = 4; // wires measured at once (the chip's 4 pulse counters)

// ── A board on a USB port ──
// { name, ask(command, ms) → the answer's object, close() }. An "error" answer throws.
async function openBoard(path, { Port = SerialPort } = {}) {
  if (!PORT.test(path)) throw Error(`${path} is not a serial port name such as COM5.`);
  const list = await Port.list();
  const found = list.find((p) => p.path === path);
  if (!found) throw Error(`${path} is not connected. Ports found: ${list.map((p) => p.path).join(", ") || "none"}.`);
  const port = new Port({ path, baudRate: 115200, autoOpen: false, hupcl: false });
  await new Promise((resolve, reject) => port.open((e) => (e ? reject(Error(`Cannot open ${path}: ${e.message}. Close other serial monitors.`)) : resolve())));
  // As the serial monitor (lib/serial.js): the chip's own USB needs DTR on; with a USB
  // bridge, DTR and RTS off is the running state of the auto-reset circuit.
  if (port.set) await new Promise((r) => port.set(portKeepsDtr(found) ? { dtr: true, rts: false } : { dtr: false, rts: false }, () => r()));
  const awake = setInterval(() => {}, 20); // Node on Windows: keeps serial data flowing
  let want = null;
  const decoder = new StringDecoder("utf8");
  const read = lineReader((line) => {
    const reply = want && parse(line);
    if (reply && answers(reply, want.command)) want.done(reply);
    else if (want && /^error: unknown command 'doctor'/.test(line)) want.fail(Error(`${path}: the board runs another program. Install Board Doctor on it.`));
  });
  port.on("data", (d) => read(decoder.write(d)));
  port.on("error", () => {});
  port.on("close", () => want?.fail(Error(`${path} was closed.`)));
  let queue = Promise.resolve();
  function ask(command, ms = 4000) {
    const run = queue.then(
      () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => want?.fail(Error(`${path} did not answer "${command}" within ${ms / 1000} s.`)), ms);
          const end = (fn) => (x) => {
            clearTimeout(timer);
            want = null;
            fn(x);
          };
          want = { command, done: end(resolve), fail: end(reject) };
          port.write(command + "\n", (e) => e && want?.fail(e));
        }),
    );
    queue = run.catch(() => {});
    return run.then((r) => (r.dr === "error" ? Promise.reject(Error(`${path}: ${r.d}`)) : r));
  }
  return {
    name: path,
    usb: found,
    ask,
    close: () =>
      new Promise((r) => {
        clearInterval(awake);
        port.isOpen ? port.close(() => r()) : r();
      }),
  };
}

// "4-4, 5-7" or [[4,4],[5,7]] → [[a, b], …] (A's pin, B's pin).
function parseExpect(x) {
  if (!x) return null;
  const list = Array.isArray(x) ? x : String(x).split(/[\s,;]+/).filter(Boolean).map((w) => w.split(/[-:>=]+/).filter(Boolean));
  const pairs = list.map((p) => p.map(Number));
  if (!pairs.length || pairs.some((p) => p.length !== 2 || !p.every((n) => Number.isInteger(n) && n >= 0 && n < 49)))
    throw Error('Expected wires: pairs of GPIO numbers, A then B, such as "4-4, 5-7".');
  return pairs;
}
const highs = (lv, all, among) => among.filter((p) => lv[all.indexOf(p)] === "1");
const hz = (f) => (f >= 1e6 ? `${+(f / 1e6).toFixed(2)} MHz` : f >= 1e3 ? `${+(f / 1e3).toFixed(1)} kHz` : `${f} Hz`);

// From the wire test's readings to wires and problems. scan: { pins: {a, b}: {all, safe},
// base: {a, b}: lv with nothing driven, ab: {p: {own: lv, far: lv}} (A drives p), ba }.
function wiresOf(scan, expect = null) {
  const { pins, base } = scan;
  const problems = [];
  const side = (x) => x.toUpperCase();
  const held = {};
  for (const s of ["a", "b"]) {
    held[s] = highs(base[s], pins[s].all, pins[s].safe);
    if (held[s].length) problems.push({ r: "warn", d: `Board ${side(s)}: GPIO ${held[s].join(", ")} ${held[s].length > 1 ? "are" : "is"} HIGH while nothing drives ${held[s].length > 1 ? "them" : "it"} (joined to 3V3, or driven by another part). Not tested.` });
  }
  // Where each driven pin arrived: its own board (joined pins) and the other board.
  const reach = {};
  for (const [s, o] of [["a", "b"], ["b", "a"]]) {
    reach[s] = {};
    for (const [p, r] of Object.entries(scan[s + o])) {
      const pin = Number(p);
      if (held[s].includes(pin)) continue;
      const drove = highs(r.own, pins[s].all, [pin]).length > 0;
      const own = highs(r.own, pins[s].all, pins[s].safe).filter((q) => q !== pin && !held[s].includes(q));
      const far = highs(r.far, pins[o].all, pins[o].safe).filter((q) => !held[o].includes(q));
      reach[s][pin] = { drove, own, far };
      if (!drove) problems.push({ r: "fail", d: `Board ${side(s)}: GPIO ${pin} does not go HIGH when driven (joined to GND, or damaged).` });
      for (const q of own) if (q > pin || !reach[s][q]) problems.push({ r: "fail", d: `Board ${side(s)}: GPIO ${pin} and GPIO ${q} are joined together.` });
      if (far.length > 1) problems.push({ r: "fail", d: `Board ${side(s)} GPIO ${pin} reaches board ${side(o)} GPIO ${far.join(" and ")}: two wires touch, or those pins are joined.` });
    }
  }
  // A wire: A's pin reaches one B pin, and that B pin reaches it back.
  const wires = [];
  const seen = new Set();
  for (const [p, r] of Object.entries(reach.a)) {
    for (const q of r.far) {
      const back = reach.b[q]?.far.includes(Number(p));
      wires.push({ a: Number(p), b: q, way: back ? "both" : "a→b" });
      seen.add(`${p}-${q}`);
    }
  }
  for (const [q, r] of Object.entries(reach.b))
    for (const p of r.far) if (!seen.has(`${p}-${q}`)) wires.push({ a: p, b: Number(q), way: "b→a" });
  wires.sort((x, y) => x.a - y.a || x.b - y.b);
  for (const w of wires) {
    w.r = w.way === "both" ? "pass" : "fail";
    w.d = w.way === "both" ? "signals pass both ways" : `signals pass from ${side(w.way[0])} to ${side(w.way[2])} only`;
    if ((reach.a[w.a]?.far.length || 0) > 1 || (reach.b[w.b]?.far.length || 0) > 1) (w.r = "fail"), (w.d = "touches another wire");
  }
  if (expect) {
    for (const [a, b] of expect) {
      const w = wires.find((x) => x.a === a && x.b === b);
      if (w) w.expected = true;
      else {
        const other = wires.filter((x) => x.a === a || x.b === b).map((x) => `A${x.a}–B${x.b}`);
        problems.push({ r: "fail", d: `Wire A${a}–B${b} was expected but not found${other.length ? `; found ${other.join(", ")} instead` : ""}.` });
      }
    }
    for (const w of wires)
      if (!w.expected) {
        w.expected = false;
        if (w.r === "pass") (w.r = "warn"), (w.d += "; not in the expected list");
      }
  }
  return { wires, problems };
}

// The speed test's verdict for one count: edges counted against those expected.
function counted(realHz, us, edges) {
  const want = (realHz * us) / 1e6;
  return { ok: Math.abs(edges - want) <= Math.max(2, want * 0.01), want: Math.round(want), got: edges };
}

// The whole check. a, b: boards (openBoard, or the same shape in tests). opts: speed
// (default true), expect ("4-4, 5-7"), minHz, log(text, done 0…1), stopped() → true to stop.
async function run(a, b, opts = {}) {
  const t0 = Date.now();
  const log = opts.log || (() => {});
  const check = () => {
    if (opts.stopped?.()) throw Error("Stopped.");
  };
  const expect = parseExpect(opts.expect);
  const speed = opts.speed !== false;
  const boards = { a, b };
  const out = { a: { port: a.name }, b: { port: b.name } };
  log("Asking both boards who they are…", 0);
  for (const s of ["a", "b"]) {
    let info, error;
    for (let k = 0; k < 4 && !info; k++) info = await boards[s].ask("doctor info", 2500).catch((e) => ((error = e), null));
    if (!info) throw Error(`Board ${s.toUpperCase()} (${boards[s].name}): ${error.message} Is Board Doctor on it?`);
    Object.assign(out[s], { chip: info.chip, board: info.board, mac: info.mac, build: info.build });
  }
  if (out.a.mac && out.a.mac === out.b.mac) throw Error("Both ports reach the same board. Choose the other board's port for B.");
  // How long a command takes to come back over USB: what a test program waits for each step.
  for (const s of ["a", "b"]) {
    const times = [];
    for (let k = 0; k < 10; k++) {
      const t = performance.now();
      await boards[s].ask(`doctor echo t${k}`);
      times.push(performance.now() - t);
    }
    out[s].usbMs = { avg: +(times.reduce((x, y) => x + y, 0) / times.length).toFixed(1), max: +Math.max(...times).toFixed(1) };
  }
  check();
  // ── Wires ──
  const pins = {};
  for (const s of ["a", "b"]) {
    const r = await boards[s].ask("doctor pins");
    pins[s] = { all: r.all, safe: r.safe };
  }
  const scan = { pins, base: {}, ab: {}, ba: {} };
  for (const s of ["a", "b"]) await boards[s].ask("doctor one -1");
  for (const s of ["a", "b"]) scan.base[s] = (await boards[s].ask("doctor read")).lv;
  const total = pins.a.safe.length + pins.b.safe.length;
  let done = 0;
  for (const [s, o] of [["a", "b"], ["b", "a"]]) {
    for (const p of pins[s].safe) {
      check();
      log(`Wires: board ${s.toUpperCase()} drives GPIO ${p}`, (0.4 * done++) / total);
      const own = (await boards[s].ask(`doctor one ${p}`)).lv;
      const far = (await boards[o].ask("doctor read")).lv;
      scan[s + o][p] = { own, far };
    }
    await boards[s].ask("doctor one -1");
  }
  const { wires, problems } = wiresOf(scan, expect);
  // ── Speed: square waves, faster and faster, counted on the other board ──
  const good = wires.filter((w) => w.way === "both" && w.r !== "fail");
  if (speed && good.length) {
    for (const [s, o] of [["a", "b"], ["b", "a"]]) {
      const dir = s + o;
      const slow = chipFamily(out[o].chip) === "ESP32-C3";
      for (let k = 0; k < good.length; k += BATCH) {
        const batch = good.slice(k, k + BATCH);
        const tx = batch.map((w) => w[s]).join(",");
        const rx = batch.map((w) => w[o]).join(",");
        const live = new Set(batch);
        for (const w of batch) w.hz = { ...w.hz, [dir]: 0 };
        for (const f of STEPS) {
          if (!live.size) break;
          if (slow && f > COUNTER_MAX) {
            for (const w of live) w.atLeast = { ...w.atLeast, [dir]: true };
            break;
          }
          check();
          log(`Speed ${s.toUpperCase()}→${o.toUpperCase()}: ${hz(f)} on ${live.size} wire${live.size > 1 ? "s" : ""}`, 0.4 + (0.6 * ((dir === "ab" ? 0 : 0.5) + (0.5 * k) / good.length)));
          const wave = await boards[s].ask(`doctor wave ${f} ${tx}`);
          const c = await boards[o].ask(`doctor count ${GATE_MS} ${rx}`, 4000);
          batch.forEach((w, i) => {
            if (!live.has(w)) return;
            const r = counted(wave.hz, c.us, c.c[i]);
            if (r.ok) {
              w.hz[dir] = wave.hz;
              if (f === STEPS.at(-1)) w.atLeast = { ...w.atLeast, [dir]: true };
            } else {
              live.delete(w);
              w.first = { ...w.first, [dir]: { hz: wave.hz, ...r } }; // the first speed that failed
            }
          });
        }
        await boards[s].ask(`doctor wave 0 ${tx}`);
      }
    }
    for (const w of good) {
      w.maxHz = Math.min(w.hz.ab, w.hz.ba);
      if (!w.maxHz) (w.r = "fail"), (w.d = `even ${hz(STEPS[0])} does not pass: a loose wire, or a part on it`);
      else if (opts.minHz && w.maxHz < opts.minHz) (w.r = "fail"), (w.d = `${hz(w.maxHz)} at most; ${hz(opts.minHz)} needed`);
    }
  }
  // ── Verdict ──
  const all = [...wires, ...problems];
  const fails = all.filter((x) => x.r === "fail").length;
  const warns = all.filter((x) => x.r === "warn").length;
  const n = good.length;
  const slowest = speed && n ? Math.min(...good.map((w) => w.maxHz)) : null;
  let state = fails ? "fail" : warns ? "warn" : "pass";
  let text;
  if (!wires.length) (state = "fail"), (text = "No wires found between the boards. Check the wires, and join the two boards' GND.");
  else if (fails) text = `FAIL: ${fails} problem${fails > 1 ? "s" : ""}`;
  else text = `${state === "warn" ? "PASS with warnings" : "PASS"}: ${n} wire${n > 1 ? "s" : ""} work${n > 1 ? "" : "s"} both ways` + (slowest != null ? `, ${hz(slowest)} or faster on every wire` : "");
  log(text, 1);
  return { ok: state !== "fail", state, text, at: new Date(t0).toISOString(), seconds: +((Date.now() - t0) / 1000).toFixed(1), ...out, wires, problems, expect, minHz: opts.minHz || null, steps: speed ? STEPS : null };
}

// Opens both ports, runs the check, closes them again.
async function pairTest(portA, portB, opts = {}) {
  if (portA === portB) throw Error("Choose two different ports.");
  const a = await openBoard(portA, opts);
  let b;
  try {
    b = await openBoard(portB, opts);
    return await run(a, b, opts);
  } finally {
    for (const x of [a, b]) if (x) await x.ask("doctor set free safe", 1500).catch(() => {}); // no pin left driving
    await a.close();
    await b?.close();
  }
}
module.exports = { STEPS, COUNTER_MAX, PORT, openBoard, parseExpect, wiresOf, counted, run, pairTest, hz };
