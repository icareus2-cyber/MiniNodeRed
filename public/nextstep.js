// ── What comes next? Programming with sentences ──────────────────────────────
// Right-click a box (or click its ＋): the menu lists what can be done with the value it
// sends, as sentences to fill in: “When it is [more than] [30], send 1, otherwise 0”.
// Choose one, and its box stands behind this one, wired. Then right-click that one, and
// so on. Only what suits the value is shown: a number, on / off, or a text.
// A sentence: say: words and fields in order; a field is { id, … } with options (a list),
// or a type and a first value. add(v): what is put there, for addExtra() (extras.js), or an
// error text; tune(n, v): the values into its code; name(v): what the box is called.
const THAN = { gt: "more than", gte: "at least", lt: "less than", lte: "at most" };
const SIGNS = { gt: ">", gte: ">=", lt: "<", lte: "<=" };
const num = (v) => String(v).trim() !== "" && Number.isFinite(Number(v));
const cFloat = (v) => (/[.e]/i.test(String(Number(v))) ? String(Number(v)) : Number(v).toFixed(1));
const spec = (label, x) => ({ ...x, label: { in: label, out: label } });
// Colours of an RGB LED (lib/rgbfw.js NAMES).
const COLOURS = { green: "green", red: "red", blue: "blue", yellow: "yellow", orange: "orange", purple: "purple", pink: "pink", cyan: "light blue", white: "white", off: "off (dark)" };
const colour = (id, value) => ({ id, options: COLOURS, value });
// The colours and the question into the code of the template "colour".
const colourCode = (n, yes, no, now) => {
  n.config.vars = n.config.vars.replace(/yes = "\w+"/, `yes = "${yes}"`).replace(/no = "\w+"/, `no = "${no}"`);
  n.config.message = n.config.message.replace("now = true;", () => `now = ${now};`);
};
// goes: "rgb": the box is a branch of its own that ends in the board's RGB LED (addColour()).
const STEPS = [
  {
    id: "when", pick: "On when it is more or less than …", kinds: ["number"],
    say: ["When it is", { id: "op", options: THAN, value: "gt" }, { id: "level", type: "number", value: 30 }, "→ send 1 (on), otherwise 0 (off)"],
    add: (v) => (num(v.level) ? spec("When", { code: "when" }) : "Fill in a number to compare with."),
    tune: (n, v) => {
      n.config.vars = n.config.vars.replace(/float level = [^;]*;/, `float level = ${cFloat(v.level)};`);
      n.config.message = n.config.message.replace(/ (>=|<=|>|<) level;/, ` ${SIGNS[v.op]} level;`);
    },
    name: (v) => `${THAN[v.op]} ${Number(v.level)}`,
  },
  {
    id: "through", pick: "Let it through only when it is …", kinds: ["number"],
    say: ["Only when it is", { id: "op", options: { ...THAN, eq: "exactly" }, value: "gt" }, { id: "level", type: "number", value: 30 }, "→ let the number through, otherwise nothing"],
    add: (v) => (num(v.level) ? spec("Only when", { node: "compare", config: { op: v.op, value: String(Number(v.level)) } }) : "Fill in a number to compare with."),
    name: (v) => `only ${{ ...THAN, eq: "exactly" }[v.op]} ${Number(v.level)}`,
  },
  {
    id: "thermostat", pick: "On above one number, off below another", kinds: ["number"],
    say: ["On above", { id: "on", type: "number", value: 30 }, "and off again below", { id: "off", type: "number", value: 28 }],
    add: (v) => (!num(v.on) || !num(v.off) ? "Fill in both numbers." : Number(v.off) > Number(v.on) ? "“Off below” must not be higher than “On above”." : spec("On and off", { code: "hysteresis" })),
    tune: (n, v) => {
      n.config.vars = n.config.vars.replace(/onAbove = [^;]*;/, `onAbove = ${cFloat(v.on)};`).replace(/offBelow = [^;]*;/, `offBelow = ${cFloat(v.off)};`);
    },
    name: (v) => `on ${Number(v.on)}, off ${Number(v.off)}`,
  },
  {
    id: "range", pick: "Change the range (0–4095 into 0–100)", kinds: ["number"],
    say: ["Turn", { id: "a", type: "number", value: 0 }, "to", { id: "b", type: "number", value: 4095 }, "into", { id: "c", type: "number", value: 0 }, "to", { id: "d", type: "number", value: 100 }],
    add: (v) => (![v.a, v.b, v.c, v.d].every(num) ? "Fill in all four numbers." : Number(v.a) === Number(v.b) ? "The first two numbers must differ." : spec("Range", { node: "scale", config: { inMin: Number(v.a), inMax: Number(v.b), outMin: Number(v.c), outMax: Number(v.d) } })),
    name: (v) => `to ${Number(v.c)}–${Number(v.d)}`,
  },
  {
    id: "average", pick: "Smooth it (average)", kinds: ["number"],
    say: ["Smooth it: the average of the last", { id: "n", type: "number", value: 10, min: 2, max: 100 }, "values"],
    add: (v) => (Number.isInteger(Number(v.n)) && v.n >= 2 && v.n <= 100 ? spec("Average", { code: "average" }) : "A whole number from 2 to 100."),
    tune: (n, v) => (n.config.vars = n.config.vars.replace(/const int N = \d+;/, `const int N = ${Number(v.n)};`)),
    name: (v) => `average of ${Number(v.n)}`,
  },
  {
    id: "onFor", pick: "Stay on for a time", kinds: ["digital"],
    say: ["When it goes on: stay on for", { id: "s", type: "number", value: 5, min: 0.1 }, "seconds, then off by itself"],
    add: (v) => (num(v.s) && v.s > 0 ? spec("On for a time", { node: "timer", config: { t2: Number(v.s) } }) : "Fill in the seconds."),
    name: (v) => `on for ${Number(v.s)} s`,
  },
  { id: "toggle", kinds: ["digital"], say: ["Press: on. Press again: off."], add: () => spec("On, off, on", { code: "toggle" }), name: () => "press on / off" },
  {
    id: "times", pick: "Act after so many times", kinds: ["digital"],
    say: ["Act after", { id: "n", type: "number", value: 3, min: 1 }, "times"],
    add: (v) => (Number.isInteger(Number(v.n)) && v.n >= 1 ? spec("Count", { node: "counter", config: { preset1: Number(v.n) } }) : "A whole number, 1 or more."),
    name: (v) => `after ${Number(v.n)} times`,
  },
  {
    id: "held", pick: "Only when held for a time", kinds: ["digital"],
    say: ["Only when it is held for", { id: "s", type: "number", value: 1, min: 0.1 }, "seconds"],
    add: (v) => (num(v.s) && v.s > 0 ? spec("Held", { code: "onDelay" }) : "Fill in the seconds."),
    tune: (n, v) => (n.config.message = n.config.message.replace(/startTimer\("delay", \d+\)/, `startTimer("delay", ${Math.round(v.s * 1000)})`)),
    name: (v) => `held ${Number(v.s)} s`,
  },
  { id: "invert", kinds: ["digital"], say: ["Turn it round: on becomes off, off becomes on"], add: () => spec("Turn round", { code: "invert" }), name: () => "turned round" },
  {
    // inputs: the other buttons and switches of the program, filled in by nextSteps()
    id: "both", goes: "both", pick: "Together with another button (and / or)", kinds: ["digital"],
    say: ["On when this", { id: "fn", options: { and: "and", or: "or", xor: "or, but not together with," }, value: "and" }, { id: "other", options: {}, inputs: true, value: "" }, "is on; otherwise off"],
    add: (v) => (v.other ? spec("Logic", { node: "logic", config: { fn: v.fn } }) : "Put a second button or switch on the board first."),
    name: (v) => ({ and: "both on", or: "one of them on", xor: "exactly one on" })[v.fn],
  },
  {
    id: "word", pick: "Only when it is a certain word", kinds: ["text"],
    say: ["Only when it", { id: "op", options: { eq: "is", neq: "is not", contains: "has in it" }, value: "eq" }, { id: "word", type: "text", value: "open" }, "→ let it through, otherwise nothing"],
    add: (v) => (String(v.word).trim() ? spec("Only when", { node: "compare", config: { op: v.op, value: String(v.word).trim() } }) : "Fill in the word."),
    name: (v) => `only “${String(v.word).trim().slice(0, 24)}”`,
  },
  {
    id: "field", pick: "Take one value out of a JSON message", kinds: ["text"],
    say: ["Take one value out of a JSON message, the one named", { id: "name", type: "text", value: "temperature" }],
    add: (v) => (/^[\w.[\]-]{1,60}$/.test(String(v.name).trim()) ? spec("One value", { code: "jsonValue" }) : "Its name: letters, digits, _ and -."),
    tune: (n, v) => (n.config.vars = n.config.vars.replace(/field = "[^"]*"/, `field = "${String(v.name).trim()}"`)),
    name: (v) => `value “${String(v.name).trim()}”`,
  },
  {
    id: "text", pick: "Put it into a text", kinds: ["number", "digital", "text"],
    say: ["Put it into a text:", { id: "t", type: "text", value: "Value: {{payload}}", wide: true }],
    add: (v) => (String(v.t).trim() ? spec("Text", { node: "template", config: { template: String(v.t) } }) : "Write the text; {{payload}} is where the value comes."),
    name: () => "in a text",
  },
  {
    id: "slow", pick: "Not too often", kinds: ["number", "text"],
    say: ["Not more often than once every", { id: "s", type: "number", value: 1, min: 0.1 }, "seconds"],
    add: (v) => (num(v.s) && v.s > 0 ? spec("Not too often", { node: "throttle", config: { interval: Math.max(1, Math.round(v.s * 1000)) } }) : "Fill in the seconds."),
    name: (v) => `once every ${Number(v.s)} s`,
  },
  {
    id: "colourWord", goes: "rgb", pick: "RGB LED: a colour for a certain word", kinds: ["text"],
    say: ["RGB LED", colour("yes", "green"), "when it is", { id: "word", type: "text", value: "open" }, "otherwise", colour("no", "off")],
    add: (v) => (!String(v.word).trim() ? "Fill in the word." : /["\\]/.test(v.word) ? 'The word cannot have " or \\ in it.' : spec("Colour", { code: "colour" })),
    tune: (n, v) => colourCode(n, v.yes, v.no, `value == "${String(v.word).trim()}"`),
    name: (v) => `${v.yes} when “${String(v.word).trim().slice(0, 24)}”`,
  },
  {
    id: "colourLevel", goes: "rgb", pick: "RGB LED: a colour above or below a number", kinds: ["number"],
    say: ["RGB LED", colour("yes", "red"), "when it is", { id: "op", options: THAN, value: "gt" }, { id: "level", type: "number", value: 30 }, "otherwise", colour("no", "green")],
    add: (v) => (num(v.level) ? spec("Colour", { code: "colour" }) : "Fill in a number to compare with."),
    tune: (n, v) => colourCode(n, v.yes, v.no, `value.toFloat() ${SIGNS[v.op]} ${cFloat(v.level)}`),
    name: (v) => `${v.yes} when ${THAN[v.op]} ${Number(v.level)}`,
  },
  {
    id: "colourOn", goes: "rgb", pick: "RGB LED: a colour for on, another for off", kinds: ["digital"],
    say: ["RGB LED", colour("yes", "green"), "when it is on,", colour("no", "off"), "when it is off"],
    add: () => spec("Colour", { code: "colour" }),
    tune: (n, v) => colourCode(n, v.yes, v.no, "value.toInt() != 0"),
    name: (v) => `${v.yes} when on`,
  },
  {
    id: "colourAny", goes: "rgb", pick: "RGB LED: one colour each time something comes", kinds: ["number", "digital", "text"],
    say: ["RGB LED", colour("yes", "green"), "each time something comes (it stays so)"],
    add: () => spec("Colour", { code: "colour" }),
    tune: (n, v) => colourCode(n, v.yes, "off", "true"),
    name: (v) => v.yes,
  },
];
const firstValues = (step) => Object.fromEntries(step.say.filter((p) => p.id).map((p) => [p.id, p.value]));
// A text may well hold a number (MQTT): then the sentences for numbers too.
const stepsFor = (kind) => STEPS.filter((s) => !kind || s.kinds.includes(kind) || (kind === "text" && ["when", "through"].includes(s.id)));
// When boxes are deleted, what stood behind them gets nothing any more: those go too, on
// and on, until a box that still gets a value from elsewhere. ids: the deleted ones (a
// Set, added to); stays(n): kept all the same (a lamp is still on the board).
function alsoGone(nodes, edges, ids, stays) {
  for (let more = true; more; ) {
    more = false;
    for (const n of nodes) {
      const into = ids.has(n.id) ? [] : edges.filter((e) => e.to === n.id);
      if (into.length && into.every((e) => ids.has(e.from)) && !stays(n)) ids.add(n.id), (more = true);
    }
  }
  return ids;
}
if (typeof module !== "undefined") module.exports = { radioPairs, STEPS, firstValues, stepsFor, alsoGone };
// Parts on the board, code you wrote yourself, and what a tick on the CPU put there (MQTT in
// and MQTT out …: a pair, which goes only when the tick does).
const staysAlone = (n) =>
  isPinNode(n) || nodeIsPart(n) || !!chipUseOf(n) || ["display", "status", "terminal-out"].includes(n.type) || (n.type === "arduino" && (ownCode(n) || (!n.extra && !codeUntouched(n) && !templateOf(n))));
// How many boxes went, in words for the message.
const goneWords = (count) => (count > 0 ? `, with ${count === 1 ? "the box" : `the ${count} boxes`} behind it that would get nothing` : "");

// The kind of value box n sends: "number", "digital", "text", or null (cannot be told).
function sendsKind(n) {
  const owner = n.extra ? extraOwner(n) : n;
  if (n.extra && owner && boxDir(owner) === "in") {
    let kind = extraKind(owner);
    for (const m of extrasOf(owner)) {
      const x = extraEntry(m);
      if (!x || x.own) kind = null;
      else if (x.gives !== undefined) kind = x.gives;
      if (m === n) return kind;
    }
    return kind;
  }
  if (n.type === "inject") return num(n.config.payload) ? (["0", "1"].includes(String(n.config.payload).trim()) ? null : "number") : "text";
  if (boxDir(n) === "in") return extraKind(n);
  if (["timer", "counter", "logic"].includes(n.type)) return "digital";
  if (n.type === "scale" || n.type === "threshold") return "number";
  return n.type === "template" ? "text" : null;
}
// Can something come behind it? Not behind an output at the end of the line, or a box
// that stands before one.
const canGoOn = (n) => {
  if (typeof PANE !== "undefined" && PANE) return false; // 🧪 Test board: tried there, changed in the editor
  if (catalog[n.type]?.standalone || catalog[n.type]?.sink || periBoard()?.linux) return false;
  const owner = n.extra ? extraOwner(n) : n;
  return !!owner && boxDir(owner) !== "out" && !!(boxDir(owner) === "in" || !fromBoard(owner));
};
// A button to GND gives 0 while pressed; “Turn it round” right behind it makes that 1. For
// you that is the button: what comes next, comes behind it.
function pressedEnd(n) {
  const first = !n.extra && boxDir(n) === "in" && extraTurned(n) && extrasOf(n)[0];
  return first && extraEntry(first)?.id === "invert" ? first : n;
}
// A sensor wired to a lamp got a limit of its own (sources.js fitWire()). Once a sentence
// says when it goes on (1 / 0 comes out), that limit would only stand in the way.
function dropLimits(owner) {
  const end = boxDir(owner) === "in" ? extraEnd(owner) : null;
  if (!end?.extra || sendsKind(end) !== "digital") return;
  for (const e of flow.edges.filter((x) => x.from === end.id)) {
    const m = flow.nodes.find((x) => x.id === e.to);
    const first = m?.extra && extraEntry(m)?.id === "threshold" && /float level = 25\.0;/.test(m.config.vars);
    if (first && flow.edges.filter((x) => x.to === m.id).length === 1) removeExtra(m, true);
  }
}
// Puts the sentence's box behind n. → an error text, or the new box.
function addStep(n, step, v) {
  const x = step.add(v);
  if (typeof x === "string") return x;
  if (step.goes === "rgb") return addColour(n, step, v, x);
  if (step.goes === "both") return addBoth(n, step, v, x);
  n = pressedEnd(n);
  if (chipFlow().nodes.length >= 64) return "The program has 64 boxes, the most a chip takes.";
  const before = new Set(flow.nodes);
  const owner = n.extra ? extraOwner(n) : n;
  if (boxDir(owner) === "in") addExtra(owner, x, false, n);
  else addBehind(n, x);
  const made = flow.nodes.find((m) => !before.has(m));
  if (!made) return "It could not be added.";
  step.tune?.(made, v);
  dropLimits(owner);
  // What it is wired to makes room (a limit in front of a lamp too).
  const mine = new Set([owner, ...(boxDir(owner) === "in" ? extrasOf(owner) : [made])]);
  const last = Math.max(...[...mine].map((m) => m.x)) + 190;
  const next = flow.edges.filter((e) => [...mine].some((m) => m.id === e.from)).map((e) => flow.nodes.find((m) => m.id === e.to)).filter((m) => m && !mine.has(m) && onTab(m));
  const by = last - Math.min(...next.map((m) => m.x));
  if (next.length && by > 0 && Number.isFinite(by)) {
    const from = Math.min(...next.map((m) => m.x)) - 5;
    for (const m of flow.nodes) if (!mine.has(m) && onTab(m) && m.x >= from) m.x = Math.min(1200, m.x + by);
  }
  const base = made.label.split(" · ")[0];
  made.label = `${base} · ${step.name(v)}`.slice(0, 100);
  changed();
  render();
  // A long row ends at the edge of the canvas: what would lie on another box goes to a free place.
  let moved = false;
  for (const m of flow.nodes.filter(onTab)) {
    const area = nodeArea(m);
    if (flow.nodes.some((o) => o !== m && onTab(o) && flow.nodes.indexOf(o) < flow.nodes.indexOf(m) && Math.abs(o.x - m.x) < area.w - 10 && Math.abs(o.y - m.y) < area.h - 10)) Object.assign(m, freeSpot(area, m)), (moved = true);
  }
  if (moved) render();
  selectNodes([made.id], made.id);
  showNodesInView([made]);
  return made;
}
// The other inputs that are on or off, for “together with”.
const otherSwitches = (n) => {
  const owner = n.extra ? extraOwner(n) : n;
  return chipFlow().nodes.filter((m) => !m.extra && m !== owner && boxDir(m) === "in" && extraKind(m) === "digital");
};
// Two inputs into one Logic box. What the first one switched, the Logic box switches now.
function addBoth(n, step, v, x) {
  const owner = n.extra ? extraOwner(n) : n;
  const other = flow.nodes.find((m) => m.id === v.other);
  if (!other) return "Choose the other button.";
  if (chipFlow().nodes.length + 3 > 64) return "The program has 64 boxes, the most a chip takes.";
  remember(`${nodeTitle(owner)} together with ${nodeTitle(other)}`);
  // Pressed is 0 at a button to GND: turned round first, so that on means pressed.
  for (const m of [owner, other]) if (extraTurned(m) && !extrasOf(m).length) addExtra(m, EXTRAS.find((e) => e.id === "invert"), true);
  const a = boxDir(owner) === "in" ? extraEnd(owner) : n,
    b = extraEnd(other);
  const made = { id: newNodeId(), ...(n.tab ? { tab: n.tab } : {}), type: "logic", label: `${nodeTitle(owner)} ${{ and: "and", or: "or", xor: "xor" }[v.fn]} ${nodeTitle(other)}`.slice(0, 100), x: Math.min(1200, Math.max(a.x, b.x) + 190), y: Math.round((a.y + b.y) / 2), config: { ...Object.fromEntries(catalog.logic.fields.map((f) => [f.key, f.default])), ...x.config } };
  made.name = autoName(made);
  const after = new Set(flow.edges.filter((e) => e.from === a.id).map((e) => e.to));
  flow.edges = flow.edges.filter((e) => !(e.from === b.id && after.has(e.to)));
  for (const e of flow.edges) if (e.from === a.id) (e.from = made.id), delete e.port;
  flow.nodes.push(made);
  flow.edges.push({ from: a.id, to: made.id }, { from: b.id, to: made.id });
  // What it switches makes room to the right.
  for (const m of flow.nodes) if (after.has(m.id) && m.x < made.x + 190) m.x = Math.min(1200, made.x + 190);
  changed();
  render();
  clearOfOthers(made);
  selectNodes([made.id], made.id);
  showNodesInView([made]);
  return made;
}
// A colour for the RGB LED: a new branch behind n (what goes on to Debug or MQTT stays as
// it is), with the LED at its end: the one on the board, or the part that is there already.
function addColour(n, step, v, x) {
  const board = periBoard();
  if (chipFlow().nodes.length + 2 > 64) return "The program has 64 boxes, the most a chip takes.";
  const own = Object.keys(board?.notes || {}).map(Number).find((g) => /onboard RGB LED/.test(board.notes[g]));
  let part = chipParts().find((p) => p.type === "rgbled");
  if (!part && own === undefined) return "This board has no RGB LED of its own. Put an “RGB LED / strip” on the board first (Peripheral devices).";
  if (!part && pinsTaken().has(own)) return `The board's RGB LED is on GPIO ${own}, and another part uses that pin.`;
  const from = extraEnd(n.extra ? extraOwner(n) : n) || n;
  remember(`add an RGB LED colour after ${nodeTitle(n)}`);
  part ||= addPart("rgbled", { name: "RGB LED", pins: { pin: own } }, true).part;
  const put = (type, more, at) => {
    const m = { id: newNodeId(), ...(n.tab ? { tab: n.tab } : {}), type, ...at, config: Object.fromEntries(catalog[type].fields.map((f) => [f.key, f.default])), ...more };
    flow.nodes.push(m);
    return m;
  };
  const near = { x: Math.min(990, from.x + 190), y: Math.min(740, from.y + 110) };
  const made = put("arduino", { label: `RGB LED · ${step.name(v)}`.slice(0, 100) }, near);
  Object.assign(made.config, fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === x.code), null));
  made.config.vars = `// Added to ${templateNote(nodeTitle(n))}\n${made.config.vars}`;
  step.tune(made, v);
  made.name = autoName(made);
  let led = flow.nodes.find((m) => m.type === "pin-out" && pinNodeSignal(m)?.part.id === part.id);
  const newLed = !led;
  if (newLed) {
    led = put("pin-out", { label: "RGB LED" }, { x: near.x + 200, y: near.y });
    setPinSignal(led, { part, sig: partSignals(part, board).find((s) => s.dir === "out") });
    led.name = autoName(led);
  }
  flow.edges.push({ from: from.id, to: made.id }, { from: made.id, to: led.id });
  changed();
  render();
  clearOfOthers(made);
  if (newLed) clearOfOthers(led);
  selectNodes([made.id], made.id);
  showNodesInView([made, led]);
  toast(`Added: ${nodeTitle(n)} → RGB LED (GPIO ${part.pins.pin})`);
  return made;
}
// Behind a box you put there yourself (not a part's): in its wires, to the right of it.
function addBehind(n, x) {
  remember(`add “${x.label.in}” after ${nodeTitle(n)}`);
  const type = x.node || "arduino";
  const made = { id: newNodeId(), ...(n.tab ? { tab: n.tab } : {}), type, label: nodeTitle(n), x: Math.min(1200, n.x + 190), y: n.y, config: { ...Object.fromEntries(catalog[type].fields.map((f) => [f.key, f.default])), ...x.config } };
  if (x.code) {
    Object.assign(made.config, fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === x.code), null));
    made.config.vars = `// Added to ${templateNote(nodeTitle(n))}\n${made.config.vars}`;
  }
  made.name = autoName(made);
  flow.nodes.push(made);
  for (const e of flow.edges) if (e.from === n.id && !e.port) e.from = made.id;
  flow.edges.push({ from: n.id, to: made.id });
  render();
  clearOfOthers(made);
}
// The part of the right-click menu (app.js) for box n; close: takes the menu away. After a
// choice the menu stays and asks on, for the box just added, until you say Done.
function nextSteps(n, close) {
  const area = el("div", "next-steps");
  const radio = radioLinks(n, close);
  if (!canGoOn(n)) return radio;
  const kind = sendsKind(n);
  const words = { number: "a number", digital: "on / off", text: "a text" }[kind];
  area.append(el("div", "ai-menu-title", `${nodeTitle(n)}${words ? ` sends ${words}` : ""}. What next?`));
  // A knob or a sensor: how often it sends is its own setting, no box behind it.
  const source = n.extra ? extraOwner(n) : n;
  const polled = !!source && isPolled(source);
  if (polled && !n.extra) area.append(everyRow([source]));
  for (const step of stepsFor(kind)) {
    if (step.id === "slow" && polled) continue;
    if (step.goes === "both" && !otherSwitches(n).length) continue; // nothing to go with
    const row = el("form", "next-row");
    row.dataset.step = step.id;
    // First its name, as in a drop-down list; chosen, the sentence to fill in. Without
    // anything to fill in, it is added at once.
    const ask = step.say.length > 1;
    const pick = el("button", "next-pick", step.pick || step.say[0]);
    pick.type = ask ? "button" : "submit";
    row.append(pick);
    if (ask) {
      pick.setAttribute("aria-expanded", "false");
      pick.onclick = () => {
        const open = !row.classList.contains("open");
        for (const r of area.querySelectorAll(".next-row.open")) r.classList.remove("open"), r.querySelector(".next-pick").setAttribute("aria-expanded", "false");
        row.classList.toggle("open", open);
        pick.setAttribute("aria-expanded", String(open));
        if (open) row.querySelector("input")?.select();
        const menu = area.closest(".ai-menu");
        if (menu) keepMenuIn(menu);
      };
    }
    const fields = {};
    for (const part of ask ? step.say : []) {
      if (typeof part === "string") {
        row.append(el("span", "", part));
        continue;
      }
      let input;
      if (part.options) {
        input = el("select");
        for (const [value, text] of part.inputs ? otherSwitches(n).map((m) => [m.id, nodeTitle(m)]) : Object.entries(part.options)) input.append(new Option(text, value));
      } else {
        input = Object.assign(el("input", part.wide ? "wide" : part.type === "text" ? "word" : ""), { type: part.type, autocomplete: "off", spellcheck: false });
        if (part.type === "number") Object.assign(input, { step: "any", min: part.min ?? "", max: part.max ?? "" });
      }
      if (!part.inputs) input.value = part.value;
      input.setAttribute("aria-label", part.id);
      fields[part.id] = input;
      row.append(input);
    }
    const go = Object.assign(el("button", "next-add", "＋ Add"), { type: "submit" });
    const why = el("p", "next-why");
    why.hidden = true;
    row.noValidate = true;
    if (ask) row.append(go);
    row.append(why);
    row.onsubmit = (event) => {
      event.preventDefault();
      const wrong = addStep(n, step, Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.value])));
      if (typeof wrong !== "string") {
        if (step.goes === "rgb") return close(); // it ends in the LED: nothing comes behind it
        const menu = area.closest(".ai-menu");
        const done = el("button", "next-done", "✓ Done");
        done.onclick = close;
        const more = nextSteps(wrong, close);
        if (!menu || !more) return close();
        menu.replaceChildren(el("div", "next-so-far", `✓ ${nodeTitle(wrong)}`), more, done);
        menu.scrollTop = 0;
        keepMenuIn(menu);
        return;
      }
      why.textContent = wrong;
      why.hidden = false;
    };
    area.append(row);
  }
  const owner = n.extra ? extraOwner(n) : n;
  if (boxDir(owner) === "in") {
    const own = el("button", "next-own", "{} My own C/C++");
    own.onclick = () => (close(), codeAfter(owner));
    area.append(own);
  }
  // Where the value goes: the outputs on the board.
  const outs = chipFlow().nodes.filter((m) => !m.extra && m !== n && (boxDir(m) === "out" || m.type === "camera") && m !== owner && !flow.edges.some((e) => e.from === extraEnd(owner).id && e.to === extraEnd(m).id));
  if (outs.length) {
    area.append(el("div", "ai-menu-title", "Send it to"));
    for (const m of outs) {
      const b = el("button", "next-to", `→ ${nodeTitle(m)}`);
      b.onclick = () => {
        close();
        connectNodes(boxDir(owner) === "in" ? owner : n, m);
        render();
      };
      area.append(b);
    }
  }
  if (radio) area.append(radio);
  return area;
}
// ── MQTT out to MQTT in ──
// No wire goes between them: they meet when both have the same topic, which nobody sees.
// The menu of either one lists the others that do not meet it yet; a click gives the one
// that listens the topic (and the protocol) of the one that sends.
const radioSends = (n) => ({ topic: n.config.topic, protocol: n.config.protocol || "mqtt" });
// Every one that could meet n: [{ from, to }], without those that do, and without a circle
// (what comes in would go out to itself, for ever).
function radioPairs(nodes, edges, n) {
  const kinds = { "mqtt-out": "mqtt-in", "mqtt-in": "mqtt-out" };
  if (!kinds[n.type]) return [];
  const behind = (id) => {
    const seen = new Set([id]);
    for (const at of seen) for (const e of edges) if (e.from === at) seen.add(e.to);
    return seen;
  };
  return nodes
    .filter((m) => m.type === kinds[n.type])
    .map((m) => (n.type === "mqtt-out" ? { from: n, to: m } : { from: m, to: n }))
    .filter(({ from, to }) => {
      const a = radioSends(from), b = radioSends(to);
      return a.topic && a.protocol !== "i2c" && (a.topic !== b.topic || a.protocol !== b.protocol) && !behind(to.id).has(from.id);
    });
}
function radioLinks(n, close) {
  if (typeof PANE !== "undefined" && PANE) return null;
  const pairs = radioPairs(chipFlow().nodes, chipFlow().edges, n);
  if (!pairs.length) return null;
  const area = el("div", "next-radio");
  area.append(el("div", "ai-menu-title", n.type === "mqtt-in" ? "Receive what this one sends" : "Let this one receive it"));
  for (const { from, to } of pairs) {
    const b = el("button", "next-to", n.type === "mqtt-in" ? `← ${nodeTitle(from)}` : `→ ${nodeTitle(to)}`);
    b.title = `Both then use the topic ${from.config.topic}`;
    b.onclick = () => {
      close();
      const real = flow.nodes.find((x) => x.id === to.id);
      remember(`let ${nodeTitle(to)} receive ${nodeTitle(from)}`);
      Object.assign(real.config, radioSends(from));
      changed();
      render();
      selectNodes([real.id], real.id);
      toast(`${nodeTitle(from)} → ${nodeTitle(real)}: both use the topic ${from.config.topic} now`);
    };
    area.append(b);
  }
  return area;
}
// The ＋ on a box: the same list, without copy and paste. For who does not think of the
// right mouse button, and for a finger on a phone.
function nextButton(n) {
  if (!canGoOn(n)) return null;
  const b = el("button", "next-plus", "＋");
  b.title = "What next? Add a step behind this box (or right-click it)";
  b.onpointerdown = (event) => event.stopPropagation();
  b.onclick = (event) => {
    event.stopPropagation();
    document.querySelector(".ai-menu")?.remove();
    const menu = el("div", "ai-menu canvas-menu");
    menu.append(nextSteps(n, () => menu.remove()));
    placeMenu(menu, event.clientX, event.clientY);
  };
  return b;
}
function placeMenu(menu, x, y) {
  document.body.append(menu);
  menu.style.left = x + "px";
  menu.style.top = y + "px";
  keepMenuIn(menu);
}
// Moves it up or left when it has grown over the edge of the window.
function keepMenuIn(menu) {
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - r.width - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(r.top, innerHeight - r.height - 8)) + "px";
}
