// ── 📱 PWA button (bottom of the Peripheral devices pane): control the board's
// on/off outputs (relays, LEDs, outputs, buzzers) from a phone, through the phone
// panel at micrologiclink.com/pwa (phone-panel/ in this project).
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
// The program the button made before (its C/C++ node and the PWA node wired into it).
function phoneLogicNodes() {
  const nodes = chipFlow().nodes;
  const code = nodes.find((n) => n.type === "arduino" && String(n.config?.vars || "").startsWith(PHONE_MARK));
  const pwa = code && nodes.find((n) => n.type === "pwa" && flow.edges.some((e) => e.from === n.id && e.to === code.id));
  return { code, pwa: pwa || null };
}
const phoneName = (base) => {
  const taken = takenNames();
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(base + k)) return base + k;
};
const phoneSwitchCode = (outs) => ({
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
    "\nSTATE = panelState(); // back to the phone",
  loop: "",
  error: "",
});

// Adds or updates the phone program for these parts (one undo step). Returns the
// PWA node (its id is the panel id in the topics) and what was added.
function addPhoneLogic(outs, title, wsUrl) {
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
  let { code, pwa } = phoneLogicNodes();
  if (!pwa) {
    pwa = make("pwa", "PWA", 40, y0);
    pwa.name = phoneName("PHONE");
    added.push(pwa.name);
  }
  if (!code) {
    code = make("arduino", "C/C++", 330, y0);
    code.name = phoneName("PHONESW");
    flow.edges.push({ from: pwa.id, to: code.id });
    added.push(code.name);
  }
  // The state goes back to the phone: STATE (Link out) → Link in → PWA.
  const nodes = chipFlow().nodes;
  let state = nodes.find((n) => n.type === "link-out" && flow.edges.some((e) => e.from === code.id && e.to === n.id));
  if (!state) {
    const link = "phonestate";
    state = make("link-out", "Link out", 330, y0 + 110, { link });
    state.name = phoneName("STATE");
    flow.edges.push({ from: code.id, to: state.id });
    const back = make("link-in", "Link in", 40, y0 + 110, { link });
    back.name = phoneName("STATEIN");
    flow.edges.push({ from: back.id, to: pwa.id });
    added.push(state.name, back.name);
  }
  // STATE is the name the code sends to: keep it in step with the Link out.
  Object.assign(code.config, phoneSwitchCode(wired));
  code.config.message = code.config.message.replace(/^STATE = /m, `${state.name} = `);
  // The code's wires: its Output pin nodes and the Link out, nothing else.
  flow.edges = flow.edges.filter((e) => e.from !== code.id || e.to === state.id);
  for (const { node } of wired) flow.edges.push({ from: code.id, to: node.id });
  const rows = [];
  for (let i = 0; i < wired.length; i += 5)
    rows.push(wired.slice(i, i + 5).map((_, k) => `S${i + k + 1}`));
  Object.assign(pwa.config, {
    title: title.slice(0, 40),
    layout: "custom",
    keys: JSON.stringify(rows),
    sends: "json",
    wsUrl,
  });
  changed();
  render();
  return { pwa, added };
}

// The phone panel's setup link (panelcore.js setupLink): base64url JSON, no password.
function phoneSetupLink(c) {
  const json = JSON.stringify(c);
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${PHONE_HOME}#setup=${b64}`;
}

// Puts the broker and the Device ID in the Device panel (the board's firmware).
function phoneDeviceSettings({ broker: brokerId, host, user, pass, device }) {
  const b = PHONE_BROKERS[brokerId];
  const to = b.board(host);
  if (!$("netOn").checked) {
    $("netOn").checked = true;
    $("netOn").dispatchEvent(new Event("change"));
  }
  if (!$("mqttOn").checked) {
    $("mqttOn").checked = true;
    $("mqttOn").dispatchEvent(new Event("change"));
  }
  $("usbTest").checked = false;
  $("deviceId").value = device;
  $("host").value = to.host;
  $("mqttPort").value = String(to.port);
  $("brokerUrl").value = `${b.tls ? "mqtts" : "mqtt"}://${to.host}:${to.port}`;
  $("username").value = b.login ? user : "";
  if (b.login && pass) $("mqttPassword").value = pass;
  else if (!b.login) $("mqttPassword").value = "";
  saveSettings();
  dirty = true;
  $("saveState").textContent = "Unsaved changes";
}

const randomDeviceId = (base) => {
  const tail = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(36).padStart(2, "0")).join("").slice(0, 6);
  return `${base}-${tail}`;
};

