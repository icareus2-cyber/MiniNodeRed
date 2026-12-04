// 🔍 Chip info (public/chipinfo.js, lib/chipcheck.js readChipInfo): esptool's report
// of the chip on a port, and the boards that fit it. Outputs recorded from real boards.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { parseChipInfo, matchBoards, chipRows, usbDescription } = require("../public/chipinfo");
const { readChipInfo } = require("../lib/chipcheck");
const { boards } = require("../lib/boards");

// esptool 5.3.1, ESP32-C3 Mini dev board (dual Type-C) on its own USB.
const C3 = `esptool v5.3.1
Serial port COM27:
Connecting...
Detecting chip type... ESP32-C3
Connected to ESP32-C3 on COM27:
Chip type:          ESP32-C3 (QFN32) (revision v0.4)
Features:           Wi-Fi, BT 5 (LE), Single Core, 160MHz, Embedded Flash 4MB (XMC)
Crystal frequency:  40MHz
USB mode:           USB-Serial/JTAG
MAC:                ec:da:3b:01:7b:1c

Flash Memory Information:
=========================
Manufacturer: 20
Device: 4016
Detected flash size: 4MB

Hard resetting via RTS pin...`;
// esptool 5.3.1, ESP32-S3 N16R8.
const S3 = `Chip type:          ESP32-S3 (QFN56) (revision v0.2)
Features:           Wi-Fi, BT 5 (LE), Dual Core + LP Core, 240MHz, Embedded PSRAM 8MB (AP_3v3)
Crystal frequency:  40MHz
USB mode:           USB-Serial/JTAG
MAC:                c0:4e:30:3a:18:2c
Manufacturer: 5e
Device: 4018
Detected flash size: 16MB
Flash type set in eFuse: quad (4 data lines)
Flash voltage set by eFuse: 3.3V`;
// esptool 4 / esptool-js wording, a classic ESP32 behind a CH340.
const ESP32 = `Chip is ESP32-D0WD-V3 (revision v3.1)
Features: WiFi, BT, Dual Core, 240MHz, VRef calibration in efuse, Coding Scheme None
Crystal is 40MHz
MAC: 08:3a:f2:aa:bb:cc
Manufacturer: c8
Device: 4016
Detected flash size: 4MB`;

test("esptool 5's report: chip, cores, clock, radio, flash and PSRAM", () => {
  const c3 = parseChipInfo(C3);
  assert.equal(c3.chip, "ESP32-C3");
  assert.equal(c3.name, "ESP32-C3 (QFN32)");
  assert.equal(c3.revision, "v0.4");
  assert.equal(c3.cores, 1);
  assert.equal(c3.mhz, 160);
  assert.equal(c3.bt, "BT 5 (LE)");
  assert.equal(c3.flashMB, 4);
  assert.ok(c3.flashEmbedded);
  assert.equal(c3.flashMaker, "XMC");
  assert.equal(c3.flashId, "204016");
  assert.equal(c3.psramMB, null);
  assert.equal(c3.mac, "ec:da:3b:01:7b:1c");
  assert.equal(c3.usbMode, "USB-Serial/JTAG");
  assert.equal(c3.sramKB, 400);

  const s3 = parseChipInfo(S3);
  assert.equal(s3.chip, "ESP32-S3");
  assert.equal(s3.cores, 2);
  assert.ok(s3.lpCore);
  assert.equal(s3.mhz, 240);
  assert.equal(s3.flashMB, 16);
  assert.ok(!s3.flashEmbedded);
  assert.equal(s3.flashMaker, "Zbit");
  assert.equal(s3.psramMB, 8);
  assert.equal(s3.psramType, "AP_3v3");
  assert.equal(s3.flashVoltage, "3.3V");
});

test("esptool 4 / esptool-js wording, and output without a chip", () => {
  const e = parseChipInfo(ESP32);
  assert.equal(e.chip, "ESP32");
  assert.equal(e.name, "ESP32-D0WD-V3");
  assert.equal(e.revision, "v3.1");
  assert.equal(e.cores, 2);
  assert.equal(e.crystal, "40MHz");
  assert.equal(e.flashMaker, "GigaDevice");
  assert.equal(e.flashMB, 4);
  assert.ok(e.wifi);
  assert.equal(e.bt, "BT");
  assert.equal(parseChipInfo("A fatal error occurred: Failed to connect"), null);
});

