// Browser upload (public/webflash.js): after writing, the chip restarts into the new
// program with a real reset pulse (RTS high, then low, DTR released). esptool-js
// 0.6.1's own hard reset only lowered RTS, so an ESP32-S3 on its own USB stayed in
// the flasher and the upload dialog waited for it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8");
const start = src.indexOf("async function restartChip(");
const end = src.indexOf("// Writes firmware");
const restartChip = new Function(`${src.slice(start, end)}; return restartChip;`)();

test("the restart pulses RTS with DTR released", async () => {
  const calls = [];
  const transport = {
    setDTR: async (v) => calls.push(`DTR ${v ? 1 : 0}`),
    setRTS: async (v) => calls.push(`RTS ${v ? 1 : 0}`),
  };
  // The 2 s time limit (raced against the pulse) does not run out here.
  await restartChip(transport, (ms) => (ms === 2000 ? new Promise(() => {}) : (calls.push(`wait ${ms}`), Promise.resolve())));
  assert.deepEqual(calls, ["DTR 0", "RTS 1", "wait 100", "RTS 0", "DTR 0"]);
  assert.ok(src.includes("await restartChip(transport);"), "used after writeFlash");
  assert.ok(!src.includes('loader.after("hard_reset")'), "not esptool-js's RTS-low-only reset");
});

