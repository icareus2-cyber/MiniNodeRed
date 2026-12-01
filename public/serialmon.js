// Serial monitor: a strip at the top of Console → Board. It needs no run (▶ Start):
// it only opens the serial port. Start opens the serial port chosen in the Device panel at this baud
// rate (default 115200), Stop closes it. The text the board prints appears below;
// the line box sends text to the board. It shares the connection and the baud rate
// with the Device panel (Connect serial / Baud rate).
const monBaud = $("monBaud");
const monShown = () =>
  $("runtimeMode").value !== "host" &&
  document.querySelector('.console-modes [data-mode="sim"]').getAttribute("aria-pressed") === "true";
// True while the monitor shows the board's text itself (the console log skips it then).
function serialMonRunning() {
  return !$("serialMon").hidden && serialConnected();
}
function serialMonSync() {
  $("serialMon").hidden = !monShown();
  const on = serialConnected();
  $("monStart").disabled = on || serialBusy;
  $("monStop").disabled = !on || serialBusy;
  $("monLine").disabled = $("monSend").disabled = !on || serialBusy;
  $("monReset").disabled = !on || serialBusy;
  for (const b of $("monQuick").children) b.disabled = !on || serialBusy;
  if ($("baudRate").value !== monBaud.value) monBaud.value = $("baudRate").value;
  monBaud.disabled = $("baudRate").disabled && !serialBusy ? true : serialBusy;
  monBaud.title = $("baudRate").title;
  $("monState").textContent = on
    ? `● ${$("serialStatus").textContent.replace(/^Serial connected: /, "")}`
    : "○ stopped";
  $("monState").classList.toggle("on", on);
}
function serialMonAppend(text, cls = "") {
  const out = $("monOut");
  const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 8;
  for (const line of String(text).replace(/\r/g, "").split("\n")) {
    if (!line) continue;
    out.append(el("div", "term-line " + cls, line));
  }
  while (out.children.length > 1000) out.firstChild.remove();
  if (stick) out.scrollTop = out.scrollHeight;
}
// Board text arrives in pieces: join them into lines.
let monPartial = "";
function serialMonText(text) {
  monPartial += String(text).replace(/\r/g, "");
  const cut = monPartial.lastIndexOf("\n");
  if (cut < 0) {
    if (monPartial.length > 2000) {
      serialMonAppend(monPartial);
      monPartial = "";
    }
    return;
  }
  serialMonAppend(monPartial.slice(0, cut));
  monPartial = monPartial.slice(cut + 1);
}
$("monStart").onclick = attempt(async () => {
  if (serialConnected()) return;
  $("baudRate").value = monBaud.value;
  saveSettings();
  monPartial = "";
  serialMonAppend(`Starting serial at ${monBaud.value} baud…`, "note");
  await $("serialConnect").onclick();
  if (!serialConnected()) serialMonAppend($("serialStatus").textContent, "error");
  serialMonSync();
});
$("monStop").onclick = attempt(async () => {
  if (!serialConnected()) return;
  await $("serialConnect").onclick();
  if (monPartial) serialMonAppend(monPartial);
  monPartial = "";
  serialMonAppend("Serial stopped.", "note");
  serialMonSync();
});
monBaud.onchange = attempt(async () => {
  if (serialConnected()) await applyBaud(Number(monBaud.value)); // panels.js
  else {
    $("baudRate").value = monBaud.value;
    saveSettings();
  }
  serialMonSync();
});
$("baudRate").addEventListener("change", serialMonSync);
$("monClear").onclick = () => {
  $("monOut").replaceChildren();
  monPartial = "";
};
// Like a terminal: Enter sends the line, ↑ / ↓ bring back earlier commands.
const monHistory = [];
let monAt = 0;
async function monSend(text) {
  if (!serialConnected()) throw Error("The serial port is closed: press 🔌 Connect first.");
  await chipSend(text + "\n"); // panels.js
  serialMonAppend("→ " + text, "cmd");
  if (text && monHistory.at(-1) !== text) monHistory.push(text);
  monHistory.splice(0, Math.max(0, monHistory.length - 50));
  monAt = monHistory.length;
}
$("monForm").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    await monSend($("monLine").value);
    $("monLine").value = "";
  })();
};
$("monLine").addEventListener("keydown", (event) => {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  if (!monHistory.length) return;
  event.preventDefault();
  monAt = Math.max(0, Math.min(monHistory.length, monAt + (event.key === "ArrowUp" ? -1 : 1)));
  $("monLine").value = monHistory[monAt] ?? "";
});
// One-click commands every Microflow build answers.
for (const [cmd, title] of [
  ["help", "List the commands this firmware answers"],
  ["status", "Build, device ID, uptime, free memory and network"],
  ["wifi", "The WiFi network, IP address and signal strength"],
]) {
  const b = el("button", "mon-cmd", cmd);
  b.type = "button";
  b.title = title;
  b.onclick = attempt(() => monSend(cmd));
  $("monQuick").append(b);
}
// Restart the board to see what it prints at start-up (ROM, Microflow, WiFi).
$("monReset").onclick = attempt(async () => {
  if (!serialConnected()) throw Error("The serial port is closed: press 🔌 Connect first.");
  serialMonAppend("Restarting the board…", "note");
  await resetBoard(); // panels.js
});
// Device panel: opens the monitor in the Console and starts it.
$("serialMonOpen").onclick = attempt(async () => {
  showConsole("sim"); // app.js
  serialMonSync();
  $("serialMon").scrollIntoView({ block: "nearest" });
  if (!serialConnected()) await $("monStart").onclick();
  if (serialConnected()) {
    serialMonAppend('Serial monitor ready: type "help" and Enter for the commands, or ⟲ Reset to see the start-up messages.', "note");
    $("monLine").focus();
  }
});
// Shown or hidden with the console mode and the run mode.
for (const b of document.querySelectorAll(".console-modes button"))
  b.addEventListener("click", () => setTimeout(serialMonSync));
$("runtimeMode").addEventListener("change", serialMonSync);
$("consoleTab").addEventListener("click", () => setTimeout(serialMonSync));
serialMonSync();
