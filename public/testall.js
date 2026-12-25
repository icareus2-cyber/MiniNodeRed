// ── 🧪 Test all ──
// The boards are plugged in; the computer does the rest: for each example ticked it uploads
// the program to the boards (With Simulate: no pin moves what is wired to it), waits until
// they answer, runs 🧪 Auto test, and goes on to the next, whatever came out. At the end one
// table. The examples are opened as projects of their own and deleted afterwards, except
// the last: that one is on the boards then.
const allEl = (tag, text = "", props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
const allTime = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);
// The examples that fit: { name, number, title, two }. Two-board ones need two boards.
function allChoices(examples, board, boards, two) {
  const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
  return examples
    .filter((e) => e.number && (TWO_BOARDS[e.name] ? two && TWO_BOARDS[e.name].every(([, made]) => kin(made) === kin(board)) : !e.problem))
    .map((e) => ({ name: e.name, number: e.number, title: e.title, two: !!TWO_BOARDS[e.name] }))
    .sort((a, b) => b.two - a.two || a.number - b.number);
}
// One line of the table.
function allRow(item, { results = null, error = "", skipped = false, ms = 0 }) {
  const name = `#${item.number} ${item.title}`;
  if (skipped) return { name, ok: null, detail: `Not tested: ${error}` };
  if (error) return { name, ok: false, detail: `${error} (${allTime(ms)})` };
  const bad = results.filter((r) => r.ok === false),
    good = results.filter((r) => r.ok).length;
  if (!good && !bad.length) return { name, ok: null, detail: `Uploaded, but it gives nothing to test. (${allTime(ms)})` };
  return { name, ok: !bad.length, detail: `${good} passed${bad.length ? `, ${bad.length} failed: ${bad.map((r) => `${r.name}${r.detail ? ` (${r.detail})` : ""}`).join("; ")}` : ""} (${allTime(ms)})` };
}

// The boards to use: those connected on this page, else the ports the browser knows.
async function allBoards() {
  const at = [];
  for (const side of shown()) {
    const n = await paneOf(side)?.panePortAt?.();
    if (n >= 0) at.push(n);
  }
  if (at.length) return at;
  return (await navigator.serial.getPorts()).map((p, i) => (p.connected === false ? -1 : i)).filter((i) => i >= 0).slice(0, 2);
}
async function allBoardType() {
  for (const side of shown()) {
    const on = paneOf(side)?.paneInfo?.()?.has?.status?.board;
    if (on) return on;
  }
  const doc = shown().length ? await api("flows/" + encodeURIComponent(pair[shown()[0]])).catch(() => null) : null;
  return doc?.board || "";
}

by("testall").onclick = async () => {
  if (!usb) return note("Real boards need Chrome or Edge on a computer (Web Serial).");
  const at = await allBoards();
  if (!at.length) return note("Plug the boards in and press 🔌 Choose a board once for each; then 🧪 Test all.");
  const board = await allBoardType();
  if (!board) return note("Open a project for these boards first, so that Microflow knows which board they are.");
  const examples = await api("examples?board=" + encodeURIComponent(board));
  const known = paneOf(shown()[0]).paneBoards();
  const list = allChoices(examples, board, known, at.length > 1);
  const area = by("autoResults");
  const label = known.find((b) => b.id === board)?.label || board;
  const box = allEl("div", "", { className: "all-list" });
  const ticks = list.map((item) => {
    const tick = allEl("input", "", { type: "checkbox", checked: item.two || !list.some((x) => x.two) });
    const row = allEl("label");
    row.append(tick, allEl("span", `#${item.number} ${item.title}${item.two ? " · both boards" : " · the first board"}`));
    box.append(row);
    return { tick, item };
  });
  const go = allEl("button", "");
  const count = () => {
    const n = ticks.filter((t) => t.tick.checked).length;
    go.textContent = `▶ Upload and test ${n} program${n === 1 ? "" : "s"}`;
    go.disabled = !n;
  };
  box.onchange = count;
  const every = allEl("button", "Tick all", { onclick: () => (ticks.forEach((t) => (t.tick.checked = true)), count()) });
  const none = allEl("button", "Tick none", { onclick: () => (ticks.forEach((t) => (t.tick.checked = false)), count()) });
  const row = allEl("div", "", { className: "all-do" });
  row.append(go, every, none, allEl("button", "✕ Cancel", { onclick: () => (area.hidden = true) }));
  area.replaceChildren(
    allEl("strong", `🧪 Test all: ${at.length === 1 ? "one board" : "two boards"} · ${label}`),
    allEl("p", `The program on ${at.length === 1 ? "the board" : "both boards"} is replaced. Each one is compiled, uploaded and tested, then the next. Leave the boards plugged in and this page open; you can do something else meanwhile.`),
    ...(list.length ? [box, row] : [allEl("p", "No example fits this board."), row]),
  );
  count();
  area.hidden = false;
  go.onclick = () => runAll(ticks.filter((t) => t.tick.checked).map((t) => t.item), { at, board });
};

