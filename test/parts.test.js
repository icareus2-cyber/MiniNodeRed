// Peripheral parts (lib/parts.js): types, saved format and the checks on save.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../lib/flow");
const { boards } = require("../lib/boards");
const {
  PART_TYPES,
  pinsOfPart,
  signalsOfPart,
  partCatalog,
} = require("../lib/parts");

const withParts = (parts, extra = {}) =>
  validate({ name: "t", nodes: [], edges: [], parts, ...extra });

test("every part type has pins, signals and well-formed fields", () => {
  for (const [type, d] of Object.entries(PART_TYPES)) {
    assert.ok(d.label && d.icon && d.group && d.help, type);
    assert.ok(["INPUTS", "SENSORS", "OUTPUTS", "PORTS"].includes(d.group), type);
    assert.ok(d.pins.length, `${type} has pins`);
    assert.ok(d.signals.length, `${type} has signals`);
    for (const p of d.pins)
      assert.ok(["in", "out", "pwm", "adc"].includes(p.use), `${type}.${p.key}`);
    for (const s of d.signals) {
      assert.ok(["in", "out"].includes(s.dir), `${type}.${s.key}`);
      assert.ok(d.pins.some((p) => p.key === s.pin), `${type}.${s.key} pin`);
    }
    for (const f of d.fields) assert.ok(f.key && f.label && "default" in f, `${type}.${f.key}`);
  }
  assert.deepEqual(Object.keys(partCatalog()), Object.keys(PART_TYPES));
});

test("a saved part gets its defaults and loses unknown settings", () => {
  const f = withParts([
    { id: "p1", type: "dht", config: { junk: 1 } },
    { id: "p2", type: "ntc", name: "Water", pins: { pin: 35 }, config: { beta: "3435" } },
  ]);
  const [dht, ntc] = f.parts;
  assert.deepEqual(dht.pins, { data: 4 });
  assert.equal(dht.config.model, "dht22");
  assert.equal(dht.config.junk, undefined);
  assert.equal(dht.name, PART_TYPES.dht.label);
  assert.equal(ntc.config.beta, 3435);
  assert.equal(ntc.config.r0, 10);
  assert.deepEqual(ntc.pins, { pin: 35 });
});

test("invalid parts are refused", () => {
  assert.throws(() => withParts([{ id: "p1", type: "flux-capacitor" }]), /Unknown peripheral part type/);
  assert.throws(() => withParts([{ id: "bad id!", type: "led" }]), /Invalid or duplicate/);
  assert.throws(
    () => withParts([{ id: "a", type: "led" }, { id: "a", type: "relay" }]),
    /Invalid or duplicate/,
  );
  assert.throws(
    () => withParts([{ id: "n", type: "ntc", name: "Pool", config: { beta: 5 } }]),
    /Pool: NTC beta .* must be between/,
  );
  assert.throws(
    () => withParts([{ id: "l", type: "led", pins: { pin: 999 } }]),
    /must be a GPIO number/,
  );
  assert.throws(
    () => withParts([{ id: "d", type: "dht", config: { model: "dht99" } }]),
    /choose a valid sensor/,
  );
});

test("two parts on one pin clash, parts on one I2C bus do not", () => {
  assert.throws(
    () =>
      withParts([
        { id: "a", type: "led", name: "Red", pins: { pin: 4 } },
        { id: "b", type: "button", name: "Go", pins: { pin: 4 } },
      ]),
    /Go and Red are both wired to GPIO 4/,
  );
  const f = withParts([
    { id: "g", type: "mpu6050" },
    { id: "s", type: "i2cdisplay" },
  ]);
  assert.equal(f.parts.length, 2);
  // An I2C bus pin is not free for a plain part.
  assert.throws(
    () => withParts([{ id: "g", type: "mpu6050" }, { id: "l", type: "led", pins: { pin: 21 } }]),
    /both wired to GPIO 21/,
  );
});

test("a stepper uses the pins of its driver only", () => {
  const uln = { id: "m", type: "stepper", config: { driver: "uln2003" } };
  const [part] = withParts([uln]).parts;
  assert.deepEqual(
    pinsOfPart(part).map((p) => p.pin),
    [25, 26, 27, 14],
  );
  // STEP/DIR pins are kept (for switching back) but not in use: no clash with them.
  assert.equal(part.pins.step, 25);
  const stepdir = withParts([{ id: "m", type: "stepper" }]).parts[0];
  assert.deepEqual(
    pinsOfPart(stepdir).map((p) => p.key),
    ["step", "dir"], // ENABLE −1 = not wired
  );
  assert.throws(
    () => withParts([{ id: "m", type: "stepper", pins: { step: 25, dir: 25 } }]),
    /each pin may be used once/,
  );
});

test("parts on different chips may use the same pin", () => {
  const f = withParts(
    [
      { id: "a", type: "led", chip: "c1", pins: { pin: 2 } },
      { id: "b", type: "led", chip: "c2", pins: { pin: 2 } },
    ],
    { chips: [{ id: "c1", name: "A" }, { id: "c2", name: "B" }] },
  );
  assert.deepEqual(
    f.parts.map((p) => p.chip),
    ["c1", "c2"],
  );
  assert.throws(
    () =>
      withParts(
        [
          { id: "a", type: "led", chip: "c1", pins: { pin: 2 } },
          { id: "b", type: "relay", chip: "c1", pins: { pin: 2 } },
        ],
        { chips: [{ id: "c1", name: "A" }] },
      ),
    /both wired to GPIO 2/,
  );
});

test("signals: what each part gives the program, on which GPIO", () => {
  const [dht, led, servo, step] = withParts([
    { id: "d", type: "dht", pins: { data: 4 } },
    { id: "l", type: "led", pins: { pin: 2 } },
    { id: "s", type: "servo", pins: { pin: 13 } },
    { id: "m", type: "stepper", config: { driver: "uln2003" }, pins: { in1: 32, in2: 33, in3: 25, in4: 26 } },
  ]).parts;
  assert.deepEqual(
    signalsOfPart(dht).map((s) => `${s.key}@${s.pin} ${s.dir}`),
    ["temperature@4 in", "humidity@4 in"],
  );
  // LED brightness needs a PWM pin on the board.
  const esp32 = boards.esp32;
  assert.deepEqual(
    signalsOfPart(led, esp32).map((s) => s.key),
    esp32.pwm.includes(2) ? ["on", "brightness"] : ["on"],
  );
  assert.deepEqual(
    signalsOfPart(led, { pwm: [] }).map((s) => s.key),
    ["on"],
  );
  assert.ok(signalsOfPart(servo).every((s) => s.pin === 13 && s.dir === "out"));
  // A ULN2003 stepper's signals sit on IN1.
  assert.ok(signalsOfPart(step).every((s) => s.pin === 32));
  assert.equal(new Set(signalsOfPart(step).map((s) => s.key)).size, 7);
});

test("flows without parts are unchanged", () => {
  const f = validate({ name: "t", nodes: [], edges: [] });
  assert.equal("parts" in f, false);
  const g = validate({ name: "t", nodes: [], edges: [], parts: [] });
  assert.equal("parts" in g, false);
});
