// ── Which boards are plugged in, and which project each one runs (pair.html) ──
// The browser lets a page use the USB ports a person chose once (the first time needs a
// click). Each of them is asked "mf?": the board answers with its program's name, example
// number and fingerprint (lib/progfw.js), and the project is opened from that.

// Asks the board on a port. A board that is trying to reach its WiFi or MQTT broker answers
// nothing meanwhile, for up to 20 s: it is waited for. null: the port is open elsewhere (the
// other side of the page, another tab, PuTTY); { silent, text }: it opened, but nobody
// answered; text: what the board printed. failed(message): why it did not open.
async function askPort(port, { tries = 18, ms = 1200, Monitor = BrowserSerialMonitor, failed = () => {} } = {}) {
  let status = null;
  let text = "";
  const parser = new ChipStatusParser((s) => typeof s.n !== "string" && s.build && (status = s));
  const link = new Monitor(navigator.serial, (t) => ((text = (text + t).slice(-400)), parser.feed(t)), () => {});
  try {
    await link.connect(115200, port);
  } catch (e) {
    failed(e.message);
    return null;
  }
  try {
    for (let k = 0; k < tries && !status; k++) {
      await link.send("mf?\n").catch(() => {});
      for (const end = Date.now() + ms; !status && Date.now() < end; ) await new Promise((r) => setTimeout(r, 40));
    }
  } finally {
    await link.disconnect().catch(() => {});
  }
  return status || { silent: true, text };
}
// As lib/progfw.js writes a project's name.
const nameOnBoard = (name) => String(name || "").replace(/[\x00-\x1f"\\]/g, " ").trim().slice(0, 60).trim();
// "76B" → { number: 76, side: 1 }
const exampleOf = (ex) => {
  const m = /^(\d+)([AB])?$/.exec(ex || "");
  return m ? { number: Number(m[1]), side: m[2] ? "AB".indexOf(m[2]) : undefined } : null;
};
// The project a board runs: { id, state: "same" | "older" }, or null. A saved project with
// the same program first (prefer: ids to try first); else the example it came from, opened
// as a new project; else a saved project of that name, changed since the upload.
async function projectOf(status, prefer = [], ask = api) {
  if (!status?.prog) return null;
  const flows = await ask("flows");
  const ex = exampleOf(status.ex);
  const examples = ex ? await ask("examples").catch(() => []) : [];
  // A board tells 60 letters of a name, so two examples can look the same there: a project
  // of another example, or of its other side, is not the one the board runs.
  const other = (doc) => {
    const no = ex && doc.example && examples.find((x) => x.name === doc.example)?.number;
    return !!no && (no !== ex.number || (ex.side !== undefined && doc.side !== undefined && doc.side !== ex.side));
  };
  const named = flows.filter((f) => nameOnBoard(f.name) === nameOnBoard(status.flow)).map((f) => f.id);
  const known = new Set(flows.map((f) => f.id));
  let older = null;
  let asked = 0;
  for (const id of [...new Set([...prefer.filter((x) => known.has(x)), ...named.slice(0, 60)])]) {
    const doc = await ask("flows/" + encodeURIComponent(id)).catch(() => null);
    if (!doc || doc.chips?.length || other(doc)) continue;
    if (++asked > 14) break;
    const r = await ask("analyze", { flow: doc, board: status.board || doc.board || "esp32" }).catch(() => null);
    if (r?.prog?.hash === status.prog) return { id, state: "same" };
    if (named.includes(id)) older ||= { id, state: "older" };
  }
  const e = ex && examples.find((x) => x.number === ex.number);
  if (!e) return older;
  const saved = await ask("examples/" + encodeURIComponent(e.name), {});
  const side = ex.side ?? 0;
  const split = saved.chips?.length ? splitChips(saved) : [saved]; // an example for one board has no chips
  const parts = split.map((p, i, all) => ({ ...p, id: crypto.randomUUID(), example: e.name, ...(all.length > 1 ? { side: i } : {}), ...(status.board ? { board: status.board } : {}) }));
  await ask("flows/delete", { ids: [saved.id] }).catch(() => {});
  const mine = parts[side] || parts[0];
  const r = await ask("analyze", { flow: mine, board: mine.board || "esp32" }).catch(() => null);
  const same = r?.prog?.hash === status.prog;
  if (!same && older) return older; // the person's own version of it is nearer
  // (Two different boards of an example, e.g. #62: the other one keeps its own.)
  if (parts.length === 2) {
    const other = parts[1 - side];
    if (status.board) other.board = split[1 - side].board === split[side].board ? status.board : split[1 - side].board;
    [mine.partner, other.partner] = [other.id, mine.id];
    await ask("flows", other);
  }
  await ask("flows", mine);
  return { id: mine.id, state: same ? "same" : "older" };
}
if (typeof module !== "undefined") module.exports = { askPort, projectOf, exampleOf, nameOnBoard };
