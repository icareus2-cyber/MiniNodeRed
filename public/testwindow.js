// ── 🧪 Test window: every chip of the project on its own Web Serial port ──
// A floating window (drag it by its title bar; the page stays usable) with one pane
// per chip: Connect (the port a browser upload used is taken again without the
// browser's port list), what the chip prints, a command line, and a button for each
// command the chip's firmware lists in reply to "help" (Debug builds: status, gpio,
// adc, nodes, send, the flow's Terminal commands such as msg…).
// While the window is open, a browser upload of a chip uses that chip's port here and
// the pane connects again when the board restarts.
//
// Test scripts send commands to one chip and wait for text from another:
//   1> msg hello            send "msg hello" to chip 1
//   2? From chip 1: hello   wait (up to 3 s) until chip 2 prints this text
//   2? /GPIO 4 = 1/ 5000    a regular expression, waiting up to 5000 ms
//   wait 500                pause 500 ms
//   # comment
// Only text printed after the chip's last command counts, and each match is used once.

const TEST_WAIT_MS = 3000;
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Script text → steps; throws "Line n: …" for a line that is not a step.
function parseTestScript(text, chipCount = 1) {
  const steps = [];
  String(text)
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.startsWith("#")) return;
      const at = `Line ${i + 1}`;
      const chipNo = (n) => {
        const k = Number(n);
        if (k < 1 || k > chipCount)
          throw Error(`${at}: there is no chip ${n} (chips 1–${chipCount}).`);
        return k - 1;
      };
      let m;
      if ((m = /^wait\s+(\d+)$/i.exec(line)))
        return steps.push({ op: "wait", ms: Math.min(60000, Number(m[1])), line: i + 1, text: line });
      if ((m = /^(\d+)\s*>\s*(.*)$/.exec(line))) {
        if (!m[2].trim()) throw Error(`${at}: a command is missing after ">".`);
        return steps.push({ op: "send", chip: chipNo(m[1]), command: m[2].trim(), line: i + 1, text: line });
      }
      if ((m = /^(\d+)\s*\?\s*(.*)$/.exec(line))) {
        let want = m[2].trim(),
          ms = TEST_WAIT_MS;
        const t = /^(.*\S)\s+(\d{3,5})$/.exec(want); // a time at the end: 100–60000 ms
        if (t && Number(t[2]) <= 60000) {
          want = t[1];
          ms = Number(t[2]);
        }
        if (!want) throw Error(`${at}: the text to wait for is missing after "?".`);
        const r = /^\/(.+)\/(i?)$/.exec(want);
        let re;
        try {
          re = r ? new RegExp(r[1], r[2]) : new RegExp(escapeRegExp(want));
        } catch (e) {
          throw Error(`${at}: ${e.message}`);
        }
        return steps.push({ op: "expect", chip: chipNo(m[1]), re, ms, want, line: i + 1, text: line });
      }
      throw Error(`${at}: "${line}" is not a step. Use 1> command, 2? text, wait 500 or # comment.`);
    });
  return steps;
}

// Runs steps. io: { send(chip, command), expect(chip, re, ms) → matched line or null,
// sleep(ms), stopped() }. report(step, state, detail): state is sent | pass | fail | stop.
// A command that cannot be sent (chip not connected) ends the run.
async function runTestScript(steps, io, report = () => {}) {
  let pass = 0,
    fail = 0;
  for (const s of steps) {
    if (io.stopped?.()) {
      report(s, "stop", "stopped");
      break;
    }
    const t0 = Date.now();
    if (s.op === "wait") {
      await io.sleep(s.ms);
      report(s, "sent", "");
      continue;
    }
    if (s.op === "send") {
      try {
        await io.send(s.chip, s.command);
        report(s, "sent", "");
      } catch (e) {
        fail++;
        report(s, "fail", e.message);
        break;
      }
      continue;
    }
    const got = await io.expect(s.chip, s.re, s.ms);
    if (got !== null && got !== undefined) {
      pass++;
      report(s, "pass", `${got.trim()} · ${Date.now() - t0} ms`);
    } else if (io.stopped?.()) {
      report(s, "stop", "stopped");
      break;
    } else {
      fail++;
      report(s, "fail", `not seen within ${s.ms / 1000} s`);
    }
  }
  return { pass, fail };
}

// MQTT topic filter (+ and #) against a topic.
function topicMatches(filter, topic) {
  const f = String(filter).split("/"),
    t = String(topic).split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length || (f[i] !== "+" && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
}
// The chip (index) each node runs on: its tab's chip, else the first.
function chipIndexes(project) {
  const chips = project.chips?.length ? project.chips : [{ id: "c1" }];
  const tabChip = new Map((project.tabs || []).map((t) => [t.id, t.chip]));
  const at = new Map();
  for (const n of project.nodes || []) {
    const k = chips.findIndex((c) => c.id === tabChip.get(n.tab));
    at.set(n.id, k < 0 ? 0 : k);
  }
  return { chips, at };
}
// Ready-made scripts for this project: [{ name, text }].
function testPresets(project) {
  const { chips, at } = chipIndexes(project);
  const nodes = project.nodes || [];
  const all = chips.map((_, i) => i + 1);
  const presets = [
    {
      name: "Hello from every chip",
      text: all.map((k) => `${k}> hello\n${k}? /Microflow \\S+ (debug|release)/ 4000`).join("\n"),
    },
    {
      name: "Status of every chip",
      text: all.map((k) => `${k}> status\n${k}? /· id \\S+/`).join("\n"),
    },
  ];
  // Debug nodes that a timer feeds, also through Radio links to other chips: each
  // should print within a few seconds.
  const next = new Map();
  const link = (a, b) => (next.get(a) || next.set(a, []).get(a)).push(b);
  for (const e of project.edges || []) link(e.from, e.to);
  const radios = nodes.filter((n) => n.type === "mqtt-in" || n.type === "mqtt-out");
  const proto = (n) => n.config?.protocol || "mqtt";
  for (const o of radios.filter((n) => n.type === "mqtt-out"))
    for (const i of radios.filter((n) => n.type === "mqtt-in")) {
      const p = proto(o),
        q = proto(i);
      const reach =
        p === "i2c" || q === "i2c"
          ? p === q && at.get(o.id) !== at.get(i.id) && (o.config.i2cRole || "controller") !== (i.config.i2cRole || "controller")
          : (p === "espnow") === (q === "espnow") && topicMatches(i.config.topic || "", o.config.topic || "");
      if (reach) link(o.id, i.id);
    }
  const seen = new Set(),
    queue = nodes.filter((n) => n.type === "inject" && Number(n.config?.interval) > 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(next.get(id) || []));
  }
  const timed = nodes.filter((n) => n.type === "debug" && seen.has(n.id));
  if (timed.length)
    presets.push({
      name: "Debug values arrive (fed by a timer)",
      text: timed
        .map((n) => `${at.get(n.id) + 1}? /^${escapeRegExp(n.label || "Debug")}: /m 5000`)
        .join("\n"),
    });
  // Terminal commands that run a test on their chip and print a Debug line (e.g. #50's
  // "test" → Links): a button that sends the command and waits for that one line.
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const toRadio = (t) => (next.get(t.id) || []).some((id) => byId.get(id)?.type === "mqtt-out");
  for (const t of nodes.filter((n) => n.type === "terminal" && n.config?.command && !toRadio(n))) {
    const k = at.get(t.id);
    const found = new Set(),
      todo = [t.id];
    while (todo.length) {
      const id = todo.shift();
      if (found.has(id)) continue;
      found.add(id);
      const n = byId.get(id);
      if (n && n.id !== t.id && (n.type === "mqtt-out" || n.type === "mqtt-in")) continue; // not across chips
      for (const m of (project.edges || []).filter((e) => e.from === id)) if (at.get(m.to) === k) todo.push(m.to);
    }
    const debug = nodes.find((n) => n.type === "debug" && found.has(n.id));
    if (!debug) continue;
    const label = debug.label || "Debug";
    presets.push({
      name: `Run "${t.config.command}" on ${chips[k].name || `chip ${k + 1}`}`,
      text: `${k + 1}> ${t.config.command}\n${k + 1}? /^${escapeRegExp(label)}: /m 8000`,
      command: t.config.command,
      chip: k,
      line: label,
    });
  }
  // Terminal commands that send to another chip: the text arrives there.
  if (chips.length > 1) {
    const lines = [];
    for (const t of nodes.filter((n) => n.type === "terminal" && n.config?.command && toRadio(n))) {
      const from = at.get(t.id);
      const to = from === 0 ? 1 : 0;
      const token = `mf${from + 1}to${to + 1}`;
      lines.push(`${from + 1}> ${t.config.command} ${token}`, `${to + 1}? ${token}`);
    }
    if (lines.length) presets.push({ name: "Messages between chips (Terminal commands)", text: lines.join("\n") });
    presets.push({
      name: "Wire test between chips (GPIO, Debug builds)",
      text: [
        "# Connect chip 1 GPIO 4 to chip 2 GPIO 4, and GND to GND.",
        "# Change the pin numbers if GPIO 4 is used on your boards.",
        "2> gpio mode 4 pullup",
        "1> gpio write 4 0",
        "wait 100",
        "2> gpio read 4",
        "2? GPIO 4 = 0",
        "1> gpio write 4 1",
        "wait 100",
        "2> gpio read 4",
        "2? GPIO 4 = 1",
        "1> gpio mode 4 in",
      ].join("\n"),
    });
  }
  return presets;
}
// "» commands: status | wifi | gpio read <pin> | …" → [{ label, send | insert }].
function helpButtons(text) {
  const m = /commands: ([^\r\n]+)/.exec(text);
  if (!m) return [];
  return m[1]
    .replace(/\s*\([^)]*\)\s*$/, "")
    .split("|")
    .map((s) => s.trim())
    .filter((s) => s && !/^the flow's/i.test(s) && !/^(help|\?)$/.test(s))
    .map((s) => {
      const arg = s.indexOf("<");
      return arg < 0 ? { label: s, send: s } : { label: s, insert: s.slice(0, arg) };
    });
}

