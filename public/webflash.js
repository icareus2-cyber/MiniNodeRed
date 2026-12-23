// ── Upload from the browser: the board on this computer's USB ─────────────
// The server compiles; the browser writes the firmware to the chip over Web Serial
// with Espressif's esptool-js (public/vendor/esptool-js-0.6.1.js, Apache-2.0). So a
// visitor (guest or logged in) uploads to the board on their own desk, not the
// server's. Needs Chrome or Edge on https or localhost. ESP8266 and ESP32 boards;
// Realtek (BW16) boards use Realtek's own tool. After flashing, the console opens on
// the same port, so the board's first messages show.
const ESPTOOL_URL = "./vendor/esptool-js-0.6.1.js";
const FLASH_BAUDS = [460800, 115200]; // fast first; slower if the USB bridge fails

const webFlashSupported = () => window.isSecureContext && !!navigator.serial;

// The chip esptool reports (CHIP_NAME) for the selected board, from its FQBN.
function flashChipName(boardId) {
  const b = boards.find((x) => x.id === boardId);
  if (!b) return null;
  if (b.family === "esp8266") return "ESP8266";
  if (b.family !== "esp32") return null;
  const m = String(b.fqbn).split(":")[2] || "";
  const names = {
    esp32s2: "ESP32-S2",
    esp32s3: "ESP32-S3",
    esp32c2: "ESP32-C2",
    esp32c3: "ESP32-C3",
    esp32c5: "ESP32-C5",
    esp32c6: "ESP32-C6",
    esp32h2: "ESP32-H2",
    esp32p4: "ESP32-P4",
  };
  return names[m] || "ESP32";
}

// For 🔍 Chip info (uploads ask each time: uploadport.js).
// The board's port: the one the console already uses (closed for flashing), else
// the browser's port list. Call it first in a click: the list needs the click.
async function pickFlashPort() {
  if (!webFlashSupported())
    throw Error(
      "Uploading from the browser needs Chrome or Edge (Web Serial), on https:// or localhost.",
    );
  // The connected board says that it runs another project (progfw.js): perhaps the last
  // board is still connected. Asked before its program is replaced.
  if (browserSerial.port && typeof autoProgram === "function" && progWanted && chipLast?.prog && Date.now() - chipLast.at < 15000) {
    const p = autoProgram(chipLast, progWanted);
    if (
      p.state === "other" &&
      !confirm(`The board connected now${browserSerial.port.comName ? ` (${browserSerial.port.comName})` : ""} runs ${autoProgName({ name: chipLast.flow, ex: chipLast.ex })}.\n\nReplace it with ${autoProgName(progWanted)}?\n\nOK: yes, this board. Cancel: nothing is uploaded; press ⇄ Another board to choose the other one.`)
    )
      throw Error("Not uploaded, the board keeps its program. Press ⇄ Another board, choose the other board's port, then upload.");
  }
  // The chip's pane in the 🧪 Test window (testwindow.js) lends its port: first, so
  // the console's port (maybe another chip's) is not flashed instead.
  // Every other connection of this page lets its port go too (releaseAllPorts,
  // connections.js): other chips, ▶ Start real, the server's console.
  const releaseOthers = (port) => (typeof releaseAllPorts === "function" ? releaseAllPorts(port) : null);
  const lent = typeof testWinTakePort === "function" && (await testWinTakePort(currentChipId()));
  if (lent) {
    await releaseOthers(lent);
    return lent;
  }
  if (browserSerial.port) {
    const port = browserSerial.port;
    await browserSerial.disconnect();
    await releaseOthers(port);
    return port;
  }
  try {
    const port = await navigator.serial.requestPort();
    // Open in the Test window for another chip: let go first, or it cannot be opened.
    if (typeof testWinRelease === "function") await testWinRelease(port);
    await releaseOthers(port);
    return port;
  } catch (e) {
    if (e.name === "NotFoundError")
      throw Error(
        "No port chosen. Plug the board in with a data USB cable, click Upload again and pick its port (e.g. “USB-SERIAL CH340 (COM4)” or “CP2102 … (COM4)”). Nothing listed: install the board's USB driver (CH340 or CP210x).",
      );
    throw e;
  }
}

