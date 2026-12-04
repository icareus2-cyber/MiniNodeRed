// "i2c scan" in the test terminal (debug builds, lib/shellfw.js): finds I2C devices on
// any pin pair, for a display or sensor that does not answer on the pins it was given.
// Every ordered pair of the board's usable pins is tried as SDA/SCL with a few common
// addresses; a pair that answers gets a full 0x08-0x77 scan. When nothing answers, a
// second pass powers a built-in OLED (Vext LOW) and pulses its reset, as Heltec and
// TTGO LoRa boards need, and tries again. The flow's own I2C bus is taken over, so the
// reply asks for a reboot afterwards.
const { expectedChip } = require("./chipcheck");

// Pins never tried, per chip: USB serial and USB, flash and PSRAM (a crash), and
// pins without open-drain output.
const FORBIDDEN = {
  ESP32: [1, 3, 6, 7, 8, 9, 10, 11, 20, 24, 28, 29, 30, 31],
  "ESP32-S2": [19, 20, 26, 27, 28, 29, 30, 31, 32, 43, 44],
  "ESP32-S3": [19, 20, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 43, 44],
  "ESP32-C3": [11, 12, 13, 14, 15, 16, 17, 18, 19],
  "ESP32-C6": [12, 13, 24, 25, 26, 27, 28, 29, 30],
  ESP8266: [1, 3, 6, 7, 8, 9, 10, 11, 16],
};
// Addresses tried on every pair (displays first); a pair with any of them gets a full scan.
const COMMON = [0x3c, 0x3d, 0x27, 0x3f, 0x20, 0x23, 0x29, 0x38, 0x40, 0x44, 0x48, 0x50, 0x57, 0x5a, 0x68, 0x69, 0x76, 0x77, 0x1e, 0x53];
// What usually sits at an address, for the reply.
const NAMES = {
  0x3c: "OLED SSD1306/SH1106",
  0x3d: "OLED SSD1306/SH1106",
  0x27: "LCD backpack PCF8574",
  0x3f: "LCD backpack PCF8574A",
  0x20: "PCF8574/MCP23017",
  0x23: "BH1750 light",
  0x29: "VL53L0X distance",
  0x38: "AHT10/AHT20",
  0x40: "INA219/HTU21/PCA9685",
  0x44: "SHT3x",
  0x48: "ADS1115",
  0x50: "EEPROM",
  0x57: "EEPROM (RTC module)",
  0x5a: "MLX90614",
  0x68: "MPU6050/DS3231",
  0x69: "MPU6050",
  0x76: "BME280/BMP280",
  0x77: "BME280/BMP280",
  0x1e: "HMC5883L",
  0x53: "ADXL345",
};
const HELP = " | i2c scan";

// The pins tried on this board: its GPIOs (and its built-in display's I2C pins),
// less input-only and forbidden ones. null: the chip is not supported.
function scanPins(board) {
  const chip = expectedChip(board);
  if (!chip || !FORBIDDEN[chip]) return null;
  const d = board.display?.pins || {};
  const all = [...new Set([...(board.gpio || []), ...[d.sda, d.scl].filter(Number.isInteger)])];
  const no = new Set([...FORBIDDEN[chip], ...(board.inputOnly || [])]);
  return all.filter((p) => !no.has(p)).sort((a, b) => a - b);
}
// Pins that power or reset a built-in OLED, set before the second pass: the board's
// own, else the usual ones on classic ESP32 OLED boards (Heltec: Vext 21, reset 16).
function powerPins(board) {
  const d = board.display?.pins || {};
  if (board.display?.driver === "ssd1306" || board.display?.driver === "sh1106")
    return { vext: d.vext ?? -1, rst: d.rst ?? -1 };
  if (board.display) return { vext: -1, rst: -1 }; // a SPI screen: leave its pins alone
  return expectedChip(board) === "ESP32" ? { vext: 21, rst: 16 } : { vext: -1, rst: -1 };
}