// ── Quick tests: one button each, on every chip (or one), once or repeated ──
// Each sends a command and judges the board's reply ("» …" lines):
// { result: pass | fail | skip, text }. skip: the build cannot tell (Release builds
// have fewer commands; WiFi or MQTT off in this build).
const rssiOf = (r) => Number(/(-\d+) dBm/.exec(r)?.[1]);
const MQTT_STATE = {
  "-4": "the broker did not answer in time",
  "-3": "connection lost",
  "-2": "cannot reach the broker (Firmware broker host/port, firewall)",
  "-1": "not connected yet",
  1: "broker refused the protocol version",
  2: "broker refused the client ID",
  3: "broker unavailable",
  4: "wrong username or password",
  5: "not authorised",
};
const notInBuild = (r) =>
  /unknown command/i.test(r) ? { result: "skip", text: "not in this build (Debug builds have it)" } : null;
const QUICK_TESTS = [
  {
    id: "alive",
    label: "Alive",
    title: "The board answers (status)",
    command: "status",
    judge: (r) =>
      /· id \S+/.test(r)
        ? { result: "pass", text: `up ${/uptime (\d+) s/.exec(r)?.[1] ?? "?"} s` }
        : { result: "fail", text: r || "no answer" },
  },
  {
    id: "wifi",
    label: "WiFi",
    title: "Joined to the router (wifi)",
    command: "wifi",
    judge: (r) => {
      if (/wifi is off|off in this build|wifi off/i.test(r)) return { result: "skip", text: "WiFi is off in this build" };
      const ip = /(\d+\.\d+\.\d+\.\d+)/.exec(r)?.[1];
      if (/wifi connected|connected to/i.test(r)) return { result: "pass", text: `${ip || "connected"}${Number.isFinite(rssiOf(r)) ? ` · ${rssiOf(r)} dBm` : ""}` };
      return { result: "fail", text: /status (\d+)/.test(r) ? `not connected (status ${/status (\d+)/.exec(r)[1]})` : r || "no answer" };
    },
  },
  {
    id: "signal",
    label: "Signal",
    title: "WiFi signal: good above -70 dBm, weak below -80 dBm",
    command: "wifi",
    judge: (r) => {
      if (/wifi is off|off in this build|wifi off/i.test(r)) return { result: "skip", text: "WiFi is off in this build" };
      const v = rssiOf(r);
      if (!Number.isFinite(v)) return { result: "fail", text: "not connected" };
      return v >= -80
        ? { result: "pass", text: `${v} dBm · ${v >= -70 ? "good" : "fair"}` }
        : { result: "fail", text: `${v} dBm · weak: move the board nearer the router` };
    },
  },
  {
    id: "mqtt",
    label: "MQTT",
    title: "Connected to the MQTT broker (status)",
    command: "status",
    judge: (r) => {
      if (/mqtt connected/.test(r)) return { result: "pass", text: "connected to the broker" };
      if (/mqtt off|wifi off/.test(r)) return { result: "skip", text: "MQTT is off in this build" };
      const st = /mqtt state (-?\d+)/.exec(r)?.[1];
      if (st !== undefined) return { result: "fail", text: `state ${st}: ${MQTT_STATE[st] || "not connected"}` };
      return /release/.test(r) ? { result: "skip", text: "Release builds do not report MQTT" } : { result: "fail", text: r || "no answer" };
    },
  },
  {
    id: "publish",
    label: "MQTT publish",
    title: "Publishes a message through the broker (pub mftest/quick …)",
    command: "pub mftest/quick ping",
    judge: (r) =>
      notInBuild(r) ||
      (/published to/.test(r)
        ? { result: "pass", text: "published to mftest/quick" }
        : /no MQTT in this build/.test(r)
          ? { result: "skip", text: "MQTT is off in this build" }
          : { result: "fail", text: r.replace(/^error: /, "") || "no answer" }),
  },
  {
    id: "memory",
    label: "Memory",
    title: "Free heap: at least 30 KB",
    command: "status",
    judge: (r) => {
      const heap = Number(/heap (\d+) B/.exec(r)?.[1]);
      if (!Number.isFinite(heap)) return { result: "fail", text: r || "no answer" };
      return { result: heap >= 30000 ? "pass" : "fail", text: `${Math.round(heap / 1024)} KB free${heap >= 30000 ? "" : " · low"}` };
    },
  },
  {
    id: "scan",
    label: "WiFi scan",
    title: "Networks the board can see (wifi scan, a few seconds)",
    command: "wifi scan",
    wait: 10000,
    judge: (r) => {
      if (/wifi is off|off in this build/i.test(r)) return { result: "skip", text: "WiFi is off in this build" };
      const n = Number(/(\d+) networks/.exec(r)?.[1]);
      if (!Number.isFinite(n)) return notInBuild(r) || { result: "fail", text: r || "no answer" };
      const best = r.split("\n").slice(1, 4).map((l) => l.trim().replace(/\s+/g, " ")).join(" · ");
      return { result: n > 0 ? "pass" : "fail", text: `${n} network${n === 1 ? "" : "s"}${best ? ` · ${best}` : ""}` };
    },
  },
  {
    id: "i2c",
    label: "I2C scan",
    title: "Finds I2C devices (a display, sensors) on every pair of pins, also with a built-in OLED powered and reset (i2c scan, a few seconds). Send reboot afterwards: the flow's I2C bus is moved",
    command: "i2c scan",
    wait: 30000,
    judge: (r) => {
      if (/not available on this chip/i.test(r)) return { result: "skip", text: "not on this chip" };
      const found = [...r.matchAll(/found SDA (\d+) SCL (\d+): ([^\n]+)/g)].map((m) => `SDA ${m[1]} · SCL ${m[2]}: ${m[3]}`);
      if (found.length) return { result: "pass", text: `${found.join(" | ")}${/found only after ([^:]+)/.test(r) ? ` (needs ${/found only after ([^:]+)/.exec(r)[1]})` : ""}` };
      if (/no I2C device answered/i.test(r)) return { result: "fail", text: "no I2C device answered on any pin pair" };
      return notInBuild(r) || { result: "fail", text: r || "no answer" };
    },
  },
];
// The reply to a command: the "» " lines printed after it (without the prefix).
function replyOf(text) {
  return String(text)
    .split(/\r?\n/)
    .filter((l) => /^» ?/.test(l))
    .map((l) => l.replace(/^» ?/, ""))
    .join("\n");
}

// Which COM port a browser port is. Web Serial tells only the USB bridge's vendor and
// product (e.g. CH343 1A86:55D3); this PC's port list (the server) has the COM names.
// info: port.getInfo(); list: [{ path, vendorId, productId }]; taken: COM names other
// panes have; busy(path) → true when the port is open elsewhere (the one just opened
// here is). Asks busy() only when several alike ports are left. Returns { com, maybe }.
async function resolveCom(info, list, taken = new Set(), busy = async () => false) {
  if (!info?.usbVendorId) return { com: null, maybe: [] };
  const hex = (n) => n.toString(16).toUpperCase().padStart(4, "0");
  const alike = (list || [])
    .filter(
      (p) =>
        String(p.vendorId || "").toUpperCase() === hex(info.usbVendorId) &&
        String(p.productId || "").toUpperCase() === hex(info.usbProductId),
    )
    .map((p) => p.path)
    .filter((c) => !taken.has(c));
  if (alike.length <= 1) return { com: alike[0] || null, maybe: alike };
  const open = [];
  for (const c of alike) if (await busy(c)) open.push(c);
  return open.length === 1 ? { com: open[0], maybe: open } : { com: null, maybe: open.length ? open : alike };
}

if (typeof module !== "undefined")
  module.exports = { parseTestScript, runTestScript, testPresets, helpButtons, topicMatches, resolveCom, comNumber, QUICK_TESTS, replyOf };

// ── The window (browser only) ──
// win: the separate browser window while floated (⧉ Float, e.g. on another monitor).
// The code and the serial ports stay in this page; the window only shows the panes.
// status: each chip's last upload, chip id → { kind: busy | done | warn | fail, text, detail, at }.
const testWin = { dialog: null, panes: [], ports: new Map(), run: null, win: null, status: new Map() };
// Called by the upload sections (panels.js uploadArea): shown in the chip's pane header.
function twUploadStatus(chipId, kind, text, detail = "") {
  testWin.status.set(chipId, { kind, text, detail, at: new Date() });
  for (const p of testWin.panes)
    if (p.chip.id === chipId) {
      // A USB upload (server PC or browser) has the chip's port from the start (the
      // server holds it while it compiles): the pane shows it connected, Connect off.
      const method = p.upload?.querySelector(".method-select")?.value;
      p.usbBusy = kind === "busy" && (method === "usb" || method === "web");
      p.showStatus?.();
      p.showConnect?.();
    }
}
const testFloated = () => !!testWin.win && !testWin.win.closed;
// Timers and painting run in the window that is shown: this page may be minimized
// (its timers slowed down) while the floated window is used on another monitor.
const twView = () => (testFloated() ? testWin.win : window);
const twLater = (fn, ms) => twView().setTimeout(fn, ms);
const twSleep = (ms) => new Promise((r) => twLater(r, ms));
// The port each chip last used for a browser upload (chip id → SerialPort).
function testRememberPort(chipId, port) {
  if (!port) return;
  testWin.ports.set(chipId, port);
  for (const p of testWin.panes) if (p.chip.id === chipId) p.showComLabel();
}
// (In a window of a pair the board is always shown: pair.js.)
const testWinOpen = () => !!testWin.dialog?.open || testFloated() || !!(PANE && testWin.body);
// What the chip's board printed on the connection the console shows (app.js log), as
// the console shows it: the pane uses the same connection (seriallink.js).
function testWinText(chipId, text) {
  for (const p of testWin.panes) if (p.chip.id === chipId) p.say(text);
}
// COM numbers of the other boards' ports.
const twTakenComs = (link) =>
  new Set([
    ...[...serialLinks.values()].filter((l) => l !== link && l.port?.comName).map((l) => l.port.comName),
    ...((PANE && window.parent.comOfOther?.(PANE)) || []), // the other window of a pair (pairpage.js)
  ]);
