// Peripheral parts: the outside components on the board design (the Peripheral
// devices pane). A part sits on one or more CPU pins and gives each of them a
// *signal* that the CPU program reads or writes through pin nodes (step 2c of
// docs/design-step2-peripheral-split.md). The program never names a part.
//
// Each part type has:
//   label, icon, color, group (INPUTS / SENSORS / OUTPUTS), help (wiring)
//   pins:    [{ key, label, use, default, shared?, optional?, when? }]
//            use as in lib/boards.js checkPin: "in", "out", "pwm" or "adc";
//            shared: "i2c" = a bus other I2C parts may share (not a clash);
//            optional: -1 means not wired.
//   fields:  hardware settings (sensor model, resistors, driver board …), in the
//            same format as node fields (lib/nodes.js), `when` included.
//   signals: [{ key, label, dir: "in" | "out", unit, pin, use?, when? }]
//            what the program sees on `pin` (a key of pins); use: "pwm" = only
//            when that pin can do PWM.
// Program settings (read interval, decimals, servo speed …) belong to the pin
// nodes, not here.
const devices = require("./devices");
const uartfw = require("./uartfw");
const rgbfw = require("./rgbfw");
const tftfw = require("./tftfw");
const epaperfw = require("./epaperfw");
const { whenMatches } = devices;

// A field of today's Input / Output device, without its device condition, so
// parts and the old nodes keep the same labels, defaults and limits.
const fieldOf = (list, key, extra = {}) => {
  const f = list.find((x) => x.key === key);
  if (!f) throw Error(`parts.js: no device field ${key}`);
  const { when, labelBy, ...rest } = f;
  return { ...rest, ...extra };
};
const inField = (key, extra) => fieldOf(devices.inputFields, key, extra);
const outField = (key, extra) => fieldOf(devices.outputFields, key, extra);
const pin = (key, label, use, def, extra = {}) => ({
  key,
  label,
  use,
  default: def,
  ...extra,
});
const sig = (key, label, dir, unit, pinKey, extra = {}) => ({
  key,
  label,
  dir,
  unit,
  pin: pinKey,
  ...extra,
});
const ACTIVE = {
  key: "active",
  label: "Active level",
  type: "select",
  default: "high",
  options: {
    high: "Active HIGH (on = 3.3 V on the pin)",
    low: "Active LOW (on = 0 V on the pin, e.g. many relay boards)",
  },
};
// Relay / GPIO output: after a restart, a firmware update or a power cut (lib/keepfw.js).
const KEEP = {
  key: "keep",
  label: "At restart",
  type: "select",
  default: "off",
  options: {
    off: "Off (after every restart, update or power cut)",
    keep: "As it was (saved in flash; ESP32, ESP8266)",
  },
};
const TEMP_UNIT = "°C / °F";
const I2C = { shared: "i2c" };

// A plain GPIO pin's input mode (as the Button's, in words for any signal).
const PULL = {
  key: "pull",
  label: "Input mode",
  type: "select",
  default: "pullup",
  options: {
    pullup: "Internal pull-up (open or to GND: reads 1 / 0)",
    pulldown: "Internal pull-down (open or to 3.3 V: reads 0 / 1, ESP32)",
    none: "Floating (driven by the other device or your own resistor)",
  },
};

