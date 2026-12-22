// Board Doctor's page: the tabs (tests, pins, speed, update, report). The board's side is
// lib/doctorfw.js; the connections are in links.js and the shared lists in core.js.
const $ = (id) => document.getElementById(id);
const Core = DoctorCore;
const Links = DoctorLinks;
const { ask } = Links;
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 7000);
}
const attempt = (fn) => async (e) => {
  try {
    await fn(e);
  } catch (err) {
    if (err.name !== "NotFoundError") toast(err.detail || err.message); // (NotFoundError: the Bluetooth list was closed)
  }
};
function confirmBox(title, text, yes = "Yes", no = "Cancel") {
  $("dTitle").textContent = title;
  $("dText").textContent = text;
  $("dYes").textContent = yes;
  $("dNo").textContent = no;
  const d = $("dialog");
  d.returnValue = "no";
  d.showModal();
  return new Promise((resolve) => d.addEventListener("close", () => resolve(d.returnValue === "yes"), { once: true }));
}
// ── What was found ──
const found = { info: null, net: null, via: "", auto: {}, hand: {}, speed: {}, at: null };
let boards = [];
let ports = [];
let pinSets = null; // { all, safe } from the board
let uploading = false;

// ── Tabs ──
let tab = "auto";
function showTab(name) {
  tab = name;
  document.body.dataset.tab = name; // the auto test fits one screen (doctor.css)
  for (const b of $("tabs").children) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const s of document.querySelectorAll("main > section")) s.hidden = s.id !== "tab-" + name;
  if (name === "report") drawReport();
  if (name === "pins") drawBoard();
}
$("tabs").onclick = (e) => e.target.dataset.tab && showTab(e.target.dataset.tab);
document.addEventListener("click", (e) => e.target.dataset?.go && showTab(e.target.dataset.go));

// ── Connect ──
const form = () => ({
  ...Object.fromEntries([...document.querySelectorAll("[id^=f-]")].map((x) => [x.id.slice(2), x.value])),
  ...saved,
});
// The two brokers the MQTT card offers. The one chosen fills its fields.
const brokers = { local: { url: "", username: "", password: "" }, public: { url: "", username: "", password: "" } };
let brokerKind = "public";
let editor = {}; // the Microflow editor's settings
const editorHost = () => (editor.brokerUrl && $("f-brokerUrl").value.trim() === editor.brokerUrl ? { ...(editor.host ? { host: editor.host } : {}), ...(editor.mqttPort ? { port: editor.mqttPort } : {}) } : {});
function keepBroker() {
  brokers[brokerKind] = { url: $("f-brokerUrl").value.trim(), username: $("f-username").value, password: $("f-mqttPassword").value };
  saved = editorHost();
}
function chooseBroker(kind) {
  brokerKind = kind;
  const b = brokers[kind];
  $("f-brokerUrl").value = b.url;
  $("f-username").value = b.username;
  $("f-mqttPassword").value = b.password;
  $("f-brokerUrl").placeholder = kind === "local" ? "mqtt://192.168.1.50:1883" : "mqtt://broker.example.com:1883";
  $("brokerLabel").textContent = (kind === "local" ? "Local" : "Public") + " broker URL";
  document.querySelector(`[name=brokerKind][value=${kind}]`).checked = true;
  saved = editorHost();
}
let saved = {}; // the editor's broker host and port, which this page has no fields for
const broker = () => ({ url: $("f-brokerUrl").value.trim(), username: $("f-username").value, password: $("f-mqttPassword").value });
// The top bar while there is no link: why the last try failed, or the board that waits.
const USB_KEY = "microflow.doctorUsb"; // the port this tab opened: found again after a refresh
let whyNot = "";
function drawUnlinked() {
  if (Links.state.link) return;
  const port = ports.find((p) => p.vendorId && p.path === $("port").value);
  $("link").textContent = whyNot ? "tests: not connected · " + whyNot : port ? `tests: not connected · board found on ${port.path}, press Connect` : "tests: not connected · no board on USB";
  $("link").title = whyNot;
}
Links.state.onChange = (link, info) => {
  whyNot = "";
  if (link) {
    $("link").textContent = `tests: connected · ${link.name}`;
    $("link").title = "";
    if (link.kind === "usb") sessionStorage.setItem(USB_KEY, link.name.slice(4));
  } else drawUnlinked();
  $("link").classList.toggle("on", !!link);
  $("disconnect").hidden = !link;
  $("connect").hidden = !!link;
  if (link) {
    // Another board: its results start from nothing.
    if (found.info && found.info.mac !== info.mac) Object.assign(found, { auto: {}, hand: {}, speed: {} });
    found.info = info;
    const type = knownBoard().board || info.board;
    if (!boardPicked && boards.some((b) => b.id === type)) {
      $("f-board").value = type;
      saveForm();
    }
    found.via = link.name;
    pinSets = null;
  }
  levels = null;
  volts = new Map();
  changed = new Map();
  modes = new Map();
  drawAll();
};
async function readNet() {
  found.net = await ask("doctor net").catch(() => null);
  if (found.net?.ip) {
    $("f-ip").value = found.net.ip;
    saveForm();
  }
  if (Links.state.link) $("link").textContent = `tests: connected · ${Links.state.link.name}` + (found.net?.ip ? ` · IP ${found.net.ip}` : "");
}
// A board that just started needs some seconds to join the WiFi.
async function waitIp(ms = 30000) {
  const link = Links.state.link;
  let end = Date.now() + ms;
  while (found.net?.ssid && !found.net.ip && Links.state.link === link && link && Date.now() < end) {
    await sleep(2000);
    if (running) end += 2000; // not during the tests (it would slow the speed test): later
    else if (Links.state.link === link) await readNet();
  }
  drawTests();
  drawReport();
}
async function afterConnect() {
  showTab(tab === "update" ? "auto" : tab);
  await readNet();
  $("f-targetId").value = $("mqttId").value = found.info.id;
  pinSets = await ask("doctor pins").catch(() => null);
  drawAll();
  waitIp().catch(() => {});
}
const connecting = (button, make) =>
  (button.onclick = attempt(async () => {
    if (uploading) throw Error("An update is running.");
    button.disabled = true;
    whyNot = "";
    $("link").textContent = "connecting…";
    try {
      await Links.open(make);
      await afterConnect();
    } catch (e) {
      if (!Links.state.link && e.name !== "NotFoundError") whyNot = e.detail || e.message;
      throw e;
    } finally {
      button.disabled = false;
      drawUnlinked();
    }
  }));
