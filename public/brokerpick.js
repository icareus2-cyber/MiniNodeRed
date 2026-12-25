// ── Broker choice (Device panel, MQTT CONNECTION) ─────────────────────────
// A drop-down above Broker URL: the public test brokers, this PC's own broker, or
// Custom (type the URL). A choice fills Broker URL (the PC side) and the firmware's
// host and port, as "Use public test broker" did for test.mosquitto.org.
// A public broker without a login: Username and Password are greyed out and empty, so
// nobody fills them in for nothing. test.mosquitto.org has ports with a login too.
function brokerNeedsNoLogin(url) {
  const m = /^(?:mqtts?|wss?):\/\/([^/:@]+)(?::(\d+))?(?:\/.*)?$/i.exec(String(url || "").trim());
  if (!m) return false;
  const host = m[1].toLowerCase();
  if (host === "test.mosquitto.org") return [undefined, "1883", "8883"].includes(m[2]);
  return host === "broker.emqx.io" || host === "broker.hivemq.com";
}
// The board's side of a Broker URL: { host, port }; host "" for this PC itself (127.0.0.1),
// which the board reaches by the PC's network address. null: not a broker URL (yet).
function boardSideOf(url) {
  const m = /^(mqtts?|wss?):\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^/:@]+)(?::(\d+))?(?:\/.*)?$/i.exec(String(url || "").trim());
  if (!m) return null;
  const tls = /^mqtts$/i.test(m[1]);
  return {
    host: /^(127\.|localhost$|0\.0\.0\.0$|\[::1\]$)/i.test(m[2]) ? "" : m[2],
    // (The board speaks MQTT, not WebSocket: that URL's port is not for it.)
    port: /^ws/i.test(m[1]) ? null : Number(m[3]) || (tls ? 8883 : 1883),
  };
}
(() => {
  if (typeof document === "undefined") return; // tests
  const CHOICES = [
    { id: "local", label: "This PC (Microflow's own broker, 127.0.0.1)", url: "mqtt://127.0.0.1:1883", host: null, port: 1883 },
    { id: "mosquitto", label: "test.mosquitto.org (public, free, no login)", url: "mqtt://test.mosquitto.org:1883", host: "test.mosquitto.org", port: 1883 },
    { id: "emqx", label: "broker.emqx.io (public, free, no login)", url: "mqtt://broker.emqx.io:1883", host: "broker.emqx.io", port: 1883 },
    { id: "hivemq", label: "broker.hivemq.com (public, free, no login)", url: "mqtt://broker.hivemq.com:1883", host: "broker.hivemq.com", port: 1883 },
  ];
  const url = $("brokerUrl");
  if (!url || $("brokerPick")) return;
  const pick = el("select");
  pick.id = "brokerPick";
  pick.title = "Choose a broker, or Custom to type its URL below";
  for (const c of CHOICES) pick.append(Object.assign(el("option", "", c.label), { value: c.id }));
  pick.append(Object.assign(el("option", "", "Custom (type the URL below)"), { value: "custom" }));
  const label = el("label", "", "Broker");
  label.append(pick);
  url.closest("label").before(label);
  const note = el("p", "muted broker-pick-note");
  label.after(note);

  const norm = (u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();
  // The login typed for a broker that needs one: put back when that same broker is set
  // again (kept in this page only), never given to another one.
  let login = null; // { url, user, pass }
  let ownUrl = ""; // the last broker with login fields in use
  function showLogin() {
    const user = $("username"),
      pass = $("mqttPassword");
    // The board may be set to another broker than the PC (Firmware broker host).
    const host = $("host").value.trim();
    const free = brokerNeedsNoLogin(url.value) && (!host || brokerNeedsNoLogin(`mqtt://${host}:${$("mqttPort").value || 1883}`));
    if (free) {
      if (user.value || pass.value) login = { url: ownUrl, user: user.value, pass: pass.value };
      user.value = pass.value = "";
    } else {
      ownUrl = norm(url.value);
      if (login?.url === ownUrl && user.disabled && !user.value && !pass.value) {
        user.value = login.user;
        pass.value = login.pass;
      }
    }
    for (const input of [user, pass]) {
      input.disabled = free;
      input.placeholder = free ? "Not needed" : "Only if the broker asks for it";
      input.title = free ? "This public broker has no login" : "The login of your broker; the board uses it too, so upload again after a change";
    }
  }
  // This PC's own broker (server: broker/pc): { lan, running, may }, or null.
  let pc = null;
  async function askPc() {
    pc = await api("broker/pc").catch(() => null);
    return pc;
  }
  // The board follows the broker chosen above: Firmware broker host and port.
  async function boardFollows() {
    const to = boardSideOf(url.value);
    if (!to) return;
    let host = to.host;
    if (!host) {
      const at = url.value;
      host = (await askPc())?.lan || "";
      if (url.value !== at) return; // another choice meanwhile
    }
    $("host").value = host;
    if (to.port) $("mqttPort").value = String(to.port);
    show();
    if (typeof saveSettings === "function") saveSettings();
  }
  // For This PC: the board's address, whether the broker runs, and a button when not.
  function pcNote() {
    const host = $("host").value.trim();
    const key = JSON.stringify([pc, host]);
    if (note.dataset.key === key) return;
    note.dataset.key = key;
    const act = (text, run) => {
      const b = el("button", "", text);
      b.type = "button";
      b.onclick = attempt(async () => {
        await run();
        note.dataset.key = "";
        show();
      });
      return b;
    };
    if (!pc?.lan) return note.replaceChildren("The board reaches this PC by its network address: put the PC's IP (e.g. 192.168.1.10) in Firmware broker host below.");
    note.replaceChildren(
      host === pc.lan ? `The board reaches it at ${pc.lan} (same network). ` : `⚠ The board is set to another broker (${host || "none"}). `,
      ...(host === pc.lan ? [] : [act(`Set the board to this PC (${pc.lan})`, boardFollows)]),
      pc.running ? " ✓ The broker is running." : pc.may ? "" : " ✗ The broker is not running: an admin account can start it here.",
      ...(!pc.running && pc.may
        ? [
            act("▶ Start the broker on this PC", async () => {
              pc = await api("broker/pc", { on: true });
              toast(`The MQTT broker on this PC is running (${pc.lan}). Upload again so the board uses it.`);
            }),
          ]
        : []),
    );
  }
  function show() {
    if (document.activeElement !== url) showLogin(); // not while the URL is being typed
    const c = CHOICES.find((x) => norm(x.url) === norm(url.value));
    pick.value = c ? c.id : "custom";
    note.hidden = !c;
    if (pick.value === "local") return pcNote();
    delete note.dataset.key;
    note.textContent = c ? "Public: anyone can read these topics. Use a unique Device ID, and nothing secret." : "";
  }
  pick.onchange = () => {
    const c = CHOICES.find((x) => x.id === pick.value);
    if (!c) {
      url.focus();
      url.select();
      return show();
    }
    if ($("username").value || $("mqttPassword").value)
      login = { url: norm(url.value), user: $("username").value, pass: $("mqttPassword").value };
    $("username").value = "";
    $("mqttPassword").value = "";
    url.value = c.url;
    $("host").value = c.host || pc?.lan || ""; // never the broker chosen before
    $("mqttPort").value = String(c.port);
    show(); // greys out and empties the login of a public broker
    if (typeof saveSettings === "function") saveSettings();
    if (!c.host) boardFollows();
    toast(`Broker: ${c.url}. Upload again so the board uses it.`);
  };
  url.addEventListener("input", show);
  url.addEventListener("change", () => (show(), boardFollows()));
  $("host").addEventListener("input", show);
  // "Use public test broker" is one of the choices now.
  const old = $("publicBroker");
  if (old) {
    const before = old.onclick;
    old.onclick = (e) => {
      before?.call(old, e);
      show();
    };
    old.hidden = true;
  }
  // The choice above rules: a board left on another broker of this list (saved before, or
  // the choice was made long ago) comes along by itself. An address typed by hand stays,
  // and the note says that the two differ.
  function agree() {
    if (typeof PANE !== "undefined" && PANE) return;
    if ([url, pick, $("host")].includes(document.activeElement)) return;
    const c = CHOICES.find((x) => x.id === pick.value);
    const host = $("host").value.trim();
    const want = c && (c.host || pc?.lan);
    if (!want || host === want) return;
    if (!host || host === pc?.lan || CHOICES.some((x) => x.host === host)) boardFollows();
  }
  show();
  setTimeout(() => (pick.value === "local" ? askPc() : Promise.resolve()).then(() => (show(), agree())), 1500); // after the settings are loaded
  setInterval(() => {
    if (document.activeElement !== url && document.activeElement !== pick) (show(), agree());
  }, 1500); // Broker URL also changes by code (settings loaded, PWA button)
})();
if (typeof module !== "undefined") module.exports = { brokerNeedsNoLogin, boardSideOf };
