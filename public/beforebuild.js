// ── Before a program is compiled or uploaded: is everything there that it needs? ──
// What is missing is asked in one window, each with the field or button that puts it
// right: the WiFi network, the MQTT broker (chosen once by you, not guessed), and outputs
// that nothing is wired to. Nothing missing: no window. "Go on as it is" stays possible.
const WEB_TYPES = ["web-in", "web-out", "web-page"];
const mqttNode = (n) => n.type === "pwa" || (/^mqtt-(in|out)$/.test(n.type) && (n.config?.protocol || "mqtt") === "mqtt" && !n.config?.broker);
// → { wifi, broker }: does the program need them?
function networkNeeds(nodes) {
  const has = (f) => nodes.some(f);
  const messages = has(mqttNode);
  // (a hotspot of the board's own is network enough for its web page)
  const own = has((n) => n.type === "hotspot" && n.config?.mode !== "apsta");
  const web = has((n) => WEB_TYPES.includes(n.type) || (n.type === "camera" && !has((m) => m.type === "usb-out")) || (/^mqtt-/.test(n.type) && (n.config?.protocol === "local" || n.config?.broker)));
  return { wifi: messages || (web && !own), broker: messages };
}
// Outputs that get nothing, and what could go there. dir(n): "in" | "out" | "".
function looseOutputs(nodes, edges, dir) {
  const ins = nodes.filter((n) => !n.extra && dir(n) === "in");
  return nodes
    .filter((n) => !n.extra && dir(n) === "out" && !edges.some((e) => e.to === n.id) && !(n.type === "display" && n.config?.initial))
    .map((n) => ({ node: n, from: ins }))
    .filter((x) => x.from.length);
}
if (typeof module !== "undefined") module.exports = { networkNeeds, looseOutputs };