const PART_TYPES = {
  // ── Inputs ──
  // Plain GPIO: a pin read or driven as it is, for anything without a part type
  // of its own (a sensor's digital output, another board's pin, a transistor…).
  "gpio-in": {
    label: "GPIO input",
    icon: "⇥",
    color: "#6d9baa",
    group: "INPUTS",
    help: "Any digital signal on a pin: 0 V reads 0, 3.3 V reads 1 (never more than 3.3 V). For a contact to GND use the internal pull-up; for a signal another device drives, Floating.",
    pins: [pin("pin", "Pin", "in", 5)],
    fields: [
      PULL,
      {
        key: "debounce",
        label: "Debounce (ms, 0 = none)",
        type: "number",
        default: 0,
        min: 0,
        max: 5000,
        integer: true,
      },
    ],
    signals: [sig("level", "level", "in", "0/1", "pin")],
  },
  button: {
    label: "Button / switch",
    icon: "⏻",
    color: "#6d9baa",
    group: "INPUTS",
    help: "A push button or switch between the pin and GND (internal pull-up: pressed reads 0) or between the pin and 3.3 V (internal pull-down, ESP32: pressed reads 1). With your own resistor choose Floating.",
    pins: [pin("pin", "Pin", "in", 4)],
    fields: [
      {
        key: "pull",
        label: "Input mode",
        type: "select",
        default: "pullup",
        options: {
          pullup: "Internal pull-up (button to GND: pressed = 0)",
          pulldown: "Internal pull-down (button to 3.3 V: pressed = 1, ESP32)",
          none: "Floating / external resistor",
        },
      },
      {
        key: "debounce",
        label: "Debounce (ms)",
        type: "number",
        default: 50,
        min: 0,
        max: 5000,
        integer: true,
      },
    ],
    signals: [sig("level", "level", "in", "0/1", "pin")],
  },
  potentiometer: {
    label: "Potentiometer / analog sensor",
    icon: "∿",
    color: "#6d9baa",
    group: "INPUTS",
    help: "Outer legs to 3.3 V and GND, the wiper (middle leg) to an analog pin. Any sensor that gives 0–3.3 V works the same way (light sensor divider, soil moisture …). Never more than 3.3 V on the pin.",
    pins: [pin("pin", "Analog pin", "adc", 34)],
    fields: [],
    signals: [sig("value", "value", "in", "raw ADC", "pin")],
  },
  divider: {
    label: "Voltage divider (voltmeter)",
    icon: "⎓",
    color: "#4f8f8b",
    group: "INPUTS",
    help: "Measures a voltage: R1 from the voltage to the pin, R2 from the pin to GND (e.g. 30 kΩ / 7.5 kΩ for up to about 15 V). R1 = 0: the pin measures directly, at most 3.3 V.",
    pins: [pin("pin", "Analog pin", "adc", 34)],
    fields: [inField("r1"), inField("r2"), inField("calib"), inField("fullScale")],
    signals: [sig("volts", "voltage", "in", "V", "pin")],
  },
  // ── Sensors ──
  ds18b20: {
    label: "DS18B20 temperature",
    icon: "🌡",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "Data to the pin with a 4.7 kΩ resistor to 3.3 V; VDD to 3.3 V, GND to GND. Several on one wire: the first one is read.",
    pins: [pin("data", "Data pin", "in", 4)],
    fields: [],
    signals: [sig("temperature", "temperature", "in", TEMP_UNIT, "data")],
  },
  dht: {
    label: "DHT22 / DHT11 temperature + humidity",
    icon: "💧",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "Data to the pin with a 10 kΩ pull-up to 3.3 V (many modules have it already).",
    pins: [pin("data", "Data pin", "in", 4)],
    fields: [
      {
        key: "model",
        label: "Sensor",
        type: "select",
        default: "dht22",
        options: { dht22: "DHT22 / AM2302", dht11: "DHT11" },
      },
    ],
    signals: [
      sig("temperature", "temperature", "in", TEMP_UNIT, "data"),
      sig("humidity", "humidity", "in", "%", "data"),
    ],
  },
  ntc: {
    label: "NTC thermistor",
    icon: "🌡",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "Thermistor between the analog pin and GND, series resistor from the pin to 3.3 V.",
    pins: [pin("pin", "Analog pin", "adc", 34)],
    fields: [inField("beta"), inField("r0"), inField("series"), inField("fullScale")],
    signals: [sig("temperature", "temperature", "in", TEMP_UNIT, "pin")],
  },
  lm35: {
    label: "LM35 temperature",
    icon: "🌡",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "VS to 5 V (or 3.3 V), GND, Vout to the analog pin (10 mV per °C).",
    pins: [pin("pin", "Analog pin", "adc", 34)],
    fields: [inField("fullScale")],
    signals: [sig("temperature", "temperature", "in", TEMP_UNIT, "pin")],
  },
  tmp36: {
    label: "TMP36 temperature",
    icon: "🌡",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "+VS to 3.3 V, GND, Vout to the analog pin (0.5 V at 0 °C, 10 mV per °C).",
    pins: [pin("pin", "Analog pin", "adc", 34)],
    fields: [inField("fullScale")],
    signals: [sig("temperature", "temperature", "in", TEMP_UNIT, "pin")],
  },
  mpu6050: {
    label: "MPU-6050 gyroscope / accelerometer",
    icon: "◎",
    color: "#4f8f8b",
    group: "SENSORS",
    help: "GY-521 board: VCC to 3.3 V, GND, SDA and SCL to the I2C pins (shared with other I2C parts).",
    pins: [
      pin("sda", "SDA pin", "out", 21, I2C),
      pin("scl", "SCL pin", "out", 22, I2C),
    ],
    fields: [
      inField("address"),
      inField("gyroRange"),
      inField("accelRange"),
      inField("calibrate"),
    ],
    signals: [
      sig("all", "all values (JSON)", "in", "JSON", "sda"),
      sig("pitch", "pitch", "in", "°", "sda"),
      sig("roll", "roll", "in", "°", "sda"),
      sig("ax", "acceleration X", "in", "g", "sda"),
      sig("ay", "acceleration Y", "in", "g", "sda"),
      sig("az", "acceleration Z", "in", "g", "sda"),
      sig("gx", "rotation X", "in", "°/s", "sda"),
      sig("gy", "rotation Y", "in", "°/s", "sda"),
      sig("gz", "rotation Z", "in", "°/s", "sda"),
    ],
  },
  // ── Outputs ──
  "gpio-out": {
    label: "GPIO output",
    icon: "⇤",
    color: "#c98a1c",
    group: "OUTPUTS",
    help: "Drives a pin as it is: on = 3.3 V, off = 0 V (Active LOW turns it round), or a PWM duty 0–255 on a PWM pin. At most about 12 mA: use a transistor or a driver board for motors, lamps and coils. At restart: as it was keeps the on / off state through a firmware update, a reset or a power cut (ESP32, ESP8266).",
    pins: [pin("pin", "Pin", "out", 2)],
    fields: [ACTIVE, KEEP],
    signals: [
      sig("on", "on / off", "out", "0/1", "pin"),
      sig("brightness", "PWM duty", "out", "0–255", "pin", { use: "pwm" }),
    ],
  },
  led: {
    label: "LED",
    icon: "●",
    color: "#c98a1c",
    group: "OUTPUTS",
    help: "LED with a series resistor (220–1 kΩ) from the pin to GND (active HIGH), or from 3.3 V to the pin (active LOW).",
    pins: [pin("pin", "Pin", "out", 2)],
    fields: [ACTIVE],
    signals: [
      sig("on", "on / off", "out", "0/1", "pin"),
      sig("brightness", "brightness", "out", "0–255", "pin", { use: "pwm" }),
    ],
  },
  relay: {
    label: "Relay",
    icon: "⎆",
    color: "#c98a1c",
    group: "OUTPUTS",
    help: "Relay module: IN to the pin, VCC and GND to the module's supply. Send it on or off (also 1 / 0, true / false, yes / no); any other text leaves it as it is. Many modules switch on with a LOW input: choose Active LOW. At restart: as it was keeps the relay as it was through a firmware update, a reset or a power cut (saved in flash; ESP32, ESP8266). Leave it Off for loads that must not start by themselves after a power cut (heaters, motors).",
    pins: [pin("pin", "Pin", "out", 26)],
    fields: [ACTIVE, KEEP],
    signals: [sig("on", "on / off", "out", "0/1", "pin")],
  },
  buzzer: {
    label: "Buzzer (active)",
    icon: "♪",
    color: "#c98a1c",
    group: "OUTPUTS",
    help: "Active buzzer: + to the pin (through a transistor for loud ones), − to GND.",
    pins: [pin("pin", "Pin", "out", 25)],
    fields: [ACTIVE],
    signals: [sig("on", "on / off", "out", "0/1", "pin")],
  },
  // WS2812 / NeoPixel (lib/rgbfw.js): one LED or a strip on one data pin.
  rgbled: {
    label: "RGB LED / strip (WS2812, NeoPixel)",
    icon: "◉",
    color: "#c98a1c",
    group: "OUTPUTS",
    help: "WS2812 / WS2812B / SK6812 RGB LEDs (NeoPixel), one or a strip: DIN to the pin, 5 V (or 3.3 V for a single LED) and GND. Many boards have one on board (Waveshare ESP32-S3-ETH: GPIO 21, ESP32-S3 DevKitC and Freenove ESP32-S3: GPIO 48). Write a colour: red, #ff8000, 255,128,0, on / off, 3:red (LED 3 only) or JSON {\"r\":255,\"g\":128,\"b\":0,\"brightness\":80}. A long strip needs its own 5 V supply (up to 60 mA per LED at full white). The Adafruit NeoPixel library is installed on the first build.",
    pins: [pin("pin", "Data pin (DIN)", "out", 48)],
    fields: [
      { key: "count", label: "Number of LEDs", type: "number", default: 1, min: 1, max: 1024, integer: true },
      { key: "order", label: "Colour order", type: "select", default: "GRB", options: rgbfw.ORDERS },
      { key: "brightness", label: "Brightness at start (0–255)", type: "number", default: 50, min: 0, max: 255, integer: true },
    ],
    signals: [sig("color", "colour", "out", "red / #rrggbb / r,g,b", "pin")],
  },
  servo: {
    label: "Servo motor",
    icon: "⚙",
    color: "#8a6fb0",
    group: "OUTPUTS",
    help: "Signal wire (orange / yellow) to the pin; red to 5 V and brown / black to GND, shared with the board.",
    pins: [pin("pin", "Signal pin", "pwm", 13)],
    fields: [outField("range"), outField("minUs"), outField("maxUs"), outField("start")],
    signals: [
      sig("angle", "angle", "out", "°", "pin"),
      sig("percent", "position", "out", "%", "pin"),
      sig("us", "pulse width", "out", "µs", "pin"),
      sig("speed", "speed (continuous servo)", "out", "−100…100 %", "pin"),
    ],
  },
  stepper: {
    label: "Stepper motor",
    icon: "⚙",
    color: "#8a6fb0",
    group: "OUTPUTS",
    help: "STEP / DIR driver (A4988, DRV8825, TMC2208 …): STEP, DIR and optionally ENABLE to the pins. ULN2003 board (28BYJ-48 motor): IN1–IN4 to the pins.",
    pins: [
      pin("step", "STEP pin", "out", 25, { when: { driver: ["stepdir"] } }),
      pin("dir", "DIR pin", "out", 26, { when: { driver: ["stepdir"] } }),
      pin("en", "ENABLE pin (−1 = not wired)", "out", -1, {
        optional: true,
        when: { driver: ["stepdir"] },
      }),
      pin("in1", "IN1 pin", "out", 25, { when: { driver: ["uln2003"] } }),
      pin("in2", "IN2 pin", "out", 26, { when: { driver: ["uln2003"] } }),
      pin("in3", "IN3 pin", "out", 27, { when: { driver: ["uln2003"] } }),
      pin("in4", "IN4 pin", "out", 14, { when: { driver: ["uln2003"] } }),
    ],
    fields: [
      outField("driver"),
      outField("stepsPerRev", { when: { driver: ["stepdir"] } }),
      outField("microsteps", { when: { driver: ["stepdir"] } }),
      outField("ulnSteps", { when: { driver: ["uln2003"] } }),
      outField("mmPerRev"),
      outField("reverse"),
      outField("idle"),
    ],
    signals: [
      sig("angle", "turn by", "out", "°", "step"),
      sig("angleTo", "go to angle", "out", "°", "step"),
      sig("distance", "move by", "out", "mm", "step"),
      sig("distanceTo", "go to", "out", "mm", "step"),
      sig("steps", "move by steps", "out", "steps", "step"),
      sig("position", "go to step", "out", "steps", "step"),
      sig("rpm", "run at speed", "out", "RPM", "step"),
    ].flatMap((s) => [
      { ...s, when: { driver: ["stepdir"] } },
      { ...s, pin: "in1", when: { driver: ["uln2003"] } },
    ]),
  },
  i2cdisplay: {
    label: "I2C display (OLED / LCD)",
    icon: "▭",
    color: "#78a47a",
    group: "OUTPUTS",
    help: "SSD1306 or SH1106 OLED, or a character LCD with an I2C backpack: VCC, GND, SDA and SCL to the I2C pins (shared with other I2C parts).",
    pins: [
      pin("sda", "SDA pin", "out", 21, I2C),
      pin("scl", "SCL pin", "out", 22, I2C),
    ],
    fields: [outField("screen"), outField("addr")],
    signals: [sig("text", "text", "out", "text", "sda")],
  },
  // Colour displays on SPI (lib/tftfw.js).
  tftdisplay: {
    label: "Colour display (SPI)",
    icon: "▭",
    color: "#78a47a",
    group: "OUTPUTS",
    help: tftfw.help,
    pins: [
      pin("sclk", "SCK pin (SCL, CLK)", "out", 18, { shared: "tft" }),
      pin("mosi", "MOSI pin (SDA, DIN)", "out", 23, { shared: "tft" }),
      pin("dc", "DC pin (RS)", "out", 2),
      pin("cs", "CS pin (−1 = none)", "out", 5, { optional: true, choose: true }),
      pin("rst", "RST pin (−1 = not wired)", "out", 4, { optional: true, choose: true }),
      pin("bl", "Backlight pin (−1 = on 3.3 V)", "out", -1, { optional: true }),
    ],
    fields: [
      { key: "panel", label: "Panel", type: "select", default: tftfw.DEFAULT, options: Object.fromEntries(Object.entries(tftfw.PANELS).map(([k, p]) => [k, p.label])) },
      { key: "rotation", label: "Turned", type: "select", default: "0", options: { 0: "Upright", 1: "90° (on its side)", 2: "180° (upside down)", 3: "270° (on its other side)" } },
      { key: "invert", label: "Inverted colours", type: "select", default: "no", options: { no: "No", yes: "Yes (when black shows as white)" } },
    ],
    signals: [sig("text", "text", "out", "text", "dc")],
  },
  // E-paper displays on SPI (lib/epaperfw.js).
  epaper: {
    label: "E-paper display (SPI)",
    icon: "▭",
    color: "#7d8a86",
    group: "OUTPUTS",
    help: epaperfw.help,
    pins: [
      pin("sclk", "SCK pin (SCL)", "out", 18, { shared: "tft" }),
      pin("mosi", "MOSI pin (SDA)", "out", 23, { shared: "tft" }),
      pin("dc", "D/C pin", "out", 17),
      pin("cs", "CS pin", "out", 5),
      pin("rst", "RES pin", "out", 16),
      pin("busy", "BUSY pin", "in", 4),
    ],
    fields: [
      { key: "panel", label: "Panel", type: "select", default: epaperfw.DEFAULT, options: Object.fromEntries(Object.entries(epaperfw.PAPER).map(([k, p]) => [k, p.label])) },
      { key: "rotation", label: "Turned", type: "select", default: "1", options: { 0: "Upright", 1: "90° (on its side)", 2: "180° (upside down)", 3: "270° (on its other side)" } },
      { key: "every", label: "At least so many seconds between two refreshes (180 or more for daily use)", type: "number", default: 30, min: 0, max: 86400, integer: true },
      { key: "refresh", label: "Refresh (black / white only)", type: "select", default: "full", options: { full: "Full, about 4 s: the clearest", fast: "Fast, under 1 s: each tenth one is full" } },
    ],
    signals: [sig("text", "text", "out", "text", "dc")],
  },
  // ── Ports ──
  // Serial port (lib/uartfw.js): one per board; lines in, text out.
  uart: {
    label: "Serial port (UART)",
    icon: "⇄",
    color: "#5f7fa8",
    group: "PORTS",
    help: uartfw.help,
    pins: [
      pin("rx", "RX pin (from the device's TX)", "in", 16),
      pin("tx", "TX pin (to the device's RX)", "out", 17),
    ],
    fields: uartfw.fields,
    signals: [
      sig("rx", "received text", "in", "text", "rx"),
      sig("tx", "send", "out", "text", "tx"),
    ],
  },
  // SD card (lib/sdfw.js): C/C++ nodes read and write its files (fileRead, fileAppend
  // …); an Output pin node appends each value as a line (a data logger).
  sdcard: {
    label: "SD card (microSD / TF)",
    icon: "▤",
    color: "#5f7fa8",
    group: "PORTS",
    help: "A microSD (TF) card, FAT32. SPI module: CS, SCK, MISO and MOSI to the pins, VCC to 3.3 V (or 5 V on modules with a regulator), GND. The board's own slot (Freenove ESP32-S3 CAM): Wiring SD_MMC, its pins are filled in. An Output pin box on it appends each value as a line to a file; C/C++ nodes read and write files with fileRead(\"/log.csv\"), fileAppend(\"/log.csv\", text) and the other file functions (Templates → Files). ESP32 boards.",
    pins: [
      pin("cs", "CS pin", "out", 5, { when: { bus: ["spi"] } }),
      pin("sck", "SCK pin", "out", 18, { when: { bus: ["spi"] } }),
      pin("miso", "MISO pin", "in", 19, { when: { bus: ["spi"] } }),
      pin("mosi", "MOSI pin", "out", 23, { when: { bus: ["spi"] } }),
      pin("clk", "CLK pin", "out", 14, { when: { bus: ["sdmmc"] } }),
      pin("cmd", "CMD pin", "out", 15, { when: { bus: ["sdmmc"] } }),
      pin("d0", "D0 pin", "out", 2, { when: { bus: ["sdmmc"] } }),
    ],
    fields: [
      {
        key: "bus",
        label: "Wiring",
        type: "select",
        default: "spi",
        options: {
          spi: "SPI module (CS, SCK, MISO, MOSI)",
          sdmmc: "SD_MMC, 1-bit (the board's own slot: CLK, CMD, D0)",
        },
      },
    ],
    signals: [
      sig("append", "append a line to a file", "out", "text", "cs", { when: { bus: ["spi"] } }),
      sig("append", "append a line to a file", "out", "text", "clk", { when: { bus: ["sdmmc"] } }),
    ],
  },
};
const GROUPS = ["INPUTS", "SENSORS", "OUTPUTS"];
const LIMIT = 32; // parts per chip
const MAX_PIN = 159; // ESP32-P4: GPIO 0–54, Luckfox (Linux GPIO numbers): up to 145; each board's own pins are checked later