connecting($("goUsb"), () => {
  const port = ports.find((p) => p.path === $("port").value);
  // COM1 and the like are the PC's own ports: no board there.
  if (!port?.vendorId) throw Error("No board found on USB. Plug it in with a data cable; its port then appears here.");
  return Links.usb($("port").value);
});
connecting($("goMqtt"), () => {
  if (!broker().url) throw Error("Enter the MQTT Broker URL first (Update program).");
  return Links.mqtt($("mqttId").value.trim(), broker);
});
connecting($("goBle"), () => Links.ble());
$("disconnect").onclick = attempt(async () => {
  if ([...modes.values()].some((m) => m !== ".")) await ask("doctor free").catch(() => {});
  sessionStorage.removeItem(USB_KEY);
  await Links.close();
});
$("awayNote").hidden = !awayFromServer(); // serverpc.js
async function loadPorts() {
  ports = await api("serial/ports");
  for (const id of ["port", "f-serialPort"]) {
    const was = $(id).value;
    $(id).replaceChildren(...(ports.length ? ports.map((p) => el("option", { value: p.path, textContent: p.path + (p.manufacturer ? ` · ${p.manufacturer}` : "") })) : [el("option", { value: "", textContent: "no port found" })]));
    if (ports.some((p) => p.path === was)) $(id).value = was;
    else $(id).value = (ports.find((p) => p.vendorId) || ports[0])?.path || "";
  }
  drawUnlinked();
  drawUpdate();
}
$("ports").onclick = attempt(loadPorts);
// Each board has its own port: the list follows boards being plugged in and out.
let looking = false;
setInterval(async () => {
  if (looking || uploading || Links.state.link || document.hidden || $("goUsb").disabled) return;
  looking = true;
  try {
    const list = await api("serial/ports");
    if (uploading || Links.state.link || $("goUsb").disabled) return;
    const key = (l) => l.map((p) => p.path).sort().join();
    if (key(list) === key(ports)) return;
    const added = list.find((p) => p.vendorId && !ports.some((q) => q.path === p.path));
    whyNot = "";
    await loadPorts();
    if (added && ports.some((p) => p.path === added.path)) $("port").value = $("f-serialPort").value = added.path;
    drawUnlinked();
    drawUpdate();
  } catch {
    // the server is restarting: look again later
  } finally {
    looking = false;
  }
}, 2000);
$("port").onchange = () => (($("f-serialPort").value = $("port").value), (whyNot = ""), drawUnlinked(), drawUpdate());

// ── Auto test ──
let running = false;
let stop = false;
const mark = (r) => el("span", { className: "r " + (r || ""), textContent: r ? Core.RESULT[r] : "—" });
function drawTests(now) {
  $("tests").replaceChildren(
    ...Core.TESTS.map((t, i) => {
      const x = found.auto[t.id];
      const again = el("button", { textContent: "Test", disabled: !Links.state.link || running });
      again.setAttribute("aria-label", "Test " + t.name);
      again.onclick = attempt(() => runTest(t.id));
      const li = el("li", { title: x ? x.d : t.what }, el("span", { className: "no", textContent: i + 1 }), el("b", { textContent: t.name }), now === t.id ? el("span", { className: "r", textContent: "testing…" }) : mark(x?.r), el("span", { className: "d", textContent: x ? x.d : t.what }), again);
      if (now === t.id) li.className = "now";
      return li;
    }),
  );
  const v = Core.verdict(found.auto);
  $("verdict").dataset.state = v.done ? v.state : "part";
  $("verdictText").textContent = now ? `Testing… ${v.done} of ${v.total}` : v.done ? v.text : "Not tested yet";
  $("verdictMore").textContent = v.done
    ? `${v.pass} passed · ${v.warn} warnings · ${v.fail} failed · ${v.skip} skipped`
    : Links.state.link ? "Press Start. It takes about 15 seconds." : "Connect the board, then press Start. It takes about 15 seconds.";
  $("runAll").disabled = !Links.state.link || running;
  $("stopAll").hidden = !running;
  const i = found.info;
  $("boardLine").textContent = i ? `${i.chip} · ${Math.round(i.flash / 1048576)} MB flash${i.psram ? ` · ${Math.round(i.psram / 1048576)} MB PSRAM` : ""} · ${i.mac}${found.net ? " · " + Core.wifiText(found.net) : ""}` : "";
}
async function runTest(id) {
  drawTests(id);
  try {
    const go = () => ask("doctor run " + id, 20000);
    // (Another line printed at the same moment can spoil an answer: ask once more.)
    const x = await go().catch((e) => (/did not answer/.test(e.message) && Links.state.link ? go() : Promise.reject(e)));
    found.auto[id] = { r: x.r, d: x.d, ms: x.ms };
  } catch (e) {
    // No answer is a failure of the test only while the link still works.
    if (!Links.state.link) throw e;
    const alive = await ask("doctor echo alive", 8000).then(() => true, () => false);
    if (!alive) throw Error(`The connection stopped during “${Core.TESTS.find((t) => t.id === id).name}”. Connect again and repeat the test.`);
    found.auto[id] = { r: "fail", d: e.detail || e.message };
  }
  found.at = new Date();
  drawTests();
}
$("runAll").onclick = attempt(async () => {
  running = true;
  stop = false;
  found.auto = {};
  try {
    for (const t of Core.TESTS) {
      if (stop || !Links.state.link) break;
      await runTest(t.id);
    }
  } finally {
    running = false;
    drawAll();
  }
});
$("stopAll").onclick = () => (stop = true);

