// ── Serial port node: values and Camera pictures over USB serial ──────
// A debug build's Serial port node (lib/usbfw.js) sends, once the IDE has checked the
// connection and sent "pics on", each Camera picture as a JPEG in base64 text lines
// (lib/camerafw.js) and other values as one line:
//   MFIMG:{"node":"usb","shot":3,"width":640,"height":480,"bytes":24310}
//   MFB:<base64>   (many)
//   MFIMG.:<CRC-32 of the JPEG, 8 hex digits>
//   MFV:{"node":"usb","v":"text"}
// UsbPictureParser takes those lines out of the serial text (the rest goes on to the
// console) and hands over each picture whose length and CRC check out; the IDE shows
// it on the Screen nodes wired after that Serial port node. Shared by the browser and
// the tests (Node).

const MF_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let k = 0; k < 256; k++) {
    let c = k;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[k] = c >>> 0;
  }
  return t;
})();
function mfCrc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = MF_CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function mfBase64Bytes(text) {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const USB_PIC_STARTS = ["MFIMG:", "MFIMG.:", "MFIMG!:", "MFB:", "MFV:"];
class UsbPictureParser {
  // onPicture({ node, shot, width, height, bytes, jpeg: Uint8Array, ms })
  // onValue({ node, v }): a value (not a picture) from a Serial port node.
  // onProblem(text): a picture that arrived broken, or the board could not send one.
  // onProgress({ node, shot, received, bytes }): while a picture is arriving.
  constructor({ onPicture = () => {}, onValue = () => {}, onProblem = () => {}, onProgress = () => {} } = {}) {
    Object.assign(this, { onPicture, onValue, onProblem, onProgress });
    this.buffer = "";
    this.current = null; // the picture being received
  }
  feed(text, now = Date.now()) {
    this.buffer += text;
    let shown = "",
      i;
    while ((i = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, i + 1);
      this.buffer = this.buffer.slice(i + 1);
      if (!this.line(line.replace(/\r?\n$/, "").replace(/^\r/, ""), now)) shown += line;
    }
    // A partial line that is, or may still become, a picture line is held back.
    const rest = this.buffer.replace(/^\r/, "");
    const held = USB_PIC_STARTS.some((s) => s.startsWith(rest) || rest.startsWith(s));
    if (!held || this.buffer.length > 4096) {
      shown += this.buffer;
      this.buffer = "";
    }
    return shown;
  }
  // One complete line: true when it was a picture line (not for the console).
  line(text, now) {
    let m;
    if ((m = /^MFIMG:(\{.*\})\s*$/.exec(text))) {
      if (this.current) this.onProblem(`picture ${this.current.shot} was cut off (${this.current.received} of ${this.current.bytes} bytes), the next one started`);
      let head = null;
      try {
        head = JSON.parse(m[1]);
      } catch {}
      if (!head || !(head.bytes > 0)) {
        this.current = null;
        this.onProblem("a picture header could not be read");
        return true;
      }
      this.current = { ...head, parts: [], received: 0, started: now };
      return true;
    }
    if ((m = /^MFB:([A-Za-z0-9+/=]*)\s*$/.exec(text))) {
      const c = this.current;
      if (!c) return true; // the start was missed (connected mid-picture)
      c.parts.push(m[1]);
      c.received += Math.floor((m[1].length * 3) / 4);
      if (c.parts.length % 32 === 0) this.onProgress({ node: c.node, shot: c.shot, received: Math.min(c.received, c.bytes), bytes: c.bytes });
      return true;
    }
    if ((m = /^MFIMG\.:([0-9a-fA-F]{8})\s*$/.exec(text))) {
      const c = this.current;
      this.current = null;
      if (!c) return true;
      let jpeg;
      try {
        jpeg = mfBase64Bytes(c.parts.join(""));
      } catch {
        this.onProblem(`picture ${c.shot} arrived garbled (not base64): check the baud rate and the cable`);
        return true;
      }
      if (jpeg.length !== c.bytes)
        this.onProblem(`picture ${c.shot}: ${jpeg.length} of ${c.bytes} bytes arrived; serial data was lost (a loose cable, or another program on the port?)`);
      else if (mfCrc32(jpeg) !== parseInt(m[1], 16))
        this.onProblem(`picture ${c.shot} arrived damaged (CRC check failed): check the USB cable`);
      else
        this.onPicture({ node: c.node, shot: c.shot, width: c.width, height: c.height, bytes: c.bytes, jpeg, ms: now - c.started });
      return true;
    }
    if ((m = /^MFV:(\{.*\})\s*$/.exec(text))) {
      let v = null;
      try {
        v = JSON.parse(m[1]);
      } catch {}
      if (v?.node) this.onValue({ node: String(v.node), v: String(v.v ?? "") });
      else this.onProblem("a value line could not be read");
      return true;
    }
    if ((m = /^MFIMG!:(.*)$/.exec(text))) {
      this.current = null;
      this.onProblem(m[1]);
      return true;
    }
    return false;
  }
}
if (typeof module !== "undefined") module.exports = { UsbPictureParser, mfCrc32 };

// ── Browser: the Screen nodes after a Serial port node show what it sends ──
const usbPicWaiters = new Set(); // resolved by the next picture or value
const screensAfter = (id) =>
  flow.edges
    .filter((e) => e.from === id)
    .map((e) => flow.nodes.find((m) => m.id === e.to))
    .filter((m) => m?.type === "test-screen");
const usbPictures = new UsbPictureParser({
  onPicture: async (p) => {
    for (const w of usbPicWaiters) w(p);
    usbPicWaiters.clear();
    const port = flow.nodes.find((m) => m.id === p.node);
    const cam = flow.nodes.find((m) => m.type === "camera");
    try {
      const q = new URLSearchParams({ label: cam?.name || cam?.label || "camera", width: p.width, height: p.height });
      const r = await fetch(`/api/camera/usb?${q}`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: p.jpeg,
      });
      const saved = await r.json();
      if (!r.ok) throw Error(saved.error || r.statusText);
      const picture = JSON.stringify({ image: `/api/camera/file/${saved.name}`, width: p.width, height: p.height, shot: p.shot });
      for (const s of screensAfter(p.node)) screenEvent(s.id, picture);
      if (cam) stillSaved(cam.id, saved, { shot: p.shot, image: "usb" });
      log({ kind: "camera", message: `${port?.label || "Serial port"}: picture ${p.shot} over USB`, payload: `${p.width} × ${p.height} · ${(p.bytes / 1024).toFixed(1)} KB JPEG in ${(p.ms / 1000).toFixed(1)} s · saved ${saved.name}` });
    } catch (e) {
      toast(`Picture ${p.shot} not saved: ${e.message}`);
    }
  },
  onValue: (x) => {
    for (const w of usbPicWaiters) w({ value: x.v });
    usbPicWaiters.clear();
    for (const s of screensAfter(x.node)) screenEvent(s.id, x.v);
  },
  onProblem: (text) => log({ kind: "error", message: `Serial port (USB): ${text}` }),
});
// Waits for the next picture or value from a Serial port node (null after ms).
function nextUsbPicture(ms) {
  return new Promise((resolve) => {
    const done = (p) => {
      clearTimeout(timer);
      usbPicWaiters.delete(done);
      resolve(p);
    };
    const timer = setTimeout(() => done(null), ms);
    usbPicWaiters.add(done);
  });
}
// A flow with a Serial port node, in a debug build: the board sends to the PC's
// Screen over USB once the connection is checked.
function usbPicturesWanted() {
  return flow.nodes.some((n) => n.type === "usb-out") && settings().profile !== "release";
}
// ▶ Start (Real board), or the button after an upload: switches the PC's Screen on
// for the board. Checks the serial connection step by step (handshake), turns the
// Serial port node on and waits for its first picture or value.
async function usbPictureTest(connecting) {
  const list = el("div", "verify-list");
  const note = el("p", "muted", "Checking the serial connection (handshake) before switching the Screen on…");
  const actions = el("div", "step-row");
  const box = el("div");
  box.append(serialLinkLine(), note, list, actions);
  modal("Screen over USB", box);
  const step = (name) => {
    const row = list.appendChild(el("div", "verify-step"));
    const set = (ok, detail) => {
      row.className = "verify-step " + (ok === null ? "skip" : ok ? "pass" : "fail");
      row.replaceChildren(el("b", "", `${ok === null ? "–" : ok ? "✓" : "✗"} ${name}`), el("span", "", detail));
      return ok !== false;
    };
    set(null, "checking…");
    return set;
  };
  const stop = (set, detail) => {
    set(false, detail);
    note.textContent = "Not started. Fix the ✗ step, then check again.";
    note.className = "bad";
    actions.replaceChildren(
      button("↻ Check again", () => usbPictureTest(serialConnected() ? null : $("serialConnect").onclick()), "primary"),
      button("🔍 Test serial port", () => serialPortTest()),
    );
    return false;
  };
  // 1. The port is open
  const port = step("Serial port connected");
  try {
    await connecting;
  } catch {}
  const browser = $("serialTransport").value === "browser";
  const chosen = $("serialPort").value.trim();
  if (!serialConnected())
    return stop(
      port,
      browser
        ? "Web Serial: not connected. Click 🔌 Connect in the Device panel and choose the board's port."
        : `Local serial ${chosen || "(no port chosen)"}: not connected. Choose the board's port in the Device panel (↻ lists ports) and connect. If it says busy, unplug the board's USB cable, plug it back in and try again.`,
    );
  // 2. It is the board's port: the one uploads go to
  if (!browser && localSerialPath && chosen && localSerialPath !== chosen)
    return stop(port, `Connected to ${localSerialPath}, but the Device panel's port (where the board was uploaded) is ${chosen}. Disconnect and connect to ${chosen}.`);
  // 2b. The right USB socket (two-socket boards such as the Freenove S3 CAM)
  const socket = await chosenPortProblem();
  if (socket) return stop(port, socket);
  port(true, browser ? "Web Serial" : `Local serial ${localSerialPath || chosen}`);
  // 3. Baud rate
  const baud = step("Baud rate");
  if ($("baudRate").value !== "115200")
    return stop(baud, `${$("baudRate").value} baud: Microflow firmware talks at 115200. Set Baud rate to 115200 and check again.`);
  baud(true, "115200");
  // 4. The board answers
  const hello = step("Board answers (handshake)");
  const status = await handshake();
  if (!status)
    return stop(
      hello,
      chipParser.garbled()
        ? "Unreadable data: wrong baud rate or the chip is crash-looping. Try Auto-detect baud, or reset the board."
        : "No answer to mf?. Is this the board's port, is it powered, and does it run a Microflow Debug build? Press Reset board, or upload again.",
    );
  hello(true, `device ${status.id} · build ${status.build}`);
  // 5. The firmware has a Serial port node
  const can = step("Firmware has the Serial port node");
  if (!status.pics)
    return stop(can, "The board's firmware has no Serial port node (or is a release build). Upload this flow as a Debug build, then check again.");
  can(true, "debug build with a Serial port node");
  // 6. The board runs this flow (a warning only)
  const same = step("Board runs this flow");
  try {
    const { build } = await api("firmware", { flow: chipFlow(), settings: settings() });
    same(
      build === status.build ? true : null,
      build === status.build ? `build ${build}` : `board has build ${status.build}, this flow builds ${build}: upload to test the flow on screen.`,
    );
  } catch (e) {
    same(null, `could not compare builds: ${e.message}`);
  }
  // 7. Commands reach the board: the Serial port node on
  const on = step("Serial port node on");
  const reply = waitForSerial(/» serial port to the PC on/, 2500);
  await emuSend("pics on").catch(() => {});
  if (!(await reply))
    return stop(on, "The board answered mf? but not the pics command. Close other programs using the port (Arduino Serial Monitor, PuTTY) and check again.");
  on(true, "the board now sends to this PC");
  // 8. The first picture (or value) reaches the Screen
  const screen = flow.nodes.find((n) => n.type === "test-screen");
  const first = step(`${screen?.label || "Screen"} receives`);
  const cam = flow.nodes.find((n) => n.type === "camera");
  const next = nextUsbPicture(40000);
  if (cam) await emuSend("camera").catch(() => {}); // a picture now, not at the next shutter
  const got = await next;
  if (!got)
    return stop(
      first,
      cam
        ? "Nothing in 40 s. The console shows why (e.g. the camera does not start: check the ribbon cable; or the picture does not reach the Serial port node). A loose USB cable or a slow hub can also break the transfer."
        : "Nothing in 40 s: the Serial port node received no value. Check what is wired into it.",
    );
  first(
    true,
    got.jpeg
      ? `picture ${got.width} × ${got.height}, ${(got.bytes / 1024).toFixed(1)} KB in ${(got.ms / 1000).toFixed(1)} s`
      : `value “${String(got.value).slice(0, 40)}”`,
  );
  note.textContent = `${screen?.label || "Screen"} is on: what the board's Serial port node sends now shows on it${cam ? " (pictures are also saved in captures/)" : ""}. Problems with the transfer appear in the console.`;
  note.className = "";
  actions.replaceChildren(
    button("Close", () => $("modal").close(), "primary"),
    button(
      "Switch the Screen off",
      attempt(async () => {
        await emuSend("pics off");
        $("modal").close();
        toast("Serial port node off: the board stops sending to the PC.");
      }),
    ),
  );
  return true;
}
