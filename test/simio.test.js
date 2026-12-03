// I/O "Simulated" on Input pin / Output pin nodes: chosen when programming; the pin's
// value comes from / goes to the PC over the upload port (or the LAN). Debug builds.
const test = require("node:test");
const assert = require("node:assert");
const { build } = require("../lib/flow");

const flowOf = (inIo, outIo) => ({
  name: "sim io",
  nodes: [
    { id: "btn", type: "pin-in", label: "Button", x: 0, y: 0, config: { kind: "button", signal: "level", pin: 4, io: inIo } },
    { id: "led", type: "pin-out", label: "LED", x: 200, y: 0, config: { kind: "led", signal: "on", pin: 2, io: outIo } },
  ],
  edges: [{ from: "btn", to: "led" }],
  parts: [
    { id: "p1", type: "button", name: "Button", pins: { pin: 4 }, config: { pull: "pullup" } },
    { id: "p2", type: "led", name: "LED", pins: { pin: 2 }, config: { active: "high" } },
  ],
});
const s = { board: "esp32", ssid: "net", host: "broker" };

test("a simulated input never reads its pin: it starts idle and takes the PC's value", () => {
  const { source } = build(flowOf("sim", "real"), s);
  assert.match(source, /mfEmu\[4\] = mfEmuIdle\[4\] = 1; \/\/ Button: simulated/); // pull-up idles HIGH
  assert.ok(!/pinMode\(4,/.test(source), "the part is not set up");
  assert.match(source, /int r = mfDigitalRead\(4\);/);
  assert.match(source, /digitalWrite\(2,/, "the real LED is driven");
  // "emu off" keeps a simulated pin simulated.
  assert.match(source, /mfEmu\[p\] = mfEmuIdle\[p\];/);
});

test("a simulated output leaves its pin alone and reports the value to the PC", () => {
  const { source } = build(flowOf("real", "sim"), s);
  assert.ok(!/digitalWrite\(2,/.test(source), "LED pin not driven");
  assert.ok(!/pinMode\(2, OUTPUT\)/.test(source), "LED pin not set up");
  assert.match(source, /\/\/ I\/O Simulated: the pin is not driven; the value goes to the PC/);
  assert.match(source, /mfTrace\(1, value\);/);
  assert.match(source, /pinMode\(4, INPUT_PULLUP\)/, "the real button is read");
});

test("simulated I/O needs a Debug build", () => {
  assert.throws(() => build(flowOf("sim", "real"), { ...s, profile: "release" }), /set to I\/O Simulated, which needs a Debug build/);
  build(flowOf("real", "sim"), { ...s, usbTest: true, network: false }); // a USB test build is a Debug build
  build(flowOf("real", "real"), { ...s, profile: "release" }); // real pins: fine
});

test("USB serial says which pins are REAL and which SIMULATED (start-up and io)", () => {
  const { source } = build(flowOf("sim", "real"), s);
  assert.match(source, /const char MF_IO\[\] = "GPIO 4 Button: SIMULATED \(value from the PC\)\\012GPIO 2 LED: REAL pin";/);
  assert.match(source, /Mode: runs on the board \\302\\267 1 pin node SIMULATED from the PC/);
  assert.match(source, /Serial\.println\(MF_IO\);/);
  assert.match(source, /if \(cmd == "io"\) return String\(MF_IO\);/);
  const release = build(flowOf("real", "real"), { ...s, profile: "release", ota: false }).source;
  assert.match(release, /Mode: runs on the board \\302\\267 all pins REAL/);
  assert.match(release, /if \(cmd == "io"\) return String\(MF_IO\);/);
});

test("the build ID changes with Microflow's firmware code, not only the flow", () => {
  const src = require("node:fs").readFileSync(require.resolve("../lib/flow"), "utf8");
  assert.match(src, /JSON\.stringify\(\[\r?\n {8}GENERATOR,/);
});

test("node reports go to USB serial only once the IDE has spoken", () => {
  const { source } = build(flowOf("real", "real"), s);
  assert.match(source, /void mfTrace\(size_t i, const String& value\) \{\n  if \(!mfEmuLive\) return;/);
  assert.match(source, /mfEmuLive = true;/);
});
