// ── Undo: every edit of the flow, newest last ──
// changed() (app.js) is called after each edit. The flow is then compared with how it
// was before (undoBase), and that earlier state is kept as one undo step. Typing in one
// field, or several edits of it in a row, is one step. remember(what), called before an
// edit, makes a step with a name of its own; the edit that follows joins it.
const UNDO_KEYS = ["nodes", "edges", "tabs", "parts", "places", "phone", "words", "uses", "watchdog"];
const UNDO_STEPS = 100;
const UNDO_CHARS = 30e6; // of all steps together (a large project's steps are large)
const UNDO_PAUSE = 2000; // ms: edits of the same field closer together are one step
const undoStack = []; // { what, tab, chip, flow: JSON text }
let undoBase = null; // { owner: the flow object, tab, chip, flow: JSON text }
let undoTimer = null;
let undoNamed = false; // remember() made the step of the edit under way
let undoLast = { key: "", at: 0 };

const undoText = (f) => JSON.stringify(Object.fromEntries(UNDO_KEYS.map((k) => [k, f[k]])));
// The flow as it is now is what the next edit is compared with.
function undoRebase() {
  clearTimeout(undoTimer);
  undoTimer = null;
  undoNamed = false;
  undoLast = { key: "", at: 0 };
  undoBase = { owner: flow, tab: currentTab, flow: undoText(flow) };
}
// Another flow was opened: undo works within one flow.
function undoClear() {
  undoStack.length = 0;
  undoRebase();
  undoButton();
}
// What differs between two states: { key, what }. key is the same for edits of the same
// thing ("" = never joined); null: no difference.
function undoDiff(a, b) {
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  for (const [list, word] of [["tabs", "tab"], ["nodes", "node"], ["parts", "part"]]) {
    const was = new Map((a[list] || []).map((x) => [x.id, x]));
    const now = new Map((b[list] || []).map((x) => [x.id, x]));
    const name = (x) => x.label || x.name || word;
    const say = (verb, xs) => `${verb} ${xs.length > 1 ? `${xs.length} ${word}s` : name(xs[0])}`;
    const added = [...now.values()].filter((x) => !was.has(x.id));
    const gone = [...was.values()].filter((x) => !now.has(x.id));
    if (added.length) return { key: "", what: say("add", added) };
    if (gone.length) return { key: "", what: say("delete", gone) };
    const edited = [...now.values()].filter((x) => !same(x, was.get(x.id)));
    if (!edited.length) continue;
    const place = ({ x, y, ...rest }) => rest;
    if (edited.every((x) => same(place(x), place(was.get(x.id))))) return { key: "", what: say("move", edited) };
    const x = edited[0];
    const old = was.get(x.id);
    const differ = (p, q) => [...new Set([...Object.keys(p || {}), ...Object.keys(q || {})])].filter((k) => !same(p?.[k], q?.[k]));
    const fields = differ(old, x).flatMap((k) => (k === "config" ? differ(old.config, x.config) : [k]));
    return { key: edited.length > 1 ? "" : `${x.id}:${fields.sort()}`, what: say("change", edited) };
  }
  if (!same(a.edges, b.edges)) {
    const more = (b.edges || []).length - (a.edges || []).length;
    return { key: "", what: more > 0 ? "add a connection" : more < 0 ? "delete a connection" : "change a connection" };
  }
  if (!same(a.words, b.words)) return { key: "words", what: "change the text" };
  if (!same(a.watchdog, b.watchdog)) return { key: "", what: "change the watchdog" };
  if (!same(a.uses, b.uses)) return { key: "", what: "change what the chip uses" };
  if (!same(a.phone, b.phone)) return { key: "", what: b.phone ? "add the phone" : "remove the phone" };
  if (!same(a.places, b.places)) return { key: "", what: "move a part" };
  return same(a, b) ? null : { key: "", what: "change the flow" };
}
// changed() calls this: the edit may still be under way, so it is looked at just after.
function undoEdited() {
  undoTimer ??= setTimeout(undoSettle, 0);
}
function undoSettle() {
  clearTimeout(undoTimer);
  undoTimer = null;
  const named = undoNamed;
  // Another flow object (saved, opened): nothing of it to compare with yet.
  if (undoBase?.owner !== flow) return undoRebase();
  const now = undoText(flow);
  if (now === undoBase.flow) return;
  if (named) undoLast = { key: "", at: 0 };
  else {
    const d = undoDiff(JSON.parse(undoBase.flow), JSON.parse(now));
    const at = Date.now();
    const joins = d?.key && d.key === undoLast.key && at - undoLast.at < UNDO_PAUSE;
    if (d && !joins) undoPush({ what: d.what, tab: undoBase.tab, flow: undoBase.flow });
    undoLast = { key: d?.key || "", at };
  }
  undoNamed = false;
  undoBase = { owner: flow, tab: currentTab, flow: now };
}
function undoPush(step) {
  undoStack.push(step);
  let chars = undoStack.reduce((n, s) => n + s.flow.length, 0);
  while (undoStack.length > UNDO_STEPS || (chars > UNDO_CHARS && undoStack.length > 1)) chars -= undoStack.shift().flow.length;
  undoButton();
}
// Within asOneStep(): what is done there belongs to the step under way.
let undoHeld = false;
function asOneStep(run) {
  const was = undoHeld;
  undoHeld = true;
  try {
    return run();
  } finally {
    undoHeld = was;
  }
}
function remember(what) {
  if (undoHeld) return;
  undoSettle(); // an edit just before this one is a step of its own
  undoPush({ what, tab: currentTab, flow: undoText(flow) });
  undoBase = { owner: flow, tab: currentTab, flow: undoStack.at(-1).flow };
  undoNamed = true;
}
function undoButton() {
  const last = undoStack.at(-1);
  $("undo").disabled = !last;
  $("undo").title = last ? `Undo: ${last.what} (Ctrl+Z)` : "Nothing to undo yet (Ctrl+Z)";
}
function undo() {
  undoSettle();
  const last = undoStack.pop();
  if (!last) return toast("Nothing to undo.");
  closeNodePopup(true); // its fields belong to the flow as it was
  const was = JSON.parse(last.flow);
  for (const key of UNDO_KEYS)
    if (was[key] === undefined) delete flow[key];
    else flow[key] = was[key];
  // A board design had taken the place of this project (examples.js addDesign()).
  if (last.project) {
    for (const [key, v] of Object.entries(last.project))
      if (v === undefined) delete flow[key];
      else flow[key] = v;
    $("flowName").value = flow.name;
    showFlowInUrl();
    showExampleTag();
    updateTestsButton();
  }
  currentTab = last.tab;
  selectedLink = pending = null;
  alsoSelected = new Set();
  if (!flow.nodes.some((n) => n.id === selected)) selected = null;
  if (selected || !flow.parts?.some((p) => p.id === selectedPart)) selectedPart = null;
  changed();
  render();
  if (!$("nodePanel").hidden) showNode();
  undoRebase();
  undoButton();
  toast(`Undone: ${last.what}.`);
}
if (typeof module === "object") module.exports = { undoDiff };
