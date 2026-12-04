// "i2c scan" in the debug test terminal (lib/i2cscanfw.js): every pin pair of the
// board, then again with a built-in OLED powered and reset.
const test = require("node:test");
const assert = require("node:assert");
const { boards } = require("../lib/boards");
const { build } = require("../lib/flow");
const scan = require("../lib/i2cscanfw");
const { helpButtons } = require("../public/testwindow");

test("the pins tried leave out serial, flash, PSRAM and input-only pins", () => {
  const esp32 = scan.scanPins(boards.esp32);
  for (const p of [1, 3, 34, 35, 36, 39]) assert.ok(!esp32.includes(p), `ESP32 GPIO${p}`);
  for (const p of [4, 5, 15, 16, 21, 22, 23]) assert.ok(esp32.includes(p), `ESP32 GPIO${p}`);
  // Heltec: its screen's I2C pins are tried although flows may not use them.
  const heltec = scan.scanPins(boards["heltec-wifi-kit-32"]);
  assert.ok(heltec.includes(4) && heltec.includes(15));
  const s3 = scan.scanPins(boards.esp32s3);
  for (const p of [19, 20, 33, 35, 37, 43, 44]) assert.ok(!s3.includes(p), `S3 GPIO${p}`);
  assert.ok(s3.includes(8) && s3.includes(9));
  assert.ok(!scan.scanPins(boards.esp8266).includes(16), "ESP8266 GPIO16 has no open drain");
  const pico = Object.values(boards).find((b) => b.family === "rp2040");
  assert.equal(scan.scanPins(pico), null);
});

test("the second pass powers the built-in OLED; SPI screens are left alone", () => {
  assert.deepEqual(scan.powerPins(boards["heltec-wifi-kit-32"]), { vext: 21, rst: 16 });
  assert.deepEqual(scan.powerPins(boards.esp32), { vext: 21, rst: 16 }, "the usual pins on ESP32 OLED boards");
  assert.deepEqual(scan.powerPins(boards["ttgo-t-display"]), { vext: -1, rst: -1 });
  assert.deepEqual(scan.powerPins(boards.esp32s3), { vext: -1, rst: -1 });
});

test("debug builds have i2c scan in help and in the command list", () => {
  const flow = { name: "t", nodes: [], edges: [] };
  const src = build(flow, { board: "esp32", profile: "debug", network: false }).source;
  assert.match(src, /if \(cmd == "i2c"\)/);
  assert.match(src, /const uint8_t MF_I2C_PINS\[\] = \{ 0, 2, 4, 5,/);
  assert.match(src, /digitalWrite\(21, LOW\); \/\/ Vext on/);
  assert.match(src, /mfI2cPass\(out, 21, 16\)/);
  assert.match(src, /esp_log_level_set\("i2c\.master", ESP_LOG_NONE\)/);
  const help = /return "(commands: [^"]+)"/.exec(src)[1];
  assert.ok(helpButtons(help).some((b) => b.send === "i2c scan"), "a Console button");
  assert.doesNotMatch(build(flow, { board: "esp32", profile: "release", network: false }).source, /mfI2cScan/);
});

// Found on two ESP32-S3 boards (ESP32 core 4.0): drawing on a Wire that was ended
// blocks for ever, and Wire.begin() on a running bus keeps its old pins.
test("i2c scan ends the flow's bus first and gives both buses back afterwards", () => {
  const oled = (id, sda, scl, addr) => ({ id, type: "output-device", label: id, config: { device: "i2cdisplay", screen: "oled64", sda, scl, addr, line: 0 } });
  const flow = { name: "t", nodes: [{ id: "t", type: "inject", config: { payload: "1", interval: 0 } }, oled("a", 21, 22, "0x3C"), oled("b", 32, 33, "0x3C")], edges: [{ from: "t", to: "a" }, { from: "t", to: "b" }] };
  const src = build(flow, { board: "esp32", profile: "debug", network: false }).source;
  const scanFn = /static String mfI2cScan\(\) \{[\s\S]*?\n\}/.exec(src)[0];
  assert.match(scanFn, /Wire\.end\(\); \/\/ begin\(\) on a running bus would keep its old pins/);
  assert.match(scanFn, /mfI2cRestore\(\);\n  mfLoopPauseOk = true;[^\n]*\n  String head/); // (not a stall for dev selftest)
  const restore = /static void mfI2cRestore\(\) \{[\s\S]*?\n\}/.exec(src)[0];
  assert.match(restore, /Wire\.end\(\);\n  Wire\.begin\(21, 22\);\n  Wire1\.end\(\);\n  Wire1\.begin\(32, 33\);/);
  assert.match(src, /back on SDA 21 \/ SCL 22 and SDA 32 \/ SCL 33/);
  // A slow line (GPIO0 with the BOOT button's capacitor) is not a bus; an address
  // counts when it answers twice.
  assert.match(src, /if \(e >= 4 \|\| micros\(\) - t > 3000\) return -1;/);
  assert.match(src, /if \(p == 1\) p = mfI2cProbe\(a\);/);
  // Without I2C parts there is nothing to give back.
  const none = build({ name: "n", nodes: [], edges: [] }, { board: "esp32", profile: "debug", network: false }).source;
  assert.match(/static void mfI2cRestore\(\) \{[\s\S]*?\n\}/.exec(none)[0], /^static void mfI2cRestore\(\) \{\n  Wire\.end\(\);\n\}$/);
});

test("a terminal line longer than 512 characters is refused, not run cut short", () => {
  const src = build({ name: "n", nodes: [], edges: [] }, { board: "esp32s3", profile: "debug", network: false }).source;
  assert.match(src, /\} else if \(line\.length\(\) < 512\) \{/);
  assert.equal(src.match(/error: the line is longer than 512 characters, so it was not run/g).length, 2);
});

// Found on ESP32-S3 boards over their own USB: a 300+ character line lost its middle
// (the USB driver's 256-byte receive buffer filled before loop() read it).
test("ESP32 builds read a whole command line from USB serial", () => {
  for (const board of ["esp32", "esp32s3", "esp32c3"]) {
    const src = build({ name: "n", nodes: [], edges: [] }, { board, profile: "debug", network: false }).source;
    assert.match(src, /void setup\(\) \{\n  Serial\.setRxBufferSize\(1024\);[^\n]*\n  Serial\.begin\(115200\);/, board);
  }
  assert.doesNotMatch(build({ name: "n", nodes: [], edges: [] }, { board: "esp8266", profile: "debug", network: false }).source, /setRxBufferSize/);
});
