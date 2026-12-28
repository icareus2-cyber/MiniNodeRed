// ── What the CPU has inside: MQTT, ESP-NOW, Bluetooth … as checkboxes on it ────
// These are not parts you wire: they are in the chip. Ticked = this board uses it
// (flow.uses), and its boxes come into the program by themselves, as a part's do
// (peripherals.js autoBoxes()); click the name to see them, or for one more. So the NODES
// list need not offer them. A flow whose program has such boxes shows it ticked.
const CHIP_USES = [
  { id: "mqtt", label: "MQTT", needs: "wifi", says: "Messages through a broker, over WiFi: to boards, phones and PCs anywhere.", boxes: [["in", "MQTT in", "mqtt-in", "mqtt"], ["out", "MQTT out", "mqtt-out", "mqtt"]], device: true },
  { id: "espnow", label: "ESP-NOW", needs: "espnow", says: "Straight to other ESP32 boards nearby: no router, no broker. Give both boards the same topic and channel.", boxes: [["in", "ESP-NOW in", "mqtt-in", "espnow"], ["out", "ESP-NOW out", "mqtt-out", "espnow"]] },
  { id: "ble", label: "Bluetooth", needs: "bluetooth", says: "To another board nearby, by Bluetooth. (For a phone: ＋ Add part → Phone by Bluetooth.)", boxes: [["in", "BLE in", "ble-in"], ["out", "BLE out", "ble-out"]] },
  { id: "web", label: "Web page", needs: "webserver", says: "The board shows a page of its own on your WiFi: open its address in any browser.", boxes: [["in", "Web in (from the page)", "web-in"], ["out", "Web out (to the page)", "web-out"], ["", "Web page (what it looks like)", "web-page"]] },
  { id: "local", label: "Own broker", needs: "localbroker", says: "This board is the MQTT broker itself: others on your WiFi connect to it, and no other broker is needed.", boxes: [["in", "Local MQTT in", "mqtt-in", "local"], ["out", "Local MQTT out", "mqtt-out", "local"]] },
  { id: "hotspot", label: "Hotspot", needs: "hotspot", says: "The board makes a WiFi network of its own, for phones and boards where there is no router.", boxes: [["", "Hotspot (its name and password)", "hotspot"]] },
  { id: "screen", label: "Screen", needs: "display", says: "The screen on the board itself: shows what it gets, a line for each box.", boxes: [["out", "Display", "display"]] },
  // Not inside the chip but over wires: a part of the board (PARTS → PORTS), one card.
  { id: "i2c", label: "Another board", needs: "gpio", part: true, says: "Another board, wired to this one: SDA to SDA, SCL to SCL, GND to GND. They send each other values over I2C. One of the two is the controller, the other the peripheral, with the same address.", boxes: [["in", "I2C in", "mqtt-in", "i2c"], ["out", "I2C out", "mqtt-out", "i2c"]], pic: "board", where: "I2C, two wires" },
  // One terminal, both ways: what you type comes in, what the board says goes out.
  { id: "terminal", label: "Terminal", needs: "gpio", part: true, says: "The terminal on your PC, over the USB cable. In: type the command word and a text, such as “say hello”, and hello comes into the program. Out: every value sent here shows as a line in the terminal.", boxes: [["in", "Terminal in (one more command word)", "terminal"], ["out", "Terminal out", "terminal-out"]], pic: "terminal", where: "on the PC, over USB" },
];
const TERMINAL = CHIP_USES.find((u) => u.id === "terminal");
const I2C_LINK = CHIP_USES.find((u) => u.id === "i2c");
// Which of them a node belongs to, or null.
const chipUseOf = (n) =>
  CHIP_USES.find((u) => u.boxes.some(([, , type, protocol]) => type === n.type && (!protocol || (n.config?.protocol || "mqtt") === protocol))) || null;
// The ones in use: ticked, or with boxes in the program.
const chipUsesOf = (doc, nodes = doc.nodes) =>
  CHIP_USES.filter((u) => (doc.uses || []).includes(u.id) || nodes.some((n) => chipUseOf(n) === u)).map((u) => u.id);