async function runAll(items, { at, board }) {
  const { view, busy } = resultArea();
  const awake = await navigator.wakeLock?.request("screen").catch(() => null); // the PC does not sleep
  const stopped = () => autoStop;
  const stop = view.stop.onclick;
  view.stop.onclick = () => {
    stop();
    for (const side of shown()) paneOf(side)?.paneUploadStop?.();
    view.say("Stopping after this step…");
  };
  const quiet = { ...view, add() {}, note() {} }; // each test's lines go into the table's line
  const rows = [];
  note("");
  let mine = [], // the projects made here
    broken = 0;
  kept = true;
  try {
    for (const [k, item] of items.entries()) {
      if (stopped()) break;
      const t0 = Date.now();
      const say = (text) => stopped() || view.say(`${k + 1} of ${items.length} · #${item.number} · ${text}`);
      quiet.say = say;
      let results = null,
        error = "",
        skipped = false,
        uploaded = false;
      try {
        say("Opening…");
        const saved = await api("examples/" + encodeURIComponent(item.name), {});
        const two = !!saved.chips?.length;
        const parts = (two ? splitChips(saved) : [saved]).map((p, i) => ({ ...p, id: crypto.randomUUID(), example: item.name, board, ...(two ? { side: i } : {}) }));
        if (two) [parts[0].partner, parts[1].partner] = [parts[1].id, parts[0].id];
        await api("flows/delete", { ids: [saved.id] }).catch(() => {});
        for (const p of parts) await api("flows", p);
        const before = mine;
        mine = parts.map((p) => p.id);
        await listFlows();
        SIDES.forEach((side, i) => openSide(side, mine[i] || ""));
        layout();
        for (const side of shown()) await setUp(side);
        await Promise.all(leaving);
        if (before.length) await api("flows/delete", { ids: before }).catch(() => {});
        for (const [i, side] of shown().entries()) {
          if (stopped()) break;
          await (await frames[side]).paneUpload(at[i], (t) => say(`Board ${side}: ${t}`));
        }
        uploaded = true;
        for (const side of shown()) {
          if (stopped()) break;
          say(`Board ${side}: waiting until it runs…`);
          const why = await (await frames[side]).paneReady(60000, stopped);
          if (why && !stopped()) throw Error(`Board ${side}: ${why}`);
        }
        if (!stopped()) results = await testShown(quiet);
      } catch (e) {
        error = e.detail || e.message;
        skipped = !!e.skipped; // no WiFi or broker for an MQTT program: the cable is fine
      }
      if (stopped()) break;
      const row = allRow(item, { results, error, skipped, ms: Date.now() - t0 });
      rows.push(row);
      view.add(row);
      // Two uploads in a row that fail: the cable or the port, and the rest would fail too.
      broken = uploaded || skipped ? 0 : broken + 1;
      if (broken === 2 && k + 1 < items.length) {
        view.note("Two uploads in a row failed, so the rest was not tried: check the USB cables.");
        break;
      }
    }
    const bad = rows.filter((r) => r.ok === false).length,
      without = rows.filter((r) => /^Not tested/.test(r.detail)).length;
    view.say(`${stopped() ? "Stopped: " : bad || without ? "" : "✓ "}Test all: ${rows.filter((r) => r.ok).length} of ${items.length} programs passed on the ${at.length === 1 ? "board" : "boards"}${bad ? `, ${bad} failed` : ""}${without ? `, ${without} not tested (MQTT is not ready, see above)` : ""}`);
  } finally {
    awake?.release().catch(() => {});
    busy(false);
    layout();
  }
}
if (typeof module !== "undefined") module.exports = { allChoices, allRow };
