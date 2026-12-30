// Upload from an Android phone (public/mobile.html): choose the board and the program,
// press Upload. The server compiles, as for the editor; the phone writes the board over
// USB (public/webusb.js with public/webflash.js). No editing here: that needs a screen
// of a computer's size.
import { chooseBoard, chooseAny } from "./webusb.js?v=53.5";
const TOOL = "./vendor/esptool-js-0.7.1.js";
const $ = (id) => document.getElementById(id);
const keep = (key, value) => {
  try {
    return value === undefined ? localStorage.getItem("mf.mobile." + key) : localStorage.setItem("mf.mobile." + key, value);
  } catch {}
};
async function call(url, body) {
  const res = await fetch("/api/" + url, {
    cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => {
    throw Error("No connection to the server. Check the phone's internet, then try again.");
  });
  const data = await res.json().catch(() => {
    throw Error("The server is under maintenance. Please try again in a few minutes.");
  });
  // Long answers through Cloudflare say their status inside (server.js holdOpen).
  const status = data?.httpStatus || res.status;
  if (status >= 400) throw Error(data.error || `The server answered ${status}.`);
  return data;
}

// ── The first program: it shows on the board itself, no part to connect ──
const blinkCode = (on) => ({
  vars: "bool lit = false;",
  setup: 'startTimer("blink", 0);',
  message: "",
  loop: `if (timerDone("blink")) {\n  lit = !lit;\n  send(lit ? ${on} : ${on === "1" ? "0" : '"off"'});\n  startTimer("blink", 500); // ms\n}`,
});
const led = (pin, active = "high") => ({
  says: `The LED on the board blinks (GPIO ${pin}). Nothing to connect.`,
  parts: [{ id: "part1", type: "led", name: "Onboard LED", pins: { pin }, config: { active } }],
  node: { type: "pin-out", name: "OUT" + pin, config: { kind: "led", signal: "on", pin, mode: "level", part: "part1" } },
  code: blinkCode("1"),
});
const rgb = (pin) => ({
  says: `The RGB LED on the board blinks green (GPIO ${pin}). Nothing to connect.`,
  parts: [{ id: "part1", type: "rgbled", name: "Onboard RGB LED", pins: { pin }, config: { count: 1, order: "GRB", brightness: 50 } }],
  node: { type: "pin-out", name: "RGB" + pin, config: { kind: "rgbled", signal: "color", pin, part: "part1" } },
  code: blinkCode('"#00ff00"'),
});
const screen = {
  says: "The board's screen shows “Hello phone!” and counts the seconds. Nothing to connect.",
  parts: [],
  node: { type: "display", config: { row: 1, size: "2", color: "green", label: "", initial: "Hello phone!" } },
  code: {
    vars: "int seconds = 0;",
    setup: 'startTimer("tick", 3000);',
    message: "",
    loop: 'if (timerDone("tick")) {\n  send("Hello " + String(++seconds));\n  startTimer("tick", 1000); // ms\n}',
  },
};
export const FIRST = {
  esp8266: led(2, "low"),
  esp32: led(2),
  "ttgo-t-display": screen,
  "heltec-wifi-kit-32": screen,
  "heltec-wifi-kit-32-v3": screen,
  "freenove-s3cam": led(2),
  "freenove-s3cam-n16r8": led(2),
  esp32c3: led(8, "low"),
  "esp32c6-mini": rgb(8),
  esp32s3: rgb(48),
  "esp32s3-n16r8": rgb(48),
  "esp32s3-eth": rgb(21),
};
export function firstFlow(board) {
  const f = FIRST[board];
  return (
    f && {
      name: "First try",
      board,
      mqtt: false,
      nodes: [
        { id: "code", type: "arduino", label: "Every half second", name: "CODE", x: 45, y: 60, config: f.code },
        { id: "out", label: "On the board", x: 330, y: 60, ...f.node },
      ],
      edges: [{ from: "code", to: "out" }],
      parts: f.parts,
    }
  );
}

// ── What a program needs ──
// Tried from the least to the most: no network, WiFi, WiFi and MQTT. The first that the
// server accepts is the one; none: what is wrong (e.g. a pin this board does not have).
const base = (board) => ({ board, serialPort: "", ssid: "", password: "", host: "", port: 1883, username: "", mqttPassword: "", deviceId: "", telemetry: false, profile: "release", ota: false });
export async function needs(flow, board, ask = call) {
  let wrong;
  for (const net of [{ network: false, mqtt: false }, { network: true, mqtt: false }, { network: true, mqtt: true }])
    try {
      const { features } = await ask("firmware", { flow, settings: { ...base(board), ...net } });
      return { ...net, wifi: net.network && !features.hotspot };
    } catch (e) {
      // "… need it … tick WiFi and MQTT": the next one may do. Anything else is the reason.
      if (!wrong || /WiFi and MQTT|Use MQTT/.test(wrong.message)) wrong = e;
    }
  throw wrong;
}

// ── The page ──
let boards = []; // webflash.js reads window.boards
let program = null; // { flow, needs } or null while it is not usable
let busy = false;
const boardOf = (id) => boards.find((b) => b.id === id);
const show = (id, text) => (($(id).textContent = text || ""), ($(id).hidden = !text));
const ready = () => ($("go").disabled = $("any").disabled = busy || !program);

let turn = 0; // the last choice counts, not the last answer
async function choose(flow, says) {
  const mine = ++turn;
  program = null;
  ready();
  show("problem", "");
  $("about").textContent = says || "";
  $("net").hidden = true;
  if (!flow) return;
  try {
    if (flow.chips?.length) throw Error("This project has several boards. On the computer, open one board and Export it.");
    const need = await needs(flow, $("board").value);
    if (mine !== turn) return;
    program = { flow, need };
    $("net").hidden = !need.wifi;
    $("brokerRow").hidden = !need.mqtt;
  } catch (e) {
    if (mine === turn) show("problem", e.message.replaceAll("in the Device panel", "at step 1"));
  }
  ready();
}
const files = new Map(); // opened from the phone: name → flow
async function chosen() {
  const v = $("program").value;
  const board = $("board").value;
  try {
    if (v === "first") return choose(firstFlow(board), FIRST[board].says);
    if (v === "file") return ($("program").value = $("program").dataset.was || ""), $("file").click();
    $("program").dataset.was = v;
    const [kind, id] = [v.slice(0, 2), v.slice(2)];
    if (kind === "f:") return choose(files.get(id), "From this phone.");
    if (kind === "s:") return choose(await call("flows/" + encodeURIComponent(id)), "One of your saved programs.");
    if (kind === "x:") {
      const x = await call("examples/" + encodeURIComponent(id));
      return choose(x.flow, x.description);
    }
    choose(null);
  } catch (e) {
    choose(null);
    show("problem", e.message);
  }
}
let saved = [];
let fits = new Set(); // the examples whose pins this board has
const EXAMPLES = [
  ["learn-02-switch-and-led", "Button and LED"],
  ["learn-03-blink", "Button makes the LED blink"],
  ["learn-11-logic", "Two buttons, one LED (AND)"],
  ["peripheral-servo-knob", "A knob turns a servo"],
  ["hotspot-web-page", "A web page from the board's own WiFi"],
];
function fillPrograms(pick) {
  const s = $("program");
  const group = (label, items) => {
    if (!items.length) return;
    const g = Object.assign(document.createElement("optgroup"), { label });
    g.append(...items.map(([value, text]) => new Option(text, value)));
    s.append(g);
  };
  s.replaceChildren();
  if (FIRST[$("board").value]) s.append(new Option("First try (nothing to connect)", "first"));
  group("From this phone", [...[...files.keys()].map((n) => ["f:" + n, n]), ["file", "Open a file (made with Export) …"]]);
  group("Your saved programs", saved.map((f) => ["s:" + f.id, f.name]));
  group("Examples (parts to connect)", EXAMPLES.filter(([n]) => fits.has(n)).map(([n, t]) => ["x:" + n, t]));
  const there = [...s.options].map((o) => o.value);
  s.value = there.includes(pick) && pick !== "file" ? pick : there.find((v) => v !== "file");
  s.dataset.was = s.value;
  chosen();
}
async function otherBoard(pick = $("program").value) {
  const board = $("board").value;
  keep("board", board);
  const list = await call("examples?board=" + encodeURIComponent(board)).catch(() => []);
  if (board !== $("board").value) return; // changed again meanwhile
  fits = new Set(list.filter((e) => !e.problem).map((e) => e.name));
  fillPrograms(pick);
}
$("board").onchange = () => otherBoard();
$("program").onchange = chosen;
$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  try {
    const doc = JSON.parse(await file.text());
    if (!Array.isArray(doc?.nodes)) throw 0;
    const name = doc.name || file.name;
    files.set(name, doc);
    if (boardOf(doc.board)) $("board").value = doc.board; // the board it was made for
    await otherBoard("f:" + name);
  } catch {
    choose(null);
    show("problem", "This is not a Microflow program. On the computer press Export, and send that file to the phone.");
  }
};

