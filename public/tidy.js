// ── Tidy: both sides in order again ──────────────────────────────────────────
// Peripheral devices go back to their automatic places. The program's boxes stand in
// columns the way the values go, left to right: inputs, what is done with them, outputs;
// in the same order from top to bottom as the parts on the board.
//
// → Map id → { x, y }. nodes: [{ id, x, y }]; o.dir(n): "in" | "out" | ""; o.rank(n): its
// part's place on the board (a number); o.size(n): { w, h }; o.near(n): the id of the output
// that this box stands in front of, if any.
function tidyLayout(nodes, edges, o) {
  const X0 = 40, X1 = 1200, Y0 = 40, Y1 = 750, STEP = 190, GAP = 24;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  const before = new Map(nodes.map((n) => [n.id, links.filter((e) => e.to === n.id).map((e) => e.from)]));
  const after = new Map(nodes.map((n) => [n.id, links.filter((e) => e.from === n.id).map((e) => e.to)]));
  // Column: the longest way from an input (a circle counts once).
  const col = new Map();
  const depth = (id, seen) => {
    if (col.has(id)) return col.get(id);
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(-1, ...before.get(id).map((p) => depth(p, seen))) + 1;
    seen.delete(id);
    col.set(id, d);
    return d;
  };
  for (const n of nodes) depth(n.id, new Set());
  let last = Math.max(1, ...col.values());
  for (const n of nodes) if (o.dir(n) === "in" && !before.get(n.id).length) col.set(n.id, 0);
  const ends = nodes.filter((n) => o.dir(n) === "out" && !after.get(n.id).length);
  if (nodes.some((n) => col.get(n.id) === last && !ends.includes(n) && o.dir(n) !== "in" && last > 0 && before.get(n.id).length) && ends.length) last++;
  for (const n of ends) col.set(n.id, last);
  // What stands in front of an output: right before it.
  for (let k = 0; k < nodes.length; k++)
    for (const n of nodes) {
      const next = after.get(n.id);
      if (o.near?.(n) && next.length === 1) col.set(n.id, Math.max(col.get(n.id), col.get(next[0]) - 1));
    }
  // A column too long for the canvas becomes two.
  const columns = [];
  const row = new Map();
  for (const c of [...new Set(col.values())].sort((a, b) => a - b)) {
    const mean = (n) => {
      const p = before.get(n.id).filter((id) => row.has(id)).map((id) => row.get(id));
      return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null;
    };
    const list = nodes.filter((n) => col.get(n.id) === c);
    const key = new Map(list.map((n) => [n.id, c === 0 ? o.rank(n) : (mean(n) ?? 1e6 + o.rank(n))]));
    list.sort((a, b) => key.get(a.id) - key.get(b.id) || o.rank(a) - o.rank(b) || a.y - b.y);
    let part = [], y = Y0;
    const parts = [part];
    for (const n of list) {
      const h = o.size(n).h;
      if (part.length && y > Y1) {
        parts.push((part = []));
        y = Y0;
      }
      // Level with what it comes from, as far as there is room.
      const room = Y1 - (list.length - 1 - list.indexOf(n)) * (h + GAP);
      const at = Math.max(y, Math.min(mean(n) ?? y, room));
      part.push([n, at]);
      row.set(n.id, at);
      y = at + h + GAP;
    }
    columns.push(...parts);
  }
  const step = Math.min(STEP, (X1 - X0) / Math.max(1, columns.length - 1));
  const out = new Map();
  columns.forEach((list, k) => {
    for (const [n, y] of list) out.set(n.id, { x: Math.round(X0 + step * k), y: Math.round(Math.max(20, Math.min(Y1, y))) });
  });
  return out;
}
if (typeof module !== "undefined") module.exports = { tidyLayout };

// The button: both sides, one undo step.
function tidyAll() {
  if (!flow.nodes.length && !chipParts().length) return toast("Nothing to tidy yet.");
  remember("tidy both sides");
  for (const p of chipParts()) {
    delete p.x;
    delete p.y;
  }
  delete flow.places;
  const place = (n) => {
    const box = n.extra ? extraOwner(n) || n : n;
    const at = isPinNode(box) ? pinNodeSignal(box, periBoard()) : null;
    const pins = at ? partPins(at.part) : nodeIsPart(box) ? nodePartPins(box) : nodePins(box);
    // By pin, as the cards on the board; two signals of one part in their own order.
    return (pins.length ? Math.min(...pins.map((x) => x.pin)) : 2000) + (at ? partSignals(at.part, periBoard()).findIndex((s) => s.key === at.sig.key) / 100 : 0);
  };
  for (const tab of allTabs()) {
    const nodes = flow.nodes.filter((n) => tabOf(n) === tab.id);
    const at = tidyLayout(nodes, flow.edges, {
      dir: (n) => (n.extra ? "" : boxDir(n)),
      rank: place,
      size: nodeArea,
      near: (n) => n.extra && boxDir(extraOwner(n) || n) === "out",
    });
    for (const n of nodes) Object.assign(n, at.get(n.id));
  }
  changed();
  render();
  $("canvas").scrollLeft = $("canvas").scrollTop = 0;
  toast("Both sides are in order. Undo puts everything back where it was.");
}
if (typeof document !== "undefined") $("periTidy").onclick = tidyAll;