const BROKER_CHOSEN = "microflow.brokerChosen"; // the Broker URL you chose or agreed to
const brokerChosen = () => {
  try {
    return localStorage.getItem(BROKER_CHOSEN) === $("brokerUrl").value.trim();
  } catch {
    return true;
  }
};
const rememberBroker = () => {
  try {
    localStorage.setItem(BROKER_CHOSEN, $("brokerUrl").value.trim());
  } catch {}
};
if (typeof document !== "undefined") {
  $("brokerUrl").addEventListener("change", rememberBroker);
  $("brokerPick")?.addEventListener("change", () => setTimeout(rememberBroker));
}
// What is missing now: [{ id, text, … }].
async function buildGaps() {
  const nodes = chipFlow().nodes;
  const gaps = [];
  if (periBoard()?.linux) return gaps;
  const need = networkNeeds(nodes);
  const s = settings();
  if (need.wifi && wifiMissing(s)) gaps.push({ id: "wifi", text: wifiMissing(s), off: s.usbTest || s.network === false });
  if (need.broker) {
    if (!brokerChosen()) gaps.push({ id: "broker", text: "You have not chosen an MQTT broker yet. It passes the messages on; the board and what listens to it use the same one." });
    else {
      const b = (await mqttNeeds()).find((x) => x.id === "broker"); // mqttready.js
      if (b?.ok === false) gaps.push({ id: "broker", text: b.text });
    }
  }
  for (const { node, from } of looseOutputs(nodes, flow.edges, boxDir).filter((x) => !leftLoose.has(x.node.id))) gaps.push({ id: "wire", node, from, text: `${nodeTitle(node)} (${node.name}) gets nothing: it will do nothing.` });
  return gaps;
}
// → true: go on. what: "Compile" or "Upload".
async function readyToBuild(what) {
  if (screenShowsInputs()) await saveFlow(); // the board's own screen needs no wires by hand (chipuses.js)
  const first = await buildGaps();
  if (!first.length) return true;
  return new Promise((done) => {
    const area = el("div", "before-build");
    let answer = false;
    const finish = (yes) => {
      answer = yes;
      $("modal").close();
    };
    const say = el("p", "before-build-wait muted");
    const draw = (gaps) => {
      area.replaceChildren(el("p", "", gaps.length === 1 ? "One thing is missing for this program:" : `${gaps.length} things are missing for this program:`));
      for (const g of gaps) area.append(gapRow(g));
      const go = el("button", "primary", `✓ ${what}`);
      go.onclick = attempt(async () => {
        go.disabled = true;
        say.textContent = "Checking…";
        try {
          for (const g of gaps) await g.save?.();
          const left = await buildGaps();
          if (!left.length) return finish(true);
          draw(left);
        } finally {
          go.disabled = false;
          say.textContent = "";
        }
      });
      const anyway = el("button", "", "Go on as it is");
      anyway.title = "Without what is missing: the program is built, but that part does not work on the board";
      anyway.onclick = () => finish(true);
      const no = el("button", "", "Cancel");
      no.onclick = () => finish(false);
      const row = el("div", "before-build-buttons");
      row.append(go, anyway, no);
      area.append(row, say);
    };
    draw(first);
    $("modal").addEventListener("close", () => done(answer), { once: true });
    modal(`Before ${what === "Upload" ? "uploading" : "compiling"}`, area);
  });
}
function gapRow(g) {
  const box = el("div", "before-build-gap");
  box.dataset.gap = g.id;
  box.append(el("b", "", { wifi: "WiFi", broker: "MQTT broker", wire: "Connection" }[g.id]), el("p", "", g.text));
  const field = (text, input) => {
    const l = el("label", "", text);
    l.append(input);
    return l;
  };
  const put = (id, value) => {
    $(id).value = value;
    $(id).dispatchEvent(new Event("input", { bubbles: true }));
    $(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (g.id === "wifi") {
    const name = Object.assign(el("input"), { value: $("ssid").value, placeholder: "Your WiFi name (2.4 GHz)", autocomplete: "off" });
    const pass = Object.assign(el("input"), { type: "password", value: $("password").value, autocomplete: "new-password" });
    const two = el("div", "two");
    two.append(field("Network name", name), field("Password", pass));
    box.append(two);
    g.save = () => {
      if ($("usbTest").checked) $("usbTest").click();
      if (!$("netOn").checked) $("netOn").click();
      if (name.value.trim() !== $("ssid").value) put("ssid", name.value.trim());
      if (pass.value !== $("password").value) put("password", pass.value);
    };
  }
  if (g.id === "broker") {
    const pick = el("select");
    for (const o of $("brokerPick").options) pick.append(new Option(o.text, o.value));
    pick.value = $("brokerPick").value;
    const url = Object.assign(el("input", "mono"), { value: $("brokerUrl").value, placeholder: "mqtt://192.168.1.10:1883" });
    const own = field("Broker URL", url);
    const note = el("p", "muted");
    const show = () => {
      own.hidden = pick.value !== "custom";
      note.textContent = pick.value === "local" ? "Only on your own network. Microflow must be running on that PC." : pick.value === "custom" ? "A login goes in the Device panel." : "Free and public: anyone who knows the topic can see what you send, pictures too.";
    };
    pick.onchange = show;
    show();
    box.append(field("Broker", pick), own, note);
    g.save = async () => {
      if (!$("netOn").checked) $("netOn").click();
      if (!$("mqttOn").checked) $("mqttOn").click();
      if (pick.value === "custom") {
        if (url.value.trim() !== $("brokerUrl").value) put("brokerUrl", url.value.trim());
      } else if (pick.value !== $("brokerPick").value) {
        $("brokerPick").value = pick.value;
        $("brokerPick").dispatchEvent(new Event("change", { bubbles: true }));
      }
      // This PC: its network address for the board is looked up first (brokerpick.js).
      for (let k = 0; k < 20 && pick.value === "local" && !$("host").value.trim(); k++) await new Promise((ok) => setTimeout(ok, 150));
      rememberBroker();
    };
  }
  if (g.id === "wire") {
    const pick = el("select");
    for (const n of g.from) pick.append(new Option(`${nodeTitle(n)} (${n.name})`, n.id));
    pick.append(new Option("Nothing (leave it)", ""));
    box.append(field(`What goes to ${nodeTitle(g.node)}?`, pick));
    g.save = () => {
      const from = flow.nodes.find((n) => n.id === pick.value);
      const to = flow.nodes.find((n) => n.id === g.node.id);
      if (from && to) (connectNodes(from, to), render());
      else if (to) leftLoose.add(to.id);
    };
  }
  return box;
}
// In 🧪 Upload & Test: the same question on a card, before anything is built. → true: go on.
function looseAsked(box, again) {
  const loose = looseOutputs(chipFlow().nodes, flow.edges, boxDir).filter((x) => !leftLoose.has(x.node.id));
  if (!loose.length) return true;
  const card = el("div", "misfit");
  card.setAttribute("role", "alert");
  card.append(el("strong", "", "Not uploaded yet: a wire is missing"));
  for (const { node, from } of loose) card.append(el("p", "", `Nothing goes to ${nodeTitle(node)} (${node.name}), so it would do nothing. In ✎ Edit, drag a wire to it, such as from ${nodeTitle(from[0])} (${from[0].name}).`));
  const edit = el("button", "primary", "✎ Edit");
  edit.onclick = () => window.parent.document.getElementById("edit" + PANE)?.click();
  const go = el("button", "", "Upload as it is");
  go.onclick = () => {
    for (const x of loose) leftLoose.add(x.node.id);
    box.replaceChildren();
    again();
  };
  card.append(edit, go);
  box.replaceChildren(card);
  return false;
}
const leftLoose = new Set(); // outputs you chose to leave without a wire