test("the rows say what the PSRAM line means for each chip", () => {
  const rows = (o, usb) => Object.fromEntries(chipRows(parseChipInfo(o), usb));
  const c3 = rows(C3, "Espressif: the chip's own USB");
  assert.match(c3.Flash, /^4 MB · in the chip package · XMC · ID 204016/);
  assert.match(c3.PSRAM, /the ESP32-C3 has no PSRAM/);
  assert.equal(c3.CPU, "1 core · 160 MHz");
  assert.match(c3.USB, /chip's own USB · USB mode USB-Serial\/JTAG/);
  assert.match(rows(S3).PSRAM, /^8 MB in the chip package \(AP_3v3\)/);
  assert.match(rows(S3).CPU, /2 cores \+ low-power core · 240 MHz/);
  assert.match(rows(ESP32).PSRAM, /WROVER modules, is not visible here/);
  assert.equal(usbDescription("1A86"), "WCH CH34x USB-serial bridge");
  assert.equal(usbDescription(0x303a), "Espressif: the chip's own USB");
});

test("boards that fit: same chip, and the flash and PSRAM the build expects", () => {
  const list = Object.entries(boards).map(([id, b]) => ({ id, ...b }));
  const ids = (o) => matchBoards(parseChipInfo(o), list).map((b) => b.id);
  assert.deepEqual(ids(C3).sort(), ["esp32c3", "esp32c3-dual"]);
  const s3 = ids(S3);
  assert.ok(s3.includes("esp32s3") && s3.includes("freenove-s3cam-n16r8") && s3.includes("esp32s3-eth"));
  assert.ok(!s3.includes("freenove-s3cam"), "N8R8: 8 MB flash, not 16");
  assert.ok(ids(ESP32).includes("esp32") && !ids(ESP32).includes("esp32s3"));
});

test("readChipInfo explains a chip that cannot be read", async () => {
  const esptool = { file: "esptool", major: 5 };
  const run = (out) => async () => out;
  assert.equal((await readChipInfo({ port: "COM27", esptool, run: run(C3) })).chip, "ESP32-C3");
  await assert.rejects(readChipInfo({ port: "COM9", esptool, run: run("Failed to connect to ESP32: No serial data received.") }), /did not answer.*Hold BOOT/);
  await assert.rejects(readChipInfo({ port: "COM9", esptool, run: run("could not open port 'COM9': PermissionError(13, 'Access is denied.')") }), /COM9 is in use/);
  await assert.rejects(readChipInfo({ port: "COM9", esptool: null }), /esptool was not found/);
});

test("the Device panel has the 🔍 button and loads chipinfo.js", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /id="chipInfo"/);
  assert.match(html, /<script src="chipinfo\.js"><\/script>/);
});

test("the I2C pins of a board: any pair, strapping pins with care, none that stop the start", () => {
  const { publicBoards } = require("../lib/boards");
  const { i2cPinInfo, i2cRows } = require("../public/chipinfo");
  const pb = (id) => publicBoards().find((b) => b.id === id);
  const c3 = i2cPinInfo(pb("esp32c3-dual"));
  assert.deepEqual([c3.sda, c3.scl, c3.buses], [8, 9, 1]);
  assert.deepEqual(c3.free, [0, 1, 3, 4, 5, 6, 7, 10]);
  assert.deepEqual(c3.care.map(([p]) => p), [2, 8, 9]);
  assert.deepEqual(c3.avoid, []);
  // Classic ESP32: GPIO12 sets the flash voltage, a pull-up stops 3.3 V flash.
  const esp32 = i2cPinInfo(pb("esp32"));
  assert.deepEqual(esp32.avoid.map(([p]) => p), [12]);
  assert.ok(!esp32.free.includes(34), "input-only");
  assert.match(Object.fromEntries(i2cRows(esp32)).Default, /SDA 21 · SCL 22 \(a second bus, Wire1/);
  assert.deepEqual(i2cPinInfo(pb("esp32s3")).avoid.map(([p]) => p), [45]);
  const e8266 = i2cPinInfo(pb("esp8266"));
  assert.ok(e8266.software && !e8266.free.includes(16));
  assert.deepEqual(e8266.avoid.map(([p]) => p), [15]);
  assert.equal(i2cPinInfo(pb("pico")), null);
});