// And of the ports they let go for an upload: still plugged in, still theirs.
function twOtherComs(link, port) {
  const taken = twTakenComs(link);
  for (const [id, p] of testWin.ports) if (id !== link.chipId && p !== port && p.comName && p.connected !== false) taken.add(p.comName);
  return taken;
}
// The COM port of the chip's pane when it is connected and known ("" otherwise).
// For a USB upload on this PC, which needs the port's name: { com, lent }. Known since
// the pane connected (twFindCom), else found now: the pane lets its port go (lent) and,
// of the ports alike (same USB IDs), it is the one that just became free (another
// pane keeps its own open). Two alike boards connected at once could not be told apart
// before; now the port is asked for only once.
async function testWinComForUpload(chipId) {
  const pane = testWin.panes.find((p) => p.chip.id === chipId);
  const port = pane?.mon.port;
  if (!port) return { com: "", lent: null };
  if (port.comName) return { com: port.comName, lent: null };
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return { com: "", lent: null };
  const lent = await testWinTakePort(chipId);
  try {
    await twSleep(150); // the driver lets the port go
    const listed = await fetch("/api/serial/ports", { cache: "no-store", headers: { Accept: "application/json" } });
    const list = listed.ok ? await listed.json() : [];
    const found = await resolveCom(port.getInfo?.(), list, twTakenComs(pane.mon), async (path) => !(await twPortBusy(path)));
    if (found.com) (port.comName = found.com), (port.comFound = true);
    return { com: found.com || "", lent };
  } catch {
    return { com: "", lent };
  }
}
// Upload from the browser: the chip's pane gives up its port for the upload.
async function testWinTakePort(chipId) {
  const pane = testWin.panes.find((p) => p.chip.id === chipId);
  // Not open now, but chosen in the pane's list of ports.
  if (pane && !pane.mon.port && pane.chosen && pane.chosen.connected !== false) return pane.chosen;
  if (!pane?.mon.port) return null;
  const port = pane.mon.port;
  pane.uploading = true;
  await pane.mon.disconnect().catch(() => {});
  pane.say("— port lent to the upload —\n");
  return port;
}
// The port chosen for an upload, open in a pane of another chip (e.g. panes left from
// a project opened before): that pane lets it go, or the browser refuses to open it
// ("Failed to open serial port"). True when a pane had it.
async function testWinRelease(port) {
  let had = false;
  for (const pane of testWin.panes)
    if (port && pane.mon.port === port) {
      had = true;
      await pane.mon.disconnect().catch(() => {});
      pane.say("— port taken by an upload (another chip's upload chose it) —\n");
    }
  // Connected from the Console or the Device panel, without a pane.
  if (port && typeof serialLinks !== "undefined")
    for (const link of serialLinks.values())
      if (link.port === port) {
        had = true;
        await link.disconnect().catch(() => {});
      }
  return had;
}
// After a browser upload: the window (when open) watches the restarted board.
async function testWinAfterUpload(chipId, port) {
  testRememberPort(chipId, port);
  // The program just written talks at 115200, whatever rate was set for another one.
  if ($("baudRate").value !== "115200") {
    $("baudRate").value = "115200";
    if (typeof saveSettings === "function") saveSettings();
  }
  const pane = testWin.panes.find((p) => p.chip.id === chipId);
  if (pane) pane.uploading = false;
  if (!testWinOpen() || !pane) return false;
  pane.say("— uploaded; waiting for the board to restart —\n");
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    await twSleep(800);
    const ok = await pane.connect(port).then(() => true, () => false);
    if (ok) return true;
  }
  pane.say("— the port did not open again: click Connect terminal —\n");
  return false;
}

// Errors show in the window itself (a floated one hides this page's toasts), and as a toast.
function twNotice(message) {
  if (typeof toast === "function") toast(message);
  if (!testWin.notice) return;
  testWin.notice.textContent = message;
  testWin.notice.hidden = !message;
  clearTimeout(twNotice.timer);
  twNotice.timer = setTimeout(() => (testWin.notice.hidden = true), 8000);
}
function twAttempt(fn) {
  return async () => {
    try {
      await fn();
    } catch (e) {
      twNotice(e.message);
    }
  };
}
// The browser's port list. It opens only in the window that was clicked: when floated,
// the floated window's list, and the port is then taken from this page's granted
// ports (so it stays open when the window docks), when it can be told apart.
async function twPickPort() {
  if (!testFloated()) return navigator.serial.requestPort();
  const picked = await testWin.win.navigator.serial.requestPort();
  const info = picked.getInfo?.() || {};
  const taken = new Set([...[...serialLinks.values()].map((l) => l.port), ...testWin.ports.values()]);
  const same = (await navigator.serial.getPorts()).filter((p) => {
    const i = p.getInfo?.() || {};
    return !taken.has(p) && i.usbVendorId === info.usbVendorId && i.usbProductId === info.usbProductId;
  });
  if (same.length === 1) return same[0];
  // Two alike boards not told apart: the floated window's own port (it closes on Dock).
  picked.floatedOnly = true;
  return picked;
}

// The COM number of a chip's open port (link: its connection, seriallink.js), from this PC's port list (resolveCom). Only when
// Microflow runs on this computer (the server's ports are this browser's), and not for
// guests (the server answers them nothing). Kept on the port, which stays the same
// object across uploads.
// Is this COM port open (by a pane, or another program)? Asked of Microflow's server.
async function twPortBusy(path) {
  const r = await fetch("/api/serial/check", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ path }),
  }).catch(() => null);
  return r?.ok ? (await r.json()).state === "busy" : false;
}
// ── The COM number a person noted ──
// The browser does not tell it, but its own port list showed it. Noted once per board (its
// Device ID) and kept in this browser; a port newly picked for an upload starts without one,
// as another board may be on it.
const COM_NOTES = "mf.comNotes";
function comNotes() {
  try {
    return JSON.parse(localStorage.getItem(COM_NOTES)) || {};
  } catch {
    return {};
  }
}
// "7", "com 7" → "COM7"; "" for anything else.
function comNumber(text) {
  const n = Number(/^\s*(?:com)?\s*(\d{1,3})\s*$/i.exec(text || "")?.[1]);
  return n ? `COM${n}` : "";
}
function setComNote(id, com) {
  if (!id) return;
  const all = comNotes();
  if (com) all[id] = com;
  else delete all[id];
  try {
    localStorage.setItem(COM_NOTES, JSON.stringify(all));
  } catch {}
  if (com && browserSerial.port?.comTyped && chipLast?.id === id) browserSerial.port.comName = com;
  for (const p of testWin.panes) p.showConnect?.();
}
// Asks for it (win: the page it was clicked on). What was typed: "" clears it.
function askComNote(id, win = window) {
  if (!id) return;
  const text = win.prompt("Which COM port is this board on? (The browser's port list showed it, e.g. COM7. It is remembered for this board.)", comNotes()[id] || "COM");
  if (text === null) return;
  const com = comNumber(text);
  if (!com && !/^\s*(com)?\s*$/i.test(text)) return win.alert("Type a COM number, e.g. COM7.");
  setComNote(id, com);
}
// The number of the open board: found (comName), or noted.
const comOfBoard = () => browserSerial.port?.comName || (browserSerial.port && comNotes()[chipLast?.id]) || "";
// port: one just chosen for an upload, not open yet (or being written): it is looked up in
// the list only, never tried, so that nothing disturbs the upload.
async function twFindCom(link, chosen = null) {
  const port = chosen || link.port;
  // The pane, and the Console and Device panel when this chip is on screen.
  const show = () => {
    link.pane?.showCom();
    if (link === browserSerial && link.port && $("serialTransport").value === "browser")
      updateSerialUI(true, $("serialStatus").textContent);
  };
  if (!port || port.comName) return link.pane?.showCom();
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    // Over the website: this browser may still be on the PC that runs Microflow. Proof: one
    // of that PC's alike ports was free before, and is in use since this one was opened.
    const before = port.comBefore;
    port.comBefore = null;
    if (!chosen && before?.length && link.port === port) {
      const now = [];
      for (const c of before) if (await twPortBusy(c)) now.push(c);
      if (now.length === 1) (port.comName = now[0]), (port.comFound = true);
    }
    return link.pane?.showCom();
  }
  if (port.comLooking) return;
  port.comLooking = true;
  link.pane?.showCom();
  try {
    const listed = await fetch("/api/serial/ports", { cache: "no-store", headers: { Accept: "application/json" } });
    const list = listed.ok ? await listed.json() : null;
    if (!Array.isArray(list)) return;
    const found = await resolveCom(port.getInfo?.(), list, chosen ? twOtherComs(link, port) : twTakenComs(link), chosen ? undefined : twPortBusy);
    if (found.com) (port.comName = found.com), (port.comFound = true);
    else port.comMaybe = found.maybe;
  } catch {
  } finally {
    port.comLooking = false;
    if (chosen || link.port === port) show();
  }
}

