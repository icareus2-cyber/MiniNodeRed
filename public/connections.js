// ── 🔌 Connections: every serial port and what is on it ──
// One window for all the ways Microflow uses a port: the console (serial monitor),
// ▶ Start real (PC input emulation, "SIM mode"), an upload, 🔍 Chip info and the
// 🧪 Test window's panes. Each row: the port, what uses it now, the chip of the flow
// it belongs to, the board last found on it, and a button to disconnect it (or to use
// a free port for the chip on screen). Opened from the top bar's serial badge and ↻.
// The USB controls themselves are on the Upload page (usbsection.js): usbShowPage().
// The server's ports and jobs come from GET /api/serial/connections; Web Serial ports
// (seriallink.js, one per chip) are this browser's own.

// The chip of the flow a port belongs to: by the port saved in its Device panel, or
// the chip whose Web Serial link has it.
function connChipOf(path, link) {
  const chips = chipsOf();
  const c = link
    ? chips.find((x) => x.id === link.chipId)
    : chips.find((x) => (x.serialPort || "").trim() === path) ||
      (chips.length === 1 && $("serialPort").value.trim() === path ? chips[0] : null);
  if (!c) return null;
  const boardId = c.id === currentChipId() ? $("board").value : c.board || $("board").value;
  return { chip: c, board: boards.find((b) => b.id === boardId) || null };
}
// What uses a connection of the chip: the Test window pane, ▶ Start real or the console.
function connUse(chipId) {
  const sim = typeof emuActive !== "undefined" && emuActive && chipId === currentChipId();
  if (sim) return { text: "SIM mode (▶ Start real: PC input emulation)", kind: "sim" };
  const pane = typeof testWin !== "undefined" && testWin.dialog?.open && testWin.panes.find((p) => p.chip.id === chipId);
  if (pane) return { text: "🧪 Test window", kind: "test" };
  return { text: "Console (serial monitor)", kind: "console" };
}
// The board found on the port, as one line.
function connFound(chip) {
  if (!chip) return "";
  return [chip.chip, chip.memory, chip.mac && `MAC ${chip.mac}`, chip.boardLabel && `last upload: ${chip.boardLabel}`]
    .filter(Boolean)
    .join(" · ");
}
// Closes one connection, whatever uses it (▶ Start real is stopped first).
async function connDisconnect({ link, local }) {
  const sim = typeof emuActive !== "undefined" && emuActive;
  if (sim && ((link && link === browserSerial) || (local && localSerialFor(currentChipId()))))
    await stopEmulation();
  if (link) {
    await link.disconnect();
    return;
  }
  const status = await api("serial/disconnect", {});
  localSerialConnected = !!status.connected;
  localSerialPath = status.path || null;
  if ($("serialTransport").value === "local") updateSerialUI(localSerialConnected, "Serial disconnected");
}
// Before an upload over USB: every serial connection of this page lets its port go, so
// the uploader can open the board's port: ▶ Start real, the 🧪 Test window's panes, the
// chips' Web Serial links and the server's serial monitor. keep: a Web Serial port the
// upload already holds. Returns what was closed ("COM20 (Test window, Chip 1)"…), and
// the upload's log says so. A port held by another program or another Microflow tab
// cannot be closed from here: the upload's error then names it.
async function releaseAllPorts(keep = null) {
  const closed = [];
  const name = (port) => port?.comName || "Web Serial port";
  if (typeof emuActive !== "undefined" && emuActive) {
    await stopEmulation().catch(() => {});
    closed.push("▶ Start real (PC input emulation)");
  }
  if (typeof testWin !== "undefined")
    for (const pane of testWin.panes)
      if (pane.mon.port && pane.mon.port !== keep) {
        const port = pane.mon.port;
        await pane.mon.disconnect().catch(() => {});
        pane.say("— disconnected: an upload needs the serial ports —\n");
        closed.push(`${name(port)} (🧪 Test window, ${pane.chip.name})`);
      }
  if (typeof serialLinks !== "undefined")
    for (const link of serialLinks.values())
      if (link.port && link.port !== keep) {
        const port = link.port;
        await link.disconnect().catch(() => {});
        closed.push(`${name(port)} (Web Serial)`);
      }
  if (browserSerial.port && browserSerial.port !== keep) {
    const port = browserSerial.port;
    await browserSerial.disconnect().catch(() => {});
    closed.push(`${name(port)} (Web Serial)`);
  }
  if (typeof localSerialConnected !== "undefined" && localSerialConnected) {
    const path = localSerialPath;
    try {
      const status = await api("serial/disconnect", {});
      localSerialConnected = !!status.connected;
      localSerialPath = status.path || null;
      if ($("serialTransport").value === "local") updateSerialUI(localSerialConnected, "Serial disconnected for the upload");
      closed.push(`${path || "the serial port"} (console, on the server PC)`);
    } catch {}
  }
  const seen = [...new Set(closed)];
  if (seen.length) {
    const text = `Disconnected for the upload: ${seen.join(", ")}.`;
    log({ kind: "build", message: text, time: new Date().toISOString() }); // the upload's channel
    toast(text);
  }
  return seen;
}
let connTimer = null;
async function connectionsWindow() {
  const area = el("div", "conn-window");
  const table = el("table", "conn-table");
  const note = el("p", "muted");
  const actions = el("div", "step-row");
  actions.append(
    button("↻ Refresh", () => draw()),
    button("＋ Connect the chip on screen", () => {
      $("modal").close();
      usbShowPage();
      if (!serialConnected() && !serialBusy) $("serialConnect").onclick();
    }, "primary"),
    button("↥ Upload page", () => {
      $("modal").close();
      usbShowPage();
    }),
  );
  area.append(
    el(
      "p",
      awayFromServer() && !usbIsHere() ? "" : "muted",
      usbIsHere()
        ? "What this browser is connected to on this computer. Press ＋ Connect to choose the board's port: the browser lists this computer's ports."
        : awayFromServer()
        ? "⚠ The COM ports marked “server PC” are those of the PC that runs Microflow, not of this computer. For a board on this computer press ＋ Connect: the browser then lists this computer's ports."
        : "Every serial port of this PC and this browser: what uses it, the chip of your flow it belongs to and the board found on it. Disconnect any of them here.",
    ),
    table,
    note,
    actions,
  );
  modal("🔌 Connections", area);
  let drawing = false;
  async function draw() {
    if (drawing || !area.isConnected) return;
    drawing = true;
    try {
      let server = { ports: [], monitor: {} };
      let failed = "";
      const guest = await isGuest();
      // Another computer using its own USB: the server PC's ports are not listed at all.
      if (!guest && !usbIsHere())
        try {
          server = await api("serial/connections");
        } catch (e) {
          failed = e.message;
        }
      const rows = [];
      const shown = new Set();
      // Web Serial links: this browser's own connections, one per chip.
      const links = typeof serialLinks !== "undefined" ? [...serialLinks.values()].filter((l) => l.port) : [];
      for (const port of server.ports) {
        const link = awayFromServer() ? null : links.find((l) => l.port.comName === port.path);
        if (link) shown.add(link);
        const mine = server.monitor.connected && server.monitor.path === port.path;
        const owner = connChipOf(port.path, link);
        let use, kind;
        if (port.job) [use, kind] = [port.job === "upload" ? "⇪ Upload" : "🔍 Chip info", "job"];
        else if (mine || link) ({ text: use, kind } = connUse(owner?.chip.id ?? (link ? link.chipId : currentChipId())));
        else [use, kind] = ["free", "free"];
        if (link?.peeking) [use, kind] = ["⇪ Upload (Web Serial)", "job"];
        rows.push({
          path: awayFromServer() ? `${port.path} · server PC` : port.path,
          port: port.path,
          usb: port.usb || port.manufacturer || "",
          use: link && kind !== "job" ? `${use} · Web Serial` : mine && kind !== "job" ? `${use} · ${server.monitor.baudRate} baud` : use,
          kind,
          owner,
          found: connFound(port.chip),
          close: kind === "job" ? null : link ? { link } : mine ? { local: true } : null,
        });
      }
      // Web Serial ports the server does not see (this page opened from another computer).
      for (const link of links.filter((l) => !shown.has(l))) {
        const info = link.port.getInfo?.() || {};
        const { text, kind } = link.peeking ? { text: "⇪ Upload (Web Serial)", kind: "job" } : connUse(link.chipId);
        rows.push({
          path: link.port.comName || "Web Serial",
          usb: UART_BRIDGES[info.usbVendorId] ? `${UART_BRIDGES[info.usbVendorId]} bridge` : info.usbVendorId === 0x303a ? "ESP native USB" : "",
          use: `${text} · Web Serial (this browser)`,
          kind,
          owner: connChipOf(null, link),
          found: "",
          close: kind === "job" ? null : { link },
        });
      }
      const head = el("tr");
      for (const h of ["Port", "Used for", "Chip in your flow", "Board found on it", ""]) head.append(el("th", "", h));
      table.replaceChildren(head);
      for (const r of rows) {
        const tr = el("tr", `conn-${r.kind}`);
        const port = el("td");
        port.append(el("strong", "", r.path));
        if (r.usb) port.append(el("div", "muted", r.usb));
        const owner = el("td");
        if (r.owner) {
          owner.append(el("strong", "", r.owner.chip.name));
          if (r.owner.board) owner.append(el("div", "muted", r.owner.board.label));
        } else owner.append(el("span", "muted", "—"));
        const found = el("td", "", r.found || "not read yet");
        if (!r.found) found.className = "muted";
        // The board found is not the chip's board type: say so.
        const want = r.owner?.board && typeof boardChipOf === "function" ? boardChipOf(r.owner.board) : null;
        const got = /^(ESP\S+)/.exec(r.found)?.[1];
        if (want && got && want !== got) found.append(el("div", "conn-bad", `✗ ${r.owner.chip.name} is set to an ${want} board`));
        const act = el("td");
        if (r.close)
          act.append(
            button("✕ Disconnect", async (e) => {
              e.target.disabled = true;
              try {
                await connDisconnect(r.close);
                toast(`${r.path} disconnected.`);
              } catch (err) {
                toast(`${r.path}: ${err.message}`);
              }
              draw();
            }),
          );
        else if (r.kind === "job") act.append(el("span", "muted", "busy: wait for it to finish"));
        else if (r.kind === "free" && !server.monitor.connected)
          act.append(
            button(`Use for ${chipsOf().find((c) => c.id === currentChipId())?.name || "this chip"}`, () => {
              $("serialTransport").value = "local";
              $("serialTransport").onchange();
              $("serialPort").value = r.port;
              saveSettings();
              $("modal").close();
              usbShowPage();
              usbChipFromServer();
              $("serialConnect").onclick();
            }),
          );
        else if (r.kind === "free")
          act.append(Object.assign(el("span", "muted", "free"), { title: "Local serial holds one port at a time: disconnect the other port first." }));
        tr.append(port, el("td", "", r.use), owner, found, act);
        table.append(tr);
      }
      if (!rows.length)
        table.append(
          Object.assign(el("tr"), {
            innerHTML: usbIsHere() ? `<td colspan="5" class="muted">Nothing is connected yet.</td>` : `<td colspan="5" class="muted">No serial ports found. Check the USB data cable (some cables only charge) and the driver.</td>`,
          }),
        );
      note.textContent =
        failed ||
        (usbIsHere()
          ? ""
          : guest
          ? "As a guest, only this browser's Web Serial connections show here."
          : "“Board found on it” is what 🔍 Chip info or the last upload read on that port.");
    } finally {
      drawing = false;
    }
  }
  await draw();
  // Kept up to date while it is open (a port plugged in, an upload starting).
  clearInterval(connTimer);
  connTimer = setInterval(() => (area.isConnected && $("modal").open ? draw() : clearInterval(connTimer)), 2000);
}
