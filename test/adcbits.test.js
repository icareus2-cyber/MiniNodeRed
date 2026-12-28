// Analog sample → Resolution: the reading is shifted from the board's ADC bits
// (ESP8266 10, ESP32 12) to the chosen 8, 10 or 12 bits.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, validate } = require("../lib/flow");

const flowWith = (bits) => ({
  name: "adc",
  nodes: [
    {
      id: "a",
      type: "analog-in",
      config: { pin: 34, interval: 500, ...(bits ? { bits } : {}) },
    },
    { id: "d", type: "debug", config: {} },
  ],
  edges: [{ from: "a", to: "d" }],
});
const source = (bits, board = "esp32") =>
  build(flowWith(bits), {
    board,
    ssid: "n",
    host: "h",
    profile: "release",
    ota: false,
  }).source;

test("default resolution reads the ADC as is", () => {
  assert.equal(validate(flowWith()).nodes[0].config.bits, "native");
  assert.match(source(), /String\(analogRead\(34\)\)/);
});
test("ESP32: 8 and 10 bits shift the 12-bit reading down", () => {
  assert.match(source("8"), /String\(\(\(int\)\(analogRead\(34\)\) >> 4\)\)/);
  assert.match(source("10"), /String\(\(\(int\)\(analogRead\(34\)\) >> 2\)\)/);
  assert.match(source("12"), /String\(analogRead\(34\)\)/);
});
test("ESP8266: 12 bits scale the 10-bit reading up", () => {
  const f = flowWith("12");
  f.nodes[0].config.pin = 17;
  const s = build(f, {
    board: "esp8266",
    ssid: "n",
    host: "h",
    profile: "release",
    ota: false,
  }).source;
  assert.match(s, /\(\(int\)\(analogRead\(17\)\) << 2\)/);
});
test("other resolutions are refused", () => {
  assert.throws(() => validate(flowWith("16")), /valid resolution/);
});
test("a knob that sends only when it changes: quiet while it stands still, ends reached", async (t) => {
  const { execFileSync, spawnSync } = require("node:child_process");
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const f = flowWith("8");
  f.nodes[0].config.send = "change";
  f.nodes[0].config.interval = 50;
  const src = build(f, { board: "esp32", ssid: "n", host: "h", profile: "release", ota: false }).source;
  const line = src.split("\n").find((l) => l.includes("static int last0"));
  assert.ok(line, "its own loop line");
  assert.doesNotMatch(source("8"), /static int last0/, "saved without the setting: as before");
  // Simulator: once, then only the new value.
  const { FlowRuntime } = require("../lib/runtime");
  const got = [];
  const rt = new FlowRuntime(() => {});
  rt.run = (id, v) => id === f.nodes[0].id && got.push(v);
  let pin = 7;
  rt.readPin = () => pin;
  rt.startSimulation({ nodes: [f.nodes[0]], edges: [] });
  await new Promise((r) => setTimeout(r, 180));
  pin = 9;
  await new Promise((r) => setTimeout(r, 180));
  rt.timers.forEach(clearInterval);
  assert.deepEqual(got, ["7", "9"]);
  if (spawnSync("g++", ["--version"]).error) return t.diagnostic("g++ not found: the C++ was not run");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "knob-"));
  fs.writeFileSync(path.join(dir, "k.cpp"), `#include <cstdio>
#include <cstdlib>
#include <string>
using namespace std; typedef string S; unsigned long now = 0; int reads[] = {1000, 1010, 990, 1005, 1100, 1110, 4080, 4095, 4095, 10, 0, 3, 0}; int k = 0;
unsigned long millis() { return now; } int analogRead(int) { return reads[k]; } S String(int v) { return to_string(v); } void node0(S v) { printf("%s ", v.c_str()); }
void loop() { ${line} }
int main() { for (k = 0; k < 13; k++) { now += 60; loop(); } }`);
  execFileSync("g++", ["-o", path.join(dir, "k"), path.join(dir, "k.cpp")]);
  assert.equal(execFileSync(path.join(dir, "k")).toString().trim(), "62 68 255 0");
});
