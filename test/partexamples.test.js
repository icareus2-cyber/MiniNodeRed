// Peripheral examples (step 3): board designs in examples/parts/*.json, only
// parts, added to the board in the Peripheral devices pane.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const parts = require("../lib/parts");
const { checkPin } = require("../lib/boards");

const dir = path.join(__dirname, "..", "examples", "parts");
const designs = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))]);

test("there are board designs, each with a title, a description and parts", () => {
  assert.ok(designs.length >= 8);
  for (const [f, e] of designs) {
    assert.ok(e.title && e.description, f);
    assert.ok(Array.isArray(e.parts) && e.parts.length, f);
    assert.equal(e.nodes, undefined, `${f}: a design has parts only, no program`);
  }
});

test("every design is valid: known parts, settings and no pin used twice", () => {
  for (const [f, e] of designs) {
    const flow = { parts: e.parts.map((p, i) => ({ id: `p${i}`, ...structuredClone(p) })) };
    assert.doesNotThrow(() => parts.validateParts(flow, new Set()), f);
    // The settings given are real settings (not dropped by validation).
    flow.parts.forEach((p, i) => {
      for (const key of Object.keys(e.parts[i].config || {})) assert.ok(key in p.config, `${f}: ${key}`);
    });
  }
});

test("every design fits an ESP32 DevKit on the pins it names", () => {
  for (const [f, e] of designs)
    for (const p of e.parts) {
      const full = { ...p, config: { ...p.config } };
      parts.validateParts({ parts: [{ id: "x", ...full }] }, new Set());
      for (const x of parts.pinsOfPart({ ...full, pins: { ...Object.fromEntries(parts.PART_TYPES[p.type].pins.map((d) => [d.key, d.default])), ...p.pins }, config: { ...Object.fromEntries(parts.PART_TYPES[p.type].fields.map((d) => [d.key, d.default])), ...p.config } }))
        assert.deepEqual(checkPin("esp32", x.pin, x.use, p.name).errors, [], `${f}: ${p.name}`);
    }
});
