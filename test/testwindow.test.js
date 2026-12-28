// The 🧪 Test window (public/testwindow.js): test scripts across chips, the ready-made
// scripts for a project, and the command buttons from a chip's "help" reply.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parseTestScript, runTestScript, testPresets, helpButtons, topicMatches, resolveCom, QUICK_TESTS, replyOf } = require("../public/testwindow.js");

test("quick tests judge the board's replies (Debug and Release builds)", () => {
  const t = Object.fromEntries(QUICK_TESTS.map((x) => [x.id, x]));
  const debugOk = "build b123 · id s3-pinger · uptime 42 s · heap 210000 B · wifi connected 192.168.1.20 -52 dBm · mqtt connected";
  const mqttDown = "build b123 · id s3-pinger · uptime 42 s · heap 21000 B · wifi connected 192.168.1.20 -84 dBm · mqtt state -2";
  assert.deepEqual(t.alive.judge(debugOk), { result: "pass", text: "up 42 s" });
  assert.equal(t.mqtt.judge(debugOk).result, "pass");
  assert.deepEqual(t.mqtt.judge(mqttDown), { result: "fail", text: "state -2: cannot reach the broker (Firmware broker host/port, firewall)" });
  assert.equal(t.mqtt.judge("build b · id x · uptime 1 s · heap 1 B · wifi off").result, "skip");
  assert.equal(t.memory.judge(debugOk).result, "pass");
  assert.deepEqual(t.memory.judge(mqttDown), { result: "fail", text: "21 KB free · low" });
  const wifi = "ssid lab · wifi connected 192.168.1.20 -52 dBm · mqtt connected";
  assert.deepEqual(t.wifi.judge(wifi), { result: "pass", text: "192.168.1.20 · -52 dBm" });
  assert.deepEqual(t.wifi.judge("ssid  · wifi status 6 · mqtt state -1"), { result: "fail", text: "not connected (status 6)" });
  assert.equal(t.wifi.judge("wifi is off in this build").result, "skip");
  // Release build: "connected to lab · 192.168.1.20 · -61 dBm".
  assert.deepEqual(t.wifi.judge("connected to lab · 192.168.1.20 · -61 dBm"), { result: "pass", text: "192.168.1.20 · -61 dBm" });
  assert.deepEqual(t.signal.judge(wifi), { result: "pass", text: "-52 dBm · good" });
  assert.equal(t.signal.judge("ssid lab · wifi connected 192.168.1.20 -86 dBm").result, "fail");
  assert.equal(t.publish.judge("published to mftest/quick").result, "pass");
  assert.deepEqual(t.publish.judge("error: MQTT not connected"), { result: "fail", text: "MQTT not connected" });
  assert.equal(t.publish.judge("unknown command (release build)").result, "skip");
  assert.equal(t.scan.judge("3 networks\nlab  -50 dBm  ch 6\nguest  -70 dBm  ch 1\nx  -90 dBm  ch 11").text, "3 networks · lab -50 dBm ch 6 · guest -70 dBm ch 1 · x -90 dBm ch 11");
  const i2c = "i2c scan: 20 pins, 1.4 s · found only after GPIO21 LOW (Vext, the screen's power) and a reset pulse on GPIO16: the screen needs it\nfound SDA 4 SCL 15: 0x3c (OLED SSD1306/SH1106)\nThe flow's I2C bus was moved for the scan: send reboot to restore it.";
  assert.deepEqual(t.i2c.judge(i2c), {
    result: "pass",
    text: "SDA 4 · SCL 15: 0x3c (OLED SSD1306/SH1106) (needs GPIO21 LOW (Vext, the screen's power) and a reset pulse on GPIO16)",
  });
  assert.equal(t.i2c.judge("i2c scan: 20 pins, 1.2 s\nno I2C device answered on any pair of 0 2 4. Check …").result, "fail");
  assert.equal(t.i2c.judge("error: i2c scan is not available on this chip (ESP32 and ESP8266 boards have it)").result, "skip");
  assert.equal(t.i2c.judge("error: unknown command 'i2c' (try help)").result, "skip");
  assert.equal(t.scan.judge("0 networks").result, "fail");
  // The reply: the "» " lines, without the prefix; the board's other output is left out.
  assert.equal(replyOf("Round trip: {}\r\n» 2 networks\r\n» lab  -50 dBm  ch 6\r\nFrom chip 2: x\n"), "2 networks\nlab  -50 dBm  ch 6");
});

