const { SerialPort } = require("serialport");
const { detectBaud } = require("../public/chipstatus");
const { StringDecoder } = require("node:string_decoder");
const { portKeepsDtr } = require("./usbotg");
const NO_RESET_LINE =
  "This port is the chip's own USB, which has no reset line. Press RESET on the board, or type reboot in the test terminal (debug builds).";
// How long a write, a close, or a wait for the monitor may take.
const WRITE_MS = 2000;
const CLOSE_MS = 2000;
const BUSY_WAIT_MS = 1500;
const OPEN_MS = 5000;
const withTimeout = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(Error(`Serial port: ${what} took longer than ${ms / 1000} s.`)), ms);
      t.unref?.();
    }),
  ]);
const baudRates = [
  9600, 19200, 38400, 57600, 74880, 115200, 230400, 460800, 921600,
];
class LocalSerialMonitor {
  constructor(emit, Port = SerialPort) {
    this.emit = emit;
    this.Port = Port;
    this.port = null;
    this.busy = false;
    this.gen = 0; // bumped by disconnect(): a connect still opening then lets its port go
    this.connecting = null;
  }
  status() {
    return {
      connected: !!this.port?.isOpen,
      path: this.port?.path || null,
      baudRate: this.port?.baudRate || null,
    };
  }
  async list() {
    return this.Port.list();
  }
  async connect(path, baudRate) {
    if (this.busy || this.port?.isOpen)
      throw Error(
        "A serial port is already connected or changing state. Disconnect first.",
      );
    if (!baudRates.includes(baudRate)) throw Error("Unsupported baud rate.");
    this.busy = true;
    const gen = this.gen;
    const opening = this._connect(path, baudRate, gen);
    this.connecting = opening;
    try {
      return await opening;
    } finally {
      if (this.connecting === opening) this.connecting = null;
      if (gen === this.gen) this.busy = false; // a disconnect may own it now
    }
  }
  async _connect(path, baudRate, gen) {
    const ports = await this.list();
    if (!ports.some((port) => port.path === path))
      throw Error("Serial port not found. Refresh the port list.");
    const port = new this.Port({ path, baudRate, autoOpen: false, hupcl: false });
    const decoder = new StringDecoder("utf8");
    let pendingText = "",
      flushTimer;
    const flush = () => {
      clearTimeout(flushTimer);
      flushTimer = null;
      if (pendingText) {
        this.emit("serial", `${path} ←`, { payload: pendingText });
        pendingText = "";
      }
    };
    port.on("data", (data) => {
      if (this.tap?.(data)) return; // baud detection captures raw bytes
      const text = decoder.write(data);
      if (text) {
        pendingText = (pendingText + text).slice(-8192);
        if (!flushTimer) {
          flushTimer = setTimeout(flush, 100);
          flushTimer.unref?.();
        }
      }
    });
    port.on("error", (error) =>
      this.emit("error", `Serial ${path}: ${error.message}`),
    );
    // Node 26 on Windows: an idle event loop leaves serial data (and write callbacks)
    // waiting until the next event. A timer keeps it awake while the port is open.
    const awake = setInterval(() => {}, 20);
    awake.unref?.();
    port.on("close", () => {
      clearInterval(awake);
      pendingText += decoder.end();
      flush();
      if (this.port === port) this.port = null;
      this.emit("serial-status", "Serial disconnected", { connected: false });
    });
    await withTimeout(
      new Promise((resolve, reject) =>
        port.open((error) =>
          error
            ? clearInterval(awake) || reject(
                Error(
                  `Cannot open ${path}: ${error.message}. Close other serial monitors and try again.`,
                ),
              )
            : resolve(),
        ),
      ),
      OPEN_MS,
      `opening ${path}`,
    );
    // The chip's own USB (TinyUSB) passes data only while DTR is on.
    port.native = portKeepsDtr(ports.find((p) => p.path === path));
    // Other ports: DTR and RTS are released at once (DTR first), which is the
    // running state of the usual auto-reset circuit. Opening a port otherwise leaves
    // them as the OS set them, and the board can reset into download mode.
    if (port.set)
      await withTimeout(
        new Promise((resolve) =>
          port.set(
            port.native ? { dtr: true, rts: false } : { dtr: false, rts: false },
            () => resolve(),
          ),
        ),
        WRITE_MS,
        "setting DTR / RTS",
      ).catch(() => {});
    // Disconnected while opening (an upload took the port over): let it go.
    if (gen !== this.gen) {
      await withTimeout(
        new Promise((resolve) => port.close(() => resolve())),
        CLOSE_MS,
        "closing the port",
      ).catch(() => {});
      throw Error(`${path} was disconnected while it was opening.`);
    }
    this.port = port;
    this.emit(
      "serial-status",
      `Serial connected: ${path} · ${baudRate} baud`,
      this.status(),
    );
    return this.status();
  }
  // Closes the port. An operation still running (a status poll whose write hangs, a
  // connect) is given a moment, then the port is closed anyway: an upload must never
  // be refused because of the monitor ("Serial port is busy" on every upload).
  async disconnect() {
    // A connect still opening finishes first (each of its steps has a time limit), so
    // it cannot take the port back after an upload has started using it.
    if (this.connecting) {
      let t;
      await Promise.race([
        this.connecting.catch(() => {}),
        new Promise((r) => (t = setTimeout(r, OPEN_MS + WRITE_MS + CLOSE_MS))),
      ]);
      clearTimeout(t);
    }
    for (let waited = 0; this.busy && waited < BUSY_WAIT_MS; waited += 50)
      await new Promise((r) => setTimeout(r, 50));
    this.gen++; // whatever is still opening lets its port go
    const port = this.port;
    if (!port?.isOpen) {
      this.port = null;
      this.busy = false;
      return this.status();
    }
    this.busy = true;
    try {
      await withTimeout(
        new Promise((resolve, reject) =>
          port.close((error) => (error ? reject(error) : resolve())),
        ),
        CLOSE_MS,
        "closing the port",
      ).catch(() => {}); // a port that does not close is let go all the same
      this.port = null;
      return this.status();
    } finally {
      this.busy = false;
    }
  }
  async send(text) {
    if (!this.port?.isOpen) throw Error("Connect serial first.");
    if (typeof text !== "string" || Buffer.byteLength(text) > 4096)
      throw Error("Serial messages must be at most 4096 bytes.");
    // Another write still running (the chip status poll's "mf?", a command sent just
    // before): wait for it, as a terminal would, rather than refuse this one.
    for (let waited = 0; this.busy && waited < BUSY_WAIT_MS; waited += 20)
      await new Promise((r) => setTimeout(r, 20));
    if (!this.port?.isOpen) throw Error("Connect serial first.");
    if (this.busy)
      throw Error(
        "Serial port is busy: the last write to the board has not finished (is the board still running? Press Reset, or Disconnect and Connect again).",
      );
    this.busy = true;
    const port = this.port;
    try {
      // A write the driver never completes (a board unplugged, a stuck USB port)
      // must not leave the monitor busy for ever.
      await withTimeout(
        new Promise((resolve, reject) =>
          port.write(text, (error) =>
            error
              ? reject(error)
              : port.drain((error) => (error ? reject(error) : resolve())),
          ),
        ),
        WRITE_MS,
        "writing to the board",
      );
    } finally {
      this.busy = false;
    }
  }
}
// Pulses EN through RTS with DTR (GPIO0) released: a normal reset, like pressing RST
// on ESP auto-reset circuits. The port stays open, so the boot output is captured.
LocalSerialMonitor.prototype.reset = async function () {
  const port = this.port;
  if (!port?.isOpen) throw Error("Connect serial first.");
  if (port.native) throw Error(NO_RESET_LINE);
  const set = (signals) =>
    new Promise((resolve, reject) =>
      port.set(signals, (e) => (e ? reject(e) : resolve())),
    );
  await set({ dtr: false, rts: true });
  await new Promise((r) => setTimeout(r, 120));
  await set({ dtr: false, rts: false });
};
// Changes the speed of the open port without closing it.
LocalSerialMonitor.prototype.setBaud = async function (baudRate) {
  const port = this.port;
  if (!port?.isOpen) throw Error("Connect serial first.");
  if (!baudRates.includes(baudRate)) throw Error("Unsupported baud rate.");
  await new Promise((resolve, reject) =>
    port.update({ baudRate }, (e) => (e ? reject(e) : resolve())),
  );
  this.emit(
    "serial-status",
    `Serial connected: ${port.path} · ${baudRate} baud`,
    this.status(),
  );
  return this.status();
};
// Finds the board's baud rate (see detectBaud in public/chipstatus.js) and keeps it;
// if nothing readable arrives, the original rate is restored.
LocalSerialMonitor.prototype.detectBaud = async function () {
  const port = this.port;
  if (!port?.isOpen) throw Error("Connect serial first.");
  if (this.busy) throw Error("Serial port is busy.");
  const original = port.baudRate;
  let captured = [];
  this.tap = (data) => (captured.push(data), true);
  try {
    const result = await detectBaud({
      setBaud: (rate) =>
        new Promise((r, j) =>
          port.update({ baudRate: rate }, (e) => (e ? j(e) : r())),
        ),
      send: (text) =>
        new Promise((r) => port.write(text, () => port.drain(() => r()))),
      take: () => {
        const bytes = Buffer.concat(captured);
        captured = [];
        return bytes;
      },
    });
    await new Promise((r) =>
      port.update({ baudRate: (!result.rom && result.rate) || original }, () =>
        r(),
      ),
    );
    return { ...result, status: this.status() };
  } finally {
    this.tap = null;
    this.emit(
      "serial-status",
      `Serial connected: ${port.path} · ${port.baudRate} baud`,
      this.status(),
    );
  }
};
module.exports = { LocalSerialMonitor, baudRates };