// Restarts the chip into the program just written: a pulse on RTS (the chip's EN /
// reset) with DTR (BOOT) released, as esptool.py's hard reset does. esptool-js
// 0.6.1's after("hard_reset") only lowers RTS, which was low already: boards with a
// USB-serial chip may restart anyway, but an ESP32-S3 / C3 / C6 on its own USB
// (USB-Serial-JTAG) stayed in the flasher, so the new program never started and the
// upload waited for it. At most 2 s, so the upload never hangs here.
async function restartChip(transport, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const pulse = async () => {
    await transport.setDTR(false);
    await transport.setRTS(true);
    await wait(100);
    await transport.setRTS(false);
    await transport.setDTR(false);
  };
  await Promise.race([pulse().catch(() => {}), wait(2000)]);
}

// Resolves as p does, or rejects after ms with the error made by fail() (a step that
// never answers must not leave the upload window waiting forever).
function withinTime(p, ms, fail) {
  let timer;
  return Promise.race([p, new Promise((_, reject) => (timer = setTimeout(() => reject(fail()), ms)))]).finally(() => clearTimeout(timer));
}
const CONNECT_MS = 25000; // reset into upload mode and the chip's answer

// The camera's pictures against the module's real PSRAM, which esptool-js reads while
// connecting ("Features: … Embedded PSRAM 8MB"). psram: { need, room, totalMB } from
// the server's check (lib/resources.js, made with the board's usual PSRAM). Returns
// an error message when they do not fit, "" when they do or nothing was reported.
function psramProblem(chipText, psram) {
  if (!psram?.need) return "";
  const mb = Number(/Embedded PSRAM (\d+)\s*MB/i.exec(chipText)?.[1]);
  if (!mb) return "";
  const room = mb * 1048576 - (psram.totalMB * 1048576 - psram.room); // the same margin
  if (psram.need <= room) return "";
  const f = (b) => (b / 1048576).toFixed(2) + " MB";
  return `The camera needs ${f(psram.need)} of PSRAM, but this module has ${mb} MB (${f(room)} free for pictures): the camera would not start. Choose a smaller resolution, Grey or Colour JPEG in the Camera node, then upload again. Nothing was written: the board keeps its program.`;
}

