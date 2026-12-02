// The palette's RADIO group: Radio in, Radio out, then Bluetooth (BLE in, BLE out),
// together in one place (public/app.js buildPalette), and the nodes' group says RADIO.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { catalog } = require("../lib/nodes");

test("RADIO group: Radio in, Radio out, BLE in, BLE out, one block where Radio in was", () => {
  const c = catalog();
  for (const t of ["mqtt-in", "mqtt-out", "ble-in", "ble-out"]) assert.equal(c[t].group, "RADIO", t);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8").replace(/\r\n/g, "\n");
  const radio = /const PALETTE_RADIO = (\[[^\]]*\]);/.exec(app)[1];
  const code = /  const offered = [\s\S]*?if \(at >= 0\) entries\.splice\(at, 0, \.\.\.radio\);\n/.exec(app)[0];
  // Run the palette's ordering on the real catalog.
  const order = new Function("catalog", "PALETTE_PRESETS", `const PALETTE_RADIO = ${radio};\n${code}\nreturn entries;`)(c, {});
  const shown = order.filter(([type]) => type !== "custom").map(([type, d]) => [type, d.group]);
  // The groups as the palette shows them (a label each time the group changes).
  const labels = shown.map(([, g]) => g).filter((g, i, all) => g !== all[i - 1]);
  assert.equal(labels.filter((g) => g === "RADIO").length, 1, labels.join(" "));
  const block = shown.filter(([, g]) => g === "RADIO").map(([t]) => t);
  assert.deepEqual(block, ["mqtt-in", "mqtt-out", "ble-in", "ble-out"]);
  // Right after Inject, where Radio in used to be.
  const types = shown.map(([t]) => t);
  assert.equal(types[types.indexOf("mqtt-in") - 1], "inject");
  // Nothing else is lost or doubled.
  const all = Object.entries(c).filter(([t, d]) => !d.legacy && t !== "custom").map(([t]) => t);
  assert.deepEqual([...types].filter((t) => all.includes(t)).sort(), [...all].sort());
});
