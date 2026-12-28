// ── 🧪 Test board ──
// A project is one board. Two boards meet only when they run: 🧪 Test board (and
// ▶ Simulate / ▶ Start real of a project that has a partner) opens pair.html, with both
// projects side by side. Each side is this same page in a window of its own (?pane=A / B,
// onechip.js): its own flow, connection, COM port, upload, terminal and ⟲ Reboot.
// flow.partner = the id of the other board's project, remembered when saved.

// Saves a project from before (several chips) as one project per chip and returns the id
// of the first (or of `side`: 0 = A, 1 = B). The old one is kept, and remembers its parts
// so it is split only once; a fresh copy of an example is replaced by them.
async function splitSaved(doc, fresh, side = 0) {
  const parts = splitChips(doc);
  if (parts.length === 1) return (await api("flows", { ...parts[0], ...(doc.id ? { id: doc.id } : {}) })).id;
  if (!fresh && doc.splitInto?.length) {
    const saved = new Set((await api("flows")).map((f) => f.id));
    if (doc.splitInto.every((id) => saved.has(id))) return doc.splitInto[0];
  }
  // An example for the board you chose, but with another memory module (Freenove N8R8 /
  // N16R8): each part is for yours.
  const mine = $("board").value;
  const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
  const mineToo = fresh && parts.some((p) => p.board !== mine) && parts.every((p) => p.board && kin(p.board) === kin(mine));
  if (mineToo) for (const p of parts) p.board = mine;
  const ids = parts.map(() => crypto.randomUUID());
  for (const [i, p] of parts.entries()) await api("flows", { ...p, id: ids[i], partner: ids[i ? 0 : 1], ...(doc.example ? { side: i } : {}) });
  if (doc.id) {
    for (const t of await api(`flows/${encodeURIComponent(doc.id)}/tests`).catch(() => []))
      await api(`flows/${ids[0]}/tests`, { name: t.name, steps: t.steps, ...t, id: undefined, last: undefined }).catch(() => {});
    if (fresh) await api("flows/delete", { ids: [doc.id] });
    else await api("flows", { ...doc, splitInto: ids }).catch(() => {});
  }
  setTimeout(
    () =>
      toast(
        `This has ${parts.length} boards: now one project each. This is “${parts[side].name}”; the other${parts.length > 2 ? "s are" : " is"} in Saved flows ▤. 🧪 Test board tries them.${mineToo ? ` Both are set to ${shortBoard(mine)}, the board you chose.` : ""}`,
      ),
    400,
  );
  return ids[side];
}

// The partner's name while it exists: { id, name }, or null.
async function pairPartner() {
  if (!flow.partner) return null;
  const f = (await api("flows").catch(() => [])).find((x) => x.id === flow.partner);
  return f ? { id: f.id, name: f.name } : null;
}
// Opens both side by side. The project is saved first: its window opens the saved one.
async function openPair(other, mode) {
  const same = other === "same";
  if (flow.partner !== other && !same) {
    flow.partner = other;
    dirty = true;
  }
  if (dirty || !flow.id) await saveFlow();
  dirty = false;
  const q = new URLSearchParams({ a: flow.id, b: same ? flow.id : other, mode });
  await dockOpen("test", "/pair.html?" + q); // testdock.js
}
// 🧪 Test board: one board or two, real or simulated, on one page. It finds the boards on
// USB by itself and connects them; the project on screen stays, with its partner beside it
// (pairpage.js says when a board still runs another program).
async function boardsUrl() {
  if (typeof helpActive === "function" && helpActive()) throw Error("Close the help example first (✕ Back to my flow).");
  const q = new URLSearchParams({ mode: webSerialSupported ? "real" : "sim" });
  if (flow.id || flow.nodes.length) {
    // Another board chosen in the Device panel counts too: the test page opens the saved
    // project, and went on with the board before.
    screenShowsInputs(); // the board's own screen needs no wires by hand (chipuses.js)
    if (dirty || !flow.id || flow.board !== $("board").value) await saveFlow();
    const p = await pairPartner();
    const right = p && flow.side === 1; // its B side
    q.set("a", right ? p.id : flow.id);
    if (p) q.set("b", right ? flow.id : p.id);
  }
  dirty = false;
  return "/pair.html?" + q;
}

