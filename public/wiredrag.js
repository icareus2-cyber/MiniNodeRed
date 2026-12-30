// ── Wires: drag from a box's dot to another box (or click one dot, then the other) ──
// An untouched C/C++ box is the one the board put between all inputs and outputs
// (peripherals.js autoBoxes()). A wire drawn past it, straight from an input to an output,
// takes its place there: the two would write to that output both.
function straightWire(doc, from, to, untouched) {
  const gone = [];
  for (const hub of doc.nodes.filter((n) => n.type === "arduino" && !n.extra && n.id !== from && n.id !== to && untouched(n))) {
    if (!doc.edges.some((e) => e.from === hub.id && e.to === to)) continue;
    doc.edges = doc.edges.filter((e) => !(e.from === hub.id && e.to === to));
    if (doc.edges.some((e) => e.from === hub.id)) continue; // others still need it
    doc.edges = doc.edges.filter((e) => e.to !== hub.id);
    doc.nodes = doc.nodes.filter((n) => n !== hub);
    gone.push(hub);
  }
  return gone;
}
if (typeof module !== "undefined") module.exports = { straightWire };

// Connects two boxes. What was added to a part (extras.js) stays in between: the wire
// starts behind it, or ends before it.
function connectNodes(a, b, port = 0) {
  const straight = boxDir(b) === "out" && (a.type !== "arduino" || a.extra) && !b.extra;
  if (flow.edges.some((e) => e.from === extraEnd(a).id && e.to === extraEnd(b).id && !e.port && !port)) return;
  const notes = [];
  if (straight) {
    remember(`connect ${nodeTitle(a)} to ${nodeTitle(b)}`);
    const why = !a.extra && boxDir(a) === "in" ? fitWire(a, b, notes) : ""; // sources.js
    if (why) return toast(why);
  }
  if (b.type === "camera") {
    remember(`connect ${nodeTitle(a)} to ${nodeTitle(b)}`);
    const why = !a.extra && boxDir(a) === "in" ? fitTrigger(a, notes) : ""; // sources.js
    if (why) return toast(why);
  }
  const from = !a.extra && extrasOf(a).length && boxDir(a) === "in" && !extrasOf(a).includes(b) ? extraEnd(a) : a;
  const to = !b.extra && extrasOf(b).length && boxDir(b) === "out" && !extrasOf(b).includes(a) ? extraEnd(b) : b;
  if (from === to) return;
  const why = wireProblem(from, to);
  if (why) return toast(why); // not connected: a converter must go between
  const link = { from: from.id, to: to.id, ...(port && from === a ? { port } : {}) };
  if (flow.edges.some((e) => sameLink(e, link))) return;
  if (straight) {
    const gone = straightWire(flow, from.id, to.id, codeUntouched);
    if (gone.some((n) => n.id === selected)) selected = null;
  }
  flow.edges.push(link);
  autoCodeTemplate(from, to); // a C/C++ node's template follows its wires
  changed();
  if (notes.length) return toast(`${nodeTitle(a)} → ${nodeTitle(b)}: ${notes.join("; ")}. It is in their Properties.`);
  const conv = wireConversion(from, to);
  if (conv?.note) toast(`Connected; the value is converted: ${conv.note}.`);
}
let wireDragged = false; // the click after a drag is not a click on the dot
// A drag that begins on a dot. side: of that dot; k: which output.
function dragWire(event, n, side, k) {
  if (event.button) return;
  event.stopPropagation();
  wireDragged = false;
  const canvas = $("canvas");
  const dot = event.currentTarget.getBoundingClientRect();
  // Where it starts, on the canvas (which may scroll meanwhile).
  const at = (x, y) => {
    const r = $("wires").getBoundingClientRect();
    return [(x - r.left) / zoom, (y - r.top) / zoom];
  };
  const [sx, sy] = at(dot.left + dot.width / 2, dot.top + dot.height / 2);
  let line = null,
    over = null,
    x = event.clientX,
    y = event.clientY,
    timer = 0;
  const target = () => {
    const box = document.elementFromPoint(x, y)?.closest(".flow-node");
    const m = box && flow.nodes.find((q) => "node-" + q.id === box.id);
    return m && m.id !== n.id && box.querySelector(side === "out" ? ".port.in" : ".port.out") ? { m, box, port: Number(document.elementFromPoint(x, y).closest(".port.out")?.dataset.port || 1) - 1 } : null;
  };
  const draw = () => {
    const [ex, ey] = at(x, y);
    const bend = side === "out" ? 70 : -70;
    line.setAttribute("d", `M${sx},${sy} C${sx + bend},${sy} ${ex - bend},${ey} ${ex},${ey}`);
    const now = target();
    if (now?.box !== over) {
      over?.classList.remove("wire-target");
      now?.box.classList.add("wire-target");
      over = now?.box || null;
    }
  };
  // Near the edge the canvas moves along: the other box may be out of view.
  const scroll = () => {
    const r = canvas.getBoundingClientRect();
    const push = (v, low, high) => (v > high - 36 ? 14 : v < low + 36 ? -14 : 0);
    canvas.scrollLeft += push(x, r.left, r.right);
    canvas.scrollTop += push(y, r.top, r.bottom);
    draw();
  };
  const move = (ev) => {
    if (ev.pointerId !== event.pointerId) return;
    x = ev.clientX;
    y = ev.clientY;
    if (!line) {
      if (Math.hypot(x - event.clientX, y - event.clientY) < 5) return;
      wireDragged = true;
      line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      line.setAttribute("class", "wire-drag");
      $("wires").append(line);
      canvas.classList.add("wiring");
      timer = setInterval(scroll, 30);
    }
    draw();
  };
  const end = (ev) => {
    if (ev.pointerId !== event.pointerId) return;
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    clearInterval(timer);
    if (!line) return; // a click: the dot's onclick
    setTimeout(() => (wireDragged = false));
    const hit = ev.type === "pointerup" ? target() : null;
    line.remove();
    over?.classList.remove("wire-target");
    canvas.classList.remove("wiring");
    pending = null;
    if (hit) side === "out" ? connectNodes(n, hit.m, k) : connectNodes(hit.m, n, hit.port);
    render();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}
