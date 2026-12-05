// ── 📱 PWA button (bottom of the Peripheral devices pane): control the board's
// on/off outputs (relays, LEDs, outputs, buzzers) from a phone, either through the
// phone panel at micrologiclink.com/pwa (phone-panel/ in this project) and an MQTT
// broker on the internet, or (local mode) through a panel the board serves itself
// on the home WiFi, which needs no broker and no internet (Web in / Web out / Web
// page nodes, lib/webfw.js).
// Auto logic: the button adds (or updates) the program the panel needs, as in
// example #56: a PWA node, a C/C++ node keeping the switches (sw[]) that sets each
// part's Output pin node and sends {"on":[…]} back to the phone (Link out → Link in
// → PWA), and ticks WiFi and MQTT with a broker the phone and the board share.
// Menu login: the setup link (QR code) carries everything but the password; on the
// phone it is entered in ⚙ Setup (HiveMQ Cloud), which a PIN can lock.
const PHONE_HOME = "https://micrologiclink.com/pwa/";
const PHONE_MARK = "// Phone control (PWA button): the phone panel's switches.";
const PHONE_TYPES = ["relay", "led", "gpio-out", "buzzer"];
const PHONE_MAX = 10;
// The brokers of the phone panel (phone-panel/panelcore.js BROKERS): the phone uses
// WebSocket over TLS, the board plain MQTT (1883) or TLS (8883, ESP32 boards).
const PHONE_BROKERS = {
  "hivemq-public": {
    label: "HiveMQ public broker (free, no login)",
    ws: () => "wss://broker.hivemq.com:8884/mqtt",
    board: () => ({ host: "broker.hivemq.com", port: 1883 }),
  },
  "emqx-public": {
    label: "EMQX public broker (free, no login)",
    ws: () => "wss://broker.emqx.io:8084/mqtt",
    board: () => ({ host: "broker.emqx.io", port: 1883 }),
  },
  hivemq: {
    label: "HiveMQ Cloud (free cluster, with login; ESP32 boards)",
    login: true,
    tls: true,
    ws: (host) => `wss://${host}:8884/mqtt`,
    board: (host) => ({ host, port: 8883 }),
  },
};

// The parts the phone can switch, with their on/off signal (at most 10).
function phoneOutputs() {
  const board = periBoard();
  return chipParts()
    .filter((p) => PHONE_TYPES.includes(p.type))
    .map((part) => {
      const sigs = partSignals(part, board).filter((s) => s.dir === "out");
      const sig = sigs.find((s) => s.key === "on") || sigs[0];
      return sig && { part, sig };
    })
    .filter(Boolean);
}
// The program the button made before: its C/C++ node, and around it the PWA node and
// the Link out / Link in back to it (cloud), or the Web in, Web out and Web page
// (local: the board serves the panel itself).
const PHONE_PAGE_MARK = "<!-- Microflow phone panel (PWA button) -->";
const PHONE_API = "phone"; // POST /api/phone (Web in), {"phone": …} in GET /api (Web out)
function phoneLogicNodes() {
  const nodes = chipFlow().nodes;
  const code = nodes.find((n) => n.type === "arduino" && String(n.config?.vars || "").startsWith(PHONE_MARK));
  const into = (type) => code && nodes.find((n) => n.type === type && flow.edges.some((e) => e.from === n.id && e.to === code.id));
  const outOf = (type) => code && nodes.find((n) => n.type === type && flow.edges.some((e) => e.from === code.id && e.to === n.id));
  const linkOut = outOf("link-out");
  const linkIn =
    linkOut && nodes.find((n) => n.type === "link-in" && n.config.link === linkOut.config.link && n.config.link === "phonestate");
  return {
    code,
    pwa: into("pwa") || null,
    linkOut: linkOut || null,
    linkIn: linkIn || null,
    webIn: into("web-in") || null,
    webOut: outOf("web-out") || null,
    page: nodes.find((n) => n.type === "web-page" && String(n.config?.html || "").includes(PHONE_PAGE_MARK)) || null,
  };
}
const phoneName = (base) => {
  const taken = takenNames();
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(base + k)) return base + k;
};
// sinks: the nodes the state goes to (Link out to the PWA node, or Web out).
const phoneSwitchCode = (outs, sinks) => ({
  vars:
    `${PHONE_MARK}\n` +
    "bool sw[10] = {false}; // the panel's switches (on the chip: the truth)\n" +
    '// The state the phone shows: {"on":[1,0,0,…]}\n' +
    "String panelState() {\n" +
    '  String s = "{\\"on\\":[";\n' +
    '  for (int i = 0; i < 10; i++) s += String(i ? "," : "") + (sw[i] ? "1" : "0");\n' +
    '  return s + "]}";\n' +
    "}",
  setup: "",
  message:
    '// From the phone: {"n":1,"on":1} a switch or toggle, {"n":1,"press":1} a push\n' +
    '// button (1 pressed, 0 released), {"get":1} when the panel opens.\n' +
    'int n = (int)jsonNumber(value, "n");\n' +
    "if (n >= 1 && n <= 10) {\n" +
    '  if (jsonHas(value, "on")) sw[n - 1] = jsonNumber(value, "on") != 0;\n' +
    '  if (jsonHas(value, "press")) sw[n - 1] = jsonNumber(value, "press") != 0;\n' +
    "}\n" +
    "// The parts: switch 1 is the first, and so on.\n" +
    outs.map(({ part, node }, i) => `${node.name} = sw[${i}]; // switch ${i + 1}: ${part.name}`).join("\n") +
    "\n" +
    sinks.map((s) => `${s.name} = panelState(); // back to the phone`).join("\n"),
  loop: "",
  error: "",
});

