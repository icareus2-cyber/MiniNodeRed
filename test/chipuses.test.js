// MQTT, ESP-NOW, Bluetooth … ticked on the CPU (public/chipuses.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { CHIP_USES, chipUseOf, chipUsesOf } = require("../public/chipuses");
const { catalog } = require("../lib/nodes");
const { validate } = require("../lib/flow");
const { publicBoards } = require("../lib/boards");
const { undoDiff } = require("../public/undo");
const { progOf } = require("../lib/progfw");

test("each tick has boxes the catalog knows, and a need some board has", () => {
  const types = catalog();
  const features = new Set(publicBoards().flatMap((b) => b.features));
  for (const u of CHIP_USES) {
    assert.ok(u.part || features.has(u.needs), u.id);
    assert.match(u.says, /\.\)?$/);
    for (const [dir, label, type, protocol] of u.boxes) {
      assert.ok(types[type] && !types[type].legacy, type);
      assert.ok(["in", "out", ""].includes(dir) && label);
      assert.equal(chipUseOf({ type, config: protocol ? { protocol } : {} }), u, label);
    }
  }
});

test("a program with such boxes shows the tick; pins and phones do not", () => {
  const n = (type, config = {}) => ({ type, config });
  assert.deepEqual(chipUsesOf({ nodes: [n("mqtt-in"), n("mqtt-out", { protocol: "espnow" }), n("mqtt-in", { protocol: "i2c" }), n("pin-in"), n("ble-phone"), n("pwa")] }), ["mqtt", "espnow", "i2c"]);
  assert.ok(CHIP_USES.find((u) => u.id === "i2c").part, "a part of the board, not a tick");
  assert.deepEqual(chipUsesOf({ uses: ["web"], nodes: [] }), ["web"]);
});

test("the ticks are saved with the project, and are not part of the program itself", () => {
  const flow = () => ({ name: "t", nodes: [{ id: "a", type: "inject", config: {} }], edges: [] });
  const v = validate({ ...flow(), uses: ["mqtt", "mqtt", "<b>", 5, "web"] });
  assert.deepEqual(v.uses, ["mqtt", "web"]);
  assert.equal(progOf(v).hash, progOf(validate(flow())).hash);
  assert.ok(!("uses" in validate({ ...flow(), uses: "mqtt" })));
  assert.equal(undoDiff({ uses: ["mqtt"] }, {}).what, "change what the chip uses");
});

test("the Terminal is one part with a way in and a way out", () => {
  const { TERMINAL } = require("../public/chipuses");
  const { build } = require("../lib/flow");
  assert.deepEqual(TERMINAL.boxes.map(([dir, , type]) => [dir, type]), [["in", "terminal"], ["out", "terminal-out"]]);
  assert.equal(chipUseOf({ type: "terminal", config: { command: "say" } }), TERMINAL);
  const flow = {
    name: "t",
    nodes: [
      { id: "in", type: "terminal", label: "Terminal", x: 0, y: 0, config: { command: "say" } },
      { id: "out", type: "terminal-out", label: "Terminal out", x: 200, y: 0, config: {} },
    ],
    edges: [{ from: "in", to: "out" }],
  };
  // Shown in the finished program too, where Debug prints nothing.
  for (const profile of ["debug", "release"]) {
    const fw = build(validate(structuredClone(flow)), { board: "esp32", ssid: "n", password: "p", host: "b", profile });
    assert.match(fw.source, /Serial\.println\(value\);/, profile);
    assert.match(fw.source, /cmd == "say"/, profile);
  }
  assert.throws(() => validate({ ...structuredClone(flow), edges: [{ from: "out", to: "in" }] }));
});