// The window: settings first, then the QR code and the steps.
function phoneControl() {
  const outs = phoneOutputs();
  if (!outs.length)
    return toast("No on/off outputs on this board yet: add a relay, LED or output from PARTS (left), or open a product.");
  const board = periBoard();
  const tlsOk = board?.family === "esp32";
  const form = el("form", "product-form phone-form");
  const field = (label, input, hint) => {
    const l = el("label", "", label);
    l.append(input);
    if (hint) l.append(el("small", "muted", hint));
    form.append(l);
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
  for (const [id, b] of Object.entries(PHONE_BROKERS)) {
    const o = Object.assign(el("option", "", b.label), { value: id });
    if (b.tls && !tlsOk) {
      o.disabled = true;
      o.textContent += ` (not on ${board?.label || "this board"}: needs TLS)`;
    }
    brokerPick.append(o);
  }
  const was = Object.entries(PHONE_BROKERS).find(([id, b]) => b.board($("host").value).host === $("host").value && (!b.tls || tlsOk));
  brokerPick.value = was?.[0] || "hivemq-public";
  field("Broker", brokerPick, "The phone and the board meet there (MQTT).");
  const host = Object.assign(el("input"), { value: "", placeholder: "abc123.s1.eu.hivemq.cloud", maxLength: 120 });
  if (brokerPick.value === "hivemq") host.value = $("host").value;
  const hostRow = field("Cluster address", host, "HiveMQ Cloud → your cluster → Overview.");
  const user = Object.assign(el("input"), { value: $("username").value, maxLength: 80, autocomplete: "off" });
  const userRow = field("Username", user, "Access Management in HiveMQ Cloud. The phone asks for the password (⚙ Setup).");
  const pass = Object.assign(el("input"), { type: "password", value: $("mqttPassword").value, autocomplete: "new-password" });
  const passRow = field("Password (for the board)", pass, "Goes into the firmware only: never into the QR code.");
  const device = Object.assign(el("input"), {
    value: $("deviceId").value.trim() || randomDeviceId(board?.id?.startsWith("esp8266") ? "relay" : "board"),
    maxLength: 32,
    required: true,
    pattern: "[A-Za-z0-9_\\-]{1,32}",
  });
  field("Device ID", device, "Letters, digits, - and _. On a public broker anyone who knows it can switch the board: keep it hard to guess.");
  const warn = el("p", "pwa-warn");
  form.append(warn);
  const show = () => {
    const b = PHONE_BROKERS[brokerPick.value];
    hostRow.hidden = userRow.hidden = passRow.hidden = !b.login;
    host.required = user.required = !!b.login;
    warn.textContent = b.login
      ? ""
      : "Public broker: fine for trying it out, but anyone can see these messages. For a relay on mains, use HiveMQ Cloud (an ESP32 board) or your own broker.";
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
    attempt(() => {
      const b = PHONE_BROKERS[brokerPick.value];
      const h = host.value.trim().replace(/^(wss?|mqtts?|https?):\/\//i, "").replace(/[:/].*$/, "");
      if (b.login && !/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(h))
        throw Error("Enter the cluster address, e.g. abc123.s1.eu.hivemq.cloud.");
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(device.value.trim())) throw Error("The Device ID: letters, digits, - and _.");
      const s = { broker: brokerPick.value, host: h, user: user.value.trim(), pass: pass.value, device: device.value.trim() };
      const { pwa, added } = addPhoneLogic(shown, title.value.trim(), b.ws(h));
      phoneDeviceSettings(s);
      const link = phoneSetupLink({
        title: title.value.trim().slice(0, 40),
        style: "switch",
        count: shown.length,
        names: shown.map((x) => x.part.name.slice(0, 20)),
        broker: s.broker,
        host: b.login ? h : "",
        url: "",
        user: b.login ? s.user : "",
        device: s.device,
        panel: pwa.id,
      });
      phoneInstall(link, { login: !!b.login, added, pwa });
    })();
  };
  modal("📱 Phone control (PWA)", form);
}

// The QR code and the steps to install the panel on the phone.
function phoneInstall(link, { login, added, pwa }) {
  const box = el("div", "phone-install");
  box.append(
    el(
      "p",
      "muted",
      added.length
        ? `Added to the CPU program: ${added.join(", ")}. Undo takes it back.`
        : `The CPU program already had it: ${pwa.name} and its switches are up to date.`,
    ),
  );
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
  box.append(qrBox);
  const steps = el("ol", "phone-steps");
  const step = (t) => steps.append(el("li", "", t));
  step("Save the flow, then ⬆ Upload it over USB (WiFi and MQTT are ticked; the Device panel has the broker).");
  step("Scan the QR code with the phone's camera (or send it the link): micrologiclink.com/pwa opens, set up for this board.");
  step(
    login
      ? "Login from the menu: the panel opens ⚙ Setup; enter the broker password there and tap Save. It stays on the phone only."
      : "No login is needed on a public broker: the panel connects at once. ⚙ Setup (menu) changes names or the style.",
  );
  step("Optional: in ⚙ Setup set a PIN, so nobody else changes the settings on that phone.");
  step("Install it: Android (Chrome) ⋮ → Install app / Add to Home screen; iPhone (Safari) Share → Add to Home Screen.");
  step("The switches show the board's real state; the dot at the top turns green when the board is online.");
  box.append(steps);
  const done = button("Done", () => $("modal").close(), "primary");
  box.append(done);
  modal("📱 Install the phone panel", box);
}

$("periPwa").onclick = attempt(phoneControl);