// The pins a part uses now (its driver decides for a stepper): [{ key, pin, use, shared }].
function pinsOfPart(p) {
  const def = PART_TYPES[p.type];
  return def.pins
    .filter((d) => whenMatches(p.config, d.when, def.fields))
    .map((d) => ({ key: d.key, pin: p.pins[d.key], use: d.use, shared: d.shared }))
    .filter((x) => Number.isInteger(x.pin) && x.pin >= 0);
}
// The signals a part gives the program now, each with its GPIO.
function signalsOfPart(p, board) {
  const def = PART_TYPES[p.type];
  const pins = Object.fromEntries(pinsOfPart(p).map((x) => [x.key, x.pin]));
  return def.signals
    .filter((s) => whenMatches(p.config, s.when, def.fields))
    .filter((s) => pins[s.pin] !== undefined)
    .filter((s) => !(s.use === "pwm" && board && !board.pwm?.includes(pins[s.pin])))
    .map((s) => ({
      part: p.id,
      key: s.key,
      label: s.label,
      dir: s.dir,
      unit: s.unit,
      pin: pins[s.pin],
    }));
}
// One part's settings: defaults filled in, numbers and choices checked (as nodes).
function normalizePart(p, name) {
  const def = PART_TYPES[p.type];
  const c = p.config;
  for (const f of def.fields) {
    if (c[f.key] === undefined || c[f.key] === "") c[f.key] = f.default;
    if (f.type === "number") {
      const x = Number(c[f.key]);
      if (!Number.isFinite(x) || (f.integer && !Number.isInteger(x)))
        throw Error(`${name}: ${f.label} must be ${f.integer ? "an integer" : "numeric"}.`);
      if ((f.min !== undefined && x < f.min) || (f.max !== undefined && x > f.max))
        throw Error(`${name}: ${f.label} must be between ${f.min} and ${f.max}.`);
      c[f.key] = x;
    } else if (f.type === "select") {
      c[f.key] = String(c[f.key]);
      if (!Object.hasOwn(f.options, c[f.key]))
        throw Error(`${name}: choose a valid ${f.label.toLowerCase()}.`);
    } else {
      c[f.key] = String(c[f.key]).slice(0, 256);
    }
  }
  if (p.type === "uart") uartfw.checkCommand(c, name);
  // Settings of other part types are dropped, so saved parts stay small.
  for (const key of Object.keys(c))
    if (!def.fields.some((f) => f.key === key)) delete c[key];
  // Pins: every pin of the type, its default when missing (the driver decides
  // which are in use, so a stepper keeps both sets while you switch).
  const given = p.pins && typeof p.pins === "object" ? p.pins : {};
  p.pins = {};
  for (const d of def.pins) {
    const x = given[d.key] === undefined ? d.default : Number(given[d.key]);
    const lowest = d.optional ? -1 : 0;
    if (!Number.isInteger(x) || x < lowest || x > MAX_PIN)
      throw Error(`${name}: ${d.label} must be a GPIO number${d.optional ? " (−1 = not wired)" : ""}.`);
    p.pins[d.key] = x;
  }
  const used = pinsOfPart(p).filter((x) => !x.shared).map((x) => x.pin);
  if (new Set(used).size !== used.length)
    throw Error(`${name}: each pin may be used once.`);
  const bus = pinsOfPart(p).filter((x) => x.shared);
  if (bus.length === 2 && bus[0].pin === bus[1].pin)
    throw Error(`${name}: ${["tftdisplay", "epaper"].includes(p.type) ? "SCK and MOSI" : "SDA and SCL"} must be different pins.`);
}
// flow.parts as saved: checked and tidied. chips = the project's chip ids (empty
// for a one-chip flow). Two parts may not share a pin, except parts on one I2C bus.
function validateParts(flow, chips) {
  if (flow.parts === undefined || flow.parts === null) {
    delete flow.parts;
    return;
  }
  const per = Math.max(1, chips.size);
  if (!Array.isArray(flow.parts) || flow.parts.length > LIMIT * per)
    throw Error(`A board has at most ${LIMIT} peripheral parts.`);
  const ids = new Set();
  flow.parts = flow.parts.map((raw) => {
    if (!raw || !/^[a-zA-Z0-9_-]{1,64}$/.test(raw.id) || ids.has(raw.id))
      throw Error("Invalid or duplicate peripheral part.");
    if (!Object.hasOwn(PART_TYPES, raw.type))
      throw Error(`Unknown peripheral part type: ${String(raw.type).slice(0, 40)}.`);
    ids.add(raw.id);
    const def = PART_TYPES[raw.type];
    const p = {
      id: raw.id,
      type: raw.type,
      name: String(raw.name || def.label).slice(0, 60),
      ...(chips.has(raw.chip) ? { chip: raw.chip } : {}),
      pins: raw.pins,
      config:
        raw.config && typeof raw.config === "object" && !Array.isArray(raw.config)
          ? { ...raw.config }
          : {},
      ...(Number.isFinite(raw.x) && Number.isFinite(raw.y)
        ? { x: Math.max(0, Math.min(2000, Math.round(raw.x))), y: Math.max(0, Math.min(2000, Math.round(raw.y))) }
        : {}),
    };
    normalizePart(p, p.name);
    return p;
  });
  // Per chip: no more than LIMIT parts, and no pin used by two parts.
  const chipOf = (p) => p.chip || [...chips][0] || "";
  const byChip = new Map();
  for (const p of flow.parts) {
    const list = byChip.get(chipOf(p)) || [];
    list.push(p);
    byChip.set(chipOf(p), list);
  }
  for (const list of byChip.values()) {
    if (list.length > LIMIT)
      throw Error(`A board has at most ${LIMIT} peripheral parts.`);
    // The firmware has one serial port object (lib/uartfw.js).
    if (list.filter((p) => p.type === "uart").length > 1)
      throw Error("A board has one Serial port part: remove the second one.");
    const owner = new Map(); // gpio → { part, shared }
    for (const p of list)
      for (const x of pinsOfPart(p)) {
        const was = owner.get(x.pin);
        if (was && !(was.shared && was.shared === x.shared))
          throw Error(`${p.name} and ${was.part.name} are both wired to GPIO ${x.pin}.`);
        owner.set(x.pin, { part: p, shared: x.shared });
      }
  }
  if (!flow.parts.length) delete flow.parts;
}
// ═══════════════════════ Pin nodes (CPU program side) ═══════════════════════
// Input pin (pin-in) and Output pin (pin-out) name a GPIO and one of its signals;
// `kind` is the type of the part on that pin when it was chosen (the IDE keeps
// it up to date), so the node shows only the settings that signal needs.
// Program settings live here; hardware settings stay on the part.
const KINDS = (dir) =>
  Object.keys(PART_TYPES).filter((t) =>
    PART_TYPES[t].signals.some((s) => s.dir === dir),
  );
