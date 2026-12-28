// ── Which board gets the upload: asked before every upload over the browser's USB ──
// The connection in use is closed first, then the board is connected anew: unplugged and
// plugged in again (the page sees which port leaves and comes back), or chosen in the
// browser's own list, the only place that shows the COM numbers. So an upload never goes to
// the board that merely was connected last.

// Tells which port comes back or is new. ports: those plugged in when it starts.
// look(ports now, time) → { state: "wait" | "gone" | "found" | "many", port, lost }
function replugWatch(ports) {
  const here = new Set(ports);
  let lost = []; // [{ port, at }]
  return function look(now, t) {
    for (const p of [...here]) if (!now.includes(p)) here.delete(p), lost.push({ port: p, at: t });
    const back = now.filter((p) => !here.has(p));
    // A board with its own USB leaves and returns at once when it restarts: not a cable.
    if (back.length && lost.length && t - lost.at(-1).at < 700) {
      back.forEach((p) => here.add(p));
      lost = [];
      return { state: "wait" };
    }
    if (back.length > 1) {
      back.forEach((p) => here.add(p));
      lost = [];
      return { state: "many" };
    }
    if (back.length) return { state: "found", port: back[0], lost: lost.length === 1 ? lost[0].port : null };
    return { state: lost.length ? "gone" : "wait" };
  };
}
// The browser does not tell the number, so a slip can only be found by what was noted before.
// typed against last (this port, or this project's board), known (every number noted here):
// a question to confirm, or "".
function comDoubt(com, last, known) {
  if (!com) return "";
  if (last && com !== last) return `Last time it was ${last}, now you typed ${com}. Is ${com} right?`;
  if (!last && known.length && !known.includes(com)) return `${com} was never used here (noted before: ${known.join(", ")}). Is ${com} right?`;
  return "";
}
// The numbers typed here, the newest first: kept at once, also when that upload fails
// (the notes of testwindow.js wait until the board answers).
const COM_TYPED = "mf.comTyped";
function comTypedList() {
  try {
    const list = JSON.parse(localStorage.getItem(COM_TYPED));
    return Array.isArray(list) ? list.filter((c) => /^COM\d+$/.test(c)) : [];
  } catch {
    return [];
  }
}
function comTypedKeep(list) {
  try {
    localStorage.setItem(COM_TYPED, JSON.stringify(list.slice(0, 8)));
  } catch {}
}
const portsPluggedIn = async () => (await navigator.serial.getPorts()).filter((p) => p.connected !== false);