// The module's flash against the board chosen in the Device panel (as the server's USB
// upload does, lib/chipcheck.js). A build for 16 MB (Freenove N16R8) on an 8 MB module
// (N8R8) does not start: the chip stops at "Detected size(8192k) smaller than the size
// in the binary image header(16384k)" and restarts again and again. flashMB: what the
// chip's flash ID says (null: not read). Returns an error message, or "" when it fits.
function flashProblem(flashMB, boardId, list = boards) {
  const b = list.find((x) => x.id === boardId);
  if (!b?.flashMB || !flashMB || flashMB === b.flashMB) return "";
  const family = b.variantOf || b.id;
  const fits = list.filter((x) => (x.id === family || x.variantOf === family) && x.flashMB === flashMB);
  // More flash than the build uses: it runs (the rest stays unused), unless a version
  // of this board made for that much exists to choose.
  if (flashMB > b.flashMB && !fits.length) return "";
  const choose = fits.length
    ? `Choose ${fits.map((x) => x.label).join(" or ")} in the Device panel, then upload again.`
    : "Choose the board with this module's flash size in the Device panel, then upload again.";
  return (
    `This module has ${flashMB} MB of flash, but the Device panel is set to ${b.label}, built for ${b.flashMB} MB. ` +
    (flashMB < b.flashMB ? "That program would not start on this module (it would restart again and again). " : "") +
    `${choose} Nothing was written: the board keeps its program.`
  );
}
// The flash size (MB) from the chip's flash ID (JEDEC: the size code is its top byte,
// 0x18 = 16 MB, 0x17 = 8 MB; esptool-js's own table), or null.
async function readFlashMB(loader) {
  try {
    const code = ((await loader.readFlashId()) >> 16) & 0xff;
    const text = loader.DETECTED_FLASH_SIZES?.[code] || "";
    const m = /^(\d+)MB$/.exec(text);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

// Closes the upload's connection. After the restart an ESP32-S3 on its own USB leaves
// and comes back, and esptool-js's disconnect() may then wait forever for its reader;
// after 3 s the reader is cancelled and the port closed here. Otherwise the browser
// would keep the port marked open in this tab (Windows has let it go, so PuTTY works)
// and Connect serial would fail with "already open" until the page was reloaded.
async function releasePort(transport, port, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const closed = await Promise.race([transport.disconnect().then(() => true, () => true), wait(3000).then(() => false)]);
  if (closed) return true;
  try {
    await transport.reader?.cancel();
  } catch {}
  try {
    transport.reader?.releaseLock();
  } catch {}
  try {
    await port.close();
    return true;
  } catch {
    return false;
  }
}

// Writes firmware ({ base64, address }) to the chip on port. onProgress(pct);
// onStage(text): the step now (connecting, writing). psram: the camera's need
// (psramProblem), checked against the chip before anything is written.
async function webFlash(port, firmware, { board, onProgress, onLine, onStage, psram, job = null } = {}) {
  const { ESPLoader, Transport } = await import(ESPTOOL_URL);
  const data = Uint8Array.from(atob(firmware.base64), (c) => c.charCodeAt(0));
  const want = flashChipName(board);
  let chipText = ""; // what esptool-js says about the chip (features, PSRAM)
  const line = (t) => {
    const s = String(t).trim();
    chipText += s + "\n";
    if (s) onLine?.(s);
  };
  let lastError;
  for (const baudrate of FLASH_BAUDS) {
    const transport = new Transport(port, false);
    const loader = new ESPLoader({
      transport,
      baudrate,
      terminal: { clean() {}, writeLine: line, write: line },
      debugLogging: false,
    });
    try {
      onProgress?.(0); // not the compile's 99 % while this step runs
      onStage?.(`Connecting to the chip (${baudrate} baud)…`);
      try {
        const main = withinTime(loader.main(), CONNECT_MS, () => Error(`no answer in ${CONNECT_MS / 1000} s`));
        await (job ? job.race(main) : main);
      } catch (e) {
        if (e.stopped) throw e;
        // No answer: once more at the slower speed (some USB bridges and long cables
        // need it), unless the port itself could not be opened.
        const busy = /open/i.test(e.message);
        throw Object.assign(
          Error(
            busy
              ? `The chip did not answer (${e.message}). Close other programs using the port (Arduino Serial Monitor, PuTTY, another tab or Microflow window, node tools/mfdev.js), or unplug the USB cable and plug it in again. If the port then stays busy, reload this page.`
              : boards.find((x) => x.id === board)?.uploadHelp
                ? `The chip did not answer (${e.message}): it did not go into upload mode. ${boards.find((x) => x.id === board).uploadHelp}`
                : `The chip did not answer (${e.message}): it did not go into upload mode. Put it there by hand: hold the BOOT button (PRG on Heltec, FLASH on NodeMCU), press and release RESET (EN or RST), release BOOT, then upload again. Still nothing: try another USB cable (some only charge) or USB socket, and check the port is the board's (unplugging it makes the port disappear).`,
          ),
          { final: busy || baudrate === FLASH_BAUDS.at(-1) },
        );
      }
      onStage?.("Checking the module…");
      const got = loader.chip?.CHIP_NAME;
      if (want && got && got !== want)
        throw Object.assign(
          Error(
            `The board on this port is an ${got}, but the flow is for ${want} (${boards.find((b) => b.id === board)?.label || board}). Choose the matching board in the Device panel, then upload again.`,
          ),
          { final: true },
        );
      const tooBig = psramProblem(chipText, psram);
      if (tooBig) throw Object.assign(Error(tooBig), { final: true });
      // The module's memory before anything is written: flash size, and PSRAM for
      // boards that need it (camera boards).
      const flashMB = await readFlashMB(loader);
      const b = boards.find((x) => x.id === board);
      const psramMB = Number(/Embedded PSRAM (\d+)\s*MB/i.exec(chipText)?.[1]) || 0;
      onLine?.(`Module memory: ${flashMB ? `${flashMB} MB flash` : "flash size not read"}${psramMB ? ` · ${psramMB} MB PSRAM` : ""}${b?.flashMB ? ` (the build is for ${b.flashMB} MB flash)` : ""}`);
      const wrongFlash = flashProblem(flashMB, board);
      if (wrongFlash) throw Object.assign(Error(wrongFlash), { final: true, flashMB });
      // PSRAM beside the chip is not reported, only PSRAM in the chip package: a note.
      if (b?.psramMB && !psramMB && /S3/.test(got || ""))
        onLine?.(`⚠ No PSRAM found in the chip package; ${b.label} expects ${b.psramMB} MB. If the camera does not start, the module has no PSRAM.`);
      onProgress?.(0);
      job?.check();
      job?.set("write"); // from here the old program is being erased
      onStage?.("Preparing the flash…");
      await loader.writeFlash({
        fileArray: [{ data, address: firmware.address || 0 }],
        flashMode: "keep",
        flashFreq: "keep",
        flashSize: "keep",
        eraseAll: false,
        compress: true,
        reportProgress: (_i, written, total) => {
          if (written < total) job?.check(); // all written: nothing left to stop
          onProgress?.(Math.round((written / total) * 100));
        },
      });
      job?.set("after");
      onStage?.("Restarting the board…");
      await restartChip(transport);
      return { chip: got, baudrate };
    } catch (e) {
      lastError = e;
      if (e.stopped) await restartChip(transport); // out of upload mode
      if (e.final) throw e;
      job?.set("before"); // (a second try, slower)
      line(`Upload at ${baudrate} baud failed: ${e.message}`);
    } finally {
      await releasePort(transport, port);
    }
  }
  throw Error(
    `Upload failed: ${lastError?.message || "unknown error"}. Try another USB cable or port, and close other programs using the port.`,
  );
}

// Compile on the server, then flash the board on this computer's USB. The port is
// chosen first (the browser allows its list only right after a click). stage(text)
// reports the step, progress(pct) the flashing. Returns the compile result.
let uploadCompiled = null; // called when the running upload's compile is done (app.js)
async function uploadInBrowser({ flow, settings, stage, progress, job = null }) {
  const board = settings.board;
  if (!flashChipName(board))
    throw Error(
      "This board is flashed with its maker's own tool (Realtek): use ✓ Compile, download the firmware and flash it with Realtek's image tool.",
    );
  // The console was open: it opens again after the upload. Else the port is only
  // watched until the board says its address, then let go (watchStart).
  if (typeof syncSerialLink === "function") syncSerialLink(true); // this chip's connection (seriallink.js)
  const consoleWasOpen = !!browserSerial.port;
  const chipId = currentChipId();
  if (!webFlashSupported()) await pickFlashPort(); // says what is missing
  const port = await askUploadPort(chipId, job); // every time anew (uploadport.js)
  // The chip's pane shows its COM port from now on (testwindow.js).
  if (typeof testRememberPort === "function") {
    testRememberPort(chipId, port);
    twFindCom(serialLinkFor(chipId), port);
  }
  // The 🧪 Test window is open (testwindow.js): the chip's pane watches the restart.
  const toTest = typeof testWinOpen === "function" && testWinOpen();
  const note = (message) =>
    log({ kind: "serial", message, time: new Date().toISOString() });
  try {
    stage?.("Compiling on the server…");
    // The chip's own USB (vendor 0x303A): Serial on it (lib/flow.js usbCdc).
    const usbCdc = port.getInfo?.().usbVendorId === 0x303a;
    // The compile's "done" (app.js) comes before its answer, which carries the program.
    uploadCompiled = () => stage?.("Getting the program from the server…");
    const compiled = api("compile", { flow, settings: { ...settings, usbCdc }, download: true, ...(job ? { job: job.id } : {}) });
    const r = await (job ? job.race(compiled) : compiled).finally(() => (uploadCompiled = null));
    if (job) job.server = false;
    if (!r.firmware) throw Error("The server returned no firmware image to upload.");
    // As before a server upload: a build that does not fit the board is not flashed
    // (program space, RAM, the camera's PSRAM; lib/resources.js).
    if (r.resources && r.resources.ok === false)
      throw Error(
        `Not uploaded, the board keeps its program: ${r.resources.items
          .filter((i) => i.level === "fail")
          .map((i) => `${i.name}: ${i.text}`)
          .join("; ")}`,
      );
    // Microflow's own Serial monitor runs on the server and holds its COM port: Windows
    // would refuse the browser that port ("Failed to open serial port"). Server
    // uploads close it too. (Which COM port the browser chose is not known here.)
    const monitor = await api("serial/status").catch(() => null);
    if (monitor?.connected) {
      await api("serial/disconnect", {}).catch(() => {});
      note(`Serial monitor closed (${monitor.path || "its port"}): the upload needs the port.`);
    }
    note(`Browser upload: build ${r.build} (${Math.round(r.firmware.base64.length * 0.75 / 1024)} KB) to the board on USB`);
    const done = await webFlash(port, r.firmware, {
      board,
      onProgress: progress,
      onLine: note,
      onStage: (t) => (stage?.(t), note(t)),
      psram: r.resources?.psram,
      job,
    });
    // The number noted for this Device ID is this port's from now on (none: not known).
    if (settings.deviceId && !port.comFound && typeof setComNote === "function") setComNote(settings.deviceId, port.comName || "");
    note(`Browser upload done: ${done.chip} at ${done.baudrate} baud. The board restarts.`);
    if (typeof testRememberPort === "function") testRememberPort(chipId, port);
    if (toTest) {
      stage?.("Waiting for the board to start…");
      const watching = await testWinAfterUpload(chipId, port);
      return { ...r, chip: done.chip, testWindow: watching, released: !watching };
    }
    if (!consoleWasOpen) {
      stage?.("Waiting for the board to start…");
      return { ...r, chip: done.chip, started: await watchStart(port, note), released: true };
    }
    return { ...r, chip: done.chip };
  } finally {
    // The console was open before: open it again on the same port (Web Serial).
    if (consoleWasOpen && !browserSerial.port && !toTest) {
      if ($("serialTransport").value !== "browser") {
        $("serialTransport").value = "browser";
        $("serialTransport").onchange?.();
      }
      await browserSerial
        .connect(Number($("baudRate").value) || 115200, port)
        .catch((e) => note(`Console not reopened: ${e.message}. Click Connect serial.`));
    }
  }
}

// After an upload: listens on the port until the board says its address (its own
// start-up lines, or the answer to "hello"), at most ms, then closes the port so other
// programs can use it. Returns { ip, page, camera } (null when nothing came).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startInfo(text) {
  const ip = /(?:Ethernet|WiFi) connected:? (?:to [^·\n]*· )?(\d+\.\d+\.\d+\.\d+)|Hotspot: (\d+\.\d+\.\d+\.\d+)/.exec(text);
  return {
    ip: ip ? ip[1] || ip[2] : null,
    page: /Web page: (http:\/\/\S+)/.exec(text)?.[1] || null,
    camera: /Camera picture: (http:\/\/\S+)/.exec(text)?.[1] || null,
  };
}
async function watchStart(port, note, ms = 12000) {
  let text = "";
  const decoder = new TextDecoder();
  browserSerial.peeking = true; // app.js: no second hello from the console
  browserSerial.tap = (bytes) => ((text += decoder.decode(bytes, { stream: true })), false); // still logged
  const t0 = Date.now();
  try {
    // The board's own USB may need a moment to come back after the restart.
    let open = false;
    while (!open && Date.now() - t0 < 5000) {
      await sleep(800);
      open = await Promise.race([
        browserSerial.connect(Number($("baudRate").value) || 115200, port).then(() => true, () => false),
        sleep(3000).then(() => false), // an open that never answers
      ]);
    }
    if (!open) {
      note("The board's start was not watched (the port did not open). Click Connect serial and type hello for its address.");
      return null;
    }
    let asked = false, ipAt = 0;
    while (Date.now() - t0 < ms) {
      const info = startInfo(text);
      if (info.ip && !ipAt) ipAt = Date.now();
      // The address, and the page line that follows it (or 1.5 s more for it).
      if (info.ip && (info.page || !/Web page/.test(text) && Date.now() - ipAt > 1500)) break;
      if (!asked && Date.now() - t0 > 3000) {
        asked = true; // its start-up lines came before the port opened: ask again
        await browserSerial.send("hello\n").catch(() => {});
      }
      await sleep(200);
    }
    const info = startInfo(text);
    return info.ip || info.page ? info : null;
  } finally {
    browserSerial.tap = null;
    await browserSerial.disconnect().catch(() => {});
    browserSerial.peeking = false;
    note("Serial port released after the upload (Connect serial to watch the board again).");
  }
}

// The top bar during a browser upload: its steps, then the % written, then the result.
// A step without a % (getting the program, connecting, restarting) shows a moving bar
// and its seconds, so it never looks stuck. every(fn): calls fn each second → stop().
const everySecond = (fn) => {
  const t = setInterval(fn, 1000);
  return () => clearInterval(t);
};
function uploadTopBar(show = (p) => buildBar(p), now = () => Date.now(), every = () => () => {}) {
  let writing = 0; // when the first bytes went to the chip
  let on = false; // the compile is over: the bar is the upload's
  let pct = 0;
  let stop = () => {}; // the seconds of the step now
  const tell = (label, more = {}) => {
    const elapsed = writing ? (now() - writing) / 1000 : 0;
    const left = writing && pct > 2 && pct < 100 ? Math.round((elapsed * (100 - pct)) / pct) : null;
    show({ action: "upload", pct, label, elapsed: Math.round(elapsed), left, ...more });
  };
  return {
    stage(text) {
      stop();
      if (/^Compiling/.test(text)) return; // the server's own events move the bar
      on = true;
      const since = now();
      const step = () => tell(text.replace(/…$/, ""), { wait: true, elapsed: Math.round((now() - since) / 1000), left: null });
      step();
      stop = every(step);
    },
    progress(value) {
      pct = value;
      if (!value) return void (writing = 0); // connecting, or a second try at the slower speed
      stop();
      on = true;
      writing ||= now();
      tell("Writing the program to the board");
    },
    end(ok, stopped = false) {
      stop();
      // Stopped before the upload: the compile's own message stays. Uploaded already: an
      // error while showing the result does not make it a failed upload.
      if (!on) return;
      on = false;
      if (ok) pct = 100;
      tell(ok ? "Uploaded" : stopped ? "Upload stopped" : "Upload failed", { left: 0, done: true, ok });
    },
  };
}
// Runs uploadInBrowser inside a window: go = its button, progress = a bar
// (.ota-progress), result = where the outcome shows. For guests and logged-in users.
async function browserUploadInto({ go, progress, result, compact = false, details = null }) {
  if (typeof pwaUploadGuard === "function") pwaUploadGuard(); // phonecontrol.js: phone control set up first
  if (boards.find((b) => b.id === settings().board)?.family === "rp2040")
    return picoUploadInto({ go, progress, result });
  showConsole("upload"); // the console follows the upload
  const text = go.textContent;
  // The bar at the top of the page (app.js buildBar) follows the server's compile; the
  // browser writes the chip itself, so it is told here: the same % as the button.
  const top = uploadTopBar(undefined, undefined, everySecond);
  const bar = (pct) => progress.style.setProperty("--pct", pct + "%");
  go.disabled = true;
  $("upload").disabled = true;
  progress.hidden = false;
  bar(0);
  result.replaceChildren();
  const job = newStopJob(); // stopupload.js
  const stop = stopButton(job, go.ownerDocument);
  go.after(stop);
  try {
    const r = await uploadInBrowser({
      job,
      flow: structuredClone(chipFlow()),
      settings: settings(),
      stage: (t) => {
        go.textContent = t;
        top.stage(t);
      },
      progress: (pct) => {
        bar(pct);
        top.progress(pct);
        if (pct) go.textContent = `Writing the program to the board… ${pct} %`; // 0: the step before it
      },
    });
    top.end(true);
    lastUploadedBuild = r.build;
    markUploaded(); // the board now runs this flow (runcheck.js)
    toast(`Firmware ${r.build} uploaded`);
    const s = r.started;
    const link = (href) => Object.assign(el("a", "", href), { href, target: "_blank", rel: "noopener" });
    const testButton = el("button", "", "🧪 Test window");
    testButton.title = "Every chip on its own port: commands and test scripts across chips";
    testButton.onclick = () => {
      $("modal").close();
      openTestWindow();
    };
    const running = r.testWindow
      ? [el("p", compact ? "muted" : "", compact ? "Its messages show below." : "Its messages show in the 🧪 Test window, which keeps the port open for commands and tests.")]
      : !r.released
      ? []
      : s
        ? [
            el("p", "", `Running · address ${s.ip || "?"}`),
            ...(s.page ? [el("p", "", "Web page: "), link(s.page)] : []),
            ...(s.camera ? [el("p", "", "Camera picture: "), link(s.camera)] : []),
            el("p", "muted", "The serial port is free again (Connect serial to watch the board)."),
          ]
        : [el("p", "muted", "The board's address did not show in 12 s (its network may still be starting). The serial port is free: Connect serial and type hello.")];
    result.replaceChildren(
      el(
        "p",
        "result-head pass",
        r.released || r.testWindow
          ? `✓ Build ${r.build} uploaded to the ${r.chip}. The board restarted.`
          : `✓ Build ${r.build} uploaded to the ${r.chip}. The board restarted; its messages show in the console (Web Serial).`,
      ),
      ...running,
      ...(typeof openTestWindow === "function" && !r.testWindow && !compact ? [testButton] : []),
      ...(compact ? [] : [sizeReport(r.size)]),
    );
    if (compact) details?.append(sizeReport(r.size));
    // As after a server upload: the window closes by itself unless something failed
    // (panels.js autoCloseUpload; Keep open or a click stops it).
    if (typeof autoCloseUpload === "function" && !compact) autoCloseUpload(result);
  } catch (e) {
    top.end(false, wasStopped(e));
    result.replaceChildren(el("p", `result-head ${wasStopped(e) ? "" : "fail"}`, (wasStopped(e) ? "■ " : "✗ ") + e.message));
    if (wasStopped(e)) {
      await job.serverEnded; // its compile has ended: the next upload can start
      if (typeof testWin !== "undefined")
        for (const p of testWin.panes) {
          p.uploading = false;
          p.showConnect?.();
        }
    }
    throw e;
  } finally {
    stop.remove();
    if (stopJob === job) stopJob = null;
    go.disabled = false;
    $("upload").disabled = false;
    go.textContent = text;
  }
}

// ── Raspberry Pi Pico (UF2) ──
// A Pico is flashed by copying a .uf2 file onto the USB drive it shows in BOOTSEL mode
// (RPI-RP2 on a Pico, RP2350 on a Pico 2). Opening its serial port at 1200 baud and
// closing it restarts a Pico running Arduino firmware into that mode, so the steps
// are: compile, ① restart into the drive, ② save the file onto the drive. Each step
// is its own click (the browser allows its port list and save dialog only then).

// Restarts the Pico on a port into its USB drive (the 1200-baud "touch").
async function picoTouch() {
  let port;
  if (browserSerial.port) {
    port = browserSerial.port;
    await browserSerial.disconnect();
  } else port = await navigator.serial.requestPort();
  await port.open({ baudRate: 1200 });
  await port.setSignals?.({ dataTerminalReady: false }).catch(() => {});
  await port.close();
}

// Saves the UF2 onto the Pico's drive (Chrome / Edge save dialog), else downloads it.
async function picoSave(firmware) {
  const data = Uint8Array.from(atob(firmware.base64), (c) => c.charCodeAt(0));
  if (!window.showSaveFilePicker) {
    saveFirmware(firmware); // guest.js: a normal download
    return "downloaded";
  }
  const handle = await window.showSaveFilePicker({
    suggestedName: firmware.name,
    types: [{ description: "Pico firmware (UF2)", accept: { "application/octet-stream": [".uf2"] } }],
  });
  const out = await handle.createWritable();
  await out.write(data);
  // The Pico flashes as the blocks arrive and restarts after the last one, so the
  // drive can vanish before the browser finishes: an error here is expected.
  await out.close().catch(() => {});
  return "saved";
}

async function picoUploadInto({ go, progress, result }) {
  showConsole("upload");
  const text = go.textContent;
  go.disabled = true;
  $("upload").disabled = true;
  progress.hidden = true;
  result.replaceChildren();
  let r;
  try {
    go.textContent = "Compiling on the server…";
    r = await api("compile", { flow: structuredClone(chipFlow()), settings: settings(), download: true });
    if (!r.firmware) throw Error("The server returned no firmware file to upload.");
  } catch (e) {
    result.replaceChildren(el("p", "result-head fail", "✗ " + e.message));
    throw e;
  } finally {
    go.disabled = false;
    $("upload").disabled = false;
    go.textContent = text;
  }
  const touch = el("button", "", "① Restart the Pico as a USB drive");
  touch.title = "Pick the Pico's port (e.g. COM5) in the browser's list: it restarts as a drive named RPI-RP2 (Pico) or RP2350 (Pico 2).";
  touch.disabled = !webFlashSupported();
  touch.onclick = attempt(async () => {
    await picoTouch();
    toast("The Pico restarts as a USB drive (RPI-RP2 or RP2350). Now click ② and choose that drive.");
  });
  const save = el("button", "primary", "② Save the firmware onto the Pico drive");
  const done = el("div");
  save.onclick = attempt(async () => {
    const how = await picoSave(r.firmware);
    lastUploadedBuild = r.build;
    markUploaded();
    done.replaceChildren(
      el(
        "p",
        "result-head pass",
        how === "saved"
          ? `✓ Build ${r.build} copied onto the Pico. It restarts with the new program: click Connect serial (Web Serial) to see its messages.`
          : `Build ${r.build} downloaded (${r.firmware.name}): drag it onto the RPI-RP2 / RP2350 drive. The Pico restarts with the new program.`,
      ),
    );
  });
  const steps = el("div", "step-row");
  steps.append(touch, save);
  result.replaceChildren(
    el("p", "result-head pass", `✓ Build ${r.build} compiled. Copy it onto the Pico:`),
    sizeReport(r.size),
    el(
      "p",
      "",
      "① puts the Pico into its USB-drive mode (it must be running a Microflow or Arduino program). A new Pico, or one that does not react: hold BOOTSEL while plugging in the USB cable instead.",
    ),
    el(
      "p",
      "",
      "② opens a save window: choose the drive named RPI-RP2 (Pico) or RP2350 (Pico 2) and click Save. If the browser then reports an error, that is normal: the Pico restarted as soon as the file arrived.",
    ),
    steps,
    done,
  );
}