// C++ at file scope (before mfCommand). Empty when the chip is not supported.
// bus: the flow's I2C buses, given back after the scan: { wire: [sda, scl] | null,
// wire1: [sda, scl] | null }. The ESP32 core (4.0) blocks for ever on a Wire that
// was ended, so a display drawing after the scan would hang the board; and
// Wire.begin() on a running bus keeps its old pins, so the scan ends it first.
function code(board, bus = {}) {
  const pins = scanPins(board);
  if (!pins) return "";
  const esp32 = board.family === "esp32";
  const { vext, rst } = powerPins(board);
  const hex = (a) => "0x" + a.toString(16).toUpperCase().padStart(2, "0");
  return `#include <Wire.h> // i2c scan
${esp32 ? "#include <esp_log.h>\n" : ""}const uint8_t MF_I2C_PINS[] = { ${pins.join(", ")} };
const uint8_t MF_I2C_COMMON[] = { ${COMMON.map(hex).join(", ")} };
static const char* mfI2cName(uint8_t a) {
  switch (a) {
${Object.entries(NAMES)
  .map(([a, n]) => `    case ${hex(Number(a))}: return ${JSON.stringify(n)};`)
  .join("\n")}
  }
  return "";
}
// One probe: 1 a device answered, 0 none, -1 the line is unusable. A probe takes
// ~0.2 ms at 100 kHz; much longer, or a bus error / timeout (4, 5; no device is 2),
// is a line that rises slowly, e.g. GPIO0 with the BOOT button's capacitor
// (measured: 6.6 ms per probe, and false ACKs).
static int mfI2cProbe(uint8_t a) {
  uint32_t t = micros();
  Wire.beginTransmission(a);
  uint8_t e = Wire.endTransmission();
  if (e >= 4 || micros() - t > 3000) return -1;
  return e == 0 ? 1 : 0;
}
// One pass over every ordered pair; skip: a pin left out (it powers the screen).
static int mfI2cPass(String& out, long skipA, long skipB) {
  bool high[sizeof(MF_I2C_PINS)];
  for (size_t i = 0; i < sizeof(MF_I2C_PINS); i++) pinMode(MF_I2C_PINS[i], INPUT_PULLUP);
  delay(2);
  // A line an I2C bus can use idles HIGH (pull-ups); a pin held LOW is something else.
  for (size_t i = 0; i < sizeof(MF_I2C_PINS); i++)
    high[i] = MF_I2C_PINS[i] != skipA && MF_I2C_PINS[i] != skipB && digitalRead(MF_I2C_PINS[i]) == HIGH;
  int found = 0;
  for (size_t s = 0; s < sizeof(MF_I2C_PINS); s++) {
    if (!high[s]) continue;
    for (size_t c = 0; c < sizeof(MF_I2C_PINS); c++) {
      if (c == s || !high[c]) continue;
      uint8_t sda = MF_I2C_PINS[s], scl = MF_I2C_PINS[c];
      Wire.begin(sda, scl);
${esp32 ? "      Wire.setTimeOut(10);\n" : ""}      int any = 0;
      for (size_t k = 0; k < sizeof(MF_I2C_COMMON) && any == 0; k++) any = mfI2cProbe(MF_I2C_COMMON[k]);
      if (any == 1) {
        String list;
        int n = 0;
        bool bad = false;
        // An address counts when it answers twice (a slow line can fake one ACK);
        // an unusable line or nearly every address answering (a short): not a bus.
        for (uint8_t a = 0x08; a <= 0x77 && n < 40 && !bad; a++) {
          int p = mfI2cProbe(a);
          if (p == 1) p = mfI2cProbe(a);
          if (p < 0) bad = true;
          else if (p == 1) {
            n++;
            if (n <= 6) {
              const char* name = mfI2cName(a);
              list += String(n > 1 ? ", " : "") + "0x" + (a < 16 ? "0" : "") + String(a, HEX) + (*name ? String(" (") + name + ")" : String());
            }
          }
        }
        if (bad) n = 0;
        // Nearly every address answering: a line is shorted, not devices.
        if (n > 0 && n < 40) {
          found++;
          out += String("\\nfound SDA ") + sda + " SCL " + scl + ": " + list + (n > 6 ? String(" +") + (n - 6) + " more" : String());
        }
      }
${esp32 ? "      Wire.end();\n" : ""}      pinMode(sda, INPUT_PULLUP); pinMode(scl, INPUT_PULLUP);
      yield();
    }
  }
  return found;
}
// The flow's I2C buses back on their own pins (the scan moved the pins).
static void mfI2cRestore() {
${esp32 ? "  Wire.end();\n" : ""}${bus.wire ? `  Wire.begin(${bus.wire[0]}, ${bus.wire[1]});\n` : ""}${bus.wire1 ? `  Wire1.end();\n  Wire1.begin(${bus.wire1[0]}, ${bus.wire1[1]});\n` : ""}}
static String mfI2cScan() {
${esp32 ? '  esp_log_level_set("i2c.master", ESP_LOG_NONE); // no "NACK" log line per empty address\n  esp_log_level_set("i2c", ESP_LOG_NONE);\n  Wire.end(); // begin() on a running bus would keep its old pins\n' : ""}  unsigned long t0 = millis();
  String out;
  int found = mfI2cPass(out, -1, -1);
  String power;
${
  vext >= 0 || rst >= 0
    ? `  if (!found) {
    // Nothing: power a built-in OLED and reset it, then try again without those pins.
${vext >= 0 ? `    pinMode(${vext}, OUTPUT); digitalWrite(${vext}, LOW); // Vext on\n` : ""}${rst >= 0 ? `    pinMode(${rst}, OUTPUT); digitalWrite(${rst}, LOW); delay(20); digitalWrite(${rst}, HIGH); // reset pulse\n` : ""}    delay(100);
    found = mfI2cPass(out, ${vext}, ${rst});
    power = ${JSON.stringify(
      [vext >= 0 ? `GPIO${vext} LOW (Vext, the screen's power)` : "", rst >= 0 ? `a reset pulse on GPIO${rst}` : ""].filter(Boolean).join(" and "),
    )};
  }
`
    : ""
}${esp32 ? '  esp_log_level_set("i2c.master", ESP_LOG_ERROR);\n  esp_log_level_set("i2c", ESP_LOG_ERROR);\n' : ""}  mfI2cRestore();
${esp32 ? "  mfLoopPauseOk = true; // a pause asked for, not a stall (dev selftest)\n" : ""}  String head = String("i2c scan: ") + sizeof(MF_I2C_PINS) + " pins, " + String((millis() - t0) / 1000.0, 1) + " s";
  if (found) {
    if (power.length()) head += String(" · found only after ") + power + ": the screen needs it";
    return head + out + ${JSON.stringify("\n" + after(bus))};
  }
  return head + "\\nno I2C device answered on any pair of " +
    ${JSON.stringify(pins.join(" "))} + (power.length() ? String(", also with ") + power : String()) +
    ". Check the device's power (3.3 V, GND) and its pull-ups." + ${JSON.stringify(" " + after(bus))};
}
`;
}
// What the reply says about the flow afterwards.
const after = (bus) =>
  (bus.wire || bus.wire1
    ? `The flow's I2C bus${bus.wire && bus.wire1 ? "es are" : " is"} back on ${[bus.wire, bus.wire1]
        .filter(Boolean)
        .map(([a, b]) => `SDA ${a} / SCL ${b}`)
        .join(" and ")}. `
    : "") + "The scanned pins are inputs now: send reboot if the flow drives any of them.";
// The command, inside mfCommand. bus.peripheral: the board is an I2C peripheral
// (Radio in/out over I2C), which the scan would stop.
function command(board, bus = {}) {
  if (bus.peripheral)
    return `  if (cmd == "i2c") return "error: i2c scan would stop this board's I2C peripheral (Radio in/out over I2C)";\n`;
  if (!scanPins(board))
    return `  if (cmd == "i2c") return "error: i2c scan is not available on this chip (ESP32 and ESP8266 boards have it)";\n`;
  return `  if (cmd == "i2c") {
    if (mfWord(rest) != "scan") return "error: use i2c scan";
    return mfI2cScan();
  }
`;
}
module.exports = { code, command, scanPins, powerPins, HELP, NAMES };
