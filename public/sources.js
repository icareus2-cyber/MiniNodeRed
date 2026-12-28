// ── What controls an output: chosen on the board ─────────────────────────────
// Every output (an LED, a motor, a display, MQTT out …) lists everything that comes into
// the chip; a tick wires the two in the CPU program. What has to stand between them comes
// by itself: a limit between a temperature and a lamp, a range between a knob and a servo,
// a turn-round for a button that gives 0 while it is pressed. So the program is complete
// once the board is drawn, and the right side shows it, with its settings.
//
// What goes in front of an output for a value of this kind: → "limit", "scale", "turn" or "".
// gives / takes: "digital", "number", "text" or null (anything).
function fitBetween({ gives, takes, turned = false }) {
  if (takes === "digital" && gives === "number") return "limit";
  if (takes === "digital" && gives === "digital" && turned) return "turn";
  if (takes === "number" && gives === "digital") return "scale";
  return "";
}
// The top of an output's range, by its signal; null: values go in as they are.
const topOf = (key) => ({ brightness: 255, angle: 180, percent: 100, speed: 100 })[key] || null;
if (typeof module !== "undefined") module.exports = { fitBetween, topOf };

// Which entry of EXTRAS a box in a chain is.
const extraEntry = (n) =>
  n.type === "arduino"
    ? EXTRAS.find((x) => x.code && String(n.config.vars || "").includes(`// ${CODE_TEMPLATES.find((t) => t.key === x.code).label}. `))
    : EXTRAS.find((x) => x.node === n.type);
const JOINS = ["allOn", "anyOn"];
const isJoin = (n) => n.type === "arduino" && JOINS.includes(extraEntry(n)?.id);
// The kind of value at the end of an input with what was added to it.
function givesKind(box) {
  let kind = extraKind(box);
  for (const n of extrasOf(box)) {
    const x = extraEntry(n);
    if (!x || x.own) return null;
    if (x.gives !== undefined) kind = x.gives;
  }
  return chipUseOf(box) || box.type === "terminal" || box.type === "inject" ? (extrasOf(box).length ? kind : null) : kind;
}
const takesKind = (box) => {
  const first = extrasOf(box)[0];
  if (!first) return extraKind(box);
  const x = extraEntry(first);
  return !x || x.own || ["packAll", "template", "throttle", "scale"].includes(x.id) ? null : ["threshold", "hysteresis", "when"].includes(x.id) ? "number" : "digital";
};
const signalOf = (box) => (isPinNode(box) ? pinNodeSignal(box, periBoard()) : null);

// The C/C++ box the board puts between everything (⚙ Gen code → Write it yourself).
const isHub = (n) => n?.type === "arduino" && !n.extra && codeUntouched(n);
// The inputs that control this output, wired straight or through what was added to them.
const sourceWire = (box, c) => flow.edges.find((e) => e.from === extraEnd(c).id && e.to === extraEnd(box).id);
const sourcesOf = (box) => packChoices(box).filter((c) => sourceWire(box, c));
// Does the program do something already? (⚙ Gen code or ⟳ Update code)
const hasProgram = () => flow.nodes.length > 0 && (!noLogic() || flow.nodes.some((n) => boxDir(n) === "out" && sourcesOf(n).length));

