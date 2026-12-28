// delay() in a C/C++ node keeps only that node waiting on an ESP32 (lib/delayfw.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate, analyze } = require("../lib/flow");
const flow = (config, language = "arduino") =>
  validate({
    name: "d", language,
    nodes: [
      { id: "a", type: "inject", label: "A", name: "INA", x: 0, y: 0, config: { payload: "1", interval: 700 } },
      { id: "c", type: "arduino", label: "Slow", x: 200, y: 0, config: { vars: "", setup: "", loop: "", error: "", ...config } },
      { id: "e", type: "terminal-out", label: "T", x: 400, y: 0, config: {} },
    ],
    edges: [{ from: "a", to: "c" }, { from: "c", to: "e" }],
  });
const source = (f, board) => build(f, { board, ssid: "n", password: "p", host: "b" }).source;
const slow = { message: "send(1); delay(1000); send(0);" };

test("a node with delay() has a task of its own, on an ESP32 only", () => {
  for (const language of ["arduino", "nodered"]) {
    const s = source(flow(slow, language), "esp32");
    assert.match(s, /void loop\(\) \{\n  mfWait::others\(\);/);
    assert.match(s, /mfSetup\(\); mfWait::begin\(mfArduino1::mfNode\);/);
    assert.match(s, /void mfFrom0\(const String& v\) \{ ::mfWait::put\(mfNode, 0, v\); \}/);
  }
  assert.doesNotMatch(source(flow(slow), "esp8266"), /mfWait/);
  // Without it (also in a comment, a text or as a timer's name) nothing changes.
  assert.doesNotMatch(source(flow({ message: '// delay(5)\nstartTimer("delay", 5); send("delay(1)");' }), "esp32"), /mfWait/);
});
test("the advice about delay() is for the other chips", () => {
  assert.doesNotMatch(analyze(flow(slow), "esp32").warnings.join(), /delay\(\) pauses/);
  assert.match(analyze(flow(slow), "esp8266").warnings.join(), /delay\(\) pauses the whole board/);
});
