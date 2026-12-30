// ── 📱 Phone, a part in Peripheral devices (PARTS → PHONE; its Properties set it up): control the board's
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
// phone it is entered in ⚙ Setup (a broker with a login), which a PIN can lock.
const PHONE_HOME = "https://micrologiclink.com/pwa/";
const PHONE_MARK = "// Phone control (PWA button): the phone panel's switches.";
const PHONE_TYPES = ["relay", "led", "gpio-out", "buzzer"];
const PHONE_MAX = 10;
// The brokers of the phone panel (phone-panel/panelcore.js BROKERS): the phone uses
// WebSocket over TLS, the board plain MQTT (1883) or TLS (8883, ESP32 boards).
// (HiveMQ Cloud left the list: its free Serverless plan ended on 2026-12-31.)
const PHONE_BROKERS = {
  "emqx-public": {
    label: "EMQX public broker (free, no login)",
    ws: () => "wss://broker.emqx.io:8084/mqtt",
    board: () => ({ host: "broker.emqx.io", port: 1883 }),
  },
  "hivemq-public": {
    label: "HiveMQ public broker (free, no login)",
    ws: () => "wss://broker.hivemq.com:8884/mqtt",
    board: () => ({ host: "broker.hivemq.com", port: 1883 }),
  },
  emqx: {
    label: "EMQX Cloud Serverless (free quota, with login; ESP32 boards)",
    login: true,
    tls: true,
    ws: (host) => `wss://${host}:8084/mqtt`,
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
    cmd: (code && nodes.find((n) => n.type === "terminal" && n.config?.command === PHONE_CMD && flow.edges.some((e) => e.from === n.id && e.to === code.id))) || null,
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
// The access keys: one per phone, random, in the board's code (PANEL_KEYS, the list)
// and in that phone's QR code only. A phone without one can't switch the board, and
// removing a phone's key locks out that phone alone. Boards set up before had one
// key for all phones (PANEL_KEY): it becomes the first phone's.
const PHONE_KEYS = /String PANEL_KEYS = "([^"]*)";/;
const PHONE_KEY_OLD = /String PANEL_KEY = "([A-Za-z0-9_-]+)";/;
function phoneKeysOf(code) {
  const vars = code?.config?.vars || "";
  const list = PHONE_KEYS.exec(vars);
  if (list) return list[1].split(",").filter(Boolean);
  const one = PHONE_KEY_OLD.exec(vars);
  return one ? [one[1]] : [];
}
const PHONE_KEY_OK = /^[a-z0-9]{12,40}$/;
const newPhoneKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(15)), (x) => "abcdefghijkmnpqrstuvwxyz23456789"[x % 32]).join("");
// sinks: the nodes the state goes to (Link out to the PWA node, or Web out).
// cmd: the Terminal node ("phone status", "phone unpair 2") wired into it.
// cam: the flow's Camera node: a paired phone's {"snap":1} takes a picture. panel: the
// PWA node's id (cloud mode): the picture then goes to the phone over MQTT, on
// microflow/<device>/pwa/<panel>/pic (local mode: the phone loads camera/<id>.jpg).
const PHONE_CMD = "phone";
const phoneSwitchCode = (outs, sinks, keys, cmd = "PHONECMD", cam = null, panel = null) => ({
  vars:
    `${PHONE_MARK}\n` +
    `String PANEL_KEYS = ",${keys.join(",")},"; // the phones' access keys, one per phone (Microflow → PWA button, behind its login)\n` +
    "// Phone n's key (n from 1, as in the PWA button's list), \"\" when there is none.\n" +
    "String phoneKey(int n) {\n" +
    "  int at = 0;\n" +
    "  for (int i = 1; i <= n; i++) {\n" +
    "    int end = PANEL_KEYS.indexOf(',', at + 1);\n" +
    "    if (end < 0) return \"\";\n" +
    "    if (i == n) return PANEL_KEYS.substring(at + 1, end);\n" +
    "    at = end;\n" +
    "  }\n" +
    "  return \"\";\n" +
    "}\n" +
    "bool sw[10] = {false}; // the panel's switches (on the chip: the truth)\n" +
    (cam ? "unsigned long phoneShots = 0; // 📷 requests heard (the phone's confirmation)\n" : "") +
    (cam && panel ? "unsigned long phoneNoPics = 0; // of those, how many gave no picture to send\n" : "") +
    `// The state the phone shows: {"on":[1,0,0,…]${cam ? ',"shots":n' + (panel ? ',"nopic":n' : "") : ""}}\n` +
    "String panelState() {\n" +
    '  String s = "{\\"on\\":[";\n' +
    '  for (int i = 0; i < 10; i++) s += String(i ? "," : "") + (sw[i] ? "1" : "0");\n' +
    (cam
      ? '  return s + "],\\"shots\\":" + String(phoneShots)' + (panel ? ' + ",\\"nopic\\":" + String(phoneNoPics)' : "") + ' + "}";\n'
      : '  return s + "]}";\n') +
    "}",
  setup:
    '// Outputs set to "At restart: as it was" (their part, in PERIPHERAL DEVICES) start as\n' +
    "// they were before the restart, update or power cut, and the phone shows it.\n" +
    outs.map(({ node }, i) => `sw[${i}] = keptOn("${node.name}");`).join("\n"),
  message:
    `// The terminal (USB): "${PHONE_CMD} status" lists the phones, "${PHONE_CMD} unpair 2" (or all)\n` +
    "// lets phone 2 pair again: the next phone that opens its QR code link.\n" +
    `if (from == "${cmd}") {\n` +
    "  String v = value;\n" +
    "  v.trim();\n" +
    "  v.toLowerCase();\n" +
    "  int sp = v.indexOf(' ');\n" +
    "  String what = sp < 0 ? v : v.substring(0, sp);\n" +
    "  String arg = sp < 0 ? \"\" : v.substring(sp + 1);\n" +
    "  arg.trim();\n" +
    "  int count = 0;\n" +
    "  while (phoneKey(count + 1).length() > 0) count++;\n" +
    "  int n = arg.toInt();\n" +
    "  if (what == \"unpair\" && arg == \"all\") {\n" +
    "    for (int i = 1; i <= count; i++) phoneUnpair(phoneKey(i));\n" +
    "    message(\"All phones unpaired: each pairs again with the next phone that opens its link.\");\n" +
    "  } else if (what == \"unpair\" && n >= 1 && n <= count) {\n" +
    "    if (phoneUnpair(phoneKey(n))) message(String(\"Phone \") + n + \" unpaired: it pairs again with the next phone that opens its link.\");\n" +
    "    else message(String(\"Phone \") + n + \" was not paired.\");\n" +
    "  } else if (what == \"status\" || what == \"\") {\n" +
    "    for (int i = 1; i <= count; i++)\n" +
    "      message(String(\"Phone \") + i + (phoneIsPaired(phoneKey(i)) ? \": paired\" : \": waiting for its phone\"));\n" +
    "  } else {\n" +
    `    message(String("Use: ${PHONE_CMD} status, ${PHONE_CMD} unpair <1-") + count + "|all>");\n` +
    "  }\n" +
    "  return;\n" +
    "}\n" +
    '// From the phone: {"n":1,"on":1,"k":"…","t":"…"} a switch or toggle, {"n":1,"press":1,…}\n' +
    '// a push button (1 pressed, 0 released), {"get":1,…} when the panel opens.\n' +
    "// Only a phone with its own key (one in PANEL_KEYS): otherwise nothing happens, and\n" +
    "// nothing is sent (the phones with a key keep seeing the real state).\n" +
    'String k = jsonText(value, "k");\n' +
    "if (k.length() < 12 || k.indexOf(',') >= 0 || PANEL_KEYS.indexOf(String(\",\") + k + \",\") < 0) return;\n" +
    "// Pairing: a key belongs to the first phone that used it (t: the code that phone made\n" +
    "// up and keeps). A copy of its QR code on another phone does nothing.\n" +
    'if (!phonePair(k, jsonText(value, "t"), PANEL_KEYS)) return;\n' +
    (cam
      ? '// 📷 on the phone: {"snap":1}. The camera takes a picture on 0 → 1; the phone\n' +
        (panel ? "// then gets it over MQTT (not kept by the broker).\n" : `// then loads camera/${cam.id}.jpg.\n`) +
        'if (jsonNumber(value, "snap") == 1) {\n' +
        `  ${cam.name} = 0;\n` +
        `  ${cam.name} = 1;\n` +
        "  phoneShots++;\n" +
        // No picture (the camera gave none, or no memory to send it): the phone says so.
        (panel ? `  if (!cameraPublish("pwa/${panel}/pic")) phoneNoPics++;\n` : "") +
        "}\n"
      : "") +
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

// ? after a field's name: shows or hides its help (inside the label, so it hides with
// it). A span, not a button: a button in a label would become what the label clicks.
function phoneHelpQ(label, input, help) {
  const q = el("span", "help-q", "?");
  q.setAttribute("role", "button");
  q.tabIndex = 0;
  q.title = "Help";
  q.setAttribute("aria-expanded", "false");
  help.hidden = true;
  const flip = (e) => {
    e.preventDefault(); // not the label's click (it would focus the field)
    help.hidden = !help.hidden;
    q.setAttribute("aria-expanded", String(!help.hidden));
  };
  q.onclick = flip;
  q.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && flip(e);
  label.insertBefore(q, input);
  label.append(help);
  return q;
}
// Where EMQX Cloud Serverless's cluster address and login come from (also in the phone app's
// ⚙ Setup, phone-panel/index.html).
function phoneClusterHelp() {
  const box = el("div", "help-box");
  const steps = el("ol");
  for (const s of [
    "Sign in at cloud.emqx.com (a Google login is fine).",
    "Open your deployment. None yet: New Deployment, then the free Serverless plan. Keep its spend limit at 0 to stay free.",
    "On its Overview page, copy the Address, e.g. abc12345.ala.eu-central-1.emqxsl.com.",
    "Paste it here without https:// and without a port number.",
  ])
    steps.append(el("li", "", s));
  const link = Object.assign(el("a", "", "Open cloud.emqx.com"), {
    href: "https://cloud.emqx.com/",
    target: "_blank",
    rel: "noopener",
  });
  box.append(
    steps,
    el(
      "p",
      "",
      "Username and password are not your EMQX login: create them in the deployment under Access Control → Authentication. The board and the phones use them.",
    ),
    link,
  );
  return box;
}

// The panel the board serves itself (local mode): switches that POST to /api/phone
// and read {"phone":{"on":[…]}} from /api. Relative addresses: it also works in the
// simulator (/sim/ on this PC).
// camera: the picture's address (camera/<id>.jpg), or "" when the flow has no camera.
function phoneLocalPage(title, names, camera = "") {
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
.cam { margin: 0 12px; padding: 14px 16px; border: 1px solid #cdd8cf; border-radius: 12px; background: #fff; display: grid; gap: 10px; }
.cam button { padding: 12px; border: 0; border-radius: 10px; background: #2f5d46; color: #fff; font: inherit; }
.cam button:disabled { opacity: .55; }
.cam img { width: 100%; border-radius: 8px; background: #dfe5e0; }
.cam img:not([src]) { display: none; }
.cam small { color: #5d6b61; }
</style>
</head>
<body>
<header><h1>${esc(title)}</h1><span id="st">Connecting…</span></header>
<main id="list"></main>${
    camera
      ? `
<div class="cam"><button id="snap">📷 Take a picture</button><small id="shots">No picture yet</small><img id="pic" alt="The latest picture"></div>`
      : ""
  }
<footer>On this WiFi only, no internet needed. Add to Home screen to keep it as an app.</footer>
<script>
var NAMES = ${js(names)};
var rows = [], busy = 0;
// The access key comes with the QR code (#k=…) and stays on this phone.
var m = /[#&]k=([A-Za-z0-9_-]+)/.exec(location.hash);
if (m) { localStorage.setItem("mfPanelKey", m[1]); history.replaceState(null, "", location.pathname); }
var KEY = localStorage.getItem("mfPanelKey") || "";
// This phone's own code: made up once and kept here; the board pairs the key with it.
var CODE = localStorage.getItem("mfPhoneCode") || "";
if (!/^[a-z0-9]{16}$/.test(CODE)) {
  var r = new Uint8Array(16);
  crypto.getRandomValues(r);
  CODE = Array.prototype.map.call(r, function (x) { return "abcdefghijkmnpqrstuvwxyz23456789"[x % 32]; }).join("");
  localStorage.setItem("mfPhoneCode", CODE);
}
var list = document.getElementById("list"), st = document.getElementById("st");
NAMES.forEach(function (name, i) {
  var b = document.createElement("button");
  b.className = "sw";
  b.innerHTML = '<span class="name"></span><span class="knob"></span>';
  b.querySelector(".name").textContent = name;
  b.onclick = function () { send({ n: i + 1, on: b.classList.contains("on") ? 0 : 1 }, b, i); };
  list.appendChild(b);
  rows.push(b);
});
function show(values) {
  var s = values && values.${PHONE_API};
  if (!s || !s.on) return;
  rows.forEach(function (b, i) { b.classList.toggle("on", !!s.on[i]); });
}
function status(ok, text) {
  st.className = ok ? "ok" : "bad";
  st.textContent = text || (ok ? "Board connected" : "Board not answering: is the phone on the same WiFi?");
}
function send(msg, b, i) {
  busy++;
  if (b) b.classList.add("wait");
  msg.k = KEY;
  msg.t = CODE;
  fetch("api/${PHONE_API}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) })
    .then(function (r) { return r.json(); })
    .then(function (v) {
      show(v);
      // The board ignores a switch without the right key: it stays as it was.
      var s = v && v.${PHONE_API};
      if (b && (!s || !s.on || !!s.on[i] !== !!msg.on)) return status(false, KEY ? "The board refused: this QR code is paired with another phone (or was removed). Ask the owner: phone unpair N in Microflow's terminal, or a new QR code." : "No access key on this phone: scan the board's QR code in Microflow.");
      status(true);
    })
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
${
    camera
      ? `// 📷: asks the board for a picture (a paired phone only), then shows it.
var CAMERA = ${js(camera)};
var snap = document.getElementById("snap");
var shots = -1; // the board's count before this picture
snap.onclick = function () {
  snap.disabled = true;
  busy++;
  fetch("api", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (v) {
    var s = v && v.${PHONE_API};
    shots = s && s.shots !== undefined ? s.shots : -1;
  }).catch(function () {}).then(take);
};
function take() {
  fetch("api/${PHONE_API}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ snap: 1, k: KEY, t: CODE }) })
    .then(function (r) { return r.json(); })
    .then(function (v) {
      var s = v && v.${PHONE_API};
      // A phone without its paired key: the board ignores it (the count stays).
      if (!s || s.shots === undefined || s.shots <= shots) return status(false, KEY ? "The board refused: this QR code is paired with another phone (or was removed)." : "No access key on this phone: scan the board's QR code in Microflow.");
      show(v);
      // Said once the picture has loaded; none from the camera: the phone says so.
      var pic = document.getElementById("pic"), said = document.getElementById("shots");
      said.textContent = "Taking a picture…";
      pic.onload = function () { said.textContent = "Picture of " + new Date().toLocaleTimeString(); };
      pic.onerror = function () { said.textContent = "No picture: the camera did not take one. Tap 📷 again."; };
      pic.src = CAMERA + "?t=" + Date.now();
      status(true);
    })
    .catch(function () { status(false, "The picture failed: try again."); })
    .then(function () { busy--; snap.disabled = false; });
}
`
      : ""
  }if (!KEY) status(false, "No access key on this phone: scan the board's QR code in Microflow.");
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
// the topics) and what was added and removed. panelId: the id the PWA node gets (the
// board's phones' QR codes carry it), unless another node of the flow has it.
function addPhoneLogic(outs, title, mode, wsUrl = "", keys = [], panelId = null) {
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
  let camera = null; // the Camera node the phone's 📷 uses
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
    camera = chipFlow().nodes.find((n) => n.type === "camera") || null;
    page.config.html = phoneLocalPage(
      title,
      outs.map((x) => x.part.name.slice(0, 30)),
      camera ? `camera/${camera.id}.jpg` : "",
    );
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
    // The panel ID the phones already have: the PWA node takes it (with its wires).
    if (panelId && pwa.id !== panelId && !flow.nodes.some((n) => n.id === panelId)) {
      for (const e of flow.edges) {
        if (e.from === pwa.id) e.from = panelId;
        if (e.to === pwa.id) e.to = panelId;
      }
      pwa.id = panelId;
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
    camera = chipFlow().nodes.find((n) => n.type === "camera") || null; // pictures over MQTT
  }
  // The terminal's "phone status" / "phone unpair N" (USB): pairing, without an upload.
  let cmd = old.cmd;
  if (!cmd) {
    const word = chipFlow().nodes.some((n) => n.type === "terminal" && n.config?.command === PHONE_CMD) ? null : PHONE_CMD;
    if (word) {
      cmd = make("terminal", "Terminal", 40, y0 + 220, { command: word });
      cmd.name = phoneName("PHONECMD");
      flow.edges.push({ from: cmd.id, to: code.id });
      added.push(cmd.name);
    }
  }
  Object.assign(code.config, phoneSwitchCode(wired, sinks, keys.length ? keys : [newPhoneKey()], cmd?.name || "PHONECMD", camera, pwa?.id || null));
  // The code's wires: its Output pin nodes and where the state goes, nothing else.
  flow.edges = flow.edges.filter((e) => e.from !== code.id);
  for (const { node } of wired) flow.edges.push({ from: code.id, to: node.id });
  for (const s of sinks) flow.edges.push({ from: code.id, to: s.id });
  if (camera) flow.edges.push({ from: code.id, to: camera.id }); // 📷 on the phone
  changed();
  render();
  return { pwa, added, removed, path: pagePath };
}

// The cluster address as pasted from the broker's page, without https:// (or mqtts://,
// wss://, even with the colon lost), a port or a path.
const phoneClusterHost = (text) =>
  String(text || "").trim().replace(/^[a-z]+:?\/\//i, "").replace(/[:/].*$/, "");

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
  return was?.[0] || "emqx-public";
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
// The ID the connected board reports running (its status over USB or the LAN, at
// most 10 minutes old), when it is one of this account's: the same board, set up
// again from another flow (an example opened again is a new copy of the flow).
function phoneRunningId(ids) {
  const id = typeof chipLast !== "undefined" && chipLast?.id && Date.now() - (chipLast.at || 0) < 600000 ? chipLast.id : "";
  return (id && ids.find((d) => sameId(d.id, id))) || null;
}
// The ID to offer: this board's own, else the one the connected board runs (keeping
// its phones' QR codes), else the Device panel's when no other board has it, else a
// new one. note: why it is not the Device panel's.
// Local mode: the address the phones open. The connected board's IP (its status in the
// last 10 minutes), else the address in this board's earlier links, else "" (the
// .local name, which many Android phones can't open).
const PHONE_IP = /^(?:\d{1,3}\.){3}\d{1,3}$/;
function phoneLocalHost(ids, id) {
  const now = typeof chipLast !== "undefined" ? chipLast : null;
  if (now && phoneHostOf(now.ip) && Date.now() - (now.at || 0) < 600000) return now.ip;
  const record = ids.find((d) => sameId(d.id, id));
  for (const p of record?.phones || []) {
    const m = /^http:\/\/([^/#:]+)/.exec(p.link || "");
    if (m && !/\.local$/i.test(m[1])) return m[1];
  }
  return "";
}
// What the phones open: a home-network IP (192.168.…, 10.…, 172.16–31.…) or a .local
// name, as the server keeps them (server.js PHONE_LINK); "" otherwise.
const phoneHostOf = (text) => {
  const h = String(text || "").trim().replace(/^https?:\/\//i, "").replace(/[/#?].*$/, "").toLowerCase();
  const home = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) && PHONE_IP.test(h) && h.split(".").every((n) => Number(n) <= 255);
  return home || /^[a-z0-9-]{1,63}\.local$/.test(h) ? h : "";
};
function phoneDeviceIdFor(ids, base) {
  const chip = phoneChip();
  const own = flow.id && ids.find((d) => d.flowId === flow.id && d.chip === chip);
  const current = $("deviceId").value.trim();
  if (own) return { id: own.id, note: sameId(own.id, current) || !current ? "" : `This board's Device ID is “${own.id}” (yours).` };
  const running = phoneRunningId(ids);
  if (running)
    return {
      id: running.id,
      running: true,
      note: `The connected board runs as “${running.id}”${running.flowName ? ` (set up in “${running.flowName}”)` : ""}: it keeps that Device ID, and its phones keep their QR codes.`,
    };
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
// sameBoard: the connected board runs with this ID (phoneRunningId), so it moves to
// this flow without asking.
async function claimDeviceId(id, sameBoard = false) {
  if (!flow.id) await saveFlow(); // the ID belongs to a saved flow
  const ask = (move) => api("device-ids", { id, flowId: flow.id, chip: phoneChip(), move });
  let r = await ask(false);
  if (r.taken === "account")
    throw Error(`The Device ID “${id}” belongs to another account on this server: choose another one.`);
  if (r.taken === "board") {
    if (
      !sameBoard &&
      !confirm(
        `“${id}” is already the Device ID of your board in “${r.flowName}”. Two boards with one ID get mixed up (the same phone switches both).\n\nOK: give it to this board instead (then “${r.flowName}” needs a new one).\nCancel: choose another ID.`,
      )
    )
      return false;
    r = await ask(true);
  }
  return !!r.ok;
}

// The board's phones (each its own key and QR link) are kept under the account, so
// its owner can show a phone's QR code again (Account → My boards → 📱 QR).
const keepPhones = (id, phones) =>
  api(`device-ids/${encodeURIComponent(id)}/phones`, { phones: phones.map(({ name, key, link }) => ({ name, key, link })) }, "PUT");

// The Account window's list: the account's boards and their Device IDs.
async function myBoardsSection() {
  const box = el("div", "my-boards");
  box.append(el("div", "group-label", "MY BOARDS · DEVICE IDS"));
  const ids = await myDeviceIds();
  if (!ids.length) {
    box.append(el("p", "muted", "None yet: setting up a Phone (PARTS → PHONE) gives each board its own Device ID and keeps it here."));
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
      el(
        "td",
        "",
        (d.flowName ? `${d.flowName}${d.chip ? ` · ${d.chip}` : ""}` : "(flow deleted)") +
          (d.phones?.length ? ` · ${d.phones.length} phone${d.phones.length > 1 ? "s" : ""}` : ""),
      ),
      el("td", "", ""),
    );
    if (d.phones?.length || d.link) {
      const qr = el("button", "", "📱 QR");
      qr.title = "Show a phone's QR code again (it carries that phone's access key: show it only to its owner)";
      qr.onclick = () => phoneQrAgain(d);
      tr.lastChild.append(qr, " ");
    }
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
  const host = Object.assign(el("input"), { value: "", placeholder: "abc12345.ala.eu-central-1.emqxsl.com", maxLength: 120 });
  if (PHONE_BROKERS[brokerPick.value]?.login) host.value = $("host").value;
  const hostRow = field("Cluster address", host, "EMQX Cloud → your deployment → Overview → Address.");
  phoneHelpQ(hostRow, host, phoneClusterHelp());
  host.onchange = () => (host.value = phoneClusterHost(host.value));
  const user = Object.assign(el("input"), { value: $("username").value, maxLength: 80, autocomplete: "off" });
  const userRow = field("Username", user, "EMQX: Access Control → Authentication.");
  const pass = Object.assign(el("input"), { type: "password", value: $("mqttPassword").value, autocomplete: "new-password" });
  const passRow = field("Password", pass, "Goes into the board's firmware and into the QR code, so phones need no typing.");
  // Test connection: logs in from this PC the way the board will (MQTT, with TLS
  // on a cloud broker) and the way the phone will (WebSocket), before anything is uploaded.
  const testRow = el("div", "phone-test");
  const testBtn = el("button", "", "🔌 Test connection");
  testBtn.type = "button";
  const testOut = el("div", "phone-test-out");
  testRow.append(testBtn, testOut);
  form.append(testRow);
  testBtn.onclick = async () => {
    const b = PHONE_BROKERS[brokerPick.value];
    if (!b) return;
    const h = (host.value = phoneClusterHost(host.value));
    if (b.login && !(h && user.value && pass.value)) {
      testOut.replaceChildren(el("span", "fail", "Enter the cluster address, username and password first."));
      return;
    }
    const to = b.board(h);
    const login = b.login ? { username: user.value, password: pass.value } : {};
    const routes = [
      ["Board", { url: `${b.tls ? "mqtts" : "mqtt"}://${to.host}:${to.port}`, ...login }],
      ["Phone", { url: b.ws(h), ...login }],
    ];
    testBtn.disabled = true;
    testOut.replaceChildren(el("span", "muted", "Testing…"));
    const lines = [];
    for (const [who, brokerSet] of routes) {
      let line;
      try {
        const r = await api("broker/test", { broker: brokerSet, qos1: true });
        const bad = r.steps.find((s) => s.ok === false);
        const why = bad && /rejected the MQTT username|not authori[sz]ed|bad user/i.test(bad.detail)
          ? "the broker refused the username or password (check them at the broker: EMQX, Access Control → Authentication)"
          : bad?.detail;
        line = el("div", r.ok ? "pass" : "fail", `${r.ok ? "✓" : "✗"} ${who} (${brokerSet.url}): ${r.ok ? "logged in, sent and received" : why}`);
      } catch (e) {
        line = el("div", "fail", `✗ ${who} (${brokerSet.url}): ${e.message}`);
      }
      lines.push(line);
      testOut.replaceChildren(...lines);
    }
    testBtn.disabled = false;
  };
  const ids = await myDeviceIds();
  const offer = phoneDeviceIdFor(ids, board?.id?.startsWith("esp8266") ? "relay" : "board");
  const device = Object.assign(el("input"), { value: offer.id, maxLength: 32, required: true });
  // The account's boards to choose from: one of them set up again keeps its QR codes.
  const known = el("datalist");
  known.id = "phoneKnownIds";
  for (const d of ids) known.append(Object.assign(el("option"), { value: d.id, label: d.flowName || "" }));
  device.setAttribute("list", known.id);
  const deviceRow = field("Device ID", device, "");
  form.append(known);
  if (offer.note) form.append(el("p", "pwa-note", offer.note));
  // Local mode: the address in the QR codes. The board's IP works on every phone.
  const address = Object.assign(el("input"), { value: phoneLocalHost(ids, offer.id), maxLength: 64, placeholder: "e.g. 192.168.1.145" });
  const addressRow = field("Board address (local)", address, "");
  const addressHint = () => {
    const name = `${(device.value.trim() || "board").toLowerCase()}.local`;
    addressRow.hint.textContent = address.value.trim()
      ? "The phones open the board here: give the board this fixed IP in your router, so it stays the same."
      : `Empty: the QR codes use ${name}, which many Android phones can't open. The board's IP works everywhere: connect the board (USB or LAN) to fill it in, or type it (the board prints “Web page: http://…” on USB serial).`;
  };
  address.oninput = addressHint;
  // The phones: each gets its own key and QR code. The board's own list under the
  // account, else the keys in its code (a board set up before: one key), else one.
  // Another of the account's boards (its Device ID chosen, or the connected board
  // runs with it): its phones and their keys come along, so their QR codes still work.
  const own = flow.id && ids.find((d) => d.flowId === flow.id && d.chip === phoneChip());
  const inCode = phoneKeysOf(phoneLogicNodes().code);
  const phonesOf = (id) => {
    if (own && sameId(own.id, id))
      return own.phones?.length
        ? own.phones.filter((p) => inCode.includes(p.key)).map((p) => ({ name: p.name, key: p.key }))
        : inCode.map((key, i) => ({ name: `Phone ${i + 1}`, key }));
    const other = ids.find((d) => sameId(d.id, id));
    if (other?.phones?.length) return other.phones.map((p) => ({ name: p.name, key: p.key }));
    return own ? [] : inCode.map((key, i) => ({ name: `Phone ${i + 1}`, key }));
  };
  let before = phonesOf(offer.id);
  const phones = before.length ? before.map((p) => ({ ...p })) : [{ name: "Phone 1", key: null }];
  device.onchange = () => {
    if (!address.value.trim()) address.value = phoneLocalHost(ids, device.value.trim());
    addressHint();
    const next = phonesOf(device.value.trim());
    if (!next.length && !before.length) return; // nothing to bring along: the list stays
    before = next;
    phones.splice(0, phones.length, ...(next.length ? next.map((p) => ({ ...p })) : [{ name: "Phone 1", key: null }]));
    drawPhones();
  };
  form.append(el("div", "group-label", "PHONES · EACH GETS ITS OWN QR CODE"));
  const phoneList = el("div", "phone-list");
  const addPhone = el("button", "", "＋ Add a phone");
  addPhone.type = "button";
  const drawPhones = () => {
    phoneList.replaceChildren(
      ...phones.map((p, i) => {
        const row = el("div", "phone-row");
        const name = Object.assign(el("input"), { value: p.name, maxLength: 30, required: true, placeholder: "e.g. Mum's phone" });
        name.oninput = () => (p.name = name.value);
        const drop = el("button", "", "Remove");
        drop.type = "button";
        drop.title = "This phone can't switch the board any more after the next upload; the other phones keep working";
        drop.disabled = phones.length === 1;
        drop.onclick = () => {
          phones.splice(i, 1);
          drawPhones();
        };
        const no = el("span", "phone-no", `${i + 1}.`);
        no.title = `Phone ${i + 1} on the board (terminal: phone unpair ${i + 1})`;
        row.append(no, name, el("span", "muted", p.key ? "has a key" : "new"), drop);
        return row;
      }),
    );
    addPhone.disabled = phones.length >= 20;
  };
  addPhone.onclick = () => {
    phones.push({ name: `Phone ${phones.length + 1}`, key: null });
    drawPhones();
    phoneList.lastChild.querySelector("input").select();
  };
  drawPhones();
  form.append(
    phoneList,
    addPhone,
    el("small", "muted", "Adding or removing a phone changes the board's firmware: upload it again after. Phones that stay keep their QR code."),
  );
  const warn = el("p", "pwa-warn");
  form.append(warn);
  const show = () => {
    const local = brokerPick.value === PHONE_LOCAL;
    const b = PHONE_BROKERS[brokerPick.value] || {};
    hostRow.hidden = userRow.hidden = passRow.hidden = !b.login;
    testRow.hidden = local;
    addressRow.hidden = !local;
    addressHint();
    testOut.replaceChildren();
    host.required = user.required = pass.required = !!b.login;
    brokerRow.hint.textContent = local
      ? "The board shows the panel itself. The phone must be on the same WiFi; it works when the internet is down. No broker, no login."
      : "The phone and the board meet at an MQTT broker: the phone works from anywhere, but both need the internet.";
    deviceRow.hint.textContent = local
      ? "Also the board's name on your WiFi: http://<Device ID>.local/. Letters, digits and -."
      : "Letters, digits, - and _. On a public broker anyone who knows it can switch the board: keep it hard to guess.";
    warn.textContent = local
      ? ""
      : b.login
        ? ""
        : "Public broker: anyone can listen there, so the access key travels in plain sight. Fine for trying it out; for a relay on mains use EMQX Cloud Serverless (an ESP32 board), or this board on your WiFi.";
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
      const h = phoneClusterHost(host.value);
      if (b.login && !/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(h))
        throw Error("Enter the cluster address, e.g. abc12345.ala.eu-central-1.emqxsl.com.");
      // Without it the board is refused ("not authorised") and the QR code has none either.
      if (b.login && !(user.value.trim() && pass.value))
        throw Error("Enter the broker's username and password (EMQX: Access Control → Authentication): the board and the phones log in with them.");
      const id = device.value.trim();
      if (local ? !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,30}[A-Za-z0-9])?$/.test(id) : !/^[A-Za-z0-9_-]{1,32}$/.test(id))
        throw Error(
          local
            ? "The Device ID is the board's name on your WiFi: letters, digits and - (not first or last)."
            : "The Device ID: letters, digits, - and _.",
        );
      const where = local && address.value.trim() ? phoneHostOf(address.value) : "";
      if (local && address.value.trim() && !where)
        throw Error("The board address: its IP on your home WiFi, e.g. 192.168.1.145 (or its name, <Device ID>.local), without anything after it.");
      // Kept under the account: no other board may have it.
      // The panel ID in its phones' links (the topics): kept, so their QR codes still work.
      const record = ids.find((d) => sameId(d.id, id));
      const panelId = phonePanelOf(record);
      if (!(await claimDeviceId(id, !!offer.running && sameId(id, offer.id)))) return device.focus();
      const s = { broker: brokerPick.value, host: h, user: user.value.trim(), pass: pass.value, device: id };
      const names = shown.map((x) => x.part.name);
      const named = phones.map((p) => ({ name: p.name.trim(), key: p.key || newPhoneKey() }));
      if (named.some((p) => !p.name)) throw Error("Give each phone a name, e.g. Mum's phone.");
      const made = addPhoneLogic(shown, title.value.trim(), local ? "local" : "cloud", local ? "" : b.ws(h), named.map((p) => p.key), panelId);
      const mqtt = phoneDeviceSettings(s);
      const kept = new Set(named.map((p) => p.key));
      const info = {
        ...made,
        device: id,
        host: where || `${id.toLowerCase()}.local`,
        mqtt,
        login: !!b.login,
        newPhones: named.filter((p) => !before.some((x) => x.key === p.key)).map((p) => p.name),
        goners: before.filter((p) => !kept.has(p.key)).map((p) => p.name),
      };
      const linkFor = (key) =>
        local
          ? `http://${info.host}${made.path || "/"}#k=${key}`
          : phoneSetupLink({ ...setup, key });
      const setup = {
        title: title.value.trim().slice(0, 40),
        style: "switch",
        count: shown.length,
        names: names.map((n) => n.slice(0, 20)),
        broker: s.broker,
        host: b.login ? h : "",
        url: "",
        user: b.login ? s.user : "",
        device: id,
        panel: made.pwa?.id,
        ...(b.login && s.pass ? { pass: s.pass } : {}),
      };
      const withLinks = named.map((p) => ({ ...p, link: linkFor(p.key) }));
      await keepPhones(id, withLinks);
      (local ? phoneInstallLocal : phoneInstall)(withLinks, info);
      if (selectedPart === "phone") showPhone(); // its Properties: set up now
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

// The QR code and the steps to install the panel on the phones.
// Each QR code is one phone's key to the board: who scans it can switch it.
const phoneKeyNote = (made) =>
  el(
    "p",
    "pwa-note",
    `Each phone has its own QR code: it carries that phone's access key${made.login ? " and the broker password" : ""}, so the phone switches the board with nothing to type. Scan each code on its own phone only: the first phone that opens a code pairs with it, and the board then answers only that phone. The codes stay under your login (Account → My boards → 📱 QR).` +
      (made.newPhones?.length ? ` New: ${made.newPhones.join(", ")} (works after the upload).` : "") +
      (made.goners?.length ? ` Removed: ${made.goners.join(", ")} (locked out after the upload; the other phones keep working).` : ""),
  );
// A choice of phone, and the QR code of the one chosen.
function phonePicker(phones) {
  const box = el("div", "phone-picker");
  const pick = el("select");
  phones.forEach((p, i) => pick.append(Object.assign(el("option", "", `QR code: ${p.name}`), { value: i })));
  const qrBox = el("div");
  const show = () => qrBox.replaceChildren(phoneQr(phones[pick.value].link));
  pick.onchange = show;
  show();
  if (phones.length > 1) box.append(pick);
  else box.append(el("b", "", phones[0].name));
  box.append(qrBox);
  return box;
}
function phoneInstall(phones, made) {
  const box = el("div", "phone-install");
  box.append(el("p", "muted", phoneChanges(made)), phonePicker(phones), phoneKeyNote(made));
  const steps = el("ol", "phone-steps");
  const step = (t) => steps.append(el("li", "", t));
  step("Save the flow, then ⬆ Upload it over USB (WiFi and MQTT are ticked; the Device panel has the broker).");
  step("On each phone, scan its own QR code with the camera: micrologiclink.com/pwa opens, set up for this board, and connects at once. That phone is now paired with its code: a copy of the code on another phone does nothing.");
  step("A phone that lost its pairing (browser data cleared, app reinstalled) pairs again after “phone unpair N” in the terminal (USB, any serial monitor at 115200), N its number above. No upload needed.");
  step("Optional: in ⚙ Setup set a PIN, so nobody else changes the settings on that phone.");
  step("Install it: Android (Chrome) ⋮ → Install app / Add to Home screen; iPhone (Safari) Share → Add to Home Screen.");
  step("To lock one phone out later: click the Phone, 📱 Set up, Remove that phone, and upload. The other phones keep working.");
  box.append(steps);
  box.append(button("Done", () => $("modal").close(), "primary"));
  modal("📱 Install the phone panel", box);
}

// Local mode: the panel is the board's own page, http://<device id>.local/.
function phoneInstallLocal(phones, made) {
  const box = el("div", "phone-install");
  box.append(el("p", "muted", phoneChanges(made)), phonePicker(phones), phoneKeyNote(made));
  const steps = el("ol", "phone-steps");
  const step = (t) => steps.append(el("li", "", t));
  step(
    `Save the flow, then ⬆ Upload it over USB. ${made.mqtt ? "WiFi is ticked (MQTT stays on: other parts of this flow use the broker)." : "WiFi is ticked and MQTT is off: the board needs no broker and no internet."}`,
  );
  step("Connect the phone to the same WiFi as the board.");
  const byName = /\.local$/.test(made.host || "");
  step(`On each phone, scan its own QR code with the camera: http://${made.host}${made.path || "/"} opens the panel, served by the board, and the phone keeps its key. It is now paired with its code: a copy on another phone does nothing. Always open it the same way (one Home screen icon): the .local name and the IP address count as two different phones.`);
  step(
    byName
      ? `If the phone can't open the name (many Android phones don't know .local names), open the board's IP address once with the key: http://<IP>${made.path || "/"}#k=… (the end of the link above), or set up the Phone again with the board connected: the QR codes then carry its IP. The board prints “Web page: http://192.168…” on USB serial when it joins the WiFi, and your router lists it. Give the board a fixed IP in the router.`
      : `Give the board the fixed IP ${made.host} in your router (DHCP reservation): if its address changes, the phones' links stop working until you set up the Phone again with the new one.`,
  );
  step("Keep it on the phone: Android (Chrome) ⋮ → Add to Home screen; iPhone (Safari) Share → Add to Home Screen.");
  step("A phone that lost its pairing (browser data cleared, or opened by IP instead of the name) pairs again after “phone unpair N” in the terminal (USB, any serial monitor at 115200), N its number in the list. No upload needed.");
  step("The switches show the board's real state (it checks every 1.5 s). Anyone on your WiFi can see the page, but only phones with a key can switch. To lock one out: Phone → 📱 Set up → Remove → upload.");
  box.append(steps);
  box.append(button("Done", () => $("modal").close(), "primary"));
  modal("📱 Phone panel on your WiFi", box);
}

// Account → My boards → 📱 QR: the board's QR code again, to add a phone.
function phoneQrAgain(d) {
  const phones = d.phones?.length ? d.phones : [{ name: "All phones", link: d.link }];
  const box = el("div", "phone-install");
  box.append(
    el("p", "", `Board ${d.id}${d.flowName ? ` · ${d.flowName}` : ""}.`),
    phonePicker(phones),
    phoneKeyNote({ login: phones.some((p) => /"pass"/.test(phoneLinkJson(p.link))) }),
    el("p", "muted", "To add or remove a phone: open the board's flow, click the Phone, 📱 Set up, then upload."),
  );
  box.append(button("Close", () => $("modal").close(), "primary"));
  modal("📱 Phones of this board", box);
}
const phoneLinkJson = (link) => {
  try {
    const b64 = link.split("#setup=")[1].replace(/-/g, "+").replace(/_/g, "/");
    return decodeURIComponent(escape(atob(b64)));
  } catch {
    return "";
  }
};
// The panel ID (the PWA node's id, in the topics) a board's phone links carry: null
// without one (local mode, or no links kept).
function phonePanelOf(record) {
  for (const link of [...(record?.phones || []).map((p) => p.link), record?.link]) {
    try {
      const panel = JSON.parse(phoneLinkJson(link || "") || "null")?.panel;
      if (typeof panel === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(panel)) return panel;
    } catch {}
  }
  return null;
}

// ── 🔒 Security (in the Phone's Properties): how phone control is kept safe, and what
// this board uses now.
// Does this board's code pair each key with its first phone (built after pairing came)?
const phonePairing = (code) => /\bphonePair\(/.test(code?.config?.message || "");
function phoneSecurityNow() {
  const { code, pwa, page } = phoneLogicNodes();
  const paired = phonePairing(code) ? " Each key works only on the phone that first used it (pairing)." : code ? " No pairing yet: set up the Phone again and upload, so each code works on one phone only." : "";
  const id = $("deviceId").value.trim() || "(not set)";
  if (!code) return { risky: false, text: "This board has no phone control yet: set up its Phone (PARTS → PHONE)." };
  if (page && !pwa)
    return {
      risky: false,
      text: `This board: on your WiFi only (Device ID ${id}), with ${phoneKeysOf(code).length ? `${phoneKeysOf(code).length} phone key${phoneKeysOf(code).length > 1 ? "s" : ""}: only those phones can switch it` : "no access key yet: set up the Phone again to add one"}. Nothing goes over the internet.${paired}`,
    };
  const host = $("host").value.trim();
  const entry = Object.entries(PHONE_BROKERS).find(([, b]) => !b.login && b.board().host === host);
  if (entry)
    return {
      risky: true,
      text: `This board: ${PHONE_BROKERS[entry[0]].label.replace(/ \(.*\)$/, "")} (Device ID ${id}). Anyone listening on a public broker sees the messages, the access key included, and can then switch it. Fine for tests; for real use choose EMQX Cloud Serverless or your WiFi only.`,
    };
  return {
    risky: false,
    text: `This board: broker ${host || "(not set)"} with ${$("username").value.trim() ? "a login" : "no login"} on port ${$("mqttPort").value} (Device ID ${id}), and ${phoneKeysOf(code).length ? `${phoneKeysOf(code).length} phone key${phoneKeysOf(code).length > 1 ? "s" : ""}: only those phones can switch it` : "no access key yet: set up the Phone again to add one"}.${paired}`,
  };
}
// The phones with a key for this board: their names under the account, else
// "Phone N" for keys set up elsewhere (the flow shared, or set up as a guest).
async function phoneSecurityPhones() {
  const keys = phoneKeysOf(phoneLogicNodes().code);
  if (!keys.length) return [];
  const own = flow.id && (await myDeviceIds()).find((d) => d.flowId === flow.id && d.chip === phoneChip());
  const named = new Map((own?.phones || []).map((p) => [p.key, p.name]));
  return keys.map((k, i) => named.get(k) || `Phone ${i + 1} (not under your login yet: set up the Phone again)`);
}
async function phoneSecurity() {
  const box = el("div", "phone-security");
  const now = phoneSecurityNow();
  box.append(el("p", now.risky ? "now risky" : "now", now.text));
  const phones = await phoneSecurityPhones();
  if (phones.length) {
    const list = el("ul", "now-phones");
    for (const n of phones) list.append(el("li", "", n));
    box.append(el("p", "muted", "Phones that can switch it:"), list);
  }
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
    ["Your WiFi only", "Phones on your WiFi that scanned their own QR code (key)", "Home, no internet needed", "ESP8266, ESP32"],
    ["Cloud broker with a login (EMQX Cloud Serverless)", "Phones that scanned their own QR code (key and broker password); all traffic encrypted (TLS)", "Anywhere", "ESP32 only (ESP8266 has no TLS)"],
    ["Public broker", "Phones with a QR code, but also anyone listening on the broker: keys travel in plain sight", "Anywhere", "ESP8266, ESP32: for tests only"],
  ];
  rows.forEach((r, i) => {
    const tr = el("tr");
    for (const c of r) tr.append(el(i ? "td" : "th", "", c));
    table.append(tr);
  });
  box.append(table);
  section("One QR code per phone", [
    "Each phone gets its own random access key, in the board's firmware (the list of phones) and in that phone's QR code. The board ignores every command without a key on its list, so a phone needs its QR code, not just the address or the Device ID.",
    "The QR code also carries the broker password (a broker with a login), so phones just scan it: nothing to type.",
  ]);
  section("Pairing: each code works on one phone", [
    "Each phone makes up its own secret code the first time it opens the panel, and keeps it. The board pairs each key with the first phone that uses it (kept in the board's flash, through updates and power cuts) and then answers only that phone. Someone with a copy or a photo of the QR code, used after its phone, gets nothing.",
    "Whoever opens a code first owns it: scan each code on its own phone, in front of you. If a phone is refused right away, someone else used its code first: unpair it and scan again.",
    "A phone loses its pairing when its browser data is cleared, the app is reinstalled, or it opens the panel another way (the .local name and the IP address count as two phones). Then: phone unpair N in the terminal (USB, any serial monitor at 115200; N is its number in the Phone's list), and the phone pairs again when it opens its code. phone status lists which phones are paired.",
    "Pairing works on the board itself: Microflow and this PC don't need to be on, in either mode.",
    "It does not hide the key and the code on the way: on a public broker, or to someone listening on your WiFi (plain http), both can be copied.",
  ]);
  section("Your codes, and lost phones", [
    "Only you see them: Microflow shows the codes behind your login and keeps them under your account (Account → My boards → 📱 QR). A link copied from a phone's ⚙ Setup has no key and no password.",
    "The phone keeps its key in the panel's link and storage: a phone that is lost, sold or given away still has it. Don't send the link in a chat or e-mail (it stays there), and clear the browser's data on a phone you give away.",
    "To lock one phone out (lost, sold, or a visitor's): click the Phone, 📱 Set up, Remove that phone, and upload. The other phones keep working with their codes. Nothing changes until the upload: the board only knows the keys it was built with. (phone unpair alone doesn't lock a lost phone out: it could pair again.)",
    "Sharing or exporting the flow shares its keys too (they are in its code): remove and re-add the phones after, then upload.",
    "⚙ Setup on each phone can be locked with a PIN, so nobody changes the broker or the names on it.",
  ]);
  section("Device IDs: one per board", [
    "Every message names the board's Device ID (microflow/<Device ID>/…), and each phone panel has its own random panel id.",
    "Setting up a Phone gives each board its own Device ID and keeps it under your account (Account window → My boards), so two boards never answer the same phone. Another account on this server can never use your IDs.",
  ]);
  section("Your WiFi only", [
    "The board serves the panel itself at http://<Device ID>.local/ (or its IP address). Nothing leaves your home network.",
    "Anyone on your WiFi can see the page and the relays' state, but only phones with the key can switch them. Use WPA2 or WPA3, and a guest WiFi for visitors.",
    "The page is plain http:// (a board can't have a certificate): the key crosses your WiFi unencrypted, so someone who has joined your WiFi and listens could copy it. Your WiFi password is the wall: keep it private, and change it (then re-upload with the new one) if someone you don't trust had it.",
    "If a phone can't open the .local name (some Android phones), it opens the board's IP address instead: give the board a fixed IP in the router, so the address and the phones' links keep working.",
  ]);
  section("The USB cable", [
    "Whoever can plug into the board can switch it from Microflow's terminal (relay 1 on) and upload other firmware: keys don't apply there. Keep the board where strangers can't reach it.",
    "The firmware holds your WiFi password and the phones' keys: someone with the board in hand could read them out. Change the WiFi password and the keys (Remove and re-add the phones) if a board goes missing.",
  ]);
  section("Relays on mains voltage", [
    "Use your WiFi only, or EMQX Cloud Serverless with an ESP32: never a public broker.",
    "Let a qualified person do the mains wiring, and keep a manual switch where a wrong command could hurt someone.",
  ]);
  box.append(button("Close", () => $("modal").close(), "primary"));
  modal("🔒 Phone control security", box);
}

// ── The Phone as a part: its button in PARTS, its card's Properties ──
// flow.phone: a phone was added. A board set up for one before has it too.
const phoneOnBoard = () => flow.phone === true || !!phoneLogicNodes().code;
function phonePart() {
  const b = el("button", "palette-node");
  b.style.cssText = "--color:#2f8a5b;--tint:#2f8a5b1f";
  b.title = "A phone with a switch for each output (LED, relay, buzzer …), over the internet or on your own WiFi. Click it on the board to set it up.";
  const icon = el("span", "node-icon");
  icon.append(partPic("phone"));
  b.append(icon, el("b", "", "Phone"), el("span", "", "+"));
  b.onclick = () => {
    if (phoneOnBoard()) toast("The phone is on the board already. More phones: click it, then 📱 Set up.");
    else {
      const board = periBoard();
      if (board && !board.features?.includes("wifi")) return toast(phoneNotHere(board, 1));
      remember("add the phone");
      flow.phone = true;
      changed();
    }
    selectPhone();
  };
  return b;
}
function selectPhone() {
  selectPart("phone");
}
function showPhone() {
  panel(true);
  const area = $("properties");
  area.replaceChildren();
  const kind = el("div", "node-kind");
  kind.style.cssText = "--color:#2f8a5b;--tint:#2f8a5b1f";
  const icon = el("span", "node-icon");
  icon.append(partPic("phone"));
  const text = el("div");
  const title = el("div", "node-kind-name");
  title.append(el("strong", "", "Phone"));
  text.append(title, el("div", "node-kind-id", "PART · WiFi, no wires"));
  kind.append(icon, text);
  area.append(kind);
  const outputs = phoneOutputs();
  const made = !!phoneLogicNodes().code;
  const why = phoneNotHere(periBoard(), outputs.length, !made && phoneOwnWork(flow, outputs));
  area.append(el("div", "group-label", "WHAT IT SWITCHES"));
  if (outputs.length) {
    const list = el("ul", "phone-outs");
    for (const o of outputs.slice(0, PHONE_MAX)) list.append(el("li", "", o.part.name));
    area.append(list);
  }
  if (why) area.append(el("p", "pin-warn", why));
  else area.append(el("p", "muted", made ? "Set up. Do it again after adding or removing an output or a phone, then upload." : "Not set up yet: 📱 Set up makes the program for it and shows the QR code for the phone."));
  const setup = button("📱 Set up · QR codes", attempt(phoneControl), "primary");
  setup.id = "phoneSetup";
  setup.disabled = !!why;
  const row = el("div", "phone-actions");
  row.append(setup, button("🔒 Security", attempt(phoneSecurity)));
  const remove = button("Remove the phone", removePhone);
  area.append(row, remove);
}
// The card, and the program its set-up made (the outputs and their pin nodes stay).
function removePhone() {
  const { code, ...rest } = phoneLogicNodes();
  remember("remove the phone");
  const gone = new Set((code ? [code, ...Object.values(rest)] : []).filter(Boolean).map((n) => n.id));
  flow.nodes = flow.nodes.filter((n) => !gone.has(n.id));
  flow.edges = flow.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
  delete flow.phone;
  selectedPart = null;
  changed();
  render();
  panel(false);
  toast(gone.size ? "Phone removed, with its nodes in the CPU program. Upload to make it so on the board. Undo takes it back." : "Phone removed from the board.");
}
// Why phone control is not for this circuit ("" when it is): the buttons are greyed out
// then, e.g. an example with only a sensor.
function phoneNotHere(board, outputs, ownWork = false) {
  if (board && !board.features?.includes("wifi")) return "This board has no WiFi, so a phone cannot reach it.";
  if (!outputs) return "Nothing here for a phone to switch: add a relay, LED or GPIO output from PARTS first.";
  if (ownWork) return "This example does not use a phone: its own program works the outputs. (An output you add and leave unwired can be switched from a phone.)";
  return "";
}
// An example (not a product) without anything for a phone, whose program works every output
// itself, such as #51: a phone switch would only fight with it.
function phoneOwnWork(doc, outputs) {
  if (typeof doc.example !== "string" || doc.example.startsWith("products/")) return false;
  if (doc.nodes.some((n) => n.type === "pwa" || n.type === "ble-phone")) return false;
  const pins = outputs.map((o) => Number(o.sig.gpio));
  const fed = (pin) => doc.nodes.some((n) => Number(n.config?.pin) === pin && doc.edges.some((e) => e.to === n.id));
  return pins.every(fed);
}
// ── Before ↥ Upload: is the phone control set up? ──
// A flow made to be switched from a phone (a BLE phone node, as product #69, or a
// PWA node) is useless until 📱 Set up phone control has made its panel, WiFi, the
// Device ID and the broker, so until then it is not uploaded. Flows where a phone is
// optional (the relay cards) are not held back.
// → [] when the flow may be uploaded, else what is missing.
// A BLE phone node wired into a program of its own, such as #79: Microflow's phone app
// (/phone/) talks to it over Bluetooth. Nothing to set up, no WiFi and no MQTT. (The product
// #69 has its own set-up.)
const blePhoneWired = () =>
  !flow.product && (chipFlow().nodes || []).some((n) => n.type === "ble-phone" && flow.edges.some((e) => e.from === n.id));
function pwaMissing() {
  const nodes = chipFlow().nodes || [];
  const panel = nodes.some((n) => n.type === "pwa" || String(n.config?.vars || "").includes(PHONE_MARK));
  const local = nodes.some((n) => String(n.config?.html || "").includes(PHONE_PAGE_MARK));
  const ble = nodes.some((n) => n.type === "ble-phone");
  if (!flow.phone && !panel && !local && !ble) return [];
  if (!flow.phone && !panel && !local && blePhoneWired()) return [];
  const missing = [];
  // The button's own program (cloud: the C/C++ node it marks; local: its web page).
  const made = local || nodes.some((n) => String(n.config?.vars || "").includes(PHONE_MARK));
  if (!made) missing.push("the phone panel is not set up yet (click the Phone in PERIPHERAL DEVICES, then 📱 Set up)");
  if (!$("netOn").checked) missing.push("WiFi and MQTT are switched off (Device panel)");
  else if (!$("ssid").value.trim()) missing.push("no WiFi name (SSID) in the Device panel");
  if (!$("deviceId").value.trim()) missing.push("no Device ID");
  if (!local) {
    if ($("netOn").checked && !$("mqttOn").checked) missing.push("MQTT is off, so the phone panel cannot reach the board");
    else if ($("mqttOn").checked && !$("brokerUrl").value.trim()) missing.push("no MQTT broker");
  }
  return missing;
}
// For the upload buttons inside the upload windows: stop with a message.
function pwaUploadGuard() {
  const missing = pwaMissing();
  if (missing.length)
    throw Error(`Set up phone control first (click the Phone in PERIPHERAL DEVICES, then 📱 Set up): ${missing.join("; ")}.`);
}
// Before uploading (goUpload, panels.js): true = go on; otherwise a window explains and offers 📱 PWA.
async function pwaReadyCheck() {
  const missing = pwaMissing();
  if (!missing.length) return true;
  const box = el("div");
  box.append(el("p", "", "This flow is switched from a phone, so it is uploaded only after its phone control is set up:"));
  const list = el("ul");
  for (const m of missing) list.append(el("li", "", m));
  box.append(list);
  box.append(
    el(
      "p",
      "muted",
      "📱 Set up PWA adds the phone panel, sets WiFi, the Device ID and the MQTT broker, and shows the QR code for the phone. Then press ↥ Upload again.",
    ),
  );
  const row = el("div", "actions");
  const setup = el("button", "primary", "📱 Set up PWA");
  const cancel = el("button", "", "Cancel");
  row.append(setup, cancel);
  box.append(row);
  setup.onclick = attempt(async () => {
    $("modal").close();
    await phoneControl();
  });
  cancel.onclick = () => $("modal").close();
  modal("Set up phone control before upload", box);
  return false;
}
