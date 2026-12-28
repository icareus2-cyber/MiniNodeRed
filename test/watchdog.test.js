// Watchdog: the board restarts itself when the program hangs (lib/watchdogfw.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate } = require("../lib/flow");
const { progOf } = require("../lib/progfw");
const flow = (more = {}) => validate({ name: "w", nodes: [{ id: "a", type: "mqtt-in", label: "A", x: 0, y: 0, config: { topic: "t" } }, { id: "b", type: "terminal-out", label: "B", x: 200, y: 0, config: {} }], edges: [{ from: "a", to: "b" }], ...more });
const source = (f, board = "esp32", s = {}) => build(f, { board, ssid: "n", password: "p", host: "b", ...s }).source;

test("its time is kept within limits, and it is part of the program", () => {
  assert.equal(flow({ watchdog: 10 }).watchdog, 10);
  assert.equal(flow({ watchdog: 1 }).watchdog, 5);
  assert.equal(flow({ watchdog: 1e9 }).watchdog, 600);
  for (const bad of [0, -3, "x", null]) assert.ok(!("watchdog" in flow({ watchdog: bad })));
  assert.notEqual(progOf(flow({ watchdog: 10 })).hash, progOf(flow()).hash);
});
test("on an ESP32 it starts at the end of setup(), and waits for the broker", () => {
  const s = source(flow({ watchdog: 12 }));
  assert.match(s, /c\.timeout_ms = 12000;/);
  assert.match(s, /mfWatchdogBegin\(\);\n\}/);
  assert.match(s, /MfNoWatch noWatch;[^\n]*\n    bool linked = mqtt\.connect/);
  assert.match(s, /String mfCommand\(String line\) \{\n  MfNoWatch noWatch;/);
  assert.doesNotMatch(source(flow()), /mfWatchdog|MfNoWatch/);
  assert.doesNotMatch(source(flow({ watchdog: 12 }), "esp8266"), /mfWatchdog|MfNoWatch/);
});
