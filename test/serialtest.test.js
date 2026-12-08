// 🔍 Test serial port (public/serialtest.js): what the board's messages say.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { serialFindings, serialSample, unreadableShare } = require("../public/serialtest");

test("boot messages are explained", () => {
  const say = (text) => serialFindings(text).join(" ");
  assert.match(say("ESP-ROM:esp32s3-20210327\nrst:0x1 (POWERON),boot:0x0 (DOWNLOAD(USB/UART0))\nwaiting for download\n"), /DOWNLOAD mode/);
  assert.match(say("Brownout detector was triggered\n"), /Brownout/);
  assert.match(say("Guru Meditation Error: Core  1 panic'ed (LoadProhibited)\nBacktrace: 0x4200\n"), /crashes/);
  assert.match(say("rst:0xc (RTC_SW_CPU_RST)\n...\nrst:0xc (RTC_SW_CPU_RST)\n"), /restarted 2 times/);
  assert.match(say("Camera OV5640: no PSRAM found: choose the board's OPI PSRAM setting\n"), /No PSRAM found/);
  assert.match(say("Camera OV5640: the camera does not start; check the ribbon cable\n"), /camera does not start.*serial link itself works/);
  assert.match(say("Microflow 3f2a1b release as esp-1a2b\n"), /RELEASE build: release builds do not answer the handshake/);
  assert.match(say("Microflow 3f2a1b debug as esp-1a2b\n"), /build 3f2a1b \(debug\) as esp-1a2b/);
  assert.match(say("ESP-ROM:esp32s3\nrst:0x1 (POWERON)\n"), /no Microflow program started/);
  assert.deepEqual(serialFindings("hello\n"), []);
});
test("the ESP32-S3's own USB socket is named on a board that talks through its UART chip", () => {
  const { nativeUsbProblem } = require("../public/serialtest");
  const native = { path: "COM5", vendorId: "303a", productId: "1001" };
  const ch343 = { path: "COM4", vendorId: "1a86", productId: "55d3" };
  assert.match(
    nativeUsbProblem(native, [native, ch343], "ESP32-S3 · Freenove"),
    /COM5 is the ESP32's own USB socket .*marked UART .*it shows up as COM4/,
  );
  assert.match(nativeUsbProblem(native, [native], "ESP32-S3 · Freenove"), /shows up as another COM port/);
  assert.equal(nativeUsbProblem(ch343, [native, ch343], "ESP32-S3 · Freenove"), "");
  // Boards whose only USB socket is the chip's own: fine.
  assert.equal(nativeUsbProblem(native, [native], "ESP32-C3 · SuperMini", true), "");
});
test("received text is shown readably", () => {
  assert.equal(serialSample("a\r\nb\x01"), "a\nb\\x01");
  assert.equal(serialSample("x".repeat(10), 4), "…xxxx");
  assert.ok(unreadableShare("\x01\x02�ab") > 0.5);
  assert.equal(unreadableShare("text\n"), 0);
});

test("a build for more flash than the module has is named (N16R8 firmware on an N8R8)", () => {
  const boot =
    "ESP-ROM:esp32s3-20210327\nrst:0x1 (POWERON),boot:0x8 (SPI_FAST_FLASH_BOOT)\nE (204) spi_flash: Detected size(8192k) smaller than the size in the binary image header(16384k). Probe failed.\nassert failed: __esp_system_init_fn_init_flash startup_funcs.c:118 (flash_ret == ESP_OK)\nRebooting...\nrst:0xc (RTC_SW_CPU_RST)";
  const found = serialFindings(boot);
  assert.match(found[0], /^Wrong flash size: this module has 8 MB of flash, but the program was built for 16 MB/);
  assert.match(found[0], /N8R8/);
});