test("connecting to the chip has a time limit, and the window says which step runs", async () => {
  const s = src.indexOf("function withinTime(");
  const withinTime = new Function(`${src.slice(s, src.indexOf("const CONNECT_MS"))}; return withinTime;`)();
  await assert.rejects(withinTime(new Promise(() => {}), 50, () => Error("no answer in 0.05 s")), /no answer in 0\.05 s/);
  assert.equal(await withinTime(Promise.resolve(7), 1000, () => Error("x")), 7);
  assert.match(src, /= withinTime\(loader\.main\(\), CONNECT_MS,/);
  assert.match(src, /const CONNECT_MS = 25000;/);
  assert.match(src, /onProgress\?\.\(0\);[^\n]*\n\s*onStage\?\.\(`Connecting to the chip/);
  assert.match(src, /onStage: \(t\) => \(stage\?\.\(t\), note\(t\)\)/);
});

// watchStart(): after an upload (console closed before), the port is watched until the
// board says its address, then released. A fake console: lines come at connect, or
// only as the answer to "hello" (they came before the port opened).
function loadWatch(answer) {
  const s = src.indexOf("const sleep = ");
  const e = src.indexOf("// Runs uploadInBrowser inside");
  const sent = [];
  const fake = {
    port: null,
    tap: null,
    peeking: false,
    async connect() {
      this.port = {};
      if (answer.atConnect) setTimeout(() => this.tap?.(new TextEncoder().encode(answer.atConnect)), 50);
    },
    async send(t) {
      sent.push(t);
      if (answer.toHello) setTimeout(() => this.tap?.(new TextEncoder().encode(answer.toHello)), 50);
    },
    async disconnect() {
      this.port = null;
    },
  };
  const fn = new Function("browserSerial", "$", `${src.slice(s, e)}; return { watchStart, startInfo };`);
  return { ...fn(fake, () => ({ value: "115200" })), fake, sent };
}
test("after an upload the board's address shows and the port is released", async () => {
  const boot = "Microflow abc release as cam1\nEthernet connected: 192.168.1.50 (100 Mbps)\nWeb page: http://192.168.1.50/microflow\n";
  const a = loadWatch({ atConnect: boot });
  const notes = [];
  const info = await a.watchStart({}, (t) => notes.push(t), 6000);
  assert.deepEqual(info, { ip: "192.168.1.50", page: "http://192.168.1.50/microflow", camera: null });
  assert.equal(a.fake.port, null, "the port is closed again");
  assert.equal(a.fake.tap, null);
  assert.equal(a.fake.peeking, false);
  assert.deepEqual(a.sent, [], "no hello needed");
  assert.ok(notes.some((n) => /Serial port released/.test(n)));
  // Start-up lines missed: hello brings the address and the camera's picture.
  const hello = "» Microflow abc debug as cam1\nBoard: x\nEthernet connected: 10.0.0.7\nWeb page: http://10.0.0.7/\nCamera picture: http://10.0.0.7/camera/cam.png (type camera for a new one)\n";
  const b = loadWatch({ toHello: hello });
  const got = await b.watchStart({}, () => {}, 6000);
  assert.deepEqual(b.sent, ["hello\n"]);
  assert.deepEqual(got, { ip: "10.0.0.7", page: "http://10.0.0.7/", camera: "http://10.0.0.7/camera/cam.png" });
  assert.equal(b.fake.port, null);
  // WiFi (release "connected to <ssid> · ip") and a hotspot are read too.
  assert.equal(a.startInfo("WiFi connected: 192.168.4.20").ip, "192.168.4.20");
  assert.equal(a.startInfo("Hotspot: 192.168.4.1").ip, "192.168.4.1");
});

test("after the upload the port is closed even when esptool-js's disconnect hangs", async () => {
  const s = src.indexOf("async function releasePort(");
  const releasePort = new Function(`${src.slice(s, src.indexOf("// Writes firmware"))}; return releasePort;`)();
  const calls = [];
  const fast = (ms) => new Promise((r) => setTimeout(r, ms / 100));
  // A disconnect that never finishes (the board's USB went away and came back).
  const stuck = { disconnect: () => new Promise(() => {}), reader: { cancel: async () => calls.push("cancel"), releaseLock: () => calls.push("release") } };
  const port = { close: async () => calls.push("close") };
  assert.equal(await releasePort(stuck, port, fast), true);
  assert.deepEqual(calls, ["cancel", "release", "close"]);
  // A normal disconnect: nothing more to do.
  calls.length = 0;
  assert.equal(await releasePort({ disconnect: async () => {} }, port, fast), true);
  assert.deepEqual(calls, []);
  assert.match(src, /\} finally \{\r?\n\s*await releasePort\(transport, port\);/);
});

test("Connect serial recovers a port this tab still marks open", async () => {
  const code = fs.readFileSync(path.join(__dirname, "../public/serial.js"), "utf8");
  const Monitor = new Function(`${code}; return BrowserSerialMonitor;`)();
  let opened = 0, closed = 0, stale = true;
  const port = {
    async open() {
      if (stale) throw Object.assign(Error("The port is already open."), { name: "InvalidStateError" });
      opened++;
    },
    async close() {
      closed++;
      stale = false;
    },
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    readable: { getReader: () => ({ read: () => new Promise(() => {}), releaseLock() {}, cancel: async () => {} }) },
  };
  const status = [];
  const m = new Monitor({ requestPort: async () => port }, () => {}, (ok, msg) => status.push([ok, msg]));
  await m.connect(115200);
  assert.deepEqual([opened, closed], [1, 1], "closed the stale one, then opened");
  assert.equal(status[0][0], true);
  // Still refused after closing: the message says to reload.
  const hard = { ...port, open: async () => { throw Object.assign(Error("The port is already open."), { name: "InvalidStateError" }); }, close: async () => {} };
  const m2 = new Monitor({ requestPort: async () => hard }, () => {}, () => {});
  await assert.rejects(m2.connect(115200), /still holds it from an earlier connection .* Reload the page \(F5\)/);
});

test("a port that never answers does not hang the upload", async () => {
  const stuck = { setDTR: () => new Promise(() => {}), setRTS: () => new Promise(() => {}) };
  const t0 = Date.now();
  await restartChip(stuck, (ms) => new Promise((r) => setTimeout(r, ms / 20)));
  assert.ok(Date.now() - t0 < 1000);
});

// The module's flash size before writing: a 16 MB build (Freenove N16R8) on an 8 MB
// module (N8R8) stopped at "Detected size(8192k) smaller than the size in the binary
// image header(16384k)" and restarted forever. The server's USB upload checked it
// (lib/chipcheck.js); the browser upload did not.
test("the browser upload refuses a build for more flash than the module has", async () => {
  const s = src.indexOf("function flashProblem(");
  const { flashProblem, readFlashMB } = new Function(`${src.slice(s, src.indexOf("// Closes the upload's connection."))}; return { flashProblem, readFlashMB };`)();
  const list = [
    { id: "freenove-s3cam", label: "Freenove N8R8", flashMB: 8 },
    { id: "freenove-s3cam-n16r8", label: "Freenove N16R8", flashMB: 16, variantOf: "freenove-s3cam" },
    { id: "esp32", label: "ESP32 Dev" },
  ];
  const small = flashProblem(8, "freenove-s3cam-n16r8", list);
  assert.match(small, /has 8 MB of flash, but the Device panel is set to Freenove N16R8, built for 16 MB/);
  assert.match(small, /would not start/);
  assert.match(small, /Choose Freenove N8R8 in the Device panel/);
  assert.match(small, /Nothing was written/);
  assert.match(flashProblem(16, "freenove-s3cam", list), /Choose Freenove N16R8/, "more flash: its own version");
  assert.equal(flashProblem(16, "freenove-s3cam-n16r8", list), "");
  assert.equal(flashProblem(null, "freenove-s3cam-n16r8", list), "", "not read: no refusal");
  assert.equal(flashProblem(4, "esp32", list), "", "boards without a set flash size");
  // The JEDEC flash ID's top byte is the size: 0x17 = 8 MB (this N8R8: c84017).
  const sizes = { 23: "8MB", 24: "16MB" };
  assert.equal(await readFlashMB({ readFlashId: async () => 0x1740c8, DETECTED_FLASH_SIZES: sizes }), 8);
  assert.equal(await readFlashMB({ readFlashId: async () => 0x1840c8, DETECTED_FLASH_SIZES: sizes }), 16);
  assert.equal(await readFlashMB({ readFlashId: async () => { throw Error("x"); } }), null);
  // Checked after connecting, before anything is written.
  assert.ok(src.indexOf("const wrongFlash = flashProblem(flashMB, board);") < src.indexOf("await loader.writeFlash("));
  assert.match(src, /if \(wrongFlash\) throw Object\.assign\(Error\(wrongFlash\), \{ final: true/);
});

test("a board that does not answer: a hand is asked for, and the same program goes on", async () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/webflash.js"), "utf8").replace(/\r\n/g, "\n");
  const code = /async function webFlashAwake[\s\S]*?\n\}\n/.exec(src)[0];
  const tries = [];
  const run = (fail) => new Function("webFlash", `${code}; return webFlashAwake;`)(async (port) => {
    tries.push(port);
    const e = fail.shift();
    if (e) throw Object.assign(Error("x"), e);
    return { chip: "ESP32", baudrate: 1 };
  });
  assert.deepEqual(await run([{ silent: true }, { silent: true }])("old", {}, {}, async () => "new"), { chip: "ESP32", baudrate: 1, port: "new" });
  assert.deepEqual(tries, ["old", "new", "new"]);
  await assert.rejects(run([{ final: true }])("old", {}, {}, async () => assert.fail("another board is not asked about")));
  await assert.rejects(run([{ silent: true }])("old", {}, {}, null)); // 🧪 Test all
});
