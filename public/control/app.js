// The ready-made designs and the link to the panel's own board, for this page only (the
// program of a panel has operator.js in place of this file: no designer, no Bluetooth).
document.write('<script src="/control/phonedesigns.js"></script><script src="/control/boardlink.js"></script><script src="/control/board.js"></script><script src="/vendor/qrcode.js"></script><script src="/control/phones.js"></script>');
// ⬇ App: makes the operator app, this panel as one Windows program (lib/panelapp.js).
// Loaded before control.js, whose helpers it uses.
/* global state, el, dialog, field, select, check, actions, api, toast, dirty, save */
async function makeApp() {
  if (!state.panel) return;
  if (dirty() || !state.panel.id) await save();
  const p = state.panel;
  const options = await dialog("Make an operator program", (form, done) => {
    form.append(el("p", "help", "One Windows file (.exe, about 100 MB) with this panel in it. Copy it to the operator's PC and start it: nothing to install. Operators can use the panel but not change it."));
    const mode = select(form, "The program reaches the machine through", "broker", {
      broker: "An MQTT broker on the network (Ethernet or Wi-Fi)",
      own: "The operator's PC is the broker: the board connects to it (Ethernet or Wi-Fi)",
      ...(p.demo ? { demo: "No machine: simulated, to try the program" } : {}),
    });
    const device = field(form, "Device ID of the board", "text", p.device);
    device.maxLength = 32;
    const url = field(form, "Broker address", "text", p.broker.url);
    url.placeholder = "mqtt://192.168.1.10:1883";
    const port = field(form, "Port", "number", 1883);
    const user = field(form, "User", "text", p.broker.username);
    const saved = p.broker.hasPassword ? check(form, "Put the saved broker password into the program", false) : null;
    const pass = field(form, "Password", "text", "");
    const help = el("p", "help");
    form.append(help);
    const locked = check(form, "Fix the connection: operators cannot change it", false);
    const fill = () => {
      const own = mode.value === "own", demo = mode.value === "demo";
      url.parentElement.hidden = own || demo;
      port.parentElement.hidden = !own;
      user.parentElement.hidden = demo;
      if (saved) saved.parentElement.hidden = own || demo;
      pass.parentElement.hidden = demo || (!own && !!saved?.checked);
      if (own && !user.value) user.value = "panel";
      if (own && !pass.value) pass.value = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => "abcdefghjkmnpqrstuvwxyz23456789"[x % 31]).join("");
      help.textContent = demo
        ? "Nothing real moves."
        : (own ? "In the board's Device panel, enter the operator's PC as the MQTT broker, with this port, user and password. " : "Without the password, the operator enters it once. ") +
          "Anyone who has the file can read a password in it.";
    };
    mode.onchange = fill;
    if (saved) saved.onchange = fill;
    fill();
    actions(form, done, "Make the program", () => ({
      locked: locked.checked,
      connection: {
        mode: mode.value,
        device: device.value,
        url: url.value.trim(),
        port: Number(port.value) || 1883,
        username: user.value,
        password: pass.value,
        savedPassword: mode.value === "broker" && !!saved?.checked,
      },
    }));
  });
  if (!options) return;
  toast("Making the program: up to half a minute the first time…");
  const made = await api(`control-panels/${encodeURIComponent(p.id)}/app`, options);
  const a = el("a");
  a.href = made.url;
  a.download = made.file;
  document.body.append(a);
  a.click();
  a.remove();
  toast(`“${made.file}” is being downloaded.`);
}
