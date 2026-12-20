// The phone app: an Android phone as a device for Microflow control panels.
// It keeps an event stream open to Microflow (/api/phone/<panel>/live) for the panel's
// commands, and sends what it has: camera pictures (/picture), its GPS position, what
// the Bluetooth device answers, its state and a log line per command (/publish).
// Microflow publishes them on microflow/<phone ID>/… over the panel's broker
// (lib/phonedevice.js). Bluetooth: Web Bluetooth to the Nordic UART service of an ESP32
// running a BLE phone node (lib/blefw.js); lines of text both ways.
/* global api */
const $ = (id) => document.getElementById(id);
const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"; // Nordic UART service
const NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // the phone writes here
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // the device notifies here
const SAVED = "mf-phone-setup";
const cfg = Object.assign(
  { panel: "", phone: "phone-" + Math.random().toString(36).slice(2, 6), every: 0, size: "640", facing: "environment", gps: true },
  (() => {
    try {
      return JSON.parse(localStorage.getItem(SAVED) || "{}");
    } catch {
      return {};
    }
  })(),
);
const save = () => localStorage.setItem(SAVED, JSON.stringify(cfg));
const run = {
  on: false,
  source: null,
  stream: null,
  track: null,
  timer: null,
  watch: null,
  wake: null,
  busy: false,
  gps: null,
  gpsSent: null,
  torch: false,
  battery: null,
  lastCommand: "",
  stateTimer: null,
  ble: { device: null, rx: null, buffer: "", last: "", queue: Promise.resolve(), wanted: false, retry: null },
};
// ── Small helpers ──
function log(text, bad = false) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  if (bad) li.className = "err";
  $("log").prepend(li);
  while ($("log").children.length > 40) $("log").lastChild.remove();
}
function chip(id, state, text) {
  const c = $(id);
  c.className = "chip" + (state ? " " + state : "");
  c.textContent = text;
}
const base = () => `/api/phone/${encodeURIComponent(cfg.panel)}`;
const publish = (kind, payload) => api(`phone/${encodeURIComponent(cfg.panel)}/publish`, { phone: cfg.phone, kind, payload });
const message = (e) => String(e?.message || e).replace(/ \((GET|POST) \/api\/[^)]*\)$/, "");
// ── Setup ──
async function load() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/phone/sw.js", { scope: "/phone/" }).catch(() => {});
  $("phone").value = cfg.phone;
  $("every").value = cfg.every;
  $("size").value = cfg.size;
  $("facing").value = cfg.facing;
  $("gps").checked = cfg.gps;
  let panels;
  try {
    panels = await api("control-panels");
  } catch (e) {
    $("start").disabled = true;
    if (e.status === 403 || e.status === 401) {
      $("setupMsg").innerHTML = 'Log in to Microflow first: <a href="/login.html?next=%2Fphone%2F">Log in</a>';
    } else $("setupMsg").textContent = message(e);
    return;
  }
  const sel = $("panel");
  for (const p of panels) sel.append(new Option(p.name, p.id));
  if (!panels.length) {
    $("start").disabled = true;
    $("setupMsg").textContent = "Make a control panel first (Microflow → 🎛 Control panels), then come back.";
    return;
  }
  sel.value = panels.some((p) => p.id === cfg.panel) ? cfg.panel : panels[0].id;
  if (!navigator.bluetooth) $("setupMsg").textContent = "This browser has no Bluetooth (use Chrome on Android for it). Camera, GPS and commands still work.";
  if (new URLSearchParams(location.search).has("start") && cfg.panel) start().catch((e) => log(message(e), true));
}
async function start() {
  const id = $("phone").value.trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw Error("Phone ID: letters, digits, - and _ only.");
  const every = Number($("every").value) || 0;
  if (every && (every < 2 || every > 3600)) throw Error("Picture every: 0, or 2 to 3600 seconds.");
  Object.assign(cfg, { panel: $("panel").value, phone: id, every, size: $("size").value, facing: $("facing").value, gps: $("gps").checked });
  save();
  run.on = true;
  $("setup").hidden = true;
  $("running").hidden = false;
  $("who").textContent = cfg.phone;
  document.title = `${cfg.phone} · Microflow phone`;
  connect();
  keepAwake();
  battery();
  await camera();
  if (cfg.gps) gpsOn();
  else chip("cGps", "", "GPS off");
  setEvery(cfg.every);
  bleRestore();
}
function stop() {
  run.on = false;
  run.source?.close();
  run.source = null;
  clearInterval(run.timer);
  if (run.watch !== null) navigator.geolocation.clearWatch(run.watch);
  run.watch = null;
  run.stream?.getTracks().forEach((t) => t.stop());
  run.stream = run.track = null;
  run.wake?.release().catch(() => {});
  run.wake = null;
  bleDisconnect();
  $("running").hidden = true;
  $("setup").hidden = false;
  $("who").textContent = "";
}
// ── Microflow: commands in ──
function connect() {
  run.source?.close();
  chip("cBroker", "", "Connecting…");
  const es = (run.source = new EventSource(`${base()}/live?phone=${encodeURIComponent(cfg.phone)}`));
  es.onmessage = (e) => {
    let ev;
    try {
      ev = JSON.parse(e.data);
    } catch {
      return;
    }
    if (run.source !== es) return;
    if (ev.kind === "broker") {
      chip("cBroker", ev.connected ? "ok" : "bad", ev.direct ? (ev.connected ? "Direct ✓" : "Direct ✗") : ev.connected ? "Broker ✓" : "Broker ✗");
      $("cBroker").title = ev.message;
      if (ev.connected) {
        sendState(0);
        if (run.gps) sendGps(true);
      } else if (!/^Connecting/.test(ev.message)) log(ev.message, true);
    } else if (ev.kind === "command") command(ev.text);
    else if (ev.kind === "reload") setTimeout(() => run.on && connect(), 500);
  };
  es.onerror = () => run.source === es && chip("cBroker", "bad", "Microflow: reconnecting…");
}
// What the phone is doing, retained on microflow/<phone>/state.
function state() {
  return {
    every: cfg.every,
    gps: !cfg.gps ? "off" : run.gps ? "on" : "waiting",
    gpsOn: cfg.gps ? 1 : 0,
    torch: run.torch ? 1 : 0,
    ble: run.ble.rx ? 1 : 0,
    bleName: run.ble.device?.name || "",
    camera: cfg.facing === "user" ? "front" : "back",
    front: cfg.facing === "user" ? 1 : 0,
    battery: run.battery,
    lastCommand: run.lastCommand,
    time: Date.now(),
  };
}
function sendState(delay = 300) {
  clearTimeout(run.stateTimer);
  run.stateTimer = setTimeout(() => publish("state", state()).catch(() => {}), delay);
}
// A command from the panel (microflow/<phone>/cmd/set).
async function command(text) {
  const line = String(text || "").trim();
  if (!line) return;
  const word = line.split(/\s+/)[0].toLowerCase();
  const arg = line.slice(word.length).trim();
  run.lastCommand = line;
  let reply;
  try {
    reply = await act(word, arg);
    log(`${line} → ${reply}`);
  } catch (e) {
    reply = "error: " + message(e);
    log(`${line} → ${reply}`, true);
  }
  publish("log", `${line}: ${reply}`).catch(() => {});
  sendState();
}
async function act(word, arg) {
  switch (word) {
    case "snap":
    case "picture":
      return snap();
    case "every": {
      const s = /^(off|0)$/i.test(arg) ? 0 : Number(arg);
      if (!Number.isFinite(s) || (s && (s < 2 || s > 3600))) throw Error("every <2-3600 seconds> or every off");
      cfg.every = s;
      save();
      setEvery(s);
      return s ? `a picture every ${s} s` : "pictures on command only";
    }
    case "gps":
      if (/^on$/i.test(arg)) return (cfg.gps = true), save(), gpsOn(), "GPS on";
      if (/^off$/i.test(arg)) return (cfg.gps = false), save(), gpsOff(), "GPS off";
      return gpsNow();
    case "torch":
    case "light":
      return torch(!/^(off|0)$/i.test(arg));
    case "vibrate": {
      const ms = Math.min(5000, Math.max(20, Number(arg) || 300));
      if (!navigator.vibrate?.(ms)) throw Error("this phone cannot vibrate from the browser");
      return `vibrated ${ms} ms`;
    }
    case "say":
    case "speak":
      if (!arg) throw Error("say <text>");
      if (!("speechSynthesis" in window)) throw Error("no speech on this phone");
      speechSynthesis.speak(new SpeechSynthesisUtterance(arg.slice(0, 300)));
      return "said";
    case "ble":
    case "bt":
      if (/^disconnect$/i.test(arg)) return bleDisconnect(), "Bluetooth disconnected";
      if (!arg) throw Error("ble <text for the Bluetooth device>");
      await bleWrite(arg);
      return "sent to Bluetooth";
    case "camera":
      if (!/^(front|back)$/i.test(arg)) throw Error("camera front or camera back");
      cfg.facing = /^front$/i.test(arg) ? "user" : "environment";
      save();
      await camera();
      return `${arg} camera`;
    case "status":
      return "state sent";
    default:
      throw Error(`unknown command “${word}”`);
  }
}
// ── Camera ──
async function camera() {
  run.stream?.getTracks().forEach((t) => t.stop());
  run.torch = false;
  try {
    run.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: cfg.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    run.track = run.stream.getVideoTracks()[0];
    const v = $("video");
    v.srcObject = run.stream;
    await v.play().catch(() => {});
    chip("cCam", "ok", "Camera ✓");
  } catch (e) {
    run.track = null;
    chip("cCam", "bad", "Camera ✗");
    log("Camera: " + message(e), true);
  }
}
async function snap() {
  if (run.busy) throw Error("a picture is on its way");
  const v = $("video");
  if (!run.track || !v.videoWidth) throw Error("the camera is not on");
  run.busy = true;
  $("snap").disabled = true;
  try {
    const side = Number(cfg.size) || 640;
    const k = Math.min(1, side / Math.max(v.videoWidth, v.videoHeight));
    const c = $("canvas");
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.75));
    const res = await fetch(`${base()}/picture?phone=${encodeURIComponent(cfg.phone)}`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: blob,
    });
    const out = await res.json().catch(() => ({}));
    const status = Number.isInteger(out?.httpStatus) ? out.httpStatus : res.status;
    if (status < 200 || status > 299) throw Error(out?.error || `HTTP ${status}`);
    $("picInfo").textContent = `Sent ${new Date().toLocaleTimeString()} · ${Math.round(blob.size / 1024)} KB · ${c.width}×${c.height}`;
    return "picture sent";
  } finally {
    run.busy = false;
    $("snap").disabled = false;
  }
}
function setEvery(s) {
  clearInterval(run.timer);
  run.timer = s ? setInterval(() => snap().catch((e) => log("Picture: " + message(e), true)), s * 1000) : null;
}
async function torch(on) {
  if (!run.track) throw Error("the camera is not on");
  const caps = run.track.getCapabilities?.() || {};
  if (!caps.torch) throw Error("this camera has no torch (use the back camera)");
  await run.track.applyConstraints({ advanced: [{ torch: on }] });
  run.torch = on;
  return on ? "torch on" : "torch off";
}
// ── GPS ──
function gpsOn() {
  if (!navigator.geolocation) return chip("cGps", "bad", "No GPS");
  if (run.watch !== null) return;
  chip("cGps", "", "GPS…");
  run.watch = navigator.geolocation.watchPosition(
    (pos) => {
      run.gps = fromPosition(pos);
      chip("cGps", "ok", `GPS ± ${Math.round(run.gps.acc)} m`);
      $("gpsInfo").innerHTML = `${run.gps.lat.toFixed(6)}, ${run.gps.lon.toFixed(6)} · ± ${Math.round(run.gps.acc)} m · <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${run.gps.lat}&mlon=${run.gps.lon}#map=17/${run.gps.lat}/${run.gps.lon}">map ↗</a>`;
      sendGps(false);
    },
    (err) => {
      chip("cGps", "bad", "GPS ✗");
      log("GPS: " + err.message, true);
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 },
  );
}
function gpsOff() {
  if (run.watch !== null) navigator.geolocation.clearWatch(run.watch);
  run.watch = null;
  chip("cGps", "", "GPS off");
}
const fromPosition = (pos) => ({
  lat: pos.coords.latitude,
  lon: pos.coords.longitude,
  acc: pos.coords.accuracy,
  alt: pos.coords.altitude,
  speed: pos.coords.speed,
  heading: pos.coords.heading,
  time: pos.timestamp,
});
// Metres between two positions (good enough for a few km).
const metres = (a, b) => {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
};
// Sends the position when it moved (5 m or its accuracy), or every 30 s.
function sendGps(force) {
  const g = run.gps;
  if (!g) return;
  const last = run.gpsSent;
  if (!force && last && Date.now() - last.sentAt < 30000 && metres(last, g) < Math.max(5, g.acc / 2)) return;
  run.gpsSent = { ...g, sentAt: Date.now() };
  publish("gps", g).catch((e) => log("GPS: " + message(e), true));
  sendState();
}
function gpsNow() {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        run.gps = fromPosition(pos);
        sendGps(true);
        resolve(`position sent (± ${Math.round(run.gps.acc)} m)`);
      },
      (err) => reject(Error(err.message)),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    ),
  );
}
// ── Bluetooth (Web Bluetooth, Nordic UART service) ──
async function bleConnect() {
  if (!navigator.bluetooth) throw Error("No Bluetooth in this browser: use Chrome on Android.");
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS] }], optionalServices: [NUS] });
  await bleAttach(device);
}
// A device allowed before (Chrome remembers it): connect without asking again.
async function bleRestore() {
  if (!navigator.bluetooth?.getDevices) return;
  try {
    const devices = await navigator.bluetooth.getDevices();
    if (devices[0]) await bleAttach(devices[0]);
  } catch {}
}
async function bleAttach(device) {
  const b = run.ble;
  if (b.device && b.device !== device) bleDisconnect();
  b.device = device;
  b.wanted = true;
  if (!device._mfWatched) {
    device._mfWatched = true;
    device.addEventListener("gattserverdisconnected", () => {
      if (run.ble.device !== device) return;
      run.ble.rx = null;
      bleShow();
      sendState();
      if (run.ble.wanted && run.on) bleRetry(3000);
    });
  }
  await bleLink();
}
async function bleLink() {
  const b = run.ble;
  chip("cBle", "", "Bluetooth…");
  const server = await b.device.gatt.connect();
  const service = await server.getPrimaryService(NUS);
  const rx = await service.getCharacteristic(NUS_RX);
  const tx = await service.getCharacteristic(NUS_TX);
  await tx.startNotifications();
  tx.addEventListener("characteristicvaluechanged", (e) => bleData(new TextDecoder().decode(e.target.value)));
  b.rx = rx;
  b.buffer = "";
  bleShow();
  log(`Bluetooth: connected to ${b.device.name || "the device"}`);
  sendState();
}
function bleRetry(ms) {
  clearTimeout(run.ble.retry);
  run.ble.retry = setTimeout(async () => {
    if (!run.ble.wanted || !run.on || run.ble.rx) return;
    try {
      await bleLink();
    } catch {
      bleRetry(Math.min(30000, ms * 2));
    }
  }, ms);
}
function bleDisconnect() {
  const b = run.ble;
  b.wanted = false;
  clearTimeout(b.retry);
  if (b.device?.gatt?.connected) b.device.gatt.disconnect();
  b.rx = null;
  bleShow();
}
// Lines from the device: each one on microflow/<phone>/ble (retained).
function bleData(chunk) {
  const b = run.ble;
  b.buffer += chunk;
  let i;
  while ((i = b.buffer.indexOf("\n")) >= 0) {
    const line = b.buffer.slice(0, i).replace(/\r$/, "").trim();
    b.buffer = b.buffer.slice(i + 1);
    if (!line) continue;
    b.last = line;
    $("bleInfo").textContent = `${b.device?.name || "Device"}: ${line}`;
    publish("ble", line).catch((e) => log("Bluetooth: " + message(e), true));
  }
  if (b.buffer.length > 2000) b.buffer = "";
}
// A line to the device, in 20-byte writes (the smallest BLE packet), one at a time.
function bleWrite(text) {
  const b = run.ble;
  if (!b.rx) return Promise.reject(Error("the Bluetooth device is not connected"));
  const rx = b.rx;
  const bytes = new TextEncoder().encode(text + "\n");
  const write = async () => {
    for (let i = 0; i < bytes.length; i += 20) {
      const part = bytes.slice(i, i + 20);
      if (rx.properties.writeWithoutResponse) await rx.writeValueWithoutResponse(part);
      else await rx.writeValueWithResponse(part);
    }
  };
  b.queue = b.queue.catch(() => {}).then(write);
  return b.queue;
}
function bleShow() {
  const b = run.ble;
  const on = !!b.rx;
  chip("cBle", on ? "ok" : b.device ? "bad" : "", on ? "Bluetooth ✓" : b.device ? "Bluetooth ✗" : "Bluetooth");
  $("bleConnect").hidden = on;
  $("bleOff").hidden = !on;
  if (!on) $("bleInfo").textContent = b.device ? `${b.device.name || "Device"}: not connected${b.wanted ? " (retrying)" : ""}` : "Not connected. Connect once each time the app starts (Android Chrome).";
}
// ── Screen awake, battery ──
async function keepAwake() {
  try {
    if ("wakeLock" in navigator && document.visibilityState === "visible") run.wake = await navigator.wakeLock.request("screen");
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (run.on && document.visibilityState === "visible") keepAwake();
});
function battery() {
  navigator.getBattery?.().then((b) => {
    const read = () => {
      run.battery = Math.round(b.level * 100);
      sendState();
    };
    read();
    b.addEventListener("levelchange", read);
  });
}
// ── Buttons ──
const tryIt = (fn) => async (e) => {
  e?.preventDefault?.();
  try {
    await fn();
  } catch (err) {
    if (err?.name === "NotFoundError") return; // the Bluetooth chooser was closed
    log(message(err), true);
    if (!run.on) $("setupMsg").textContent = message(err);
  }
};
$("start").onclick = tryIt(start);
$("stop").onclick = tryIt(stop);
$("snap").onclick = tryIt(async () => log(await snap()));
$("bleConnect").onclick = tryIt(bleConnect);
$("bleOff").onclick = tryIt(async () => (bleDisconnect(), sendState()));
$("bleSendForm").onsubmit = tryIt(async () => {
  const t = $("bleText").value.trim();
  if (!t) return;
  await bleWrite(t);
  log(`ble ${t} → sent`);
  $("bleText").value = "";
});
load();