test("the COM number of a browser port: by its USB IDs, then which alike port is open", async () => {
  const ch343 = { usbVendorId: 0x1a86, usbProductId: 0x55d3 };
  const list = [
    { path: "COM1" },
    { path: "COM9", vendorId: "1A86", productId: "55D3" },
    { path: "COM10", vendorId: "1a86", productId: "55d3" },
    { path: "COM4", vendorId: "10C4", productId: "EA60" },
  ];
  // One CP2102: no need to ask which is open.
  let asked = 0;
  const never = async () => (asked++, false);
  assert.deepEqual(await resolveCom({ usbVendorId: 0x10c4, usbProductId: 0xea60 }, list, new Set(), never), { com: "COM4", maybe: ["COM4"] });
  assert.equal(asked, 0);
  // Two CH343 boards (the two DevKits): the one this pane just opened is busy.
  assert.deepEqual(await resolveCom(ch343, list, new Set(), async (p) => p === "COM10"), { com: "COM10", maybe: ["COM10"] });
  // The other pane has COM10 already: COM9 without asking.
  asked = 0;
  assert.deepEqual(await resolveCom(ch343, list, new Set(["COM10"]), never), { com: "COM9", maybe: ["COM9"] });
  assert.equal(asked, 0);
  // Both open (e.g. one by another program): not told apart.
  assert.deepEqual(await resolveCom(ch343, list, new Set(), async () => true), { com: null, maybe: ["COM9", "COM10"] });
  // No list (a guest, or Microflow opened from another computer), or no USB IDs.
  assert.deepEqual(await resolveCom(ch343, []), { com: null, maybe: [] });
  assert.deepEqual(await resolveCom({}, list), { com: null, maybe: [] });
});

test("a script: send, wait for text or a regular expression, pause, comments", () => {
  const steps = parseTestScript("# two chips\n1> msg hello\n2? From chip 1: hello\n2? /GPIO 4 = 1/ 5000\nwait 250\n", 2);
  assert.deepEqual(
    steps.map((s) => [s.op, s.chip, s.command || s.want || s.ms, s.ms]),
    [
      ["send", 0, "msg hello", undefined],
      ["expect", 1, "From chip 1: hello", 3000],
      ["expect", 1, "/GPIO 4 = 1/", 5000],
      ["wait", undefined, 250, 250],
    ],
  );
  assert.ok(steps[1].re.test("» From chip 1: hello (x)"));
  assert.ok(!steps[1].re.test("From chip 1 hello"), "plain text is matched literally");
  assert.ok(steps[2].re.test("» GPIO 4 = 1"));
  // A short number at the end is part of the text, not a time.
  assert.equal(parseTestScript("1? GPIO 4 = 1", 1)[0].want, "GPIO 4 = 1");
  assert.throws(() => parseTestScript("3> status", 2), /Line 1: there is no chip 3/);
  assert.throws(() => parseTestScript("hello", 1), /Line 1: "hello" is not a step/);
  assert.throws(() => parseTestScript("1? /([/", 1), /Line 1:/);
});

test("running a script: passes, a failure, and a chip that is not connected ends it", async () => {
  const sent = [];
  const out = ["", "» From chip 1: hi"];
  const io = {
    send: async (k, c) => {
      if (k === 2) throw Error("Chip 3 is not connected");
      sent.push([k, c]);
    },
    expect: async (k, re) => {
      const m = re.exec(out[k] || "");
      return m ? out[k] : null;
    },
    sleep: async () => {},
  };
  const seen = [];
  const r = await runTestScript(parseTestScript("1> msg hi\n2? From chip 1: hi\n1? nothing 100\n3> status\n1> never", 3), io, (s, st) => seen.push(st));
  assert.deepEqual(sent, [[0, "msg hi"]]);
  assert.deepEqual(seen, ["sent", "pass", "fail", "fail"]);
  assert.deepEqual(r, { pass: 1, fail: 2 });
});