// Puts what is needed between input a and output b, before the wire. → a reason not to
// connect, or "" ; notes: what was added, to tell.
function fitWire(a, b, notes) {
  const free = !flow.edges.some((e) => e.to === extraEnd(b).id && !isHub(flow.nodes.find((n) => n.id === e.from)));
  const unused = !flow.edges.some((e) => e.from === extraEnd(a).id && !isHub(flow.nodes.find((n) => n.id === e.to)));
  const add = (box, id, config) => {
    addExtra(box, { ...EXTRAS.find((x) => x.id === id), ...(config ? { config } : {}) }, true);
  };
  const turned = extraTurned(a) && !extrasOf(a).length;
  const need = fitBetween({ gives: givesKind(a), takes: takesKind(b), turned });
  const turn = () => {
    // (at the button, unless something else reads it as it is)
    if (unused || !free) add(a, "invert");
    else add(b, "invert");
    notes.push(`pressed = on (this button gives 0 while pressed, so “Turn it round” was added)`);
  };
  if (need === "turn") turn();
  if (need === "limit") {
    if (free) add(b, "threshold");
    else if (unused) add(a, "threshold");
    else return `${nodeTitle(a)} gives a number, and ${nodeTitle(b)} goes on or off. Select ${nodeTitle(a)} and add “Limit” to it first.`;
    notes.push("a limit was added: set from which value it goes on");
  }
  const top = topOf(signalOf(b)?.sig.key);
  if (top && !extrasOf(b).length && free) {
    if (need === "scale") {
      if (turned) turn();
      if (extrasOf(b).length === 0 || extraEntry(extrasOf(b)[0])?.id === "invert") add(b, "scale", { inMin: 0, inMax: 1, outMin: 0, outMax: top });
      notes.push(`on = ${top}, off = 0`);
    } else if (signalOf(a)?.part.type === "potentiometer" && !extrasOf(a).length) {
      // 0 to 255 (brightness) is just what the chip gives at 8 bits: a setting of the knob,
      // no box. Not when something else reads the knob too: that wants the fine steps.
      if (top === 255 && unused && [undefined, "", "native"].includes(a.config.bits)) {
        a.config.bits = "8";
        notes.push(`${nodeTitle(a)} is read as 0 to 255 (its Resolution: 8 bits), just what ${nodeTitle(b)} takes`);
        return "";
      }
      const max = 2 ** (Number(a.config.bits) || (periBoard()?.family === "esp8266" ? 10 : 12)) - 1;
      add(b, "scale", { inMin: 0, inMax: max, outMin: 0, outMax: top });
      notes.push(`the whole turn of ${nodeTitle(a)} is 0 to ${top}`);
    }
  }
  if (takesKind(b) === "number" && ["threshold", "hysteresis", "when"].includes(extraEntry(extrasOf(b)[0] || { type: "" })?.id) && givesKind(a) !== "number")
    return `${nodeTitle(b)} looks at a level now. Take that limit out here and add it at the sensor: then ${nodeTitle(a)} can control ${nodeTitle(b)} too.`;
  return "";
}
// Before a wire to the camera's trigger: a button to GND gives 0 while pressed, and a
// sensor's number needs a limit. Both are put behind the input.
function fitTrigger(a, notes) {
  const unused = !flow.edges.some((e) => e.from === extraEnd(a).id);
  const add = (id) => addExtra(a, EXTRAS.find((x) => x.id === id), true);
  if (extraTurned(a) && !extrasOf(a).length) {
    if (!unused) return `${nodeTitle(a)} gives 0 while pressed. Select it and add “Turn it round” first.`;
    add("invert");
    notes.push("pressed = a picture (“Turn it round” was added)");
  } else if (givesKind(a) === "number") {
    if (!unused) return `${nodeTitle(a)} gives a number. Select it and add “Limit” first.`;
    add("threshold");
    notes.push("a limit was added: set from which value it takes a picture");
  }
  return "";
}
// In the camera's Properties: what makes it take a picture.
function triggerBlock(cam, again) {
  const area = el("div", "extras sources");
  area.append(el("div", "group-label", "WHAT TAKES THE PICTURE"));
  const every = Number(cam.config.every) || 0;
  const wired = flow.edges.some((e) => e.to === cam.id);
  area.append(el("p", "muted", wired ? "What is ticked or wired here." : every ? `Nothing ticked: it takes one by itself every ${every} ms.` : "Nothing yet: tick something, or set a time in “With nothing on its trigger”."));
  for (const c of packChoices(cam).filter((n) => n !== cam)) {
    const wire = () => flow.edges.find((e) => e.from === extraEnd(c).id && e.to === cam.id);
    const label = el("label", "pack-tick");
    const tick = Object.assign(el("input"), { type: "checkbox", checked: !!wire() });
    tick.onchange = () => {
      if (tick.checked) connectNodes(c, cam);
      else {
        remember(`disconnect ${nodeTitle(c)} from ${nodeTitle(cam)}`);
        const gone = wire();
        flow.edges = flow.edges.filter((e) => e !== gone);
        changed();
      }
      render();
      again();
    };
    label.append(tick, document.createTextNode(` ${nodeTitle(c)}`));
    area.append(label);
  }
  return area;
}
// The count an “all of them” box needs follows its wires.
function syncJoins() {
  for (const n of flow.nodes)
    if (n.extra && n.type === "arduino" && /^const int inputs = \d+;$/m.test(n.config.vars || "")) {
      const count = Math.max(1, new Set(flow.edges.filter((e) => e.to === n.id).map((e) => e.from)).size);
      n.config.vars = n.config.vars.replace(/^const int inputs = \d+;$/m, `const int inputs = ${count};`);
    }
}
// ── In Properties of an output ──
function sourcesBlock(box, again, title = "") {
  if (box.type === "camera") return periBoard()?.linux ? null : triggerBlock(box, again);
  if (boxDir(box) !== "out" || periBoard()?.linux) return null;
  const area = el("div", "extras sources");
  const text = !signalOf(box) || extraKind(box) === "text";
  area.append(el("div", "group-label", `${text ? "WHAT IT GETS" : "WHAT CONTROLS IT"}${title ? " · " + title.toUpperCase() : ""}`));
  const choices = packChoices(box);
  if (!choices.length) area.append(el("p", "muted", "Add a button, a sensor … on the board: it appears here to tick."));
  const chain = extrasOf(box);
  if (chain.some(isPack)) area.append(el("p", "muted", "The other side asks for a value by the name in front."));
  for (const c of choices) {
    const label = el("label", "pack-tick");
    const tick = Object.assign(el("input"), { type: "checkbox", checked: !!sourceWire(box, c) });
    tick.onchange = () => {
      if (tick.checked) {
        if (chain.some((n) => isPack(n) || isJoin(n)) && sourcesOf(box).length >= 8) toast("8 at most.");
        else connectNodes(c, box);
      } else {
        remember(`disconnect ${nodeTitle(c)} from ${nodeTitle(box)}`);
        const wire = sourceWire(box, c);
        flow.edges = flow.edges.filter((e) => e !== wire);
        changed();
      }
      render();
      again();
    };
    label.append(tick, ...(chain.some(isPack) ? [el("b", "", extraEnd(c).name)] : []), document.createTextNode(` ${nodeTitle(c)}`));
    area.append(label);
  }
  const now = sourcesOf(box);
  const known = new Set(now.map((c) => extraEnd(c).id));
  for (const e of flow.edges.filter((e) => e.to === extraEnd(box).id && !known.has(e.from))) {
    const n = flow.nodes.find((m) => m.id === e.from);
    if (n) area.append(el("p", "muted", `Also from the program: ${n.name}${isHub(n) ? " (an empty C/C++ box: a tick here takes its place)" : ""}`));
  }
  const join = chain.find(isJoin);
  if (join || (now.length > 1 && takesKind(box) === "digital")) {
    const label = el("label", "", "When there are several");
    const select = el("select");
    select.append(new Option("The last one that changes decides", ""), new Option("All of them must be on (AND)", "allOn"), new Option("Any one of them on (OR)", "anyOn"));
    select.value = join ? extraEntry(join).id : "";
    select.onchange = () => {
      remember(`change what controls ${nodeTitle(box)}`);
      if (join) removeExtra(join, true);
      if (select.value) addExtra(box, EXTRAS.find((x) => x.id === select.value), true);
      again();
    };
    label.append(select);
    area.append(label);
  }
  return area;
}

// ── The former NODES tab, for who wants to put boxes in by hand ──
if (typeof document !== "undefined")
  $("moreBoxes").onclick = () => {
    moreBoxes = true;
    buildPalette();
    updatePalette();
    showPaletteTab("library");
  };
