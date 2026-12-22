// ── 🔌 USB connection · chip: on the Upload page ──
// The USB port, 🔍 Detect chip, serial transport and baud rate, Connect / Disconnect,
// ✓ Verify board, Test serial port, Serial monitor, the board on the LAN, a line to send
// and the chip status card are one section (#usbSection in index.html). It shows at the
// top of ↥ Upload & 🧪 Test; the Device panel has none of it (the top bar's serial
// badge and 🔌 Connections show the port's state). The section's controls keep their ids, so the
// code that uses them ($("serialPort"), $("serialConnect")…) works wherever it is.
// It stays in this page's document: closed with the window (still in the page), and
// back in its hidden home (#usbHome) while the window floats in a browser window of its
// own (that document cannot reach it). Without Web Serial (no Upload & Test window) it
// shows in the Device panel as before.

// Where the section goes: the Upload & Test window's top, or its home.
function usbPlace() {
  const section = $("usbSection");
  if (!section) return;
  const inWindow = webSerialSupported && testWin.body && !testFloated();
  $("usbHome").hidden = webSerialSupported; // the Device panel shows it only without Web Serial
  if (inWindow) {
    if (section.parentElement !== testWin.body) testWin.body.prepend(section);
    else if (testWin.body.firstElementChild !== section) testWin.body.prepend(section);
  } else if (section.parentElement !== $("usbHome")) $("usbHome").append(section);
  // The panes' Connect terminal buttons show the same connection.
  for (const p of testWin.panes || []) p.showConnect?.();
}
// What 🔍 Detect chip found on the port, under it: chip, memory, MAC and the boards it
// fits. Kept per port (the next detection, or the server's record, replaces it).
const usbChips = new Map(); // port → text
// The port the section is about: the field's, or this computer's (chosen in the browser).
const usbPortName = () => (usbIsHere() ? "This computer's board" : $("serialPort").value.trim());
function usbChipText(r) {
  return [
    r.name || r.chip,
    r.revision && `rev ${r.revision}`,
    r.flashMB && `${r.flashMB} MB flash`,
    r.psramMB ? `${r.psramMB} MB PSRAM` : r.chip && /S3|S2|P4|^ESP32$/.test(r.chip) ? "no PSRAM in the chip" : "",
    r.mac && `MAC ${r.mac}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
function usbChipShow() {
  const line = $("usbChip");
  if (!line) return;
  const port = usbPortName();
  const text = usbChips.get(port);
  line.textContent = text ? `${port}: ${text}` : port ? `${port}: chip not detected yet (🔍 Detect chip)` : "";
}
// The server's record of the chip last found on a port (an upload, or Detect chip from
// another window): shown when this page has none.
async function usbChipFromServer() {
  const port = usbPortName();
  if (!port || usbIsHere() || usbChips.has(port) || (await isGuest())) return usbChipShow();
  try {
    const { ports } = await api("serial/connections");
    const c = ports.find((p) => p.path === port)?.chip;
    if (c?.chip) usbChips.set(port, [c.chip, c.memory, c.mac && `MAC ${c.mac}`].filter(Boolean).join(" · "));
  } catch {}
  usbChipShow();
}

// Hooks into the window (testwindow.js), the serial UI (app.js) and 🔍 (chipinfo.js):
// each keeps what it did and adds the section's part.
{
  const build = testWinBuild;
  testWinBuild = function () {
    // The build replaces the window's content: the section goes home first, or it
    // would leave the page with it ($("serialPort") null, no ↥ Upload in the panes).
    const section = $("usbSection");
    if (section) $("usbHome").append(section);
    build.apply(this, arguments);
    usbPlace();
    usbChipFromServer();
  };
  const float = floatTestWindow;
  floatTestWindow = function () {
    $("usbHome").append($("usbSection")); // stays in this page while the window floats
    float.apply(this, arguments);
    if (testFloated()) {
      const note = el("p", "tw-notice");
      note.textContent = "🔌 The USB connection and chip details stay in the Microflow page while this window floats: ◧ Dock brings them here.";
      testWin.body.prepend(note);
      testWin.usbNote = note;
    }
  };
  const dock = dockTestWindow;
  dockTestWindow = function () {
    dock.apply(this, arguments);
    testWin.usbNote?.remove();
    testWin.usbNote = null;
    usbPlace();
  };
  const shown = showChipInfo;
  showChipInfo = function (area, r) {
    shown.apply(this, arguments);
    if (r?.chip) {
      usbChips.set(r.port || usbPortName(), usbChipText(r));
      usbChipShow();
    }
  };
  // Its controls in one box (a <details> does not lay its children out as a grid).
  const section = $("usbSection");
  const grid = el("div", "usb-grid");
  grid.append(...[...section.children].filter((c) => c.tagName !== "SUMMARY"));
  section.append(grid);
  $("serialPort").addEventListener("change", usbChipFromServer);
  usbPlace();
  usbChipFromServer();
}
// Shows the USB section: the Upload & Test window (opened, or brought back from its
// own browser window), else the Device panel where it lives without Web Serial.
function usbShowPage() {
  if (!webSerialSupported) return $("deviceTab").click();
  if (testFloated()) dockTestWindow();
  openTestWindow();
  $("usbSection").open = true;
  $("usbSection").scrollIntoView({ block: "nearest" });
}