if (!PANE) {
  $("pairButton").onclick = attempt(() => dockOpen("test"));
  // A project with a partner: with it, or alone?
  for (const [id, mode, text] of [
    ["simulate", "sim", "Simulate"],
    ["start", "real", "Start real"],
  ]) {
    const alone = $(id).onclick;
    $(id).onclick = (event) => {
      if (!flow.partner || (typeof helpActive === "function" && helpActive())) return alone.call($(id), event);
      return attempt(async () => {
        const p = await pairPartner();
        if (!p) return alone.call($(id), event);
        choose(`${text}: with the other board?`, `This project works together with “${p.name}”.`, [
          { label: "⧉ Both, side by side", primary: true, run: attempt(() => openPair(p.id, mode)) },
          { label: "Only this board", run: () => alone.call($(id), event) },
          { label: "Cancel" },
        ]);
      })();
    };
  }
} else {
  // ── A window of the pair ──
  const dock = el("section", "pane-dock");
  const simBox = el("div", "pane-sim");
  const realBox = el("div", "pane-real");
  dock.append(simBox, realBox);
  // The line between the program and its test: drag it (remembered, the same for both sides).
  const split = el("div", "pane-split");
  split.title = "Drag to change the sizes; double click: half and half";
  // A wide window has them side by side, a narrow one above each other (style.css).
  const wide = window.matchMedia("(min-width: 1100px)");
  const PANE_TEST = "mf.paneTest"; // the test's share of the height (or width), in percent
  const setTest = (percent, keep = true, across = wide.matches) => {
    const share = Math.min(80, Math.max(20, Number(percent) || 50));
    document.documentElement.style.setProperty(across ? "--pane-side" : "--pane-test", share + (across ? "vw" : "vh"));
    if (keep)
      try {
        localStorage.setItem(PANE_TEST + (across ? "Wide" : ""), String(share));
      } catch {}
  };
  try {
    setTest(localStorage.getItem(PANE_TEST), false, false);
    setTest(localStorage.getItem(PANE_TEST + "Wide"), false, true);
  } catch {}
  const splitAt = (e) => 100 - (wide.matches ? e.clientX / window.innerWidth : e.clientY / window.innerHeight) * 100;
  split.onpointerdown = (event) => {
    split.setPointerCapture(event.pointerId);
    split.onpointermove = (e) => setTest(splitAt(e), false);
    split.onpointerup = split.onpointercancel = (e) => {
      split.onpointermove = split.onpointerup = split.onpointercancel = null;
      setTest(splitAt(e));
      wires();
    };
  };
  split.ondblclick = () => setTest(50);
  document.querySelector(".workspace").append(split, dock);
  const say = (message) => window.parent.postMessage({ pane: PANE, ...message }, location.origin);
  let out = null;
  const line = (cls, text) => {
    if (!out) return;
    const end = out.scrollTop + out.clientHeight >= out.scrollHeight - 8;
    out.append(el("div", cls, text));
    while (out.children.length > 400) out.firstChild.remove();
    if (end) out.scrollTop = out.scrollHeight;
  };
  window.paneLine = line;
  // The simulated board's terminal: what it prints and does, and commands to it.
  function simDock() {
    const head = el("div", "test-pane-head");
    const reboot = el("button", "tw-reboot", "⟲ Reboot");
    reboot.title = `Restarts only Board ${PANE}: its program starts from the beginning`;
    reboot.onclick = attempt(async () => {
      line("note", `— ⟲ rebooting Board ${PANE} —`);
      nodeValues.clear();
      for (const v of document.querySelectorAll(".node-value")) v.textContent = "";
      const s = await api("runtime/restart", {});
      showSimPins(s.pins, s.lcd);
    });
    const clear = el("button", "", "Clear");
    clear.onclick = () => out.replaceChildren();
    head.append(el("strong", "", "⌨ Terminal"), el("span", "muted", "simulated on this PC"), reboot, clear);
    out = el("div", "test-log pane-log");
    const row = el("form", "test-line");
    const input = el("input");
    const words = flow.nodes.filter((n) => n.type === "terminal" && n.config?.command).map((n) => n.config.command);
    input.placeholder = `${words.length ? words.slice(0, 4).join(" · ") + " · " : ""}help, then Enter`;
    input.setAttribute("aria-label", "Command");
    row.append(input, el("button", "", "Send"));
    row.onsubmit = (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      line("cmd", "› " + text);
      fetch("/sim/terminal?chip=" + PANE, { method: "POST", body: text })
        .then(async (r) => {
          const reply = (await r.text()).replace(/^\{"error":"(.*)"\}$/, "$1");
          if (!r.ok || !reply.startsWith("→")) line(r.ok ? "reply" : "error", reply); // "→": the flow has it and shows what it does
        })
        .catch((e) => line("error", e.message));
    };
    simBox.replaceChildren(ioPanelBox(), head, out, row);
  }
  // The real board: upload, connection, COM port and terminal (testwindow.js).
  function realDock() {
    const bar = el("div", "pane-real-bar");
    const live = button("▶ Start real", () => $("start").click());
    live.title = "Shows what this board does on its flow (upload it first, Debug build)";
    bar.append(live, button("■ Stop", () => $("stop").click()));
    out = null;
    if (!webSerialSupported) return realBox.replaceChildren(el("p", "warn", "Real boards need Chrome or Edge (Web Serial), on https:// or localhost."));
    // On the page before it is built: controls of the page move into it (usbsection.js).
    if (!testWin.body) realBox.append((testWin.body = el("div", "test-body")));
    testWinBuild();
    const pane = testWin.panes[0].box;
    pane.querySelector(".pane-real-bar")?.remove();
    pane.querySelector(".test-pane-head").append(bar); // one line: port, boards, start / stop
    testWin.panes[0].upload.after(ioPanelBox());
    testWinUploads(true);
  }
  // What the simulator says about this board, in words.
  window.paneEvent = (event) => {
    if (paneIs !== "sim" || !out || event.kind === "trace" || event.kind === "gpio" || event.kind === "scope" || event.kind === "indicator") return;
    const text = String(event.message).replace(/^Board [AB] · /, "");
    if (text === "Runtime stopped" && !out.children.length) return; // the run before this one
    line(event.kind, text + (event.payload !== undefined ? ": " + String(event.payload).slice(0, 400) : ""));
  };
  // Called by pair.html.
  window.paneSetup = async (mode, { twin = false } = {}) => {
    await appReady;
    paneIs = mode;
    simBox.hidden = mode !== "sim";
    realBox.hidden = mode === "sim";
    // Two boards with the same project need a Device ID each.
    const id = $("deviceId").value.trim();
    if (twin && PANE === "B" && id && !id.endsWith("-2")) $("deviceId").value = id.slice(0, 30) + "-2";
    if (mode === "sim") {
      if (emuActive) await stopEmulation();
      if (browserSerial.port) await browserSerial.disconnect().catch(() => {});
      simDock();
    } else {
      showSimPins(null);
      realDock();
    }
    render();
    return { name: flow.name, board: shortBoard($("board").value), deviceId: $("deviceId").value.trim(), flow: structuredClone(flow) };
  };
  window.paneSimStarted = async () => {
    $("runtimeMode").value = "host";
    const s = await api("runtime/status?chip=" + PANE);
    resetTestDevices();
    showSimPins(s.pins, s.lcd);
    render();
  };
  // Connects to the board that gives this answer (program and Device ID), among the ports
  // the browser lets this page use: pair.html has asked them before.
  // want.any: a port whose board did not answer; it is connected all the same, so that its
  // messages show. The one tried first is the port at the same place in the list.
  window.paneConnect = async (want) => {
    const p = testWin.panes[0];
    if (!p) return false;
    ioFollow.wait = true; // no ▶ Start real on a board that is let go again
    try {
      const ports = await navigator.serial.getPorts();
      const first = ports[want.at];
      for (const port of [...new Set([first, ...ports])].filter(Boolean)) {
        if (port.connected === false || p.mon.port) continue;
        try {
          await p.connect(port);
        } catch {
          continue; // open elsewhere
        }
        if (want.any) return true;
        const s = await handshake(18, 1200);
        if (!s && port === first) return true; // busy with its network now: it answered before
        if (s?.prog === want.prog && s.id === want.id) return true;
        await p.mon.disconnect().catch(() => {});
        chipLast = null;
      }
      return false;
    } finally {
      ioFollow.wait = false;
    }
  };
  // 🧪 Test all (testall.js): the place of this board's port in the browser's list, −1: none.
  window.paneBoards = () => boards;
  window.paneBoard = () => $("board").value;
  window.paneUploading = () => $("upload").disabled;
  window.panePortAt = async () => (browserSerial.port ? (await navigator.serial.getPorts()).indexOf(browserSerial.port) : -1);
  // Uploads this side's program to the board on that port, With Simulate, without a question.
  window.paneUpload = async (at, say) => {
    const port = (await navigator.serial.getPorts())[at];
    if (!port || port.connected === false) throw Error("The board is not on USB any more.");
    if (paneUsesMqtt()) {
      say("Trying the MQTT broker…");
      const bad = (await mqttNeeds()).filter((x) => x.ok === false);
      if (bad.length) throw Object.assign(Error(`it uses MQTT. ${bad.map((x) => x.text).join(" ")}`), { skipped: true });
    }
    const job = newStopJob();
    $("upload").disabled = true;
    uploadPortGiven = port;
    try {
      await uploadInBrowser({
        job,
        flow: structuredClone(chipFlow()),
        settings: { ...settings(), serialIo: true },
        stage: say,
        progress: (pct) => pct && say(`Writing the program… ${pct} %`),
      });
      markUploaded();
    } finally {
      uploadPortGiven = null;
      if (stopJob === job) stopJob = null;
      $("upload").disabled = false;
    }
  };
  // Stops a compile; a program that is being written is finished, so that the board has one.
  window.paneUploadStop = () => stopJob && stopJob.phase === "before" && stopJob.stop();
  // Waits until the board answers with this program, and has its broker when it uses MQTT.
  // Returns what is missing after that time, or "".
  window.paneReady = async (ms, stopped) => {
    let why = "The board did not answer after the upload.";
    for (const end = Date.now() + ms; Date.now() < end && !stopped(); await new Promise((r) => setTimeout(r, 700))) {
      if (!browserSerial.port) continue;
      const s = await handshake(6).catch(() => null);
      if (!s) continue;
      const p = progWanted ? autoProgram(s, progWanted) : null;
      if (p?.state !== "same") why = p?.text || why;
      else if (!(why = paneNet(s) || "")) return "";
    }
    return why;
  };
  window.paneLetGo = async () => {
    ioFollow.wait = true;
    for (const m of [...openMonitors]) await m.disconnect().catch(() => {});
  };
  window.paneNoteCom = () => askComNote(chipLast?.id, window.parent);
  // The board's way to the other one: "" when it is there, else what is missing.
  window.paneUsesMqtt = usesMqtt; // mqttready.js
  // For mqttcheck.js: what the program needs, what that depends on, and new values for it.
  window.paneMqttNeeds = mqttNeeds;
  window.paneDeviceId = () => $("deviceId").value.trim();
  window.paneMqttKey = () => {
    const s = settings();
    return JSON.stringify([s.ssid, s.host, s.port, s.username, s.network, s.mqtt, s.usbTest]);
  };
  window.paneNetSet = (values) => {
    for (const [id, value] of Object.entries(values)) $(id).value = value;
    if (paneIs !== "sim") testWinUploads(true);
  };
  const paneNet = (s) => {
    if (!paneUsesMqtt()) return null;
    if (s.net === 0) return "no MQTT broker: the program on it was built without MQTT";
    if (s.wifi !== undefined && s.wifi !== 3) return `no WiFi: ${describeWifi(s.wifi, selectedBoard()?.family)}`;
    return s.mqtt === undefined || s.mqtt === 0 ? "" : `no MQTT broker: ${describeMqtt(s.mqtt)}`;
  };
  // What this side is, for the line above it.
  window.paneInfo = () => {
    const link = paneIs === "sim" ? "" : ioState();
    const p = link && link !== "wait" && progWanted ? autoProgram(chipLast, progWanted) : null;
    return {
      ex: progWanted?.ex || "",
      board: shortBoard($("board").value),
      link,
      misfit: (paneIs !== "sim" && testWin.panes[0]?.misfit && testWin.panes[0].misfitSays) || "", // a pin this board does not have
      state: p?.state || "",
      com: comOfBoard(), // testwindow.js
      comFound: !!browserSerial.port?.comFound,
      id: chipLast?.id || "",
      // Can it talk to the other board? null: not known, or it does not use MQTT.
      net: link && link !== "wait" && chipLast ? paneNet(chipLast) : null,
      has: chipLast?.prog ? { ex: chipLast.ex || "", name: chipLast.flow || "", status: { prog: chipLast.prog, id: chipLast.id, flow: chipLast.flow, ex: chipLast.ex, board: chipLast.board } } : null,
    };
  };
  // The project was saved in the editor beside this window: its new version, with the
  // board still connected (it keeps its old program until ↥ Upload).
  window.paneReload = async () => {
    if ($("upload").disabled) return; // being uploaded
    // Saved without a change to the program (or only moved boxes): nothing here changes.
    const doc = await api("flows/" + encodeURIComponent(flow.id));
    if (sameProgram(doc, flow)) return;
    dirty = false;
    await loadFlow(flow.id);
    dirty = false;
    if (paneIs !== "sim") testWinUploads(true);
  };
  // The flow shows on request (pair.html): what it does is in the panel (iopanel.js).
  window.paneFlow = (show) => {
    document.documentElement.classList.toggle("pane-flow", show);
    render();
  };
  // This board's COM number, for the other window: two alike boards are told apart by it.
  window.paneCom = () => [browserSerial.port, testWin.ports.get(PANE)].filter((p) => p?.comName && p.connected !== false).map((p) => p.comName);
  // One upload at a time on the server: the other window's ↥ Upload waits.
  window.paneOtherUploads = (busy) => {
    for (const b of dock.querySelectorAll(".tw-upload button.primary"))
      if (busy && !b.disabled) {
        b.disabled = true;
        b.dataset.other = "1";
        b.title = "The other board is uploading: this one can start when it has finished";
      } else if (!busy && b.dataset.other) {
        b.disabled = false;
        b.title = "";
        delete b.dataset.other;
      }
  };
  new MutationObserver(() => say({ uploading: $("upload").disabled })).observe($("upload"), { attributes: true, attributeFilter: ["disabled"] });
  // The flow is made in the editor: here its boxes are only used (PUSH, sliders, ▶).
  $("canvas").addEventListener(
    "pointerdown",
    (event) => {
      if (event.target.closest(".flow-node") && !event.target.closest("button, input, select, textarea, .emu-controls, .sim-controls")) event.stopPropagation();
    },
    true,
  );
  document.addEventListener("keydown", (event) => !event.target.closest("input, textarea, select") && event.stopImmediatePropagation(), true);
}
