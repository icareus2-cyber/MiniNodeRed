// ── What the CPU has inside: MQTT, ESP-NOW, Bluetooth … as checkboxes on it ────
// These are not parts you wire: they are in the chip. Ticked = this board uses it
// (flow.uses), and its boxes come into the program by themselves, as a part's do
// (peripherals.js autoBoxes()); click the name to see them, or for one more. So the NODES
// list need not offer them. A flow whose program has such boxes shows it ticked.
const CHIP_USES = [
  { id: "mqtt", label: "MQTT", needs: "wifi", says: "Messages through a broker, over WiFi: to boards, phones and PCs anywhere.", boxes: [["in", "MQTT in", "mqtt-in", "mqtt"], ["out", "MQTT out", "mqtt-out", "mqtt"]], device: true },
  { id: "espnow", label: "ESP-NOW", needs: "espnow", says: "Straight to other ESP32 boards nearby: no router, no broker. Give both boards the same topic and channel.", boxes: [["in", "ESP-NOW in", "mqtt-in", "espnow"], ["out", "ESP-NOW out", "mqtt-out", "espnow"]] },
  { id: "ble", label: "Bluetooth", needs: "bluetooth", says: "To another board nearby, by Bluetooth. (For a phone: PARTS → Phone by Bluetooth.)", boxes: [["in", "BLE in", "ble-in"], ["out", "BLE out", "ble-out"]] },
  { id: "web", label: "Web page", needs: "webserver", says: "The board shows a page of its own on your WiFi: open its address in any browser.", boxes: [["in", "Web in (from the page)", "web-in"], ["out", "Web out (to the page)", "web-out"], ["", "Web page (what it looks like)", "web-page"]] },
  { id: "local", label: "Own broker", needs: "localbroker", says: "This board is the MQTT broker itself: others on your WiFi connect to it, and no other broker is needed.", boxes: [["in", "Local MQTT in", "mqtt-in", "local"], ["out", "Local MQTT out", "mqtt-out", "local"]] },
  { id: "hotspot", label: "Hotspot", needs: "hotspot", says: "The board makes a WiFi network of its own, for phones and boards where there is no router.", boxes: [["", "Hotspot (its name and password)", "hotspot"]] },
  { id: "screen", label: "Screen", needs: "display", says: "The screen on the board itself: shows what it gets, a line for each box.", boxes: [["out", "Display", "display"]] },
  // Not inside the chip but over wires: a part of the board (PARTS → PORTS), one card.
  { id: "i2c", label: "Another board", needs: "gpio", part: true, says: "Another board, wired to this one: SDA to SDA, SCL to SCL, GND to GND. They send each other values over I2C. One of the two is the controller, the other the peripheral, with the same address.", boxes: [["in", "I2C in", "mqtt-in", "i2c"], ["out", "I2C out", "mqtt-out", "i2c"]] },
];
const I2C_LINK = CHIP_USES.find((u) => u.id === "i2c");
// Which of them a node belongs to, or null.
const chipUseOf = (n) =>
  CHIP_USES.find((u) => u.boxes.some(([, , type, protocol]) => type === n.type && (!protocol || (n.config?.protocol || "mqtt") === protocol))) || null;
// The ones in use: ticked, or with boxes in the program.
const chipUsesOf = (doc, nodes = doc.nodes) =>
  CHIP_USES.filter((u) => (doc.uses || []).includes(u.id) || nodes.some((n) => chipUseOf(n) === u)).map((u) => u.id);
if (typeof module !== "undefined") module.exports = { CHIP_USES, I2C_LINK, chipUseOf, chipUsesOf };

