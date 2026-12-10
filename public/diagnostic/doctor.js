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
Links.state.onChange = (link, info) => {
  $("link").textContent = link ? `connected · ${link.name}` : "not connected";
  $("link").classList.toggle("on", !!link);
  $("disconnect").hidden = !link;
  $("connect").hidden = !!link;
  if (link) {
    // Another board: its results start from nothing.
    if (found.info && found.info.mac !== info.mac) Object.assign(found, { auto: {}, hand: {}, speed: {} });
    found.info = info;
    found.via = link.name;
    pinSets = null;
  }
  levels = null;
  drawAll();
};
async function readNet() {
  found.net = await ask("doctor net").catch(() => null);
  if (found.net?.ip) {
    $("f-ip").value = found.net.ip;
    saveForm();
  }
  if (Links.state.link) $("link").textContent = `connected · ${Links.state.link.name}` + (found.net?.ip ? ` · IP ${found.net.ip}` : "");
}
// A board that just started needs some seconds to join the WiFi.
async function waitIp(ms = 30000) {
  const link = Links.state.link;
  for (const end = Date.now() + ms; found.net?.ssid && !found.net.ip && Links.state.link === link && link && Date.now() < end; ) {
    await sleep(2000);
    if (Links.idle() && Links.state.link === link) await readNet();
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
    $("link").textContent = "connecting…";
    try {
      await Links.open(make);
      await afterConnect();
    } finally {
      button.disabled = false;
      if (!Links.state.link) $("link").textContent = "not connected";
    }
  }));
