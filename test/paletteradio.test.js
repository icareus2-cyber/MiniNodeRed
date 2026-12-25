// The palette's RADIO group: MQTT, ESP-NOW, Bluetooth, I2C and Local MQTT, in and out,
// together in one place (public/app.js buildPalette), and the nodes' group says RADIO.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { catalog } = require("../lib/nodes");
const { radioEntries, radioTitle, nodeTitle, radioVariable, RADIO_VARIABLE } = require("../public/radiokinds");

test("RADIO group: an entry for each way of sending, one block after Inject", () => {
  const c = catalog();
  for (const t of ["mqtt-in", "mqtt-out", "ble-in", "ble-out", "ble-phone"]) assert.equal(c[t].group, "RADIO", t);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8").replace(/\r\n/g, "\n");
  const radio = /const PALETTE_RADIO = (\[[^\]]*\]);/.exec(app)[1];
  const fromParts = /const PALETTE_FROM_PARTS = (\[[^\]]*\]);/.exec(app)[1];
  const code = /  const offered = [\s\S]*?if \(at >= 0\) entries\.splice\(at, 0, \.\.\.radio\);\n/.exec(app)[0];
  // Run the palette's ordering on the real catalog.
  const order = new Function("catalog", "PALETTE_PRESETS", "radioEntries", "isRadioType", `const PALETTE_RADIO = ${radio}, PALETTE_FROM_PARTS = ${fromParts};\n${code}\nreturn entries;`)(c, {}, radioEntries, (t) => /^mqtt-/.test(t));
  const shown = order.filter(([type]) => type !== "custom").map(([type, d]) => [type, d.group]);
  // The groups as the palette shows them (a label each time the group changes).
  const labels = shown.map(([, g]) => g).filter((g, i, all) => g !== all[i - 1]);
  assert.equal(labels.filter((g) => g === "RADIO").length, 1, labels.join(" "));
  const block = order.filter(([, d]) => d.group === "RADIO").map(([, d]) => d.label);
  assert.deepEqual(block, ["MQTT in", "MQTT out", "ESP-NOW in", "ESP-NOW out", "BLE in", "BLE out", "BLE phone", "I2C in", "I2C out", "Local MQTT in", "Local MQTT out"]);
  // Right after Inject, where Radio in used to be.
  const types = shown.map(([t]) => t);
  assert.equal(types[types.indexOf("mqtt-in") - 1], "inject");
  // The pin nodes come from the parts, not from the library.
  assert.ok(!types.includes("pin-in") && !types.includes("pin-out"));
  // C/C++ replaces these, except on Linux boards, which cannot run it.
  const hides = /const PALETTE_TO_CODE = [\s\S]*?\?\.linux\);\n/.exec(app)[0];
  for (const linux of [false, true]) {
    const hidden = new Function("boards", "$", `const PALETTE_FROM_PARTS = ${fromParts};\n${hides}\nreturn paletteHides;`)([{ id: "b", linux }], () => ({ value: "b" }));
    assert.deepEqual(types.filter(hidden), linux ? [] : ["threshold", "compare", "logic"]);
  }
  // Nothing else is lost or doubled.
  const all = Object.entries(c).filter(([t, d]) => !d.legacy && !["custom", "pin-in", "pin-out"].includes(t)).map(([t]) => t);
  assert.deepEqual([...new Set(types)].filter((t) => all.includes(t)).sort(), [...all].sort());
});

test("a Radio box is named after its protocol, unless it was named by hand", () => {
  const box = (type, protocol, label) => ({ type, label, config: protocol ? { protocol } : {} });
  assert.equal(radioTitle(box("mqtt-in")), "MQTT in"); // flows from before the setting
  assert.equal(nodeTitle(box("mqtt-out", "espnow", "Radio out")), "ESP-NOW out");
  assert.equal(nodeTitle(box("mqtt-out", "espnow", "Text to Board B")), "Text to Board B");
  assert.equal(radioVariable(box("mqtt-out", "espnow")), "ESPNOWOUT");
  assert.ok(RADIO_VARIABLE.test("RADIO1") && RADIO_VARIABLE.test("MQTTOUT2") && !RADIO_VARIABLE.test("PINGA"));
  const names = require("../lib/nodes");
  for (const p of ["mqtt", "espnow", "i2c", "local"]) assert.ok(!names.varNameProblem?.(radioVariable(box("mqtt-in", p)) + "1"), p);
});

test("a node's Properties find its chip (the pin clashes and the Status option use it)", () => {
  assert.match(fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8"), /const chipOfNode = \(\) => /);
});
