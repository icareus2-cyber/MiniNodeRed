// Board Doctor (the Diagnostic program): what the page (public/diagnostic.html), the
// firmware (lib/doctorfw.js) and the tests share: the list of tests, the flow the board
// runs, the upload settings, and reading the board's answers. No DOM here.
const DoctorCore = (() => {
  // The automatic tests, in running order. Menu number on the board = place in the list.
  const TESTS = [
    { id: "chip", name: "Chip and flash size", what: "The chip is the one the program is for, and its flash memory is as big as the program needs." },
    { id: "reset", name: "Last restart", what: "Why the board last started: a crash, a watchdog or weak power is reported." },
    { id: "cpu", name: "CPU arithmetic", what: "Whole-number and decimal calculations with known answers." },
    { id: "cores", name: "CPU cores", what: "The same calculation on each CPU core must give the right answer." },
    { id: "clock", name: "Clock speed", what: "The CPU clock is compared with the crystal's timer." },
    { id: "heap", name: "Memory management", what: "The heap has no damaged blocks and enough free memory." },
    { id: "ram", name: "RAM", what: "Four patterns are written to free RAM and read back." },
    { id: "psram", name: "PSRAM", what: "The extra memory, if the module has it: every free word is written and read back." },
    { id: "flash", name: "Flash reading", what: "The program's flash is read twice; both checksums must match." },
    { id: "flashrw", name: "Flash writing", what: "One spare 4 KB block is erased, written, checked and put back." },
    { id: "nvs", name: "Saved settings", what: "A value is stored in the settings area (NVS) and read back." },
    { id: "rng", name: "Random numbers", what: "The hardware random generator gives balanced, different numbers." },
    { id: "temp", name: "Chip temperature", what: "The chip's own thermometer." },
    { id: "wifi", name: "WiFi radio", what: "The connection to your router, or a scan for networks near the board." },
    { id: "ble", name: "Bluetooth radio", what: "The Bluetooth controller is running." },
    { id: "pins", name: "Pins (safe check)", what: "Each free pin is pulled up and down by the chip's own weak resistors. Nothing is driven, so wired parts are safe; a wired pin may give a warning." },
  ];
  // The speed tests on the board. The links (USB, MQTT, Bluetooth) are timed by the page.
  const SPEEDS = [
    { id: "cpu", name: "CPU, whole numbers" },
    { id: "float", name: "CPU, decimals" },
    { id: "ram", name: "RAM copy" },
    { id: "psram", name: "PSRAM copy" },
    { id: "flash", name: "Flash read" },
    { id: "wifi", name: "WiFi: time to reach the broker" },
  ];
  // What each chip can be expected to reach in these tests: [lowest, highest], in the
  // test's unit. ESTIMATES (clock speed, decimal unit, memory bus), checked against one
  // measured ESP32-S3; the page adds the user's own measurements of other boards.
  // (None for WiFi: that time is the network's, not the chip's.)
  const SPEED_UNITS = { cpu: "million operations/s", float: "million operations/s", ram: "MB/s", psram: "MB/s", flash: "MB/s" };
  const SPEED_RANGES = {
    cpu: { ESP32: [130, 165], "ESP32-S3": [150, 165], "ESP32-C3": [50, 85], "ESP32-C6": [50, 85] },
    float: { ESP32: [30, 42], "ESP32-S3": [36, 42], "ESP32-C3": [1.5, 4], "ESP32-C6": [1.5, 4] },
    ram: { ESP32: [150, 400], "ESP32-S3": [330, 420], "ESP32-C3": [150, 330], "ESP32-C6": [150, 330] },
    psram: { ESP32: [5, 15], "ESP32-S3": [10, 45] },
    flash: { ESP32: [6, 14], "ESP32-S3": [8, 16], "ESP32-C3": [5, 12], "ESP32-C6": [5, 14] },
  };
  // The chip's family, from the model the board reports ("ESP32-D0WD-V3" is an ESP32).
  const chipFamily = (model) => /ESP32-(?:S2|S3|C3|C6|P4)/.exec(model || "")?.[0] || (/^ESP32/.test(model || "") ? "ESP32" : "");
  // The comparison under a speed test: a lane for each chip and the scale's end. mine:
  // this board's value (or null); measured: { chip: { mac: value } } from this browser,
  // of which this board (its mac) is left out.
  function speedLanes(id, mine, measured = {}, mac = "") {
    if (!SPEED_RANGES[id]) return null;
    const lanes = Object.entries(SPEED_RANGES[id]).map(([chip, range]) => {
      const own = Object.entries(measured[chip] || {}).filter(([m, v]) => m !== mac && v > 0).map(([, v]) => v);
      return { chip, range, own: own.length ? [Math.min(...own), Math.max(...own)] : null, boards: own.length };
    });
    return { lanes, max: 1.08 * Math.max(mine || 0, ...lanes.flatMap((l) => [...l.range, ...(l.own || [])])) };
  }
  const DEVICE_ID = "board-doctor";
  const BLE_NAME = "Board Doctor";
  // The program: Bluetooth lines go to the doctor's commands, the answers go back. USB
  // and MQTT reach the same commands through the test terminal of a debug build.
  const flow = (board) => ({
    name: "Board Doctor",
    board,
    nodes: [
      { id: "phone", type: "ble-phone", label: "Bluetooth", name: "BT", x: 60, y: 120, config: { name: BLE_NAME } },
      {
        id: "doctor",
        type: "arduino",
        label: "Board Doctor",
        name: "DOCTOR",
        x: 340,
        y: 120,
        config: { vars: "", setup: "", message: "String reply = mfDoctorLine(value);\nif (reply.length()) send(reply);", loop: "", error: "" },
      },
    ],
    edges: [
      { from: "phone", to: "doctor" },
      { from: "doctor", to: "phone" },
    ],
  });
  // The broker address for the board: what was typed, else the Broker URL's host unless
  // that means "this PC" (the board cannot use 127.0.0.1).
  const brokerHost = (form) => {
    const typed = String(form.host || "").trim();
    if (typed) return typed;
    const host = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/?#]+)/i.exec(String(form.brokerUrl || "").trim())?.[1] || "";
    return /^(127\.|localhost$|\[?::1|0\.0\.0\.0$)/.test(host) ? "" : host;
  };
  // …and its port: the editor's, else the Broker URL's.
  const brokerPort = (form) => {
    const m = /^(mqtts?|tls|ssl|tcp):\/\/[^/]*?(?::(\d+))?\/?$/i.exec(String(form.brokerUrl || "").trim());
    return Number(form.port) || Number(m?.[2]) || (/^(mqtts|tls|ssl)$/i.test(m?.[1] || "") ? 8883 : 1883);
  };
  // Which kind of broker an address is: "local" (this PC or this network) or "public".
  const brokerKind = (url) => {
    const host = (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/?#]+)/i.exec(String(url || "").trim())?.[1] || "").toLowerCase();
    return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$|\[)|\.(local|lan|home)$/.test(host) || (host && !host.includes(".")) ? "local" : "public";
  };
  // Upload settings from the page's form. Without WiFi the program works over USB and
  // Bluetooth; without a broker, over WiFi update too. doctor: true = the Doctor itself.
  function settings(form, { doctor = true } = {}) {
    const wifi = !!String(form.ssid || "").trim();
    const host = brokerHost(form);
    const mqtt = wifi && !!host;
    return {
      board: form.board,
      serialPort: form.serialPort || "",
      ssid: form.ssid || "",
      password: form.password || "",
      host,
      port: brokerPort(form),
      username: form.username || "",
      mqttPassword: form.mqttPassword || "",
      deviceId: String(form.deviceId || "").trim() || DEVICE_ID,
      telemetry: true,
      profile: "debug",
      network: wifi,
      mqtt,
      // Remote update stays on, so the next program can come over WiFi or MQTT too.
      ota: wifi,
      otaVia: mqtt ? "both" : "lan",
      ...(doctor ? { doctor: { psram: form.psram || "auto" } } : {}),
    };
  }
  // Why an update cannot start (shown on its card), or "".
  function updateProblem(method, form) {
    if (method === "usb") return form.serialPort ? "" : "Choose the board's USB port.";
    if (!String(form.ssid || "").trim()) return "Enter your WiFi name first: the new program needs it to stay reachable.";
    if (method === "lan")
      return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(form.ip || "").trim()) ? "" : "Enter the board's IP address (connect once over USB to read it).";
    if (!String(form.brokerUrl || "").trim()) return "Broker not installed: press Set up.";
    if (!brokerHost(form)) return "Enter a Broker URL the board can reach too (not 127.0.0.1).";
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(String(form.targetId || form.deviceId || DEVICE_ID).trim())) return "Device ID: letters, digits, - and _ only.";
    return "";
  }
  // The board's WiFi in words, from its answer to "doctor net".
  function wifiText(net) {
    if (!net) return "";
    if (net.ip) return `WiFi IP ${net.ip}`;
    if (net.ssid === "") return "no WiFi in this program";
    if (net.st === 1) return `WiFi network ${net.ssid} not found (2.4 GHz only: check the name)`;
    if (net.st === 4) return `WiFi ${net.ssid}: the router refused (check the password)`;
    return net.ssid ? `WiFi ${net.ssid}: not connected (check the name and password)` : "WiFi not connected";
  }
  // The saved flows for the Program menu, newest first. Several can have one name: the
  // newest stays in the list, the others go to "older" with their dates.
  function programs(flows) {
    const when = (f) => (Number.isNaN(Date.parse(f.updated)) && !Number(f.updated) ? 0 : new Date(f.updated).getTime());
    const list = [...flows].sort((a, b) => when(b) - when(a));
    const name = (f) => (String(f.name || "").trim() || "Unnamed flow") + (f.mine === false && f.owner ? ` (${f.owner})` : "");
    const newest = [];
    const older = [];
    const seen = new Set();
    const labels = new Set();
    for (const f of list) {
      const key = name(f).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        newest.push({ id: f.id, label: name(f) });
        continue;
      }
      const date = when(f) ? new Date(when(f)).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "no date";
      let label = `${name(f)} · saved ${date}`;
      for (let k = 2, base = label; labels.has(label); k++) label = `${base} (${k})`; // saved in the same minute
      labels.add(label);
      older.push({ id: f.id, label });
    }
    return { newest, older };
  }
  // Collects text from a link and gives whole lines, without the terminal's "» ".
  function lineReader(onLine) {
    let rest = "";
    return (text) => {
      rest += text;
      const parts = rest.split(/\r?\n/);
      rest = parts.pop().slice(-8192);
      for (const p of parts) onLine(p.replace(/^» ?/, ""));
    };
  }
  // A line from the board: its answer as an object, or null for other text.
  function parse(line) {
    const at = line.indexOf('{"dr":');
    if (at < 0) return null;
    try {
      return JSON.parse(line.slice(at));
    } catch {
      return null;
    }
  }
  // Is this answer the one to that command?
  function answers(reply, command) {
    const [, verb, arg] = command.split(/\s+/);
    if (reply.dr === "error") return true;
    if (verb === "run" || verb === "speed") return reply.dr === (verb === "run" ? "test" : "speed") && reply.t === arg;
    if (verb === "echo") return reply.dr === "echo" && reply.d === command.split(/\s+/).slice(2).join(" ");
    if (verb === "pin") return reply.dr === "pin" && String(reply.p) === arg;
    return reply.dr === verb;
  }
  const RESULT = { pass: "PASS", warn: "WARNING", fail: "FAIL", skip: "SKIPPED" };
  // The verdict over a run's results ({ id: { r } }). A pass says what was tested only.
  function verdict(results) {
    const list = TESTS.map((t) => results[t.id]).filter(Boolean);
    const count = (r) => list.filter((x) => x.r === r).length;
    const n = { pass: count("pass"), warn: count("warn"), fail: count("fail"), skip: count("skip"), total: TESTS.length, done: list.length };
    if (n.fail) return { ...n, state: "fail", text: `FAIL: ${n.fail} test${n.fail > 1 ? "s" : ""} failed` };
    if (n.done < n.total) return { ...n, state: "part", text: `${n.done} of ${n.total} tests done` };
    return n.warn
      ? { ...n, state: "warn", text: `PASS with ${n.warn} warning${n.warn > 1 ? "s" : ""}` }
      : { ...n, state: "pass", text: "PASS: every automatic test passed" };
  }
  return { TESTS, SPEEDS, SPEED_UNITS, SPEED_RANGES, chipFamily, speedLanes, DEVICE_ID, BLE_NAME, RESULT, flow, brokerHost, brokerKind, settings, updateProblem, wifiText, programs, lineReader, parse, answers, verdict };
})();
if (typeof module !== "undefined") module.exports = DoctorCore;
