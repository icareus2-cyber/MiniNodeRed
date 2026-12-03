// Inject over the serial port: "inject <variable name> [payload]" (lib/shellfw.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build } = require("../lib/flow");

const flow = (type = "inject", config = { payload: 'say "hi"', interval: 0 }) => ({
  name: "t",
  nodes: [
    { id: "n1", type, name: "INJ2", label: "Go", config },
    { id: "d", type: "debug", name: "LOG", label: "Log", config: {} },
  ],
  edges: [{ from: "n1", to: "d" }],
});
const code = (f, mode) => {
  const r = build(f, { board: "esp32", ssid: "n", host: "broker.local", profile: mode });
  return typeof r === "string" ? r : r.code || r.source || r.sketch;
};

test("Debug build: inject by variable name, with the configured payload unless one is typed", () => {
  const c = code(flow(), "debug");
  assert.match(c, /if \(cmd == "inject"\)/);
  assert.match(c, /name\.equalsIgnoreCase\("INJ2"\) \|\| name == "n1"/);
  assert.ok(c.includes('String v = rest.length() ? rest : String("say \\"hi\\"");'));
  assert.match(c, /inject <name> \[payload\]/);
});

test("no inject command in a Release build or without Inject nodes", () => {
  assert.doesNotMatch(code(flow(), "release"), /cmd == "inject"/);
  assert.doesNotMatch(code(flow("pulse-train", {}), "debug"), /cmd == "inject"|inject <name>/);
});

test("a Terminal node cannot take the word inject", () => {
  assert.throws(() => code(flow("terminal", { command: "inject" }), "debug"), /built-in terminal command/);
});
