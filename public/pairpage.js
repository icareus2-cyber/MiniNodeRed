// ── 🧪 Test board: one or two boards (pair.html?a=<project>&b=<project>&mode=sim|real) ──
// Each side is the editor page in a frame of its own (?pane=A / B, pair.js), so the two
// boards share nothing: flow, serial connection, upload, terminal and ⟲ Reboot. With one
// board there is one side. This page finds the boards on USB by itself (findboard.js) and
// opens the project each one runs; it starts the simulation, and lets one upload at a time run.
const by = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const SIDES = ["A", "B"];
const pair = { A: query.get("a") || "", B: query.get("b") || "" };
const shown = () => SIDES.filter((s) => pair[s]);
const usb = !!(window.isSecureContext && navigator.serial);
let pairMode = query.get("mode") === "real" && usb ? "real" : "sim";
const frames = {};
let run = 0; // a newer start replaces one still under way
let flowList = [];

const note = (text) => (by("note").textContent = text || "");
const sectionOf = (side) => document.querySelector(`section[aria-label="Board ${side}"]`);
const paneOf = (side) => (pair[side] ? sectionOf(side).querySelector("iframe")?.contentWindow : null);
function layout() {
  for (const side of SIDES) sectionOf(side).hidden = !pair[side];
  const one = shown().length < 2;
  document.querySelector("main").classList.toggle("one", one);
  for (const side of SIDES) by("title" + side).textContent = one ? "Board" : `Board ${side}`;
  by("second").setAttribute("aria-pressed", String(!one));
  by("second").disabled = !shown().length;
  by("empty").hidden = !!shown().length;
  by("add").hidden = pairMode !== "real";
  by("again").hidden = pairMode !== "sim";
  for (const id of ["autotest", "flows", "again"]) by(id).disabled = !shown().length;
  by("sim").setAttribute("aria-pressed", String(pairMode === "sim"));
  by("real").setAttribute("aria-pressed", String(pairMode === "real"));
  by("real").disabled = !usb;
  const q = new URLSearchParams({ mode: pairMode });
  for (const side of shown()) q.set(side.toLowerCase(), pair[side]);
  history.replaceState(null, "", "?" + q);
}
function openSide(side, id) {
  pair[side] = id;
  const section = sectionOf(side);
  section.querySelector("iframe")?.remove();
  delete frames[side];
  if (!id) return;
  by("pick" + side).value = id;
  const frame = document.createElement("iframe");
  frame.title = `Board ${side}`;
  frame.allow = "serial; clipboard-write; autoplay";
  frame.src = `/?pane=${side}&flow=${encodeURIComponent(pair[side])}`;
  section.append(frame);
  frames[side] = new Promise((resolve, reject) => {
    frame.onload = () => {
      const w = frame.contentWindow;
      if (typeof w.paneSetup === "function") resolve(w);
      else reject(Error(`Board ${side} did not open. Reload this page.`));
    };
  });
  frames[side].catch(() => {});
}
async function listFlows() {
  flowList = await api("flows").catch(() => []);
  for (const side of SIDES) {
    by("pick" + side).replaceChildren(...flowList.map((f) => Object.assign(document.createElement("option"), { value: f.id, textContent: f.name })));
    by("pick" + side).value = pair[side];
  }
}
async function setUp(side) {
  const w = await frames[side];
  const info = await w.paneSetup(pairMode, { twin: pair.A === pair.B });
  w.paneFlow(by("flows").getAttribute("aria-pressed") === "true");
  return info;
}
async function start() {
  const mine = ++run;
  layout();
  if (!shown().length) return;
  note(pairMode === "sim" ? "Starting…" : "");
  try {
    for (const side of shown()) await frames[side];
    if (pairMode === "real") await api("runtime/stop", {}).catch(() => {});
    const parts = [];
    for (const side of shown()) parts.push({ side, ...(await setUp(side)) });
    if (mine !== run || pairMode === "real") return;
    // Each simulated board needs its own Device ID.
    const ids = parts.map((p) => p.deviceId);
    if (ids[1] && ids[1] === ids[0]) ids[1] = ids[1].slice(0, 30) + "-2";
    const chips = parts.map((p, i) => ({ chip: p.side, name: "Board " + p.side, deviceId: ids[i], flow: p.flow }));
    // One board runs beside an empty one: its messages then go over the built-in MQTT.
    if (chips.length === 1) chips.push({ chip: "none", name: "none", deviceId: "mf-none", flow: { name: "none", nodes: [], edges: [] } });
    await api("runtime/start", { mode: "host", chips });
    if (mine !== run) return;
    for (const side of shown()) await (await frames[side]).paneSimStarted();
    note("");
  } catch (e) {
    if (mine === run) note("⚠ " + (e.detail || e.message));
  }
}
// ── The boards on USB ──
let finding = false;
// Asks every port this page may use that is not connected here, and opens what each board
// runs: #76A on the left, #76B on the right, anything else on a free side.
async function findBoards(ports = null) {
  if (finding || pairMode !== "real") return;
  finding = true;
  for (const id of ["add", "sim", "autotest"]) by(id).disabled = true;
  try {
    note("🔎 Looking for boards on USB…");
    const all = (ports || (await navigator.serial.getPorts())).filter((p) => p.connected !== false);
    if (!all.length)
      return note("Press 🔌 Choose a board and pick its port (only the first time: the browser asks once for each board). Microflow then sees by itself which program it runs.");
    const answers = (await Promise.all(all.map((p) => askPort(p)))).filter(Boolean);
    const told = answers.filter((s) => s.prog);
    const connected = new Set(shown().filter((s) => paneOf(s)?.paneInfo?.()?.link));
    const taken = new Set(connected);
    const place = [],
      unknown = [];
    let full = false;
    // A board that says A or B chooses its side first.
    const wish = (s) => exampleOf(s.ex)?.side;
    for (const s of [...told].sort((a, b) => (wish(a) === undefined) - (wish(b) === undefined))) {
      const want = wish(s) === undefined ? "A" : SIDES[wish(s)];
      const side = [want, ...SIDES].find((x) => !taken.has(x));
      if (!side) {
        full = true;
        break;
      }
      const project = await projectOf(s, [pair[side], pair.A, pair.B].filter(Boolean));
      if (!project) {
        unknown.push(s.flow || "no name");
        continue;
      }
      taken.add(side);
      place.push({ side, status: s, ...project });
    }
    await listFlows();
    if (place.length) {
      // Sides without a board go (the second one comes back with ＋ Second board).
      for (const side of shown()) if (!taken.has(side)) openSide(side, "");
      const changed = place.filter((p) => pair[p.side] !== p.id || !frames[p.side]);
      for (const p of changed) openSide(p.side, p.id);
      layout();
      for (const p of changed) await setUp(p.side);
      // One after the other: each side takes the port whose board gives this answer.
      for (const p of place) {
        note(`🔌 Connecting ${p.status.ex ? "#" + p.status.ex : `“${p.status.flow}”`}…`);
        await (await frames[p.side]).paneConnect({ prog: p.status.prog, id: p.status.id });
      }
    }
    const old = answers.length - told.length,
      silent = all.length - answers.length - connected.size;
    note(
      [
        full && "Two boards are open already: more cannot be shown.",
        ...unknown.map((name) => `A board runs “${name}”, which is not among your saved projects, so it cannot be opened here.`),
        old > 0 && `A board is there whose program does not say its name (uploaded with an older Microflow). ${shown().length ? "Upload the project below to it once more" : "Press ◀ Back to editing, open its project and upload it once more"}; then it is recognised.`,
        !answers.length && !connected.size && `No board answered. It needs a Microflow program (Debug build) and a free port (close PuTTY and other Microflow tabs). A new board: ${shown().length ? "↥ Upload the project below to it" : "press ◀ Back to editing, open a project and upload it"}.`,
        answers.length && silent > 0 && "Another USB port did not answer: no Microflow program there, or it is open elsewhere.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } catch (e) {
    note("⚠ " + (e.detail || e.message));
  } finally {
    finding = false;
    by("add").disabled = by("sim").disabled = false;
    layout();
  }
}
by("add").onclick = by("choose").onclick = async () => {
  if (!usb) return note("Real boards need Chrome or Edge on a computer (Web Serial).");
  let port;
  try {
    port = await navigator.serial.requestPort();
  } catch (e) {
    return e.name === "NotFoundError" ? undefined : note("⚠ " + e.message);
  }
  if (pairMode !== "real") {
    pairMode = "real";
    await start();
  }
  await findBoards([port]);
};
// What each side is, in large letters: the example's number, and whether the board has it.
setInterval(() => {
  for (const side of shown()) {
    const info = paneOf(side)?.paneInfo?.();
    if (!info) continue;
    const key = JSON.stringify(info);
    const box = by("id" + side);
    if (box.dataset.key === key) continue;
    box.dataset.key = key;
    const other = info.link && info.has && (info.state === "other" || info.state === "older");
    const tag = Object.assign(document.createElement("b"), { className: "tag", textContent: info.ex ? "#" + info.ex : "", hidden: !info.ex });
    const text = pairMode === "sim" ? "simulated" : !info.link ? "not connected" : info.state === "same" ? (info.link === "real" ? "✓ on the board, without Simulate" : "✓ on the board") : other ? (info.state === "older" ? "⚠ the board has another version" : `⚠ the board runs ${info.has.ex ? "#" + info.has.ex : `“${info.has.name}”`}`) : info.link === "wait" ? "waiting for the board…" : "connected";
    const state = Object.assign(document.createElement("span"), { className: `state ${pairMode === "sim" || !info.link ? "" : info.state === "same" && info.link !== "real" ? "good" : "warn"}`, textContent: text });
    box.replaceChildren(tag, state);
    if (other && info.state === "other") {
      const open = Object.assign(document.createElement("button"), { textContent: "Open it", title: "Opens the project this board runs" });
      open.onclick = async () => {
        open.disabled = true;
        const p = await projectOf(info.has.status, [pair[side]]).catch(() => null);
        if (!p) return note("That program is not among your saved projects.");
        await listFlows();
        openSide(side, p.id);
        await setUp(side);
        await (await frames[side]).paneConnect({ prog: info.has.status.prog, id: info.has.status.id });
        layout();
      };
      box.append(open);
    }
    by("board" + side).textContent = info.board;
  }
}, 700);
// Asked by a side's window (testwindow.js): the COM numbers of the other board.
window.comOfOther = (side) => paneOf(side === "A" ? "B" : "A")?.paneCom?.() || [];
by("sim").onclick = () => {
  if (pairMode === "sim") return;
  pairMode = "sim";
  start();
};
by("real").onclick = async () => {
  if (pairMode === "real") return;
  pairMode = "real";
  await start();
  await findBoards();
};
by("again").onclick = start;
by("flows").onclick = () => {
  const show = by("flows").getAttribute("aria-pressed") !== "true";
  by("flows").setAttribute("aria-pressed", String(show));
  for (const side of shown()) frames[side].then((w) => w.paneFlow(show)).catch(() => {});
};
// ＋ Second board: the partner of the one shown, else the same project; again: only one.
by("second").onclick = async () => {
  if (shown().length === 2) openSide("B", "");
  else {
    const free = pair.A ? "B" : "A",
      id = pair[free === "A" ? "B" : "A"];
    const doc = await api("flows/" + encodeURIComponent(id)).catch(() => ({}));
    openSide(free, flowList.some((f) => f.id === doc.partner) ? doc.partner : id);
  }
  await startSome();
};
// After a side came or went: the simulation starts again; real boards stay connected.
async function startSome(side = "") {
  layout();
  if (pairMode === "sim") return start();
  for (const s of side ? [side] : shown()) if (!paneOf(s)?.paneInfo?.()?.link) await setUp(s).catch((e) => note("⚠ " + e.message));
}
const edit = async (side) => {
  if (pairMode === "sim") await api("runtime/stop", {}).catch(() => {});
  location.href = "/" + (pair[side] ? "?flow=" + encodeURIComponent(pair[side]) : "");
};
by("back").onclick = () => edit(shown()[0] || "A");
for (const side of SIDES) {
  by("edit" + side).onclick = () => edit(side);
  by("pick" + side).onchange = () => {
    openSide(side, by("pick" + side).value);
    startSome(side);
  };
}
// 🧪 Auto test (autotest.js): the boards as they run now, simulated or real.
let autoStop = false;
by("autotest").onclick = async () => {
  const area = by("autoResults");
  const view = autoResultsView(() => (autoStop = true));
  area.replaceChildren(view.box);
  area.hidden = false;
  const close = Object.assign(document.createElement("button"), { textContent: "✕ Close", onclick: () => (area.hidden = true), hidden: true });
  view.stop.after(close);
  const busy = (on) => {
    for (const id of ["autotest", "sim", "real", "again", "back", "add", "second", "editA", "editB", "pickA", "pickB"]) by(id).disabled = on;
    view.stop.hidden = !on;
    close.hidden = on;
  };
  busy(true);
  autoStop = false;
  view.say("Starting…");
  const panes = [];
  const on = shown(),
    many = on.length > 1;
  const at = (side) => (many ? `Board ${side}: ` : "");
  try {
    const states = [],
      before = [],
      programs = {};
    if (pairMode === "real") {
      view.say("Checking the program and the pins…");
      for (const side of on)
        programs[side] = await (await frames[side]).paneAuto.program().catch((e) => {
          throw Error(at(side) + e.message);
        });
      const { A, B } = programs;
      if (A && B && A.has && A.has !== A.want && A.has === B.want && B.has === A.want)
        throw Error("The two boards are swapped: the left one runs Board B's program and the right one Board A's. Change them on USB, or upload both again.");
    }
    for (const side of on) {
      const w = await frames[side];
      try {
        const ready = await w.paneAuto.begin(programs[side]);
        states.push(ready.state);
        before.push(...ready.rows.map((r) => ({ ...r, name: at(side) + r.name })));
      } catch (e) {
        throw Error(at(side) + e.message);
      }
      panes.push(w);
    }
    const sides = panes.map((w) => w.paneAuto.side());
    const { tests, notes } = autoTests(sides, { simulated: pairMode === "sim" });
    const name = (k, id) => `${many ? `Board ${on[k]} · ` : ""}${id === null ? "the board" : sides[k].flow.nodes.find((n) => n.id === id)?.label || id}`;
    view.say(`Testing… (${tests.length} tests)`);
    const io = {
      boards: on.map((_, k) => k),
      now: () => Date.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      stopped: () => autoStop,
      traces: (k) => panes[k].paneAuto.traces(),
      act: (k, step) => panes[k].paneAuto.act(step),
    };
    const results = await runAutoTests(tests, io, { real: states.includes("real"), nodeName: name, report: view.add, before });
    for (const n of notes) view.note(n);
    view.say(
      !tests.length
        ? "This gave nothing to test: no commands, messages, pins or timers"
        : `${autoStop ? "Stopped: " : ""}${autoSummary(results)}${pairMode === "sim" ? " on this PC" : many ? " on the two chips" : " on the chip"}${notes.length ? ` · ${notes.length} to look at` : ""}`,
    );
  } catch (e) {
    view.say("✗ " + (e.detail || e.message));
  } finally {
    for (const w of panes) w.paneAuto.end();
    busy(false);
  }
};
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || !SIDES.includes(event.data?.pane) || event.data.uploading === undefined) return;
  const other = event.data.pane === "A" ? "B" : "A";
  frames[other]?.then((w) => w.paneOtherUploads(event.data.uploading)).catch(() => {});
});
(async () => {
  await listFlows();
  const known = new Set(flowList.map((f) => f.id));
  for (const side of SIDES) if (known.has(pair[side])) openSide(side, pair[side]); else pair[side] = "";
  await start();
  if (pairMode === "real") await findBoards();
  else if (!shown().length) note("");
})();