connecting($("goUsb"), () => {
  if (!$("port").value) throw Error("No USB port: plug the board in and press ↻.");
  return Links.usb($("port").value);
});
connecting($("goMqtt"), () => {
  if (!broker().url) throw Error("Enter the MQTT Broker URL first (Update program).");
  return Links.mqtt($("mqttId").value.trim(), broker);
});
connecting($("goBle"), () => Links.ble());
$("disconnect").onclick = attempt(async () => {
  if ([...modes.values()].some((m) => m !== ".")) await ask("doctor free").catch(() => {});
  await Links.close();
});
async function loadPorts() {
  ports = await api("serial/ports");
  for (const id of ["port", "f-serialPort"]) {
    const was = $(id).value;
    $(id).replaceChildren(...(ports.length ? ports.map((p) => el("option", { value: p.path, textContent: p.path + (p.manufacturer ? ` · ${p.manufacturer}` : "") })) : [el("option", { value: "", textContent: "no port found" })]));
    if (ports.some((p) => p.path === was)) $(id).value = was;
    else $(id).value = (ports.find((p) => p.vendorId) || ports[0])?.path || "";
  }
  drawUpdate();
}
$("ports").onclick = attempt(loadPorts);
$("port").onchange = () => (($("f-serialPort").value = $("port").value), drawUpdate());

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
  const all = pinSets?.all || [];
  const safe = pinSets?.safe || [];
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
    menuCard("rgb", "RGB LED", "Red, green, blue, one second each. Most boards: GPIO 48; DevKitC-1 v1.1: GPIO 38.", (row, run) => {
      const pin = el("select", { ariaLabel: "LED pin" }, ...pinOptions(all.filter((p) => p === 48 || p === 38), 48));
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
          say(ok ? "pass" : "fail", ok ? "red, green and blue seen" : `no light on GPIO ${pin.value}; try the other pin`);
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
  const step = 25;
  const n = Math.max(left.length, right.length);
  const h = n * step + 120;
  const root = svg("svg", { viewBox: `0 0 460 ${h}`, role: "group", "aria-label": `Pins of the ${name}` });
  root.append(
    svg("rect", { x: 130, y: 10, width: 200, height: h - 26, rx: 8, class: "pcb" }),
    svg("rect", { x: 170, y: 14, width: 120, height: 26, class: "ant" }),
    svg("rect", { x: 170, y: 40, width: 120, height: 118, rx: 3, class: "shield" }),
    svg("text", { x: 230, y: 96, class: "mid name" }, spec.look.chip),
    svg("text", { x: 230, y: 114, class: "mid" }, module),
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
      const y = 66 + i * step;
      const can = gpio !== null && (pinSets ? pinSets.all.includes(gpio) : true);
      const strap = gpio !== null && spec.strapping?.[gpio] !== undefined;
      const x = isLeft ? 130 : 330;
      const lv = can ? levels?.get(gpio) : undefined;
      const mode = modes.get(gpio) || ".";
      const g = svg("g", { class: ["pin", can ? "" : "no", strap ? "strap" : "", lv === "1" ? "high" : lv === "0" ? "low" : "", /[hlbP]/.test(mode) ? "out" : "", gpio !== null && gpio === chosen ? "sel" : ""].filter(Boolean).join(" ") });
      const printed = label.split(":")[0];
      const text = gpio === null ? label : printed === String(gpio) ? "GPIO " + gpio : `${printed} (GPIO ${gpio})`;
      const d = isLeft ? -1 : 1;
      g.append(svg("rect", { x: isLeft ? 2 : 322, y: y - 12, width: 136, height: 24, rx: 5, class: "hit" }), svg("circle", { cx: x, cy: y, r: 7.5, class: "dot" }));
      const t = svg("text", { x: x + d * 14, y: y + 4, class: "lab", "text-anchor": isLeft ? "end" : "start" }, text);
      if (lv !== undefined) {
        const s = svg("tspan", { class: "lv" }, lv === "1" ? " H" : " L");
        t.append(s);
      }
      g.append(t);
      if (can) {
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.setAttribute("aria-label", `${text}${lv === undefined ? "" : lv === "1" ? ", high" : ", low"}`);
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
    el("p", {}, el("span", { className: "big-level", textContent: lv === undefined ? "–" : lv === "1" ? "HIGH" : "LOW" }), " " + (MODE[modes.get(chosen) || "."] || "")),
    el("p", { className: "out", textContent: pinNote, role: "status" }),
    ...(why ? [el("p", { className: "why", textContent: `Boot pin: ${why}` })] : []),
    ...(note ? [el("p", { textContent: `On this board: ${note}` })] : []),
    el("b", { textContent: "Output" }),
    el("div", { className: "row" }, b("High", "high"), b("Low", "low"), b("Blink", "blink")),
    el("label", { className: "row" }, "PWM ", duty),
    el("b", { textContent: "Input" }),
    el("div", { className: "row" }, b("Pull-up", "pullup"), b("Pull-down", "pulldown"), ...(spec.adc.includes(chosen) ? [b("Analog (mV)", "adc")] : [])),
    el("div", { className: "row" }, b("Set free", "free")),
    el("p", { textContent: "Before driving a pin, be sure that nothing connected to it is an output too." }),
  );
}
async function readPins() {
  if (!pinSets) pinSets = await ask("doctor pins");
  const x = await ask("doctor read");
  levels = new Map(pinSets.all.map((p, i) => [p, x.lv[i]]));
  modes = new Map(pinSets.all.map((p, i) => [p, x.md[i]]));
  drawBoard();
}
$("freeAll").onclick = attempt(async () => {
  await ask("doctor free");
  pinNote = "";
  await readPins();
  drawPin();
});
(async function liveLoop() {
  for (;;) {
    await sleep(Links.state.link?.kind === "mqtt" ? 4000 : 1000);
    if (tab !== "pins" || document.hidden || !$("live").checked || !Links.state.link || !Links.idle() || $("dialog").open) continue;
    const before = JSON.stringify([levels?.get(chosen), modes.get(chosen)]);
    try {
      await readPins();
      // (Not while the PWM slider is being moved.)
      if (before !== JSON.stringify([levels?.get(chosen), modes.get(chosen)]) && !$("pinCard").contains(document.activeElement)) drawPin();
    } catch {}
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
function drawSpeed() {
  const kind = Links.state.link?.name.split(" ")[0] || "Connection";
  const rows = [...Core.SPEEDS, { id: "trip", name: `${kind}: message there and back` }, { id: "link", name: `${kind}: data from the board` }];
  $("speeds").replaceChildren(
    ...rows.map((s) => {
      const x = found.speed[s.id];
      if (x) x.name = s.name;
      return el("tr", {}, el("td", { textContent: s.name }), el("td", { className: "n", textContent: x ? (x.u ? `${x.v >= 100 ? Math.round(x.v) : x.v.toFixed(1)} ${x.u}` : "—") : "" }), el("td", { className: "hint", textContent: x?.d || "" }));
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
  for (const m of Object.keys(METHODS)) {
    const why = Core.updateProblem(m, f);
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
  $("detect").disabled = uploading || !f.serialPort;
  const doctor = !$("program").value;
  const wifi = !!f.ssid.trim();
  $("f-psram").disabled = !doctor;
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
$("f-board").addEventListener("change", () => {
  chosen = null;
  drawAll();
});
$("detect").onclick = attempt(async () => {
  if (Links.state.link?.kind === "usb") await Links.close();
  $("detect").textContent = "Reading…";
  try {
    const x = await api("chip/info", { path: $("f-serialPort").value });
    if (!/S3/i.test(x.chip || "")) throw Error(`This is an ${x.chip || "unknown chip"}: Board Doctor is for the ESP32-S3.`);
    if ($("f-board").value === "esp32s3") $("f-psram").value = !x.psramMB ? "none" : x.psramMB >= 8 ? "opi" : "enabled";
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
  drawSpeed();
  drawUpdate();
  drawReport();
}
// ── Start ──
// The top bar stays in view; what sticks below it needs its height (doctor.css).
new ResizeObserver(() => document.documentElement.style.setProperty("--top", $("top").offsetHeight + "px")).observe($("top"));
window.addEventListener("beforeunload", (e) => uploading && e.preventDefault());
attempt(async () => {
  const catalog = await api("catalog");
  boards = catalog.boards.filter((b) => b.family === "esp32" && /:esp32s3\b/.test(b.fqbn) && b.look);
  boards.sort((a, b) => (b.id === "esp32s3") - (a.id === "esp32s3"));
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
  $("program").append(...list.map((x) => el("option", { value: x.id, textContent: x.name })));
  await loadPorts();
  if (own.serialPort && ports.some((p) => p.path === own.serialPort)) $("f-serialPort").value = $("port").value = own.serialPort;
  drawUpdate();
})();