// ── Upload ──
const log = (t) => (($("log").textContent += t + "\n"), ($("more").hidden = false));
// One bar for the whole upload, from left to right and never back: finding the board to
// 5 %, making the program to 55 % (its real time is not known: ever slower towards the
// end), writing it from 60 to 100 %.
let far = 0;
const step = (t, pct = far) => {
  far = t ? Math.max(far, pct) : 0;
  $("step").textContent = t;
  $("bar").hidden = !t || !far;
  $("bar").firstElementChild.style.width = far + "%";
};
const making = (seconds) => 5 + 50 * (1 - Math.exp(-seconds / 30));
// A step that never answers must not leave the visitor waiting for ever.
const within = (ms, what, p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Error(what)), ms))]);
const end = (text, good) => {
  step("");
  show("result", text);
  $("result").className = good ? "good" : "bad";
};
async function upload(getPort, other) {
  if (busy || !program) return;
  const { flow: doc, need } = program;
  const board = $("board").value;
  show("result", "");
  $("other").hidden = true;
  $("log").textContent = "";
  if (need.wifi && !$("ssid").value.trim()) return end("Fill in the WiFi name first: this program uses WiFi."), $("ssid").focus();
  if (need.mqtt && !$("host").value.trim()) return end("Fill in the MQTT broker first."), $("host").focus();
  busy = true;
  ready();
  let awake, line, port, compiling = false;
  try {
    // First: the phone allows its list only right after the tap. The list covers the top
    // of the page, so what to do in it stands at the bottom.
    port = await getPort(() => {
      $("pick").hidden = false;
      $("pick").scrollIntoView({ block: "end" });
    });
    $("pick").hidden = true;
    navigator.wakeLock?.request("screen").then((l) => (busy ? (awake = l) : l.release()), () => {}); // not waited for
    const info = port.getInfo();
    log(`USB ${(info.usbVendorId || 0).toString(16)}:${(info.usbProductId || 0).toString(16)}`);
    // Opened once now: the phone asks its own question (Allow Microflow to use …?) here,
    // and a port that does not open is told at once, not after a minute.
    step("Opening the board… If the phone asks to use it, press OK.", 3);
    await within(30000, "The board does not open. Unplug it, plug it in again, wait 3 seconds, and press Upload. If the phone asks to use the USB device, press OK.", port.open({ baudRate: 115200 }));
    await within(5000, "The board's USB port does not close. Unplug the board, plug it in again, and press Upload.", port.close());
    log("USB port opens");
    const job = crypto.randomUUID();
    const since = Date.now();
    let ahead = 0;
    const tell = () => {
      const s = Math.round((Date.now() - since) / 1000);
      step(ahead ? `${ahead} before you: yours starts by itself (${s} s)` : `Step 1 of 2: making the program… ${s} s (about 1 minute)`, making(s));
    };
    tell();
    let asked = 0;
    line = setInterval(async () => {
      tell();
      if (++asked % 2) ahead = (await call("compile/line?job=" + job).catch(() => ({}))).ahead || 0;
    }, 1000);
    compiling = true;
    const r = await call("compile", {
      flow: doc,
      job,
      download: true,
      settings: {
        ...base(board),
        network: need.network,
        mqtt: need.mqtt,
        ...(need.wifi && { ssid: $("ssid").value.trim(), password: $("password").value }),
        ...(need.mqtt && { host: $("host").value.trim() }),
        usbCdc: info.usbVendorId === 0x303a, // the chip's own USB: Serial on it
      },
    });
    clearInterval(line);
    compiling = false;
    if (!r.firmware) throw Error("The server gave no program to upload.");
    if (r.resources?.ok === false)
      throw Error("It does not fit this board: " + r.resources.items.filter((i) => i.level === "fail").map((i) => `${i.name}: ${i.text}`).join("; "));
    log(`Program ${r.build}: ${Math.round((r.firmware.base64.length * 0.75) / 1024)} KB`);
    const done = await webFlash(port, r.firmware, {
      board,
      tool: TOOL,
      psram: r.resources?.psram,
      onLine: log,
      onStage: (t) => (step(`Step 2 of 2: ${t}`, 58), log(t)),
      onProgress: (p) => p && step(`Step 2 of 2: writing to the board, ${p} %. Keep the cable in.`, 60 + p * 0.4),
    });
    navigator.vibrate?.(200);
    end(`✓ Uploaded to the ${done.chip}. The board runs the program now.`, true);
  } catch (e) {
    log(String(e?.message || e));
    log(`${navigator.userAgent.replace(/^.*?\(|\).*?(?=Chrome)/g, " ").trim()} · WebUSB ${usb ? "yes" : "no"} · Web Serial ${serial ? "yes" : "no"}`);
    const text = String(e?.message || e);
    // The visitor closed the phone's list, or nothing was in it.
    if (!port && e?.name === "NotFoundError")
      end(
        getPort === chooseAny
          ? "The phone finds nothing on its USB port. Your choice at step 1 is fine: the problem is the cable or the phone. The board has power, but no data comes through. Use a data cable (the one that uploads from your computer) with an OTG adapter, and switch OTG on in the phone's settings if it has that."
          : "The phone did not find your board on USB. (Your choice at step 1 is fine.) Plug the board in, wait 3 seconds, press Upload, and tap the board in the list. If the list is empty, press the white button below Upload.",
      );
    else if (/Access denied|claim/i.test(text)) end("The phone keeps the USB port for itself. Unplug the board, plug it in again, and try once more.");
    // The compiler's own words are long: they are under Details.
    else if (compiling && text.length > 300) end("The program could not be made for this board. The compiler's message is under Details.");
    else end(text.replaceAll("in the Device panel", "at step 1"));
    $("other").hidden = !other;
  } finally {
    $("pick").hidden = true;
    clearInterval(line);
    awake?.release().catch(() => {});
    busy = false;
    ready();
  }
}
// Android 17 and newer may give the USB port through Web Serial instead: the second way.
const bySerial = (asking) => (asking?.(), navigator.serial.requestPort());
const usb = !!navigator.usb, serial = !!navigator.serial;
$("go").onclick = () => (usb ? upload(chooseBoard, serial) : upload(bySerial, false));
$("any").hidden = !usb;
$("any").onclick = () => upload(chooseAny, serial);
$("other").onclick = () => upload(bySerial, false);

(async () => {
  if (!window.isSecureContext || (!usb && !serial)) {
    show(
      "cannot",
      /iPhone|iPad|iPod/.test(navigator.userAgent)
        ? "An iPhone or iPad cannot upload: Apple gives no browser the USB port. Use an Android phone with Chrome, or a computer."
        : "This browser cannot use USB. Open this page in Chrome on an Android phone (not inside another app).",
    );
  }
  try {
    const meta = await call("catalog");
    window.boards = boards = meta.boards;
    $("board").append(...boards.filter((b) => ["esp32", "esp8266"].includes(b.family)).map((b) => new Option(b.label, b.id)));
    const was = keep("board");
    $("board").value = boardOf(was) ? was : "ttgo-t-display";
    const me = await call("auth/me").catch(() => ({}));
    $("who").textContent = me.user?.name || "";
    $("login").hidden = !me.guest;
    if (me.user || me.open) {
      saved = await call("flows").catch(() => []);
      $("full").href = "/?app";
    }
    await otherBoard("first");
  } catch (e) {
    show("cannot", e.message);
    $("go").disabled = true;
  }
})();