// Their buttons (the same as in the NODES list before), kept out of sight: a click on one
// adds that box (app.js buildPalette()).
const usePalette = typeof document === "undefined" ? null : document.createElement("div");
const useButton = (type, protocol) => usePalette.querySelector(`[data-type="${type}"]${protocol ? `[data-preset="${protocol}"]` : ""}`);
// Boxes of the phone's own web page (phonecontrol.js) belong to the phone.
function useNodes(u) {
  const phone = new Set(Object.values(phoneLogicNodes()).filter(Boolean));
  return chipFlow().nodes.filter((n) => chipUseOf(n) === u && !phone.has(n));
}
const usesNow = () => CHIP_USES.filter((u) => (flow.uses || []).includes(u.id) || useNodes(u).length);
const usesHere = (board) => CHIP_USES.filter((u) => !u.part && (!board || board.features?.includes(u.needs) || useNodes(u).length));
function setUse(u, on) {
  remember(on ? `use ${u.label}` : `stop using ${u.label}`);
  const rest = (flow.uses || []).filter((x) => x !== u.id);
  flow.uses = on ? [...rest, u.id] : rest;
  if (!flow.uses.length) delete flow.uses;
  if (!on) {
    const gone = new Set(useNodes(u).map((n) => n.id));
    const hubs = flow.edges.filter((e) => gone.has(e.from) || gone.has(e.to)).map((e) => flow.nodes.find((n) => n.id === (gone.has(e.from) ? e.to : e.from)));
    flow.nodes = flow.nodes.filter((n) => !gone.has(n.id));
    flow.edges = flow.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    autoCodeTemplate(...hubs);
    changed();
    selectedPart = selected = null;
    render();
    panel(false);
    return toast(gone.size ? `${u.label} off: its ${gone.size} box${gone.size > 1 ? "es" : ""} left the program too. Undo brings all back.` : `${u.label} off.`);
  }
  changed();
  useDevice(u);
  autoBoxes();
  selectPart("use:" + u.id);
}
// MQTT and the web page need WiFi, and MQTT its own tick, in the Device panel.
function useDevice(u) {
  const tick = (id) => {
    if ($(id).checked) return;
    $(id).checked = true;
    $(id).dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (u.id === "mqtt" || u.id === "web" || u.id === "local") tick("netOn");
  if (u.id === "mqtt") tick("mqttOn");
}
// ── Another board over I2C, as a part ──
const linkOnBoard = () => usesNow().includes(I2C_LINK);
// Its two pins (of its boxes, else the board's usual I2C pins).
function linkPins() {
  const c = useNodes(I2C_LINK)[0]?.config || periBoard()?.i2c || { sda: 21, scl: 22 };
  return [["sda", "SDA pin"], ["scl", "SCL pin"]].map(([key, label]) => ({ key, label, pin: Number(c[key]), use: "out", shared: "i2c" }));
}
function linkPart() {
  const b = el("button", "palette-node");
  b.style.cssText = "--color:#5d7681;--tint:#5d76811f";
  b.title = I2C_LINK.says;
  const icon = el("span", "node-icon");
  icon.append(partPic("board"));
  b.append(icon, el("b", "", "Another board (I2C)"), el("span", "", "+"));
  b.onclick = () => (linkOnBoard() ? selectPart("use:i2c") : setUse(I2C_LINK, true));
  return b;
}
// The wiring and role in its Properties: the same for its boxes, both ways.
function linkFields(area) {
  const mine = useNodes(I2C_LINK);
  if (!mine.length) return;
  area.append(el("div", "group-label", "WIRING"));
  const set = (key, v) => {
    remember("change the I2C link");
    for (const n of useNodes(I2C_LINK)) n.config[key] = v;
    changed();
    render();
    showUse("i2c");
  };
  for (const [key, text] of [["sda", "SDA pin"], ["scl", "SCL pin"], ["address", "I2C address (8–119)"]]) {
    const label = el("label", "", text);
    const input = Object.assign(el("input"), { type: "number", value: mine[0].config[key], min: key === "address" ? 8 : 0, max: key === "address" ? 119 : 54 });
    input.onchange = () => {
      const v = Number(input.value);
      if (!Number.isInteger(v) || v < Number(input.min) || v > Number(input.max)) return (input.value = mine[0].config[key]);
      set(key, v);
    };
    label.append(input);
    area.append(label);
  }
  const label = el("label", "", "This board is the");
  const role = el("select");
  role.append(new Option("controller (it asks and writes)", "controller"), new Option("peripheral (it answers)", "peripheral"));
  role.value = mine[0].config.i2cRole || "controller";
  role.onchange = () => set("i2cRole", role.value);
  label.append(role);
  area.append(label);
}
// The checkboxes, on the CPU.
function chipUsesBlock(board) {
  const here = usesHere(board);
  if (!here.length) return null;
  const now = usesNow();
  const block = periEl("div", "cpu-uses");
  block.append(periEl("span", "cpu-builtin-label", "INSIDE THE CHIP · TICK TO USE"));
  block.onpointerdown = (e) => e.stopPropagation(); // not a drag of the CPU
  for (const u of here) {
    const row = periEl("div", "cpu-use");
    const box = periEl("input");
    box.type = "checkbox";
    box.checked = now.includes(u);
    box.dataset.use = u.id;
    box.title = u.says;
    box.setAttribute("aria-label", u.label);
    box.onchange = () => setUse(u, box.checked);
    const name = periEl("button", selectedPart === "use:" + u.id ? "selected" : "", u.label);
    name.title = box.checked ? `${u.says} Click for its boxes.` : `${u.says} Click to use it.`;
    name.onclick = () => (box.checked ? selectPart("use:" + u.id) : setUse(u, true));
    row.append(box, name);
    block.append(row);
  }
  return block;
}
// Its Properties: what it is, its boxes in the program, and buttons for more.
function showUse(id) {
  const u = CHIP_USES.find((x) => x.id === id);
  if (!u) return panel(false);
  panel(true);
  const area = $("properties");
  area.replaceChildren();
  const kind = el("div", "node-kind");
  kind.style.cssText = "--color:#26332c;--tint:#26332c14";
  const title = el("div", "node-kind-name");
  title.append(el("strong", "", u.label));
  const text = el("div");
  text.append(title, el("div", "node-kind-id", u.part ? "PART · I2C, two wires" : "INSIDE THE CHIP"));
  const icon = el("span", "node-icon", "▣");
  if (u.part) icon.replaceChildren(partPic("board"));
  kind.append(icon, text);
  const says = el("div", "node-says");
  says.append(el("p", "", u.says));
  area.append(kind, says);
  if (u.part) linkFields(area);
  area.append(el("div", "group-label", "BOXES IN THE CPU PROGRAM"));
  const mine = useNodes(u);
  for (const n of mine) {
    const b = el("button", "use-box", `${n.name} · ${nodeTitle(n)}`);
    b.title = "Show it in the program, with its settings";
    b.onclick = () => {
      if (!onTab(n)) currentTab = tabOf(n);
      selectNodes([n.id], n.id);
    };
    area.append(b);
  }
  if (!mine.length) area.append(el("p", "muted", "None in the program: add them here."));
  for (const [, label, type, protocol] of u.boxes) {
    if (type === "hotspot" && mine.length) continue; // one is enough
    const from = useButton(type, protocol);
    const b = el("button", "use-add", `+ ${label}`);
    b.disabled = !from || from.disabled;
    b.title = from?.title || "";
    b.onclick = () => from.click();
    area.append(b);
  }
  // What is done with a value before it goes out, or after it came in (extras.js).
  for (const n of mine) {
    for (const block of [sourcesBlock(n, () => showUse(id), n.name), extrasBlock(n, () => showUse(id), n.name)]) if (block) area.append(block);
  }
  if (u.part) {
    const gone = el("button", "full danger", "Remove part");
    gone.onclick = () => setUse(u, false);
    area.append(gone);
  }
  if (u.device) {
    const d = el("button", "use-add", "Broker and WiFi: Device panel");
    d.onclick = () => panel(false);
    area.append(d);
  }
}
// For autoBoxes(): the boxes of what is ticked and has none yet.
// → [{ dir: "in" | "out", type, label, config }]
const usesPending = () =>
  usesNow()
    .filter((u) => !useNodes(u).length)
    .flatMap((u) =>
      u.boxes.map(([dir, , type, protocol]) => {
        const config = protocol ? { protocol } : {};
        if (protocol === "i2c") Object.assign(config, periBoard()?.i2c); // the board's usual pins
        return { dir, type, label: isRadioType(type) ? radioTitle({ type, config }) : catalog[type].label, config };
      }),
    );
