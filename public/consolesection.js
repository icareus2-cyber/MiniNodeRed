// ── Console: on the Upload page ──
// The console (compile and upload messages, the simulation's and the board's messages,
// the serial monitor and the terminal: #consolePanel in index.html) shows at the bottom
// of ↥ Upload & 🧪 Test, folded into a section; the right panel has no Console tab.
// Its elements keep their ids, so the code that writes to it ($("log"), $("monOut")…)
// works wherever it is: it always stays in this page's document (in a hidden holder
// until the window is first opened). Like the USB section (usbsection.js), it goes back
// to the right panel (its Console tab shows again) while the window floats in a browser
// window of its own, and stays there without Web Serial (no Upload & Test window).

const twConsole = { panel: null, section: null, holder: null, home: null }; // home: its place in the right panel
// In the Upload page (the window, or the holder before it exists), not the right panel.
function twConsoleInPage() {
  return webSerialSupported && !testFloated();
}
function twConsolePlace() {
  const { panel, section } = twConsole; // kept: in the floated window $() cannot find them
  if (!panel || !webSerialSupported) return;
  const inPage = twConsoleInPage();
  $("consoleTab").hidden = inPage;
  section.hidden = !inPage; // empty in the floated window
  $("inspectorShow").textContent = inPage ? "« DEVICE · NODE" : "« DEVICE · NODE · CONSOLE";
  if (!inPage) {
    if (panel.parentElement === section) {
      panel.hidden = true;
      twConsole.home.parent.insertBefore(panel, twConsole.home.next);
    }
    return;
  }
  if ($("consoleTab").classList.contains("selected")) $("deviceTab").click(); // its tab is gone
  if (panel.parentElement !== section) section.append(panel);
  panel.hidden = false;
  if (!testWin.body) {
    if (section.parentElement !== twConsole.holder) twConsole.holder.append(section);
    return;
  }
  const panes = testWin.body.querySelector(".test-panes");
  if (panes) {
    if (panes.nextElementSibling !== section) panes.after(section);
  } else if (section.parentElement !== testWin.body) testWin.body.append(section);
}

if (typeof webSerialSupported !== "undefined" && webSerialSupported && $("consolePanel")) {
  const panel = (twConsole.panel = $("consolePanel"));
  twConsole.home = { parent: panel.parentElement, next: panel.nextSibling };
  twConsole.holder = el("div");
  twConsole.holder.hidden = true;
  document.body.append(twConsole.holder);
  const section = (twConsole.section = el("details", "tw-console"));
  section.id = "consoleSection";
  section.append(el("summary", "", "🖥 Console · upload and board messages, serial monitor, terminal"));

  const shown = showConsole;
  // Shows the console: unfolded when the window is open. It does not open the window
  // (an upload opens it itself; the simulation shows on the canvas).
  showConsole = function (mode) {
    if (!twConsoleInPage()) return shown.apply(this, arguments);
    if (mode) consoleMode(mode);
    if (testWin.dialog?.open && testWin.body?.contains(section)) section.open = true;
  };
  // The right panel's tabs hide it (panel() in app.js, Ask AI): in the Upload page it stays.
  new MutationObserver(() => {
    if (panel.hidden && panel.parentElement === section) panel.hidden = false;
  }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const build = testWinBuild;
  testWinBuild = function () {
    build.apply(this, arguments);
    twConsolePlace();
  };
  const float = floatTestWindow;
  floatTestWindow = function () {
    float.apply(this, arguments);
    twConsolePlace(); // back to the right panel while the window floats
  };
  const dock = dockTestWindow;
  dockTestWindow = function () {
    dock.apply(this, arguments);
    twConsolePlace();
  };
  twConsolePlace();
}