if (typeof module !== "undefined") module.exports = { screenPlan, CHIP_USES, I2C_LINK, TERMINAL, chipUseOf, chipUsesOf };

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
// ── The board's own screen needs no wires drawn by hand ──
// Ticked, it shows what comes into the program: one input in its box, and with more inputs
// a line for each, with its name. A Display box you wired yourself, or that has a text of its
// own at boot, stays as it is. Called when boxes come, and before a build or 🧪 Upload & Test.
// → how many inputs it shows now.
// A display whose only wire brings messages (MQTT, Bluetooth, the terminal …, not a pin's
// value) shows them one under the other, the newest on top. For new boxes only.
function rollMessages(n) {
  const from = flow.edges.filter((e) => e.to === n.id).map((e) => flow.nodes.find((m) => m.id === e.from));
  if (from.length !== 1 || !from[0] || (n.config.lines || "replace") !== "replace" || n.config.label || n.type === "debug") return;
  if (["mqtt-in", "ble-in", "web-in", "terminal", "usb-in", "voice-in"].includes(from[0].type) || (from[0].type === "pin-in" && from[0].config.signal === "rx")) n.config.lines = "down";
}
const SCREEN_ROWS = 7;
// Pure: which input goes to which box. boxes: Display boxes; ins: inputs, both in order.
function screenPlan(boxes, ins, edges) {
  const wired = (b) => edges.some((e) => e.to === b.id);
  const free = boxes.filter((b) => !wired(b) && !b.config?.initial);
  if (!free.length || !ins.length) return [];
  const seen = (i) => boxes.some((b) => edges.some((e) => e.from === i.id && e.to === b.id));
  const left = ins.filter((i) => !seen(i));
  // A screen that shows nothing yet gets a line for every input; else only its free boxes.
  const all = boxes.every((b) => !wired(b));
  const list = left.length ? left : ins;
  return list.slice(0, all ? Math.max(free.length, SCREEN_ROWS) : free.length).map((from, k) => ({ from, box: free[k] || null }));
}
function screenShowsInputs() {
  const u = CHIP_USES.find((x) => x.id === "screen");
  const board = periBoard();
  if (board?.linux || !board?.features?.includes("display")) return 0;
  const phone = ownBoxes();
  const boxes = useNodes(u);
  const ins = chipFlow().nodes.filter((n) => !n.extra && !phone.has(n) && n.type !== "camera" && boxDir(n) === "in");
  const ends = new Map(ins.map((n) => [extraEnd(n).id, n]));
  const plan = screenPlan(boxes, [...ends].map(([id, n]) => ({ id, n })), flow.edges);
  if (!plan.length) return 0;
  const rows = new Set(boxes.map((b) => Number(b.config.row) || 0));
  const placed = [];
  asOneStep(() => {
    for (const { from, box } of plan) {
      let to = box;
      if (!to) {
        const row = Array.from({ length: SCREEN_ROWS }, (_, k) => k).find((k) => !rows.has(k));
        if (row === undefined || chipFlow().nodes.length >= 64) break;
        rows.add(row);
        const first = plan[0].box;
        to = { ...structuredClone(first), id: newNodeId(), y: Math.min(750, first.y + row * 100), config: { ...structuredClone(first.config), row, label: "", lines: "replace" } };
        delete to.name;
        to.name = autoName(to);
        flow.nodes.push(to);
      }
      if (plan.length > 1 && !to.config.label) to.config.label = `${nodeTitle(from.n).slice(0, 13)}: `;
      flow.edges.push({ from: from.id, to: to.id });
      if (plan.length === 1) rollMessages(to);
      placed.push([from.n, to]);
    }
  });
  changed();
  render(); // their real sizes
  // Beside its input and in the clear: a wire behind another box looks like that box's.
  for (const [from, to] of placed) {
    const others = chipFlow().nodes.filter((m) => m !== to && onTab(m) && !placed.some(([, t], k) => t === m && k > placed.findIndex(([, x]) => x === to))).map(nodeArea);
    const was = { x: to.x, y: to.y };
    Object.assign(to, { x: Math.min(1200, from.x + 195), y: from.y });
    while (to.y < 740 && others.some((o) => areasTouch(nodeArea(to), o))) to.y += 10;
    if (to.y >= 740) Object.assign(to, was);
  }
  render();
  return plan.length;
}
function setUse(u, on) {
  remember(on ? `use ${u.label}` : `stop using ${u.label}`);
  const rest = (flow.uses || []).filter((x) => x !== u.id);
  flow.uses = on ? [...rest, u.id] : rest;
  if (!flow.uses.length) delete flow.uses;
  if (!on) {
    const gone = new Set(useNodes(u).map((n) => n.id));
    const own = gone.size;
    for (const n of flow.nodes) if (n.extra && gone.has(n.extra)) gone.add(n.id); // what was added to them
    alsoGone(flow.nodes, flow.edges, gone, staysAlone); // and what now gets nothing (nextstep.js)
    const hubs = flow.edges.filter((e) => gone.has(e.from) || gone.has(e.to)).map((e) => flow.nodes.find((n) => n.id === (gone.has(e.from) ? e.to : e.from)));
    flow.nodes = flow.nodes.filter((n) => !gone.has(n.id));
    flow.edges = flow.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    autoCodeTemplate(...hubs);
    changed();
    selectedPart = selected = null;
    render();
    panel(false);
    return toast(gone.size ? `${u.label} off: its ${own} box${own > 1 ? "es" : ""} left the program too${goneWords(gone.size - own)}. Undo brings all back.` : `${u.label} off.`);
  }
  changed();
  useDevice(u);
  autoBoxes();
  if (u.id === "screen") {
    screenShowsInputs();
    const shown = useNodes(u).filter((n) => flow.edges.some((e) => e.to === n.id)).length;
    toast(shown ? `The screen shows ${shown === 1 ? "what comes in" : `the ${shown} inputs, a line for each`}: no wires to draw.` : "The screen will show what comes in, as soon as there is an input.");
  }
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
// ── The terminal, as a part ──
const terminalOnBoard = () => usesNow().includes(TERMINAL);
function terminalPart() {
  const b = el("button", "palette-node");
  b.style.cssText = "--color:#8b9d57;--tint:#eff3df";
  b.title = TERMINAL.says;
  const icon = el("span", "node-icon");
  icon.append(partPic("terminal"));
  b.append(icon, el("b", "", "Terminal"), el("span", "", "+"));
  b.onclick = () => (terminalOnBoard() ? selectPart("use:terminal") : setUse(TERMINAL, true));
  return b;
}
// The command words, in its Properties.
function terminalFields(area) {
  const words = useNodes(TERMINAL).filter((n) => n.type === "terminal");
  if (!words.length) return;
  area.append(el("div", "group-label", "WHAT YOU TYPE"));
  for (const n of words) {
    const label = el("label", "", `Command word · ${n.name}`);
    const input = Object.assign(el("input", "mono"), { value: n.config.command, maxLength: 24, spellcheck: false });
    input.onchange = () => {
      const v = input.value.trim().toLowerCase();
      if (!/^[a-z][a-z0-9_-]*$/.test(v)) {
        input.value = n.config.command;
        return toast("A command word has letters, digits, - and _, and starts with a letter.");
      }
      remember("change the command word");
      n.config.command = v;
      changed();
      render();
      showUse("terminal");
    };
    label.append(input);
    area.append(label, el("p", "muted", `Type “${n.config.command} hello”: hello comes in.`));
  }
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
// ── Watchdog: a tick too, but a setting (flow.watchdog, seconds), without boxes ──
const WATCHDOG_TIME = 10;
const WATCHDOG_SAYS = "Restarts the board by itself when the program hangs: when loop() does not come round for this long.";
const watchdogHere = (board) => (board ? board.family === "esp32" : false) || !!flow.watchdog;
function setWatchdog(seconds) {
  remember(seconds ? (flow.watchdog ? "change the watchdog time" : "use the watchdog") : "stop using the watchdog");
  if (seconds) flow.watchdog = seconds;
  else delete flow.watchdog;
  changed();
  if (seconds) return selectPart("use:watchdog");
  if (selectedPart === "use:watchdog") {
    selectedPart = null;
    panel(false);
  }
  render();
}
function watchdogRow() {
  const row = periEl("div", "cpu-use");
  const box = Object.assign(periEl("input"), { type: "checkbox", checked: !!flow.watchdog, title: WATCHDOG_SAYS });
  box.dataset.use = "watchdog";
  box.setAttribute("aria-label", "Watchdog");
  box.onchange = () => setWatchdog(box.checked ? WATCHDOG_TIME : 0);
  const name = periEl("button", selectedPart === "use:watchdog" ? "selected" : "", flow.watchdog ? `Watchdog ${flow.watchdog} s` : "Watchdog");
  name.title = `${WATCHDOG_SAYS} Click ${flow.watchdog ? "to change the time" : "to use it"}.`;
  name.onclick = () => (flow.watchdog ? selectPart("use:watchdog") : setWatchdog(WATCHDOG_TIME));
  row.append(box, name);
  return row;
}
function showWatchdog() {
  if (!flow.watchdog) return panel(false);
  panel(true);
  const area = $("properties");
  area.replaceChildren();
  const kind = el("div", "node-kind");
  kind.style.cssText = "--color:#26332c;--tint:#26332c14";
  const title = el("div", "node-kind-name");
  title.append(el("strong", "", "Watchdog"));
  const text = el("div");
  text.append(title, el("div", "node-kind-id", "INSIDE THE CHIP"));
  kind.append(el("span", "node-icon", "⏱"), text);
  const says = el("div", "node-says");
  says.append(el("p", "", WATCHDOG_SAYS));
  const label = el("label", "", "Restart after (seconds, 5–600)");
  const input = Object.assign(el("input"), { type: "number", min: 5, max: 600, step: 1, value: flow.watchdog });
  input.onchange = () => {
    const v = Math.round(Number(input.value));
    if (!(v >= 5 && v <= 600)) {
      input.value = flow.watchdog;
      return toast("The watchdog time is 5 to 600 seconds.");
    }
    setWatchdog(v);
  };
  label.append(input);
  area.append(kind, says, label);
  area.append(el("p", "muted", "delay() in a C/C++ box does not set it off, however long: only that box waits. Logging in to the broker and updates over WiFi have time limits of their own. After such a restart the terminal says so, and onError() gets RestartedAfterCrash."));
  if (periBoard()?.family !== "esp32") area.append(el("p", "muted", `Only on ESP32 boards; ${periBoard()?.family === "esp8266" ? "an ESP8266 has a watchdog of its own, always on, of a few seconds." : "this board runs without it."}`));
}
// The checkboxes, on the CPU.
function chipUsesBlock(board) {
  const here = usesHere(board);
  if (!here.length && !watchdogHere(board)) return null;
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
    if (u.id === "screen" && box.checked && useNodes(u).length) row.append(screenSetupButton(null, true)); // screensetup.js
    block.append(row);
  }
  if (watchdogHere(board)) block.append(watchdogRow());
  return block;
}
// Its Properties: what it is, its boxes in the program, and buttons for more.
function showUse(id) {
  if (id === "watchdog") return showWatchdog();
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
  text.append(title, el("div", "node-kind-id", u.part ? `PART · ${u.where}` : "INSIDE THE CHIP"));
  const icon = el("span", "node-icon", "▣");
  if (u.part) icon.replaceChildren(partPic(u.pic));
  kind.append(icon, text);
  const says = el("div", "node-says");
  says.append(el("p", "", u.says));
  area.append(kind, says);
  if (u === I2C_LINK) linkFields(area);
  if (u === TERMINAL) terminalFields(area);
  if (u.id === "screen" && useNodes(u).length) area.append(screenSetupButton(null), ...useNodes(u).map(lineWays));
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
// (a topic of this board's own: on a public broker others use the usual ones too)
const CAMERA_TOPIC = "microflow/{{device}}/picture";
const usesPending = () => {
  const cam = chipFlow().nodes.some((n) => n.type === "camera");
  return usesNow()
    .filter((u) => !useNodes(u).length)
    .flatMap((u) =>
      u.boxes.map(([dir, , type, protocol]) => {
        const config = protocol ? { protocol } : {};
        if (cam && type === "web-out") config.name = "camera";
        if (cam && type === "mqtt-out" && protocol === "mqtt") config.topic = CAMERA_TOPIC;
        if (protocol === "i2c") Object.assign(config, periBoard()?.i2c); // the board's usual pins
        return { dir, type, label: isRadioType(type) ? radioTitle({ type, config }) : catalog[type].label, config };
      }),
    );
};