let uploadPortGiven = null; // 🧪 Test all (testall.js): the board is known, nobody is asked
// Shows the question; resolves with the port, or throws (cancelled, stopped).
async function askUploadPort(chipId, job = null) {
  const pane = typeof testWin !== "undefined" ? testWin.panes.find((p) => p.chip.id === chipId) : null;
  const link = serialLinkFor(chipId);
  const before = link.port;
  const beforeCom = before?.comName || (before && comOfBoard()) || "";
  if (pane) pane.uploading = true;
  await releaseAllPorts(); // this chip's and every other connection of this page
  if (pane && before) pane.say("— disconnected: the upload asks for the board —\n");
  if (uploadPortGiven) {
    const port = uploadPortGiven;
    uploadPortGiven = null;
    if (pane) pane.chosen = port;
    await askOtherTabs();
    return port;
  }
  const known = await portsPluggedIn();

  const view = twView();
  const box = view.document.createElement("dialog");
  box.className = "upload-port";
  const what = `${progWanted?.ex ? `#${progWanted.ex} ` : ""}${flow.name}`;
  const status = el("p", "up-status");
  status.setAttribute("role", "status");
  const list = el("button", "primary", "Choose in the browser's list…");
  const cancel = el("button", "", "Cancel");
  const steps = el("div", "up-steps");
  const one = el("div", "up-way");
  one.append(el("strong", "", "Unplug and plug in"), el("p", "", "Unplug this board's USB cable, then plug it in again. The upload starts on that board by itself."), status);
  const two = el("div", "up-way");
  two.append(el("strong", "", "Or choose the COM port"), el("p", "", "The browser's list shows the COM numbers. A board plugged in while the list is open appears in it."), list);
  // Nothing was ever chosen on this page: the browser does not tell it about new boards.
  if (known.length) steps.append(one);
  else two.firstChild.textContent = "Choose the COM port";
  steps.append(two);
  const foot = el("div", "up-foot");
  foot.append(cancel);
  box.append(
    el("h3", "", "Which board gets this program?"),
    el("p", "up-what", what),
    ...(before ? [el("p", "muted", `${beforeCom || "The board connected before"} is disconnected now.`)] : []),
    steps,
    foot,
  );
  view.document.body.append(box);

  let timer = null;
  let check = null;
  const done = new Promise((resolve, reject) => {
    const cancelled = () => reject(uploadStopped("Not uploaded: no board was chosen. The board keeps its program."));
    cancel.onclick = cancelled;
    box.oncancel = (e) => (e.preventDefault(), cancelled());
    let picking = false;
    // ── The COM number, noted where it was just seen ──
    const noteCom = (port) => {
      const form = view.document.createElement("form");
      const input = el("input");
      input.placeholder = "e.g. COM7";
      input.setAttribute("aria-label", "COM number");
      input.value = port.comName || "";
      const go = el("button", "primary");
      const wrong = el("p", "up-wrong");
      wrong.setAttribute("role", "alert");
      const row = el("div", "up-row");
      row.append(input, go);
      const others = window.parent.comOfOther?.(PANE) || [];
      const known = [...new Set([...Object.values(comNotes()), ...comTypedList()])].sort((a, b) => a.slice(3) - b.slice(3));
      let last = port.comName || comNotes()[$("deviceId").value.trim()] || "";
      // The numbers used before: one click, nothing to type wrong.
      const quick = el("div", "up-row up-known");
      for (const com of known.filter((c) => !others.includes(c)).slice(0, 8)) {
        const b = el("button", "primary", `↥ ${com}`);
        b.type = "button";
        b.title = `Uploads now, to the board on ${com}`;
        b.onclick = () => ((input.value = com), form.requestSubmit());
        quick.append(b);
      }
      // They are only notes, and one may be wrong: said so, and cleared with one click.
      const typed = el("p", "", "Press the number you chose just now: the upload starts. (These are numbers you typed before, not read from the browser.)");
      const forget = el("button", "up-forget", "✕ Forget these numbers");
      forget.type = "button";
      forget.onclick = () => {
        for (const id of Object.keys(comNotes())) if (!others.includes(comNotes()[id])) setComNote(id, "");
        comTypedKeep([]);
        known.length = 0;
        last = port.comName = input.value = "";
        typed.hidden = quick.hidden = true;
        input.oninput();
        input.focus();
      };
      typed.hidden = quick.hidden = !quick.children.length;
      quick.append(forget);
      let sure = ""; // the number asked about: pressed again, it is taken
      // Without a number there is no upload: the button names the one that is typed.
      input.oninput = () => {
        sure = "";
        wrong.textContent = "";
        const com = comNumber(input.value);
        go.disabled = !com;
        go.textContent = com ? `↥ Upload to ${com}` : "↥ Type the number first";
      };
      input.oninput();
      form.append(el("strong", "", "Which COM number did you choose?"), el("p", "", "The browser keeps it to itself, so it is asked here. It shows beside this board afterwards."), typed, quick, el("p", "", known.length ? "Another number: type it here." : "Type it here."), row, wrong);
      form.onsubmit = (e) => {
        e.preventDefault();
        const com = comNumber(input.value);
        if (!com) return void (wrong.textContent = "Not uploaded: the number of the port is missing. Type it, such as COM7.");
        const doubt = sure === com ? "" : com && others.includes(com) ? `${com} is noted for the other board. Did you choose this board's port? If ${com} is right, the other board's number is wrong: correct it there.` : comDoubt(com, last, known);
        if (doubt) {
          sure = com;
          go.textContent = `Yes, it is ${com}: upload`;
          return void (wrong.textContent = doubt);
        }
        port.comName = com;
        port.comTyped = !!com;
        comTypedKeep([com, ...comTypedList().filter((c) => c !== com)]);
        resolve(port);
      };
      steps.replaceChildren(form);
      input.focus();
    };
    list.onclick = async () => {
      picking = true;
      try {
        const port = await twPickPort();
        clearInterval(timer);
        await twFindCom(link, port); // by itself on the PC that runs Microflow
        if (port.comFound) resolve(port);
        else noteCom(port);
      } catch (e) {
        picking = false; // its list was closed: the cable still works
        if (e.name !== "NotFoundError") reject(e);
      }
    };
    // ── The cable ──
    if (!known.length) return;
    const look = replugWatch(known);
    let goneAt = 0;
    let settling = false;
    status.textContent = "Waiting for you to unplug it…";
    check = async () => {
      if (picking || settling) return;
      const r = look(await portsPluggedIn(), Date.now());
      if (picking || settling) return;
      if (r.state !== "gone") goneAt = 0;
      if (r.state === "gone") {
        goneAt ||= Date.now();
        status.className = "up-status gone";
        status.textContent =
          Date.now() - goneAt < 15000
            ? "Unplugged. Now plug it in again…"
            : "Plugged in already? The browser does not recognise this board by itself: choose it in the list below.";
      } else if (r.state === "many") {
        status.className = "up-status";
        status.textContent = "Several boards came back together. Unplug only the one for this program.";
      } else if (r.state === "found") {
        settling = true;
        clearInterval(timer);
        const a = r.port.getInfo?.() || {}, b = r.lost?.getInfo?.() || {};
        // The same board in the same socket keeps its COM number.
        if (r.lost && r.lost !== r.port && !r.port.comName && a.usbVendorId === b.usbVendorId && a.usbProductId === b.usbProductId) {
          r.port.comName = r.lost.comName;
          r.port.comTyped = r.lost.comTyped;
        }
        status.className = "up-status found";
        status.textContent = `✓ Found${r.port.comName ? `: ${r.port.comName}. Starting the upload…` : ". Its number…"}`;
        // Windows sets the port up. A board without a number yet: that is asked first.
        setTimeout(async () => {
          if (!r.port.comName) await twFindCom(link, r.port).catch(() => {});
          if (r.port.comName) resolve(r.port);
          else noteCom(r.port);
        }, 1200);
      }
    };
    timer = setInterval(() => check().catch(() => {}), 300);
    for (const e of ["connect", "disconnect"]) navigator.serial.addEventListener?.(e, check);
  });
  try {
    box.showModal();
    const port = await (job ? job.race(done) : done);
    if ((await askOtherTabs()) === "uploading") throw Error("Not uploaded: another Microflow tab is uploading to a board. Wait until it is done, or close that tab.");
    if (pane) pane.chosen = port;
    return port;
  } catch (e) {
    if (pane) pane.uploading = false;
    // Nothing is uploaded: the terminal goes on with the board it had.
    if (before && before.connected !== false) await link.connect(Number($("baudRate").value) || 115200, before).catch(() => {});
    pane?.showConnect?.();
    throw e;
  } finally {
    clearInterval(timer);
    if (check) for (const e of ["connect", "disconnect"]) navigator.serial.removeEventListener?.(e, check);
    box.close();
    box.remove();
  }
}
// The board on this port does not answer (webflash.js webFlashAwake): its two cures, side by
// side. The cable is seen by itself; after a reset, ↻ Try again. Gives the port to go on with.
async function askAwake(port, error, job = null) {
  const view = twView();
  const box = view.document.createElement("dialog");
  box.className = "upload-port";
  const status = el("p", "up-status", "Waiting for you to unplug it…");
  status.setAttribute("role", "status");
  const again = el("button", "primary", "↻ Try again");
  const cancel = el("button", "", "Cancel the upload");
  const cable = el("div", "up-way");
  cable.append(el("strong", "", "1. Unplug and plug in"), el("p", "", "Pull the board's USB cable out, then put it in again. The upload goes on by itself."), status);
  const reset = el("div", "up-way");
  const help = boards.find((b) => b.id === $("board").value)?.uploadHelp;
  reset.append(el("strong", "", "2. Or reset the board"), el("p", "", help || "Hold BOOT (FLASH, PRG), press RESET (EN, RST) once, let go of BOOT. Then press Try again."), again);
  const steps = el("div", "up-steps");
  steps.append(cable, reset);
  const foot = el("div", "up-foot");
  foot.append(cancel);
  box.append(
    el("h3", "", `${port.comName ? `The board on ${port.comName}` : "The board"} does not answer`),
    el("p", "up-what", error.half ? "The upload broke off: the board has no complete program now. The program is ready here; do one of these two." : "Nothing was written yet. The program is ready here; do one of these two."),
    steps,
    el("p", "muted", error.busy ? "Still the same? Another program may hold the port: close Arduino IDE, PuTTY or another Microflow tab." : "Still the same? Try another USB cable: some only charge."),
    foot,
  );
  view.document.body.append(box);
  let timer = null;
  const done = new Promise((resolve, reject) => {
    const cancelled = () => reject(uploadStopped(error.half ? UPLOAD_HALF : UPLOAD_KEPT));
    cancel.onclick = cancelled;
    box.oncancel = (e) => (e.preventDefault(), cancelled());
    again.onclick = () => resolve(port);
    portsPluggedIn().then((ports) => {
      const look = replugWatch(ports);
      timer = setInterval(async () => {
        const r = look(await portsPluggedIn(), Date.now());
        if (r.state === "gone") {
          status.className = "up-status gone";
          status.textContent = "Unplugged. Now plug it in again…";
        } else if (r.state === "found") {
          clearInterval(timer);
          if (r.port !== port && !r.port.comName) Object.assign(r.port, { comName: port.comName, comTyped: port.comTyped });
          status.className = "up-status found";
          status.textContent = "✓ It is back. The upload goes on…";
          setTimeout(() => resolve(r.port), 1200); // Windows sets the port up
        }
      }, 300);
    });
  });
  try {
    box.showModal();
    return await (job ? job.race(done) : done);
  } finally {
    clearInterval(timer);
    box.close();
    box.remove();
  }
}
if (typeof module !== "undefined") module.exports = { replugWatch, comDoubt };
