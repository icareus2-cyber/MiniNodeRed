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

// The relay products: boxes wired straight to the relays, no C/C++. A command or an
// on-screen switch moves its own relay only (active LOW: on = 0 V), and a word that is
// not on or off moves none.
for (const n of [1, 2, 4, 8]) {
  test(`ESP8266 + ${n}-channel relay module: each command switches its own relay`, () => {
    const { FlowRuntime } = require("../lib/runtime");
    const p = products.find((x) => x.name === `esp8266-relay-${n}ch`);
    assert.deepEqual([...new Set(p.flow.nodes.map((x) => x.type))].filter((x) => !["terminal", "test-switch", "pin-out"].includes(x)), []);
    const gpio = p.flow.parts.map((x) => x.pins.pin);
    const flow = validate(structuredClone(p.flow));
    assert.deepEqual(flow.nodes.map((x) => x.y), p.flow.nodes.map((x) => x.y), "fits the canvas");
    const rt = new FlowRuntime(() => {});
    rt.start({ flow, deviceId: "sim", offline: true });
    try {
      const levels = () => gpio.map((g) => rt.readPin(g));
      const only = (i, on) => gpio.map((_, k) => (k === i && on ? 0 : 1));
      assert.deepEqual(levels(), only(0, false), "all off at the start, as on the board");
      gpio.forEach((_, i) => {
        const word = n === 1 ? "relay" : `relay${i + 1}`;
        const run = (what) => (rt.terminal(`${word} ${what}`), levels());
        assert.deepEqual(run("off"), only(i, false));
        assert.deepEqual(run("maybe"), only(i, false), "an unknown word never switches it on");
        assert.deepEqual(run("ON"), only(i, true));
        assert.deepEqual(run("offf"), only(i, true), "nor off");
        assert.deepEqual(run("0"), only(i, false));
        if (!p.flow.nodes.some((x) => x.type === "test-switch")) return;
        rt.run(`sw${i + 1}`, "1");
        assert.deepEqual(levels(), only(i, true), "its switch");
        rt.run(`sw${i + 1}`, "0");
        assert.deepEqual(levels(), only(i, false));
      });
    } finally {
      rt.stop();
    }
  });
}
test("only a Relay is strict: an LED or GPIO output still takes any text as on", () => {
  const { build } = require("../lib/flow");
  const src = (type) =>
    build(
      { board: "esp8266", parts: [{ id: "p", type, name: "X", pins: { pin: 5 }, config: {} }], nodes: [{ id: "i", type: "terminal", config: { command: "x" } }, { id: "o", type: "pin-out", config: { pin: 5, signal: "on" } }], edges: [{ from: "i", to: "o" }] },
      { board: "esp8266", profile: "release", network: false },
    ).source;
  assert.match(src("relay"), /\{ bool on; if \(mfOnOff\(value, on\)\) digitalWrite\(5, on \? HIGH : LOW\); \}/);
  for (const type of ["led", "gpio-out"]) assert.match(src(type), /digitalWrite\(5, mfOff\(value\) \? LOW : HIGH\);/);
});

// Freenove ESP32-S3 WROOM CAM · 4 inputs, 4 outputs, camera: the terminal sets the
// outputs, the inputs read closed on 0 V, the page's state follows, and the camera
// only takes a picture when asked (io snap, or the page's POST api/snap).
test("Freenove S3 CAM · 4 in, 4 out: outputs, inputs and pictures on request", async () => {
  const { FlowRuntime } = require("../lib/runtime");
  const p = products.find((x) => x.name === "freenove-s3cam-4in-4out");
  assert.ok(p);
  assert.equal(p.flow.board, "freenove-s3cam");
  const outs = p.flow.parts.filter((x) => x.type === "gpio-out").map((x) => x.pins.pin);
  assert.deepEqual(outs, [14, 21, 41, 42]);
  assert.equal(p.flow.nodes.find((n) => n.type === "camera").config.live, "off", "still pictures only: no live video page");
  const said = [];
  const rt = new FlowRuntime((kind, _m, extra) => kind === "debug" && said.push(String(extra?.payload)));
  rt.start({ flow: validate(structuredClone(p.flow)), deviceId: "sim", offline: true });
  try {
    const levels = () => outs.map((g) => rt.readPin(g));
    const state = () => JSON.parse(rt.webAll()).io;
    rt.terminal("io out 2 on");
    assert.deepEqual(levels(), [0, 1, 0, 0]);
    rt.terminal("io out all on");
    rt.terminal("io out 1 toggle");
    assert.deepEqual(levels(), [0, 1, 1, 1]);
    rt.terminal("io out 5 on");
    assert.deepEqual(levels(), [0, 1, 1, 1], "an output it doesn't have: nothing changes");
    rt.run("i3", "0"); // contact closed: 0 V
    rt.run("i1", "1");
    const s = state();
    assert.deepEqual(s.in, [0, 0, 1, 0]);
    assert.deepEqual(s.out, [0, 1, 1, 1]);
    rt.terminal("io snap");
    assert.match(said.join("\n"), /Picture 1 taken/);
    // The page: POST api/snap 0 then 1 is one picture.
    await rt.webPost("snap", "0");
    await rt.webPost("snap", "1");
    assert.equal(state().shots, 2);
  } finally {
    rt.stop();
  }
});
