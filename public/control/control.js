// Microflow control panel page: design panels (palette → stage → properties) and run
// them live. Widgets (widgets.js) draw themselves; this file places them, edits them,
// saves panels (/api/control-panels) and follows the board values the server streams
// (/api/control-panels/<id>/live). Using a widget posts /send: the server publishes.
/* global Widgets, Machine, makeApp, api, PhoneDesigns, PanelBoard, TwoPhones */
const $ = (id) => document.getElementById(id);
const W = Widgets;
const SNAP = 10;
// Widgets on the pins of the panel's own board (board.js); not in the operator program.
const onBoard = typeof PanelBoard === "undefined" ? null : PanelBoard;
// The two phones of a panel (phones.js); not in the operator program either.
const twoPhones = typeof TwoPhones === "undefined" ? null : TwoPhones;
const state = {
  list: [],
  panel: null, // the panel on screen (id once saved)
  saved: "", // JSON of the panel as last saved, to know when there are changes
  selected: null,
  mode: "edit",
  undo: [],
  redo: [],
  live: new Map(), // topic → { payload, time }
  history: new Map(), // "topic|field" → [[time, number], …]
  pics: new Map(), // topic → { url, time }
  pending: new Map(), // widget id → { until, from }
  source: null,
  scale: 1,
  design: { at: 0, own: null }, // ◀ ▶: 0 your own, 1… the ready-made ones
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
let toastTimer;
function toast(message, bad = false) {
  const t = $("toast");
  t.textContent = message;
  t.className = "toast" + (bad ? " bad" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), bad ? 6000 : 2600);
}
const attempt = (fn) => async (...a) => {
  try {
    return await fn(...a);
  } catch (e) {
    toast(String(e.message || e).replace(/ \((GET|POST|PUT|DELETE) \/api\/[^)]*\)$/, ""), true);
  }
};
const uid = () => "w" + Math.random().toString(36).slice(2, 9);
const dirty = () => !!state.panel && JSON.stringify(state.panel) !== state.saved;
function markDirty() {
  $("dirty").hidden = !dirty();
}
// ── Undo: snapshots of the widget list and settings ──
function remember() {
  state.undo.push(JSON.stringify(state.panel));
  if (state.undo.length > 60) state.undo.shift();
  state.redo = [];
}
function undo(back = true) {
  const from = back ? state.undo : state.redo;
  const to = back ? state.redo : state.undo;
  if (!from.length) return;
  to.push(JSON.stringify(state.panel));
  state.panel = JSON.parse(from.pop());
  if (typeof PhoneDesigns !== "undefined") {
    // Back over a turn of ◀ ▶: which design is it now?
    const look = JSON.stringify(state.panel.widgets);
    state.design.at = 1 + designsOf(state.panel).findIndex((d) => JSON.stringify(PhoneDesigns.widgetsOf(d)) === look);
    if (state.design.at) state.design.shown = JSON.stringify(lookOf(state.panel));
  }
  if (!state.panel.widgets.some((w) => w.id === state.selected)) state.selected = null;
  render();
}
// ── Panels: list, open, new, save, delete ──
async function loadList(pick) {
  state.list = await api("control-panels");
  const sel = $("panelPick");
  sel.replaceChildren(
    ...(state.list.length ? [] : [Object.assign(el("option", "", "No panels yet"), { value: "" })]),
    ...state.list.map((p) => Object.assign(el("option", "", p.name + (p.owner ? ` · ${p.owner}` : "")), { value: p.id })),
  );
  if (pick) sel.value = pick;
}
async function open(id) {
  if (dirty() && !confirm("The panel has unsaved changes. Leave them?")) {
    $("panelPick").value = state.panel?.id || "";
    return;
  }
  if (!id) return show(null);
  const p = await api("control-panels/" + encodeURIComponent(id));
  show(p);
  history.replaceState(null, "", "?panel=" + encodeURIComponent(p.id) + (state.mode === "run" ? "&run" : ""));
}
function show(panel, { keepSaved = false } = {}) {
  onBoard?.close();
  state.panel = panel;
  if (!keepSaved) state.saved = panel ? JSON.stringify(panel) : "";
  state.selected = null;
  state.undo = [];
  state.redo = [];
  state.design = panel ? designNow(panel) : { at: 0, own: null };
  state.live.clear();
  state.history.clear();
  state.pics.clear();
  state.pending.clear();
  $("panelPick").value = panel?.id || "";
  connect();
  render();
}
// The screen a panel is for: a computer (lying) or a phone held upright (standing).
const SCREENS = { wide: { w: 1280, h: 720 }, phone: { w: 400, h: 720 } };
const isPhone = (p) => p.size.h > p.size.w;
// The look of the widgets: rounded cards (always on a phone) or the classic one.
const isCards = (p) => isPhone(p) || p.look === "cards";
const designsOf = (p) => (isPhone(p) ? PhoneDesigns.DESIGNS : PhoneDesigns.WIDE);
const blank = (name, screen = "wide") => ({
  name,
  description: "",
  device: "",
  broker: { url: "", username: "", password: "" },
  size: { ...SCREENS[screen] },
  background: { color: "#eef2ef", image: "", fit: "cover" },
  widgets: [],
});
async function newPanel() {
  if (dirty() && !confirm("The panel has unsaved changes. Leave them?")) return;
  const templates = await api("control-panels/templates").catch(() => []);
  const choice = await dialog("New control panel", (form, done) => {
    form.append(el("p", "help", "Start empty, or from a ready-made panel for one of Microflow's examples."));
    const list = el("div", "choices");
    const item = (title, text, value) => {
      const b = el("button", "choice");
      b.type = "button";
      b.append(el("b", "", title), el("span", "", text));
      b.onclick = () => done(value);
      list.append(b);
    };
    item("🖥 Panel for a computer", `A lying screen. ${PhoneDesigns.WIDE.length} ready-made designs to choose from with ◀ ▶ (home with doorbell, cameras, energy …), or start empty.`, { blank: "wide" });
    item("📱 Panel for a phone", `A standing screen, as a phone is held. ${PhoneDesigns.DESIGNS.length} ready-made designs to choose from with ◀ ▶, or start empty.`, { blank: "phone" });
    item("🚩 Tour group: follow the leader 旅行團：跟隨領隊", "Phones only, no board. One phone, the leader's, sends its GPS position; many people see it on a map and can talk with the leader. 只需要手機：領隊的手機發送位置，團友在地圖上跟隨，並可與領隊對話。", { go: "/trips#tour" });
    item("🚗 Road trip with friends 自駕遊", "Phones only, no board. Everybody sees everybody on the map, with pictures and voice. 只需要手機：所有人互相看到位置和相片，並可通話。", { go: "/trips#friends" });
    for (const t of templates) item(t.title, t.description, { template: t });
    form.append(list);
  });
  if (!choice) return;
  if (choice.go) return void (location.href = choice.go);
  const base = choice.template ? structuredClone(choice.template.panel) : blank("New panel", choice.blank);
  delete base.id;
  const details = await dialog("New control panel", (form, done) => {
    const name = field(form, "Name", "text", base.name);
    const device = field(form, "Device ID of the board (as in Microflow's Device panel)", "text", base.device);
    device.placeholder = "for example s3cam-1";
    device.pattern = "[A-Za-z0-9_-]{0,32}";
    const url = field(form, base.demo ? "MQTT broker (blank: simulated machine, no board needed)" : "MQTT broker (blank: direct to a phone, no MQTT)", "text", base.broker.url);
    url.placeholder = "mqtt://192.168.1.10:1883 or mqtts://<address>.emqxsl.com:8883";
    const user = field(form, "Broker user (if any)", "text", base.broker.username);
    const pass = field(form, "Broker password (if any)", "password", "");
    form.append(el("p", "help", "These can be changed later in ⚙ Panel settings. The password stays on the Microflow server."));
    actions(form, done, "Create", () => ({
      name: name.value.trim() || "New panel",
      device: device.value.trim(),
      broker: { url: url.value.trim(), username: user.value.trim(), password: pass.value },
    }));
  });
  if (!details) return;
  Object.assign(base, { name: details.name, device: details.device, broker: details.broker });
  const saved = await api("control-panels", base);
  await loadList(saved.id);
  show(saved);
  setMode(base.widgets.length ? "run" : "edit");
  history.replaceState(null, "", "?panel=" + encodeURIComponent(saved.id));
  if (choice.blank) turnDesign(1); // the first ready-made one; ◀ is the empty panel
  toast(`“${saved.name}” created`);
}
async function save(offer = false) {
  if (!state.panel) return;
  const { other } = state.panel;
  const saved = await api("control-panels", state.panel);
  if (other && !saved.other) saved.other = other; // (a server from before this)
  const wasSelected = state.selected;
  state.panel = saved;
  state.saved = JSON.stringify(saved);
  state.selected = saved.widgets.some((w) => w.id === wasSelected) ? wasSelected : null;
  const { at, shown } = designNow(saved); // (◀ still goes back to your own drawing)
  if (at && at === state.design.at) state.design.shown = shown;
  await loadList(saved.id);
  connect();
  render();
  toast("Saved");
  if (offer === true) await twoPhones?.saved();
}
async function more() {
  if (!state.panel) return;
  const what = await dialog(state.panel.name, (form, done) => {
    const list = el("div", "choices");
    const item = (title, text, value, cls = "") => {
      const b = el("button", "choice " + cls);
      b.type = "button";
      b.append(el("b", "", title), el("span", "", text));
      b.onclick = () => done(value);
      list.append(b);
    };
    item("Duplicate", "Save a copy of this panel under a new name.", "copy");
    item("Export", "Download the panel as a file (.json), without the broker password.", "export");
    item("Import", "Open a panel file (.json) as a new panel.", "import");
    item("Phone as a device", "Open the phone app (/phone) on an Android phone: its camera, GPS and Bluetooth for this panel.", "phone");
    item("Delete", "Delete this panel. Boards are not affected.", "delete", "danger");
    form.append(list);
  });
  if (what === "copy") {
    const copy = structuredClone(state.panel);
    delete copy.id;
    copy.name = (copy.name + " (copy)").slice(0, 80);
    copy.broker = { ...copy.broker, password: "" };
    const saved = await api("control-panels", copy);
    await loadList(saved.id);
    show(saved);
    toast("Copy saved. Enter the broker password again in ⚙ Panel settings if it has one.");
  } else if (what === "export") {
    const { id, updated, ...doc } = state.panel;
    doc.broker = { url: doc.broker.url, username: doc.broker.username, password: "" };
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
    a.download = doc.name.replace(/[^\w.-]+/g, "-") + ".panel.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } else if (what === "import") {
    const file = await pickFile(".json,application/json");
    if (!file) return;
    const doc = JSON.parse(await file.text());
    delete doc.id;
    const saved = await api("control-panels", doc);
    await loadList(saved.id);
    show(saved);
    toast(`“${saved.name}” imported`);
  } else if (what === "phone") {
    const url = `${location.origin}/phone/`;
    await dialog("Phone as a device", (form, done) => {
      form.append(
        el("p", "", "On the Android phone, open this address in Chrome and log in with your Microflow account:"),
        Object.assign(el("p", "topic big", url), { style: "font-size:18px;user-select:all" }),
        el("p", "help", `Choose the panel “${state.panel.name}” and give the phone an ID; use that ID as this panel's Device ID (⚙ Panel settings), or as a widget's Device ID. Then ▶ Start. Chrome's ⋮ menu → Add to Home screen installs it as an app.`),
        el("p", "help", "The phone sends camera pictures on …/cam, its position on …/gps, its state on …/state and what its Bluetooth device says on …/ble; it takes commands on …/cmd/set. The template “Phone device · camera, GPS, Bluetooth” (＋ New) has all of them."),
      );
      const row = el("div", "actions");
      const open = el("button", "primary", "Open here");
      open.type = "button";
      open.onclick = () => window.open(url, "_blank");
      const close = el("button", "", "Close");
      close.type = "button";
      close.onclick = () => done(null);
      row.append(close, open);
      form.append(row);
    });
  } else if (what === "delete") {
    if (!confirm(`Delete the panel “${state.panel.name}”?`)) return;
    await api("control-panels/" + encodeURIComponent(state.panel.id), undefined, "DELETE");
    state.saved = "";
    state.panel = null;
    await loadList();
    show(state.list[0] ? await api("control-panels/" + encodeURIComponent(state.list[0].id)) : null);
    toast("Deleted");
  }
}
// 🖥 Computer | 📱 Phone: always turns the panel on the screen, never makes another panel.
// Each screen has its own drawing; the one that is not shown is kept in panel.other and saved
// with it. The first time, the other drawing is made from this one.
async function setScreen(screen) {
  const p = state.panel;
  if (!p || (screen === "phone") === isPhone(p)) return;
  const d = state.design, here = structuredClone(lookOf(p));
  remember();
  state.selected = null;
  if (p.other && (screen === "phone") === isPhone(p.other)) {
    Object.assign(p, p.other, { other: here });
    if (!p.look) delete p.look;
    state.design = designNow(p);
    return render();
  }
  if (p.widgets.length) p.other = here;
  if (!p.widgets.length || (d.at && JSON.stringify(here) === d.shown)) {
    // Nothing of your own yet: the ready-made design of the same kind for the other screen.
    const kind = d.at && designsOf(p)[d.at - 1].id;
    p.widgets = [];
    p.size = { ...SCREENS[screen] };
    state.design = { at: 0, own: null };
    return turnDesign(1 + Math.max(0, designsOf(p).findIndex((x) => x.id === kind)), false);
  }
  if (screen === "phone") stack(p);
  else spread(p);
  state.design = { at: 0, own: null };
  render();
  toast(`Your drawing, laid out for a ${screen === "phone" ? "phone" : "computer"}: move the widgets as you like. The other drawing is kept.`);
}
// ◀ ▶ under the panel: the ready-made designs (phonedesigns.js). What you drew or changed
// yourself is kept as "Your own", before the first one; Ctrl+Z also goes back.
// Which ready-made design is on the screen (0: a drawing of your own). By what one sees: a
// saved panel comes back with its parts in another order.
function designNow(p) {
  if (typeof PhoneDesigns === "undefined") return { at: 0, own: null }; // (the Windows program of a panel)
  const seen = (list) => JSON.stringify(list.map((w) => [w.type, w.label || "", w.x, w.y, w.w, w.h]));
  const now = seen(p.widgets);
  const at = p.widgets.length ? 1 + designsOf(p).findIndex((d) => seen(PhoneDesigns.widgetsOf(d)) === now) : 0;
  if (!at) return { at, own: null };
  const empty = blank("", isPhone(p) ? "phone" : "wide");
  return { at, own: JSON.stringify(lookOf(empty)), shown: JSON.stringify(lookOf(p)) };
}
const lookOf = (p) => ({ widgets: p.widgets, background: p.background, size: p.size, look: p.look || "" });
function designLook(at) {
  const p = state.panel, d = designsOf(p)[at - 1];
  return { widgets: PhoneDesigns.widgetsOf(d), background: { color: d.color, image: "", fit: "cover" }, size: { ...SCREENS[isPhone(p) ? "phone" : "wide"] }, look: isPhone(p) ? "" : "cards" };
}
function turnDesign(step, undoable = true) {
  const p = state.panel;
  if (!p) return;
  const all = designsOf(p).length + 1, d = state.design;
  const now = JSON.stringify(lookOf(p));
  if (d.at === 0 || now !== d.shown) d.own = now;
  let at = (d.at + step + all) % all;
  if (at === 0 && d.own === now) at = (at + step + all) % all; // (it is on the screen already)
  if (undoable) remember();
  Object.assign(p, at ? designLook(at) : JSON.parse(d.own));
  if (!p.look) delete p.look;
  d.at = at;
  d.shown = JSON.stringify(lookOf(p));
  state.selected = null;
  render();
}
function designBar() {
  const p = state.panel, bar = $("designs"), d = state.design;
  bar.hidden = !p || !!p.demo || state.mode !== "edit"; // (a simulated machine keeps its picture)
  if (bar.hidden) return;
  const all = designsOf(p), own = d.at === 0;
  const name = own ? (p.widgets.length ? "Your own" : "Empty") : all[d.at - 1].name;
  $("designName").replaceChildren(el("b", "", name), el("small", "", own ? `◀ ▶ ${all.length} ready-made designs` : `Design ${d.at} of ${all.length}`));
}
// Puts the widgets in rows on a phone's width, in reading order.
function stack(p) {
  const { w: width, h: height } = SCREENS.phone, gap = SNAP, room = width - 2 * gap;
  const list = p.widgets.filter((w) => w.type !== "frame" && w.type !== "pipe");
  const line = (w) => Math.round(w.y / 60);
  list.sort((a, b) => line(a) - line(b) || a.x - b.x);
  let x = gap, y = gap, row = 0;
  for (const w of list) {
    if (w.type === "slider" || w.type === "setpoint") w.h = Math.max(w.h, 76); // (its name above it)
    if (w.w > room) {
      if (!["text", "slider", "setpoint"].includes(w.type)) w.h = Math.max(40, Math.round((w.h * room) / w.w));
      w.w = room;
    } else if (w.w > (room - gap) / 2 && w.w <= 260 && ["value", "lamp", "button", "switch", "setpoint", "status"].includes(w.type)) w.w = (room - gap) / 2; // two beside each other
    if (x > gap && x + w.w > width - gap) {
      x = gap;
      y += row + gap;
      row = 0;
    }
    Object.assign(w, { x, y });
    x += w.w + gap;
    row = Math.max(row, w.h);
  }
  p.widgets = list;
  p.size = { w: width, h: Math.min(2160, Math.max(height, y + row + gap)) };
}
// The other way: a tall drawing cut into columns beside each other, for a computer.
function spread(p) {
  const { w: width, h: height } = SCREENS.wide, column = SCREENS.phone.w, list = [...p.widgets].sort((a, b) => a.y - b.y);
  const rows = []; // widgets that stand beside or in each other stay together
  for (const w of list) {
    const r = rows.at(-1);
    if (r && w.y < r.end) r.list.push(w), (r.end = Math.max(r.end, w.y + w.h));
    else rows.push({ list: [w], from: w.y, end: w.y + w.h });
  }
  const total = rows.reduce((n, r) => n + r.end - r.from + SNAP, SNAP);
  const room = Math.max(height, Math.ceil(total / 3) + 60), side = (width - 3 * column) / 2;
  let at = 0, y = SNAP, low = 0;
  for (const r of rows) {
    if (at < 2 && y > SNAP && y + r.end - r.from + SNAP > room) at++, (y = SNAP);
    for (const w of r.list) Object.assign(w, { x: Math.round(w.x + side + at * column), y: w.y - r.from + y });
    y += r.end - r.from + SNAP;
    low = Math.max(low, y);
  }
  for (const w of list) w.x += Math.round(((2 - at) * column) / 2); // (in the middle when there is little)
  p.look = "cards"; // (as on the phone)
  p.size = { w: width, h: Math.min(2160, Math.max(height, low)) };
}
// ── Panel settings ──
async function settings() {
  if (!state.panel) return;
  const p = state.panel;
  const result = await dialog("Panel settings", (form, done) => {
    const name = field(form, "Name", "text", p.name);
    const desc = field(form, "Description", "text", p.description);
    const device = field(form, "Device ID (the board's, from Microflow's Device panel)", "text", p.device);
    device.placeholder = "for example s3cam-1";
    form.append(el("p", "help", "Widgets read and write microflow/<Device ID>/<topic>. A widget can name another board in its own Device field."));
    form.append(el("h4", "", "MQTT broker"));
    const url = field(form, "Broker URL", "text", p.broker.url);
    url.placeholder = "mqtt://192.168.1.10:1883";
    const row = el("div", "row");
    form.append(row);
    const user = field(row, "User", "text", p.broker.username);
    const pass = field(row, "Password", "password", "");
    pass.placeholder = p.broker.hasPassword ? "saved: leave blank to keep" : "";
    const clear = p.broker.hasPassword ? check(form, "Remove the saved password", false) : null;
    form.append(el("p", "help", "The same broker as the board's (Device panel → MQTT). Blank: " + (p.demo ? "the machine is simulated on the Microflow server." : "no MQTT, the panel talks directly to the phones that chose it (boards need a broker).") + " The password is kept on the Microflow server and never sent to this page."));
    form.append(el("h4", "", "Screen"));
    const size = el("div", "row");
    form.append(size);
    const w = field(size, "Width (px)", "number", p.size.w);
    const h = field(size, "Height (px)", "number", p.size.h);
    const bg = el("div", "row");
    form.append(bg);
    const color = field(bg, "Background colour", "color", p.background.color);
    const fit = select(bg, "Background picture", p.background.fit, { cover: "Fill the screen", contain: "Whole picture" });
    const look = isPhone(p) ? null : select(form, "Look of the widgets", p.look || "", { "": "Classic", cards: "Rounded cards" });
    let image = p.background.image;
    const pic = el("div", "row");
    const choose = el("button", "", image ? "Change picture…" : "Choose a picture…");
    choose.type = "button";
    const remove = el("button", "danger", "Remove picture");
    remove.type = "button";
    remove.hidden = !image;
    choose.onclick = attempt(async () => {
      const got = await pickImage(3_000_000, 1920);
      if (!got) return;
      image = got;
      choose.textContent = "Change picture…";
      remove.hidden = false;
    });
    remove.onclick = () => {
      image = "";
      remove.hidden = true;
      choose.textContent = "Choose a picture…";
    };
    pic.append(choose, remove);
    form.append(pic, el("p", "help", "A photo of the machine, a plan of the room or a process drawing to place the widgets on (PNG, JPEG, WebP, GIF; made smaller if needed)."));
    actions(form, done, "Apply", () => ({
      name: name.value.trim() || p.name,
      description: desc.value,
      device: device.value.trim(),
      broker: { url: url.value.trim(), username: user.value.trim(), password: pass.value, clearPassword: !!clear?.checked, hasPassword: p.broker.hasPassword },
      size: { w: Number(w.value) || p.size.w, h: Number(h.value) || p.size.h },
      background: { color: color.value, fit: fit.value, image },
      ...(look?.value || p.look ? { look: look ? look.value : p.look } : {}),
    }));
  });
  if (!result) return;
  remember();
  Object.assign(state.panel, result);
  if (!state.panel.look) delete state.panel.look;
  render();
  toast("Applied: Save to keep it");
}
// ── Dialog helpers ──
function dialog(title, build) {
  const d = $("dialog");
  const form = $("dialogForm");
  form.replaceChildren(el("h2", "", title));
  return new Promise((resolve) => {
    let value = null;
    const done = (v) => {
      value = v;
      d.close();
    };
    build(form, done);
    d.onclose = () => resolve(value);
    d.showModal();
  });
}
function field(parent, label, type, value) {
  const l = el("label", "", label);
  const i = el("input");
  i.type = type;
  i.value = value ?? "";
  l.append(i);
  parent.append(l);
  return i;
}
function check(parent, label, value) {
  const l = el("label", "check");
  const i = el("input");
  i.type = "checkbox";
  i.checked = !!value;
  l.append(i, document.createTextNode(label));
  parent.append(l);
  return i;
}
function select(parent, label, value, options) {
  const l = el("label", "", label);
  const s = el("select");
  for (const [k, v] of Object.entries(options)) s.append(Object.assign(el("option", "", v), { value: k }));
  s.value = value;
  l.append(s);
  parent.append(l);
  return s;
}
function actions(form, done, ok, value) {
  const row = el("div", "actions");
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => done(null);
  const go = el("button", "primary", ok);
  go.type = "submit";
  form.onsubmit = (e) => {
    e.preventDefault();
    done(value());
  };
  row.append(cancel, go);
  form.append(row);
}
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = $("fileInput");
    input.value = "";
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
// A picture as a data URL, made smaller (JPEG, longest side `side`) when too large.
async function pickImage(max = 2_000_000, side = 1600) {
  const file = await pickFile("image/png,image/jpeg,image/webp,image/gif");
  if (!file) return null;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw Error("Choose a PNG, JPEG, WebP or GIF picture.");
  const url = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(Error("The picture could not be read."));
    r.readAsDataURL(file);
  });
  if (url.length <= max) return url;
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(Error("The picture could not be opened."));
    img.src = url;
  });
  for (let s = side, q = 0.85; s >= 320; s = Math.round(s * 0.75), q -= 0.1) {
    const k = Math.min(1, s / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const small = c.toDataURL("image/jpeg", Math.max(0.5, q));
    if (small.length <= max) return small;
  }
  throw Error("The picture is too large even when made smaller: choose a smaller one.");
}
// ── Live values ──
function connect() {
  state.source?.close();
  state.source = null;
  const p = state.panel;
  if (!p?.id) return link("no panel", "");
  link("connecting…", "");
  const es = (state.source = new EventSource(`/api/${twoPhones ? twoPhones.base() : "control-panels/" + encodeURIComponent(p.id)}/live`));
  es.onopen = () => state.source === es && twoPhones?.again();
  es.onmessage = (e) => {
    let ev;
    try {
      ev = JSON.parse(e.data);
    } catch {
      return;
    }
    if (state.source !== es) return;
    if (twoPhones?.event(ev)) return;
    if (ev.kind === "broker") link(ev.message, ev.connected ? "ok" : "bad");
    else if (ev.kind === "value") {
      state.live.set(ev.topic, { payload: ev.payload, time: ev.time });
      for (const w of p.widgets) if (w.type === "chart") addPoint(w, ev.topic, ev.payload, ev.time);
      refresh(ev.topic);
    } else if (ev.kind === "history") {
      state.history.set(ev.topic, ev.points);
      refresh(ev.topic.split("|")[0]);
    } else if (ev.kind === "picture") {
      // Asked for with the button: how long it took, from the click (ms).
      const asked = [...state.pending.values()].find((x) => x.picture === ev.topic);
      state.pics.set(ev.topic, { url: ev.url, time: ev.time, took: asked ? performance.now() - asked.start : null });
      for (const [id, pend] of state.pending) if (pend.picture === ev.topic) state.pending.delete(id);
      refresh(ev.topic);
    } else if (ev.kind === "reload" || ev.kind === "deleted") {
      if (ev.kind === "deleted") toast("This panel was deleted.", true);
      setTimeout(async () => (!twoPhones?.me || (await twoPhones.reload())) && connect(), 300);
    }
  };
  es.onerror = () => state.source === es && link("connection to Microflow lost: retrying…", "bad");
}
function link(text, cls) {
  const l = $("link");
  l.textContent = text;
  l.className = "link-state " + cls;
  l.title = text;
}
function addPoint(w, topic, payload, time) {
  if (!w.read || topicOf(w, "read") !== topic) return;
  const n = W.number(W.pick(payload, fieldOf(w)));
  if (n === null) return;
  const k = `${topic}|${fieldOf(w)}`;
  const h = state.history.get(k) || [];
  if (h.at(-1)?.[0] === time) return; // already from the server's history
  h.push([time, n]);
  if (h.length > 2000) h.splice(0, h.length - 2000);
  state.history.set(k, h);
}
const deviceOf = (w, part) => w[part]?.device || state.panel.device;
const fieldOf = (w) => (onBoard?.source(w) ? "" : w.read?.field || "");
function topicOf(w, part) {
  const t = W.TYPES[w.type];
  const pin = part === "read" && onBoard?.topic(w);
  if (pin) return pin;
  const x = w[part];
  if (!x) return "";
  const dev = deviceOf(w, part);
  if (part === "read" && t.read === "status") return dev ? `microflow/${dev}/status` : "";
  if (!x.topic || (!dev && !x.topic.startsWith("/"))) return "";
  return W.fullTopic(x.topic, dev);
}
// What a widget shows now.
function liveOf(w) {
  const t = W.TYPES[w.type];
  const topic = topicOf(w, "read");
  const out = { now: Date.now(), pending: state.pending.has(w.id) };
  if (t.read === "status") {
    const s = state.live.get(topic)?.payload;
    out.online = s === "online" ? true : s === "offline" ? false : undefined;
  } else if (t.read === "picture") {
    const pic = state.pics.get(topic);
    out.pic = pic?.url;
    out.picTime = pic?.time;
    out.picTook = pic?.took;
  } else if (t.read === "value" && topic) {
    const got = state.live.get(topic);
    if (got) {
      out.value = W.pick(got.payload, fieldOf(w));
      out.on = W.isOn(out.value);
      out.time = got.time;
    }
    if (w.type === "chart") out.history = state.history.get(`${topic}|${fieldOf(w)}`) || [];
  }
  if (state.mode === "edit" && out.value === undefined && t.read === "value") {
    // Designing with no data yet: show a sample so the widget is visible.
    const p = W.propsOf(w);
    const mid = W.number(p.min) !== null && W.number(p.max) !== null ? (Number(p.min) + Number(p.max)) / 2 : 42;
    if (["gauge", "bar", "tank", "value", "slider", "setpoint"].includes(w.type)) out.value = mid;
    const unit = isCards(state.panel) && { "°C": 21.5, "%": 58, W: 640, V: 230, A: 2.8, kWh: 4.2, hPa: 1013, ppm: 620, lx: 420, "L/min": 12.5, L: 580, min: 15, s: 8 }[p.unit];
    if (unit) out.value = unit;
    if (w.type === "switch" && isCards(state.panel)) out.on = !!(out.value = (state.panel.widgets.indexOf(w) + 1) % 2);
    if (w.type === "chart" && !out.history?.length) {
      const now = Date.now(), step = (Number(p.span) || 120) * 20, base = unit || 42;
      out.history = Array.from({ length: 50 }, (_, i) => [now - (49 - i) * step, Math.round(base * (1 + 0.12 * Math.sin(i / 5) + 0.05 * Math.sin(i / 1.7)) * (base > 100 ? 1 : 10)) / (base > 100 ? 1 : 10)]);
    }
  }
  return out;
}
// ── Drawing the stage ──
function render() {
  const p = state.panel;
  $("empty").hidden = !!p;
  $("stage").hidden = !p;
  $("savePanel").disabled = !state.panel; // (with nothing to save it still shows the two addresses)
  $("settings").disabled = !p;
  $("appPanel").disabled = !p;
  $("morePanel").disabled = !p;
  markDirty();
  if (!p) {
    $("empty").replaceChildren(emptyCard());
    $("inspector").replaceChildren();
    $("stageWrap").style.background = "";
    designBar();
    Machine.frame();
    document.title = "Microflow · Control panel";
    return;
  }
  document.title = `${p.name} · Microflow control panel`;
  const stage = $("stage");
  stage.style.width = p.size.w + "px";
  stage.style.height = p.size.h + "px";
  stage.style.backgroundColor = p.background.color;
  stage.classList.toggle("phone", isPhone(p));
  stage.classList.toggle("cards", isCards(p));
  // Light letters on a dark background (control.css).
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.background.color.slice(i, i + 2), 16));
  stage.classList.toggle("night", isCards(p) && r * 0.3 + g * 0.59 + b * 0.11 < 110);
  $("stageWrap").style.background = isCards(p) && state.mode === "run" ? p.background.color : "";
  designBar();
  onBoard?.button();
  twoPhones?.show();
  $("shapePhone").setAttribute("aria-pressed", String(isPhone(p)));
  $("shapeWide").setAttribute("aria-pressed", String(!isPhone(p)));
  const parts = [];
  if (p.background.image) {
    const bg = el("img", "bg");
    bg.src = p.background.image;
    bg.alt = "";
    bg.style.objectFit = p.background.fit;
    parts.push(bg);
  }
  for (const w of p.widgets) parts.push(widgetEl(w));
  stage.replaceChildren(...parts);
  inspector(); // (first: it may take some of the stage's width)
  fit();
}
function widgetEl(w) {
  const t = W.TYPES[w.type];
  // (Not "w-…": those are the styles of the drawing inside, which would apply twice.)
  const box = el("div", "widget t-" + w.type);
  box.dataset.id = w.id;
  Object.assign(box.style, { left: w.x + "px", top: w.y + "px", width: w.w + "px", height: w.h + "px" });
  if (w.type === "lamp") box.style.setProperty("--lamp", W.propsOf(w).onColor);
  if (w.type === "button") box.style.setProperty("--n", w.label.length);
  if (w.id === state.selected) box.classList.add("selected");
  const clickable = t.write && (w.write?.topic || onBoard?.onPin(w) || twoPhones?.tests(w)) && ["toggle", "press", "value", "send"].includes(t.write);
  box.classList.toggle("clickable", !!clickable);
  const live = liveOf(w);
  // A lamp the board has said nothing about yet is not "Closed" or "Stopped".
  const quiet = state.mode === "run" && w.type === "lamp" && live.value === undefined && w.props?.offText;
  box.innerHTML = W.draw(quiet ? { ...w, props: { ...w.props, offText: "– no news yet" } } : w, live);
  if (state.mode === "edit") {
    if (onBoard?.onPin(w)) box.dataset.pin = w.pin.kind === "alloff" ? "all off" : "GPIO " + w.pin.gpio;
    const h = el("span", "handle");
    h.title = "Drag to resize";
    box.append(h);
  } else wireRun(box, w);
  return box;
}
// Redraws the widgets that read a topic (not a slider being dragged or a field being typed in).
function refresh(topic) {
  Machine.live(topic);
  if (!state.panel) return;
  // A board value arrived: toggles waiting for it are done.
  for (const w of state.panel.widgets)
    if (state.pending.has(w.id) && !state.pending.get(w.id).picture && topicOf(w, "read") === topic) state.pending.delete(w.id);
  for (const w of state.panel.widgets) {
    if (topicOf(w, "read") !== topic) continue;
    const box = document.querySelector(`.widget[data-id="${CSS.escape(w.id)}"]`);
    if (!box) continue;
    if (box.contains(document.activeElement) && document.activeElement.tagName === "INPUT") continue;
    if (box.dataset.dragging) continue;
    box.replaceWith(widgetEl(w));
  }
  if (state.selected) {
    const live = $("inspector").querySelector(".live");
    const w = state.panel.widgets.find((x) => x.id === state.selected);
    if (live && w) live.textContent = liveText(w);
  }
}
function redraw(w) {
  const box = document.querySelector(`.widget[data-id="${CSS.escape(w.id)}"]`);
  if (box) box.replaceWith(widgetEl(w));
}
function fit() {
  const p = state.panel;
  if (!p) return;
  const wrap = $("stageWrap");
  const stage = $("stage");
  let s = 1;
  if (state.mode === "run") {
    const r = wrap.getBoundingClientRect();
    const edge = isPhone(p) && innerWidth <= 600 ? 0 : 24;
    const across = (r.width - edge) / p.size.w, down = (r.height - edge) / p.size.h;
    // A panel for a phone, on a phone: as wide as the screen; a long one scrolls.
    s = isPhone(p) && (r.height > r.width || (twoPhones?.me && innerWidth <= 600)) && down < across * 0.8 ? across : Math.min(across, down);
    s = Math.max(0.2, Math.min(s, 3));
  } else {
    const r = wrap.getBoundingClientRect();
    s = Math.min(1, (r.width - 48) / p.size.w);
    if (!$("designs").hidden) s = Math.max(isPhone(p) ? 0.6 : 0.5, Math.min(s, (r.height - 118) / 720)); // whole, with ◀ ▶ under it
    s = Math.max(0.35, s);
  }
  stage.style.marginLeft = state.mode === "edit" ? Math.max(0, (wrap.clientWidth - 48 - p.size.w * s) / 2) + "px" : "";
  state.scale = s;
  stage.style.transform = `scale(${s})`;
  stage.style.marginBottom = `${p.size.h * (s - 1)}px`;
  stage.style.marginRight = `${p.size.w * (s - 1)}px`;
}
window.addEventListener("resize", fit);
function emptyCard() {
  const c = el("div", "card");
  c.append(
    el("h2", "", "Control panels"),
    el("p", "", "A control panel shows what your boards do and lets you switch them: lamps, gauges, charts, camera pictures, and mimic drawings of tanks, pumps, valves and pipes, over MQTT."),
  );
  const b = el("button", "primary", "＋ New panel");
  b.onclick = attempt(newPanel);
  c.append(b);
  return c;
}
// ── Run mode: using the widgets ──
function wireRun(box, w) {
  const t = W.TYPES[w.type];
  const pin = !!onBoard?.onPin(w);
  if (!t.write || (!w.write?.topic && !pin && !twoPhones?.tests(w))) return;
  if (t.write === "toggle") {
    box.onclick = attempt(async () => {
      const now = liveOf(w);
      await use(w, { on: !now.on }, { revert: true });
    });
  } else if (t.write === "press") {
    const b = box.querySelector("button") || box;
    let down = false;
    b.onpointerdown = attempt(async (e) => {
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      down = true;
      b.classList.add("down");
      if (pin) onBoard.held.set(w.id, up);
      await use(w, { down: true });
    });
    const up = attempt(async () => {
      if (!down) return;
      down = false;
      onBoard?.held.delete(w.id);
      b.classList.remove("down");
      if (pin ? w.pin.kind === "hold" && (onBoard.link?.ok || twoPhones?.canReach()) : w.write.release) await use(w, { down: false });
    });
    b.onpointerup = up;
    b.onpointercancel = up;
  } else if (t.write === "value" && w.type === "slider") {
    const input = box.querySelector("input");
    const out = box.querySelector("output");
    const p = W.propsOf(w);
    let sent = 0;
    input.oninput = () => {
      out.textContent = W.fmt(input.value, p.decimals, p.unit);
      if (!pin || !onBoard.link?.ok || dirty() || Date.now() - sent < 150) return;
      sent = Date.now(); // by Bluetooth the board follows the finger
      onBoard.use(w, { value: Number(input.value) });
    };
    input.onpointerdown = () => (box.dataset.dragging = "1");
    input.onchange = attempt(async () => {
      delete box.dataset.dragging;
      await use(w, { value: Number(input.value) });
    });
  } else if (t.write === "value") {
    const form = box.querySelector("form");
    form.onsubmit = attempt(async (e) => {
      e.preventDefault();
      const input = form.querySelector("input");
      if (input.value === "") throw Error("Enter a number first.");
      await use(w, { value: Number(input.value) });
      input.value = "";
      input.blur();
    });
  } else if (t.write === "send") {
    const b = box.querySelector("button");
    if (b)
      b.onclick = attempt(async () => {
        await use(w, {}, { picture: topicOf(w, "read") });
      });
  }
}
// Sends through the server. revert: a toggle waits for the board's state (4 s).
async function use(w, input, { revert = false, picture = "" } = {}) {
  if (dirty()) throw Error("Save the panel first: widgets send what the saved panel says.");
  if (w.type === "camera" && twoPhones?.me && topicOf(w, "read") === "phone/cam") return twoPhones.lookNow();
  const pin = !!onBoard?.onPin(w);
  if (pin) onBoard.ready();
  if (revert || picture) {
    const before = state.live.get(topicOf(w, "read"))?.time || 0;
    state.pending.set(w.id, { from: before, picture, start: performance.now() });
    redraw(w);
    const wait = picture ? 20000 : 4000;
    setTimeout(() => {
      const p = state.pending.get(w.id);
      if (!p) return;
      state.pending.delete(w.id);
      redraw(w);
      const now = state.live.get(topicOf(w, "read"))?.time || 0;
      if (picture) toast("No picture arrived: check that the phone or board is online (a board uses cameraPublish).", true);
      else if (now === before) toast(`${w.label || "The board"} did not answer: is the board online?`, true);
    }, wait);
  }
  try {
    const done = pin ? await onBoard.use(w, input) : await api(`${twoPhones ? twoPhones.base() : "control-panels/" + encodeURIComponent(state.panel.id)}/send`, { widget: w.id, input });
    if (done?.test) {
      state.pending.delete(w.id);
      redraw(w);
      twoPhones.tested(done);
    }
  } catch (e) {
    state.pending.delete(w.id);
    redraw(w);
    throw e;
  }
}
// ── Design mode: palette, select, move, resize, keys ──
function palette() {
  const pal = $("palette");
  pal.replaceChildren();
  for (const g of W.GROUPS) {
    pal.append(el("h3", "", g.toUpperCase()));
    for (const [type, t] of Object.entries(W.TYPES)) {
      if (t.group !== g) continue;
      const b = el("button", "tool");
      b.type = "button";
      b.title = t.help;
      b.draggable = true;
      b.append(el("i", "", t.icon), el("span", "", t.label));
      b.onclick = () => add(type);
      b.ondragstart = (e) => e.dataTransfer.setData("text/x-widget", type);
      pal.append(b);
    }
  }
}
function add(type, at) {
  const p = state.panel;
  if (!p) return toast("Make or open a panel first.", true);
  remember();
  const t = W.TYPES[type];
  let x, y;
  if (at) [x, y] = at;
  else {
    const wrap = $("stageWrap").getBoundingClientRect();
    const st = $("stage").getBoundingClientRect();
    x = (wrap.left + wrap.width / 2 - st.left) / state.scale - t.w / 2;
    y = (wrap.top + wrap.height / 2 - st.top) / state.scale - t.h / 2;
    if (isPhone(p)) {
      // A phone's screen is narrow: under the last widget, not on top of it.
      x = SNAP;
      y = SNAP + Math.max(0, ...p.widgets.filter((w) => w.type !== "frame").map((w) => w.y + w.h));
      p.size.h = Math.min(2160, Math.max(p.size.h, y + t.h + SNAP)); // (a long panel scrolls)
    }
  }
  x = Math.max(0, Math.min(p.size.w - t.w, Math.round(x / SNAP) * SNAP));
  y = Math.max(0, Math.min(p.size.h - t.h, Math.round(y / SNAP) * SNAP));
  const w = W.create(type, x, y, uid());
  // Frames go behind everything else.
  if (type === "frame") p.widgets.unshift(w);
  else p.widgets.push(w);
  state.selected = w.id;
  render();
}
const stage = $("stage");
stage.addEventListener("dragover", (e) => {
  if (state.mode === "edit" && e.dataTransfer.types.includes("text/x-widget")) e.preventDefault();
});
stage.addEventListener("drop", (e) => {
  const type = e.dataTransfer.getData("text/x-widget");
  if (!type) return;
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const t = W.TYPES[type];
  add(type, [(e.clientX - r.left) / state.scale - t.w / 2, (e.clientY - r.top) / state.scale - t.h / 2]);
});
stage.addEventListener("pointerdown", (e) => {
  if (state.mode !== "edit" || !state.panel) return;
  const box = e.target.closest(".widget");
  if (!box) {
    if (state.selected) {
      state.selected = null;
      render();
    }
    return;
  }
  e.preventDefault();
  const w = state.panel.widgets.find((x) => x.id === box.dataset.id);
  if (!w) return;
  const resizing = e.target.classList.contains("handle");
  if (state.selected !== w.id) {
    state.selected = w.id;
    document.querySelectorAll(".widget.selected").forEach((b) => b.classList.remove("selected"));
    box.classList.add("selected");
    inspector();
  }
  const start = { x: e.clientX, y: e.clientY, wx: w.x, wy: w.y, ww: w.w, wh: w.h };
  let moved = false;
  stage.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = (ev.clientX - start.x) / state.scale, dy = (ev.clientY - start.y) / state.scale;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!moved) remember();
    moved = true;
    const snap = (v) => (ev.shiftKey ? Math.round(v) : Math.round(v / SNAP) * SNAP);
    if (resizing) {
      w.w = Math.max(20, snap(start.ww + dx));
      w.h = Math.max(20, snap(start.wh + dy));
    } else {
      w.x = snap(start.wx + dx);
      w.y = snap(start.wy + dy);
    }
    Object.assign(box.style, { left: w.x + "px", top: w.y + "px", width: w.w + "px", height: w.h + "px" });
  };
  const up = () => {
    stage.removeEventListener("pointermove", move);
    stage.removeEventListener("pointerup", up);
    stage.removeEventListener("pointercancel", up);
    if (moved) {
      redraw(w);
      inspector();
      markDirty();
    }
  };
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
});
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || $("dialog").open;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (state.panel) $("savePanel").click();
    return;
  }
  if (e.key === "Escape" && document.body.classList.contains("full")) return setFull(false);
  if (typing || state.mode !== "edit" || !state.panel) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    return undo(!e.shiftKey);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    return undo(false);
  }
  const w = state.panel.widgets.find((x) => x.id === state.selected);
  if (!w) return;
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    return removeWidget(w);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    e.preventDefault();
    return duplicate(w);
  }
  const step = e.shiftKey ? SNAP : 1;
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (d) {
    e.preventDefault();
    remember();
    w.x += d[0];
    w.y += d[1];
    redraw(w);
    inspector();
    markDirty();
  }
});
function removeWidget(w) {
  remember();
  state.panel.widgets = state.panel.widgets.filter((x) => x !== w);
  state.selected = null;
  render();
}
function duplicate(w) {
  remember();
  const copy = { ...structuredClone(w), id: uid(), x: w.x + 20, y: w.y + 20 };
  delete copy.pin; // (one pin, one widget)
  state.panel.widgets.splice(state.panel.widgets.indexOf(w) + 1, 0, copy);
  state.selected = copy.id;
  render();
}
function order(w, front) {
  remember();
  const list = state.panel.widgets.filter((x) => x !== w);
  if (front) list.push(w);
  else list.unshift(w);
  state.panel.widgets = list;
  render();
}
// ── Properties ──
function liveText(w) {
  const topic = topicOf(w, "read");
  if (!topic) return "(no topic)";
  const t = W.TYPES[w.type];
  if (t.read === "picture") {
    const pic = state.pics.get(topic);
    return pic ? `picture at ${new Date(pic.time).toLocaleTimeString()}` : "no picture yet";
  }
  const got = state.live.get(topic);
  if (!got) return "nothing received yet";
  const v = t.read === "value" ? W.pick(got.payload, fieldOf(w)) : got.payload;
  return `${typeof v === "object" ? JSON.stringify(v) : String(v)}   (${new Date(got.time).toLocaleTimeString()})`;
}
function inspector() {
  const box = $("inspector");
  const p = state.panel;
  // A widget just chosen: its properties, not the machine's I/O pins (machine.js).
  if (state.selected && state.selected !== inspector.last) Machine.tab = "props";
  inspector.last = state.selected;
  Machine.frame();
  if (Machine.shown()) return Machine.draw(box);
  if (!p || state.mode !== "edit") return box.replaceChildren();
  const w = p.widgets.find((x) => x.id === state.selected);
  if (!w) {
    box.replaceChildren(
      el("h2", "", p.name),
      el("p", "help", `${p.widgets.length} widget${p.widgets.length === 1 ? "" : "s"} · ${p.size.w}×${p.size.h} · board ${p.device || "(no Device ID yet)"}`),
    );
    const s = el("button", "", "⚙ Panel settings");
    s.onclick = attempt(settings);
    box.append(s);
    if (!twoPhones?.tour()) onBoard?.panel(box); // (a tour needs no board)
    box.append(
      el("h4", "", "Help"),
      el("p", "help", "Click a widget in the palette (or drag it onto the panel) to add it. Click a widget on the panel to set it up; drag to move, the orange corner to resize (Shift: no grid). Arrows nudge it, Delete removes it, Ctrl+D copies it, Ctrl+Z undoes."),
      el("p", "help", "By MQTT, with a program of your own: a Radio out publishes on microflow/<Device ID>/<topic> (retained); a Radio in on …/<topic>/set receives commands. ▶ Run uses the panel."),
    );
    return;
  }
  const t = W.TYPES[w.type];
  const change = (fn, again = true) => (e) => {
    remember();
    fn(e.target);
    redraw(w);
    markDirty();
    if (again) inspector();
  };
  box.replaceChildren(el("h2", "", `${t.icon}  ${t.label}`), el("p", "help", t.help));
  const lab = field(box, "Label", "text", w.label);
  lab.maxLength = 80;
  lab.onchange = change((i) => (w.label = i.value), false);
  onBoard?.widget(box, w, change);
  const geo = el("div", "row4");
  box.append(geo);
  for (const k of ["x", "y", "w", "h"]) {
    const i = field(geo, { x: "X", y: "Y", w: "Width", h: "Height" }[k], "number", w[k]);
    i.onchange = change((i) => (w[k] = Math.round(Number(i.value) || 0)), false);
  }
  const props = W.propsOf(w);
  if (t.props.length) box.append(el("h4", "", "Look"));
  for (const d of t.props) {
    if (d.type === "bool") {
      const c = check(box, d.label, props[d.key]);
      c.onchange = change((i) => (w.props[d.key] = i.checked));
    } else if (d.type === "select") {
      const s = select(box, d.label, props[d.key], d.options);
      s.onchange = change((i) => (w.props[d.key] = i.value));
    } else if (d.type === "image") {
      const row = el("div", "buttons");
      const pick = el("button", "", props.src ? "Change picture…" : "Choose a picture…");
      pick.onclick = attempt(async () => {
        const url = await pickImage(2_000_000, 1600);
        if (!url) return;
        remember();
        w.props.src = url;
        redraw(w);
        markDirty();
        inspector();
      });
      row.append(pick);
      if (props.src) {
        const rm = el("button", "danger", "Remove");
        rm.onclick = change(() => (w.props.src = ""));
        row.append(rm);
      }
      box.append(row);
    } else {
      const i = field(box, d.label, d.type === "number" ? "number" : d.type === "color" ? "color" : "text", props[d.key] ?? "");
      if (d.type === "number") i.step = "any";
      if (d.max && d.type === "text") i.maxLength = d.max;
      i.onchange = change((i) => (w.props[d.key] = d.type === "number" ? (i.value === "" ? null : Number(i.value)) : i.value), false);
    }
  }
  if (t.read) {
    box.append(el("h4", "", t.read === "status" ? "Board" : t.read === "picture" ? "Pictures from" : "Reads"));
    w.read ||= { device: "", topic: "", field: "" };
    const dev = field(box, "Device ID (blank: the panel's)", "text", w.read.device);
    dev.placeholder = p.device || "set it in ⚙ Panel settings";
    dev.onchange = change((i) => (w.read.device = i.value.trim()));
    if (t.read !== "status") {
      const topic = field(box, t.read === "picture" ? "Topic (cameraPublish)" : "Topic", "text", w.read.topic);
      topic.placeholder = t.read === "picture" ? "panel/cam" : "panel/io";
      topic.onchange = change((i) => (w.read.topic = i.value.trim()));
    }
    if (t.read === "value") {
      const f = field(box, "Field in the JSON (blank: the whole payload)", "text", w.read.field);
      f.placeholder = "for example out.0 or temp";
      f.onchange = change((i) => (w.read.field = i.value.trim()));
    }
    const full = topicOf(w, "read");
    box.append(el("div", "topic", full || "(set the Device ID)"));
    const live = el("div", "live", liveText(w));
    box.append(live);
  }
  if (t.write) {
    box.append(el("h4", "", "Sends"));
    w.write ||= {};
    const dev = field(box, "Device ID (blank: the panel's)", "text", w.write.device || "");
    dev.placeholder = p.device || "set it in ⚙ Panel settings";
    dev.onchange = change((i) => (w.write.device = i.value.trim()));
    const topic = field(box, "Topic (blank: sends nothing)", "text", w.write.topic || "");
    topic.placeholder = "panel/io/set";
    topic.onchange = change((i) => (w.write.topic = i.value.trim()));
    const pay = (key, label) => {
      const i = field(box, label, "text", w.write[key] ?? "");
      i.onchange = change((x) => (w.write[key] = x.value), false);
    };
    if (t.write === "toggle") (pay("on", "Payload to switch on"), pay("off", "Payload to switch off"));
    if (t.write === "press") (pay("press", "Payload when pressed"), pay("release", "Payload when let go (blank: none)"));
    if (t.write === "value") pay("payload", "Payload ({value} = the number)");
    if (t.write === "send") pay("payload", "Payload");
    const full = topicOf(w, "write");
    if (full) box.append(el("div", "topic", full));
  }
  const buttons = el("div", "buttons");
  const b = (text, fn, cls = "") => {
    const x = el("button", cls, text);
    x.onclick = fn;
    buttons.append(x);
  };
  b("Copy", () => duplicate(w));
  b("To front", () => order(w, true));
  b("To back", () => order(w, false));
  b("Delete", () => removeWidget(w), "danger");
  box.append(buttons);
}
// ── Modes, full screen ──
function setMode(mode) {
  state.mode = mode;
  document.body.classList.toggle("edit", mode === "edit");
  document.body.classList.toggle("run", mode === "run");
  $("modeEdit").setAttribute("aria-selected", String(mode === "edit"));
  $("modeRun").setAttribute("aria-selected", String(mode === "run"));
  if (mode === "run") state.selected = null;
  if (mode === "run" && dirty()) toast("Unsaved changes: Save so that the controls send what you see.");
  render();
  if (state.panel?.id && !twoPhones?.me) history.replaceState(null, "", "?panel=" + encodeURIComponent(state.panel.id) + (mode === "run" ? "&run" : ""));
}
function setFull(on) {
  document.body.classList.toggle("full", on);
  if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  setTimeout(fit, 120);
}
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) document.body.classList.remove("full");
  setTimeout(fit, 120);
});
window.addEventListener("beforeunload", (e) => {
  if (dirty()) e.preventDefault();
});
// Pictures and trend charts age: redraw charts every 2 s in Run mode.
setInterval(() => {
  if (state.mode !== "run" || !state.panel) return;
  for (const w of state.panel.widgets) if (w.type === "chart") redraw(w);
}, 2000);
// ── Start ──
async function start() {
  $("panelPick").onchange = attempt((e) => open(e.target.value));
  $("newPanel").onclick = attempt(newPanel);
  $("savePanel").onclick = attempt(() => (dirty() ? save(true) : twoPhones?.saved()));
  if (twoPhones) $("phonesBtn").onclick = attempt(twoPhones.dialog);
  $("designPrev").onclick = () => turnDesign(-1);
  $("designNext").onclick = () => turnDesign(1);
  $("shapeWide").onclick = attempt(() => setScreen("wide"));
  $("shapePhone").onclick = attempt(() => setScreen("phone"));
  $("settings").onclick = attempt(settings);
  $("appPanel").onclick = attempt(makeApp);
  $("pinDiagram").onclick = attempt(() => Machine.diagram());
  $("ioPins").onclick = () => Machine.toggle();
  $("morePanel").onclick = attempt(more);
  $("modeEdit").onclick = () => setMode("edit");
  $("modeRun").onclick = () => setMode("run");
  if (onBoard) $("bleBtn").onclick = attempt(() => onBoard.connect());
  $("fullscreen").onclick = () => {
    if (state.mode !== "run") setMode("run");
    setFull(true);
  };
  palette();
  if (twoPhones?.me) return twoPhones.start();
  try {
    await loadList();
  } catch (e) {
    $("empty").hidden = false;
    $("stage").hidden = true;
    const c = el("div", "card");
    c.append(el("h2", "", "Control panels"), el("p", "", e.status === 403 ? "Log in to Microflow to make and use control panels." : e.message));
    const a = el("a", "", "Log in");
    a.href = "/login.html?next=" + encodeURIComponent(location.pathname + location.search);
    if (e.status === 403) c.append(a);
    $("empty").replaceChildren(c);
    return;
  }
  const q = new URLSearchParams(location.search);
  const want = q.get("panel") || state.list[0]?.id;
  if (q.has("run")) state.mode = "run";
  setMode(state.mode);
  if (want) await attempt(open)(want);
  else render();
}
start();
