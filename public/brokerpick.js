// ── Broker choice (Device panel, MQTT CONNECTION) ─────────────────────────
// A drop-down above Broker URL: the public test brokers, this PC's own broker, or
// Custom (type the URL). A choice fills Broker URL (the PC side) and the firmware's
// host and port, as "Use public test broker" did for test.mosquitto.org.
(() => {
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
  function show() {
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
    url.value = c.url;
    if (c.host) $("host").value = c.host;
    $("mqttPort").value = String(c.port);
    $("username").value = "";
    $("mqttPassword").value = "";
    if (typeof saveSettings === "function") saveSettings();
    show();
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