// ── Menu test ──
const pinOptions = (list, value) => list.map((p) => el("option", { value: p, textContent: "GPIO " + p, selected: p === value }));
function handResult(id, name, r, d) {
  found.hand[id] = { name, r, d };
  found.at = new Date();
}
function menuCard(id, name, text, build) {
  const out = el("p", { className: "out" });
  const row = el("div", { className: "row inline" });
  const say = (r, d) => {
    handResult(id, name, r, d);
    out.replaceChildren(mark(r), " " + d);
  };
  const was = found.hand[id];
  if (was) out.replaceChildren(mark(was.r), " " + was.d);
  const run = (label, fn) => {
    const b = el("button", { textContent: label, className: "primary", disabled: !Links.state.link });
    b.onclick = attempt(async () => {
      b.disabled = true;
      try {
        await fn(say, (t) => (out.textContent = t));
      } finally {
        b.disabled = !Links.state.link;
      }
    });
    return b;
  };
  build(row, run);
  return el("article", { className: "card" }, el("h3", { textContent: name }), el("p", { textContent: text }), row, out);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function drawMenu() {
  const all = ownPins(pinSets?.all);
  const safe = safePins();
  const spec = boards.find((b) => b.id === $("f-board").value);
  $("menu").replaceChildren(
    menuCard("button", "BOOT button", "Press the BOOT button within 10 seconds.", (row, run) =>
      row.append(
        run("Start", async (say, note) => {
          const end = Date.now() + 10000;
          while (Date.now() < end) {
            note(`Press and hold BOOT now… ${Math.ceil((end - Date.now()) / 1000)} s`);
            if ((await ask("doctor button")).v) return say("pass", "the button works");
            await sleep(150);
          }
          say("fail", "no press was seen");
        }),
      )),
    menuCard("rgb", "RGB LED", spec?.id === C3 ? "Red, green, blue, one second each. Most boards: GPIO 8." : "Red, green, blue, one second each. Most boards: GPIO 48; DevKitC-1 v1.1: GPIO 38.", (row, run) => {
      const pin = el("select", { ariaLabel: "LED pin" }, ...pinOptions(spec?.id === C3 ? all : all.filter((p) => p === 48 || p === 38), spec?.id === C3 ? 8 : 48));
      row.append(
        pin,
        run("Light it", async (say, note) => {
          for (const [c, v] of [["red", "40 0 0"], ["green", "0 40 0"], ["blue", "0 0 40"]]) {
            note("The LED should be " + c);
            await ask(`doctor rgb ${pin.value} ${v}`);
            await sleep(1000);
          }
          await ask(`doctor rgb ${pin.value} 0 0 0`);
          const ok = await confirmBox("RGB LED", "Did the LED show red, green and blue?", "Yes, it did", "No");
          say(ok ? "pass" : "fail", ok ? "red, green and blue seen" : `no light on GPIO ${pin.value}; try another pin`);
        }),
      );
    }),
    menuCard("jumper", "Wire test (two pins)", "Join two pins with a wire. Each sends a signal to the other.", (row, run) => {
      const a = el("select", { ariaLabel: "First pin" }, ...pinOptions(safe, safe[0]));
      const b = el("select", { ariaLabel: "Second pin" }, ...pinOptions(safe, safe[1]));
      row.append(a, b, run("Test", async (say) => {
        if (!(await confirmBox("Wire test", `Connect only a wire between GPIO ${a.value} and GPIO ${b.value}. Nothing else may be on these two pins.`, "The wire is in"))) return;
        const x = await ask(`doctor jumper ${a.value} ${b.value}`);
        say(x.r, `GPIO ${a.value} and ${b.value}: ${x.d}`);
      }));
    }),
    menuCard("drive", "All pins, full test", "Every free pin is driven high and low, and short circuits are looked for.", (row, run) =>
      row.append(
        run("Start", async (say) => {
          if (blockedPins().length) throw Error(`GPIO ${blockedPins().join(", ")} is blocked on this board, and this test drives every pin.`);
          if (wrongBoard()) throw Error(wrongBoard()); // it would drive pins this board uses itself
          if (!(await confirmBox("All pins, full test", "Unplug EVERYTHING from the board's pins first (wires, sensors, relays, camera). Only the USB cable may stay.\n\nThe test drives the pins and could damage connected parts.", "Nothing is connected"))) return;
          const x = await ask("doctor drive yes", 15000);
          say(x.r, x.d);
        }),
      )),
    menuCard("i2c", "Find I2C devices", "Lists the sensors and displays on two pins.", (row, run) => {
      const sda = el("select", { ariaLabel: "SDA pin" }, ...pinOptions(all, spec?.i2c?.sda));
      const scl = el("select", { ariaLabel: "SCL pin" }, ...pinOptions(all, spec?.i2c?.scl));
      row.append(sda, scl, run("Search", async (say) => {
        const x = await ask(`doctor i2c ${sda.value} ${scl.value}`, 10000);
        say(x.n ? "pass" : "warn", x.n ? `${x.n} found: ${x.d}` : "nothing answered (check SDA, SCL, 3V3 and GND)");
      }));
    }),
    menuCard("echo", "Connection test", "Sends 10 messages to the board and back over the connection in use (USB, MQTT or Bluetooth).", (row, run) =>
      row.append(
        run("Start", async (say, note) => {
          const times = await roundTrips(10, note);
          say("pass", `${Links.state.link.name}: 10 of 10 came back, ${Math.round(times)} ms each`);
        }),
      )),
  );
}

// ── Pins ──
let chosen = null;
let levels = null; // Map pin → "0" | "1"
let volts = new Map(); // pin → volts, where the chip can measure them
let changed = new Map(); // pin → when its level or voltage last changed
let boardDown = false; // the mouse is down on the picture: redrawing would lose the click
$("board").addEventListener("pointerdown", () => (boardDown = true));
for (const e of ["pointerup", "pointercancel"]) window.addEventListener(e, () => setTimeout(() => (boardDown = false)));
const CHANGE_MS = 1500;
let modes = new Map(); // pin → mode letter
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
const gpioOf = (label) => (/:(\d+)$/.test(label) ? Number(label.split(":")[1]) : null);
function drawBoard() {
  const spec = boards.find((b) => b.id === $("f-board").value);
  if (!spec?.look) return;
  const { left, right, name, module } = spec.look;
  const step = 22;
  const n = Math.max(left.length, right.length);
  const h = n * step + 40;
  const root = svg("svg", { viewBox: `0 0 460 ${h}`, role: "group", "aria-label": `Pins of the ${name}` });
  root.append(
    svg("rect", { x: 130, y: 10, width: 200, height: h - 26, rx: 8, class: "pcb" }),
    svg("rect", { x: 170, y: 14, width: 120, height: 26, class: "ant" }),
    svg("rect", { x: 170, y: 40, width: 120, height: 118, rx: 3, class: "shield" }),
    svg("text", { x: 230, y: 96, class: "mid name" }, spec.look.chip),
    svg("text", { x: 230, y: 114, class: "mid" }, module.split(/ \u00b7 /)[0]),
    svg("text", { x: 230, y: 205, class: "mid onpcb" }, name),
  );
  const sockets = spec.look.ports || [{ label: "USB" }];
  sockets.forEach((p, i) => {
    const x = 230 + (i - (sockets.length - 1) / 2) * 74;
    root.append(svg("rect", { x: x - 22, y: h - 42, width: 44, height: 34, rx: 5, class: "usb" }), svg("text", { x, y: h - 21, class: "mid" }, p.label));
  });
  const side = (list, isLeft) =>
    list.forEach((label, i) => {
      const gpio = gpioOf(label);
      const y = 34 + i * step;
      const can = gpio !== null && (pinSets ? pinSets.all.includes(gpio) : true);
      const strap = gpio !== null && spec.strapping?.[gpio] !== undefined;
      const x = isLeft ? 130 : 330;
      const lv = can ? levels?.get(gpio) : undefined;
      const mode = modes.get(gpio) || ".";
      const g = svg("g", { class: ["pin", can ? "" : "no", strap ? "strap" : "", lv === "1" ? "high" : lv === "0" ? "low" : "", /[hlbP]/.test(mode) ? "out" : "", gpio !== null && gpio === chosen ? "sel" : "", can && Date.now() - (changed.get(gpio) || 0) < CHANGE_MS ? "chg" : ""].filter(Boolean).join(" ") });
      const printed = label.split(":")[0];
      const text = gpio === null ? label : printed === String(gpio) ? "GPIO " + gpio : `${printed} (GPIO ${gpio})`;
      const d = isLeft ? -1 : 1;
      g.append(svg("rect", { x: isLeft ? 2 : 322, y: y - 11, width: 136, height: 22, rx: 5, class: "hit" }), svg("circle", { cx: x, cy: y, r: 7.5, class: "dot" }));
      const t = svg("text", { x: x + d * 14, y: y + 4, class: "lab", "text-anchor": isLeft ? "end" : "start" }, text);
      if (lv !== undefined) {
        const s = svg("tspan", { class: "lv" }, (lv === "1" ? " H" : " L") + (volts.has(gpio) ? ` ${volts.get(gpio).toFixed(1)} V` : ""));
        t.append(s);
      }
      g.append(t);
      if (can) {
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.setAttribute("aria-label", `${text}${lv === undefined ? "" : lv === "1" ? ", high" : ", low"}${volts.has(gpio) ? `, ${volts.get(gpio).toFixed(1)} volts` : ""}`);
        const pick = () => {
          chosen = gpio;
          drawBoard();
          drawPin();
        };
        g.onclick = pick;
        g.onkeydown = (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          pick();
          document.querySelector(".pin.sel")?.focus();
        };
      }
      root.append(g);
    });
  side(left, true);
  side(right, false);
  const focus = document.activeElement?.closest?.(".pin.sel");
  $("board").replaceChildren(root);
  if (focus) document.querySelector(".pin.sel")?.focus();
}
const MODE = { ".": "free", h: "output high", l: "output low", b: "blinking", P: "PWM", i: "input", u: "input, pull-up", d: "input, pull-down", a: "analog input" };
let pinNote = "";
function drawPin() {
  const card = $("pinCard");
  if (chosen === null) {
    card.replaceChildren(el("h3", { textContent: "Choose a pin" }), el("p", { textContent: Links.state.link ? "Click a pin on the picture. Then switch it, or read it." : "Connect the board, then click a pin on the picture." }));
    return;
  }
  const spec = boards.find((b) => b.id === $("f-board").value);
  const why = spec.strapping?.[chosen];
  const note = spec.notes?.[chosen];
  const send = async (mode) => {
    if (why && /high|low|blink|pwm/.test(mode) && !(await confirmBox(`GPIO ${chosen} is a boot pin`, `It sets: ${why}. Driving it is fine while the program runs, but if something holds it at the next start, the board may not boot.`, "Drive it"))) return;
    const pin = chosen;
    const x = await ask(`doctor pin ${pin} ${mode}`);
    pinNote = x.mv !== undefined ? `${x.mv} mV (${x.v} of 4095)` : x.m === "pwm" ? `duty ${x.v} of 255` : x.v >= 0 ? (x.v ? "reads HIGH" : "reads LOW") : "";
    const driven = { high: 1, low: 0 }[x.m];
    if (driven !== undefined && x.v !== driven) pinNote += ": it does not follow! Something holds this pin.";
    await readPins();
    drawPin();
  };
  const b = (label, mode) => {
    const x = el("button", { textContent: label, disabled: !Links.state.link });
    x.onclick = attempt(() => send(typeof mode === "function" ? mode() : mode));
    return x;
  };
  const duty = el("input", { type: "range", min: 0, max: 255, value: 128, ariaLabel: "PWM strength" });
  duty.onchange = attempt(() => send("pwm " + duty.value));
  const lv = levels?.get(chosen);
  card.replaceChildren(
    el("h3", { textContent: "GPIO " + chosen }),
    el("p", {}, el("span", { className: "big-level", textContent: lv === undefined ? "–" : lv === "1" ? "HIGH" : "LOW" }), (volts.has(chosen) ? ` ${volts.get(chosen).toFixed(2)} V` : "") + " " + (MODE[modes.get(chosen) || "."] || "")),
    el("p", { className: "out", textContent: pinNote, role: "status" }),
    ...(why ? [el("p", { className: "why", textContent: `Boot pin: ${why}` })] : []),
    ...(note ? [el("p", { textContent: `On this board: ${note}` })] : []),
    el("b", { textContent: "Output" }),
    el("div", { className: "row" }, b("High", "high"), b("Low", "low"), b("Blink", "blink")),
    el("label", { className: "row" }, "PWM ", duty),
    el("b", { textContent: "Input" }),
    el("div", { className: "row" }, b("Pull-up", "pullup"), b("Pull-down", "pulldown"), ...(spec.adc.includes(chosen) ? [b("Analog (mV)", "adc")] : [])),
    el("div", { className: "row" }, b("Set free", "free")),
    el("p", { textContent: "Never connect more than 3.3 V to a pin. Before driving a pin, be sure that nothing connected to it is an output too." }),
  );
}
async function readPins() {
  if (!pinSets) pinSets = await ask("doctor pins");
  const x = await ask("doctor read volts"); // (an older program on the board sends no voltages)
  const lv = new Map(pinSets.all.map((p, i) => [p, x.lv[i]]));
  const mv = new Map((x.mv || "").split(",").filter(Boolean).map((s) => [Number(s.split(":")[0]), Number(s.split(":")[1]) / 1000]));
  for (const [p, v] of lv) if (levels && (levels.get(p) !== v || Math.abs((mv.get(p) ?? 0) - (volts.get(p) ?? mv.get(p) ?? 0)) >= 0.2)) changed.set(p, Date.now());
  levels = lv;
  volts = mv;
  modes = new Map(pinSets.all.map((p, i) => [p, x.md[i]]));
  drawAllButtons();
  if (!boardDown) drawBoard();
}
// The pins the chosen board has on its headers. A program made for another board may
// know more: pins that this board uses itself (Ethernet chip, SD card).
const C3 = "esp32c3-dual"; // the 30-pin ESP32-C3
const specNow = () => boards.find((b) => b.id === $("f-board").value);
function ownPins(list) {
  const look = specNow()?.look;
  if (!look) return list || [];
  const has = new Set([...look.left, ...look.right].map(gpioOf));
  return (list || []).filter((p) => has.has(p));
}
// What this browser knows of each board (by its MAC address): the type chosen for it by
// hand, and the pins that made it restart or disconnect ("Find problem pin").
let known = {};
try {
  known = JSON.parse(localStorage.getItem("microflow.doctorBoards") || "{}");
} catch {}
const knownBoard = () => known[found.info?.mac] || {};
function remember(values) {
  if (!found.info?.mac) return;
  known[found.info.mac] = { ...knownBoard(), ...values };
  try {
    localStorage.setItem("microflow.doctorBoards", JSON.stringify(known));
  } catch {}
}
const blockedPins = () => knownBoard().blocked || [];
const safePins = () => ownPins(pinSets?.safe).filter((p) => !blockedPins().includes(p));
const kinOf = (id) => boards.find((b) => b.id === id)?.variantOf || id;
function wrongBoard() {
  if (!Links.state.link || !found.info) return "";
  const other = found.info.board && kinOf(found.info.board) !== kinOf($("f-board").value);
  return other || (pinSets && ownPins(pinSets.safe).length < pinSets.safe.length) ? `The program on this board was made for another board type, not ${specNow()?.look?.name || "the chosen one"}. Upload Board Doctor again by USB (Update program).` : "";
}
// All on / All off / All inputs: every pin but the boot pins, one after another.
let allBusy = false;
function drawAllButtons() {
  const warn = wrongBoard();
  if ($("boardWarn").textContent !== warn) $("boardWarn").textContent = warn;
  $("boardWarn").hidden = !warn;
  const bad = Links.state.link ? blockedPins() : [];
  $("blocked").hidden = !bad.length;
  $("blockedText").textContent = `Blocked, it cut the connection: GPIO ${bad.join(", ")}.`;
  $("findPin").classList.toggle("primary", finding);
  for (const id of ["allOn", "allOff", "flashAll", "findPin", "allUp", "allIn", "freeAll"]) $(id).disabled = !Links.state.link || allBusy;
  // Green: every pin is set that way now (as the board itself reports).
  for (const [id, mode] of [["allOn", "h"], ["allOff", "l"], ["allUp", "u"], ["allIn", "d"]]) {
    const on = !!Links.state.link && safePins().length > 0 && safePins().every((p) => modes.get(p) === mode);
    $(id).classList.toggle("primary", on);
    $(id).setAttribute("aria-pressed", String(on));
  }
  $("flashAll").classList.toggle("primary", flashing);
}
async function setAll(mode) {
  if (!Links.state.link) throw Error("Connect the board first.");
  await readPins();
  const pins = safePins();
  // Asked again unless every pin is already driven by these buttons.
  const pull = mode.startsWith("pull");
  if (!pull && pins.some((p) => !/[hl]/.test(modes.get(p))) && !(await confirmBox(mode === "high" ? "All pins on" : "All pins off", `This drives ${pins.length} pins ${mode === "high" ? "HIGH (3.3 V)" : "LOW (0 V)"}. The boot pins are left out.\n\nUnplug the camera, sensors and other parts first: they could be damaged, and relays or motors could start.`, "Drive the pins"))) return;
  const link = Links.state.link;
  const held = [];
  allBusy = true;
  drawAllButtons();
  try {
    for (const [k, p] of pins.entries()) {
      if (!link || Links.state.link !== link) throw Error(LOST);
      $("allNote").textContent = `${k + 1} of ${pins.length}…`;
      const x = await ask(`doctor pin ${p} ${mode}`);
      if (x.v !== (mode === "high" || mode === "pullup" ? 1 : 0)) held.push(p);
    }
    if (pull) $("allNote").textContent = `${pins.length} inputs. ` + (mode === "pullup" ? "Join a pin to GND: it goes LOW." : "Join a pin to 3V3: it goes HIGH.") + (held.length ? ` Already ${mode === "pullup" ? "LOW" : "HIGH"}: GPIO ${held.join(", ")}` : "");
    else $("allNote").textContent = `${pins.length} pins ${mode === "high" ? "on" : "off"}` + (held.length ? `, but GPIO ${held.join(", ")} did not follow: something holds ${held.length > 1 ? "them" : "it"}` : "");
  } catch (e) {
    $("allNote").textContent = "";
    throw Links.state.link === link ? e : Error(LOST);
  } finally {
    allBusy = false;
    drawAllButtons();
  }
  pinNote = "";
  await readPins();
  drawPin();
}
// Flash all: every pin on and off for some seconds. The board ends it by itself; a board
// with an older program gets each pin set, and set free at the end.
const FLASH_S = 5;
const LOST = "The connection was lost: driving the pins made the board stop or restart. Connect again and press Find problem pin.";
let finding = false;
// One pin at a time: high, low, free. The pin at which the board restarts or stops
// answering is blocked on this board from then on.
async function findPin() {
  if (!Links.state.link) throw Error("Connect the board first.");
  if (wrongBoard()) throw Error(wrongBoard());
  if (!pinSets) await readPins();
  const pins = safePins();
  if (!(await confirmBox("Find the problem pin", `Each of the ${pins.length} pins goes HIGH, then LOW, one after another. The pin that makes the board restart or disconnect is named and blocked.\n\nUnplug the camera, sensors and other parts first: they could be damaged, and relays or motors could start.`, "Start"))) return;
  const link = Links.state.link;
  const uptime = async () => (await ask("doctor info")).up;
  let bad = null;
  allBusy = finding = true;
  drawAllButtons();
  try {
    await ask("doctor free");
    let up = await uptime();
    for (const [k, p] of pins.entries()) {
      $("allNote").textContent = `Testing GPIO ${p} (${k + 1} of ${pins.length})…`;
      let gone = false;
      let error = null;
      try {
        await ask(`doctor pin ${p} high`);
        await sleep(300);
        await ask(`doctor pin ${p} low`);
        await sleep(200);
        await ask(`doctor pin ${p} free`);
        const now = await uptime();
        gone = now < up; // it restarted
        up = now;
      } catch (e) {
        error = e;
      }
      // One lost answer is not a lost board: ask once more.
      if (error && Links.state.link === link)
        try {
          const now = await uptime();
          gone = now < up;
          up = now;
          await ask(`doctor pin ${p} free`);
        } catch {
          gone = true;
        }
      if (gone || Links.state.link !== link) {
        bad = p;
        break;
      }
      await readPins().catch(() => {});
    }
  } finally {
    if (bad !== null) remember({ blocked: [...new Set([...blockedPins(), bad])].sort((a, b) => a - b) });
    allBusy = finding = false;
    $("allNote").textContent =
      bad === null ? `No single pin cuts the connection (${pins.length} tested). All of them together may need more power: try another USB port or a powered hub.` : `GPIO ${bad} cut the connection. It is blocked now.${Links.state.link === link ? "" : " Connect again."} Press Find problem pin again to test the rest.`;
    drawAllButtons();
  }
}
$("findPin").onclick = attempt(findPin);
$("unblock").onclick = attempt(async () => {
  if (!(await confirmBox("Allow the pins again", `GPIO ${blockedPins().join(", ")} cut the connection to this board. Drive them again?`, "Allow"))) return;
  remember({ blocked: [] });
  drawAllButtons();
});
let flashing = false;
async function flashAll() {
  if (!Links.state.link) throw Error("Connect the board first.");
  if (wrongBoard()) throw Error(wrongBoard()); // it would drive pins this board uses itself
  if (!pinSets) await readPins();
  const pins = safePins();
  if (!(await confirmBox("Flash all pins", `All ${pins.length} pins go HIGH and LOW for ${FLASH_S} seconds, then stop. The boot pins are left out.\n\nUnplug the camera, sensors and other parts first: they could be damaged, and relays or motors could start.`, "Flash the pins"))) return;
  const link = Links.state.link;
  let old = false;
  allBusy = flashing = true;
  drawAllButtons();
  try {
    $("allNote").textContent = "Flashing…";
    try {
      if (blockedPins().length) throw Error("unknown doctor command"); // the board's own flash drives them too
      await ask("doctor flash " + FLASH_S);
    } catch (e) {
      if (!/unknown doctor command/.test(e.message)) throw e;
      old = true;
      for (const p of pins) await ask(`doctor pin ${p} blink`);
    }
    for (const end = Date.now() + FLASH_S * 1000; Date.now() < end && Links.state.link === link; ) {
      $("allNote").textContent = `Flashing… ${Math.ceil((end - Date.now()) / 1000)} s`;
      await readPins();
      await sleep(120);
    }
  } catch (e) {
    throw Links.state.link === link ? e : Error(LOST);
  } finally {
    if (old && Links.state.link === link) await ask("doctor free").catch(() => {});
    allBusy = flashing = false;
    $("allNote").textContent = "";
    drawAllButtons();
  }
  if (Links.state.link !== link) throw Error(LOST);
  if (!old) await sleep(300);
  await readPins();
  $("allNote").textContent = `${pins.length} pins flashed for ${FLASH_S} seconds.`;
  pinNote = "";
  drawPin();
}
$("flashAll").onclick = attempt(flashAll);
$("allOn").onclick = attempt(() => setAll("high"));
$("allUp").onclick = attempt(() => setAll("pullup"));
$("allIn").onclick = attempt(() => setAll("pulldown"));
$("allOff").onclick = attempt(() => setAll("low"));
$("freeAll").onclick = attempt(async () => {
  $("allNote").textContent = "";
  await ask("doctor free");
  pinNote = "";
  await readPins();
  drawPin();
});
// Is the picture live? Said beside the Live levels box.
function liveNote(text, on) {
  if ($("liveNote").textContent !== text) $("liveNote").textContent = text;
  $("liveNote").classList.toggle("on", !!on);
}
(async function liveLoop() {
  for (;;) {
    await sleep(Links.state.link?.kind === "mqtt" ? 3000 : 300);
    if (tab !== "pins") continue;
    if (!Links.state.link) liveNote("board not connected");
    else if (!$("live").checked) liveNote("stopped");
    if (document.hidden || !$("live").checked || !Links.state.link || !Links.idle() || allBusy || $("dialog").open) continue;
    const state = () => JSON.stringify([levels?.get(chosen), modes.get(chosen), volts.get(chosen)?.toFixed(2)]);
    const before = state();
    try {
      await readPins();
      liveNote("live", true);
      // (Not while the PWM slider is being moved.)
      if (before !== state() && !$("pinCard").contains(document.activeElement)) drawPin();
    } catch (e) {
      if (Links.state.link) liveNote("no answer: " + e.message);
    }
  }
})();

// ── Speed ──
async function roundTrips(n, note) {
  let total = 0;
  for (let k = 0; k < n; k++) {
    note?.(`${k + 1} of ${n}…`);
    const t0 = performance.now();
    await ask(`doctor echo t${k}${Math.floor(Math.random() * 1e6)}`);
    total += performance.now() - t0;
  }
  return total / n;
}
// Speeds measured with this browser: { test: { chip: { mac: value } } }.
let speedsKept = {};
try {
  speedsKept = JSON.parse(localStorage.getItem("microflow.doctorSpeeds") || "{}") || {};
} catch {}
function keepSpeed(id, x) {
  const chip = Core.chipFamily(found.info?.chip);
  if (!Core.SPEED_RANGES[id] || !x.u || !(x.v > 0) || !chip) return;
  ((speedsKept[id] ??= {})[chip] ??= {})[found.info.mac] = x.v;
  try {
    localStorage.setItem("microflow.doctorSpeeds", JSON.stringify(speedsKept));
  } catch {}
}
// The line under a speed test: where this board is, and what other chips reach.
function speedLine(id) {
  const x = found.speed[id];
  const mine = x?.u ? x.v : null;
  const scale = Core.speedLanes(id, mine, speedsKept[id], found.info?.mac);
  if (!scale || (x && mine === null)) return null; // (no PSRAM to compare)
  const mineChip = Core.chipFamily(found.info?.chip);
  const at = (v) => Math.min(100, (v / scale.max) * 100);
  const num = (v) => (v >= 100 ? Math.round(v) : Number(v.toFixed(1)));
  const rows = [];
  scale.lanes.forEach((l, k) => {
    const row = k + 2;
    const span = ([lo, hi]) => (num(lo) === num(hi) ? `${num(lo)}` : `${num(lo)}–${num(hi)}`);
    const text = l.own ? span(l.own) + " measured" : span(l.range) + " estimated";
    const title = `${l.chip}: ${span(l.range)} estimated` + (l.own ? `, ${span(l.own)} measured on ${l.boards} other board${l.boards > 1 ? "s" : ""}` : "") + ` (${Core.SPEED_UNITS[id]})`;
    const cls = l.chip === mineChip ? " me" : "";
    const bands = [[l.range, " est"], [l.own, ""]].filter(([r]) => r).map(([[lo, hi], kind]) => {
      const band = el("i", { className: "band" + kind });
      band.style.left = `min(${at(lo)}%, 100% - 6px)`;
      band.style.width = `max(6px, ${at(hi) - at(lo)}%)`;
      return band;
    });
    const cells = [el("span", { className: "chip" + cls, textContent: l.chip }), el("span", { className: "lane" + cls, title }, ...bands), el("span", { className: "range" + cls, textContent: text })];
    for (const c of cells) c.style.gridRow = row;
    rows.push(...cells);
  });
  const end = scale.lanes.length + 2;
  const axis = el("span", { className: "axis" }, el("span", { textContent: "0" }), el("span", { textContent: `${num(scale.max)} ${Core.SPEED_UNITS[id]}` }));
  axis.style.gridRow = end;
  const over = el("span", { className: "over" });
  over.style.gridRow = `1 / ${end}`;
  if (mine !== null) {
    const mark = el("i", { className: "mark" });
    const tag = el("b", { className: "tag", textContent: `this board ${num(mine)}` });
    mark.style.left = tag.style.left = at(mine) + "%";
    tag.style.transform = `translateX(-${at(mine)}%)`; // never outside the line's ends
    over.append(mark, tag);
  }
  return el("div", { className: "speedline" + (mine === null ? "" : " marked") }, ...rows, over, axis);
}
function drawSpeed() {
  const kind = Links.state.link?.name.split(" ")[0] || "Connection";
  const rows = [...Core.SPEEDS, { id: "trip", name: `${kind}: message there and back` }, { id: "link", name: `${kind}: data from the board` }];
  $("speeds").replaceChildren(
    ...rows.flatMap((s) => {
      const x = found.speed[s.id];
      if (x) x.name = s.name;
      const line = speedLine(s.id);
      const row = el("tr", {}, el("td", { textContent: s.name }), el("td", { className: "n", textContent: x ? (x.u ? `${x.v >= 100 ? Math.round(x.v) : x.v.toFixed(1)} ${x.u}` : "—") : "" }), el("td", { className: "hint", textContent: x?.d || "" }));
      return line ? [row, el("tr", { className: "compare" }, el("td", { colSpan: 3 }, line))] : [row];
    }),
  );
  $("runSpeed").disabled = !Links.state.link || running;
}
$("runSpeed").onclick = attempt(async () => {
  running = true;
  found.speed = {};
  drawAll();
  try {
    for (const s of Core.SPEEDS) {
      const x = await ask("doctor speed " + s.id, 15000);
      found.speed[s.id] = { v: x.v, u: x.u, d: x.d };
      keepSpeed(s.id, x);
      drawSpeed();
    }
    found.speed.trip = { v: await roundTrips(8), u: "ms", d: "average of 8 messages" };
    drawSpeed();
    const link = Links.state.link.kind;
    if (link === "mqtt") found.speed.link = { v: 0, u: "", d: "connect by USB or Bluetooth to measure this" };
    else {
      const size = link === "usb" ? 4096 : 460;
      const base = found.speed.trip.v; // the question's own time
      const t0 = performance.now();
      for (let k = 0; k < 4; k++) await ask("doctor blob " + size, 15000);
      const took = performance.now() - t0;
      const ms = Math.max(took / 2, took - (size > 1000 ? 4 * base : 0));
      found.speed.link = { v: (4 * size) / ms, u: "KB/s", d: `4 × ${size} bytes${link === "usb" ? "; a USB-to-serial chip at 115200 baud gives at most 11.5 KB/s" : ""}` };
    }
    found.at = new Date();
  } finally {
    running = false;
    drawAll();
  }
});

// ── Update ──
const METHODS = { usb: "USB cable", lan: "WiFi", mqtt: "MQTT" };
function drawUpdate() {
  const f = form();
  const usbPort = ports.find((p) => p.path === f.serialPort);
  const noBoard = !!f.serialPort && !usbPort?.vendorId; // COM1 and the like: a port of the PC itself
  for (const m of Object.keys(METHODS)) {
    const why = Core.updateProblem(m, f) || (m === "usb" && noBoard ? "No board on this port: plug the board in, then choose its port (↻)." : "");
    document.querySelector(`[data-why=${m}]`).textContent = why;
    document.querySelector(`[data-up=${m}]`).disabled = !!why || uploading;
  }
  for (const kind of ["local", "public"]) {
    $("state-" + kind).textContent = brokers[kind].url || "not installed";
    $("state-" + kind).classList.toggle("none", !brokers[kind].url);
  }
  $("brokerName").textContent = brokerKind === "local" ? "Local" : "Public";
  $("brokerNow").textContent = brokers[brokerKind].url || "not installed";
  $("localTip").hidden = brokerKind !== "local" || !!brokers.local.url;
  const noBroker = !f.brokerUrl.trim();
  $("goMqtt").hidden = $("mqttId").hidden = noBroker;
  $("mqttNone").hidden = !noBroker;
  $("detect").disabled = uploading || !f.serialPort || noBoard;
  // What is on the chosen port: an upload goes there whatever the tests' connection is.
  const tests = Links.state.link;
  $("usbHere").textContent = !f.serialPort || noBoard
    ? ""
    : `A board is on ${f.serialPort}. The upload goes to this port directly` +
        (tests?.kind === "usb" && tests.name !== "USB " + f.serialPort ? `; careful: the tests are connected to another board (${tests.name.slice(4)}).` : tests ? "." : ": the tests do not need to be connected.");
  const doctor = !$("program").value;
  const wifi = !!f.ssid.trim();
  $("f-psram").disabled = !doctor || f.board === C3; // (the C3 has no PSRAM)
  $("programNote").textContent = !wifi
    ? "No WiFi name: the program will work by USB" + (doctor ? " and Bluetooth" : "") + " only, so later updates need USB."
    : !Core.brokerHost(f)
      ? "No broker that the board can reach: updates will work by USB and WiFi. Add a Broker URL for MQTT updates (an address of this PC only, such as 127.0.0.1, does not work)."
      : "The new program will accept updates by USB, WiFi and MQTT.";
}
function saveForm() {
  const keep = {};
  for (const id of ["board", "psram", "deviceId", "ip", "serialPort"]) keep[id] = $("f-" + id).value;
  // (Never a broker's password.)
  keep.brokerKind = brokerKind;
  keep.brokers = Object.fromEntries(Object.entries(brokers).map(([k, b]) => [k, { url: b.url, username: b.username }]));
  try {
    localStorage.setItem("microflow.doctor", JSON.stringify(keep));
  } catch {}
}
$("brokerSetup").onclick = () => $("brokerBox").showModal();
$("tab-update").addEventListener("input", (e) => {
  if (e.target.name === "brokerKind") chooseBroker(e.target.value);
  else keepBroker();
  saveForm();
  drawUpdate();
});
let boardPicked = false; // chosen by hand: a connection does not change it
$("f-board").addEventListener("change", () => {
  boardPicked = true;
  if (Links.state.link) remember({ board: $("f-board").value });
  chosen = null;
  drawAll();
});
$("detect").onclick = attempt(async () => {
  if (Links.state.link?.kind === "usb") await Links.close();
  $("detect").textContent = "Reading…";
  try {
    const x = await api("chip/info", { path: $("f-serialPort").value });
    const c3 = /C3/i.test(x.chip || "");
    if (!c3 && !/S3/i.test(x.chip || "")) throw Error(`This is an ${x.chip || "unknown chip"}: Board Doctor is for the ESP32-S3 and the 30-pin ESP32-C3.`);
    if (c3 || specNow()?.id === C3) {
      $("f-board").value = c3 ? C3 : "esp32s3"; // another chip than the one chosen
      chosen = null;
      drawAll();
    }
    // A Dev Module: the version for this memory; other memory, the plain one.
    const sel = specNow();
    if (sel && (sel.variantOf || sel.id) === "esp32s3") {
      const fit = boards.find((b) => b.variantOf === "esp32s3" && b.flashMB === x.flashMB && x.psramMB >= 8);
      $("f-board").value = fit?.id || "esp32s3";
      $("f-psram").value = fit ? "auto" : !x.psramMB ? "none" : x.psramMB >= 8 ? "opi" : "enabled";
      chosen = null;
      drawAll();
    }
    saveForm();
    toast(`${x.chip}: ${x.flashMB || "?"} MB flash, ${x.psramMB ? x.psramMB + " MB PSRAM" : "no PSRAM"}.`);
  } finally {
    $("detect").textContent = "Detect chip";
  }
});
function upText(text, bad) {
  $("upText").textContent = text;
  $("upText").classList.toggle("bad", !!bad);
}
Links.state.onEvent = (e) => {
  if (!uploading) return;
  if (e.kind === "progress") {
    if (Number.isFinite(e.pct)) $("upBar").firstElementChild.style.width = e.pct + "%";
    upText(`${e.message || "Working"}… ${Math.round(e.pct || 0)} %`);
  }
  if (["build", "ota", "verify", "error"].includes(e.kind)) {
    $("upLog").textContent = ($("upLog").textContent + e.message + (e.message.endsWith("\n") ? "" : "\n")).slice(-20000);
    $("upLog").scrollTop = 1e9;
  }
};
for (const button of document.querySelectorAll("[data-up]"))
  button.onclick = attempt(async () => {
    const method = button.dataset.up;
    const f = form();
    const id = $("program").value;
    const name = id ? $("program").selectedOptions[0].textContent : "Board Doctor";
    const flow = id ? await api("flows/" + encodeURIComponent(id)) : Core.flow(f.board);
    if (id && flow.chips?.length > 1) throw Error("This flow has several chips: upload it from the Microflow editor, where you choose the chip.");
    const target = f.targetId.trim() || f.deviceId.trim() || Core.DEVICE_ID;
    const where = method === "usb" ? f.serialPort : method === "lan" ? f.ip.trim() : target;
    const label = $("f-board").selectedOptions[0].textContent;
    if (!(await confirmBox("Replace the program?", `“${name}” replaces the program on the board at ${where} (${METHODS[method]}).\nBoard type: ${label}.${id && flow.board && flow.board !== f.board ? `\n\nCareful: this flow was made for another board type (${flow.board}).` : ""}`, "Replace it"))) return;
    if (method === "usb" && !f.ssid.trim() && !(await confirmBox("No WiFi name", "The WiFi name is empty, so the board will have no WiFi and no IP address. Cancel, and enter the WiFi name and password above.", "Upload without WiFi"))) return $("f-ssid").focus();
    const was = knownBoard().board;
    if (method === "usb" && was && kinOf(was) !== kinOf(f.board) && !(await confirmBox("Another board type?", `The last board connected (${found.info.mac}) is a ${boards.find((b) => b.id === was)?.label || was}, as you chose for it, but this upload is for ${label}.\n\nThe wrong type drives the wrong pins.`, "Upload anyway"))) return;
    const settings = Core.settings(f, { doctor: !id });
    const port = ports.find((p) => p.path === f.serialPort);
    if (method !== "usb" && /^303a$/i.test(port?.vendorId || "")) settings.usbCdc = true;
    await Links.close();
    Links.events();
    uploading = true;
    $("upBox").hidden = false;
    $("upLog").textContent = "";
    $("upBar").firstElementChild.style.width = "0";
    upText("Starting… the first build takes a few minutes.");
    $("upBox").scrollIntoView({ block: "end" });
    drawUpdate();
    try {
      const r = await api("upload", { flow, settings, method, target: { ip: f.ip.trim(), deviceId: target }, broker: settings.mqtt ? broker() : method === "mqtt" ? broker() : undefined });
      if (r.board) $("f-board").value = r.board; // the version of the board for this module
      $("upBar").firstElementChild.style.width = "100%";
      upText(`Done: “${name}” is on the board.`);
      if (method === "usb" && r.port) await loadPorts().then(() => ($("f-serialPort").value = $("port").value = r.port));
      if (!id) {
        $("f-targetId").value = $("mqttId").value = settings.deviceId;
        upText("Done. Connecting to the board…");
        await sleep(5000);
        uploading = false;
        try {
          await Links.open(() => (method === "mqtt" ? Links.mqtt(settings.deviceId, broker) : method === "usb" ? Links.usb(r.port || f.serialPort) : settings.mqtt ? Links.mqtt(settings.deviceId, broker) : Promise.reject(Error("connect by USB or Bluetooth"))));
          await afterConnect();
          upText("Done. Board Doctor is on the board. Waiting for its WiFi address…");
          await waitIp();
          upText("Done. Board Doctor is on the board" + (found.net ? ": " + Core.wifiText(found.net) : "") + ".");
        } catch (e) {
          whyNot = e.detail || e.message;
          drawUnlinked();
          upText(`Done: Board Doctor is on the board. To go on, press Connect. (${e.detail || e.message})`);
        }
      } else if (method === "usb" && settings.network) {
        upText(`Done: “${name}” is on the board. Waiting for its WiFi address…`);
        await sleep(4000);
        const ip = await Links.flowIp(r.port || f.serialPort).catch(() => null);
        if (ip) {
          $("f-ip").value = ip;
          saveForm();
        }
        upText(`Done: “${name}” is on the board. ` + (ip ? `WiFi IP ${ip}` : "It did not report a WiFi address: check the WiFi name and password (2.4 GHz only)."));
      }
    } catch (e) {
      upText("Not updated: " + (e.detail || e.message), true);
    } finally {
      uploading = false;
      drawUpdate();
    }
  });

// ── Report ──
function drawReport() {
  const i = found.info;
  const v = Core.verdict(found.auto);
  const table = (head, rows) => el("table", {}, el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { textContent: h })))), el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((x) => el("td", {}, x))))));
  if (!i) return $("report").replaceChildren(el("p", { textContent: "No results yet: connect a board and test it." }));
  $("report").replaceChildren(
    el("h2", { textContent: "Board Doctor report" }),
    el("p", {}, el("strong", { textContent: v.done ? v.text : "Automatic test not done" })),
    el("p", { textContent: `${(found.at || new Date()).toLocaleString()} · ${found.via}` }),
    table(["Board", ""], [["Chip", `${i.chip} revision ${i.rev}, ${i.cores} cores, ${i.mhz} MHz`], ["Memory", `${Math.round(i.flash / 1048576)} MB flash, ${i.psram ? Math.round(i.psram / 1048576) + " MB PSRAM" : "PSRAM not used"}`], ["MAC address", i.mac], ...(found.net ? [["WiFi name", found.net.ssid || "—"], ["WiFi IP address", found.net.ip || Core.wifiText(found.net)]] : []), ["Device ID", i.id], ["Program build", i.build]]),
    ...(v.done ? [el("h3", { textContent: "Automatic tests" }), table(["Test", "Result", "Details"], Core.TESTS.filter((t) => found.auto[t.id]).map((t) => [t.name, mark(found.auto[t.id].r), found.auto[t.id].d]))] : []),
    ...(Object.keys(found.hand).length ? [el("h3", { textContent: "Menu tests" }), table(["Test", "Result", "Details"], Object.values(found.hand).map((x) => [x.name, mark(x.r), x.d]))] : []),
    ...(Object.keys(found.speed).length ? [el("h3", { textContent: "Speed" }), table(["Test", "Result", ""], Object.entries(found.speed).map(([id, x]) => [x.name || Core.SPEEDS.find((s) => s.id === id)?.name || id, x.u ? `${x.v.toFixed(1)} ${x.u}` : "—", x.d || ""]))] : []),
    el("p", { className: "hint", textContent: "A PASS means that every test listed here passed at that moment. It does not test parts that were not connected, long-term heat, or every radio condition." }),
  );
}
$("print").onclick = () => window.print();
$("save").onclick = attempt(async () => {
  if (!found.info) throw Error("No results yet.");
  const css = "body{font:15px system-ui;margin:24px;color:#17302a}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px 10px;border-top:1px solid #ccc}.r{font-weight:700}.pass{color:#1f7a45}.warn{color:#93600b}.fail{color:#b42318}";
  const html = `<!doctype html><meta charset="utf-8"><title>Board Doctor report</title><style>${css}</style>${$("report").innerHTML}`;
  const a = el("a", { href: URL.createObjectURL(new Blob([html], { type: "text/html" })), download: `board-doctor-${found.info.mac.replace(/:/g, "")}.html` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("clear").onclick = () => {
  Object.assign(found, { auto: {}, hand: {}, speed: {}, at: null });
  drawAll();
};
function drawAll() {
  drawTests();
  drawMenu();
  drawBoard();
  drawPin();
  drawAllButtons();
  drawSpeed();
  drawUpdate();
  drawReport();
}
// ── Start ──
// The top bar stays in view; what sticks below it needs its height (doctor.css).
new ResizeObserver(() => document.documentElement.style.setProperty("--top", $("top").offsetHeight + "px")).observe($("top"));
new ResizeObserver(() => document.documentElement.style.setProperty("--tools", $("pinTools").offsetHeight + "px")).observe($("pinTools"));
window.addEventListener("beforeunload", (e) => uploading && e.preventDefault());
attempt(async () => {
  const catalog = await api("catalog");
  // (as supports() in lib/doctorfw.js)
  boards = catalog.boards.filter((b) => b.family === "esp32" && (/:esp32s3\b/.test(b.fqbn) || b.id === C3) && b.look);
  const rank = (b) => ((b.variantOf || b.id) === "esp32s3" ? 0 : b.id === C3 ? 1 : 2); // the Dev Modules first
  boards.sort((a, b) => rank(a) - rank(b));
  $("f-board").replaceChildren(...boards.map((b) => el("option", { value: b.id, textContent: b.label })));
  let own = {};
  try {
    editor = JSON.parse(localStorage.getItem("microflow.settings") || "{}");
    own = JSON.parse(localStorage.getItem("microflow.doctor") || "{}");
  } catch {}
  $("f-deviceId").value = Core.DEVICE_ID;
  for (const [k, v] of Object.entries(own)) if (v && typeof v === "string" && !["brokerUrl", "username"].includes(k) && $("f-" + k)) $("f-" + k).value = v;
  // The brokers kept by this page; the editor's own fills its kind if that is empty.
  for (const k of ["local", "public"]) Object.assign(brokers[k], own.brokers?.[k]);
  const olds = [{ url: own.brokers ? "" : own.brokerUrl, username: own.username }, { url: editor.brokerUrl, username: editor.username }];
  for (const o of olds) if (o.url && !brokers[Core.brokerKind(o.url)].url) Object.assign(brokers[Core.brokerKind(o.url)], { url: o.url, username: o.username || "" });
  const first = olds.find((o) => o.url);
  chooseBroker(own.brokerKind === "local" || own.brokerKind === "public" ? own.brokerKind : first ? Core.brokerKind(first.url) : "local");
  if (!$("f-board").value) $("f-board").value = "esp32s3";
  $("mqttId").value = $("f-targetId").value = $("f-deviceId").value;
  $("program").replaceChildren(el("option", { value: "", textContent: "Board Doctor (this test program)" }));
  showTab("auto");
  drawAll();
  const [wifi, list] = await Promise.all([api("settings"), api("flows")]);
  $("f-ssid").value = wifi.ssid || "";
  $("f-password").value = wifi.password || "";
  const { newest, older } = Core.programs(list);
  const option = (x) => el("option", { value: x.id, textContent: x.label });
  $("program").append(...newest.map(option));
  if (older.length) $("program").append(el("optgroup", { label: "Older copies (same names)" }, ...older.map(option)));
  await loadPorts();
  if (own.serialPort && ports.some((p) => p.path === own.serialPort)) $("f-serialPort").value = $("port").value = own.serialPort;
  drawUnlinked();
  drawUpdate();
  // After a page refresh the server still has this tab's port open: take it up again.
  const mine = sessionStorage.getItem(USB_KEY);
  const now = mine && (await api("serial/status").catch(() => null));
  if (now?.connected && now.path === mine && ports.some((p) => p.path === mine)) {
    $("port").value = mine;
    $("goUsb").click();
  }
})();
