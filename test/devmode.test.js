// Dev mode (lib/devfw.js) in debug builds for ESP32-S3 boards with PSRAM, and the
// PC's dev tool (tools/mfdev.js) that drives it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("../lib/flow");
const { boards } = require("../lib/boards");
const devfw = require("../lib/devfw");
const mfdev = require("../tools/mfdev");

const flow = () => ({
  name: "dev",
  nodes: [
    { id: "tick", type: "inject", label: "Tick", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
    { id: "log", type: "debug", label: "Log", x: 200, y: 0, config: {} },
  ],
  edges: [{ from: "tick", to: "log" }],
});
const settings = (extra) => ({ board: "freenove-s3cam", ssid: "net", password: "password", host: "broker.local", ...extra });

test("dev mode is offered on ESP32-S3 boards with PSRAM only", () => {
  assert.equal(devfw.supports(boards["freenove-s3cam"]), true);
  assert.equal(devfw.supports(boards["freenove-s3cam-n16r8"]), true);
  assert.equal(devfw.supports(boards.esp32s3), false); // no PSRAM option
  assert.equal(devfw.supports(boards.esp32), false);
  assert.equal(devfw.supports(boards["luckfox-pico-ultra-w"]), false);
});

test("a debug build for the Freenove S3 has dev mode: node scopes, boot, commands, report flag", () => {
  const fw = build(flow(), settings({ profile: "debug" }));
  assert.equal(fw.features.dev, true);
  const s = fw.source;
  assert.equal((s.match(/MfDevScope mfDevScope\(\d+, value\);/g) || []).length, 2);
  assert.match(s, /mfDevBoot\(\);/);
  assert.match(s, /mfDevTick\(\);/);
  assert.match(s, /if \(cmd == "dev"\) return mfDevCommand\(rest\);/);
  assert.match(s, /#include <esp_core_dump\.h>/);
  assert.match(s, /\\"dev\\":1/); // mf? tells the PC this build has dev mode
  assert.match(s, /const char\* const MF_DEV_IDS\[\] = \{ "tick", "log" \};/);
  assert.match(s, /RTC_NOINIT_ATTR int32_t mfDevNode;/);
  assert.match(s, /\| dev \[info\|heap\|tasks/); // in help
});

test("release, USB test, other boards and devMode:false build without dev mode", () => {
  for (const [why, s] of [
    ["release", settings({ profile: "release" })],
    ["usb test", settings({ profile: "debug", usbTest: true })],
    ["devMode off", settings({ profile: "debug", devMode: false })],
    ["ESP32", settings({ board: "esp32", profile: "debug" })],
  ]) {
    const fw = build(flow(), s);
    assert.equal(!!fw.features.dev, false, why);
    assert.doesNotMatch(fw.source, /MfDevScope|mfDevCommand/, why);
  }
  // Switching it off is part of the build ID (the board shows a different build).
  assert.notEqual(build(flow(), settings({ profile: "debug" })).build, build(flow(), settings({ profile: "debug", devMode: false })).build);
});

test("mfdev finds the addresses in an ESP32 panic print", () => {
  const lines = [
    "Guru Meditation Error: Core  1 panic'ed (StoreProhibited). Exception was unhandled.",
    "PC      : 0x42002a1c  PS      : 0x00060a30  A0      : 0x82003b4e",
    "Backtrace: 0x42002a19:0x3fcebd70 0x42003b4b:0x3fcebd90 0x4037a2f1:0x3fcebdb0",
  ];
  assert.deepEqual(mfdev.panicAddrs(lines), ["0x42002a1c", "0x42002a19", "0x42003b4b", "0x4037a2f1"]);
});

test("mfdev names port kinds (the S3's USB-Serial-JTAG has the built-in debugger)", () => {
  assert.equal(mfdev.portKind({ vendorId: "303a", productId: "1001" }), "usb-serial-jtag");
  assert.equal(mfdev.portKind({ vendorId: "303A", productId: "4001" }), "native-usb");
  assert.equal(mfdev.portKind({ vendorId: "1a86", productId: "7522" }), "ch340");
  assert.equal(mfdev.portKind({}), "other");
});

test("mfdev parses options and positional words", () => {
  assert.deepEqual(mfdev.parseArgs(["cmd", "COM3", "dev", "tasks", "--timeout", "900", "--json"]), {
    _: ["cmd", "COM3", "dev", "tasks"],
    timeout: "900",
    json: true,
  });
});

// A board on a fake serial port that answers like a dev mode debug build.
function fakeBoard(answers) {
  const sent = [];
  class Port {
    constructor(o) {
      this.path = o.path;
      this.isOpen = false;
    }
    open(cb) { this.isOpen = true; cb(); }
    set(_s, cb) { cb(); }
    on(ev, fn) { if (ev === "data") this.onData = fn; }
    write(text, cb) {
      sent.push(text.trim());
      cb();
      const reply = answers(text.trim());
      if (reply) setImmediate(() => this.onData(Buffer.from(reply + "\r\n")));
    }
    drain(cb) { cb(); }
    close(cb) { this.isOpen = false; cb(); }
  }
  return { sent, deps: { Port, list: async () => [{ path: "COM9", vendorId: "303a", productId: "1001" }] } };
}

test("mfdev check runs status, dev info, self-test and crash on a board", async () => {
  const { sent, deps } = fakeBoard((cmd) =>
    ({
      "mf?": 'MF:{"build":"abc123","id":"devtest","dev":1}',
      "dev info": '» {"dev":"info","board":"freenove-s3cam","elfSha":"00ff"}',
      "dev selftest": '» {"dev":"selftest","ok":true,"passed":10,"failed":0,"checks":[]}',
      "dev crash": '» {"dev":"crash","reset":"power-on","crashed":false,"coredump":false}',
    })[cmd],
  );
  const r = await mfdev.checkOne("COM9", {}, deps);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.kind, "usb-serial-jtag");
  assert.equal(r.status.build, "abc123");
  assert.equal(r.selftest.passed, 10);
  assert.equal(r.crash.coredump, false);
  assert.deepEqual(sent, ["mf?", "dev info", "dev selftest", "dev crash"]);
});

test("mfdev check explains a board without dev mode", async () => {
  const { deps } = fakeBoard((cmd) => (cmd === "mf?" ? 'MF:{"build":"abc123","id":"x"}' : null));
  const r = await mfdev.checkOne("COM9", {}, deps);
  assert.equal(r.ok, false);
  assert.match(r.error, /no dev mode/);
});

test("mfdev check reports a missing port clearly", async () => {
  const { deps } = fakeBoard(() => null);
  const r = await mfdev.checkOne("COM42", {}, deps);
  assert.equal(r.ok, false);
  assert.match(r.error, /COM42 not found/);
});

test("mfdev cmd prints the board's JSON reply and exits 0", async () => {
  const { deps } = fakeBoard((cmd) => (cmd === "dev heap" ? '» {"dev":"heap","free":200000,"intact":true}' : null));
  let printed;
  const code = await mfdev.main(["cmd", "COM9", "dev", "heap"], (o) => (printed = o), deps);
  assert.equal(code, 0);
  assert.deepEqual(printed.reply, { dev: "heap", free: 200000, intact: true });
});

test("mfdev without an ELF says how to get one", () => {
  const r = mfdev.findElf({ board: "no-such-board" });
  assert.equal(r.file, null);
  assert.match(r.note, /upload the flow from Microflow first, or pass --elf/);
});

test("mfdev camtest prints the board's speed test and times the PC's downloads", async () => {
  const http = require("node:http");
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/camera/cam.jpg")) { res.writeHead(200, { "Content-Type": "image/jpeg" }); res.end(Buffer.alloc(30000)); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  try {
    const { sent, deps } = fakeBoard((cmd) =>
      ({
        hello: `» Microflow abc debug as t\n» Camera picture: ${at}/camera/cam.png (type camera for a new one)`,
        "camtest 2": "» picture speed test (2 pictures)\n» camera: 640x480 JPEG from the camera, 28.0 KB; a picture takes 120 ms (110-130)",
      })[cmd],
    );
    let printed;
    const code = await mfdev.main(["camtest", "COM9", "--pictures", "2"], (o) => (printed = o), deps);
    assert.equal(code, 0, JSON.stringify(printed));
    assert.deepEqual(sent, ["hello", "camtest 2"]);
    assert.equal(printed.board.length, 2);
    assert.match(printed.board[1], /^camera: 640x480/);
    assert.equal(printed.pcDownload.got, "2 of 2");
    assert.equal(printed.pcDownload.runs[0].bytes, 30000);
  } finally {
    server.closeAllConnections(); // fetch keeps its sockets open
    server.close();
  }
});

test("mfdev camtest on a build without it says to upload the new firmware", async () => {
  const { deps } = fakeBoard((cmd) => (cmd === "hello" ? "» Microflow abc" : cmd.startsWith("camtest") ? "» error: unknown command 'camtest' (try help)" : null));
  let printed;
  const code = await mfdev.main(["camtest", "COM9"], (o) => (printed = o), deps);
  assert.equal(code, 1);
  assert.equal(printed.ok, false);
  assert.equal(printed.pcDownload, undefined, "no camera address, no download");
});
