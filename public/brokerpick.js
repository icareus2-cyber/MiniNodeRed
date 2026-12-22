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
  function show() {
    if (document.activeElement !== url) showLogin(); // not while the URL is being typed
    const c = CHOICES.find((x) => norm(x.url) === norm(url.value));
    pick.value = c ? c.id : "custom";
    note.textContent =
      pick.value === "local"
        ? "The board reaches this PC by its network address: put the PC's IP (e.g. 192.168.1.10) in Firmware broker host below."
        : c
          ? "Public: anyone can read these topics. Use a unique Device ID, and nothing secret."
          : "";
    note.hidden = !note.textContent;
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
    if (c.host) $("host").value = c.host;
    $("mqttPort").value = String(c.port);
    show(); // greys out and empties the login of a public broker
    if (typeof saveSettings === "function") saveSettings();
    toast(`Broker: ${c.url}. Upload again so the board uses it.`);
  };
  url.addEventListener("input", show);
  url.addEventListener("change", show);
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
  show();
  setInterval(() => {
    if (document.activeElement !== url && document.activeElement !== pick) show();
  }, 1500); // Broker URL also changes by code (settings loaded, PWA button)
})();
if (typeof module !== "undefined") module.exports = { brokerNeedsNoLogin };
