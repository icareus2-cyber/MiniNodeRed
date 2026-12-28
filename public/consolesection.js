// ── Console: kept, not shown ──
// The board's terminal is the one in 🧪 Test board and 🧪 Upload & Test. The old console
// (#consolePanel in index.html: compile and upload messages, a second serial monitor, a
// second terminal) did the same again, so it is out of sight: it waits in a hidden holder,
// where the code that writes to it ($("log"), $("monOut")…) still finds it. What must be seen
// shows where it happens: a failed compile in a window (app.js), a failed upload in the pane.
// Without Web Serial there is no Test board window: then it stays a tab of the right panel.
if (typeof webSerialSupported !== "undefined" && webSerialSupported && $("consolePanel")) {
  const panel = $("consolePanel");
  const holder = el("div");
  holder.id = "consoleHolder";
  holder.hidden = true;
  document.body.append(holder);
  holder.append(panel);
  $("consoleTab").hidden = true;
  $("inspectorShow").textContent = "« DEVICE · NODE";
  // The same again in the USB section: its button opened the console's serial monitor.
  $("serialMonOpen").hidden = true;
  $("serialSendForm").hidden = true;
  // Only the kind of messages is noted; the panel on screen stays.
  showConsole = (mode) => {
    if (mode) consoleMode(mode);
  };
}