// Over the website, before a port is opened: the alike ports of the server's PC that are free
// now (twFindCom looks which one is in use afterwards). At most 2 s.
async function twComBefore(port) {
  if (port.comName || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || (typeof isGuest === "function" && (await isGuest()))) return;
  const look = async () => {
    const r = await fetch("/api/serial/ports", { cache: "no-store", headers: { Accept: "application/json" } });
    const { maybe, com } = await resolveCom(port.getInfo?.(), r.ok ? await r.json() : []);
    const alike = com ? [com] : maybe;
    const free = [];
    for (const c of alike.slice(0, 6)) if (!(await twPortBusy(c))) free.push(c);
    return free;
  };
  port.comBefore = await Promise.race([look().catch(() => null), twSleep(2000).then(() => null)]);
}
// What the empty black box (the board's messages) says: what it is, and what to do when
// it stays empty.
function twLogHint(on, vendorId, board) {
  if (!on)
    return (
      "The board's serial messages show here.\nNot connected yet: press “🔌 Connect terminal” and choose the board's port. No upload needed." +
      // Its boot ROM prints at 74880 baud, which the browser's Web Serial reports as errors.
      (board?.family === "esp8266"
        ? "\n\n⚠ ESP8266: this terminal may not stay connected in the browser (Web Serial). If it does not, use PuTTY at 115200 baud; close PuTTY before you upload."
        : "")
    );
  const two = typeof testSockets === "function" && testSockets(board?.look?.ports); // chipinfo.js
  return [
    "Connected: waiting for the board's messages.",
    "Nothing? Press ⟲ Reboot, or type help below and press Enter.",
    ...(two && isJtagPort(vendorId) ? [`This is the JTAG port (socket marked ${two.jtag}): a program uploaded through the other socket prints on ${two.uart}, not here.`] : []),
    "It answers only to a program uploaded by Microflow, at 115200 baud.",
  ].join("\n");
}
function testPane(chip, index) {
  const pane = { chip, index, seen: "", cursor: 0, shown: "", buttons: [], uploading: false };
  const box = el("section", "test-pane");
  const head = el("div", "test-pane-head");
  const dot = el("span", "test-dot");
  const name = el("strong", "", chip.name);
  const state = el("span", "muted", "not connected");
  // The port's COM number (pane.showComLabel).
  const com = el("span", "tw-com");
  const connect = el("button", "", "Connect");
  const reset = el("button", "tw-reboot", "⟲ Reboot");
  reset.title = `Restarts only this board (${chip.name}): its program starts from the beginning`;
  const clear = el("button", "", "Clear");
  // The chip's last upload (twUploadStatus): ⏳ uploading, ✓ completed, ✗ failed.
  const upState = el("span", "tw-upstate");
  upState.hidden = true;
  // ── Port: the board this side works with (↥ Upload asks each time: uploadport.js) ──
  // The boards this page may use (each picked once in the browser's own list), by COM number
  // and by what they run; chosen here it stays.
  const pick = el("select", "tw-port");
  pick.setAttribute("aria-label", "USB port of this board");
  pick.title = "The board this side's terminal and tests work with (↥ Upload asks each time). Open the list to look again which ports there are";
  pick.hidden = !webSerialSupported;
  const book = new Map(); // SerialPort → { com, ex, id, state: "asking" | "ok" | "silent" | "used" }
  let listed = []; // the ports as in the list
  const named = (port, k) => {
    const b = book.get(port) || {};
    const live = port === pane.mon.port && pane.mon === browserSerial ? chipLast : null;
    const id = live?.id || b.id || "";
    const com = port.comName || comNotes()[id] || b.com || "";
    const ex = live?.ex || b.ex || "";
    const state = port === pane.mon.port ? "" : b.state === "used" ? " (in use: the other board, or another program)" : b.state === "asking" ? " (looking…)" : b.state === "silent" ? " (no answer)" : "";
    const other = b.state === "used" && !com && [...book.values()].filter((x) => x.state === "used").length === 1 && window.parent.comOfOther?.(PANE)?.[0];
    if (other) return `${other} (the other board)`;
    return `${com || `USB port ${k + 1}`}${ex ? ` · #${ex}` : ""}${id ? ` · ${id}` : ""}${state}`;
  };
  const drawPorts = () => {
    const sig = listed.map(named).join("|") + "|" + listed.indexOf(pane.chosen);
    if (sig === pick.dataset.sig) return;
    pick.dataset.sig = sig;
    const opt = (value, text) => Object.assign(el("option", "", text), { value });
    pick.replaceChildren(
      opt("", listed.length ? "Port: choose…" : "No port yet: choose…"),
      ...listed.map((p, k) => opt(String(k), named(p, k))),
      opt("new", "＋ Another port… (the browser's list)"),
      opt("com", "✎ Note the COM number…"),
    );
    pick.querySelector('option[value="com"]').hidden = !pane.chosen || !!pane.chosen.comFound;
    pick.value = pane.chosen && listed.includes(pane.chosen) ? String(listed.indexOf(pane.chosen)) : "";
  };
  // What there is now. ask: boards not known yet are asked what they run.
  pane.showPorts = async (ask = false) => {
    if (!webSerialSupported) return;
    if (pane.mon.port) pane.chosen = pane.mon.port;
    listed = (await navigator.serial.getPorts()).filter((p) => p.connected !== false);
    if (pane.chosen && !listed.includes(pane.chosen)) {
      if (pane.chosen.connected === false) pane.chosen = null; // unplugged
      else listed.push(pane.chosen);
    }
    drawPorts();
    if (!ask || pane.usbBusy) return;
    await Promise.all(
      listed.map(async (p) => {
        const b = book.get(p) || {};
        if (p === pane.mon.port || b.state === "asking" || (b.state === "ok" && Date.now() - b.at < 60000)) return;
        book.set(p, { ...b, state: "asking" });
        const s = await askPort(p, { tries: 4 });
        book.set(p, { ...b, ...(s && !s.silent ? { ex: s.ex || "", id: s.id } : {}), state: !s ? "used" : s.silent ? "silent" : "ok", at: Date.now() });
      }),
    );
    // Not redrawn while the list is open: it would close.
    if (twView().document.activeElement !== pick) drawPorts();
  };
  // The COM number, typed once: the browser showed it in its list a moment ago.
  const askCom = (port) => {
    const text = twView().prompt("Which COM port is it? (As in the browser's list, e.g. COM7. It is remembered.)", port.comName || "COM");
    const com = comNumber(text);
    if (!com) return;
    if ((window.parent.comOfOther?.(PANE) || []).includes(com)) return twNotice(`${com} is the other board's port.`);
    port.comName = com;
    port.comTyped = true;
    const id = port === pane.mon.port && chipLast?.id;
    if (id) setComNote(id, com);
  };
  pick.onchange = twAttempt(async () => {
    const v = pick.value;
    pick.dataset.sig = "";
    pick.blur();
    let port = null;
    if (v === "com") {
      if (pane.chosen) askCom(pane.chosen);
      pane.showConnect();
      return drawPorts();
    }
    if (v === "new")
      try {
        port = await twPickPort();
        if (!port.comName) await twComBefore(port); // found by itself on the server's PC
        if (!port.comName && !port.comBefore?.length) askCom(port);
      } catch (e) {
        drawPorts();
        if (e.name === "NotFoundError") return;
        throw e;
      }
    else port = listed[Number(v)];
    if (!port || v === "") return drawPorts();
    await pane.usePort(port);
  });
  pane.usePort = async (port) => {
    if (port !== pane.mon.port) {
      if (emuActive) await stopEmulation().catch(() => {});
      if (pane.local()) await api("serial/disconnect", {}).catch(() => {});
      if (pane.mon.port) await pane.mon.disconnect().catch(() => {});
      if (typeof chipLast !== "undefined") chipLast = null;
      pane.chosen = port;
      pane.linkError = "";
      await pane.connect(port).catch((e) => {
        pane.chosen = null;
        pane.showPorts();
        throw e;
      });
    }
    await pane.showPorts();
  };
  if (webSerialSupported) {
    pick.addEventListener("pointerdown", () => pane.showPorts(true).catch(() => {}));
    navigator.serial.addEventListener?.("connect", () => pane.showPorts().catch(() => {}));
    navigator.serial.addEventListener?.("disconnect", () => pane.showPorts().catch(() => {}));
    twLater(() => pane.showPorts().catch(() => {}), 100);
  }
  // The next board on the same project: lets this one go and shows the browser's list.
  const swap = el("button", "tw-swap", "⇄ Another board");
  swap.title = "Disconnects this board and lets you choose the port of another one";
  swap.hidden = true;
  swap.onclick = twAttempt(async () => {
    let port;
    try {
      port = await twPickPort(); // first: the browser's list needs the click
    } catch (e) {
      if (e.name === "NotFoundError") return; // closed the list: nothing changes
      throw e;
    }
    if (port === pane.mon.port) return twNotice("That is the board connected now.");
    if (emuActive) await stopEmulation().catch(() => {});
    if (pane.local()) await api("serial/disconnect", {}).catch(() => {});
    if (pane.mon.port) await pane.mon.disconnect().catch(() => {});
    if (typeof chipLast !== "undefined") chipLast = null;
    pane.say("— another board —\n");
    await pane.connect(port);
  });
  // Which of the boards on the desk is this one? Its own RGB LED blinks (when the program on
  // it has that LED, as #76).
  const blink = el("button", "tw-blink", "💡 Which board?");
  blink.title = "Blinks the RGB LED on this board, so you see which one it is";
  blink.hidden = true;
  const ownLed = () =>
    pane.mon.port && chipLast && progWanted && autoProgram(chipLast, progWanted).state === "same" ? autoModel(flow).outputs.find((o) => o.own) : null;
  pane.showBlink = () => (blink.hidden = !!pane.usbBusy || pane.mon !== browserSerial || !ownLed());
  blink.onclick = twAttempt(async () => {
    const led = ownLed();
    if (!led) return;
    const was = nodeValues.get(led.id) || "0";
    blink.disabled = true;
    try {
      for (let k = 0; k < 5; k++) {
        await pane.send(`send ${led.id} white`);
        await twSleep(300);
        await pane.send(`send ${led.id} 0`);
        await twSleep(300);
      }
      if (was !== "0") await pane.send(`send ${led.id} ${was}`);
    } finally {
      blink.disabled = false;
    }
  });
  head.append(dot, name, com, pick, blink, swap, upState, state);
  // The terminal's own bar, above the black box: connect and talk to the chip without
  // uploading anything.
  const bar = el("div", "tw-termbar");
  // (Several chips, in the editor: the row with the chip's name is not there.)
  const barName = el("strong", "", PANE || chipsOf().length < 2 ? "⌨ Terminal" : `⌨ Terminal · ${chip.name}`);
  barName.title = "Serial messages from the chip, and commands to it. No upload needed.";
  // Connected or not (or why not), and the baud rate: the same one as in the USB section.
  const link = el("span", "tw-link");
  link.setAttribute("role", "status");
  const rate = el("select", "tw-baud");
  rate.setAttribute("aria-label", "Baud rate");
  rate.append(...[...$("baudRate").options].map((o) => Object.assign(el("option", "", `${o.value || o.textContent} baud`), { value: o.value || o.textContent })));
  rate.onchange = twAttempt(async () => {
    $("baudRate").value = rate.value;
    $("baudRate").dispatchEvent(new Event("change")); // the chip on screen (panels.js applyBaud)
    if (pane.mon !== browserSerial && pane.mon.port) await pane.mon.setBaud(Number(rate.value));
    pane.showConnect();
  });
  bar.append(barName, link, rate, connect, reset, clear);
  pane.showLink = (on, port) => {
    const baud = $("baudRate").value || "115200";
    rate.value = baud;
    rate.disabled = !!pane.usbBusy || !!pane.linking || $("baudRate").disabled;
    rate.title = $("baudRate").title || "Programs uploaded by Microflow talk at 115200 baud";
    const usb = port ? port.comName || "USB" : localSerialPath || "";
    const [kind, text] = pane.usbBusy
      ? ["busy", "Uploading: connects again when it has finished"]
      : pane.linking
        ? ["busy", "Connecting…"]
        : on
          ? ["on", `✓ Connected · ${usb} · ${baud} baud${baud === "115200" ? "" : " (Microflow programs use 115200)"}`]
          : pane.linkError
            ? ["fail", `✗ Not connected: ${pane.linkError}`]
            : ["", "Not connected"];
    link.className = `tw-link ${kind}`;
    link.textContent = text;
  };
  pane.showStatus = () => {
    const s = testWin.status.get(pane.chip.id);
    upState.hidden = !s;
    if (!s) return;
    upState.className = `tw-upstate ${s.kind}`;
    const at = s.kind === "busy" ? "" : ` ${s.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    upState.textContent = s.text + at;
    upState.title = s.detail || s.text;
  };
  pane.showStatus();
  // The connection is the chip's own (seriallink.js), also used by the Console and the
  // Device panel: opened or closed in one place, it shows in all. Local serial (the
  // server's port) of this chip counts too.
  pane.local = () => !pane.mon.port && localSerialFor(pane.chip.id);
  pane.live = () => !!pane.mon.port || pane.local();
  // The Connect button says what it is connected to ("Connected COM19").
  pane.showConnect = () => {
    const port = pane.mon.port;
    pane.showComLabel();
    pane.showBlink();
    swap.hidden = !webSerialSupported || !pane.live() || !!pane.usbBusy || !!pane.linking;
    connect.disabled = !!pane.usbBusy || !!pane.linking;
    if (pane.usbBusy) {
      const method = pane.upload?.querySelector(".method-select")?.value;
      const where = method === "usb" ? $("serialPort")?.value.trim() || "" : port?.comName || "";
      connect.classList.add("tw-connected");
      connect.textContent = `Connected${where ? " " + where : ""}`;
      connect.title = `The upload has ${where || "the port"}: this pane connects again when it has finished`;
      dot.classList.add("on");
      state.textContent = "uploading…";
      input.disabled = send.disabled = reset.disabled = true;
      for (const b of quick.querySelectorAll("button")) b.disabled = true;
      pane.showLink(true, port);
      pane.shownBusy = true;
      return;
    }
    const on = pane.live();
    if (on) pane.linkError = "";
    pane.showLink(on, port);
    if (pane.shownBusy) {
      // The upload has ended: until the pane connects again (testWinAfterUpload).
      pane.shownBusy = false;
      connect.classList.remove("tw-connected");
      state.textContent = on ? "connected" : pane.uploading ? "uploading…" : "not connected";
    }
    const where = port ? port.comName || "" : on ? localSerialPath || "" : "";
    connect.classList.toggle("tw-connected", on);
    connect.textContent = on ? `Connected${where ? " " + where : ""}` : "🔌 Connect terminal";
    connect.title = on
      ? `Connected to ${where || "its port"}: click to disconnect (the USB section uses the same connection)`
      : "Open this chip's USB port (its messages, commands and tests; the USB section uses it too)";
    dot.classList.toggle("on", on);
    if (pane.local()) state.textContent = `Local serial · ${$("baudRate").value} baud`;
    else if (!on && /^Local serial/.test(state.textContent)) state.textContent = pane.uploading ? "uploading…" : "disconnected";
    input.disabled = send.disabled = reset.disabled = !on;
    for (const b of quick.querySelectorAll("button")) b.disabled = !on;
    // The chip on screen: the Device panel's board; another chip: its own.
    const boardId = pane.chip.id === currentChipId() ? $("board").value : pane.chip.board;
    out.dataset.hint = twLogHint(on, port?.getInfo?.().usbVendorId, boards.find((b) => b.id === boardId));
  };
  // The chip's COM port, always in the pane's header: the open port; before it is open,
  // the port an upload over the server PC's USB uses; else the last port chosen in the browser.
  pane.showComLabel = () => {
    const open = pane.mon.port;
    const usb = pane.upload?.querySelector(".method-select")?.value === "usb";
    const chip = chipsOf().find((c) => c.id === pane.chip.id) || pane.chip;
    const server = pane.local()
      ? localSerialPath
      : usb && !open
        ? (chip.id === currentChipId() ? $("serialPort").value : chip.serialPort || "").trim()
        : "";
    const port = server ? null : open || testWin.ports.get(chip.id);
    com.classList.toggle("tw-com-none", !server && !port);
    // The list says it, unless the board hangs on the server's PC (its own port field).
    com.hidden = webSerialSupported && !server;
    pick.hidden = !com.hidden;
    if (open && pane.chosen !== open) pane.chosen = open;
    if (com.hidden && twView().document.activeElement !== pick) pane.showPorts().catch(() => {});
    com.onclick = null;
    com.style.cursor = "";
    if (!port) {
      com.textContent = server || "COM: not chosen yet";
      com.title = server ? `${server}: this chip's port on the PC running Microflow` : "Shows this chip's COM port once you connect its terminal or upload to it";
      return;
    }
    const info = port.getInfo?.() || {};
    const bridge =
      (typeof UART_BRIDGES !== "undefined" && UART_BRIDGES[info.usbVendorId]) ||
      (info.usbVendorId === 0x303a ? "native USB" : "USB");
    // Windows gives the COM number, and the browser does not tell it to a web page: then the
    // board's own Device ID says which one it is (💡 lights its LED). Nothing to type.
    const id = open && open === browserSerial.port && chipLast?.id;
    com.textContent = port.comName || (port.comMaybe?.length ? `${port.comMaybe.join(" or ")}?` : port.comLooking ? "COM…" : `USB${id ? ` · ${id}${comNotes()[id] ? ` (${comNotes()[id]})` : " (COM ?)"}` : ""}`);
    com.onclick = !port.comName && id ? () => askComNote(id, twView()) : null;
    com.style.cursor = com.onclick ? "pointer" : "";
    com.title = port.comName
      ? `${port.comName} · ${bridge}`
      : port.comMaybe?.length
        ? `${bridge}: one of ${port.comMaybe.join(", ")} (alike USB ports that could not be told apart)`
        : `${bridge}${id ? `, Device ID ${id}` : ""}. The browser does not tell a web page the COM number: click to note it.`;
  };
  pane.showCom = () => {
    pane.showConnect();
  };
  const quick = el("div", "test-quick");
  const out = el("pre", "test-log");
  const row = el("div", "test-line");
  const input = el("input");
  input.placeholder = "command, e.g. status · Enter sends";
  const send = el("button", "", "Send");
  row.append(input, send);
  // Its upload section (panels.js uploadArea): filled by testWinUploads().
  pane.upload = el("div", "tw-upload");
  pane.upload.addEventListener("change", () => pane.showComLabel()); // another upload method
  box.append(head, pane.upload, ioPanelBox(), bar, quick, out, row); // ioPanelBox: iopanel.js
  pane.box = box;
  pane.showState = (on, message) => {
    // The connection was lost by itself: the terminal bar says why.
    if (!on && /^Serial read failed: /.test(message)) pane.linkError = `the connection was lost: ${message.slice(20)}`;
    if (on && typeof clearPortMissing === "function") clearPortMissing(); // panels.js
    state.textContent = !on && (pane.uploading || pane.usbBusy) ? "uploading…" : message.replace(/^Web Serial /, "");
    dot.title = state.textContent; // the green dot tells it in 🧪 Test board (no room for the words)
    pane.showCom(); // and the Connect button: "Connected COM19" or Connect
  };
  pane.mon = serialLinkFor(chip.id);
  pane.mon.pane = pane;
  let paint = 0;
  pane.say = (text) => {
    pane.seen += text;
    if (pane.seen.length > 200000) {
      const cut = pane.seen.length - 150000;
      pane.seen = pane.seen.slice(cut);
      pane.cursor = Math.max(0, pane.cursor - cut);
    }
    pane.shown = (pane.shown + text).slice(-40000);
    if (!paint)
      paint = twView().requestAnimationFrame(() => {
        paint = 0;
        const end = out.scrollTop + out.clientHeight >= out.scrollHeight - 8;
        out.textContent = pane.shown;
        if (end) out.scrollTop = out.scrollHeight;
      });
    // The firmware's command list (reply to help): one button per command.
    if (/commands: /.test(text) || (!pane.buttons.length && /commands: /.test(pane.seen.slice(-2000))))
      pane.setButtons(helpButtons(pane.seen.slice(-2000)));
  };
  pane.setButtons = (list) => {
    if (!list.length) return;
    pane.buttons = list;
    const terminal = (project().nodes || []).filter(
      (n) => n.type === "terminal" && n.config?.command && chipIndexes(project()).at.get(n.id) === index,
    );
    quick.replaceChildren(
      ...[...list, ...terminal.map((n) => ({ label: `${n.config.command} <text>`, insert: n.config.command + " " }))].map((c) => {
        const b = el("button", "", c.label);
        b.title = c.send ? `Send "${c.send}"` : `Type "${c.insert}…" in the command line`;
        b.onclick = () => {
          if (c.send) return pane.send(c.send).catch((e) => twNotice(e.message));
          input.value = c.insert;
          input.focus();
        };
        b.disabled = !pane.live();
        return b;
      }),
    );
  };
  // Commands go one after another (Web Serial allows one write at a time; the chip
  // status of the Device panel writes on the same connection).
  pane.write = async (text) => {
    if (pane.local()) return api("serial/send", { text });
    while (pane.mon.writeTask) await pane.mon.writeTask.catch(() => {});
    return pane.mon.send(text);
  };
  let queue = Promise.resolve();
  pane.send = (command) => {
    const job = queue.then(async () => {
      pane.cursor = pane.seen.length; // replies from now on count for the tests
      pane.say(`› ${command}\n`);
      // A command of the program, while the board runs another one (iopanel.js).
      const wrong = flow.nodes.some((n) => n.type === "terminal" && n.config?.command === command.split(" ")[0]) && typeof ioMismatch === "function" && ioMismatch();
      if (wrong) pane.say(`⚠ This goes to another program: ${wrong.text}\n`);
      // A write the port never completes (the board resetting, the port lent to an
      // upload) must not hold up every later command and test.
      let timer;
      await Promise.race([
        pane.write(command + "\n"),
        new Promise((_, reject) => (timer = twLater(() => reject(Error("the board did not take the command within 3 s")), 3000))),
      ]).finally(() => twView().clearTimeout(timer));
    });
    queue = job.catch(() => {});
    return job;
  };
  // Sends a command and returns its reply (the "» " lines), "" when none comes in ms.
  // A reply of several lines (wifi scan) is complete when no new line came for 300 ms.
  pane.ask = async (command, ms = 3000) => {
    await pane.send(command);
    const from = pane.cursor;
    const t0 = Date.now();
    let seenAt = 0,
      last = "";
    while (Date.now() - t0 < ms) {
      await twSleep(50);
      const got = replyOf(pane.seen.slice(from));
      if (got !== last) {
        last = got;
        seenAt = Date.now();
      } else if (got && Date.now() - seenAt >= 300) break;
    }
    return last;
  };
  pane.connect = async (known) => {
    if (pane.mon.port && pane.mon.port === known) return; // opened elsewhere meanwhile
    if (!known && !webSerialSupported)
      throw Error("Web Serial needs Chrome or Edge, on https:// or localhost.");
    let port = known;
    if (!port) port = await twPickPort();
    const other = [...serialLinks.values()].find((l) => l !== pane.mon && l.port === port);
    if (other) throw Error(`That port is open for ${chipsOf().find((c) => c.id === other.chipId)?.name || "another chip"} already.`);
    await twComBefore(port);
    await pane.mon.connect(Number($("baudRate").value) || 115200, port);
    // Its start-up lines (the chip on screen: app.js serialHello asks) and its command
    // list (older firmware: unknown command).
    if (pane.mon !== browserSerial) twLater(() => pane.mon.port && pane.send("hello").catch(() => {}), 1500);
    twLater(() => pane.mon.port && pane.send("help").catch(() => {}), 2300);
  };
  connect.onclick = twAttempt(async () => {
    if (pane.mon.port) return pane.mon.disconnect();
    if (pane.local()) return void (await api("serial/disconnect", {})); // its event updates every place
    // Always the browser's list: the port used last can be another board's (an ESP32-S3
    // tested before this ESP8266, both still plugged in), and that would not show.
    pane.linkError = "";
    pane.linking = true;
    pane.showConnect();
    try {
      await pane.connect(null);
    } catch (e) {
      pane.linkError = e.name === "NotFoundError" ? "no port was chosen." : `${e.message} If PuTTY or the Arduino Serial Monitor is open, close it: a port serves one program at a time.`;
    } finally {
      pane.linking = false;
      pane.showConnect();
    }
  });
  reset.onclick = twAttempt(async () => {
    pane.say(`— ⟲ rebooting ${pane.chip.name} —\n`);
    if (pane.local()) await api("serial/reset", {});
    else if (pane.mon.port?.native) await pane.send("reboot"); // the chip's own USB has no reset line
    else await pane.mon.reset();
    // ▶ Start real of the chip on screen goes on after it (emulate.js).
    if (pane.chip.id === currentChipId() && typeof emuResume === "function") emuResume().catch(() => {});
  });
  clear.onclick = () => {
    pane.shown = "";
    out.textContent = "";
  };
  const go = twAttempt(async () => {
    const c = input.value.trim();
    if (!c) return;
    input.value = "";
    await pane.send(c);
  });
  send.onclick = go;
  input.addEventListener("keydown", (e) => e.key === "Enter" && go());
  // Connected already (Console or Device panel): shown so at once, with its commands.
  pane.showState(!!pane.mon.port, pane.mon.port ? "connected" : "not connected");
  if (pane.live()) twLater(() => pane.live() && pane.send("help").catch(() => {}), 300);
  return pane;
}
const project = () => (typeof flow !== "undefined" ? flow : { nodes: [], edges: [] });

