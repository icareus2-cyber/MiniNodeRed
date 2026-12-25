// ── Test board: is there WiFi and an MQTT broker for a program that uses MQTT? ──
// Checked by itself while such a program is on screen (real boards): the header says so in
// a few words, and a box names what is missing, with buttons that put it right. A program
// without MQTT, or a simulated one, needs neither.
const mqttSeen = { key: "", at: 0, needs: null, closed: "", busy: false, form: false };
const mqEl = (tag, text = "", props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
const PUBLIC_MQTT = "test.mosquitto.org";

const mqttSides = () => (pairMode === "real" ? shown().filter((s) => paneOf(s)?.paneUsesMqtt?.()) : []);
const mqttBad = () => (mqttSeen.needs || []).filter((n) => n.ok === false);
// New network settings for both boards, kept for the editor too. from: the side that has
// them already.
function netShare(values, from = "") {
  try {
    const saved = JSON.parse(localStorage.getItem("microflow.settings") || "{}");
    const { ssid, password, ...kept } = values; // the WiFi login is kept by the server
    localStorage.setItem("microflow.settings", JSON.stringify({ ...saved, ...kept }));
  } catch {}
  for (const side of shown()) if (side !== from) paneOf(side)?.paneNetSet?.(values);
}
window.netShare = netShare;

async function mqttLook(force = false) {
  const sides = mqttSides();
  if (!sides.length) {
    mqttSeen.key = "";
    mqttSeen.needs = null;
    return mqttDraw();
  }
  const pane = paneOf(sides[0]);
  const key = JSON.stringify([sides.map((s) => pair[s]), pane.paneMqttKey()]);
  // Again after a minute; sooner while something is missing, so that it turns green by itself.
  const old = Date.now() - mqttSeen.at > (mqttBad().length ? 15000 : 60000);
  if (mqttSeen.busy || (!force && key === mqttSeen.key && !old)) return;
  mqttSeen.busy = true;
  try {
    if (key !== mqttSeen.key) mqttSeen.needs = null;
    mqttSeen.key = key;
    mqttDraw();
    mqttSeen.needs = await pane.paneMqttNeeds();
    if (mqttSeen.needs.some((n) => n.id === "broker" && n.ok === false)) mqttSeen.pc = await api("broker/pc").catch(() => null);
  } catch {
    mqttSeen.needs = null;
  } finally {
    mqttSeen.at = Date.now();
    mqttSeen.busy = false;
    mqttDraw();
  }
}
// In a few words, for the header.
function mqttWords(needs) {
  if (!needs) return { kind: "", text: "📡 MQTT: checking…" };
  const bad = needs.filter((n) => n.ok === false);
  if (bad.some((n) => n.id === "wifi")) return { kind: "bad", text: "📡 No WiFi: MQTT cannot be tested" };
  if (bad.length) return { kind: "bad", text: "📡 No MQTT broker: MQTT cannot be tested" };
  if (needs.some((n) => n.ok === null)) return { kind: "", text: "📡 MQTT: log in to check the broker" };
  return { kind: "good", text: `📡 ✓ Broker works${needs[1]?.host ? `: ${needs[1].host}` : ""}` };
}
let mqttDrawn = "";
function mqttDraw() {
  const { needs, key, closed, pc, form } = mqttSeen;
  const bad = mqttBad();
  const chip = by("mqttState");
  chip.hidden = !key;
  const words = mqttWords(needs);
  chip.className = words.kind;
  chip.textContent = words.text;
  chip.title = needs ? needs.map((n) => `${n.ok ? "✓" : n.ok === null ? "–" : "✗"} ${n.text}`).join("\n") + "\nClick to check again" : "";
  const box = by("mqttBox");
  if (!bad.length) mqttSeen.closed = "";
  const what = JSON.stringify([needs, pc, form, key]);
  box.hidden = !key || !bad.length || closed === JSON.stringify(bad.map((n) => n.id));
  // Not drawn again while nothing changed: someone may be typing the WiFi name.
  if (box.hidden || what === mqttDrawn) return;
  mqttDrawn = what;
  const act = (label, run, title = "") => {
    const b = mqEl("button", label, { title });
    b.onclick = async () => {
      b.disabled = true;
      try {
        await run();
      } catch (e) {
        say.textContent = "⚠ " + (e.detail || e.message);
      }
      b.disabled = false;
    };
    return b;
  };
  const say = mqEl("p", "", { className: "say" });
  const rows = needs.map((n) => mqEl("p", `${n.ok ? "✓" : n.ok === null ? "–" : "✗"} ${n.text}`, { className: n.ok ? "ok" : n.ok === null ? "" : "bad" }));
  const go = mqEl("div", "", { className: "do" });
  if (bad.some((n) => n.id === "wifi")) {
    const name = mqEl("input", "", { placeholder: "WiFi name (2.4 GHz)", autocomplete: "off" });
    const word = mqEl("input", "", { type: "password", placeholder: "WiFi password", autocomplete: "new-password" });
    name.setAttribute("aria-label", "WiFi name");
    word.setAttribute("aria-label", "WiFi password");
    if (/No WiFi network/.test(bad[0].text))
      go.append(
        name,
        word,
        act("Save WiFi", async () => {
          if (!name.value.trim()) throw Error("Type the name of the WiFi network.");
          const wifi = { ssid: name.value.trim(), password: word.value };
          await api("settings", wifi, "PUT");
          netShare(wifi);
          await mqttChanged("WiFi is set.");
        }),
      );
    else go.append(act("✎ Open the Device panel", () => by("back").click(), "Back to the editor: put it right in the Device panel"));
  }
  const setBroker = (host, url) => netShare({ host, mqttPort: "1883", brokerUrl: url });
  if (bad.some((n) => n.id === "broker")) {
    const on = needs.find((n) => n.id === "broker").host;
    if (pc?.lan && (pc.may || pc.running) && !(pc.running && on === pc.lan))
      go.append(
        act(
          pc.running ? `Use the broker of the Microflow PC (${pc.lan})` : `▶ Start a broker on the Microflow PC (${pc.lan})`,
          async () => {
            if (!pc.running) await api("broker/pc", { on: true });
            setBroker(pc.lan, "mqtt://127.0.0.1:1883");
            await mqttChanged(`The broker of the Microflow PC (${pc.lan}) is used.`);
          },
          "Private, and works without internet. The boards must be on the same network as that PC. Windows may ask there whether Node.js may use the network: allow it on private networks",
        ),
      );
    if (on !== PUBLIC_MQTT)
      go.append(
        act(
          `Use the public broker (${PUBLIC_MQTT})`,
          async () => {
            setBroker(PUBLIC_MQTT, `mqtt://${PUBLIC_MQTT}:1883`);
            await mqttChanged(`The public broker ${PUBLIC_MQTT} is used.`);
          },
          "On the internet, for tests only: anyone can read the messages",
        ),
      );
  }
  // Not an admin: say why the button to start the PC's own broker is not here.
  if (bad.some((n) => n.id === "broker") && pc && !pc.may && !pc.running)
    rows.push(mqEl("p", "The Microflow PC has a broker of its own, but it is not running, and your account may not start it: log in once with an admin account and start it here. After that every account can use it."));
  go.append(act("↻ Check again", () => mqttLook(true)));
  const shut = mqEl("button", "✕", { title: "Close. The header keeps saying it" });
  shut.onclick = () => {
    mqttSeen.closed = JSON.stringify(bad.map((n) => n.id));
    mqttDraw();
  };
  const head = mqEl("div", "", { className: "auto-head" });
  const noWifi = bad.some((n) => n.id === "wifi"),
    noBroker = bad.some((n) => n.id === "broker");
  head.append(mqEl("strong", `📡 This program uses MQTT. Without ${noWifi && noBroker ? "WiFi and an MQTT broker" : noWifi ? "WiFi" : "an MQTT broker"} it cannot be tested.`), shut);
  box.replaceChildren(head, ...rows, go, say);
}
// The network and the broker are built into the program.
async function mqttChanged(text) {
  await mqttLook(true);
  note(`${text} It is built into the program: press ↥ Upload again${shown().length > 1 ? " for each board" : ""}.`);
}
by("mqttState").onclick = () => {
  mqttSeen.closed = "";
  mqttLook(true);
};
setInterval(() => !document.hidden && mqttLook(), 1500);
// Before a test (pairpage.js): each board that uses MQTT must say itself that it has WiFi
// and its broker; that is the proof. Throws what is missing.
async function mqttProof(sides, view) {
  for (const side of sides) {
    const w = await frames[side];
    if (!w.paneUsesMqtt()) continue;
    view.say("Checking WiFi and the MQTT broker…");
    const why = await w.paneReady(20000, () => autoStop);
    if (!why || autoStop) continue;
    mqttSeen.closed = "";
    await mqttLook(true);
    const wifi = /^no WiFi/.test(why);
    const theBroker = mqttSeen.needs?.find((n) => n.id === "broker");
    throw Error(
      `Not tested: this program uses MQTT, and ${shown().length > 1 ? `Board ${side}` : "the board"} has ${why}. ` +
        (wifi
          ? "Check the WiFi name and password (the boards need 2.4 GHz), and upload again."
          : theBroker?.ok
            ? `The broker ${theBroker.host} itself works, so the board has another address (upload again) or cannot reach it${theBroker.pc ? ": it must be on the same network as the Microflow PC, and Windows Firewall there must let Node.js through (port 1883)" : ""}.`
            : "Choose a broker that works (box above), and upload again."),
    );
  }
}
if (typeof module !== "undefined") module.exports = { mqttWords };