const hidden = (key, def, extra = {}) => ({ key, label: key, type: "text", default: def, hidden: true, ...extra });
const TEMPS = ["ds18b20", "dht", "ntc", "lm35", "tmp36"];
// Parts read as a digital level (sent on change or every interval), and parts
// driven on / off (a level or a pulse).
const LEVEL_INS = ["button", "gpio-in"];
const ON_OFF_OUTS = ["led", "relay", "buzzer", "gpio-out"];
const READ_EVERY = (def) => ({
  key: "interval",
  label: "Read every (ms)",
  type: "number",
  default: def,
  min: 10,
  max: 86400000,
  integer: true,
  when: [
    // Not a serial port: its lines come as they arrive.
    { kind: KINDS("in").filter((k) => !LEVEL_INS.includes(k) && k !== "uart") },
    { kind: LEVEL_INS, mode: ["interval"] },
  ],
});
// Chosen when programming: the real pin, or values to / from the PC over the upload
// (USB serial) port, or the LAN (lib/flow.js simNodes, lib/emufw.js). Debug builds.
const IO_FIELD = (dir) => ({
  key: "io",
  label: "I/O",
  type: "select",
  default: "real",
  options: {
    real: "Real pin",
    sim:
      dir === "in"
        ? "Simulated: the value comes from the PC (controls on this node)"
        : "Simulated: the value goes to the PC (the pin is not driven)",
  },
  when: { kind: KINDS(dir).filter((k) => k !== "uart" && k !== "sdcard") },
});
const PIN_IN_FIELDS = [
  hidden("kind", ""),
  hidden("signal", ""),
  { key: "pin", label: "GPIO", type: "number", default: -1, min: -1, max: MAX_PIN, integer: true, hidden: true },
  IO_FIELD("in"),
  {
    key: "mode",
    label: "Send",
    type: "select",
    default: "change",
    options: { change: "When the level changes (debounced)", interval: "Every interval, changed or not" },
    when: { kind: LEVEL_INS },
  },
  {
    key: "startup",
    label: "At start-up",
    type: "select",
    default: "change",
    options: { change: "Send nothing (only changes)", level: "Send the current level once" },
    when: { kind: LEVEL_INS, mode: ["change"] },
  },
  READ_EVERY(1000),
  {
    key: "bits",
    label: "Resolution",
    type: "select",
    default: "native",
    options: {
      native: "Board default (ESP8266 10 bits, ESP32 12 bits)",
      8: "8 bits (0–255)",
      10: "10 bits (0–1023)",
      12: "12 bits (0–4095)",
    },
    when: { kind: ["potentiometer"] },
  },
  {
    key: "send",
    label: "Send",
    type: "select",
    default: "every", // saved without it: as before
    options: { every: "Every time, changed or not", change: "Only when it changes" },
    when: { kind: ["potentiometer"] },
  },
  inField("unit", { when: { signal: ["temperature"] } }),
  inField("decimals", { when: { kind: ["divider", "mpu6050", ...TEMPS] } }),
  inField("average", { when: { kind: ["divider"] } }),
];
const PIN_OUT_FIELDS = [
  hidden("kind", ""),
  hidden("signal", ""),
  { key: "pin", label: "GPIO", type: "number", default: -1, min: -1, max: MAX_PIN, integer: true, hidden: true },
  IO_FIELD("out"),
  {
    key: "mode",
    label: "Write",
    type: "select",
    default: "level",
    options: {
      level: "The value: 0 / false / off / no = off, anything else (1, on …) = on",
      pulse: "A one-shot pulse for each message",
    },
    when: { kind: ON_OFF_OUTS, signal: ["on"] },
  },
  {
    key: "width",
    label: "Pulse width (ms)",
    type: "number",
    default: 500,
    min: 1,
    max: 3600000,
    integer: true,
    when: { kind: ON_OFF_OUTS, signal: ["on"], mode: ["pulse"] },
  },
  {
    key: "retrigger",
    label: "Triggered while on",
    type: "select",
    default: "restart",
    options: { restart: "Restart the pulse", ignore: "Ignore until it ends" },
    when: { kind: ON_OFF_OUTS, signal: ["on"], mode: ["pulse"] },
  },
  {
    key: "fromPayload",
    label: "Width from numeric payload",
    type: "select",
    default: "no",
    options: { no: "No, always use the width", yes: "Yes, payload = ms (1–3600000)" },
    when: { kind: ON_OFF_OUTS, signal: ["on"], mode: ["pulse"] },
  },
  outField("speed", { when: { kind: ["servo"], signal: ["angle", "percent", "us"] } }),
  outField("rpm", { when: { kind: ["stepper"] } }),
  outField("accel", { when: { kind: ["stepper"] } }),
  outField("line", { max: 39, when: { kind: ["i2cdisplay", "tftdisplay", "epaper"] } }),
  outField("text", { when: { kind: ["i2cdisplay", "tftdisplay", "epaper"] } }),
  outField("textSize", { when: { kind: ["i2cdisplay"] } }),
  { key: "tftSize", label: "Text size", type: "select", default: "2", options: { 1: "Tiny", 2: "Small", 3: "Medium", 4: "Large", 5: "Very large" }, when: { kind: ["tftdisplay", "epaper"] } },
  { key: "ink", label: "Ink", type: "select", default: "black", options: { black: "Black", red: "Red (on a panel with red)" }, when: { kind: ["epaper"] } },
  { key: "color", label: "Text colour", type: "select", default: "white", options: { white: "White", yellow: "Yellow", green: "Green", cyan: "Cyan", red: "Red", orange: "Orange", magenta: "Magenta", blue: "Blue" }, when: { kind: ["tftdisplay"] } },
  outField("clear", { when: { kind: ["i2cdisplay", "tftdisplay", "epaper"] } }),
  outField("lines", { when: { kind: ["i2cdisplay", "tftdisplay", "epaper"] } }),
  {
    key: "file",
    label: "File on the card",
    type: "text",
    default: "/log.csv",
    when: { kind: ["sdcard"] },
  },
  {
    key: "stamp",
    label: "Each line",
    type: "select",
    default: "uptime",
    options: {
      uptime: "Seconds since start, a comma, the value (CSV)",
      none: "The value only",
    },
    when: { kind: ["sdcard"] },
  },
];
// Variable names and types of pin nodes in C/C++ code (first match wins), as
// lib/devices.js varNames / varTypes.
const PIN_VAR_NAMES = {
  "pin-in": [
    { when: { signal: ["temperature"] }, name: "TEMP" },
    { when: { signal: ["humidity"] }, name: "HUMID" },
    { when: { signal: ["volts"] }, name: "VOLT" },
    { when: { kind: ["mpu6050"] }, name: "GYRO" },
    { when: { kind: ["potentiometer"] }, name: "ADC{pin}" },
    { when: { kind: ["button"] }, name: "BTN{pin}" },
    { when: { kind: ["uart"] }, name: "RX{pin}" },
    { when: {}, name: "IN{pin}" },
  ],
  "pin-out": [
    { when: { kind: ["led"] }, name: "LED{pin}" },
    { when: { kind: ["relay"] }, name: "RELAY{pin}" },
    { when: { kind: ["buzzer"] }, name: "BUZZER{pin}" },
    { when: { kind: ["rgbled"] }, name: "RGB{pin}" },
    { when: { kind: ["servo"] }, name: "SERVO" },
    { when: { kind: ["stepper"] }, name: "STEPPER" },
    { when: { kind: ["i2cdisplay", "tftdisplay", "epaper"] }, name: "SCREEN" },
    { when: { kind: ["uart"] }, name: "TX{pin}" },
    { when: { kind: ["sdcard"] }, name: "SDLOG" },
    { when: {}, name: "OUT{pin}" },
  ],
};
const PIN_VAR_TYPES = {
  "pin-in": [
    { when: { signal: ["level"] }, type: "bool" },
    { when: { signal: ["value"] }, type: "int" },
    { when: { signal: ["all"] }, type: "String" },
    { when: { signal: ["rx"] }, type: "String" },
    { when: {}, type: "double" },
  ],
  "pin-out": [{ when: {}, type: "inherit" }],
};
const PIN_TYPES = new Set(["pin-in", "pin-out"]);
const isPinNode = (n) => PIN_TYPES.has(n?.type);

