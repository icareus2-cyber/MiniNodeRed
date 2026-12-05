// Products (examples/products/*.json): a board with its parts wired and a starter flow.
// The PRODUCTS tab opens one as a new flow; the Device panel's Product sets its board.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { analyze, validate, upgrade } = require("../lib/flow");
const { boards } = require("../lib/boards");
const { catalog } = require("../lib/nodes");

const dir = path.join(__dirname, "../examples/products");
const products = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({ name: f.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));

test("every product has a title, wiring, a board, parts and a flow that fits its board", () => {
  assert.ok(products.length > 0);
  const c = catalog();
  for (const p of products) {
    assert.ok(p.title && p.description, `${p.name}: title and description`);
    assert.ok(Array.isArray(p.wiring) && p.wiring.length, `${p.name}: wiring steps`);
    assert.ok(boards[p.flow.board], `${p.name}: saved with a known board`);
    assert.ok(p.flow.parts?.length, `${p.name}: the circuit's parts`);
    assert.deepEqual(upgrade(p.flow).nodes.filter((n) => c[n.type].legacy).map((n) => n.type), [], p.name);
    assert.deepEqual(analyze(validate(structuredClone(p.flow)), p.flow.board).errors, [], p.name);
  }
});

test("a flow keeps the product it was made for; a multi-chip flow keeps it per chip", () => {
  const one = validate({ name: "x", board: "esp8266", product: "esp8266-relay-2ch", nodes: [], edges: [] });
  assert.equal(one.product, "esp8266-relay-2ch");
  assert.equal(validate({ name: "x", board: "esp8266", product: "../x", nodes: [], edges: [] }).product, undefined);
  assert.equal(validate({ name: "x", product: "esp8266-relay-2ch", nodes: [], edges: [] }).product, undefined, "no board, no product");
  const two = validate({
    name: "x",
    nodes: [],
    edges: [],
    chips: [
      { id: "a", name: "A", board: "esp8266", product: "esp8266-relay-1ch" },
      { id: "b", name: "B", board: "esp32", product: 5 },
    ],
  });
  assert.equal(two.chips[0].product, "esp8266-relay-1ch");
  assert.equal(two.chips[1].product, undefined);
});

// The relay products: the terminal and the on-screen switches set exactly the relays
// asked for (active LOW: on = 0 V), a wrong command changes none, and the report text
// never reaches the relay pins (send() would: any text is "on").
for (const n of [1, 2, 4, 8]) {
  test(`ESP8266 + ${n}-channel relay module: commands switch the right relays`, async () => {
    const { FlowRuntime } = require("../lib/runtime");
    const p = products.find((x) => x.name === `esp8266-relay-${n}ch`);
    assert.ok(p, `esp8266-relay-${n}ch`);
    const gpio = p.flow.parts.map((x) => x.pins.pin);
    const reports = [];
    const rt = new FlowRuntime((kind, _m, extra) => kind === "debug" && reports.push(extra?.payload));
    rt.start({ flow: validate(structuredClone(p.flow)), deviceId: "sim", offline: true });
    try {
      // 1 = off (HIGH on an active LOW module), 0 = on.
      const levels = () => gpio.map((g) => rt.readPin(g));
      const off = gpio.map(() => 1);
      const run = (line) => (rt.terminal(line), levels());
      assert.deepEqual(run("relay all off"), off);
      assert.deepEqual(run("relay 1 on"), [0, ...off.slice(1)]);
      assert.deepEqual(run(`relay ${n + 1} on`), [0, ...off.slice(1)], "a relay the module lacks: nothing changes");
      assert.deepEqual(run("relay 1 maybe"), [0, ...off.slice(1)], "an unknown action: nothing changes");
      assert.deepEqual(run("relay 1 toggle"), off);
      if (n > 1) {
        assert.deepEqual(run("relay all on"), gpio.map(() => 0));
        assert.deepEqual(run(`relay ${n} off`), [...gpio.slice(1).map(() => 0), 1]);
        rt.run("sw1", "0");
        assert.deepEqual(levels(), [1, ...gpio.slice(2).map(() => 0), 1], "Switch 1 off");
      }
      assert.match(reports.at(-1), /^relays: 1 /);
    } finally {
      rt.stop();
    }
  });
}
