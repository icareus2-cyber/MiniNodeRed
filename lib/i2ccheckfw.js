// At start-up (debug builds): does each I2C part of the flow answer on its wires? Without
// it a display that shows nothing could be anything: the wiring, the address, the part or
// the program. The board tells one number per part in its status ("i2c", in the order of
// i2cParts()); the test page says it in words (public/i2csays.js), the terminal too.
//   0 it answers · 1 SDA held low · 2 SCL held low · 3 SDA and SCL swapped
//   - the board's own screen, not looked at · 4:<address> something else answers · 5 nothing answers
const { displayAddr } = require("./devices");
const TYPES = ["i2cdisplay", "mpu6050"];

// builtIn: the board's own screen (board.display); it gets its power later, in mfLcdBegin().
const i2cParts = (flow, builtIn) =>
  (flow.parts || [])
    .filter((p) => TYPES.includes(p.type) && Number.isInteger(p.pins?.sda) && Number.isInteger(p.pins?.scl))
    .map((p) => ({ sda: p.pins.sda, scl: p.pins.scl, addr: Number(p.type === "i2cdisplay" ? displayAddr(p.config || {}) : p.config?.address || 0x68), own: builtIn?.driver === "ssd1306" && p.pins.sda === builtIn.pins.sda && p.pins.scl === builtIn.pins.scl }));

const used = (parts) => parts.some((p) => !p.own);
function globals(parts, esp32) {
  if (!used(parts)) return "";
  return `#include <Wire.h>
// Do the I2C parts answer? One number each (lib/i2ccheckfw.js).
String mfI2cState = "";
static bool mfI2cAnswers(uint8_t a) { Wire.beginTransmission(a); return Wire.endTransmission() == 0; }
static String mfI2cCheckOne(int sda, int scl, uint8_t addr) {
  // Both wires rest high; one that is low has no power behind it, or a short.
  pinMode(sda, INPUT_PULLUP); pinMode(scl, INPUT_PULLUP);
  delay(2);
  if (digitalRead(sda) == LOW) return "1";
  if (digitalRead(scl) == LOW) return "2";
  Wire.begin(sda, scl);
${esp32 ? "  Wire.setTimeOut(20);\n" : ""}  String r = mfI2cAnswers(addr) ? "0" : "";
  for (int a = 0x08; a <= 0x77 && !r.length(); a++) if (mfI2cAnswers(a)) r = String("4:") + a;
${esp32 ? "  Wire.end();\n" : ""}  if (!r.length()) {
    Wire.begin(scl, sda);
${esp32 ? "    Wire.setTimeOut(20);\n" : ""}    r = mfI2cAnswers(addr) ? "3" : "5";
${esp32 ? "    Wire.end();\n" : ""}  }
  return r;
}
void mfI2cCheck() {
${parts.map((p) => `  mfI2cState += String(mfI2cState.length() ? "," : "") + ${p.own ? '"-"' : `mfI2cCheckOne(${p.sda}, ${p.scl}, ${p.addr})`};`).join("\n")}
  Serial.println(String("I2C parts: ") + mfI2cState + " (0 = answers)");
}
`;
}
// jumper: a board in Serial I/O mode has no parts to look for.
const setup = (parts, jumper) => (used(parts) ? `  ${jumper ? "if (!mfIoJumper()) " : ""}mfI2cCheck(); // before the parts start\n` : "");
const status = (parts) => (used(parts) ? ',\\"i2c\\":\\"" + mfI2cState + "\\"' : "");
module.exports = { i2cParts, globals, setup, status };