// The part (and its signal) a pin node uses, from the parts of its chip.
function signalOf(n, list) {
  const dir = n.type === "pin-in" ? "in" : "out";
  let first = null;
  for (const p of list) {
    if (!Object.hasOwn(PART_TYPES, p?.type)) continue;
    const s = signalsOfPart(p).find(
      (x) => x.dir === dir && x.pin === n.config?.pin && x.key === n.config?.signal,
    );
    if (!s) continue;
    // Parts on one bus (two I2C displays at 0x3C and 0x3D) share a pin: the part the
    // node was pointed at (config.part) decides; older flows take the first.
    if (!n.config?.part || p.id === n.config.part) return { part: p, signal: s };
    first ||= { part: p, signal: s };
  }
  return first;
}
// A file path for C++ code: from the card's root, without quotes, backslashes or
// control characters ("log.csv" → "/log.csv").
function sdPath(file) {
  const p = String(file || "/log.csv").replace(/["\\\x00-\x1f]/g, "").trim().slice(0, 60) || "/log.csv";
  return p.startsWith("/") ? p : "/" + p;
}
// Today's hardware node (type and config) for a pin node + its part.
function lowered(n, part, signal) {
  const c = n.config || {};
  const h = part.config;
  const pin = signal.pin;
  const dec = c.decimals ?? 2;
  const every = c.interval ?? 1000;
  const temp = (sensor, extra = {}) => [
    "input-device",
    { device: "temp", sensor, pin, unit: c.unit || "c", decimals: dec, interval: every, ...extra },
  ];
  switch (part.type) {
    case "button":
    case "gpio-in":
      return c.mode === "interval"
        ? ["digital-read", { pin, interval: every, pull: h.pull }]
        : ["gpio-watch", { pin, pull: h.pull, debounce: h.debounce, startup: c.startup || "change" }];
    case "potentiometer":
      return ["analog-in", { pin, interval: every, bits: c.bits || "native", send: c.send || "every" }];
    case "divider":
      return [
        "input-device",
        { device: "volt", pin, r1: h.r1, r2: h.r2, calib: h.calib, fullScale: h.fullScale, average: c.average ?? 16, decimals: dec, interval: every },
      ];
    case "ds18b20":
      return temp("ds18b20");
    case "dht":
      return temp(h.model, { dhtOut: signal.key === "humidity" ? "humidity" : "temp" });
    case "ntc":
      return temp("ntc", { beta: h.beta, r0: h.r0, series: h.series, fullScale: h.fullScale });
    case "lm35":
    case "tmp36":
      return temp(part.type, { fullScale: h.fullScale });
    case "mpu6050":
      return [
        "input-device",
        {
          device: "gyro", sda: part.pins.sda, scl: part.pins.scl, address: h.address,
          gyroOut: signal.key, gyroRange: h.gyroRange, accelRange: h.accelRange,
          calibrate: h.calibrate, decimals: dec, interval: every,
        },
      ];
    case "led":
    case "relay":
    case "buzzer":
    case "gpio-out":
      if (signal.key === "brightness") return ["pwm-write", { pin, active: h.active }];
      if (c.mode === "pulse")
        return [
          "pulse",
          { pin, width: c.width ?? 500, active: h.active, retrigger: c.retrigger || "restart", fromPayload: c.fromPayload || "no" },
        ];
      return ["digital-write", { pin, active: h.active, ...(part.type === "relay" ? { strict: true } : {}), ...(h.keep === "keep" && part.type !== "led" && part.type !== "buzzer" ? { keep: "keep" } : {}) }];
    case "rgbled":
      return ["rgb-write", { pin, count: h.count, order: h.order, brightness: h.brightness }];
    case "servo":
      return [
        "output-device",
        {
          device: "servo", pin, servoIn: signal.key, range: h.range, minUs: h.minUs,
          maxUs: h.maxUs, start: h.start, speed: c.speed ?? 0,
        },
      ];
    case "stepper":
      return [
        "output-device",
        {
          device: "stepper", driver: h.driver, pin: part.pins.step, dirPin: part.pins.dir,
          enPin: part.pins.en, in1: part.pins.in1, in2: part.pins.in2, in3: part.pins.in3,
          in4: part.pins.in4, input: signal.key, stepsPerRev: h.stepsPerRev,
          microsteps: h.microsteps, ulnSteps: h.ulnSteps, mmPerRev: h.mmPerRev,
          rpm: c.rpm ?? 60, accel: c.accel ?? 120, idle: h.idle, reverse: h.reverse,
        },
      ];
    case "uart":
      return [
        signal.key === "rx" ? "uart-in" : "uart-out",
        { rx: part.pins.rx, tx: part.pins.tx, mode: h.mode, command: h.command, baud: h.baud, ending: h.ending },
      ];
    case "sdcard": {
      // A C/C++ node that appends each value (lib/sdfw.js fileAppend).
      const path = sdPath(c.file);
      const line = c.stamp === "none" ? "value" : 'String(millis() / 1000.0, 1) + "," + value';
      return [
        "arduino",
        {
          vars: "",
          setup: "",
          message: `if (!fileAppend(${JSON.stringify(path)}, ${line} + "\\n")) message("not written to ${path}: is the SD card in?");`,
          loop: "",
          error: "",
        },
      ];
    }
    case "tftdisplay":
      return [
        "tft-write",
        { ...part.pins, panel: h.panel, rotation: h.rotation, invert: h.invert, line: c.line ?? 0, text: c.text ?? "{{payload}}", size: c.tftSize ?? "2", color: c.color || "white", clear: c.clear || "line", lines: c.lines || "replace" },
      ];
    case "epaper":
      return [
        "tft-write",
        { ...part.pins, bl: -1, panel: h.panel, rotation: h.rotation, invert: "no", refresh: h.refresh, every: h.every, line: c.line ?? 0, text: c.text ?? "{{payload}}", size: c.tftSize ?? "2", color: c.ink === "red" ? "red" : "white", clear: c.clear || "line", lines: c.lines || "replace" },
      ];
    case "i2cdisplay":
      return [
        "output-device",
        {
          device: "i2cdisplay", screen: h.screen, sda: part.pins.sda, scl: part.pins.scl,
          addr: h.addr, line: c.line ?? 0, text: c.text ?? "{{payload}}",
          textSize: c.textSize ?? "1", clear: c.clear || "line", lines: c.lines || "replace",
        },
      ];
  }
  throw Error(`${n.label}: ${part.name} cannot be used by a pin node.`);
}
// What is wrong with a pin node (no signal on its pin, a second reader), or "".
// list = the parts of its chip; others = the other pin nodes of that chip.
function pinNodeProblem(n, list, others = []) {
  const dir = n.type === "pin-in" ? "input" : "output";
  const who = (m) => `${m.label || (m.type === "pin-in" ? "Input pin" : "Output pin")}${m.name ? ` ${m.name}` : ""}`;
  const pin = n.config?.pin;
  if (!Number.isInteger(pin) || pin < 0)
    return `${who(n)}: choose a pin with an ${dir} signal (wire a part to the CPU in Peripheral devices first).`;
  const found = signalOf(n, list);
  if (!found)
    return `${who(n)}: GPIO ${pin} has no ${dir} signal "${n.config.signal || "?"}": wire a part to it in Peripheral devices, or choose another pin.`;
  // (An I2C display may have several Output pin nodes: each writes its own line.)
  const twin = others.find(
    (m) => m.id !== n.id && m.type === n.type && signalOf(m, list)?.part === found.part &&
      (n.type === "pin-in" ? m.config.signal === n.config.signal : !["i2cdisplay", "tftdisplay", "epaper"].includes(found.part.type)),
  );
  if (twin)
    return n.type === "pin-in"
      ? `${who(n)} and ${who(twin)} both read the ${found.signal.label} of GPIO ${pin}: one Input pin node per signal. Keep one and wire its output to every node that needs it.`
      : `${who(n)} and ${who(twin)} both write GPIO ${pin}: one Output pin node per output part. Keep one and wire every value into it.`;
  return "";
}
// The flow with every pin node replaced by today's hardware node, before
// analysis, firmware and the simulator (custom.js expand() works the same way).
// The node keeps its id, name, label, place and types, so MQTT topics, tests,
// the debug console and live values are unchanged. The flow given is not changed.
// The parts each pin node may use: those of its chip. (A multi-chip project keeps
// each chip's parts; the flow the IDE sends for one chip has no `chips`, and only
// that chip's parts.) Parts get their default settings and pins filled in.
function partsByNode(flow) {
  const first = flow.chips?.[0]?.id;
  const chipOfTab = new Map((flow.tabs || []).map((t) => [t.id, t.chip || first]));
  const chipOf = (n) => chipOfTab.get(n.tab) || first;
  const all = (Array.isArray(flow.parts) ? flow.parts : [])
    .filter((p) => Object.hasOwn(PART_TYPES, p?.type))
    .map((p) => {
      const def = PART_TYPES[p.type];
      return {
        ...p,
        pins: { ...Object.fromEntries(def.pins.map((d) => [d.key, d.default])), ...(p.pins || {}) },
        config: { ...Object.fromEntries(def.fields.map((f) => [f.key, f.default])), ...(p.config || {}) },
      };
    });
  const partsOf = (n) =>
    all.filter((p) => !flow.chips?.length || (p.chip || first) === chipOf(n));
  return { chipOf, partsOf };
}
// Saved flows: each pin node's `kind` is the type of the part on its signal.
function syncKinds(flow) {
  if (!flow?.nodes?.some?.(isPinNode)) return;
  const { partsOf } = partsByNode(flow);
  for (const n of flow.nodes)
    if (isPinNode(n) && n.config) {
      const found = signalOf(n, partsOf(n));
      if (found) n.config.kind = found.part.type;
    }
}
function expand(flow) {
  if (!flow?.nodes?.some?.(isPinNode)) return flow;
  const out = structuredClone(flow);
  const { chipOf, partsOf } = partsByNode(out);
  const pinNodes = out.nodes.filter(isPinNode);
  out.nodes = out.nodes.map((n) => {
    if (!isPinNode(n)) return n;
    const list = partsOf(n);
    const why = pinNodeProblem(n, list, pinNodes.filter((m) => chipOf(m) === chipOf(n)));
    if (why) throw Error(why);
    const { part, signal } = signalOf(n, list);
    const [type, config] = lowered(n, part, signal);
    // I/O "sim": the pin's values go to / come from the PC (lib/flow.js simNodes).
    return { ...n, type, config: n.config.io === "sim" ? { ...config, io: "sim" } : config };
  });
  return out;
}
// ═══════════════════════ Converting old flows (step 2d) ═══════════════════════
// Flows saved before the split have hardware nodes in the program. Each one
// becomes a part (Peripheral devices) + an Input pin / Output pin node with the
// same id, name, place and settings: lowered() above gives back the very node
// it was, so the firmware stays the same. Nodes without a part type yet
// (oscilloscope, camera, Peripheral, Display) stay as they are.
const OLD_LABELS = {
  "gpio-watch": "GPIO input (change)",
  "digital-read": "GPIO input",
  "analog-in": "Analog sample",
  "digital-write": "GPIO output",
  "pwm-write": "PWM out",
  pulse: "Pulse",
  "input-device": devices.inputDevice.label,
  "output-device": devices.outputDevice.label,
};
const OLD_TYPES = new Set(Object.keys(OLD_LABELS));
// Only the settings that are there (the part and the pin node fill in the rest).
const pick = (c, keys) =>
  Object.fromEntries(keys.filter((k) => c[k] !== undefined && c[k] !== "").map((k) => [k, c[k]]));
// An old node's part (type, pins, hardware settings), its signal and the pin
// node's program settings; null when there is no part type for it.
function oldToPart(n) {
  const c = n.config || {};
  const one = (type, pin, config, signal, prog, extra = {}) => ({
    type, pins: pick({ pin }, ["pin"]), config, signal, pin, prog, ...extra,
  });
  switch (n.type) {
    // Plain GPIO nodes become the plain GPIO parts. The old GPIO input (change)
    // debounced 50 ms unless set; the GPIO input part's own default is 0, so the
    // debounce goes along always.
    case "gpio-watch":
      return one("gpio-in", c.pin, { ...pick(c, ["pull"]), debounce: c.debounce ?? 50 }, "level", { mode: "change", ...pick(c, ["startup"]) });
    case "digital-read":
      return one("gpio-in", c.pin, pick(c, ["pull"]), "level", { mode: "interval", ...pick(c, ["interval"]) });
    case "analog-in":
      return one("potentiometer", c.pin, {}, "value", pick(c, ["interval", "bits", "send"]));
    case "digital-write":
      return one("gpio-out", c.pin, pick(c, ["active", "keep"]), "on", { mode: "level" });
    case "pwm-write":
      return one("gpio-out", c.pin, pick(c, ["active"]), "brightness", {});
    case "pulse":
      return one("gpio-out", c.pin, pick(c, ["active"]), "on", { mode: "pulse", ...pick(c, ["width", "retrigger", "fromPayload"]) });
    case "input-device": {
      const read = pick(c, ["decimals", "interval"]);
      if (c.device === "temp") {
        const sensor = c.sensor || "ds18b20";
        const prog = { ...read, ...pick(c, ["unit"]) };
        if (sensor === "dht22" || sensor === "dht11")
          return { type: "dht", pins: { data: c.pin }, config: { model: sensor }, signal: c.dhtOut === "humidity" ? "humidity" : "temperature", pin: c.pin, prog };
        if (sensor === "ds18b20")
          return { type: "ds18b20", pins: { data: c.pin }, config: {}, signal: "temperature", pin: c.pin, prog };
        if (!Object.hasOwn(PART_TYPES, sensor)) return null;
        const keys = sensor === "ntc" ? ["beta", "r0", "series", "fullScale"] : ["fullScale"];
        return one(sensor, c.pin, pick(c, keys), "temperature", prog);
      }
      if (c.device === "volt")
        return one("divider", c.pin, pick(c, ["r1", "r2", "calib", "fullScale"]), "volts", { ...read, ...pick(c, ["average"]) });
      if (c.device === "gyro")
        return {
          type: "mpu6050",
          pins: pick(c, ["sda", "scl"]),
          config: pick(c, ["address", "gyroRange", "accelRange", "calibrate"]),
          signal: c.gyroOut || "all",
          pin: c.sda ?? PART_TYPES.mpu6050.pins[0].default,
          prog: read,
        };
      return null; // oscilloscope, camera: no part yet
    }
    case "output-device":
      if (c.device === "servo")
        return one("servo", c.pin, pick(c, ["range", "minUs", "maxUs", "start"]), c.servoIn || "angle", pick(c, ["speed"]));
      if (c.device === "stepper") {
        const uln = c.driver === "uln2003";
        return {
          type: "stepper",
          pins: {
            ...pick({ step: c.pin, dir: c.dirPin, en: c.enPin }, ["step", "dir", "en"]),
            ...pick(c, ["in1", "in2", "in3", "in4"]),
          },
          config: pick(c, ["driver", "stepsPerRev", "microsteps", "ulnSteps", "mmPerRev", "reverse", "idle"]),
          signal: c.input || "angle",
          pin: uln ? c.in1 ?? 25 : c.pin ?? 25,
          prog: pick(c, ["rpm", "accel"]),
        };
      }
      if (c.device === "i2cdisplay")
        return {
          type: "i2cdisplay",
          pins: pick(c, ["sda", "scl"]),
          config: pick(c, ["screen", "addr"]),
          signal: "text",
          pin: c.sda ?? PART_TYPES.i2cdisplay.pins[0].default,
          prog: pick(c, ["line", "text", "textSize", "clear"]),
        };
      return null;
  }
  return null;
}
const isOldNode = (n) => OLD_TYPES.has(n?.type) && !!oldToPart(n);
// A part with its defaults filled in (as partsByNode does).
function withDefaults(p) {
  const def = PART_TYPES[p.type];
  return {
    ...p,
    pins: { ...Object.fromEntries(def.pins.map((d) => [d.key, d.default])), ...(p.pins || {}) },
    config: { ...Object.fromEntries(def.fields.map((f) => [f.key, f.default])), ...(p.config || {}) },
  };
}
// The flow with its old hardware nodes converted: { flow, converted, unwired }.
// unwired = pin nodes whose part could not be added (its pin was taken by
// another part): they show their red error until the user fixes the wiring.
// The flow given is not changed; without old nodes it comes back as it is.
function convert(flow) {
  if (!flow?.nodes?.some?.(isOldNode)) return { flow, converted: 0, unwired: [] };
  const first = flow.chips?.[0]?.id;
  const chipOfTab = new Map((flow.tabs || []).map((t) => [t.id, t.chip || first]));
  const chipOf = (n) => (flow.chips?.length ? chipOfTab.get(n.tab) || first : undefined);
  const partChip = (p) => (flow.chips?.length ? p.chip || first : undefined);
  const list = (Array.isArray(flow.parts) ? flow.parts : [])
    .filter((p) => Object.hasOwn(PART_TYPES, p?.type))
    .map((p) => structuredClone(p));
  const ids = new Set(list.map((p) => p.id));
  const newId = () => {
    let k = 1;
    while (ids.has(`part${k}`)) k++;
    ids.add(`part${k}`);
    return `part${k}`;
  };
  const wiring = (p) => pinsOfPart(withDefaults(p));
  const busAddress = (p) => {
    const c = withDefaults(p).config;
    return p.type === "mpu6050" ? c.address : p.type === "i2cdisplay" ? c.addr : "";
  };
  let converted = 0;
  const unwired = [];
  const nodes = flow.nodes.map((n) => {
    const made = isOldNode(n) && oldToPart(n);
    if (!made) return n;
    converted++;
    const chip = chipOf(n);
    const mine = list.filter((p) => partChip(p) === chip);
    const cand = {
      id: "",
      type: made.type,
      name: (n.label && n.label !== OLD_LABELS[n.type] ? n.label : PART_TYPES[made.type].label).slice(0, 60),
      ...(chip ? { chip } : {}),
      pins: made.pins,
      config: made.config,
    };
    const key = (p) => JSON.stringify([wiring(p), busAddress(p)]);
    // One part for several nodes: a DHT's temperature and humidity, an MPU-6050's
    // channels, the lines of one screen, a button read two ways.
    const same = mine.find((p) => p.type === cand.type && key(p) === key(cand));
    if (!same) {
      const taken = wiring(cand).some((x) =>
        mine.some((p) => wiring(p).some((y) => y.pin === x.pin && !(x.shared && x.shared === y.shared))),
      );
      // A name of its own on its board: "Button / switch 2" (as the IDE adds them).
      const names = new Set(mine.map((p) => p.name));
      for (let k = 2, base = cand.name; names.has(cand.name); k++) cand.name = `${base} ${k}`.slice(0, 60);
      if (taken) unwired.push(n.id);
      else list.push({ ...cand, id: newId() });
    }
    const dir = PART_TYPES[made.type].signals.find((s) => s.key === made.signal)?.dir || "in";
    const type = dir === "in" ? "pin-in" : "pin-out";
    return {
      ...n,
      type,
      label: !n.label || n.label === OLD_LABELS[n.type] ? (dir === "in" ? "Input pin" : "Output pin") : n.label,
      config: { kind: made.type, signal: made.signal, pin: made.pin, ...made.prog },
    };
  });
  const out = { ...flow, nodes };
  if (list.length) out.parts = list;
  return { flow: out, converted, unwired };
}
// For the IDE (/api/catalog): the part types as the Peripheral pane shows them.
const partCatalog = () =>
  Object.fromEntries(
    Object.entries(PART_TYPES).map(([type, d]) => [
      type,
      {
        label: d.label,
        icon: d.icon,
        color: d.color,
        group: d.group,
        help: d.help,
        pins: d.pins,
        fields: d.fields,
        signals: d.signals,
      },
    ]),
  );
module.exports = {
  PART_TYPES,
  GROUPS,
  LIMIT,
  pinsOfPart,
  signalsOfPart,
  validateParts,
  partCatalog,
  PIN_IN_FIELDS,
  PIN_OUT_FIELDS,
  PIN_VAR_NAMES,
  PIN_VAR_TYPES,
  isPinNode,
  signalOf,
  pinNodeProblem,
  syncKinds,
  expand,
  OLD_TYPES,
  isOldNode,
  convert,
};
