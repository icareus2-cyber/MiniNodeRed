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
const paneOf = (side) => (pair[side] ? sectionOf(side).querySelector("iframe:not([data-gone])")?.contentWindow : null);
function layout() {
  for (const side of SIDES) sectionOf(side).hidden = !pair[side];
  const one = shown().length < 2;
  document.querySelector("main").classList.toggle("one", one);
  document.querySelector("main").classList.toggle("halves", programAbove());
  for (const side of SIDES) by("title" + side).textContent = one ? "Board" : `Board ${side}`;
  by("second").setAttribute("aria-pressed", String(!one));
  by("second").disabled = !shown().length;
  by("empty").hidden = !!shown().length;
  by("blank").hidden = shown().length !== 1; // one board: the other half asks for another program (sidebox.js)
  by("add").hidden = pairMode !== "real";
  by("again").hidden = pairMode !== "sim";
  by("mqtt").hidden = by("testall").hidden = pairMode !== "real";
  for (const id of ["autotest", "mqtt", "flows", "again"]) by(id).disabled = !shown().length;
  by("sim").setAttribute("aria-pressed", String(pairMode === "sim"));
  by("real").setAttribute("aria-pressed", String(pairMode === "real"));
  window.pageLayout();
  by("real").disabled = !usb;
  const q = new URLSearchParams({ mode: pairMode });
  for (const side of shown()) q.set(side.toLowerCase(), pair[side]);
  if (query.get("in")) q.set("in", query.get("in"));
  history.replaceState(null, "", "?" + q);
  if (shown().length)
    try {
      localStorage.setItem(LAST_PAIR, JSON.stringify(pair));
    } catch {}
}
// The page is never empty while there is a project to show: without one in its address it
// opens those of the last time, else the newest one that has a partner, else the newest.
// Each side can then be connected and uploaded by hand, whatever the search for boards says.
const LAST_PAIR = "mf.testPair";
async function openLast() {
  const known = new Set(flowList.map((f) => f.id));
  let last = {};
  try {
    last = JSON.parse(localStorage.getItem(LAST_PAIR)) || {};
  } catch {}
  let ids = SIDES.map((s) => (known.has(last[s]) ? last[s] : ""));
  if (!ids.some(Boolean)) {
    const docs = await Promise.all(flowList.slice(0, 8).map((f) => api("flows/" + encodeURIComponent(f.id)).catch(() => null)));
    const two = docs.find((d) => d && !d.chips?.length && known.has(d.partner));
    const one = two || docs.find((d) => d && !d.chips?.length);
    if (!one) return;
    ids = [one.id, two?.partner || ""];
    if (one.side === 1) ids.reverse();
  }
  SIDES.forEach((s, k) => ids[k] && openSide(s, ids[k]));
}
const leaving = new Set();
function openSide(side, id) {
  pair[side] = id;
  const section = sectionOf(side);
  // The window that goes lets its board's port go first, or the next one finds it in use.
  const old = section.querySelector("iframe:not([data-gone])");
  if (old) {
    old.dataset.gone = "1";
    old.hidden = true;
    const gone = Promise.race([Promise.resolve(old.contentWindow?.paneLetGo?.()).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]).finally(() => (old.remove(), leaving.delete(gone)));
    leaving.add(gone);
  }
  delete frames[side];
  if (!id) return;
  by("pick" + side).value = id;
  const frame = document.createElement("iframe");
  frame.title = `Board ${side}`;
  frame.allow = "serial; clipboard-write; autoplay";
  frame.src = `/?pane=${side}&flow=${encodeURIComponent(pair[side])}${programAbove() ? "&show=1" : ""}`;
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
// The program beside (or above) its test, or only the test: kept for Simulate and for Real
// board apart, and for one board and two. At first: one board has the whole page, so its
// program is there too; of two only while they are simulated. Beside the editor, never: the
// program is there already.
const ABOVE = "mf.program.";
const aboveKey = (beside) => ABOVE + (beside ? "beside." : "") + pairMode + (shown().length > 1 ? 2 : 1);
function besideEditor() {
  try {
    return window.parent !== window && window.parent.document.body.classList.contains("dock-both");
  } catch {
    return false;
  }
}
// One board with the page to itself always opens with its program beside the test: alone, the
// test is a wide window with little in it. ⌘ Show program hides it until the page opens anew.
let oneProgram = true;
const oneAlone = () => shown().length < 2 && !besideEditor();
function programAbove() {
  if (oneAlone()) return oneProgram;
  const beside = besideEditor();
  let kept = null;
  try {
    kept = localStorage.getItem(aboveKey(beside));
  } catch {}
  if (kept !== null) return kept === "1";
  return !beside && (shown().length < 2 || pairMode === "sim");
}
window.pageLayout = () => {
  const on = programAbove();
  by("flows").setAttribute("aria-pressed", String(on));
  for (const side of shown()) paneOf(side)?.paneFlow?.(on);
};
async function setUp(side) {
  const w = await frames[side];
  let info = await w.paneSetup(pairMode, { twin: pair.A === pair.B });
  // Two different projects with one Device ID: a broker would keep only one of them.
  if (side === "B" && pair.A && pair.A !== pair.B && info.deviceId && paneOf("A")?.paneDeviceId?.() === info.deviceId) info = await w.paneSetup(pairMode, { twin: true });
  w.paneFlow(programAbove());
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
// Opened from the editor (its address names a project): that project stays on screen, also
// when a board still runs another program. It used to give way to the board's, so whoever
// chose #77 tested #76 again. The line above each side says what its board runs.
let kept = false;
// The side on screen whose project is what the board runs, or "".
async function sideRunning(s, sides) {
  for (const side of sides) {
    const doc = await api("flows/" + encodeURIComponent(pair[side])).catch(() => null);
    const r = doc && (await api("analyze", { flow: doc, board: s.board || doc.board || "esp32" }).catch(() => null));
    if (r?.prog?.hash === s.prog) return side;
  }
  return "";
}
// Is a board of type `has` (as it says itself) the one this side's project is made for?
// Versions with another memory module are the same board; not known: it may be.
function boardFits(side, want, has) {
  const list = paneOf(side)?.paneBoards?.() || [];
  const kin = (id) => list.find((b) => b.id === id)?.variantOf || id;
  return !want || !has || kin(want) === kin(has);
}
// (Each side has its own port objects: only that one is connected can be told.)
const paneHas = () => shown().some((s) => paneOf(s)?.paneInfo?.()?.link);
let waiting = null;
// Asks every port this page may use that is not connected here, and opens what each board
// runs: #76A on the left, #76B on the right, anything else on a free side.
async function findBoards(ports = null) {
  if (finding || pairMode !== "real") return;
  finding = true;
  for (const id of ["add", "sim", "autotest", "mqtt"]) by(id).disabled = true;
  try {
    const t0 = Date.now();
    const wait = () => note(`🔎 Asking the boards on USB which program they run… ${Math.round((Date.now() - t0) / 1000)} s (a board that is looking for its WiFi or MQTT broker answers after up to 20 s)`);
    wait();
    waiting = setInterval(wait, 1000);
    await Promise.all(leaving);
    const granted = await navigator.serial.getPorts();
    const all = (ports || granted).filter((p) => p.connected !== false);
    if (!all.length)
      return note("Press 🔌 Choose a board and pick its port (only the first time: the browser asks once for each board). Microflow then sees by itself which program it runs.");
    const why = []; // per port: why it did not open
    const heard = (await Promise.all(all.map(async (p) => ({ at: granted.indexOf(p), s: await askPort(p, { failed: (m) => paneHas() || why.push(m) }) })))).filter((x) => x.s);
    clearInterval(waiting);
    const answers = heard.filter((x) => !x.s.silent).map((x) => ({ ...x.s, at: x.at }));
    const quiet = heard.filter((x) => x.s.silent);
    const told = answers.filter((s) => s.prog);
    // A board that is the MQTT broker (lib/brokerfw.js) is no board to test or upload to.
    const brokers = answers.filter((s) => /^broker-/.test(s.id || ""));
    const nameless = answers.length - told.length - brokers.length;
    const connected = new Set(shown().filter((s) => paneOf(s)?.paneInfo?.()?.link));
    const taken = new Set(connected);
    const place = [],
      unknown = [];
    let full = false;
    const spare = []; // boards that the one project on screen does not use: left alone, their side stays empty
    const others = []; // kept: boards with another program than their side
    const strange = []; // boards of another type than the project's: left alone
    if (kept) {
      const free = () => shown().filter((x) => !taken.has(x));
      const rest = [];
      for (const s of told) {
        const side = await sideRunning(s, free());
        if (side) taken.add(side), place.push({ side, status: s, id: pair[side] });
        else rest.push(s);
      }
      const made = {};
      for (const x of free()) made[x] = (await api("flows/" + encodeURIComponent(pair[x])).catch(() => null))?.board;
      for (const s of rest) {
        const want = SIDES[exampleOf(s.ex)?.side ?? 0];
        const fit = free().filter((x) => boardFits(x, made[x], s.board));
        const side = fit.includes(want) ? want : fit[0];
        if (!side && free().length) {
          strange.push(s);
          continue;
        }
        if (!side) {
          if (shown().length < 2) spare.push(s);
          else full = true;
          continue;
        }
        taken.add(side);
        place.push({ side, status: s, id: pair[side] });
        others.push(`Board ${side} still runs ${s.ex ? "#" + s.ex : `“${s.flow || "another program"}”`}`);
      }
      told.length = 0;
    }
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
    spareBoards = spare;
    await listFlows();
    if (place.length) {
      // A side without a board stays: its board may be plugged in, or uploaded to, later.
      const changed = place.filter((p) => pair[p.side] !== p.id || !frames[p.side]);
      for (const p of changed) openSide(p.side, p.id);
      layout();
      for (const p of changed) await setUp(p.side);
      await Promise.all(leaving);
      // One after the other: each side takes the port whose board gives this answer.
      for (const p of place) {
        note(`🔌 Connecting ${p.status.ex ? "#" + p.status.ex : `“${p.status.flow}”`}…`);
        await (await frames[p.side]).paneConnect({ prog: p.status.prog, id: p.status.id, at: p.status.at });
      }
    }
    // Ports that opened, but whose board said nothing: connected to the sides that are free,
    // so that what the board prints shows there.
    const mute = [...quiet, ...answers.filter((s) => !s.prog && !brokers.includes(s))];
    for (const side of shown()) {
      if (!mute.length || paneOf(side)?.paneInfo?.()?.link) continue;
      await (await frames[side]).paneConnect({ any: true, at: mute.shift().at });
    }
    const old = nameless,
      silent = all.length - heard.length - connected.size;
    note(
      [
        others.length > 0 && `⚠ ${others.join("; ")}, not the project shown here. Press ↥ Upload on ${others.length === 1 ? "that side" : "each side"} first; until then a test tries the old program.`,
        spare.length > 0 && `This project uses one board. The other board on USB (${spare.map(boxName).join(", ")}) is left alone; the box on the free side opens it.`,
        brokers.length > 0 && `The MQTT broker board on USB (${brokers.map((s) => s.id).join(", ")}) is left alone.`,
        strange.length > 0 && `Another type of board is on USB (${strange.map((s) => `${s.board}, runs ${boxName(s)}`).join("; ")}): not this project's, left alone.`,
        brokers.length + strange.length > 0 && !paneHas() && "Plug in this project's board and press 🔌 Choose a board, or press ↥ Upload and choose its port.",
        full && "Two boards are open already: more cannot be shown.",
        ...unknown.map((name) => `A board runs “${name}”, which is not among your saved projects, so it cannot be opened here.`),
        old > 0 && `A board is there whose program does not say its name (uploaded with an older Microflow). ${shown().length ? "Upload the project below to it once more" : "Press ◀ Back to editing, open its project and upload it once more"}; then it is recognised.`,
        quiet.length > 0 && `${quiet.length === 1 ? "A USB port is" : quiet.length + " USB ports are"} open, but the board does not answer. ${shown().length ? "Look at its messages in the terminal below, or press ⟲ Reboot. No messages at all: it has no Microflow program yet (↥ Upload), or it is another device." : "It has no Microflow program yet, or it is another device: press ◀ Back to editing, open a project and upload it."}`,
        !heard.length && !connected.size && `⚠ The board's USB port could not be opened: another program uses it. Close Arduino IDE, PuTTY or any other serial monitor (and other Microflow tabs), then press 🔌 Choose a board again. Still the same: unplug the board and plug it in again.`,
        why.length > 0 && `Chrome says: ${[...new Set(why)].join(" · ")}`,
        ...quiet.map((x) => (x.s.text.trim() ? `The board that does not answer printed: ${x.s.text.replace(/\s+/g, " ").trim().slice(-160)}` : "The board that does not answer printed nothing.")),
        heard.length > 0 && silent > 0 && "Another USB port could not be opened: another page or program uses it.",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  } catch (e) {
    note("⚠ " + (e.detail || e.message));
  } finally {
    clearInterval(waiting);
    finding = false;
    by("add").disabled = by("sim").disabled = false;
    layout();
  }
}
// Nothing saved yet: the example with two boards.
by("example").onclick = async () => {
  by("example").disabled = true;
  try {
    const p = await projectOf({ prog: "-", ex: "76A", flow: "" });
    await listFlows();
    const doc = await api("flows/" + encodeURIComponent(p.id));
    openSide("A", p.id);
    if (doc.partner) openSide("B", doc.partner);
    await start();
  } catch (e) {
    note("⚠ " + (e.detail || e.message));
  } finally {
    by("example").disabled = false;
  }
};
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
  const numbers = []; // for the browser tab: "#76A #76B · Test board"
  for (const side of shown()) {
    const info = paneOf(side)?.paneInfo?.();
    if (!info) continue;
    if (info.ex) numbers.push("#" + info.ex);
    const key = JSON.stringify([info, pairMode, shown().length]);
    const box = by("id" + side);
    if (box.dataset.key === key) continue;
    box.dataset.key = key;
    const other = info.link && info.has && (info.state === "other" || info.state === "older");
    // "Board A (COM7)": found by itself, or noted by a click.
    const title = by("title" + side);
    title.textContent = `${shown().length < 2 ? "Board" : "Board " + side}${pairMode === "real" && info.link ? ` (${info.com || "COM ?"})` : ""}`;
    const canNote = pairMode === "real" && info.link && !info.comFound && !!info.id;
    title.onclick = canNote ? () => paneOf(side)?.paneNoteCom() : null;
    title.classList.toggle("note", canNote);
    title.title = canNote ? "The browser does not tell the COM number. Click to note it: it is remembered for this board" : "";
    const tag = Object.assign(document.createElement("b"), { className: "tag", textContent: info.ex ? "#" + info.ex : "", hidden: !info.ex });
    const text = pairMode === "sim" ? "simulated" : info.misfit ? `⚠ ${info.misfit}` : !info.link ? "🔌 NOT CONNECTED: press Choose a board" : info.state === "same" ? (info.link === "real" ? "✓ on the board, without Simulate" : "✓ on the board") : other ? (info.state === "older" ? "⚠ the board has another version" : `⚠ the board runs ${info.has.ex ? "#" + info.has.ex : `“${info.has.name}”`}`) : info.link === "wait" ? "waiting for the board…" : "connected";
    const state = Object.assign(document.createElement("span"), { className: `state ${pairMode === "sim" ? "" : !info.link ? "warn" : info.state === "same" && info.link !== "real" ? "good" : "warn"}`, textContent: text });
    box.replaceChildren(tag, state);
    // Its USB port, and whether it reaches the other board.
    if (pairMode === "real" && info.link) {
      if (info.net !== null) box.append(Object.assign(document.createElement("span"), { className: `state ${info.net ? "warn" : "good"}`, title: info.net, textContent: info.net ? `⚠ ${/^no WiFi/.test(info.net) ? "no WiFi" : "MQTT broker not reached"}${shown().length > 1 ? ": it cannot talk to the other board" : ": no messages come or go"}` : "· MQTT ✓" }));
    }
    if (other && info.state === "other") {
      const open = Object.assign(document.createElement("button"), { textContent: "Open it", title: "Opens the project this board runs" });
      open.onclick = async () => {
        open.disabled = true;
        const p = await projectOf(info.has.status, [pair[side]]).catch(() => null);
        if (!p) return note("That program is not among your saved projects.");
        await listFlows();
        openSide(side, p.id);
        await setUp(side);
        await Promise.all(leaving);
        await (await frames[side]).paneConnect({ prog: info.has.status.prog, id: info.has.status.id });
        layout();
      };
      box.append(open);
    }
    by("board" + side).textContent = info.board;
  }
  // Uploaded since: the warning about the old programs is done.
  if (/^⚠ Board . still runs/.test(by("note").textContent) && shown().every((x) => paneOf(x)?.paneInfo?.()?.state === "same")) note("");
  // "Press ↥ Upload" is no advice for a program that does not fit its board.
  if (/^(⚠ Board . still runs|A board is there whose)/.test(by("note").textContent) && shown().some((x) => paneOf(x)?.paneInfo?.()?.misfit)) note("");
  // The MQTT test is for programs that use MQTT.
  by("mqtt").hidden = pairMode !== "real" || !shown().some((s) => paneOf(s)?.paneUsesMqtt?.());
  document.title = `${numbers.length ? numbers.join(" ") + " · " : ""}Test board · Microflow`;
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
  if (oneAlone()) {
    oneProgram = !oneProgram;
    return window.pageLayout();
  }
  try {
    localStorage.setItem(aboveKey(besideEditor()), programAbove() ? "0" : "1");
  } catch {}
  window.pageLayout();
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
// Shown beside the flow (in=1) or in a window of its own (in=2) by the editor (testdock.js).
const editorPage = () => {
  const w = window.parent !== window ? window.parent : window.opener;
  try {
    return w && !w.closed && typeof w.dockEdit === "function" ? w : null;
  } catch {
    return null;
  }
};
window.editorWindow = editorPage; // ⚙ on a display (screensetup.js)
const placed = query.get("in") || "";
// Another project was opened in the editor beside this page (testdock.js): the sides change
// to it; this page itself stays.
window.pageGo = async (url) => {
  const q = new URLSearchParams(url.split("?")[1] || "");
  const mode = q.get("mode") === "real" && usb ? "real" : "sim";
  const changedMode = mode !== pairMode;
  if (by("autotest").disabled && shown().length) return note("⚠ A test is running: press ■ Stop first, then choose the project here.");
  pairMode = mode;
  kept = true;
  await listFlows();
  for (const side of SIDES) if ((q.get(side.toLowerCase()) || "") !== pair[side]) openSide(side, q.get(side.toLowerCase()) || "");
  if (changedMode || pairMode === "sim") await start();
  else await startSome();
  if (pairMode === "real") await findBoards();
};
// Before the editor closes or moves this page: its boards' ports are free at once.
window.pageLetGo = () => Promise.all(shown().map((s) => Promise.resolve(paneOf(s)?.paneLetGo?.()).catch(() => {})));
const edit = async (side) => {
  if (placed && editorPage()) return editorPage().dockEdit(pair[side]);
  if (pairMode === "sim") await api("runtime/stop", {}).catch(() => {});
  try {
    sessionStorage.setItem("mf.intro", "1"); // straight to the editor (splash.js)
  } catch {}
  location.href = "/?" + (pair[side] ? "flow=" + encodeURIComponent(pair[side]) : "app");
};
by("back").onclick = () => (placed === "2" && editorPage() ? editorPage().dockBack() : edit(shown()[0] || "A"));
if (placed === "1") by("back").hidden = by("heading").hidden = true;
if (placed === "2" && editorPage()) {
  by("back").textContent = "⧉ Put back";
  by("back").title = "Back beside the flow, in the editor's window";
}
// Saved in the editor: the sides that show that project take the new version.
if (typeof BroadcastChannel !== "undefined")
  new BroadcastChannel("microflow-dock").onmessage = async ({ data }) => {
    const sides = shown().filter((s) => pair[s] === data?.saved);
    if (!sides.length || by("autotest").disabled) return;
    // Saved for another board: that side opens anew, and its board is looked for again.
    const doc = await api("flows/" + encodeURIComponent(data.saved)).catch(() => null);
    let moved = false;
    for (const side of sides) {
      const w = paneOf(side);
      if (doc?.board && w?.paneBoard && w.paneBoard() !== doc.board && !w.paneUploading()) openSide(side, pair[side]), (moved = true);
      else await w?.paneReload?.().catch((e) => note("⚠ " + e.message));
    }
    await listFlows();
    if (pairMode === "sim") return start();
    if (!moved) return;
    kept = true;
    await startSome();
    await findBoards();
  };
for (const side of SIDES) {
  by("edit" + side).onclick = () => edit(side);
  by("pick" + side).onchange = async () => {
    kept = true;
    const ask = (id) => api("flows/" + encodeURIComponent(id)).catch(() => null);
    const was = await ask(pair[side]);
    openSide(side, by("pick" + side).value);
    // A side of a pair (#78A): the other one beside it goes along, or they would not talk.
    // A project for one board: the partner of the one before goes, and its side is empty.
    const other = side === "A" ? "B" : "A";
    const doc = await ask(pair[side]);
    if (doc?.partner && flowList.some((f) => f.id === doc.partner)) {
      if (doc.partner !== pair[other]) openSide(other, doc.partner);
    } else if (pair[other] && was?.partner === pair[other]) openSide(other, "");
    if (pairMode === "sim") return startSome();
    layout();
    for (const s of shown()) if (!paneOf(s)?.paneInfo?.()?.link) await setUp(s).catch((e) => note("⚠ " + e.message));
    await findBoards(); // what the boards run, against what is on screen now
  };
}
// 🧪 Auto test (autotest.js): the boards as they run now, simulated or real.
let autoStop = false;
// The result list with its ■ Stop and ✕ Close; busy(on) locks the page meanwhile.
function resultArea() {
  const area = by("autoResults");
  const view = autoResultsView(() => (autoStop = true));
  area.replaceChildren(view.box);
  area.hidden = false;
  const close = Object.assign(document.createElement("button"), { textContent: "✕ Close", onclick: () => (area.hidden = true), hidden: true });
  view.stop.after(close);
  const busy = (on) => {
    for (const id of ["autotest", "testall", "mqtt", "sim", "real", "again", "back", "add", "second", "editA", "editB", "closeA", "closeB", "pickA", "pickB"]) by(id).disabled = on;
    by("blank").inert = on;
    view.stop.hidden = !on;
    close.hidden = on;
  };
  busy(true);
  autoStop = false;
  return { view, busy };
}
const pageIo = (panes) => ({
  boards: panes.map((_, k) => k),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  stopped: () => autoStop,
  traces: (k) => panes[k].paneAuto.traces(),
  act: (k, step) => panes[k].paneAuto.act(step),
});
// 📡 MQTT test: is there feedback from the broker? (autotest.js autoMqtt)
by("mqtt").onclick = async () => {
  const { view, busy } = resultArea();
  view.say("Asking the boards… (up to 20 s while a board looks for its broker)");
  const panes = [],
    sides = [];
  try {
    for (const side of shown()) {
      const w = await frames[side];
      sides.push(
        await w.paneAuto.beginMqtt().catch((e) => {
          throw Error((shown().length > 1 ? `Board ${side}: ` : "") + e.message);
        }),
      );
      panes.push(w);
    }
    const { rows, tests } = autoMqtt(sides);
    view.say("Sending messages through the broker…");
    const results = await runAutoTests(tests, pageIo(panes), { before: rows, report: view.add, nodeName: (k, id) => `${shown().length > 1 ? `Board ${shown()[k]} · ` : ""}${sides[k].flow.nodes.find((n) => n.id === id)?.label || "the board"}` });
    const bad = results.filter((r) => r.ok === false).length;
    view.say(autoStop ? "Stopped" : bad ? "✗ MQTT has a problem: see below" : tests.length ? "✓ MQTT works: every message came back" : "MQTT: see below");
  } catch (e) {
    view.say("✗ " + (e.detail || e.message));
  } finally {
    for (const w of panes) w.paneAuto.end();
    busy(false);
  }
};
by("autotest").onclick = async () => {
  const { view, busy } = resultArea();
  view.say("Starting…");
  try {
    await testShown(view);
  } catch (e) {
    view.say("✗ " + (e.detail || e.message));
  } finally {
    busy(false);
  }
};
// Tests what is on screen; returns the results. (Also for each program of 🧪 Test all.)
async function testShown(view) {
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
    if (pairMode === "real") await mqttProof(on, view); // mqttcheck.js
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
    const io = pageIo(panes);
    const results = await runAutoTests(tests, io, { real: states.includes("real"), nodeName: name, report: view.add, before });
    for (const n of notes) view.note(n);
    view.say(
      !tests.length
        ? "This gave nothing to test: no commands, messages, pins or timers"
        : `${autoStop ? "Stopped: " : ""}${autoSummary(results)}${pairMode === "sim" ? " · simulated on this PC: no board was tested" : many ? " on the two chips" : " on the chip"}${notes.length ? ` · ${notes.length} to look at` : ""}`,
    );
    return results;
  } finally {
    for (const w of panes) w.paneAuto.end();
  }
}
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || !SIDES.includes(event.data?.pane) || event.data.uploading === undefined) return;
  const other = event.data.pane === "A" ? "B" : "A";
  frames[other]?.then((w) => w.paneOtherUploads(event.data.uploading)).catch(() => {});
});
(async () => {
  await listFlows();
  const known = new Set(flowList.map((f) => f.id));
  for (const side of SIDES) if (known.has(pair[side])) openSide(side, pair[side]); else pair[side] = "";
  kept = shown().length > 0;
  if (!kept) await openLast();
  await start();
  if (pairMode === "real") await findBoards();
  else if (!shown().length) note("");
})();
