// ── One serial connection per chip ──
// The Console's 🔌 Connect, the Device panel's Connect serial and the chip's pane in
// ↥ Upload & 🧪 Test work on the same connection: each chip has one Web Serial monitor,
// and `browserSerial` (app.js) is the one of the chip on screen. Local serial (the
// server's port) is shown by the pane of the chip it belongs to.
const serialLinks = new Map(); // chip id → its BrowserSerialMonitor

function serialLinkFor(chipId) {
  const had = serialLinks.get(chipId);
  if (had) return had;
  const link = new BrowserSerialMonitor(
    webSerialSupported ? navigator.serial : null,
    (text) => {
      // The chip on screen: through the console (app.js log), which hands the text on
      // to the pane without the status replies. Another chip: to its pane only.
      if (link === browserSerial && (link.peeking || $("serialTransport").value === "browser"))
        log({ kind: "serial", message: "Web Serial ←", payload: text, time: new Date().toISOString() });
      else link.pane?.say(text);
    },
    (connected, message) => {
      if (connected && link.port && !link.peeking) serialLinkOpened(link);
      if (link === browserSerial) {
        // Opened from the pane or by an upload: the Device panel follows.
        if (connected && !link.peeking && !(localSerialConnected && localSerialChip() === link.chipId))
          $("serialTransport").value = "browser";
        if ($("serialTransport").value === "browser") updateSerialUI(connected, message);
        log({ kind: "serial", message, time: new Date().toISOString() });
      }
      link.pane?.showState(connected, message);
    },
  );
  link.chipId = chipId;
  link.isHeld = (port) => [...serialLinks.values()].some((l) => l !== link && l.port === port);
  serialLinks.set(chipId, link);
  return link;
}
// Wherever it was opened: the pane's Connect takes this port again, and its COM number
// is looked up for every place that shows it (testwindow.js).
function serialLinkOpened(link) {
  if (typeof testRememberPort === "function") testRememberPort(link.chipId, link.port);
  if (typeof twFindCom === "function") twFindCom(link);
}
// The chip whose board the server's open port (Local serial) is; null when not known.
function localSerialChip() {
  const chips = chipsOf();
  if (chips.length === 1) return chips[0].id;
  if (!localSerialPath) return null;
  if ($("serialPort").value.trim() === localSerialPath) return currentChipId();
  return chips.find((c) => (c.serialPort || "").trim() === localSerialPath)?.id ?? null;
}
// Never while this page uses another computer's USB (serverpc.js): the server PC's open
// port ("Connected COM29") is not the board in front of the person.
const localSerialFor = (chipId) =>
  localSerialConnected && !(typeof usbIsHere === "function" && usbIsHere()) && localSerialChip() === chipId;

// The chip on screen changed (or the project): the Console and the Device panel show
// its connection. Waits while a port is being opened, an upload or ▶ Start real works
// with the current one, or the upload sections are being built (chips shown in turn).
// now: an upload is about to start for the chip on screen.
function syncSerialLink(now = false) {
  if (
    !now &&
    (serialBusy || emuActive || $("upload").disabled || browserSerial.peeking ||
      (typeof testWin !== "undefined" && testWin.building))
  )
    return;
  const id = currentChipId();
  const before = browserSerial;
  // Chips no longer in the project: the connection in use goes to the chip on screen
  // (another project opened, or the only chip became Chip 1), the others are closed.
  const ids = new Set(chipsOf().map((c) => c.id));
  for (const [chipId, link] of [...serialLinks]) {
    if (ids.has(chipId)) continue;
    serialLinks.delete(chipId);
    if (link === browserSerial && link.port && !serialLinks.get(id)?.port) {
      link.pane = serialLinks.get(id)?.pane || null;
      link.chipId = id;
      if (link.pane) link.pane.mon = link;
      serialLinks.set(id, link);
      serialLinkOpened(link);
    } else link.disconnect().catch(() => {});
  }
  browserSerial = serialLinkFor(id);
  const transport = $("serialTransport").value;
  if (browserSerial.port) $("serialTransport").value = "browser";
  else if (localSerialFor(id)) $("serialTransport").value = "local";
  // The server's port is another chip's board: this chip is not connected.
  else if (localSerialConnected && localSerialChip() && webSerialSupported) $("serialTransport").value = "browser";
  if (browserSerial === before && $("serialTransport").value === transport) return;
  serialWasConnected = serialConnected(); // already open: no second hello
  if (typeof chipLast !== "undefined") chipLast = null; // the other board's status
  updateSerialUI(
    serialConnected(),
    $("serialTransport").value === "browser"
      ? browserSerial.port
        ? `Web Serial connected · ${$("baudRate").value} baud`
        : "Web Serial disconnected"
      : localSerialConnected
        ? `Serial connected: ${localSerialPath} · ${$("baudRate").value} baud`
        : "Serial disconnected",
  );
}
// Another project is another board: the connection of the project before is closed and its
// port forgotten, so that the next upload or Connect asks for this project's board instead
// of writing to the last one. Returns what to tell the person ("" when nothing was open).
async function boardLeft(name) {
  const open = [...serialLinks.values()].filter((l) => l.port);
  const local = localSerialFor(currentChipId());
  if (typeof testWin !== "undefined") {
    testWin.ports.clear();
    for (const p of testWin.panes) p.chosen = null;
  }
  if (!open.length && !local) return "";
  const where = open[0]?.port.comName || (local && localSerialPath) || "Its board";
  if (emuActive) await stopEmulation().catch(() => {});
  for (const l of open) {
    await l.disconnect().catch(() => {});
    l.pane?.say(`— disconnected: that was the board of “${name}” —\n`);
  }
  if (local) await api("serial/disconnect", {}).catch(() => {});
  chipLast = null;
  return `${where} was connected for “${name}” and is disconnected now: Connect or Upload asks for this project's board.`;
}
// After the chip tabs are drawn (the lower screen draws another chip for a moment).
let serialLinkTimer = null;
function syncSerialLinkSoon() {
  clearTimeout(serialLinkTimer);
  serialLinkTimer = setTimeout(() => syncSerialLink());
}
if (typeof module !== "undefined") module.exports = { serialLinkFor, serialLinks, syncSerialLink, localSerialChip };
