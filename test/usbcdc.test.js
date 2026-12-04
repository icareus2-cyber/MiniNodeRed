// Uploaded through the chip's own USB (vendor 303A) on a board whose Serial is its
// USB-UART socket ("ESP32-C3 Mini dev board (dual Type-C)"): found on a real board,
// the terminal was silent. settings.usbCdc puts Serial on the USB (lib/flow.js).
const test = require("node:test");
const assert = require("node:assert");
const { build } = require("../lib/flow");

const empty = { name: "n", nodes: [], edges: [] };

test("usbCdc builds the dual-socket C3 with Serial on its own USB", () => {
  const on = build(empty, { board: "esp32c3-dual", profile: "debug", network: false, usbCdc: true });
  assert.match(on.fqbn, /CDCOnBoot=cdc/);
  assert.match(on.source, /Serial\.setTxTimeoutMs\(10\)/);
  const off = build(empty, { board: "esp32c3-dual", profile: "debug", network: false });
  assert.doesNotMatch(off.fqbn, /CDCOnBoot/);
  assert.doesNotMatch(off.source, /setTxTimeoutMs/);
});

test("usbCdc leaves boards alone that choose their own Serial, and non-ESP32 boards", () => {
  const super3 = build(empty, { board: "esp32c3", profile: "debug", network: false, usbCdc: true });
  assert.equal(super3.fqbn.match(/CDCOnBoot/g).length, 1);
  const esp8266 = build(empty, { board: "esp8266", profile: "debug", network: false, usbCdc: true });
  assert.doesNotMatch(esp8266.fqbn, /CDCOnBoot/);
});

test("a flow on the USB pins is warned about when Serial is on the USB", () => {
  const flow = {
    name: "n",
    parts: [{ id: "l", type: "led", name: "LED", pins: { pin: 18 } }],
    nodes: [{ id: "a", type: "pin-out", label: "LED", config: { pin: 18, signal: "on" } }],
    edges: [],
  };
  const on = build(flow, { board: "esp32c3-dual", profile: "debug", network: false, usbCdc: true });
  assert.ok(on.warnings.some((w) => /GPIO 18, a USB pin \(D−\)/.test(w)), on.warnings.join("\n"));
  const off = build(flow, { board: "esp32c3-dual", profile: "debug", network: false });
  assert.ok(!off.warnings.some((w) => /USB pin/.test(w)));
});
