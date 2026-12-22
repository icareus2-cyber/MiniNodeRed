// ── Does the Device match the flow on screen? ──
// A flow (example, product, saved flow) is made for a board; the Device panel has one
// chosen. When either changes and they differ, a warning stays under the board's
// picture, with buttons that put it right, until they match or it is closed (✕).
// Boards that differ only in their memory module (Freenove N8R8 / N16R8) count as
// different here (an upload checks the module too: lib/chipcheck.js).
let boardMade = {}; // chip id ("" = a flow with one chip) → the board the flow was made for
let boardPicked = null; // the board chosen before the flow opened, when opening changed it
let boardFlowKind = "flow"; // what the text calls it: "example" when opened from EXAMPLES / PRODUCTS
let boardMatchClosed = new Set(); // the warnings closed with ✕ since the flow opened

// What does not match (no page needed, for tests): null, or
// { kind: "made", board, now, others } the Device was changed (or kept) against the flow;
// { kind: "picked", board, now, others } opening the flow changed the Device.
// others: the project's other chips on the same board with another memory module.
function boardMismatch({ boards, now, made, picked, chips = [], chip = "" }) {
  const known = (id) => boards.find((b) => b.id === id);
  const kin = (id) => known(id)?.variantOf || id;
  if (!known(now)) return null;
  const othersNot = (id) => chips.filter((c) => c.id !== chip && kin(c.board) === kin(id) && c.board !== id);
  if (known(picked) && picked !== now)
    return { kind: "picked", board: picked, now, sameBoard: kin(picked) === kin(now), others: othersNot(picked) };
  if (known(made) && made !== now)
    return { kind: "made", board: made, now, sameBoard: kin(made) === kin(now), others: othersNot(now) };
  // This chip was put right, but another chip of the project still has the other module.
  const others = chips.length > 1 ? othersNot(now) : [];
  return others.length ? { kind: "others", board: others[0].board, now, sameBoard: true, others } : null;
}

const matchChip = () => (flow.chips?.length ? currentChipId() : "");
const matchLabel = (id) => (boards.find((b) => b.id === id)?.label || id).replace(/^[^·]*·\s*/, "");
// After a flow opened (app.js openedFlow): before = the board that was chosen until then.
function boardMatchOpened(before, kind) {
  boardMade = flow.chips?.length
    ? Object.fromEntries(flow.chips.map((c) => [c.id, c.board]))
    : { "": flow.board || null };
  boardFlowKind = kind || "flow";
  boardMatchClosed = new Set();
  const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
  const now = $("board").value;
  const own = flow.chips?.length ? flow.chips.map((c) => c.board) : [now];
  // Your own saved flow on quite another board brings its board along, as you expect;
  // an example or another memory module of your board is said.
  boardPicked = before && !own.includes(before) && (kind || own.some((b) => kin(b) === kin(before))) ? before : null;
  boardMatchShow();
}
// The flow is saved, new or cleared: it is made for the Device as it is now.
function boardMatchSettled(empty = false) {
  boardMade = empty ? {} : flow.chips?.length ? Object.fromEntries(flow.chips.map((c) => [c.id, c.board])) : { "": $("board").value };
  boardPicked = null;
  boardMatchClosed = new Set();
  boardMatchShow();
}
// You chose a board in the Device panel: the choice from before no longer counts.
function boardMatchChosen() {
  boardPicked = null;
  boardMatchShow();
}
// Puts the chips in ids ("" = the one chip) on board id.
function boardMatchUse(id, ids) {
  for (const c of flow.chips || []) if (ids.includes(c.id)) c.board = id;
  for (const c of ids) boardMade[c] = id; // your answer: from now on it is for this one
  boardPicked = null;
  if (ids.includes(matchChip())) setBoard(id);
  if (flow.chips?.length) changed();
  render();
  if (!$("nodePanel").hidden) showNode();
  boardMatchShow();
}
function boardMatchShow() {
  const box = $("boardMatch");
  if (!box) return;
  const chip = matchChip();
  const m = boardMismatch({ boards, now: $("board").value, made: boardMade[chip], picked: boardPicked, chips: flow.chips || [], chip });
  const key = m && JSON.stringify([m.kind, chip, m.board, m.now, m.others.map((c) => c.id)]);
  box.hidden = !m || boardMatchClosed.has(key);
  box.replaceChildren();
  if (box.hidden) return;
  // The same board with another module: its name (N16R8) says it all.
  const label = (id) => (m.sameBoard && /\bN\d+R\d+\b/.exec(matchLabel(id))?.[0]) || matchLabel(id);
  const now = label(m.now),
    board = label(m.board),
    names = m.others.map((c) => c.name).join(", "),
    here = flow.chips?.find((c) => c.id === chip)?.name;
  const close = el("button", "board-match-close", "✕");
  close.title = "Keep it as it is";
  close.onclick = () => {
    boardPicked = null;
    boardMatchClosed.add(key);
    boardMatchShow();
  };
  const say = (text) => box.append(el("p", "", text));
  const use = (text, id, ids) => {
    const b = el("button", "", text);
    b.onclick = () => boardMatchUse(id, ids);
    box.append(b);
  };
  box.append(close, el("b", "", "⚠ Device and " + boardFlowKind + " do not match"));
  if (m.kind === "picked") {
    say(`You had chosen ${board}. This ${boardFlowKind} is made for ${now}, so the Device${here ? ` of ${here}` : ""} is now that one.`);
    if (m.sameBoard) use(m.others.length ? `Use ${board} for ${[here, names].join(" and ")}` : `Use ${board}`, m.board, [chip, ...m.others.map((c) => c.id)]);
    else use(`Back to ${board}`, m.board, [chip]);
  } else if (m.kind === "made") {
    say(`This ${boardFlowKind} was made for ${board}. The Device${here ? ` of ${here}` : ""} is ${now}.`);
    use(`Use ${board}`, m.board, [chip]);
    if (m.others.length) use(`Use ${now} for ${names} too`, m.now, m.others.map((c) => c.id));
  } else {
    say(`${here} is ${now}, but ${names} is ${board}.`);
    use(`Use ${now} for ${names} too`, m.now, m.others.map((c) => c.id));
  }
  say(
    m.sameBoard
      ? "The same board with another memory module: choose what is printed on the module's metal cover. The upload checks it as well. ✕ keeps it as it is."
      : "The pins and parts may differ: check the messages above. ✕ keeps it as it is.",
  );
}
if (typeof module !== "undefined") module.exports = { boardMismatch };