test("ready-made scripts for example #48: hello and status on both chips, Round trip, messages, wire test", () => {
  const ex = require("../examples/esp32s3-two-chip-mqtt-test.json");
  const p = testPresets(ex.flow);
  const by = Object.fromEntries(p.map((x) => [x.name, x.text]));
  assert.match(by["Hello from every chip"], /^1> hello[\s\S]*2> hello/);
  // The timer's ping goes to chip 2 by MQTT and back: chip 1's Round trip prints.
  assert.equal(by["Debug values arrive (fed by a timer)"], "1? /^Round trip: /m 5000");
  assert.equal(by["Messages between chips (Terminal commands)"], "1> msg mf1to2\n2? mf1to2\n2> msg mf2to1\n1? mf2to1");
  assert.ok(parseTestScript(by["Wire test between chips (GPIO, Debug builds)"], 2).length > 5);
  for (const x of p) parseTestScript(x.text, 2); // every preset parses
});

test("ready-made scripts for example #50: its test command prints one Links line (no timer)", () => {
  const ex = require("../examples/esp32s3-two-chip-all-radios-test.json");
  const presets = testPresets(ex.flow);
  const by = Object.fromEntries(presets.map((x) => [x.name, x.text]));
  // The board waits for "test": nothing is fed by a timer, and "test" is no message.
  assert.equal(by["Debug values arrive (fed by a timer)"], undefined);
  assert.equal(by["Messages between chips (Terminal commands)"], undefined);
  const run = presets.find((x) => x.command === "test");
  assert.deepEqual([run.name, run.text, run.chip, run.line], ['Run "test" on Chip 1 · Pinger', "1> test\n1? /^Links: /m 8000", 0, "Links"]);
  // #48: msg goes straight to a Radio out: a message test, not a command button.
  const ex48 = require("../examples/esp32s3-two-chip-mqtt-test.json");
  assert.ok(!testPresets(ex48.flow).some((x) => x.command));
  // A one-chip flow: no cross-chip scripts.
  const one = testPresets({ nodes: [], edges: [] }).map((x) => x.name);
  assert.deepEqual(one, ["Hello from every chip", "Status of every chip"]);
});

test("command buttons from the firmware's help reply", () => {
  const b = helpButtons("» commands: status | wifi | wifi scan | gpio read <pin> | send <node> <payload> | echo <text> | reboot | io | hello\n");
  assert.deepEqual(b.slice(0, 4), [
    { label: "status", send: "status" },
    { label: "wifi", send: "wifi" },
    { label: "wifi scan", send: "wifi scan" },
    { label: "gpio read <pin>", insert: "gpio read " },
  ]);
  const release = helpButtons("» commands: help | status | hello | io | wifi | reboot | the flow's Terminal commands (release build)");
  assert.deepEqual(release.map((x) => x.label), ["status", "hello", "io", "wifi", "reboot"]);
  assert.ok(topicMatches("mftest/+", "mftest/ping") && topicMatches("#", "a/b") && !topicMatches("a/b", "a/b/c"));
});

test("the page: a 🧪 Test window button, the script loaded, uploads lend the chip's port", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /id="testWindow"/);
  assert.match(html, /<script src="testwindow\.js"><\/script>/);
  const flash = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8").replace(/\r\n/g, "\n");
  // The Test window's port comes before the console's (which may be another chip's).
  assert.ok(flash.indexOf("testWinTakePort(currentChipId())") < flash.indexOf("if (browserSerial.port) {\n    const port = browserSerial.port;"));
  assert.match(flash, /testWinAfterUpload\(chipId, port\)/);
  const serial = fs.readFileSync(path.join(__dirname, "../public/serial.js"), "utf8");
  assert.match(serial, /this\.isHeld\?\.\(port\)/);
});

