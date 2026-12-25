// What a box does, in plain words (public/nodesays.js), held against what it really does.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SAYS, saysOf } = require("../public/nodesays");
const { catalog, types } = require("../lib/nodes");
const { partCatalog } = require("../lib/parts");

const defaults = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.default]));
test("every box that can be added says something, whatever its settings", () => {
  for (const [type, d] of Object.entries(catalog())) {
    if (d.legacy || type === "custom") continue;
    assert.ok(SAYS[type], type);
    if (type.startsWith("pin-")) continue;
    const config = defaults(d.fields);
    const variants = [config, ...d.fields.filter((f) => f.options).flatMap((f) => Object.keys(f.options).map((v) => ({ ...config, [f.key]: v })))];
    for (const c of variants)
      for (const from of [[], ["A"], ["A", "B"], ["A", "B", "C"]]) {
        const t = saysOf({ type, config: c }, { from });
        assert.match(t, /^[A-Z].*[.!?…]$/s, `${type} ${JSON.stringify(c).slice(0, 80)}: ${t}`);
        assert.doesNotMatch(t, /undefined|NaN|null|\[object/, `${type}: ${t}`);
      }
  }
});

test("every signal of every part has its sentence", () => {
  const cat = catalog();
  for (const [type, d] of Object.entries(partCatalog()))
    for (const sig of d.signals) {
      const node = "pin-" + sig.dir;
      const part = { type, name: "Thing", config: defaults(d.fields) };
      for (const mode of sig.dir === "in" ? ["change", "interval"] : ["level", "pulse"]) {
        const t = saysOf({ type: node, config: { ...defaults(cat[node].fields), mode } }, { part, sig });
        assert.match(t, /^[A-Z].{10,}\.$/s, `${type} ${sig.key}: ${t}`);
        assert.doesNotMatch(t, /undefined|NaN|null/, t);
      }
    }
  assert.match(saysOf({ type: "pin-out", config: {} }), /No part/);
});

test("LED and Relay: on, off, and any other text, as the box itself behaves", () => {
  const drive = (strict, values) => {
    let pin = 0;
    const n = { config: { pin: 2, active: "high", ...(strict ? { strict: true } : {}) } };
    return values.map((v) => (types["digital-write"].host(v, n, { writePin: (_, x) => (pin = x) }), pin));
  };
  const on = { key: "on", dir: "out" };
  const led = saysOf({ type: "pin-out", config: { mode: "level" } }, { part: { type: "led", name: "LED" }, sig: on });
  assert.equal(led, "LED lights up when it gets 1 or any text. It stays on until it gets 0 or off.");
  assert.deepEqual(drive(false, ["1", "0", "on", "off", "hello", "0"]), [1, 0, 1, 0, 1, 0]);
  const relay = saysOf({ type: "pin-out", config: { mode: "level" } }, { part: { type: "relay", name: "Pump" }, sig: on });
  assert.equal(relay, "Pump goes on when it gets 1 or on, and off when it gets 0 or off. Any other text changes nothing.");
  assert.deepEqual(drive(true, ["1", "hello", "0", "hello"]), [1, 1, 0, 0]);
});

test("Compare and Threshold let through or stop, as they say", () => {
  const pass = (type, config, v) => types[type].host(v, { config }, { state: {} });
  assert.match(saysOf({ type: "compare", config: { op: "eq", value: "hello" } }), /^Lets the value through when it is the same as “hello”\. Any other stops here/);
  assert.equal(pass("compare", { op: "eq", value: "hello" }, "hello"), "hello");
  assert.equal(pass("compare", { op: "eq", value: "hello" }, "bye"), undefined);
  assert.equal(pass("threshold", { value: 25, refresh: 0 }, "25"), "25");
  assert.equal(pass("threshold", { value: 25, refresh: 0 }, "24"), undefined);
});
