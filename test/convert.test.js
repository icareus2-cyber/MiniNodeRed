// Converting flows saved before the peripheral split (step 2d of
// docs/design-step2-peripheral-split.md): each hardware node becomes a part +
// an Input pin / Output pin node, and the firmware stays the same.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { build, validate, upgrade, upgradeForSave, analyze } = require("../lib/flow");
const parts = require("../lib/parts");
const { catalog } = require("../lib/nodes");

const settings = (board) => ({ board, ssid: "n", host: "broker.local", profile: "debug" });
// The build id is a hash of the flow, which differs; the code may not.
const code = (flow, board) =>
  build(structuredClone(flow), settings(board)).source.replace(/\b[0-9a-f]{10}\b/g, "BUILD");
const node = (id, type, config, extra = {}) => ({ id, type, label: `L ${id}`, x: 60, y: 60, config, ...extra });
// Every kind of hardware node, with settings away from the defaults.
const oldFlow = () => ({
  name: "old",
  nodes: [
    node("w", "gpio-watch", { pin: 4, pull: "pulldown", debounce: 20, startup: "level" }),
    node("r", "digital-read", { pin: 5, interval: 250, pull: "none" }),
    node("a", "analog-in", { pin: 34, interval: 500, bits: "10" }),
    node("t", "input-device", { device: "temp", sensor: "ds18b20", pin: 15, unit: "f", decimals: 1, interval: 3000 }),
    node("ht", "input-device", { device: "temp", sensor: "dht11", pin: 16, dhtOut: "temp" }),
    node("hh", "input-device", { device: "temp", sensor: "dht11", pin: 16, dhtOut: "humidity" }),
    node("n", "input-device", { device: "temp", sensor: "ntc", pin: 35, beta: 3435, r0: 5000, series: 4700 }),
    node("v", "input-device", { device: "volt", pin: 32, r1: 30000, r2: 7500, average: 4 }),
    node("gp", "input-device", { device: "gyro", sda: 21, scl: 22, gyroOut: "pitch", interval: 100 }),
    node("d", "digital-write", { pin: 2, active: "low" }),
    node("p", "pwm-write", { pin: 12 }),
    node("u", "pulse", { pin: 13, width: 250, retrigger: "ignore", fromPayload: "yes" }),
    node("s", "output-device", { device: "servo", pin: 14, minUs: 600, maxUs: 2300, start: 0, speed: 30, servoIn: "percent" }),
    node("st", "output-device", { device: "stepper", driver: "uln2003", in1: 25, in2: 26, in3: 27, in4: 33, input: "angleTo", rpm: 10 }),
    node("o1", "output-device", { device: "i2cdisplay", screen: "oled64", sda: 21, scl: 22, line: 0 }),
    node("o2", "output-device", { device: "i2cdisplay", screen: "oled64", sda: 21, scl: 22, line: 1, text: "V {{payload}}" }),
  ],
  edges: [
    ["w", "d"], ["r", "u"], ["a", "p"], ["t", "s"], ["v", "o1"], ["ht", "o2"], ["gp", "st"],
  ].map(([from, to]) => ({ from, to })),
});

// The firmware without the look for I2C parts at start-up, which goes by the parts.
const plain = (flow) => {
  const { globals, setup, status, i2cParts } = require("../lib/i2ccheckfw");
  const found = i2cParts(flow);
  return [globals(found, true), setup(found, false), setup(found, true), status(found)].filter(Boolean).reduce((s, x) => s.split(x).join(""), code(flow, "esp32"));
};

test("every hardware node becomes a part + pin node, and the firmware stays the same", () => {
  const before = validate(oldFlow());
  const r = parts.convert(before);
  assert.equal(r.converted, 16);
  assert.deepEqual(r.unwired, []);
  const after = validate(r.flow);
  assert.ok(after.nodes.every((n) => n.type === "pin-in" || n.type === "pin-out"));
  // DHT temperature + humidity share one part, and so do the screen's two
  // lines: 14 parts for 16 nodes.
  assert.deepEqual(
    after.parts.map((p) => p.type).sort(),
    ["dht", "divider", "ds18b20", "gpio-in", "gpio-in", "gpio-out", "gpio-out", "gpio-out", "i2cdisplay", "mpu6050", "ntc", "potentiometer", "servo", "stepper"],
  );
  // Same ids, names, places and wires.
  assert.deepEqual(after.nodes.map((n) => [n.id, n.name, n.x]), before.nodes.map((n) => [n.id, n.name, n.x]));
  assert.deepEqual(after.edges, before.edges);
  assert.equal(plain(after), code(before, "esp32"));
  // The flow given is left alone.
  assert.equal(before.nodes[0].type, "gpio-watch");
});

test("labels: the old default label becomes Input pin / Output pin, a label of your own stays", () => {
  const f = validate({
    name: "l",
    nodes: [
      { id: "a", type: "gpio-watch", config: { pin: 4 } },
      { id: "b", type: "digital-write", label: "Lamp", config: { pin: 2 } },
    ],
    edges: [{ from: "a", to: "b" }],
  });
  const out = validate(parts.convert(f).flow);
  assert.deepEqual(out.nodes.map((n) => n.label), ["Input pin", "Lamp"]);
  assert.deepEqual(out.parts.map((p) => p.name), ["GPIO input", "Lamp"]);
});