test("🧪 Test board has no upload; the upload section of Upload & Test: program details folded", () => {
  const panels = fs.readFileSync(path.join(__dirname, "../public/panels.js"), "utf8").replace(/\r\n/g, "\n");
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8");
  // 🧪 Test board: the USB section, the terminal and the tests, without the board's row, its
  // upload and its inputs and outputs; those are in 🧪 Upload & Test, where goUpload goes.
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /id="upload"[^\n]*>🧪 Test board<\/button>/);
  assert.match(panels, /\$\("upload"\)\.onclick = attempt\(async \(\) => \(canTestHere\(\) \? openTestWindow\(\) : goUpload\(\)\)\);/);
  assert.match(panels, /async function goUpload\(\) \{[\s\S]{0,300}pwaReadyCheck\(\)[\s\S]{0,60}\n  if \(!PANE && canTestHere\(\)\) return dockOpen\("test"\);[^\n]*\n  if \(!\(await readyToBuild\("Upload"\)\)\) return;[^\n]*\n  return uploadArea\(false\);/);
  assert.match(js, /el\("div", "test-body test-only"\)/);
  const css = fs.readFileSync(path.join(__dirname, "../public/style.css"), "utf8");
  assert.match(css, /\.test-only \.test-pane > :is\(\.test-pane-head, \.tw-upload, \.io-panel\) \{\s+display: none;/);
  for (const f of ["runcheck", "iopanel"]) assert.match(fs.readFileSync(path.join(__dirname, `../public/${f}.js`), "utf8"), /attempt\(goUpload\)\(\)/);
  const area = /async function uploadArea\(compact = false\) \{[\s\S]*?\n\}\n/.exec(panels)[0];
  // Compact: warnings, the node list, sizes and the code only under Program details.
  assert.match(area, /\(compact \? details : area\)\.append\(warningList\(warnings\)\)/);
  assert.match(area, /\(compact \? details : area\)\.append\(what\)/);
  assert.match(area, /details\.append\(el\("pre", "", source\)\)/);
  assert.match(area, /details\.append\(sizeReport\(r\.size\), resourceReport\(r\.resources\)\)/);
  assert.match(area, /if \(!compact\) autoCloseUpload\(area\)/);
  // The pane's own chip and the flow as it is at the click; its Test pane lends the port.
  assert.match(area, /base\.flow = structuredClone\(chipFlow\(\)\);/);
  assert.match(area, /lent = preLent \|\| \(await testWinTakePort\(chipAt\)\)/);
  // Each upload section shows its own failures.
  assert.match(area, /const showFailure = \(showUploadFailure = /);
  // The chip's upload status in its pane header: uploading, completed or failed;
  // the button stays Upload (the header says when the last one completed).
  assert.match(area, /status\("busy", `⏳ Uploading… \$\{Math\.round\(pct\)\} %`\)/);
  assert.match(area, /ended = true;\n      status\("done", "✓ Upload completed"/);
  assert.match(area, /if \(!ended\) job\.ctl\.signal\.aborted \? status\("warn", "■ Stopped"[^\n]* : status\("fail", "✗ Upload failed"/);
  assert.match(area, /status\("warn", "⚠ Uploaded · board check failed"/);
  assert.doesNotMatch(area, /Upload again"/);
  assert.match(js, /function twUploadStatus\(chipId, kind, text, detail = ""\)/);
  assert.match(js, /uploadArea\(true\)/);
});

test("⧉ Float: the content moves to a window of its own; ports stay in the page; closing it docks", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8");
  const float = /function floatTestWindow\(\) \{[\s\S]*?\n\}/.exec(js)[0];
  assert.match(float, /window\.open\(/);
  assert.match(float, /doc\.body\.replaceChildren\(head, testWin\.body\)/); // moved, not copied
  assert.match(float, /addEventListener\("pagehide", dockTestWindow\)/);
  // The port list opens in the clicked (floated) window; the page's own port is used.
  assert.match(js, /testWin\.win\.navigator\.serial\.requestPort\(\)/);
  assert.match(js, /navigator\.serial\.getPorts\(\)/);
  // Timers run in the shown window (this page may be minimized).
  assert.match(js, /twLater\(look, 50\)/);
});

test("each pane always names its chip's COM port: open, for the upload, or the last one chosen", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const label = /pane\.showComLabel = \(\) => \{[\s\S]*?\n  \};\n/.exec(js)[0];
  assert.match(label, /open \|\| testWin\.ports\.get\(chip\.id\)/);
  assert.match(label, /chip\.id === currentChipId\(\) \? \$\("serialPort"\)\.value : chip\.serialPort/);
  assert.match(label, /COM: not chosen yet/);
  // In the browser the list of ports says it, and an upload goes to the port chosen there.
  assert.match(label, /com\.hidden = webSerialSupported && !server;\n\s+pick\.hidden = !com\.hidden;/);
  assert.match(js, /pane\.chosen && pane\.chosen\.connected !== false\) return pane\.chosen;/);
  // Looked up while the upload uses the port: never opened to try it.
  assert.match(js, /chosen \? undefined : twPortBusy/);
  // No "Upload all chips" button: each chip has its own ↥ Upload.
  assert.doesNotMatch(js, /Upload all/);
});

test("every chip's pane gets its own upload section (green ↥ Upload), built one chip at a time", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const fn = /async function testWinUploads\([^)]*\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  // No pane is left with only a "bring this chip on screen" button.
  assert.doesNotMatch(js, /function twUploadButton/);
  // A newer run takes over; a pane being uploaded keeps its progress; the last result stays.
  assert.match(fn, /if \(run !== twBuilding\) return;/);
  assert.match(fn, /\$\("upload"\)\.disabled\) continue;/);
  assert.match(fn, /querySelector\("\.result-head"\)\?\.cloneNode\(true\)/);
});

test("while one upload runs, the other panes' ↥ Upload are greyed out until it ends", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const fn = /function twSyncUploadButtons\(\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  // Follows the toolbar's Upload button, which every upload path disables while it runs.
  assert.match(js, /new MutationObserver\(twSyncUploadButtons\)\.observe\(document\.getElementById\("upload"\), \{ attributes: true, attributeFilter: \["disabled"\] \}\)/);
  assert.match(fn, /\.tw-upload button\.primary/);
  // Only the buttons it greyed out come back (not one disabled for another reason).
  assert.match(fn, /if \(busy && !b\.disabled\) \{[\s\S]*b\.dataset\.waiting = "1";/);
  assert.match(fn, /else if \(!busy && b\.dataset\.waiting\) \{[\s\S]*b\.disabled = false;/);
  // A section built while an upload runs is greyed out too.
  assert.match(/async function testWinUploads\([^)]*\) \{[\s\S]*?\n\}\n/.exec(js)[0], /twSyncUploadButtons\(\);/);
});

test("an upload finds the pane's COM port once: the alike port that its pane just let go", async () => {
  // Two CH343 DevKits, both panes connected (both busy): not told apart while open.
  const ch343 = { usbVendorId: 0x1a86, usbProductId: 0x55d3 };
  const list = [
    { path: "COM19", vendorId: "1A86", productId: "55D3" },
    { path: "COM23", vendorId: "1A86", productId: "55D3" },
  ];
  assert.equal((await resolveCom(ch343, list, new Set(), async () => true)).com, null);
  // Chip 2's pane let its port go for the upload: COM23 is free, COM19 still open.
  const open = new Set(["COM19"]);
  assert.equal((await resolveCom(ch343, list, new Set(), async (p) => !open.has(p))).com, "COM23");
  // Neither open (the other pane not connected): still not told apart.
  assert.equal((await resolveCom(ch343, list, new Set(), async () => true)).com, null);

  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const fn = /async function testWinComForUpload\(chipId\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  assert.match(fn, /if \(port\.comName\) return \{ com: port\.comName, lent: null \};/);
  assert.ok(fn.indexOf("await testWinTakePort(chipId)") < fn.indexOf("resolveCom("));
  assert.match(fn, /async \(path\) => !\(await twPortBusy\(path\)\)/);
  const panels = fs.readFileSync(path.join(__dirname, "../public/panels.js"), "utf8").replace(/\r\n/g, "\n");
  // Found: used for this upload and remembered for the chip; the port already lent is reused.
  assert.match(panels, /const found = await testWinComForUpload\(chipAt\);/);
  assert.match(panels, /\$\("serialPort"\)\.value = found\.com;/);
  assert.match(panels, /lent = preLent \|\| \(await testWinTakePort\(chipAt\)\)/);
  // Not found: the pane gets its port back, and the message says why.
  assert.match(panels, /testWinAfterUpload\(chipAt, preLent\); \/\/ not found/);
  assert.match(panels, /cannot tell which COM port it is/);
});

test("a pane's Connect button says what its chip is connected to, wherever it was opened", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const fn = /pane\.showConnect = \(\) => \{[\s\S]*?\n  \};\n/.exec(js)[0];
  assert.match(fn, /const on = pane\.live\(\);/);
  assert.match(fn, /on \? `Connected\$\{where \? " " \+ where : ""\}` : "🔌 Connect terminal"/);
  // The terminal bar says connected (with the baud rate), connecting, or why not; the
  // port is always chosen, never the last one by itself (it can be another board's).
  assert.match(js, /`✓ Connected · \$\{usb\} · \$\{baud\} baud/);
  const click = /connect\.onclick = [\s\S]*?\n  \}\);\n/.exec(js)[0];
  assert.match(click, /pane\.connect\(null\)/);
  assert.doesNotMatch(click, /testWin\.ports/);
  // Always there: the terminal is used without an upload.
  assert.doesNotMatch(fn, /connect\.hidden/);
  // Local serial (the server's port) is used by the pane, not greyed out: Connect is off
  // only while a USB upload has the port, and then says "Connected COM…".
  assert.deepEqual(fn.match(/connect\.disabled = [^;]*;/g), ["connect.disabled = !!pane.usbBusy || !!pane.linking;"]);
  assert.match(fn, /if \(pane\.usbBusy\) \{[\s\S]*?connect\.textContent = `Connected\$\{where \? " " \+ where : ""\}`;[\s\S]*?state\.textContent = "uploading…";[\s\S]*?return;/);
  const status = /function twUploadStatus\([\s\S]*?\n\}\n/.exec(js)[0];
  assert.match(status, /p\.usbBusy = kind === "busy" && \(method === "usb" \|\| method === "web"\);/);
  assert.match(status, /p\.showConnect\?\.\(\);/);
  assert.match(js, /if \(pane\.local\(\)\) return api\("serial\/send", \{ text \}\);/);
  // No connection of its own.
  assert.match(js, /pane\.mon = serialLinkFor\(chip\.id\);/);
  assert.doesNotMatch(js, /new BrowserSerialMonitor/);
  assert.match(js, /pane\.showCom = \(\) => \{[\s\S]*?pane\.showConnect\(\);/);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /for \(const p of testWin\.panes\) p\.showConnect\?\.\(\);/);
});

test("▶ Run: ■ Stop is enabled at once, a stuck earlier run gives way within 3 s, and a send cannot hang", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const take = /async function twTakeOverRun\(\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  assert.match(take, /old\.stop = true;/);
  assert.match(take, /while \(testWin\.run === old && Date\.now\(\) - t0 < 3000\) await twSleep\(50\);/);
  assert.match(take, /if \(testWin\.run === old\) testWin\.run = null;/);
  // Both the scripts' ▶ Run and the quick tests: Stop before waiting, each run clears only itself.
  for (const [name, re] of [
    ["script", /run\.onclick = twAttempt\(async \(\) => \{[\s\S]*?\n  \}\);\n/],
    ["quick", /const go = async \(test\) => \{[\s\S]*?\n  \};\n/],
  ]) {
    const fn = re.exec(js)[0];
    assert.ok(fn.indexOf("stop.disabled = false;") < fn.indexOf("await twTakeOverRun()"), name);
    assert.match(fn, /if \(testWin\.run === (state|run)\) testWin\.run = null;/, name);
    assert.doesNotMatch(fn, /while \(testWin\.run\) await/, name);
  }
  assert.doesNotMatch(js, /stop\.onclick = \(\) => testWin\.run && /);
  // A command the port never takes fails after 3 s instead of holding up the queue.
  const send = /pane\.send = \(command\) => \{[\s\S]*?\n  \};\n/.exec(js)[0];
  assert.match(send, /await Promise\.race\(\[\s+pane\.write\(command/);
  assert.match(send, /the board did not take the command within 3 s"\)\), 3000\)/);
});

test("a run stuck on a silent board gives way to the next ▶ Run", async () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const src = /async function twTakeOverRun\(\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  const testWin = { run: { stop: false } }; // never ends by itself
  const twSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const twTakeOverRun = new Function("testWin", "twSleep", `${src}; return twTakeOverRun;`)(testWin, twSleep);
  const old = testWin.run;
  const t0 = Date.now();
  await twTakeOverRun();
  assert.equal(old.stop, true);
  assert.equal(testWin.run, null);
  assert.ok(Date.now() - t0 < 3500);
  // One that stops when asked: taken over at once.
  const quick = { stop: false };
  testWin.run = quick;
  setTimeout(() => quick.stop && (testWin.run = null), 60);
  const t1 = Date.now();
  await twTakeOverRun();
  assert.ok(Date.now() - t1 < 500);
});

test("the GPIO wire quick test says it needs a wire when it fails", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  assert.match(js, /hint: \/\^Wire test\/\.test\(p\.name\)\n\s+\? "needs a wire: chip 1 GPIO 4 to chip 2 GPIO 4, and GND to GND \(Debug builds\)"/);
  assert.match(js, /const why = \(failed\[0\] \|\| "failed"\) \+ \(test\.hint \? ` · \$\{test\.hint\}` : ""\);/);
  // The preset itself still explains the wiring in its first lines.
  const two = testPresets({ chips: [{ id: "c1" }, { id: "c2" }], tabs: [{ id: "t1", chip: "c1" }, { id: "t2", chip: "c2" }], nodes: [], edges: [] });
  const wire = two.find((p) => /^Wire test/.test(p.name));
  assert.match(wire.text, /^# Connect chip 1 GPIO 4 to chip 2 GPIO 4, and GND to GND\./);
});

test("a browser upload takes the chosen port from a pane of another chip (else it cannot be opened)", async () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const src = /async function testWinRelease\(port\) \{[\s\S]*?\n\}\n/.exec(js)[0];
  const said = [];
  const pane = (id, port) => ({ chip: { id }, mon: { port, async disconnect() { this.port = null; } }, say: (t) => said.push([id, t]) });
  const COM24 = {}, COM19 = {};
  const testWin = { panes: [pane("c1", COM19), pane("c2", COM24)] };
  const release = new Function("testWin", `${src}; return testWinRelease;`)(testWin);
  assert.equal(await release(COM24), true);
  assert.equal(testWin.panes[1].mon.port, null, "the pane let it go");
  assert.equal(testWin.panes[0].mon.port, COM19, "other ports stay open");
  assert.match(said[0][1], /port taken by an upload/);
  assert.equal(await release({}), false);
  const flash = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8").replace(/\r\n/g, "\n");
  assert.match(flash, /const port = await navigator\.serial\.requestPort\(\);\n\s+\/\/[^\n]*\n\s+if \(typeof testWinRelease === "function"\) await testWinRelease\(port\);/);
});

test("a COM number that the browser does not tell can be noted once per board", () => {
  const { comNumber } = require("../public/testwindow");
  assert.deepEqual(["COM7", "com 12", " 7 ", "COM", "", null, "COM0", "tty"].map(comNumber), ["COM7", "COM12", "COM7", "", "", "", "", ""]);
  const flash = fs.readFileSync(path.join(__dirname, "../public/webflash.js"), "utf8");
  assert.match(flash, /setComNote\(settings\.deviceId, port\.comName \|\| ""\)/); // each upload notes the port it went to
});

test("⟲ Reboot of the pane restarts its own board, also one on the chip's own USB (no reset line)", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/testwindow.js"), "utf8").replace(/\r\n/g, "\n");
  const reset = /reset\.onclick = twAttempt\([\s\S]*?\n  \}\);/.exec(js)[0];
  assert.match(reset, /pane\.mon\.port\?\.native\) await pane\.send\("reboot"\)/);
  assert.match(reset, /else await pane\.mon\.reset\(\);/);
});
