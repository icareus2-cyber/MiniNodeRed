// "At restart: as it was" (lib/keepfw.js): a Relay / GPIO output part can keep its
// on / off state through a firmware update, a reset or a power cut.
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, build, analyze } = require("../lib/flow");
const relay2 = require("../examples/products/esp8266-relay-2ch.json");

const flowWith = (board, keep) => {
  const flow = structuredClone(relay2.flow);
  flow.board = board;
  for (const p of flow.parts) if (keep) p.config.keep = "keep";
  return validate(flow);
};
const source = (board, keep) =>
  build(flowWith(board, keep), { board, ssid: "x", password: "y", deviceId: "relay-test", host: "", port: 1883, mqtt: false }).source;

test("keep: the pin is set back from flash before it becomes an output, and saved when written", () => {
  const src = source("esp8266", true);
  assert.match(src, /#include <EEPROM\.h>/);
  assert.match(src, /const uint8_t MF_KEEP_PINS\[MF_KEEP_N\] = \{5, 4\};/);
  assert.match(src, /const char\* const MF_KEEP_NAMES\[MF_KEEP_N\] = \{"R1", "R2"\};/);
  // Active LOW relay: on is LOW, written before pinMode (no off pulse in between).
  assert.match(src, /\{ bool on = mfKeptOn\(5\); digitalWrite\(5, on \? LOW : HIGH\); pinMode\(5, OUTPUT\);/);
  assert.match(src, /digitalWrite\(5, on \? LOW : HIGH\); mfKeep\(5, on\);/);
  assert.equal(src.match(/mfKeepLoop\(\);/g).length, 1, "called once in loop(), however many outputs keep");
  const setup = src.slice(src.indexOf("void setup() {"));
  assert.ok(setup.indexOf("mfKeptOn(5)") >= 0 && setup.indexOf("mfKeptOn(5)") < setup.indexOf("::mfSetup();"), "C/C++ setup runs after the pins are set back");
  assert.match(src, /relay\[0\] = keptOn\("R1"\);/, "the product's relays start as the pins");
  // One flash write a burst: 1 s after the last change, and only on a change.
  assert.match(src, /millis\(\) - mfKeepAt < 1000/);
  assert.match(src, /if \(i < 0 \|\| mfKeepVal\[i\] == \(on \? 1 : 0\)\) return;/);
});

test("keep on ESP32: Preferences (NVS)", () => {
  const src = source("esp32", true);
  assert.match(src, /#include <Preferences\.h>/);
  assert.match(src, /mfKeepPrefs\.begin\("mfkeep", false\);/);
  assert.doesNotMatch(src, /EEPROM\.begin/);
});

test("without keep: as before (off at boot), keptOn() is false; other boards warn", () => {
  const src = source("esp8266", false);
  assert.match(src, /digitalWrite\(5, HIGH\); pinMode\(5, OUTPUT\); digitalWrite\(5, HIGH\);/);
  assert.doesNotMatch(src, /#include <EEPROM|mfKeep/);
  assert.match(src, /bool keptOn\(const char\* name\) \{ \(void\)name; return false; \}/, "the product's C/C++ still builds");
  const pico = source("pico", true);
  assert.doesNotMatch(pico, /mfKeep/);
  assert.match(analyze(flowWith("pico", true), "pico").warnings.join(" "), /R1, R2: "At restart: as it was" works on ESP32 and ESP8266/);
  assert.deepEqual(analyze(flowWith("esp8266", true), "esp8266").warnings.filter((w) => /At restart/.test(w)), []);
});
