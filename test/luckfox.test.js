// Luckfox Pico Ultra W (RV1106, Linux) in the Device list: its pins (Linux GPIO
// numbers from Luckfox's pinout diagram), ADC and PWM; no Arduino build.
const test = require("node:test");
const assert = require("node:assert");
const { boards, publicBoards, checkPin } = require("../lib/boards");
const { build, analyze } = require("../lib/flow");

const id = "luckfox-pico-ultra-w";

test("the Luckfox Pico Ultra W is in the Device list as a Linux board", () => {
  const b = publicBoards().find((x) => x.id === id);
  assert.ok(b, "listed");
  assert.equal(b.family, "linux");
  assert.equal(b.linux, true);
  assert.match(b.label, /Luckfox Pico Ultra W/);
  assert.equal(b.gpio.length, 30, "30 GPIOs on the two headers");
  assert.deepEqual(b.adc, [144, 145]);
  assert.equal(b.look.left.length, 26);
  assert.equal(b.look.right.length, 26);
  assert.ok(b.look.left.includes("GPIO1_A0:32"));
  assert.ok(b.look.right.includes("ADC0 GPIO4_C0:144"));
});

test("Linux GPIO numbers follow bank × 32 + group × 8 + X", () => {
  const n = (bank, group, x) => bank * 32 + "ABCD".indexOf(group) * 8 + x;
  const names = Object.fromEntries(
    [...boards[id] && require("../lib/boards").publicBoards().find((x) => x.id === id).look.left, ...publicBoards().find((x) => x.id === id).look.right]
      .filter((p) => /GPIO\d_[A-D]\d:/.test(p))
      .map((p) => [p.match(/GPIO(\d)_([A-D])(\d)/).slice(1), Number(p.split(":")[1])]),
  );
  for (const [[bank, group, x], gpio] of Object.entries(names).map(([k, v]) => [k.split(","), v]))
    assert.equal(gpio, n(Number(bank), group, Number(x)), `GPIO${bank}_${group}${x}`);
});

test("pin checks: ADC only on 144 / 145 (1.8 V), PWM where the diagram has it, RGB screen pins warn", () => {
  assert.deepEqual(checkPin(id, 144, "adc", "Knob").errors, []);
  assert.match(checkPin(id, 144, "adc", "Knob").warnings[0], /0–1\.8 V only/);
  assert.match(checkPin(id, 32, "adc", "Knob").errors[0], /not an analog input/);
  assert.deepEqual(checkPin(id, 54, "pwm", "Dimmer").errors, []); // PWM10_M1
  assert.match(checkPin(id, 42, "pwm", "Dimmer").errors[0], /cannot output PWM/); // UART2 only
  assert.match(checkPin(id, 54, "out", "LED").warnings[0], /RGB screen interface/);
  assert.deepEqual(checkPin(id, 32, "out", "LED"), { errors: [], warnings: [] });
  assert.match(checkPin(id, 34, "in", "Button").errors[0], /not available/);
  assert.equal(boards[id].pwmChip[54], 10);
});

test("Compile / Upload explain that Linux boards get no Arduino firmware", () => {
  const flow = {
    name: "lf",
    nodes: [
      { id: "i", type: "inject", label: "Tick", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
      { id: "d", type: "debug", label: "Out", x: 200, y: 0, config: {} },
    ],
    edges: [{ from: "i", to: "d" }],
  };
  assert.deepEqual(analyze(flow, id).errors, [], "flows can be planned for it");
  assert.throws(() => build(flow, { board: id }), /is a Linux board: there is no firmware to compile\. Press Upload: the flow goes to the board over SSH/);
});
