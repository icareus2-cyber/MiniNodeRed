// SD card part (lib/parts.js "sdcard", lib/sdfw.js) and the file functions of C/C++
// nodes: firmware, checks, the logging Output pin, and files in the simulator.
const test = require("node:test");
const assert = require("node:assert");
const { build, analyze } = require("../lib/flow");
const { publicBoards } = require("../lib/boards");
const { CppNode } = require("../lib/cppsim");
const { FlowRuntime } = require("../lib/runtime");

const SPI = { id: "sd", type: "sdcard", name: "SD card", pins: { cs: 5, sck: 18, miso: 19, mosi: 23 }, config: { bus: "spi" } };
const MMC = (clk, cmd, d0) => ({ id: "sd", type: "sdcard", name: "SD card", pins: { clk, cmd, d0 }, config: { bus: "sdmmc" } });
const code = (message, setup = "") => ({ id: "c", type: "arduino", label: "C/C++", name: "CODE", config: { vars: "", setup, message, loop: "", error: "" } });
const flowWith = (parts, nodes = [code('send(fileRead("/a.txt"));')], edges = []) => ({ name: "t", parts, nodes, edges });
const opts = (board) => ({ board, profile: "debug", network: false, ota: false });

test("an SPI card: its own SPI controller on ESP32 and S3, the shared one on C3", () => {
  const src = build(flowWith([SPI]), opts("esp32")).source;
  assert.match(src, /#include <SD\.h>/);
  assert.match(src, /SPIClass mfSdSpi\(HSPI\);/);
  assert.match(src, /mfSdSpi\.begin\(18, 19, 23, 5\);\n\s*mfFile::mfSdOk = SD\.begin\(5, mfSdSpi\);/);
  assert.match(src, /using namespace ::mfFile;/);
  // Mounted before the C/C++ nodes' setup().
  assert.ok(src.indexOf("mfFile::mfSdOk = SD.begin") < src.indexOf("mfArduino0::mfSetup()"));
  const c3 = build(flowWith([{ ...SPI, pins: { cs: 7, sck: 4, miso: 5, mosi: 6 } }]), opts("esp32c3")).source;
  assert.doesNotMatch(c3, /mfSdSpi/);
  assert.match(c3, /SPI\.begin\(4, 5, 6, 7\);/);
  // The debug terminal's sd command; not in release builds.
  assert.match(src, /if \(cmd == "sd"\)/);
  assert.match(src, /\| sd \| sd ls <folder> \| sd cat <file>/);
  assert.doesNotMatch(build(flowWith([SPI]), { ...opts("esp32"), profile: "release" }).source, /cmd == "sd"/);
});

test("a board's own slot: SD_MMC 1-bit (S3 sets its pins, the ESP32's are fixed)", () => {
  const fn = build(flowWith([MMC(39, 38, 40)]), opts("freenove-s3cam")).source;
  assert.match(fn, /#include <SD_MMC\.h>/);
  assert.match(fn, /SD_MMC\.setPins\(39, 38, 40\);\n\s*mfFile::mfSdOk = SD_MMC\.begin\("\/sdcard", true\);/);
  const cam = build(flowWith([MMC(14, 15, 2)]), opts("esp32cam")).source;
  assert.doesNotMatch(cam, /setPins/);
  assert.throws(() => build(flowWith([MMC(13, 15, 2)]), opts("esp32cam")), /SD_MMC uses fixed pins: CLK 14, CMD 15, D0 2/);
  assert.throws(() => build(flowWith([MMC(4, 5, 6)]), opts("esp32c3")), /ESP32-C3 has no SD_MMC controller/);
  // The slots the boards tell the IDE, so a new SD card part starts on them.
  const pb = (id) => publicBoards().find((b) => b.id === id).sd;
  assert.deepEqual(pb("esp32cam"), { bus: "sdmmc", clk: 14, cmd: 15, d0: 2 });
  assert.deepEqual(pb("freenove-s3cam-n16r8"), { bus: "sdmmc", clk: 39, cmd: 38, d0: 40 });
  assert.deepEqual(pb("esp32s3-eth"), { bus: "spi", cs: 4, sck: 7, miso: 5, mosi: 6 });
  assert.equal(pb("esp32"), null);
  // The S3-ETH's slot pins are not offered to other parts, but the card may use them.
  assert.doesNotThrow(() => build(flowWith([{ ...SPI, pins: pb("esp32s3-eth") }]), opts("esp32s3-eth")));
});

test("checks: file code without a card, other boards, pins taken", () => {
  assert.throws(() => build(flowWith(undefined), opts("esp32")), /fileRead\(\) needs an SD card: add one from PARTS/);
  // In a comment or a string it is not a call.
  assert.doesNotThrow(() => build(flowWith(undefined, [code('// fileRead("/x")\nsend("fileAppend(");')]), opts("esp32")));
  assert.throws(() => build(flowWith([{ ...SPI, pins: { cs: 15, sck: 14, miso: 12, mosi: 13 } }]), opts("esp8266")), /SD cards work on ESP32 boards for now/);
  assert.throws(() => build(flowWith([{ ...SPI, pins: { cs: 34, sck: 18, miso: 19, mosi: 23 } }]), opts("esp32")), /GPIO 34 can only read, but CS drives the card/);
  const led = { id: "l", type: "led", name: "LED", pins: { pin: 18 } };
  assert.throws(() => analyze(flowWith([SPI, led], [code(""), { id: "o", type: "pin-out", label: "LED", config: { pin: 18, signal: "on" } }]), "esp32"), /both wired to GPIO 18|both use GPIO 18/);
});

test("an Output pin on the card appends each value as a line (seconds, value)", () => {
  const flow = flowWith([SPI], [
    { id: "i", type: "inject", label: "Inject", name: "T", config: { payload: "21.5", interval: 0 } },
    { id: "o", type: "pin-out", label: "Output pin", name: "LOG", config: { pin: 5, signal: "append", file: 'data"\\.csv', stamp: "uptime" } },
  ], [{ from: "i", to: "o" }]);
  const src = build(flow, opts("esp32")).source;
  assert.match(src, /if \(!fileAppend\("\/data\.csv", String\(millis\(\) \/ 1000\.0, 1\) \+ "," \+ value \+ "\\n"\)\) message\("not written to \/data\.csv: is the SD card in\?"\);/);
  flow.nodes[1].config.stamp = "none";
  assert.match(build(flow, opts("esp32")).source, /fileAppend\("\/data\.csv", value \+ "\\n"\)/);
});

test("the simulator keeps the files in memory, as the board's functions behave", () => {
  const files = new Map();
  const sent = [];
  const n = new CppNode({
    code: {
      vars: "",
      setup: 'fileWrite("a.txt", "one\\r\\ntwo\\n");\nfileAppend("/a.txt", 3);\nfileWrite("/logs/x.csv", "1");',
      message:
        'send(String(sdReady()) + "|" + fileRead("/a.txt") + "|" + fileReadLine("/a.txt", 1) + "|" + fileLines("/a.txt") + "|" + fileSize("/a.txt") + "|" + fileList("/") + "|" + fileExists("/nope") + "|" + fileSize("/nope"));\n' +
        'fileRename("/a.txt", "/b.txt");\nsend(fileList("/") + "|" + fileRemove("/b.txt") + "|" + fileList());',
      loop: "",
      error: "",
    },
    files,
    send: (x) => sent.push(x),
  });
  n.setup();
  n.message("go");
  assert.deepEqual(sent, ["1|one\r\ntwo\n3|two|3|10|a.txt,logs/|0|-1", "logs/,b.txt|1|logs/"]);
  // A full card (1 MB in the simulator): the write that would pass it fails.
  const big = new CppNode({
    code: { vars: "", setup: "", message: 'String s = "x";\nfor (int i = 0; i < 14; i++) s += s;\nint ok = 0;\nfor (int i = 0; i < 70; i++) if (fileAppend("/big", s)) ok++;\nsend(ok);', loop: "", error: "" },
    files,
    send: (x) => sent.push(x),
  });
  big.message("");
  assert.equal(sent.at(-1), "63"); // 64 × 16 KB is 1 MB, and /logs/x.csv holds a byte
  assert.equal(files.get("/big").length, 63 * 16384);
});

test("in the simulator the logging Output pin fills a file, and sd shows it", async () => {
  const rt = new FlowRuntime(() => {});
  rt.start({
    flow: {
      name: "t",
      board: "esp32",
      parts: [SPI],
      nodes: [
        { id: "i", type: "inject", label: "Inject", name: "T", x: 0, y: 0, config: { payload: "7", interval: 0 } },
        { id: "o", type: "pin-out", label: "Output pin", name: "LOG", x: 200, y: 0, config: { pin: 5, signal: "append", file: "/log.csv", stamp: "none" } },
      ],
      edges: [{ from: "i", to: "o" }],
    },
    offline: true,
  });
  try {
    rt.inject("i", "7");
    rt.inject("i", "8");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(rt.files.get("/log.csv"), "7\n8\n");
    assert.match(rt.command("sd"), /SD card \(simulated, in memory\): 4 bytes used · \/: log\.csv/);
    assert.equal(rt.command("sd cat /log.csv"), "7\n8\n");
  } finally {
    rt.stop();
  }
});
