// ── Test board: the empty side ──
// A project for one board leaves the other side free. This box stays there and asks whether
// another program, any one, is opened on it, so that the two boards can be tried together.
// The small ✕ of a side takes it away again, and the box is back.
let spareBoards = []; // boards on USB that no side uses (pairpage.js findBoards)
const freeSide = () => SIDES.find((s) => !pair[s]) || "";
const boxEl = (tag, text = "", props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
const boxName = (s) => (s.ex ? "#" + s.ex : `“${s.flow || "another program"}”`);
let boxExamples = null; // { board, list }: examples that fit
let boxDrawn = "";

async function openOther(id) {
  const side = freeSide();
  if (!side || !id) return;
  kept = true; // both stay on screen, whatever the boards still run
  spareBoards = [];
  by("blank").classList.remove("open");
  await listFlows();
  openSide(side, id);
  await startSome();
  if (pairMode === "real") await findBoards();
}
// An example is opened as a project of its own; one with two boards: the side asked for.
async function openExample(ex, board) {
  const p = await projectOf({ prog: "-", ex, flow: "", board });
  if (!p) throw Error("That example could not be opened.");
  await openOther(p.id);
}
async function boxFill() {
  if (by("blank").hidden) return;
  const side = freeSide(),
    here = pair[shown()[0]];
  const w = await frames[shown()[0]]?.catch(() => null);
  if (!w || by("blank").hidden) return;
  const board = flowList.length && (await api("flows/" + encodeURIComponent(here)).catch(() => null))?.board;
  // (The examples are put away: only your own programs. partspanel.js)
  const withExamples = false;
  if (withExamples && board && boxExamples?.board !== board) {
    const examples = await api("examples?board=" + encodeURIComponent(board)).catch(() => []);
    boxExamples = {
      board,
      list: allChoices(examples, board, w.paneBoards(), true)
        .sort((a, b) => a.number - b.number)
        .flatMap((e) => (e.two ? ["A", "B"].map((s) => ({ ex: e.number + s, title: `${e.title} · Board ${s}` })) : [{ ex: String(e.number), title: e.title }])),
    };
  }
  const drawn = JSON.stringify([side, here, flowList.map((f) => [f.id, f.name]), spareBoards, boxExamples?.board]);
  if (by("blank").hidden || drawn === boxDrawn) return;
  boxDrawn = drawn;
  const say = boxEl("p", "", { className: "say" });
  const buttons = [];
  const act = (label, run, props = {}) => {
    const b = boxEl("button", label, props);
    b.onclick = async () => {
      for (const x of [...buttons, pick]) x.disabled = true;
      say.textContent = "Opening…";
      try {
        await run();
        say.textContent = "";
      } catch (e) {
        say.textContent = "⚠ " + (e.detail || e.message);
      }
      for (const x of [...buttons, pick]) x.disabled = false;
      open.disabled = !pick.value;
    };
    buttons.push(b);
    return b;
  };
  const pick = boxEl("select", "", { id: "otherPick" });
  pick.setAttribute("aria-label", "Program for the other board");
  pick.append(boxEl("option", "Choose a program…", { value: "" }));
  const group = (label, items) => {
    if (!items.length) return;
    const g = boxEl("optgroup", "", { label });
    g.append(...items);
    pick.append(g);
  };
  group("Your projects", flowList.filter((f) => f.id !== here).map((f) => boxEl("option", f.name, { value: "id:" + f.id })));
  group("Examples for this board", (boxExamples?.list || []).map((e) => boxEl("option", `#${e.ex} ${e.title}`, { value: "ex:" + e.ex })));
  const open = act("Open it here", () => (pick.value.startsWith("ex:") ? openExample(pick.value.slice(3), boxExamples.board) : openOther(pick.value.slice(3))), { id: "otherOpen", className: "main", disabled: true });
  pick.onchange = () => (open.disabled = !pick.value);
  const row = boxEl("div", "", { className: "do" });
  row.append(pick, open);
  const box = boxEl("div", "", { className: "ask" });
  box.append(
    boxEl("h2", "Try it together with another board?"),
    boxEl("p", "This side is free. Open any other program here, also a different one, and the two boards can be tested with each other."),
    ...spareBoards.map((s) =>
      act(`🔌 The other board on USB runs ${boxName(s)}: open it here`, async () => {
        const p = await projectOf(s, []);
        if (!p) throw Error(`${boxName(s)} is not among your saved projects. Choose a program below and upload it.`);
        await openOther(p.id);
      }),
    ),
    row,
    act("The same program on a second board", () => openOther(here), { id: "otherSame" }),
    boxEl("p", "Not needed? Leave this open: the program on the other side is tested alone.", { className: "small" }),
    say,
  );
  by("blank").replaceChildren(by("blankOpen"), box);
  if (spareBoards.length) by("blank").classList.add("open"); // another board waits on USB
}
// The box is one small line until it is wanted: the board shown has the page.
by("blankOpen").onclick = () => by("blank").classList.add("open");
setInterval(() => boxFill().catch(() => {}), 1000);
for (const side of SIDES)
  by("close" + side).onclick = async () => {
    openSide(side, "");
    await startSome();
  };
