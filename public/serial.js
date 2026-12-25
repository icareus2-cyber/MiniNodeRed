// Right after opening: DTR and RTS are released (DTR first), the running state of the
// usual auto-reset circuit, so the board is not left in download mode. The chip's own
// USB (TinyUSB) needs DTR on to pass data.
async function quietLines(port) {
  if (!port.setSignals) return;
  await port.setSignals(
    port.native
      ? { dataTerminalReady: true, requestToSend: false }
      : { dataTerminalReady: false, requestToSend: false },
  ).catch(() => {});
}
// ── Other tabs of Microflow ──
// A USB port serves one page at a time: an older tab that still has the board connected kept
// it from the tab the person works in, which then could only say "in use". So a tab that
// cannot open a port asks the others to let theirs go. One that uploads keeps it.
const openMonitors = new Set(); // this page's connected BrowserSerialMonitors
const tabsChannel = typeof document !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("microflow-ports") : null;
// The same for pair.html and the two sides inside it. The editor that shows it beside the
// flow (testdock.js) is another one: it lets its port go too.
const tabId = () => ((typeof PANE !== "undefined" && PANE ? window.parent : window).__mfTab ||= String(Math.random()).slice(2));
if (tabsChannel)
  tabsChannel.addEventListener("message", async ({ data }) => {
    if (data?.type !== "release" || data.tab === tabId()) return;
    if (typeof stopJob !== "undefined" && stopJob) return tabsChannel.postMessage({ type: "uploading", ask: data.ask });
    if (!openMonitors.size) return;
    tabsChannel.postMessage({ type: "wait", ask: data.ask });
    if (typeof emuActive !== "undefined" && emuActive) await stopEmulation().catch(() => {});
    for (const m of [...openMonitors]) {
      m.pane?.say?.("— disconnected: another Microflow tab uses the boards now —\n");
      await m.disconnect().catch(() => {});
    }
    if (typeof toast === "function") toast("Disconnected: another Microflow tab uses the boards now.");
    tabsChannel.postMessage({ type: "released", ask: data.ask });
  });
