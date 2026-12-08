// ── 🔍 Test serial port: the USB serial link on its own, step by step ──────
// Independent of the flow (camera, USB to PC node, …): finds the port, opens it,
// listens to what the board sends by itself, tries the "mf?" handshake, and when the
// board does not answer, resets it and reads its boot messages, which usually say
// why (crash loop, download mode, release build, camera or PSRAM errors, …). Every
// step shows what was received; "Copy report" puts it all on the clipboard.

// Raw serial text, before the status and picture parsers (app.js log()).
const serialRawListeners = new Set();
function serialRawTap(text) {
  for (const f of serialRawListeners) f(text);
}
// Collects the raw text arriving during ms milliseconds.
function captureSerial(ms) {
  return new Promise((resolve) => {
    let text = "";
    const f = (t) => (text += t);
    serialRawListeners.add(f);
    setTimeout(() => {
      serialRawListeners.delete(f);
      resolve(text);
    }, ms);
  });
}
// Text as it can be shown: control characters visible, the end kept.
function serialSample(text, max = 600) {
  const t = String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
  return t.length > max ? "…" + t.slice(-max) : t;
}
function unreadableShare(text) {
  if (!text.length) return 0;
  let bad = 0;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 0xfffd) bad++;
  }
  return bad / text.length;
}
// What a board's own messages say (boot ROM, ESP-IDF, Microflow), most useful first.
// Shared with the tests (Node).
function serialFindings(text) {
  const out = [];
  const has = (re) => re.test(text);
  if (has(/waiting for download|download mode|boot:0x[0-9a-f]+ \((DOWNLOAD|UART)/i))
    out.push("The chip is in DOWNLOAD mode (waiting for an upload), not running the program: release the BOOT button (GPIO 0) and press RESET, or ⟲ Reset board.");
  // A build for more flash than the module has (e.g. Freenove N16R8 firmware on an
  // N8R8): it stops before the program, every time.
  const flash = /Detected size\((\d+)k\) smaller than the size in the binary image header\((\d+)k\)/i.exec(text);
  if (flash)
    out.push(
      `Wrong flash size: this module has ${flash[1] / 1024} MB of flash, but the program was built for ${flash[2] / 1024} MB, so it never starts (a reset loop). In the Device panel choose the board version with ${flash[1] / 1024} MB flash (e.g. Freenove … N8R8), then upload again.`,
    );
  if (has(/Brownout detector was triggered/i))
    out.push("Brownout: the supply voltage dropped (the camera and WiFi draw a lot). Use a better USB cable or port, or a powered hub.");
  if (has(/Guru Meditation Error|Backtrace:|abort\(\) was called|Stack smashing|LoadProhibited|StoreProhibited|IllegalInstruction/i))
    out.push("The program crashes (Guru Meditation / Backtrace) and restarts: copy the report; the line before the crash names what failed.");
  if (has(/Task watchdog got triggered|task_wdt|Interrupt wdt timeout/i))
    out.push("A watchdog reset the chip: some code took too long without yielding.");
  const resets = (text.match(/rst:0x[0-9a-f]+/gi) || []).length;
  if (resets >= 2) out.push(`The chip restarted ${resets} times while listening: a reset loop.`);
  if (has(/no PSRAM found/i)) out.push("No PSRAM found: the board setting must have OPI PSRAM (choose “ESP32-S3 · Freenove … (camera)”).");
  if (has(/camera does not start|Camera probe failed|camera init failed|E \(\d+\) camera/i))
    out.push("The camera does not start: check the ribbon cable (contacts down, latch closed) and the sensor setting. The serial link itself works.");
  const mf = /Microflow (\S+) (debug|release) as (\S+)/.exec(text);
  if (mf)
    out.push(
      mf[2] === "release"
        ? `The board runs Microflow build ${mf[1]} as a RELEASE build: release builds do not answer the handshake. Choose Build: Debug and upload again.`
        : `The board runs Microflow build ${mf[1]} (debug) as ${mf[3]}.`,
    );
  if (!mf && has(/ESP-ROM:|rst:0x/) && !has(/MF:\{|Microflow /))
    out.push("The boot ROM speaks, but no Microflow program started: upload the flow again.");
  return out;
}
if (typeof module !== "undefined") module.exports = { serialFindings, serialSample, unreadableShare };

// The port is the chip's own USB socket (Espressif USB 303a) on a board whose program
// talks through its USB-to-UART chip (CH343 / CP210x), e.g. the Freenove ESP32-S3 CAM
// with its two USB-C sockets: then the handshake gets no answer there. Returns why, or "".
function nativeUsbProblem(port, ports = [], boardLabel = "this board", boardNative = false) {
  if (!port || boardNative || !/^303a$/i.test(String(port.vendorId || ""))) return "";
  const uart = ports.find((p) => /^(1a86|10c4|0403|067b)$/i.test(String(p.vendorId || "")));
  return `${port.path} is the ESP32's own USB socket (Espressif USB serial/JTAG ${port.vendorId}:${port.productId || "?"}). On ${boardLabel} the program's messages and the mf? handshake go through the other USB socket, marked UART (the CH343 USB-to-serial chip): plug the cable into that socket${uart ? `; it shows up as ${uart.path}` : " (it shows up as another COM port)"}, choose that port, and test again.`;
}
if (typeof module !== "undefined") module.exports.nativeUsbProblem = nativeUsbProblem;
// The board setting: its label, and whether its USB socket is the chip's own USB.
const boardNow = () => {
  const b = boards.find((x) => x.id === $("board").value) || {};
  return { label: b.label || $("board").value, native: !!b.usbSerial };
};
// For the Screen check (usbpics.js): the same problem for the chosen local port.
async function chosenPortProblem() {
  if ($("serialTransport").value === "browser") {
    const info = browserSerial.port?.getInfo?.() || {};
    const b = boardNow();
    return info.usbVendorId === 0x303a && !b.native
      ? nativeUsbProblem({ path: "This Web Serial port", vendorId: "303a", productId: (info.usbProductId || 0).toString(16) }, [], b.label)
      : "";
  }
  try {
    const ports = await api("serial/ports");
    const path = localSerialPath || $("serialPort").value.trim();
    const b = boardNow();
    return nativeUsbProblem(ports.find((p) => p.path === path), ports, b.label, b.native);
  } catch {
    return "";
  }
}
// The serial link now: "COM4 connected · 115200 baud" (or why not).
function serialLinkText() {
  const web = $("serialTransport").value === "browser";
  const rate = `${$("baudRate").value} baud`;
  if (!serialConnected())
    return { on: false, text: `not connected${!web && $("serialPort").value.trim() ? ` (port ${$("serialPort").value.trim()} chosen)` : ""}` };
  if (web) {
    const info = browserSerial.port?.getInfo?.() || {};
    const id = info.usbVendorId ? ` USB ${info.usbVendorId.toString(16).padStart(4, "0")}:${(info.usbProductId || 0).toString(16).padStart(4, "0")}` : "";
    return { on: true, text: `Web Serial${id} connected · ${rate}` };
  }
  return { on: true, text: `${localSerialPath || $("serialPort").value.trim()} connected · ${rate}` };
}
// A line at the top of a window that follows the serial link while the window is open.
function serialLinkLine() {
  const line = el("p", "serial-link");
  const show = () => {
    const s = serialLinkText();
    line.className = "serial-link " + (s.on ? "on" : "off");
    line.textContent = `Serial port: ${s.text}`;
  };
  show();
  const timer = setInterval(() => (line.isConnected ? show() : clearInterval(timer)), 500);
  return line;
}

async function serialPortTest() {
  const list = el("div", "verify-list");
  const note = el("p", "muted", "Testing the USB serial link (the flow and the camera are not needed)…");
  const actions = el("div", "step-row");
  const box = el("div");
  box.append(serialLinkLine(), note, list, actions);
  modal("Test serial port", box);
  const report = [`Serial port test · ${new Date().toLocaleString()} · board setting: ${$("board").selectedOptions[0]?.text || ""}`];
  const step = (name) => {
    const row = list.appendChild(el("div", "verify-step"));
    let detailBox = null;
    const set = (ok, detail, raw) => {
      row.className = "verify-step " + (ok === null ? "skip" : ok ? "pass" : "fail");
      row.replaceChildren(el("b", "", `${ok === null ? "!" : ok ? "✓" : "✗"} ${name}`), el("span", "", detail));
      if (raw !== undefined) {
        detailBox = el("pre", "serial-sample", raw === "" ? "(nothing received)" : serialSample(raw));
        row.append(detailBox);
      }
      report.push(`${ok === null ? "!" : ok ? "OK" : "FAIL"} ${name}: ${detail}`);
      if (raw !== undefined) report.push("    received: " + (raw === "" ? "(nothing)" : serialSample(raw, 1500).replace(/\n/g, "\n    ")));
      return ok !== false;
    };
    set(null, "checking…");
    report.pop();
    return set;
  };
  const finish = (text, bad) => {
    note.textContent = text;
    note.className = bad ? "bad" : "";
    actions.replaceChildren(
      button("↻ Test again", () => serialPortTest(), "primary"),
      button(
        "Copy report",
        attempt(async () => {
          await navigator.clipboard.writeText(report.join("\n"));
          toast("Serial port report copied.");
        }),
      ),
      button("Close", () => $("modal").close()),
    );
  };
  const browser = $("serialTransport").value === "browser";
  const chosen = $("serialPort").value.trim();
  // 1. Which ports are there
  const ports = step("Serial ports on this PC");
  if (browser) ports(null, "Web Serial: the browser lists the ports when you connect.");
  else {
    let found = [];
    try {
      found = await api("serial/ports");
    } catch (e) {
      ports(false, `could not list ports: ${e.message}`);
      return finish("The PC's serial port list is not available.", true);
    }
    const names = found.map((p) => `${p.path}${p.manufacturer ? ` (${p.manufacturer}${p.friendlyName ? `, ${p.friendlyName.replace(/\s*\(COM\d+\)$/, "")}` : ""})` : ""}`);
    if (!found.length) {
      ports(false, "no serial ports found: is the USB cable a data cable (not charge-only), and is the board's USB-serial driver (CH343 / CP210x) installed?");
      return finish("No serial port on this PC.", true);
    }
    if (!chosen) {
      ports(false, `ports found: ${names.join(", ")}. Enter the board's port (Device panel → Serial port).`);
      return finish("Choose the board's port, then test again.", true);
    }
    if (!found.some((p) => p.path === chosen)) {
      ports(false, `${chosen} is not there. Ports found: ${names.join(", ")}. Choose one of them, or replug the board (the number can change).`);
      return finish(`${chosen} is not connected.`, true);
    }
    const b = boardNow();
    const socket = nativeUsbProblem(found.find((p) => p.path === chosen), found, b.label, b.native);
    if (socket) {
      ports(false, socket);
      return finish("Wrong USB socket: the board's program does not talk on this port.", true);
    }
    ports(true, names.map((n) => (n.startsWith(chosen + " ") || n === chosen ? `▶ ${n}` : n)).join(", "));
  }
  // 2. Open it
  const open = step("Port opens");
  if (!serialConnected()) {
    try {
      if (browser) await $("serialConnect").onclick();
      else await api("serial/connect", { path: chosen, baudRate: Number($("baudRate").value) });
    } catch (e) {
      let why = e.message;
      if (!browser)
        try {
          const c = await api("serial/check", { path: chosen });
          if (c.message) why += ` — ${c.message}`;
        } catch {}
      open(false, why);
      return finish(`${chosen || "The port"} does not open. If it is busy: unplug the board's USB cable, plug it back in, and test again.`, true);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!serialConnected()) {
    open(false, "not connected after trying");
    return finish("The port does not stay open.", true);
  }
  if (!browser && localSerialPath && chosen && localSerialPath !== chosen) {
    open(false, `the open port is ${localSerialPath}, not ${chosen}: disconnect, then test again`);
    return finish("Another port is open.", true);
  }
  open(true, browser ? "Web Serial" : `${localSerialPath || chosen} open`);
  // 3. Baud rate
  const baud = step("Baud rate");
  const rate = $("baudRate").value;
  baud(rate === "115200" ? true : null, rate === "115200" ? "115200 (Microflow's rate)" : `${rate}: Microflow firmware talks at 115200; set 115200 unless you know the program uses ${rate}.`);
  // 4. What the board sends by itself
  const listen = step("Board sends by itself (3 s)");
  const quiet = await captureSerial(3000);
  const garbled = unreadableShare(quiet) > 0.3 && quiet.length >= 20;
  listen(
    quiet.length ? (garbled ? false : true) : null,
    quiet.length
      ? garbled
        ? `${quiet.length} characters, mostly unreadable: a wrong baud rate, or the boot ROM (74880) of a crash loop`
        : `${quiet.length} characters of text`
      : "nothing: normal for a program that only answers (Microflow), or the board is not running",
    quiet,
  );
  // 5. The handshake: mf? → MF:{…}
  const hello = step("Handshake (mf? → status)");
  const since = Date.now();
  const heard = captureSerial(6500);
  let status = null;
  for (let i = 0; i < 5 && !status; i++) {
    await emuSend("mf?").catch(() => {});
    const end = Date.now() + 1300;
    while (Date.now() < end && !status) {
      if (chipLast && chipLast.at >= since) status = chipLast;
      else await new Promise((r) => setTimeout(r, 50));
    }
  }
  const answer = await heard;
  let all = quiet + answer;
  if (status) {
    hello(
      true,
      `answered in ${((status.at - since) / 1000).toFixed(1)} s: device ${status.id}, build ${status.build}, up ${status.uptime} s, heap ${Math.round(status.heap / 1024)} KB` +
        `${status.net === 0 ? "" : `, WiFi status ${status.wifi}`}${status.pics ? ", USB to PC node: yes" : ", USB to PC node: no"}${status.emu ? ", PC inputs: yes" : ""}`,
    );
  } else {
    hello(false, "no MF:{…} answer to 5 × mf?", answer);
    // 6. Reset and read the boot messages
    const boot = step("Reset and boot messages (6 s)");
    const captured = captureSerial(6000);
    let resetNote = "board reset (RTS)";
    try {
      await resetBoard();
    } catch (e) {
      resetNote = `could not reset from here (${e.message}); press RESET on the board now`;
    }
    const bootText = await captured;
    all += bootText;
    const findings = serialFindings(bootText);
    boot(bootText.length ? null : false, bootText.length ? `${resetNote}; ${bootText.length} characters` : `${resetNote}; nothing came: the board is not powered, the cable carries no data, or this is not the board's port`, bootText);
    // One more handshake after the reboot.
    const again = step("Handshake after the reset");
    const since2 = Date.now();
    let status2 = null;
    for (let i = 0; i < 4 && !status2; i++) {
      await emuSend("mf?").catch(() => {});
      const end = Date.now() + 1500;
      while (Date.now() < end && !status2) {
        if (chipLast && chipLast.at >= since2) status2 = chipLast;
        else await new Promise((r) => setTimeout(r, 50));
      }
    }
    if (status2) {
      again(true, `answered: device ${status2.id}, build ${status2.build}. It answers after a fresh start: the program was stuck or busy before.`);
      status = status2;
    } else again(false, "still no answer");
    // 7. What the messages say
    const what = step("What the board's messages say");
    const all7 = serialFindings(all);
    if (all7.length) what(false, all7.join(" "));
    else if (!all.length) what(false, "the board sent nothing at all: check the power LED, use another USB cable (a data cable) or port, and make sure this is the board's port (unplug it: which COM port disappears?).");
    else if (unreadableShare(all) > 0.3) {
      // Unreadable: try the other baud rates.
      let detected = "";
      try {
        const r = browser ? await browserSerial.detectBaud() : await api("serial/autobaud", {});
        detected = r.microflow ? `Microflow answers at ${r.rate} baud: set Baud rate to 115200 in the program, or use ${r.rate}.` : r.rate ? `readable text at ${r.rate} baud${r.rom ? " (the boot ROM: a crash loop)" : ""}.` : "no baud rate gives readable text.";
      } catch (e) {
        detected = `auto-detect failed: ${e.message}`;
      }
      what(false, `the text is unreadable: ${detected}`);
    } else what(false, "the board sends text but never answers mf?: it may not run a Microflow Debug build (upload with Build: Debug), or another program reads the port first (close Arduino Serial Monitor, PuTTY).");
    if (!status) return finish("The handshake failed. The steps above show what the board sent; Copy report keeps it all.", true);
  }
  // 8. Commands: the test terminal answers "status"
  const cmd = step("Command reply (status)");
  const reply = waitForSerial(/» build /, 2500);
  await emuSend("status").catch(() => {});
  if (await reply) cmd(true, "the board answers commands (test terminal)");
  else cmd(false, "mf? works but commands are not answered: an older firmware? Upload again with Build: Debug.");
  // 9. Messages worth knowing even when it works (e.g. the camera does not start)
  const extra = serialFindings(all).filter((f) => !/^The board runs Microflow build .* \(debug\)/.test(f));
  if (extra.length) step("Board messages")(null, extra.join(" "));
  finish(extra.length ? "The serial link works; the board reports the problem above." : "The serial link works: the handshake and commands answer.", false);
}

if (typeof document !== "undefined")
  document.getElementById("serialTest").onclick = () => serialPortTest().catch((e) => toast(`Serial port test: ${e.message}`));