// 🧪 Test board in the editor: the USB section, the terminal and the tests. The board's own
// row (port, broker, ↥ Upload) and its inputs and outputs are only in 🧪 Upload & Test
// (pair.js), where the same pane shows them (style.css .test-only hides them here).
function openTestWindow() {
  if (!webSerialSupported)
    return toast("The Test window needs Web Serial: open Microflow in Chrome or Edge (https:// or localhost).");
  if (!testWin.dialog) {
    const dialog = el("dialog", "board-dialog test-dialog");
    dialog.setAttribute("aria-label", "Test board");
    const head = el("div", "modal-head");
    const title = el("strong", "", "🧪 Test board");
    const float = el("button", "", "⧉ Float");
    float.title = "Open the Test window in its own browser window, e.g. on another monitor (the ports stay connected)";
    float.onclick = floatTestWindow;
    const close = el("button", "", "✕");
    close.title = "Close (the ports stay open until you Disconnect or reload)";
    close.onclick = () => dialog.close();
    const buttons = el("div", "test-head-buttons");
    buttons.append(float, close);
    head.append(title, buttons);
    const body = el("div", "test-body test-only");
    dialog.append(head, body);
    head.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest("button")) return;
      const box = dialog.getBoundingClientRect();
      const dx = event.clientX - box.left,
        dy = event.clientY - box.top;
      head.setPointerCapture(event.pointerId);
      head.onpointermove = (e) => {
        dialog.style.left = Math.max(0, Math.min(innerWidth - 120, e.clientX - dx)) + "px";
        dialog.style.top = Math.max(0, Math.min(innerHeight - 40, e.clientY - dy)) + "px";
      };
      head.onpointerup = head.onpointercancel = () => (head.onpointermove = null);
    });
    document.body.append(dialog);
    testWin.dialog = dialog;
    testWin.body = body;
  }
  testWinBuild();
  if (testFloated()) return testWin.win.focus(); // already in its own window
  const dialog = testWin.dialog;
  if (!dialog.open) dialog.show();
  if (!dialog.style.left) {
    const box = dialog.getBoundingClientRect();
    dialog.style.left = Math.max(10, (innerWidth - box.width) / 2) + "px";
    dialog.style.top = Math.max(10, (innerHeight - box.height) / 3) + "px";
  }
}
// ⧉ Float: the window's content moves into a browser window of its own (drag it to
// another monitor). The code and the serial ports stay in this page, so the chips stay
// connected; closing that window, or ◧ Dock, brings the content back here.
function floatTestWindow() {
  if (testFloated()) return testWin.win.focus();
  const win = window.open("", "microflowTestWindow", "popup,width=1150,height=850");
  if (!win) return twNotice("The browser blocked the new window: allow pop-ups for Microflow.");
  const doc = win.document;
  doc.title = "Test board · Microflow";
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const copy = doc.createElement("link");
    copy.rel = "stylesheet";
    copy.href = new URL(link.getAttribute("href"), location.href).href;
    doc.head.append(copy);
  }
  doc.body.className = "test-window";
  const head = doc.createElement("div");
  head.className = "test-float-head";
  const title = doc.createElement("strong");
  title.textContent = `🧪 Test board · ${$("flowName")?.value || "Microflow"}`;
  const dock = doc.createElement("button");
  dock.textContent = "◧ Dock";
  dock.title = "Bring the Test window back into the Microflow page";
  dock.onclick = dockTestWindow;
  head.append(title, dock);
  doc.body.replaceChildren(head, testWin.body); // moved, with its handlers
  testWin.win = win;
  testWin.dialog.close();
  win.addEventListener("pagehide", dockTestWindow);
  win.focus();
}
function dockTestWindow() {
  const win = testWin.win;
  if (!win) return;
  testWin.win = null;
  // Ports opened through the floated window's own port list close with it.
  for (const p of testWin.panes)
    if (p.mon.port?.floatedOnly) {
      p.mon.disconnect().catch(() => {});
      p.say("— the port closed with the floated window: click Connect —\n");
    }
  testWin.dialog.append(testWin.body);
  if (!win.closed) win.close();
  if (!testWin.dialog.open) testWin.dialog.show();
}
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => testWin.win?.close());
// The upload sections: the chip on screen gets its section (method, ↥ Upload, result;
// Program details folded); the others a button that brings that chip on screen first
// (its board, port and Device ID are then in the Device panel) and shows its section.
// Every pane gets its chip's own upload section (method, green ↥ Upload, result;
// Program details folded). A section is built from the Device panel (board, port,
// Device ID), so the chips are shown one at a time while theirs is built, the chip
// that was on screen last (the editor ends on it). ↥ Upload in a pane brings its chip
// on screen again and uploads with its settings at that moment (panels.js).
let twBuilding = null; // the latest run: an older one stops
// One upload at a time (the server allows one): while one runs, every other ↥ Upload
// in the window is greyed out, and comes back when it ends. Follows the toolbar's
// Upload button, which every upload path disables while it runs (panels.js, webflash.js).
function twSyncUploadButtons() {
  if (!$("upload")?.disabled) syncSerialLinkSoon(); // the chip on screen may have changed meanwhile
  if (typeof testWin === "undefined" || !testWin.body) return;
  const busy = !!$("upload")?.disabled;
  for (const b of testWin.body.querySelectorAll(".tw-upload button.primary")) {
    if (busy && !b.disabled) {
      b.disabled = true;
      b.dataset.waiting = "1";
      b.dataset.title = b.title;
      b.title = "Another upload is running: this one can start when it has finished";
    } else if (!busy && b.dataset.waiting) {
      b.disabled = false;
      b.title = b.dataset.title || "";
      delete b.dataset.waiting;
      delete b.dataset.title;
    }
  }
}
if (typeof document !== "undefined" && typeof MutationObserver !== "undefined" && document.getElementById("upload"))
  new MutationObserver(twSyncUploadButtons).observe(document.getElementById("upload"), { attributes: true, attributeFilter: ["disabled"] });