// → "released" (an other tab let go), "uploading" (one cannot now), or "" (no tab had any).
let tabsAsked = null; // two ports tried at once: asked once
function askOtherTabs() {
  if (!tabsChannel) return Promise.resolve("");
  return (tabsAsked ||= new Promise((resolve) => {
    const ask = String(Math.random());
    let waiting = 0, got = "";
    const end = () => {
      clearTimeout(timer);
      tabsChannel.removeEventListener("message", hear);
      tabsAsked = null;
      resolve(got);
    };
    let timer = setTimeout(end, 600);
    const hear = ({ data }) => {
      if (data?.ask !== ask || data.type === "release") return;
      if (data.type === "uploading") got = "uploading";
      if (data.type === "wait") {
        waiting++;
        clearTimeout(timer);
        timer = setTimeout(end, 5000);
      }
      if (data.type === "released") {
        got ||= "released";
        if (--waiting <= 0) clearTimeout(timer), (timer = setTimeout(end, 300)); // Windows lets go
      }
    };
    tabsChannel.addEventListener("message", hear);
    tabsChannel.postMessage({ type: "release", tab: tabId(), ask });
  }));
}
class BrowserSerialMonitor {
  constructor(serial, onData, onStatus) {
    this.serial = serial;
    this.onData = onData;
    this.onStatus = onStatus;
    this.port = null;
    this.reader = null;
    this.readTask = null;
    this.writeTask = null;
    this.closing = false;
  }
  // known: a port already chosen (e.g. the one just flashed, webflash.js), so the
  // browser's port list is not shown again.
  async connect(baudRate, known = null) {
    if (!this.serial)
      throw Error(
        "Web Serial is unavailable in this browser. Choose Local serial or open this app in a browser supporting Web Serial.",
      );
    if (this.port) throw Error("Disconnect serial first.");
    // requestPort must be called directly from the user's click, before awaiting other work.
    const port = known || (await this.serial.requestPort());
    // A port another monitor of this page has open (another chip's, seriallink.js).
    if (this.isHeld?.(port))
      throw Error("That port is open for another chip of this project: show that chip (or its pane in ↥ Upload & 🧪 Test) and click Disconnect first.");
    const options = { baudRate, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" };
    try {
      await port.open(options);
    } catch (error) {
      // Still marked open in this tab (e.g. an upload's connection whose board
      // restarted, which Windows has let go): close it, then open it again.
      let again = null;
      if (error.name === "InvalidStateError" || /already open/i.test(error.message)) {
        await port.close().catch(() => {});
        again = await port.open(options).then(() => null, (e) => e);
        if (!again) error = null;
      }
      // Open somewhere else: perhaps in another tab of Microflow.
      if (error && !again) {
        const others = await askOtherTabs();
        if (others === "uploading") throw Error("Another Microflow tab is uploading to a board: wait until it is done, or close that tab.");
        if (others === "released") error = await port.open(options).then(() => null, (e) => e);
      }
      if (error)
        throw Error(
          again
            ? `Cannot open the browser serial port: this page still holds it from an earlier connection (${again.message}). Reload the page (F5), then Connect serial.`
            : `Cannot open the browser serial port: ${error.message}. Close other serial monitors and retry.`,
        );
    }
    // The chip's own USB (Espressif VID 0x303A, TinyUSB) passes
    // data only while DTR is on and has no reset line. 0x1001 (USB-Serial-JTAG)
    // emulates the classic DTR/RTS reset circuit, so it is left alone.
    const info = port.getInfo?.() || {};
    port.native = info.usbVendorId === 0x303a && info.usbProductId !== 0x1001;
    await quietLines(port);
    this.rate = baudRate;
    this.reopened = [];
    this.port = port;
    openMonitors.add(this);
    this.closing = false;
    this.onStatus(true, `Web Serial connected · ${baudRate} baud`);
    this.readTask = this.readLoop(port);
  }
  async readLoop(port) {
    const decoder = new TextDecoder();
    try {
      // A receive error (framing, parity, break, overrun) ends the browser's stream, but
      // the port stays open and gives a new one: read on, as PuTTY does. An ESP8266
      // makes such errors at every start: its boot ROM prints at 74880 baud, not 115200.
      // Unplugged, the port has no new stream: that error ends the connection.
      for (let done = false; !done && !this.closing; ) {
        const stream = port.readable;
        this.reader = stream.getReader();
        try {
          while (!this.closing) {
            const got = await this.reader.read();
            if ((done = got.done)) break;
            if (this.tap?.(got.value)) continue; // baud detection captures raw bytes
            const text = decoder.decode(got.value, { stream: true });
            if (text) this.onData(text);
          }
        } catch (error) {
          this.reader.releaseLock();
          this.reader = null;
          if (this.closing || !port.readable || port.readable === stream) throw error;
        }
      }
      const tail = decoder.decode();
      if (tail) this.onData(tail);
    } catch (error) {
      if (!this.closing) this.lost = `${error.message} (${error.name})`;
    } finally {
      this.reader?.releaseLock();
      this.reader = null;
      if (!this.closing) {
        const why = this.lost || "the port ended the connection";
        this.lost = "";
        try {
          await this.writeTask;
        } catch {}
        try {
          await port.close();
        } catch {}
        // Still plugged in: opened again by itself (3 times in 20 s at most).
        if (!this.closing && this.port === port && (await this.reopen(port))) return;
        if (this.port === port) (this.port = null), openMonitors.delete(this);
        this.onStatus(false, `Serial read failed: ${why}`);
      }
    }
  }
  async reopen(port) {
    const now = Date.now();
    this.reopened = (this.reopened || []).filter((t) => now - t < 20000);
    if (port.connected === false || this.reopened.length >= 3) return false;
    this.reopened.push(now);
    await new Promise((r) => setTimeout(r, 300));
    if (this.closing || this.port !== port || port.connected === false) return false;
    try {
      await port.open({ baudRate: this.rate || 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
      await quietLines(port);
    } catch {
      return false;
    }
    if (this.closing) return false;
    this.readTask = this.readLoop(port);
    return true;
  }
  async disconnect() {
    const port = this.port;
    if (!port) return;
    this.closing = true;
    await this.reader?.cancel().catch(() => {});
    await this.readTask;
    await this.writeTask?.catch(() => {});
    try {
      await port.close();
    } finally {
      this.port = null;
      openMonitors.delete(this);
      this.onStatus(false, "Web Serial disconnected");
    }
  }
  async send(text) {
    if (!this.port || this.closing) throw Error("Connect serial first.");
    if (this.writeTask) throw Error("A serial write is already in progress.");
    const data = new TextEncoder().encode(text);
    if (data.byteLength > 4096)
      throw Error("Serial messages must be at most 4096 bytes.");
    const writer = this.port.writable.getWriter();
    this.writeTask = writer.write(data);
    try {
      await this.writeTask;
    } finally {
      writer.releaseLock();
      this.writeTask = null;
    }
  }
}
// Pulses EN through RTS with DTR (GPIO0) released: a normal reset, like pressing RST.
BrowserSerialMonitor.prototype.reset = async function () {
  if (!this.port || this.closing) throw Error("Connect serial first.");
  if (this.port.native)
    throw Error(
      "This port is the chip's own USB, which has no reset line. Press RESET on the board, or type reboot in the test terminal (debug builds).",
    );
  if (!this.port.setSignals)
    throw Error("This browser cannot drive the reset line.");
  await this.port.setSignals({ dataTerminalReady: false, requestToSend: true });
  await new Promise((r) => setTimeout(r, 120));
  await this.port.setSignals({
    dataTerminalReady: false,
    requestToSend: false,
  });
};
// Web Serial cannot change speed in place: stop reading, reopen the same port
// (no new permission prompt) at the new rate, and resume.
BrowserSerialMonitor.prototype.setBaud = async function (baudRate) {
  const port = this.port;
  if (!port || this.closing) throw Error("Connect serial first.");
  this.closing = true;
  await this.reader?.cancel().catch(() => {});
  await this.readTask;
  await this.writeTask?.catch(() => {});
  await port.close();
  await port.open({
    baudRate,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "none",
  });
  await quietLines(port);
  this.closing = false;
  this.baudRate = this.rate = baudRate;
  this.readTask = this.readLoop(port);
  this.onStatus(true, `Web Serial connected · ${baudRate} baud`);
};
// Finds the board's baud rate (detectBaud in chipstatus.js); keeps the original if none fits.
BrowserSerialMonitor.prototype.detectBaud = async function (detect, original) {
  let captured = [];
  this.tap = (bytes) => (captured.push(...bytes), true);
  try {
    const result = await detect({
      setBaud: (rate) => this.setBaud(rate),
      send: (text) => this.send(text),
      take: () => {
        const bytes = Uint8Array.from(captured);
        captured = [];
        return bytes;
      },
    });
    await this.setBaud((!result.rom && result.rate) || original); // boot-ROM text is not a baud answer
    return result;
  } finally {
    this.tap = null;
  }
};
if (typeof module !== "undefined") module.exports = { BrowserSerialMonitor };