// The panel the board serves itself (local mode): switches that POST to /api/phone
// and read {"phone":{"on":[…]}} from /api. Relative addresses: it also works in the
// simulator (/sim/ on this PC).
function phoneLocalPage(title, names) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // In a <script>: JSON, with < escaped so a name cannot end the script.
  const js = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!doctype html>
${PHONE_PAGE_MARK}
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#2f5d46">
<title>${esc(title)}</title>
<style>
body { margin: 0; font: 17px system-ui, sans-serif; background: #eef2ec; color: #1f2a22; }
header { background: #2f5d46; color: #fff; padding: 14px 16px; }
h1 { margin: 0 0 4px; font-size: 20px; }
#st { font-size: 13px; opacity: .9; }
#st::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: #c9b458; }
#st.ok::before { background: #6fdc8c; }
#st.bad::before { background: #ff7b6b; }
main { padding: 12px; display: grid; gap: 10px; }
.sw { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 16px; border: 1px solid #cdd8cf; border-radius: 12px; background: #fff; font: inherit; color: inherit; text-align: left; }
.knob { width: 52px; height: 30px; border-radius: 15px; background: #c3cbc5; position: relative; flex: none; transition: background .15s; }
.knob::after { content: ""; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; transition: left .15s; }
.on .knob { background: #2f9e5b; }
.on .knob::after { left: 25px; }
.wait { opacity: .55; }
footer { padding: 4px 16px 20px; font-size: 12px; color: #5d6b61; }
</style>
</head>
<body>
<header><h1>${esc(title)}</h1><span id="st">Connecting…</span></header>
<main id="list"></main>
<footer>On this WiFi only, no internet needed. Add to Home screen to keep it as an app.</footer>
<script>
var NAMES = ${js(names)};
var rows = [], busy = 0;
var list = document.getElementById("list"), st = document.getElementById("st");
NAMES.forEach(function (name, i) {
  var b = document.createElement("button");
  b.className = "sw";
  b.innerHTML = '<span class="name"></span><span class="knob"></span>';
  b.querySelector(".name").textContent = name;
  b.onclick = function () { send({ n: i + 1, on: b.classList.contains("on") ? 0 : 1 }, b); };
  list.appendChild(b);
  rows.push(b);
});
function show(values) {
  var s = values && values.${PHONE_API};
  if (!s || !s.on) return;
  rows.forEach(function (b, i) { b.classList.toggle("on", !!s.on[i]); });
}
function status(ok) {
  st.className = ok ? "ok" : "bad";
  st.textContent = ok ? "Board connected" : "Board not answering: is the phone on the same WiFi?";
}
function send(msg, b) {
  busy++;
  if (b) b.classList.add("wait");
  fetch("api/${PHONE_API}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) })
    .then(function (r) { return r.json(); })
    .then(function (v) { show(v); status(true); })
    .catch(function () { status(false); })
    .then(function () { busy--; if (b) b.classList.remove("wait"); });
}
function poll() {
  if (busy) return;
  fetch("api", { cache: "no-store" })
    .then(function (r) { return r.json(); })
    .then(function (v) { show(v); status(true); })
    .catch(function () { status(false); });
}
send({ get: 1 });
setInterval(poll, 1500);
</script>
</body>
</html>
`;
}

// Adds or updates the phone program for these parts (one undo step). mode: "cloud"
// (PWA node, through a broker) or "local" (the board's own web page). The other
// mode's nodes are removed. Returns the PWA node (cloud: its id is the panel id in
// the topics) and what was added and removed.
function addPhoneLogic(outs, title, mode, wsUrl = "") {
  remember("phone control (PWA)");
  const make = (type, label, x, y, config = {}) => {
    const c = catalog[type];
    const n = {
      id: newNodeId(),
      ...(flow.tabs ? { tab: currentTab } : {}),
      type,
      label,
      x: Math.min(1200, x),
      y: Math.min(750, y),
      config: { ...Object.fromEntries(c.fields.map((f) => [f.key, f.default])), ...config },
    };
    flow.nodes.push(n);
    return n;
  };
  const here = flow.nodes.filter((n) => onTab(n));
  const y0 = here.length ? Math.min(650, Math.max(...here.map((n) => n.y)) + 130) : 60;
  const added = [];
  const removed = [];
  // Each part's Output pin node (one per part: an existing one is reused).
  const wired = outs.map(({ part, sig }, k) => {
    let node = pinNodeUsers(part, sig.key, "out")[0];
    if (!node) {
      node = make("pin-out", part.name, 620, y0 + k * 80);
      setPinSignal(node, { part, sig });
      node.name = autoName(node);
      added.push(node.name);
    }
    return { part, node };
  });
  const old = phoneLogicNodes();
  const drop = (...list) => {
    const ids = new Set(list.filter(Boolean).map((n) => n.id));
    if (!ids.size) return;
    for (const n of flow.nodes) if (ids.has(n.id)) removed.push(n.name);
    flow.nodes = flow.nodes.filter((n) => !ids.has(n.id));
    flow.edges = flow.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to));
  };
  let code = old.code;
  if (!code) {
    code = make("arduino", "C/C++", 330, y0);
    code.name = phoneName("PHONESW");
    added.push(code.name);
  }
  let pwa = null;
  let sinks;
  let pagePath = null;
  if (mode === "local") {
    drop(old.pwa, old.linkOut, old.linkIn);
    let webIn = old.webIn;
    if (!webIn) {
      webIn = make("web-in", "Web in", 40, y0, { name: PHONE_API });
      webIn.name = phoneName("PHONEWEB");
      flow.edges.push({ from: webIn.id, to: code.id });
      added.push(webIn.name);
    }
    let webOut = old.webOut;
    if (!webOut) {
      webOut = make("web-out", "Web out", 330, y0 + 110, { name: PHONE_API });
      webOut.name = phoneName("PHONESTATE");
      added.push(webOut.name);
    }
    webIn.config.name = webOut.config.name = PHONE_API;
    let page = old.page;
    if (!page) {
      // The home page, unless another Web page has it: then /phone.
      const home = chipFlow().nodes.some((n) => n.type === "web-page" && n.config.path === "/");
      page = make("web-page", "Phone panel", 40, y0 + 110, { path: home ? "/phone" : "/" });
      page.name = phoneName("PHONEPAGE");
      added.push(page.name);
    }
    page.config.html = phoneLocalPage(title, outs.map((x) => x.part.name.slice(0, 30)));
    sinks = [webOut];
    pagePath = page.config.path;
  } else {
    drop(old.webIn, old.webOut, old.page);
    pwa = old.pwa;
    if (!pwa) {
      pwa = make("pwa", "PWA", 40, y0);
      pwa.name = phoneName("PHONE");
      flow.edges.push({ from: pwa.id, to: code.id });
      added.push(pwa.name);
    }
    // The state goes back to the phone: STATE (Link out) → Link in → PWA.
    let state = old.linkOut;
    if (!state) {
      const link = "phonestate";
      state = make("link-out", "Link out", 330, y0 + 110, { link });
      state.name = phoneName("STATE");
      const back = make("link-in", "Link in", 40, y0 + 110, { link });
      back.name = phoneName("STATEIN");
      flow.edges.push({ from: back.id, to: pwa.id });
      added.push(state.name, back.name);
    }
    const rows = [];
    for (let i = 0; i < wired.length; i += 5) rows.push(wired.slice(i, i + 5).map((_, k) => `S${i + k + 1}`));
    Object.assign(pwa.config, {
      title: title.slice(0, 40),
      layout: "custom",
      keys: JSON.stringify(rows),
      sends: "json",
      wsUrl,
    });
    sinks = [state];
  }
  Object.assign(code.config, phoneSwitchCode(wired, sinks));
  // The code's wires: its Output pin nodes and where the state goes, nothing else.
  flow.edges = flow.edges.filter((e) => e.from !== code.id);
  for (const { node } of wired) flow.edges.push({ from: code.id, to: node.id });
  for (const s of sinks) flow.edges.push({ from: code.id, to: s.id });
  changed();
  render();
  return { pwa, added, removed, path: pagePath };
}

// The phone panel's setup link (panelcore.js setupLink): base64url JSON, no password.
function phoneSetupLink(c) {
  const json = JSON.stringify(c);
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${PHONE_HOME}#setup=${b64}`;
}

// Local mode: no broker at all. The board serves the panel on the home WiFi
// (http://<device id>.local/ or its IP address); it keeps working without internet.
const PHONE_LOCAL = "local";
const PHONE_LOCAL_LABEL = "This board, on your WiFi (no internet needed)";
// Nodes besides the phone's that need the MQTT broker (local mode keeps it then).
const phoneNeedsMqtt = () =>
  chipFlow().nodes.some(
    (n) => n.type === "pwa" || ((n.type === "mqtt-in" || n.type === "mqtt-out") && (n.config.protocol || "mqtt") === "mqtt"),
  ) ||
  ($("ota").checked && $("otaVia").value === "mqtt");
const tick = (id, on) => {
  if ($(id).checked === on) return;
  $(id).checked = on;
  $(id).dispatchEvent(new Event("change"));
};

// Puts the broker (or none) and the Device ID in the Device panel (the firmware).
function phoneDeviceSettings({ broker: brokerId, host, user, pass, device }) {
  tick("netOn", true);
  $("usbTest").checked = false;
  $("deviceId").value = device;
  if (brokerId === PHONE_LOCAL) {
    // No broker: the board answers the phone itself. MQTT stays on only when
    // something else in the flow needs it.
    const keep = phoneNeedsMqtt();
    tick("mqttOn", keep);
    saveSettings();
    dirty = true;
    $("saveState").textContent = "Unsaved changes";
    return keep;
  }
  const b = PHONE_BROKERS[brokerId];
  const to = b.board(host);
  tick("mqttOn", true);
  $("host").value = to.host;
  $("mqttPort").value = String(to.port);
  $("brokerUrl").value = `${b.tls ? "mqtts" : "mqtt"}://${to.host}:${to.port}`;
  $("username").value = b.login ? user : "";
  if (b.login && pass) $("mqttPassword").value = pass;
  else if (!b.login) $("mqttPassword").value = "";
  saveSettings();
  dirty = true;
  $("saveState").textContent = "Unsaved changes";
  return true;
}

const randomDeviceId = (base) => {
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(36).padStart(2, "0")).join("").slice(0, 6);
  return `${base}-${tail}`;
};
// What the board is set up for now: local when the button made its web page.
function phoneModeNow(tlsOk) {
  const { page, pwa } = phoneLogicNodes();
  if (page && !pwa) return PHONE_LOCAL;
  const was = Object.entries(PHONE_BROKERS).find(([, b]) => b.board($("host").value).host === $("host").value && (!b.tls || tlsOk));
  return was?.[0] || "hivemq-public";
}

// ── Device IDs per account (server: /api/device-ids, lib/store.js device_ids) ──
// Each board (a chip of a flow) gets its own ID, kept under the logged-in account
// (a guest's in this browser), so two boards never answer the same phone.
const phoneChip = () => (flow.chips?.length ? currentChipId() : "");
const sameId = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
async function myDeviceIds() {
  try {
    return await api("device-ids");
  } catch {
    return []; // an older server: no registry
  }
}
// The ID to offer: this board's own, else the Device panel's when no other board
// has it, else a new one. note: why it is not the Device panel's.
function phoneDeviceIdFor(ids, base) {
  const chip = phoneChip();
  const own = flow.id && ids.find((d) => d.flowId === flow.id && d.chip === chip);
  const current = $("deviceId").value.trim();
  if (own) return { id: own.id, note: sameId(own.id, current) || !current ? "" : `This board's Device ID is “${own.id}” (yours).` };
  const other = current && ids.find((d) => sameId(d.id, current) && d.flowId);
  if (!other) return { id: current || randomDeviceId(base), note: "" };
  let id;
  do id = randomDeviceId(base);
  while (ids.some((d) => sameId(d.id, id)));
  return {
    id,
    note: `“${current}” is already the Device ID of your board in “${other.flowName || "another flow"}”: this board gets its own, so a phone never reaches the wrong one.`,
  };
}
// Keeps the ID for this board under the account. False when it was not given.
async function claimDeviceId(id) {
  if (!flow.id) await saveFlow(); // the ID belongs to a saved flow
  const ask = (move) => api("device-ids", { id, flowId: flow.id, chip: phoneChip(), move });
  let r = await ask(false);
  if (r.taken === "account")
    throw Error(`The Device ID “${id}” belongs to another account on this server: choose another one.`);
  if (r.taken === "board") {
    if (
      !confirm(
        `“${id}” is already the Device ID of your board in “${r.flowName}”. Two boards with one ID get mixed up (the same phone switches both).\n\nOK: give it to this board instead (then “${r.flowName}” needs a new one).\nCancel: choose another ID.`,
      )
    )
      return false;
    r = await ask(true);
  }
  return !!r.ok;
}

// The Account window's list: the account's boards and their Device IDs.
async function myBoardsSection() {
  const box = el("div", "my-boards");
  box.append(el("div", "group-label", "MY BOARDS · DEVICE IDS"));
  const ids = await myDeviceIds();
  if (!ids.length) {
    box.append(el("p", "muted", "None yet: the 📱 PWA button (Peripheral devices) gives each board its own Device ID and keeps it here."));
    return box;
  }
  const table = el("table", "users-table");
  const head = el("tr");
  for (const h of ["Device ID", "Board (flow)", ""]) head.append(el("th", "", h));
  table.append(head);
  for (const d of ids) {
    const tr = el("tr");
    const free = el("button", "", "Free");
    free.title = "Forget this ID: it can then be given to another board";
    free.onclick = attempt(async () => {
      if (!confirm(`Free the Device ID “${d.id}”? A board still running with it keeps it until you upload it again.`)) return;
      await api("device-ids/" + encodeURIComponent(d.id), undefined, "DELETE");
      tr.remove();
    });
    tr.append(
      el("td", "mono", d.id),
      el("td", "", d.flowName ? `${d.flowName}${d.chip ? ` · ${d.chip}` : ""}` : "(flow deleted)"),
      el("td", "", ""),
    );
    tr.lastChild.append(free);
    table.append(tr);
  }
  box.append(table);
  return box;
}

// The window: settings first, then the QR code and the steps.
async function phoneControl() {
  const outs = phoneOutputs();
  if (!outs.length)
    return toast("No on/off outputs on this board yet: add a relay, LED or output from PARTS (left), or open a product.");
  const board = periBoard();
  const tlsOk = board?.family === "esp32";
  const form = el("form", "product-form phone-form");
  const field = (label, input, hint) => {
    const l = el("label", "", label);
    l.append(input);
    const small = hint !== undefined ? el("small", "muted", hint) : null;
    if (small) l.append(small);
    form.append(l);
    l.hint = small;
    return l;
  };
  const shown = outs.slice(0, PHONE_MAX);
  form.append(
    el(
      "p",
      "",
      `The phone gets ${shown.length === 1 ? "a switch" : `${shown.length} switches`}: ${shown.map((x) => x.part.name).join(", ")}.` +
        (outs.length > PHONE_MAX ? ` (The panel has at most ${PHONE_MAX}: the others stay off the phone.)` : ""),
    ),
  );
  const title = Object.assign(el("input"), {
    value: (products?.find((p) => p.name === productHolder().product)?.title || flow.name || "My panel").slice(0, 40),
    maxLength: 40,
    required: true,
  });
  field("Panel title", title);
  const brokerPick = el("select");
  const group = (label, items) => {
    const g = el("optgroup");
    g.label = label;
    g.append(...items);
    return g;
  };
  const clouds = Object.entries(PHONE_BROKERS).map(([id, b]) => {
    const o = Object.assign(el("option", "", b.label), { value: id });
    if (b.tls && !tlsOk) {
      o.disabled = true;
      o.textContent += ` (not on ${board?.label || "this board"}: needs TLS)`;
    }
    return o;
  });
  brokerPick.append(
    group("Anywhere: through a broker on the internet", clouds),
    group("At home: no internet needed", [Object.assign(el("option", "", PHONE_LOCAL_LABEL), { value: PHONE_LOCAL })]),
  );
  brokerPick.value = phoneModeNow(tlsOk);
  const brokerRow = field("How the phone reaches the board", brokerPick, "");
  const host = Object.assign(el("input"), { value: "", placeholder: "abc123.s1.eu.hivemq.cloud", maxLength: 120 });
  if (brokerPick.value === "hivemq") host.value = $("host").value;
  const hostRow = field("Cluster address", host, "HiveMQ Cloud → your cluster → Overview.");
  const user = Object.assign(el("input"), { value: $("username").value, maxLength: 80, autocomplete: "off" });
  const userRow = field("Username", user, "Access Management in HiveMQ Cloud. The phone asks for the password (⚙ Setup).");
  const pass = Object.assign(el("input"), { type: "password", value: $("mqttPassword").value, autocomplete: "new-password" });
  const passRow = field("Password (for the board)", pass, "Goes into the firmware only: never into the QR code.");
  const offer = phoneDeviceIdFor(await myDeviceIds(), board?.id?.startsWith("esp8266") ? "relay" : "board");
  const device = Object.assign(el("input"), { value: offer.id, maxLength: 32, required: true });
  const deviceRow = field("Device ID", device, "");
  if (offer.note) form.append(el("p", "pwa-note", offer.note));
  const warn = el("p", "pwa-warn");
  form.append(warn);
  const show = () => {
    const local = brokerPick.value === PHONE_LOCAL;
    const b = PHONE_BROKERS[brokerPick.value] || {};
    hostRow.hidden = userRow.hidden = passRow.hidden = !b.login;
    host.required = user.required = !!b.login;
    brokerRow.hint.textContent = local
      ? "The board shows the panel itself. The phone must be on the same WiFi; it works when the internet is down. No broker, no login."
      : "The phone and the board meet at an MQTT broker: the phone works from anywhere, but both need the internet.";
    deviceRow.hint.textContent = local
      ? "Also the board's name on your WiFi: http://<Device ID>.local/. Letters, digits and -."
      : "Letters, digits, - and _. On a public broker anyone who knows it can switch the board: keep it hard to guess.";
    warn.textContent = local
      ? "Anyone on your WiFi can open the panel: keep your WiFi password private."
      : b.login
        ? ""
        : "Public broker: fine for trying it out, but anyone can see these messages. For a relay on mains, use HiveMQ Cloud (an ESP32 board), or this board on your WiFi.";
    warn.hidden = !warn.textContent;
  };
  brokerPick.onchange = show;
  show();
  if (!$("ssid").value.trim())
    form.append(el("p", "muted", "The board needs your WiFi: enter its name and password in the Device panel before uploading."));
  const go = el("button", "primary", "📱 Set up phone control");
  go.type = "submit";
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => $("modal").close();
  const row = el("div", "product-form-buttons");
  row.append(go, cancel);
  form.append(row);
  form.onsubmit = (e) => {
    e.preventDefault();
    attempt(async () => {
      const local = brokerPick.value === PHONE_LOCAL;
      const b = PHONE_BROKERS[brokerPick.value] || {};
      const h = host.value.trim().replace(/^(wss?|mqtts?|https?):\/\//i, "").replace(/[:/].*$/, "");
      if (b.login && !/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(h))
        throw Error("Enter the cluster address, e.g. abc123.s1.eu.hivemq.cloud.");
      const id = device.value.trim();
      if (local ? !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,30}[A-Za-z0-9])?$/.test(id) : !/^[A-Za-z0-9_-]{1,32}$/.test(id))
        throw Error(
          local
            ? "The Device ID is the board's name on your WiFi: letters, digits and - (not first or last)."
            : "The Device ID: letters, digits, - and _.",
        );
      // Kept under the account: no other board may have it.
      if (!(await claimDeviceId(id))) return device.focus();
      const s = { broker: brokerPick.value, host: h, user: user.value.trim(), pass: pass.value, device: id };
      const names = shown.map((x) => x.part.name);
      const made = addPhoneLogic(shown, title.value.trim(), local ? "local" : "cloud", local ? "" : b.ws(h));
      const mqtt = phoneDeviceSettings(s);
      if (local) return phoneInstallLocal({ ...made, device: id, mqtt });
      const link = phoneSetupLink({
        title: title.value.trim().slice(0, 40),
        style: "switch",
        count: shown.length,
        names: names.map((n) => n.slice(0, 20)),
        broker: s.broker,
        host: b.login ? h : "",
        url: "",
        user: b.login ? s.user : "",
        device: id,
        panel: made.pwa.id,
      });
      phoneInstall(link, { login: !!b.login, ...made });
    })();
  };
  modal("📱 Phone control (PWA)", form);
}

// What the button did to the CPU program, in one line.
const phoneChanges = ({ added, removed }) =>
  [
    added.length && `Added to the CPU program: ${added.join(", ")}.`,
    removed.length && `Removed: ${removed.join(", ")}.`,
    added.length || removed.length ? "Undo takes it back." : "The CPU program already had it: its switches are up to date.",
  ]
    .filter(Boolean)
    .join(" ");
// A QR code with Copy link and Open here.
function phoneQr(link) {
  const qrBox = el("div", "pwa-qr");
  if (typeof qrcode === "function") {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    const art = el("div", "pwa-qr-code");
    art.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
    art.title = link;
    qrBox.append(art);
  }
  const copy = button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast("Link copied: send it to the phone.");
    } catch {
      prompt("Copy this link:", link);
    }
  });
  const open = button("Open here", () => window.open(link, "_blank", "noopener"));
  const row = el("div", "step-row");
  row.append(copy, open);
  qrBox.append(row);
  return qrBox;
}

// The QR code and the steps to install the panel on the phone.
function phoneInstall(link, made) {
  const box = el("div", "phone-install");
  box.append(el("p", "muted", phoneChanges(made)), phoneQr(link));
  const steps = el("ol", "phone-steps");
  const step = (t) => steps.append(el("li", "", t));
  step("Save the flow, then ⬆ Upload it over USB (WiFi and MQTT are ticked; the Device panel has the broker).");
  step("Scan the QR code with the phone's camera (or send it the link): micrologiclink.com/pwa opens, set up for this board.");
  step(
    made.login
      ? "Login from the menu: the panel opens ⚙ Setup; enter the broker password there and tap Save. It stays on the phone only."
      : "No login is needed on a public broker: the panel connects at once. ⚙ Setup (menu) changes names or the style.",
  );
  step("Optional: in ⚙ Setup set a PIN, so nobody else changes the settings on that phone.");
  step("Install it: Android (Chrome) ⋮ → Install app / Add to Home screen; iPhone (Safari) Share → Add to Home Screen.");
  step("The switches show the board's real state; the dot at the top turns green when the board is online.");
  box.append(steps);
  box.append(button("Done", () => $("modal").close(), "primary"));
  modal("📱 Install the phone panel", box);
}

// Local mode: the panel is the board's own page, http://<device id>.local/.
function phoneInstallLocal(made) {
  const path = made.path || "/";
  const link = `http://${made.device.toLowerCase()}.local${path}`;
  const box = el("div", "phone-install");
  box.append(el("p", "muted", phoneChanges(made)), phoneQr(link));
  const steps = el("ol", "phone-steps");
  const step = (t) => steps.append(el("li", "", t));
  step(
    `Save the flow, then ⬆ Upload it over USB. ${made.mqtt ? "WiFi is ticked (MQTT stays on: other parts of this flow use the broker)." : "WiFi is ticked and MQTT is off: the board needs no broker and no internet."}`,
  );
  step("Connect the phone to the same WiFi as the board.");
  step(`Scan the QR code with the phone's camera: ${link} opens the panel, served by the board.`);
  step(
    `If the phone can't open the name (some Android phones don't know .local names), use the board's IP address instead: the board prints “Web page: http://192.168…” on USB serial when it joins the WiFi, and your router lists it. Give the board a fixed IP in the router so the address stays the same.`,
  );
  step("Keep it on the phone: Android (Chrome) ⋮ → Add to Home screen; iPhone (Safari) Share → Add to Home Screen.");
  step("The switches show the board's real state (it checks every 1.5 s). There is no login: anyone on your WiFi can use it.");
  box.append(steps);
  box.append(button("Done", () => $("modal").close(), "primary"));
  modal("📱 Phone panel on your WiFi", box);
}

// ── 🔒 Security (next to the PWA button): how phone control is kept safe, and what
// this board uses now.
function phoneSecurityNow() {
  const { code, pwa, page } = phoneLogicNodes();
  const id = $("deviceId").value.trim() || "(not set)";
  if (!code) return { risky: false, text: "This board has no phone control yet: press 📱 PWA · phone control to add it." };
  if (page && !pwa)
    return {
      risky: false,
      text: `This board: on your WiFi only (Device ID ${id}). Nothing goes over the internet; anyone on your WiFi can open its page.`,
    };
  const host = $("host").value.trim();
  const entry = Object.entries(PHONE_BROKERS).find(([, b]) => !b.login && b.board().host === host);
  if (entry)
    return {
      risky: true,
      text: `This board: ${PHONE_BROKERS[entry[0]].label.replace(/ \(.*\)$/, "")} (Device ID ${id}). A public broker has no login: anyone who learns the Device ID can switch it. Fine for tests; for real use choose HiveMQ Cloud or your WiFi only.`,
    };
  return {
    risky: false,
    text: `This board: broker ${host || "(not set)"} with ${$("username").value.trim() ? "a login" : "no login"} on port ${$("mqttPort").value} (Device ID ${id}).`,
  };
}
function phoneSecurity() {
  const box = el("div", "phone-security");
  const now = phoneSecurityNow();
  box.append(el("p", now.risky ? "now risky" : "now", now.text));
  const section = (title, items) => {
    box.append(el("h3", "", title));
    const ul = el("ul");
    for (const t of items) ul.append(el("li", "", t));
    box.append(ul);
  };
  box.append(el("h3", "", "The three ways, compared"));
  const table = el("table");
  const rows = [
    ["", "Who can switch the board", "Works from", "Boards"],
    ["Your WiFi only", "Anyone on your WiFi (it has no login)", "Home, no internet needed", "ESP8266, ESP32"],
    ["HiveMQ Cloud", "Only phones with your broker login; all traffic encrypted (TLS)", "Anywhere", "ESP32 only (ESP8266 has no TLS)"],
    ["Public broker", "Anyone who learns the Device ID: it has no login and anyone can listen", "Anywhere", "ESP8266, ESP32: for tests only"],
  ];
  rows.forEach((r, i) => {
    const tr = el("tr");
    for (const c of r) tr.append(el(i ? "td" : "th", "", c));
    table.append(tr);
  });
  box.append(table);
  section("Passwords and logins", [
    "The broker password goes into the board's firmware (Device panel) and is entered on the phone in ⚙ Setup. It is never in the QR code or the setup link, so a photo of the code gives nothing away.",
    "The phone keeps the password in its own browser only. Use a broker login made just for the panel, so it can be changed without touching anything else.",
    "⚙ Setup can be locked with a PIN on each phone, so nobody else changes the broker or the names on it.",
  ]);
  section("Device IDs: one per board", [
    "Every message names the board's Device ID (microflow/<Device ID>/…), and each phone panel has its own random panel id.",
    "The PWA button gives each board its own Device ID and keeps it under your account (Account window → My boards), so two boards never answer the same phone. Another account on this server can never use your IDs.",
    "A new ID is random (e.g. relay-2v3h5p), so it can't be guessed. On a public broker that is the only protection: anyone listening there can still see it.",
  ]);
  section("Your WiFi only", [
    "The board serves the panel itself at http://<Device ID>.local/ (or its IP address). Nothing leaves your home network.",
    "Keep the WiFi password private and use WPA2 or WPA3: anyone who joins your WiFi can open the page. A guest WiFi for visitors keeps them away from it.",
  ]);
  section("Relays on mains voltage", [
    "Use your WiFi only, or HiveMQ Cloud with an ESP32: never a public broker.",
    "Let a qualified person do the mains wiring, and keep a manual switch where a wrong command could hurt someone.",
  ]);
  box.append(button("Close", () => $("modal").close(), "primary"));
  modal("🔒 Phone control security", box);
}

$("periPwa").onclick = attempt(phoneControl);
$("periSecurity").onclick = attempt(phoneSecurity);
