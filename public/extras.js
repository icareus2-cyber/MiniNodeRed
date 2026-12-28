// ── Something added to a part: a timer, a counter, a limit … ───────────────────
// Chosen from a list in the part's Properties. After an input, what it sends goes through
// it first; before an output, what the output gets does. It is a box in the program like
// any other, standing in the wire (n.extra = the id of the part's box): a Timer, Counter,
// Map range or Throttle box, or a C/C++ box with a ready template (codetemplates.js).
// kind: what the box sends or gets: "digital" on / off, "number", "text".
const EXTRAS = [
  { id: "timer", node: "timer", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "Timer: on for a time after each press", out: "Timer: on for a time, then off by itself" }, config: { t2: 5 } },
  { id: "counter", node: "counter", gives: "digital", in: ["digital"], out: [], label: { in: "Counter: acts when it has counted enough" } },
  { id: "edges", code: "edges", gives: "number", in: ["digital"], out: [], label: { in: "Count: sends how many times" } },
  { id: "toggle", code: "toggle", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "Switch: press on, press again off", out: "Each 1 changes it: on, off, on …" } },
  { id: "invert", code: "invert", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "Turn it round: 0 becomes 1, such as pressed = 1", out: "Turn it round: 1 becomes 0, 0 becomes 1" } },
  { id: "onDelay", code: "onDelay", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "Only when held for a time", out: "Go on later" } },
  { id: "offDelay", code: "offDelay", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "Stay on a while after letting go", out: "Stay on a while longer" } },
  { id: "pulse", code: "pulse", gives: "digital", in: ["digital"], out: ["digital"], label: { in: "One short pulse for each press", out: "One short pulse each time" } },
  { id: "blinkOn", code: "blinkOn", gives: "digital", in: [], out: ["digital"], label: { out: "Blink while it is on" } },
  { id: "average", code: "average", gives: "number", in: ["number"], out: [], label: { in: "Average: smooths the readings" } },
  { id: "threshold", code: "threshold", gives: "digital", front: true, in: ["number"], out: ["digital"], label: { in: "Limit: 1 from a level, else 0", out: "Limit: on from a level (of a sensor)" } },
  { id: "hysteresis", code: "hysteresis", gives: "digital", front: true, in: ["number"], out: ["digital"], label: { in: "Thermostat: on above one level, off below another", out: "Thermostat: on above one level, off below another" } },
  { id: "scale", node: "scale", gives: "number", front: true, in: ["number"], out: ["number"], label: { in: "Change the range: such as 0–4095 to 0–100", out: "Change the range: such as 0–100 to 0–180" }, config: { inMax: 4095 } },
  { id: "gain", code: "gain", gives: "number", in: ["number"], out: [], label: { in: "Correct it: times a number, plus a number" } },
  { id: "ctof", code: "ctof", gives: "number", in: ["number"], out: [], label: { in: "°C to °F" } },
  { id: "minmax", code: "minmax", gives: "text", in: ["number"], out: [], label: { in: "Lowest, highest and now, in one message" } },
  { id: "deadband", code: "deadband", in: ["number"], out: ["number"], label: { in: "Only when it has changed", out: "Only when it has changed" } },
  { id: "signalLost", code: "signalLost", in: ["number"], out: [], label: { in: "Send 0 when it goes silent for 5 s" } },
  { id: "compare", code: "compare", gives: "text", in: ["text"], out: [], label: { in: "Only one word: lets it through when it is the same" } },
  { id: "command", code: "mqttCommand", gives: null, in: ["text"], out: [], label: { in: "Commands: on, off, set to a level" } },
  { id: "jsonValue", code: "jsonValue", gives: null, in: ["text"], out: [], label: { in: "One value out of a message, by its name (JSON)" } },
  { id: "listValue", code: "listValue", gives: null, in: ["text"], out: [], label: { in: "One value out of a list: 21.5,48" } },
  { id: "packAll", code: "packAll", gives: "text", front: true, in: [], out: ["text"], label: { out: "Several values in one message, each by its name" } },
  { id: "stamp", code: "stamp", gives: "text", front: true, in: [], out: ["text"], label: { out: "Time and name in front (for a list on an SD card)" } },
  // (sentences, nextstep.js)
  { id: "when", code: "when", gives: "digital", front: true, menu: false, in: ["number"], out: ["digital"], label: { in: "When it is more or less than a number", out: "When it is more or less than a number" } },
  { id: "through", node: "compare", menu: false, in: ["number", "text"], out: ["number", "text"], label: { in: "Only when it is so: lets it through", out: "Only when it is so: lets it through" } },
  // (chosen under “When there are several”, sources.js)
  { id: "allOn", code: "allOn", front: true, menu: false, in: [], out: ["digital"], label: { out: "All of them must be on" } },
  { id: "anyOn", code: "anyOn", front: true, menu: false, in: [], out: ["digital"], label: { out: "Any one of them on" } },
  { id: "throttle", node: "throttle", in: ["number", "text"], out: ["number", "text"], label: { in: "Not too often: one in a time", out: "Not too often: one in a time" } },
  { id: "template", node: "template", gives: "text", in: [], out: ["text"], label: { out: "Put it into a text" }, config: { template: "Value: {{payload}}" } },
  { id: "own", own: true, in: ["digital", "number", "text"], out: ["digital", "number", "text"], label: { in: "{} My own C/C++", out: "{} My own C/C++" } },
];
// Settings written in a template's code, as { label, value, set(text) → code }: the ms of
// startTimer(), and variables with a note such as  float onAbove = 30.0;  // switch on above.
function extraSettings(config) {
  const list = [];
  for (const m of String(config.vars || "").matchAll(/^(?:const )?(?:unsigned long|float|long|int|String|char\*) (\w+) = ("[^"\n]*"|-?[\d.]+);[ \t]*\/\/ (.+)$/gm))
    list.push({ section: "vars", label: m[3].split(";")[0], value: m[2].replace(/^"|"$/g, ""), text: m[2][0] === '"', from: m.index + m[0].indexOf("= ") + 2, size: m[2].length });
  const word = /^String wanted = ("[^"\n]*");$/m.exec(config.vars || ""); // Compare text
  if (word) list.push({ section: "vars", label: "The word", value: word[1].slice(1, -1), text: true, from: word.index + word[0].indexOf("= ") + 2, size: word[1].length });
  const t = /startTimer\("\w+", (\d+)\)/.exec(config.message || "");
  if (t) list.push({ section: "message", label: "Time (ms)", value: t[1], text: false, whole: true, from: t.index + t[0].lastIndexOf(t[1]), size: t[1].length });
  return list;
}
// The code with that setting changed, or null when the value does not suit.
function extraSet(config, s, value) {
  const v = String(value).trim();
  if (s.text ? /["\\\n]/.test(v) : !(s.whole ? /^\d{1,9}$/ : /^-?\d+(\.\d+)?$/).test(v)) return null;
  const code = String(config[s.section]);
  return code.slice(0, s.from) + (s.text ? `"${v}"` : v) + code.slice(s.from + s.size);
}
if (typeof module !== "undefined") module.exports = { EXTRAS, extraSettings, extraSet };

const extraOwner = (n) => (n.extra ? flow.nodes.find((m) => m.id === n.extra) : null);
// The boxes added to a part's box, in the order the value goes through them.
function extrasOf(box) {
  const dir = boxDir(box);
  const chain = [];
  for (let at = box; ; ) {
    const next = flow.edges
      .filter((e) => (dir === "in" ? e.from : e.to) === at.id)
      .map((e) => flow.nodes.find((n) => n.id === (dir === "in" ? e.to : e.from)))
      .find((n) => n?.extra === box.id && !chain.includes(n));
    if (!next) return dir === "in" ? chain : chain.reverse();
    chain.push(next);
    at = next;
  }
}
// Where the rest of the program is wired: behind an input's last one, before an output's first.
const extraEnd = (box) => {
  const chain = extrasOf(box);
  return (boxDir(box) === "in" ? chain.at(-1) : chain[0]) || box;
};
function extraKind(n) {
  const at = isPinNode(n) ? pinNodeSignal(n, periBoard()) : null;
  if (at) {
    if (at.sig.key === "on" || at.sig.key === "level") return "digital";
    return ["color", "text", "append", "tx", "rx", "all"].includes(at.sig.key) ? "text" : "number";
  }
  if (["pulse-train", "test-switch", "test-button"].includes(n.type)) return "digital";
  return n.type === "func-gen" || n.type === "test-scope" ? "number" : "text";
}
// Is on = 0? A button to GND with a pull-up.
const extraTurned = (n) => {
  const at = isPinNode(n) ? pinNodeSignal(n, periBoard()) : null;
  return at?.part.type === "button" && at.part.config.pull !== "pulldown";
};
// quiet: part of the edit under way (its undo step), which also draws it.
// after: the box of the chain behind an input that it comes behind (else the last one).
function addExtra(box, x, quiet = false, after = null) {
  const dir = boxDir(box);
  if (x.own && dir === "out") return codeBefore(box);
  if (x.own) return codeAfter(box);
  const what = x.label[dir].split(":")[0];
  if (!quiet) remember(`add “${what}” to ${nodeTitle(box)}`);
  const first = dir === "in" && (after ? after === box : !extrasOf(box).length) && extraTurned(box); // pressed = 0
  const type = x.node || "arduino";
  const n = {
    id: newNodeId(),
    ...(box.tab ? { tab: box.tab } : {}),
    type,
    extra: box.id,
    label: `${nodeTitle(box)} · ${x.node ? catalog[type].label : CODE_TEMPLATES.find((t) => t.key === x.code).short}`.slice(0, 100),
    x: box.x,
    y: box.y,
    config: { ...Object.fromEntries(catalog[type].fields.map((f) => [f.key, f.default])), ...x.config },
  };
  if (x.code) {
    // Written with value and send(), not with names: it stays right when wires or names change.
    Object.assign(n.config, fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === x.code), null));
    n.config.vars = `// Added to ${templateNote(nodeTitle(box))}\n${n.config.vars}`;
    if (first) n.config.message = n.config.message.replace(/^bool now = (.+);$/m, "bool now = !$1; // pressed = 0");
  } else if (first) Object.assign(n.config, type === "timer" ? { setEdge: "falling" } : type === "counter" ? { countOn: "falling" } : {});
  n.name = autoName(n);
  const near = after || (dir === "in" || x.front ? extraEnd(box) : box); // (front: before what is there already)
  flow.nodes.push(n);
  if (dir === "in") {
    for (const e of flow.edges) if (e.from === near.id) (e.from = n.id), delete e.port;
    flow.edges.push({ from: near.id, to: n.id });
  } else {
    if (x.code === "packAll") packSources(box);
    for (const e of flow.edges) if (e.to === near.id) e.to = n.id;
    flow.edges.push({ from: n.id, to: near.id });
  }
  extraPlace(box);
  // Code written for it reads the new box's name.
  const codes = flow.edges.filter((e) => e.from === n.id || e.to === n.id).map((e) => flow.nodes.find((m) => m.id === (e.from === n.id ? e.to : e.from)));
  const written = codes.find((m) => m?.type === "arduino" && !m.extra && !codeUntouched(m) && !templateOf(m));
  autoCodeTemplate(...codes);
  changed();
  render();
  if (written) toast(`${written.name} has code of its own: where it says ${near.name}, write ${n.name} now, or press ⟳ Update code.`);
}
// ── Several values in one message: which ones ──
const isPack = (n) => n.type === "arduino" && String(n.config.vars).includes("// Several values in one message.");
// The boxes that can go in it: everything that comes in, but not from where it goes to.
const packChoices = (box) =>
  chipFlow().nodes.filter((n) => !n.extra && boxDir(n) === "in" && !(chipUseOf(box) && chipUseOf(n) === chipUseOf(box)));
// Each value has the name of the box it comes from, so they come straight from the parts,
// not through the C/C++ box all wires meet in (as long as nothing is written in that one).
function packSources(box) {
  const into = flow.edges.filter((e) => e.to === box.id);
  const via = into.length === 1 && flow.nodes.find((n) => n.id === into[0].from);
  if (!via || via.type !== "arduino" || via.extra || !codeUntouched(via)) return;
  const may = packChoices(box).filter((c) => flow.edges.some((e) => e.from === extraEnd(c).id && e.to === via.id));
  if (!may.length) return;
  flow.edges = flow.edges.filter((e) => e !== into[0]);
  for (const c of may) flow.edges.push({ from: extraEnd(c).id, to: box.id });
  autoCodeTemplate(via);
}
// The user's own code behind an input: it passes the value on until something is written.
function codeAfter(box) {
  remember(`C/C++ after ${nodeTitle(box)}`);
  const near = extraEnd(box);
  const n = { id: newNodeId(), ...(box.tab ? { tab: box.tab } : {}), type: "arduino", extra: box.id, label: `${nodeTitle(box)} · after it`, x: box.x, y: box.y, config: Object.fromEntries(catalog.arduino.fields.map((f) => [f.key, f.default])) };
  n.config.vars = "// value: what came in, as text (value.toFloat() as a number). send(x) passes x on.";
  n.config.message = "send(value);";
  n.name = autoName(n);
  flow.nodes.push(n);
  for (const e of flow.edges) if (e.from === near.id) (e.from = n.id), delete e.port;
  flow.edges.push({ from: near.id, to: n.id });
  extraPlace(box);
  selected = n.id;
  selectedLink = selectedPart = null;
  changed();
  render();
  showNode();
  openCodeEditor(n);
}
const ownCode = (n) => / · (before|after) it$/.test(n.label);
// Boxes of a chain side by side, in the row of their part; what is behind moves right.
function extraPlace(box) {
  const STEP = 190;
  const chain = extrasOf(box);
  const dir = boxDir(box);
  const mine = new Set([box, ...chain]);
  const cols = flow.nodes.filter((n) => !mine.has(n) && onTab(n) && !n.extra);
  if (dir === "in") {
    chain.forEach((n, k) => ((n.x = Math.min(1200, box.x + STEP * (k + 1))), (n.y = box.y)));
    const end = box.x + STEP * (chain.length + 1);
    const next = Math.min(...cols.filter((n) => n.x > box.x + 60).map((n) => n.x));
    if (next < end) for (const n of flow.nodes) if (!mine.has(n) && onTab(n) && n.x >= next - 5 && !(n.extra && boxDir(extraOwner(n) || n) === "in")) n.x = Math.min(1200, n.x + end - next);
  } else {
    const before = Math.max(30, ...cols.filter((n) => n.x < box.x - 60).map((n) => n.x));
    const need = before + STEP * (chain.length + 1);
    if (box.x < need) {
      const by = need - box.x;
      for (const n of flow.nodes) if (onTab(n) && !chain.includes(n) && n.x >= box.x - 5) n.x = Math.min(1200, n.x + by);
      for (const n of flow.nodes) if (onTab(n) && n.extra && !chain.includes(n) && boxDir(extraOwner(n) || n) === "out") n.x = Math.min(1200, n.x + by);
    }
    chain.forEach((n, k) => ((n.x = Math.max(30, box.x - STEP * (chain.length - k))), (n.y = box.y)));
  }
}
function removeExtra(n, quiet = false) {
  if (!quiet) remember(`remove ${nodeTitle(n)}`);
  const into = flow.edges.filter((e) => e.to === n.id),
    out = flow.edges.filter((e) => e.from === n.id);
  flow.nodes = flow.nodes.filter((m) => m !== n);
  flow.edges = flow.edges.filter((e) => e.from !== n.id && e.to !== n.id);
  for (const a of into)
    for (const b of out) if (!flow.edges.some((e) => e.from === a.from && e.to === b.to)) flow.edges.push({ ...a, to: b.to });
  if (selected === n.id) selected = null;
  autoCodeTemplate(...[...into.map((e) => e.from), ...out.map((e) => e.to)].map((id) => flow.nodes.find((m) => m.id === id)));
  changed();
  render();
}
// ── In Properties: what is added, with its settings, and the list to add more ──
function extrasBlock(box, again, title = "") {
  const dir = boxDir(box);
  if (!["in", "out"].includes(dir) || periBoard()?.linux) return null;
  const area = el("div", "extras");
  area.append(el("div", "group-label", `${dir === "in" ? "AFTER THIS INPUT" : "BEFORE THIS OUTPUT"}${title ? " · " + title.toUpperCase() : ""}`));
  for (const n of extrasOf(box).filter((m) => !isJoin(m))) {
    const item = el("div", "extra-item");
    const head = el("div", "extra-head");
    const name = el("button", "extra-name", ownCode(n) ? "{} My own C/C++" : n.label.split(" · ").at(-1));
    name.title = "All its settings";
    name.onclick = () => {
      selectNodes([n.id], n.id);
      if (ownCode(n)) openCodeEditor(n);
    };
    const x = el("button", "extra-remove", "✕");
    x.title = "Take it out";
    x.onclick = () => (removeExtra(n), again());
    head.append(name, x);
    item.append(head, el("p", "muted", nodeSays(n).split(". It runs each time")[0].replace(/\.?$/, ".")));
    const field = (label, value, type, apply) => {
      const l = el("label", "", label);
      const input = Object.assign(el("input"), { value });
      if (type === "number") Object.assign(input, { type, step: "any" });
      input.onchange = () => {
        if (!apply(input.value)) return (input.value = value);
        changed();
        render();
        again();
      };
      l.append(input);
      item.append(l);
    };
    if (n.type === "arduino") {
      if (!ownCode(n))
        for (const s of extraSettings(n.config))
          field(s.label, s.value, s.text ? "text" : "number", (v) => {
            const code = extraSet(n.config, s, v);
            if (code === null) return false;
            n.config[s.section] = code;
            return true;
          });
    } else
      for (const f of catalog[n.type].fields.filter((f) => ({ compare: ["value"], timer: ["t1", "t2"], counter: ["preset1"], scale: ["inMin", "inMax", "outMin", "outMax"], throttle: ["interval"], template: ["template"] })[n.type]?.includes(f.key)))
        field(f.label, n.config[f.key], f.type === "number" ? "number" : "text", (v) => {
          const num = Number(v);
          if (f.type === "number" && (String(v).trim() === "" || !Number.isFinite(num) || num < (f.min ?? -Infinity) || num > (f.max ?? Infinity) || (f.integer && !Number.isInteger(num)))) return false;
          n.config[f.key] = f.type === "number" ? num : v;
          return true;
        });
    area.append(item);
  }
  const kind = extrasOf(box).some((n) => !isJoin(n)) ? null : extraKind(box); // (behind another one: any)
  const select = el("select", "extra-add");
  select.append(new Option(dir === "in" ? "＋ Add a timer, counter, limit …" : "＋ Add something before it …", ""));
  for (const x of EXTRAS) if (x.menu !== false && x[dir].length && (!kind || x[dir].includes(kind))) select.append(new Option(x.label[dir], x.id));
  select.onchange = () => {
    const x = EXTRAS.find((e) => e.id === select.value);
    if (!x) return;
    addExtra(box, x);
    if (!x.own) again(); // (its editor is open)
  };
  area.append(select);
  return area;
}