test("opening a flow: the former default labels Read pin / Write pin become Input pin / Output pin", () => {
  const out = upgrade({
    name: "l",
    nodes: [
      { id: "a", type: "pin-in", label: "Read pin", config: { pin: 4, signal: "level", kind: "button" } },
      { id: "b", type: "pin-out", label: "Write pin", config: { pin: 2, signal: "on", kind: "led" } },
      { id: "c", type: "pin-in", label: "Door", config: { pin: 5, signal: "level", kind: "button" } },
    ],
    edges: [],
  });
  assert.deepEqual(out.nodes.map((n) => n.label), ["Input pin", "Output pin", "Door"]);
});

test("old GPIO nodes become GPIO parts and keep their default 50 ms debounce", () => {
  const before = validate({
    name: "g",
    nodes: [
      { id: "a", type: "gpio-watch", label: "Door", config: { pin: 4 } },
      { id: "b", type: "digital-write", label: "Lamp", config: { pin: 2 } },
    ],
    edges: [{ from: "a", to: "b" }],
  });
  const after = validate(parts.convert(before).flow);
  assert.deepEqual(after.parts.map((p) => p.type), ["gpio-in", "gpio-out"]);
  assert.equal(after.parts[0].config.debounce, 50);
  assert.equal(plain(after), code(before, "esp32"));
});

test("two hardware nodes on one pin: the second waits for its wiring (red), nothing is lost", () => {
  const f = validate({
    name: "c",
    nodes: [
      { id: "a", type: "digital-write", config: { pin: 2 } },
      { id: "b", type: "analog-in", config: { pin: 2 } },
    ],
    edges: [],
  });
  const r = parts.convert(f);
  assert.deepEqual(r.unwired, ["b"]);
  const out = validate(r.flow);
  assert.equal(out.parts.length, 1);
  assert.equal(out.nodes[1].type, "pin-in");
  assert.throws(() => build(out, settings("esp32")), /GPIO 2 has no input signal "value"/);
});

test("multi-chip: each chip's hardware becomes that chip's parts", () => {
  const f = validate({
    name: "two",
    chips: [{ id: "c1", name: "A", board: "esp32" }, { id: "c2", name: "B", board: "esp32" }],
    tabs: [{ id: "t1", name: "A", chip: "c1" }, { id: "t2", name: "B", chip: "c2" }],
    nodes: [
      { id: "a", type: "digital-write", tab: "t1", config: { pin: 2 } },
      { id: "b", type: "digital-write", tab: "t2", config: { pin: 2, active: "low" } },
    ],
    edges: [],
  });
  const out = validate(parts.convert(f).flow);
  assert.deepEqual(out.parts.map((p) => [p.chip, p.config.active]), [["c1", "high"], ["c2", "low"]]);
});

test("Oscilloscope, camera and Peripheral nodes have no part yet and stay", () => {
  const f = validate({
    name: "s",
    nodes: [{ id: "a", type: "input-device", config: { device: "scope", pin: 34 } }],
    edges: [],
  });
  assert.equal(parts.convert(f).converted, 0);
  assert.equal(upgradeForSave(structuredClone(f)).nodes[0].type, "input-device");
});

test("opening and saving: upgrade() reports the conversion, saving stores the new format", () => {
  const raw = { name: "o", nodes: [{ id: "a", type: "gpio-watch", config: { pin: 4 } }], edges: [] };
  const opened = upgrade(structuredClone(raw));
  assert.equal(opened.converted, 1);
  assert.equal(opened.nodes[0].type, "pin-in");
  const saved = upgradeForSave(structuredClone(raw));
  assert.equal(saved.converted, undefined);
  assert.equal(saved.nodes[0].type, "pin-in");
  assert.equal(saved.parts[0].type, "gpio-in");
  // A flow in today's format comes back as it is.
  assert.equal(upgrade(structuredClone(saved)).converted, undefined);
});

test("the node library no longer offers hardware nodes; Input pin / Output pin replace them", () => {
  const c = catalog();
  for (const t of ["gpio-watch", "digital-read", "analog-in", "digital-write", "pwm-write", "pulse", "input-device", "output-device", "peripheral"])
    assert.equal(c[t].legacy, true, t);
  assert.equal(c["pin-in"].legacy, false);
  assert.equal(c["pin-out"].legacy, false);
  assert.equal(c["input-device"].toPart, true);
  assert.equal(c.peripheral.toPart, false);
});

test("bundled examples are stored in the new format and build", () => {
  const dir = path.join(__dirname, "..", "examples");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "numbers.json")) {
    const ex = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const f = validate(structuredClone(ex.flow));
    assert.ok(!f.nodes.some(parts.isOldNode), `${file} still has hardware nodes`);
    // On the board it was made for (a plain ESP32, one with a screen or a camera).
    if (f.chips) continue;
    // Linux board examples (Luckfox) are not compiled: they pass the board's check.
    if (ex.flow.board === "luckfox-pico-ultra-w") {
      assert.deepEqual(analyze(structuredClone(f), ex.flow.board).errors, [], `${file} on its Luckfox`);
      continue;
    }
    // Its own board first (e.g. the Waveshare ESP32-S3-ETH's pins exist only there).
    const ok = [ex.flow.board, "esp32", "ttgo-t-display", "freenove-s3cam"].filter(Boolean).some((b) => {
      try {
        return !!build(structuredClone(f), settings(b)).source;
      } catch {
        return false;
      }
    });
    assert.ok(ok, `${file} does not build`);
  }
});
