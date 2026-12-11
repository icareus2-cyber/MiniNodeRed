// The control panel as a program of its own (lib/panelapp/operator.js): the panel in Run
// mode, its name, and ⚙ Connection. Loaded in place of app.js, before control.js, whose
// helpers it uses.
/* global $, el, Machine, api, dialog, field, select, actions, attempt */
Machine.is = () => false; // no pins to choose here
function makeApp() {} // (the ⬇ App button is not shown)
addEventListener("DOMContentLoaded", async () => {
  const bar = document.querySelector(".bar");
  const name = el("span");
  name.id = "opName";
  bar.prepend(name);
  let op;
  try {
    op = await api("operator");
  } catch {
    return;
  }
  name.textContent = document.title = op.name;
  // (control.js writes a title of its own)
  new MutationObserver(() => document.title !== op.name && (document.title = op.name)).observe(document.querySelector("title"), { childList: true });
  if (op.locked) return;
  const button = el("button", "", "⚙ Connection");
  button.title = "How this program reaches the machine";
  button.onclick = attempt(connection);
  bar.insertBefore(button, $("fullscreen"));
  if (op.problem) connection();

  async function connection() {
    op = await api("operator");
    const result = await dialog("Connection to the machine", (form, done) => {
      const mode = select(form, "Connect through", op.mode, {
        broker: "An MQTT broker on the network (Ethernet or Wi-Fi)",
        own: "This PC is the broker: the board connects here",
        ...(op.demo ? { demo: "No machine: simulated, to try the panel" } : {}),
      });
      if (op.problem) form.append(el("p", "op-addr", "⚠ " + op.problem));
      const device = field(form, "Device ID of the board", "text", op.device);
      device.maxLength = 32;
      const url = field(form, "Broker address", "text", op.url);
      url.placeholder = "192.168.1.10 or mqtts://…:8883";
      const port = field(form, "Port", "number", op.port);
      const user = field(form, "User", "text", op.username);
      const pass = field(form, "Password", "text", op.password || "");
      const help = el("p", "op-addr");
      form.append(help);
      const fill = () => {
        const own = mode.value === "own", demo = mode.value === "demo";
        url.parentElement.hidden = own || demo;
        port.parentElement.hidden = !own;
        user.parentElement.hidden = pass.parentElement.hidden = demo;
        pass.type = own ? "text" : "password";
        pass.placeholder = !own && op.mode === "broker" && op.hasPassword ? "saved: leave blank to keep" : "";
        help.replaceChildren();
        if (demo) help.append("Nothing real moves.");
        else if (own) {
          if (!user.value) user.value = "panel";
          if (!pass.value) pass.value = [...crypto.getRandomValues(new Uint8Array(10))].map((x) => "abcdefghjkmnpqrstuvwxyz23456789"[x % 31]).join("");
          help.append("In the board's program (Microflow, Device panel) enter this PC as the MQTT broker: ");
          if (!op.addresses.length) help.append("(this PC has no network now)");
          op.addresses.forEach((a, i) => help.append(i ? " or " : "", el("b", "", a.address), ` (${a.name})`));
          help.append(", with this port, user and password. Give this PC a fixed address. If Windows asks, allow access on private networks.");
          if (op.boards !== null) help.append(` Boards connected now: ${op.boards}.`);
        } else help.append("The same broker as the board's. The board and this PC can each use Ethernet or Wi-Fi, as long as both reach the broker.");
      };
      mode.onchange = fill;
      fill();
      actions(form, done, "Connect", () => ({
        mode: mode.value,
        device: device.value,
        url: url.value.trim(),
        port: Number(port.value) || 1883,
        username: user.value,
        password: pass.value,
      }));
    });
    if (!result) return;
    if (result.mode !== "broker") result.url = op.url;
    await api("operator", result);
    location.reload();
  }
});
