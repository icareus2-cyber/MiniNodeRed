// C/C++ nodes write their connected output nodes by name: LED = 1; sends 1 to the
// node called LED only (lib/flow.js MF_OUT, lib/nodes.js arduino defs).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("../lib/flow");
const { sends, types } = require("../lib/nodes");

const settings = { board: "esp32", ssid: "n", host: "broker.local" };
const code = (message) => ({
  id: "code",
  type: "arduino",
  label: "Brain",
  config: { vars: "", setup: "", message, loop: "" },
});
const flowOf = (nodes, pairs, extra = {}) => ({
  name: "t",
  nodes,
  edges: pairs.map(([from, to]) => ({ from, to })),
  ...extra,
});
const nodes = (message) => [
  { id: "sw", type: "test-switch", name: "SW1", config: {} },
  code(message),
  { id: "led", type: "debug", name: "LED", config: {} },
  { id: "flap", type: "debug", name: "FLAP", config: {} },
];
const wires = [
  ["sw", "code"],
  ["code", "led"],
  ["code", "flap"],
];
const block = (source) =>
  source.slice(
    source.indexOf("namespace mfArduino1 {"),
    source.indexOf("} // namespace mfArduino1"),
  );

test("each connected output is a variable named like its node", () => {
  const { source } = build(flowOf(nodes("if (SW1) LED = 1; FLAP = 42.5;"), wires), settings);
  assert.match(source, /^struct MfOut \{/m);
  const ns = block(source);
  // One function per output, calling that node only, and the variable for it.
  assert.match(ns, /void mfTo0\(const String& v\) \{(?: mfTrace\(1, v\);)? node2\(v\); \}\nMfOut LED\(mfTo0\);/);
  assert.match(ns, /void mfTo1\(const String& v\) \{(?: mfTrace\(1, v\);)? node3\(v\); \}\nMfOut FLAP\(mfTo1\);/);
  // send(x) still goes to every output.
  assert.match(ns, /void send\(const String& v\) \{(?: mfTrace\(1, v\);)? node2\(v\); node3\(v\); \}/);
  // Declared before the user's code, so the code can use them.
  assert.ok(ns.indexOf("MfOut FLAP") < ns.indexOf('#line 1 "Brain: on message"'));
  // The input stays a typed variable as before.
  assert.match(ns, /^bool SW1 = false;$/m);
});

test("a C/C++ node without outputs gets no output helper", () => {
  const { source } = build(
    flowOf(nodes("send(1);").slice(0, 2), [["sw", "code"]]),
    settings,
  );
  assert.doesNotMatch(source, /struct MfOut/);
  assert.doesNotMatch(block(source), /MfOut /);
});

test("Node-RED language: a named output gets a whole message", () => {
  const { source } = build(
    flowOf(nodes("LED = 1;"), wires, { language: "nodered" }),
    settings,
  );
  assert.match(
    block(source),
    /void mfTo0\(const String& v\) \{ String mfOut = mfMsg::out\(msg, v, "[^"]*"\);(?: mfTrace\(1, v\);)? node2\(mfOut\); \}/,
  );
});

test("PC input emulation reports what a named output sends", () => {
  const { source } = build(flowOf(nodes("LED = 1;"), wires), { ...settings, emulate: true });
  assert.match(block(source), /void mfTo0\(const String& v\) \{ mfTrace\(1, v\); node2\(v\); \}/);
});

test("code that only writes outputs by name counts as sending", () => {
  const c = (message) => ({ vars: "", setup: "", message, loop: "" });
  assert.equal(sends(c("LED = 1;"), ["LED"]), true);
  assert.equal(sends(c("LED=1;"), ["LED"]), true);
  assert.equal(sends(c("if (LED == 1) {}"), ["LED"]), false); // a comparison
  assert.equal(sends(c("// LED = 1;"), ["LED"]), false); // a comment
  assert.equal(sends(c("LEDS = 1;"), ["LED"]), false); // another name
  assert.equal(sends(c("send(1);")), true);
});

test("the PC simulation passes values on when the code writes an output", () => {
  // The simulator gives the C/C++ node its outputs (lib/runtime.js context()).
  const host = types.arduino.host;
  const ctx = () => ({ state: {}, outputs: [{ name: "LED" }, { name: "FLAP" }], warn() {} });
  assert.equal(host("1", code("LED = 1;"), ctx()), "1");
  assert.equal(host("1", code("int x = 1;"), ctx()), undefined);
});
test("a phone page wired into and out of a C/C++ node is its input: declared once, with a warning", () => {
  const { analyze } = require("../lib/flow");
  const flow = {
    name: "Loop",
    nodes: [
      { id: "p", type: "pwa", label: "Phone", x: 0, y: 0, config: {} },
      { id: "a", type: "arduino", label: "Code", x: 0, y: 0, config: {} },
    ],
    edges: [
      { from: "p", to: "a" },
      { from: "a", to: "p" },
    ],
  };
  const src = build(structuredClone(flow), { board: "esp32", ssid: "n", host: "h" }).source;
  assert.match(src, /String PWA1 = "";/);
  assert.doesNotMatch(src, /MfOut PWA1\(/);
  assert.match(src, /void send\(const String& v\) \{[^}]*node0\(v\);/);
  const { warnings } = analyze(structuredClone(flow), "esp32");
  assert.ok(warnings.some((w) => /wired both into and out of it/.test(w)), warnings.join("\n"));
});
test("GPIO output and PWM out with Active level LOW start off (HIGH) at boot", () => {
  for (const type of ["digital-write", "pwm-write"]) {
    const flow = {
      name: "Off",
      nodes: [
        { id: "i", type: "inject", label: "I", x: 0, y: 0, config: { interval: 1000 } },
        { id: "o", type, label: "O", x: 0, y: 0, config: { pin: 5, active: "low" } },
      ],
      edges: [{ from: "i", to: "o" }],
    };
    const src = build(flow, { board: "esp32", ssid: "n", host: "h" }).source;
    assert.match(src, /digitalWrite\(5, HIGH\); pinMode\(5, OUTPUT\); digitalWrite\(5, HIGH\);/, type);
  }
});
