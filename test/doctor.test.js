// Board Doctor: the firmware (lib/doctorfw.js), the page's shared part
// (public/diagnostic/core.js) and their place in the builds.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { build, validate, analyze } = require("../lib/flow");
const doctorfw = require("../lib/doctorfw");
const core = require("../public/diagnostic/core");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const form = { board: "esp32s3", ssid: "net", password: "pw", brokerUrl: "mqtt://broker.example.com:1884" };
const make = (f = form, opts) => build(validate(core.flow(f.board)), core.settings(f, opts));

test("the Doctor's flow is valid and needs no pins", () => {
  for (const board of ["esp32s3", "freenove-s3cam", "freenove-s3cam-n16r8", "esp32s3-eth", "esp32c3-dual"])
    assert.deepEqual(analyze(validate(core.flow(board)), board).errors, []);
});
test("one program takes updates over USB, WiFi and MQTT", () => {
  const fw = make();
  assert.deepEqual([fw.features.otaMqtt, fw.features.otaLan, fw.features.net], [true, true, true]);
  assert.match(fw.source, /#include <ArduinoOTA\.h>/);
  assert.match(fw.source, /ArduinoOTA\.handle\(\)/);
  assert.match(fw.source, /\/ota\/\+/);
  assert.equal(fw.source.match(/MF_OTA_PASS = /g).length, 1);
  assert.match(fw.source, /setServer\("broker\.example\.com", 1884\)/);
  assert.match(fw.fqbn, /PartitionScheme=min_spiffs/);
});
test("without a broker: USB, Bluetooth and WiFi; without WiFi: USB and Bluetooth", () => {
  const lan = make({ board: "esp32s3", ssid: "net", brokerUrl: "mqtt://127.0.0.1:1883" });
  assert.deepEqual([lan.features.otaMqtt, lan.features.otaLan, lan.features.net], [false, true, false]);
  const usb = make({ board: "esp32s3" });
  assert.deepEqual([usb.features.ota, usb.features.online], [false, false]);
  for (const fw of [lan, usb]) assert.match(fw.source, /static String mfDoctor\(String rest\)/);
});
test("ordinary builds carry nothing of the Doctor", () => {
  const fw = make(form, { doctor: false });
  // (The Doctor's own flow calls it; every other flow has none.)
  assert.doesNotMatch(fw.source, /mfDrRun|String mfDoctorLine\(String line\)/);
  assert.notEqual(fw.build, make().build);
});
test("every listed test and speed test is in the firmware", () => {
  const { source } = make();
  for (const t of core.TESTS) assert.match(source, new RegExp(`\\{ "${t.id}", "[^"]+", mfDr\\w+ \\}`));
  for (const s of core.SPEEDS) assert.match(source, new RegExp(`id == "${s.id}"`));
  assert.match(source, /v == "flash"/);
  assert.doesNotMatch(source, /undefined|\[object/);
});
test("USB, serial, flash and boot pins are left alone", () => {
  for (const board of ["esp32s3", "freenove-s3cam-n16r8"]) {
    const { all, safe } = doctorfw.pins(board, { psram: "auto" });
    for (const p of [19, 20, 26, 33, 35, 37, 43, 44]) assert.ok(!all.includes(p), `${board} GPIO ${p}`);
    for (const p of [0, 3, 45, 46]) assert.ok(all.includes(p) && !safe.includes(p), `${board} GPIO ${p}`);
    for (const p of [1, 4, 21, 48]) assert.ok(safe.includes(p), `${board} GPIO ${p}`);
  }
  // The ESP32-S3-ETH's own Ethernet chip (9-14) and card (4-7).
  for (const p of [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) assert.ok(!doctorfw.pins("esp32s3-eth", { psram: "auto" }).all.includes(p), `GPIO ${p}`);
  assert.ok(doctorfw.pins("esp32s3", { psram: "none" }).safe.includes(35));
});
test("the 30-pin ESP32-C3: its own pins, one core, no PSRAM", () => {
  const { all, safe } = doctorfw.pins("esp32c3-dual", { psram: "auto" });
  assert.deepEqual(all, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // not USB (18, 19) nor serial (20, 21)
  assert.deepEqual(safe, [0, 1, 3, 4, 5, 6, 7, 10]); // not the boot pins
  const fw = make({ ...form, board: "esp32c3-dual", psram: "opi" }); // (opi: left from an S3)
  assert.doesNotMatch(fw.fqbn, /PSRAM/);
  assert.match(fw.fqbn, /esp32c3:.*PartitionScheme=min_spiffs/);
  assert.match(fw.source, /ci\.model != CHIP_ESP32C3/);
  assert.match(fw.source, /k < 1; k\+\+/);
  assert.doesNotMatch(fw.source, /jobs\[1\]|digitalRead\(0\) == LOW|undefined/);
  assert.ok(!doctorfw.supports(require("../lib/boards").boards.esp32c3)); // the SuperMini
});
test("the PSRAM choice sets the board option; other boards are refused", () => {
  assert.match(make({ ...form, psram: "opi" }).fqbn, /PSRAM=opi/);
  assert.match(make({ ...form, psram: "none" }).fqbn, /PSRAM=disabled/);
  assert.doesNotMatch(make().fqbn, /PSRAM/);
  assert.throws(() => make({ ...form, psram: "x" }), /PSRAM must be/);
  assert.throws(() => doctorfw.options({}, "esp8266"), /ESP32-S3/);
});
test("the board's lines: whole ones, without the terminal's mark, matched to commands", () => {
  const got = [];
  const feed = core.lineReader((l) => got.push(l));
  feed('boot\n» {"dr":"test","t":"ra');
  feed('m","r":"pass","d":"64 KB"}\r\n');
  assert.deepEqual(got, ["boot", '{"dr":"test","t":"ram","r":"pass","d":"64 KB"}']);
  const x = core.parse(got[1]);
  assert.ok(core.answers(x, "doctor run ram"));
  assert.ok(!core.answers(x, "doctor run psram"));
  assert.ok(core.answers({ dr: "pin", p: 4 }, "doctor pin 4 high"));
  assert.ok(!core.answers({ dr: "echo", d: "a" }, "doctor echo b"));
  assert.equal(core.parse('» {"dr":"te'), null);
});
test("the verdict never hides a failure and never passes a part of the tests", () => {
  const all = (r) => Object.fromEntries(core.TESTS.map((t) => [t.id, { r }]));
  assert.equal(core.verdict(all("pass")).state, "pass");
  assert.equal(core.verdict({ ...all("pass"), psram: { r: "skip" } }).state, "pass");
  assert.equal(core.verdict({ ...all("pass"), pins: { r: "warn" } }).state, "warn");
  assert.equal(core.verdict({ ...all("warn"), ram: { r: "fail" } }).state, "fail");
  assert.equal(core.verdict({ ram: { r: "pass" } }).state, "part");
});
test("speeds are compared with other chips: estimates, and the user's own measurements", () => {
  for (const id of Object.keys(core.SPEED_RANGES)) {
    assert.ok(core.SPEEDS.some((s) => s.id === id) && core.SPEED_UNITS[id], id);
    for (const [lo, hi] of Object.values(core.SPEED_RANGES[id])) assert.ok(lo > 0 && lo < hi);
  }
  // Measured on an ESP32-S3 (Dev Module, 240 MHz).
  for (const [id, v] of Object.entries({ cpu: 159.28, float: 39.81, ram: 380.5, psram: 22.29, flash: 12.61 })) {
    const [lo, hi] = core.SPEED_RANGES[id]["ESP32-S3"];
    assert.ok(lo <= v && v <= hi, id);
  }
  assert.equal(core.speedLanes("wifi", 5), null);
  const { lanes, max } = core.speedLanes("cpu", 500, { "ESP32-C3": { a: 61, b: 64, me: 90 } }, "me");
  assert.deepEqual(lanes.find((l) => l.chip === "ESP32-C3"), { chip: "ESP32-C3", range: [50, 85], own: [61, 64], boards: 2 });
  assert.equal(lanes.find((l) => l.chip === "ESP32-S3").boards, 0);
  assert.ok(max > 500);
  assert.deepEqual(["ESP32-D0WD-V3", "ESP32-S3", "ESP32-C3", ""].map(core.chipFamily), ["ESP32", "ESP32-S3", "ESP32-C3", ""]);
});
test("what stops an update is said before it starts", () => {
  assert.match(core.updateProblem("usb", {}), /USB port/);
  assert.equal(core.updateProblem("usb", { serialPort: "COM7" }), "");
  assert.match(core.updateProblem("lan", { ssid: "n", ip: "" }), /IP address/);
  assert.equal(core.updateProblem("lan", { ssid: "n", ip: "192.168.1.5" }), "");
  assert.match(core.updateProblem("mqtt", { ssid: "n", brokerUrl: "mqtt://localhost" }), /Broker URL/);
  assert.equal(core.updateProblem("mqtt", { ssid: "n", brokerUrl: "mqtt://b.c", targetId: "x" }), "");
  assert.match(core.updateProblem("mqtt", { brokerUrl: "mqtt://b.c" }), /WiFi/);
});
test("flows with one name: the newest in the list, the older with their dates", () => {
  const at = (m) => new Date(2026, 11, 1, 10, m).toISOString();
  const { newest, older } = core.programs([
    { id: "a", name: "Blink", updated: at(1), mine: true },
    { id: "b", name: "blink ", updated: at(9), mine: true },
    { id: "c", name: "Fan", updated: at(5), mine: true },
    { id: "d", name: "Blink", updated: at(1), mine: true },
    { id: "e", name: "Blink", updated: at(2), mine: false, owner: "Ann" },
  ]);
  assert.deepEqual(newest.map((x) => [x.id, x.label]), [["b", "blink"], ["c", "Fan"], ["e", "Blink (Ann)"]]);
  assert.deepEqual(older.map((x) => x.id).sort(), ["a", "d"]);
  assert.match(older[0].label, /^Blink · saved .*2026/);
  assert.notEqual(older[0].label, older[1].label);
});
test("the page is reached from the editor", () => {
  assert.match(read("server.js"), /app\.get\(\["\/diagnostic", "\/doctor"\]/);
  assert.match(read("public/index.html"), /id="boardDoctor"/);
  assert.match(read("public/panels.js"), /\$\("boardDoctor"\)\.onclick/);
  const html = read("public/diagnostic.html");
  for (const [, src] of html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) assert.ok(fs.existsSync(path.join(__dirname, "../public", src)), src);
});
const cli = process.env.ARDUINO_CLI;
test("Board Doctor compiles for the ESP32-S3 and ESP32-C3", { skip: !cli && "set ARDUINO_CLI to compile", timeout: 900000 }, () => {
  for (const f of [form, { board: "esp32s3" }, { board: "esp32s3", ssid: "n", psram: "opi" }, { ...form, board: "esp32c3-dual" }]) {
    const fw = make(f);
    const dir = path.join(fs.mkdtempSync(path.join(require("node:os").tmpdir(), "mf-doctor-")), "microflow");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "microflow.ino"), fw.source);
    execFileSync(cli, ["compile", "--fqbn", fw.fqbn, dir], { stdio: "pipe" });
  }
});