// fresh: without the result of the last upload.
async function testWinUploads(fresh = false) {
  if (!PANE) return; // the editor's window has no upload section
  if (typeof uploadArea !== "function") return;
  const run = (twBuilding = testWin.building = {});
  try {
    for (const pane of testWin.panes) {
      if (run !== twBuilding) return;
      // Being uploaded: keep its progress and result.
      if (pane.upload.querySelector(".upload-row button:disabled, .ota-progress:not([hidden])") && $("upload").disabled) continue;
      const last = fresh ? null : pane.upload.querySelector(".result-head")?.cloneNode(true); // ✓ uploaded / ✗ failed
      pane.upload.replaceChildren(el("p", "muted", "Preparing the upload…"));
      let area;
      try {
        area = await uploadArea(true);
        pane.misfit = false;
      } catch (e) {
        // A pin or part that this board does not have (iopanel.js), or something else.
        const board = $("board").value;
        const errors = (await api("analyze", { flow: chipFlow(), board }).catch(() => null))?.errors || [];
        if (!errors.length && e.status === 400) errors.push(e.detail || e.message);
        pane.misfit = errors.length > 0;
        // For the line above the pane: which pin, by name.
        const first = misfitRows(errors)[0];
        pane.misfitSays = first?.what ? `${first.what}: ${/(?:GPIO|pin) \d+/.exec(first.why)?.[0] || "its pin"} cannot be used on this board` : "see below what is missing";
        area = errors.length ? misfitCard(errors, shortBoard(board)) : el("p", "result-head fail", "✗ " + e.message);
      }
      if (run !== twBuilding) return; // a newer run owns the panes now
      pane.box.classList.toggle("has-misfit", pane.misfit);
      if (last) (area.querySelector?.(".upload-result") || area).append?.(last);
      pane.upload.replaceChildren(area);
      pane.showComLabel(); // the upload method, and with it the port
      twSyncUploadButtons(); // built while another upload runs: greyed out too
    }
  } finally {
    // The connection stays that of the chip that was on screen (seriallink.js).
    if (testWin.building === run) testWin.building = null;
    syncSerialLinkSoon();
  }
}
// One pane per chip (kept while the chips stay the same), then the tests.
function testWinBuild() {
  const chips = chipsOf();
  const same =
    testWin.panes.length === chips.length && testWin.panes.every((p, i) => p.chip.id === chips[i].id);
  if (!same) {
    syncSerialLink(); // chips no longer in the project let their ports go
    testWin.panes = chips.map((c, i) => testPane(c, i));
  }
  testWin.panes.forEach((p, i) => (p.chip = chips[i]));
  const grid = el("div", "test-panes");
  // Chips side by side: chip 1 on the left, chip 2 on the right (two per row).
  grid.style.gridTemplateColumns = `repeat(${Math.min(2, testWin.panes.length)}, minmax(0, 1fr))`;
  grid.append(...testWin.panes.map((p) => p.box));
  testWin.notice = el("p", "tw-notice");
  testWin.notice.hidden = true;
  // (A tooltip, not a paragraph: the window stays compact.)
  grid.title =
    "The board's messages and commands on its own USB port (Web Serial). Debug builds answer many commands; Release builds: help, status, hello, io, wifi, reboot.";
  testWin.body.replaceChildren(
    testWin.notice,
    grid,
    ...(PANE ? [] : [autoTestBox(), testScriptsBox()]), // a window of a pair: the board only (pair.js)
  );
}
// One button per test: on all chips (or the chosen one), once, or again every few
// seconds (Repeat) until ■ Stop. The table keeps each chip's last result and counts.
// Cross-chip tests (messages, Debug values, the GPIO wire) run their ready-made script.
function quickTestsBox(presets) {
  const box = el("div", "tw-quick");
  const head = el("div", "test-pane-head");
  const who = el("select");
  who.title = "Which chips the test runs on";
  who.append(Object.assign(el("option", "", "All chips"), { value: "all" }));
  testWin.panes.forEach((p, i) => who.append(Object.assign(el("option", "", `${i + 1} · ${p.chip.name}`), { value: String(i) })));
  const repeat = Object.assign(el("input"), { type: "checkbox" });
  const every = el("select");
  for (const s of [2, 5, 10, 30, 60]) every.append(Object.assign(el("option", "", `${s} s`), { value: String(s) }));
  every.value = "5";
  const repeatLabel = el("label", "tw-repeat");
  repeatLabel.append(repeat, " Repeat every ", every);
  repeatLabel.title = "Keep running the test until ■ Stop";
  const state = el("span", "muted", "");
  const stop = el("button", "", "■ Stop");
  stop.disabled = true;
  head.append(el("strong", "", "Quick tests"), who, repeatLabel, stop, state);
  const buttons = el("div", "test-quick tw-quick-buttons");
  const table = el("table", "tw-quick-table");
  table.hidden = true;
  const rows = new Map(); // "test|chip" → { tr, pass, fail }
  const row = (label, chipName) => {
    const key = `${label}|${chipName}`;
    if (!rows.has(key)) {
      const tr = el("tr");
      tr.append(el("td", "", label), el("td", "", chipName), el("td", "tw-mark"), el("td", "tw-text"), el("td", "tw-count"), el("td", "muted"));
      table.append(tr);
      rows.set(key, { tr, pass: 0, fail: 0 });
    }
    return rows.get(key);
  };
  const show = (label, chipName, result, text) => {
    table.hidden = false;
    const r = row(label, chipName);
    if (result === "pass") r.pass++;
    if (result === "fail") r.fail++;
    const [, , mark, txt, count, at] = r.tr.children;
    r.tr.className = `tw-${result}`;
    mark.textContent = result === "pass" ? "✓" : result === "fail" ? "✗" : "–";
    txt.textContent = text;
    count.textContent = r.pass + r.fail ? `✓ ${r.pass} · ✗ ${r.fail}` : "";
    at.textContent = new Date().toLocaleTimeString();
  };
  const panesFor = () => (who.value === "all" ? testWin.panes : [testWin.panes[Number(who.value)]]);
  // One round of a test: each chip (connected or not), or the script once.
  const round = async (test, state) => {
    // A Terminal command on its chip: send it, wait for its one Debug line.
    if (test.line) {
      const p = testWin.panes[test.chip];
      if (!p?.live()) return show(test.label, p?.chip.name || "?", "skip", "not connected: click Connect in its pane");
      await p.send(test.command);
      const re = new RegExp(`^${escapeRegExp(test.line)}: (.*)$`, "m");
      const t0 = Date.now();
      let m = null;
      while (!state.stop && Date.now() - t0 < test.wait && !(m = re.exec(p.seen.slice(p.cursor)))) await twSleep(100);
      if (m) p.cursor += m.index + m[0].length;
      if (!m) return show(test.label, p.chip.name, state.stop ? "skip" : "fail", state.stop ? "stopped" : `no "${test.line}" line within ${test.wait / 1000} s`);
      const bad = /NO REPLY|error|fail/i.test(m[1]);
      return show(test.label, p.chip.name, bad ? "fail" : "pass", m[1].trim());
    }
    if (test.script) {
      const steps = parseTestScript(test.script, testWin.panes.length);
      const failed = [];
      const r = await runTestScript(steps, twIo(state), (s, st, detail) => st === "fail" && failed.push(`${s.text}: ${detail}`));
      const where = testWin.panes.length === 1 ? testWin.panes[0].chip.name : "all chips";
      const why = (failed[0] || "failed") + (test.hint ? ` · ${test.hint}` : "");
      show(test.label, where, r.fail ? "fail" : "pass", r.fail ? why : `${r.pass} check${r.pass === 1 ? "" : "s"} passed`);
      return;
    }
    for (const p of panesFor()) {
      if (state.stop) return;
      if (!p.live()) {
        show(test.label, p.chip.name, "skip", "not connected: click Connect in its pane");
        continue;
      }
      const reply = await p.ask(test.command, test.wait || 3000).catch((e) => `error: ${e.message}`);
      const v = reply ? test.judge(reply) : { result: "fail", text: "no answer (is it a Microflow build? try Connect again)" };
      show(test.label, p.chip.name, v.result, v.text);
    }
  };
  const go = async (test) => {
    const run = { stop: false };
    stop.disabled = false; // at once: ■ Stop works while the previous run ends
    stop.onclick = () => (run.stop = true);
    await twTakeOverRun(); // another test or script: stop it first
    testWin.run = run;
    for (const b of buttons.children) b.classList.toggle("running", b.dataset.id === test.id);
    try {
      let n = 0;
      do {
        n++;
        stateText(`${test.label}${repeat.checked ? ` · round ${n}` : ""}…`);
        await round(test, run);
        if (!repeat.checked || run.stop) break;
        const until = Date.now() + Number(every.value) * 1000;
        while (!run.stop && repeat.checked && Date.now() < until) await twSleep(100);
      } while (!run.stop && repeat.checked);
      stateText(run.stop ? `${test.label}: stopped after ${n} round${n === 1 ? "" : "s"}` : `${test.label}: done${n > 1 ? ` (${n} rounds)` : ""}`);
    } finally {
      if (testWin.run === run) testWin.run = null; // a newer run keeps its own
      stop.disabled = true;
      for (const b of buttons.children) b.classList.remove("running");
    }
  };
  const stateText = (t) => (state.textContent = t);
  const cross = presets
    .filter((p) => /Messages between|Debug values|Wire test/.test(p.name))
    .map((p) => ({
      id: p.name,
      label: /^Messages/.test(p.name) ? "Chips talk" : /^Wire test/.test(p.name) ? "GPIO wire" : "Debug values",
      title: p.name,
      script: p.text,
      // The wire test needs a real wire: a failure says so (the script's comments
      // are only in the tooltip).
      hint: /^Wire test/.test(p.name)
        ? "needs a wire: chip 1 GPIO 4 to chip 2 GPIO 4, and GND to GND (Debug builds)"
        : "",
    }));
  // The flow's own test commands (e.g. "test"): one button each.
  const own = presets
    .filter((p) => p.command)
    .map((p) => ({ id: p.name, label: p.command, title: `${p.name}: sends "${p.command}", waits for its "${p.line}" line; ✗ when it says NO REPLY or error`, command: p.command, chip: p.chip, line: p.line, wait: 8000 }));
  for (const t of [...own, ...QUICK_TESTS, ...cross]) {
    const b = el("button", "", t.label);
    b.dataset.id = t.id;
    b.title = t.title + (t.script ? `\n\n${t.script}` : "");
    b.onclick = () => go(t).catch((e) => twNotice(e.message));
    buttons.append(b);
  }
  const clear = el("button", "", "Clear results");
  clear.onclick = () => {
    rows.clear();
    table.replaceChildren();
    table.hidden = true;
  };
  head.append(clear);
  box.append(head, buttons, table);
  return box;
}
// The script runner's link to the panes (Tests ▶ Run and the cross-chip quick tests).
function twIo(state) {
  return {
    send: (k, c) => {
      const p = testWin.panes[k];
      if (!p.live()) throw Error(`${p.chip.name} is not connected: click Connect in its pane.`);
      return p.send(c);
    },
    expect: (k, re, ms) =>
      new Promise((resolve) => {
        const p = testWin.panes[k];
        const t0 = Date.now();
        const look = () => {
          const rest = p.seen.slice(p.cursor);
          const m = re.exec(rest);
          if (m) {
            p.cursor += m.index + m[0].length;
            const from = rest.lastIndexOf("\n", m.index) + 1;
            const to = rest.indexOf("\n", m.index + m[0].length);
            return resolve(rest.slice(from, to < 0 ? undefined : to));
          }
          if (state.stop || Date.now() - t0 >= ms) return resolve(null);
          twLater(look, 50);
        };
        look();
      }),
    sleep: twSleep,
    stopped: () => state.stop,
  };
}
// Before a test or script starts: the one running is asked to stop, and given 3 s at
// most (a run stuck on a board that does not answer must not block every later one).
async function twTakeOverRun() {
  const old = testWin.run;
  if (!old) return;
  old.stop = true;
  const t0 = Date.now();
  while (testWin.run === old && Date.now() - t0 < 3000) await twSleep(50);
  if (testWin.run === old) testWin.run = null;
}
function testScriptsBox() {
  const box = el("section", "test-scripts");
  const head = el("div", "test-pane-head");
  const pick = el("select");
  const presets = testPresets(project());
  const saved = localStorage.getItem("mfTestScript") || "";
  for (const [i, p] of presets.entries()) pick.append(Object.assign(el("option", "", p.name), { value: String(i) }));
  pick.append(Object.assign(el("option", "", "My script (kept in this browser)"), { value: "mine" }));
  const run = el("button", "primary", "▶ Run");
  const stop = el("button", "", "■ Stop");
  stop.disabled = true;
  head.append(el("strong", "", "Tests"), pick, run, stop);
  const text = el("textarea", "test-script");
  text.rows = 7;
  text.spellcheck = false;
  const help = el(
    "p",
    "muted",
    "1> command sends to chip 1 · 2? text waits until chip 2 prints it (3 s; /regex/ and a time in ms at the end, e.g. 2? /GPIO 4 = 1/ 5000) · wait 500 · # comment",
  );
  const results = el("ol", "tw-results");
  const choose = () => {
    text.value = pick.value === "mine" ? saved || "1> status\n1? /· id/" : presets[Number(pick.value)].text;
  };
  pick.onchange = choose;
  choose();
  text.oninput = () => {
    if (pick.value !== "mine") pick.value = "mine";
    localStorage.setItem("mfTestScript", text.value);
  };
  run.onclick = twAttempt(async () => {
    const steps = parseTestScript(text.value, testWin.panes.length);
    if (!steps.length) throw Error("The script has no steps.");
    const state = { stop: false };
    run.disabled = true;
    stop.disabled = false; // at once: ■ Stop works while the previous run ends
    stop.onclick = () => (state.stop = true);
    await twTakeOverRun(); // a quick test (or an earlier script): stop it first
    testWin.run = state;
    results.replaceChildren();
    const rows = new Map();
    for (const s of steps) {
      const li = el("li", "", s.text);
      rows.set(s, li);
      results.append(li);
    }
    try {
      const r = await runTestScript(
        steps,
        twIo(state),
        (s, st, detail) => {
          const li = rows.get(s);
          li.className = `test-${st}`;
          li.textContent = `${st === "pass" ? "✓" : st === "fail" ? "✗" : st === "stop" ? "■" : "›"} ${s.text}${detail ? "  —  " + detail : ""}`;
        },
      );
      const sum = el("li", r.fail ? "test-fail" : "test-pass", r.fail ? `${r.fail} failed, ${r.pass} passed` : `All ${r.pass} checks passed`);
      results.append(sum);
    } finally {
      run.disabled = false;
      stop.disabled = true;
      if (testWin.run === state) testWin.run = null; // a newer run keeps its own
    }
  });
  box.append(quickTestsBox(presets), head, text, help, results);
  return box;
}
if (typeof document !== "undefined" && document.getElementById("testWindow")) {
  document.getElementById("testWindow").onclick = openTestWindow;
}
