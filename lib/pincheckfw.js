// "pins": are there dead pins? Before an automatic test, in Debug builds for ESP32-S3
// boards that can run in Serial I/O mode (lib/iomodefw.js). The result is one line MF:{"pincheck":1,…}, and text.
//
// In Serial I/O mode (built With Simulate, or the jumper on), the program leaves its pins alone, so each one is tried: a weak pull
// both ways, then a short push (the weakest drive, normally 20 µs, 0.5 ms at most, so no
// relay moves) against the level it is held at. What does not give way even to that is
// joined to GND or 3.3 V ("lo" / "hi"); a resistor or a button's capacitor gives way.
// Two pins that follow each other are joined ("join").
// Otherwise nothing is pushed: only the outputs the flow drives are read back
// ("bad": the pin does not have the level the program gives it).
// Pins a peripheral of the chip works (PWM, I2C, the RGB LED…) are left alone ("busy").
const code = ({ pins, outputs }) => `
// ── Pin check ("pins", lib/pincheckfw.js) ──
#include "soc/gpio_reg.h"
#include "soc/gpio_sig_map.h"
static const uint8_t MF_PC[] = { ${pins.length ? pins.join(", ") : "255"} };
static const uint8_t MF_PC_OUT[] = { ${outputs.length ? outputs.join(", ") : "255"} };
static portMUX_TYPE mfPcMux = portMUX_INITIALIZER_UNLOCKED;
static bool mfPcPlain(uint8_t p) { return (REG_READ(GPIO_FUNC0_OUT_SEL_CFG_REG + 4 * p) & GPIO_FUNC0_OUT_SEL_M) == SIG_GPIO_OUT_IDX; }
static bool mfPcBit(uint32_t low, uint32_t high, uint8_t p) { return ((p < 32 ? low >> p : high >> (p - 32)) & 1) != 0; }
// Pushes pin p to level v until it gets there (0.5 ms at most); seen: the levels of all pins then.
static bool mfPcPush(uint8_t p, int v, uint64_t& seen) {
  gpio_num_t g = (gpio_num_t)p;
  portENTER_CRITICAL(&mfPcMux);
  gpio_set_level(g, v);
  gpio_set_direction(g, GPIO_MODE_INPUT_OUTPUT);
  delayMicroseconds(20);
  for (int k = 0; k < 24 && gpio_get_level(g) != v; k++) delayMicroseconds(20);
  bool ok = gpio_get_level(g) == v;
  seen = (uint64_t)REG_READ(GPIO_IN_REG) | ((uint64_t)REG_READ(GPIO_IN1_REG) << 32);
  gpio_set_level(g, !v); // back to where it was
  if (ok) { delayMicroseconds(20); for (int k = 0; k < 24 && gpio_get_level(g) == v; k++) delayMicroseconds(20); }
  gpio_set_direction(g, GPIO_MODE_INPUT);
  portEXIT_CRITICAL(&mfPcMux);
  return ok;
}
static void mfPcAdd(String& s, const String& v) { if (s.length()) s += ","; s += v; }
String mfPinCheck() {
  String busy, text;
  if (!mfIo) {
    String bad;
    int n = 0;
    for (uint8_t p : MF_PC_OUT) {
      if (p == 255) break;
      if (!mfPcPlain(p) || !mfPcBit(REG_READ(GPIO_ENABLE_REG), REG_READ(GPIO_ENABLE1_REG), p)) { mfPcAdd(busy, String(p)); continue; }
      n++;
      int want = mfPcBit(REG_READ(GPIO_OUT_REG), REG_READ(GPIO_OUT1_REG), p), wrong = 0;
      for (int k = 0; k < 5; k++) { if (gpio_get_level((gpio_num_t)p) != want) wrong++; delayMicroseconds(200); }
      if (wrong == 5) { mfPcAdd(bad, String("[") + p + "," + want + "]"); text += String("\\n  GPIO ") + p + " should be " + (want ? "HIGH" : "LOW") + " but is not"; }
    }
    Serial.println(String("MF:{\\"pincheck\\":1,\\"io\\":0,\\"n\\":") + n + ",\\"bad\\":[" + bad + "],\\"busy\\":[" + busy + "]}");
    return String("pin check: ") + n + " outputs read back" + (text.length() ? text : String(", all have their level")) + "\\n  (all pins: upload With Simulate, or join the jumper and reboot)";
  }
  uint8_t list[sizeof(MF_PC)];
  int n = 0;
  for (uint8_t p : MF_PC) {
    if (p == 255) break;
    if (!mfPcPlain(p)) { mfPcAdd(busy, String(p)); continue; }
    gpio_reset_pin((gpio_num_t)p);
    gpio_set_direction((gpio_num_t)p, GPIO_MODE_INPUT);
    gpio_set_drive_capability((gpio_num_t)p, GPIO_DRIVE_CAP_0);
    list[n++] = p;
  }
  uint64_t dead[2] = { 0, 0 }; // [0]: at LOW, [1]: at HIGH
  uint64_t follow[2][sizeof(MF_PC)] = {}; // the pins at the pushed pin's level
  for (int v = 1; v >= 0; v--) {
    for (int i = 0; i < n; i++) gpio_set_pull_mode((gpio_num_t)list[i], v ? GPIO_PULLDOWN_ONLY : GPIO_PULLUP_ONLY);
    delay(25);
    for (int i = 0; i < n; i++) {
      uint64_t seen = 0;
      if (!mfPcPush(list[i], v, seen)) dead[!v] |= 1ULL << list[i];
      else follow[v][i] = v ? seen : ~seen;
    }
  }
  for (int i = 0; i < n; i++) {
    gpio_set_pull_mode((gpio_num_t)list[i], GPIO_FLOATING);
    gpio_set_drive_capability((gpio_num_t)list[i], GPIO_DRIVE_CAP_DEFAULT);
  }
  String lo, hi, join;
  for (int i = 0; i < n; i++) {
    uint64_t me = 1ULL << list[i];
    if (dead[0] & me) { mfPcAdd(lo, String(list[i])); text += String("\\n  GPIO ") + list[i] + " cannot leave LOW: joined to GND?"; }
    if (dead[1] & me) { mfPcAdd(hi, String(list[i])); text += String("\\n  GPIO ") + list[i] + " cannot leave HIGH: joined to 3.3 V?"; }
    for (int j = i + 1; j < n; j++) {
      uint64_t it = 1ULL << list[j];
      // One goes HIGH and LOW with the other: a pin held by a resistor would stay in one of them.
      if (!((follow[0][i] & follow[1][i] & it) || (follow[0][j] & follow[1][j] & me))) continue;
      mfPcAdd(join, String("[") + list[i] + "," + list[j] + "]");
      text += String("\\n  GPIO ") + list[i] + " and GPIO " + list[j] + " are joined";
    }
  }
  Serial.println(String("MF:{\\"pincheck\\":1,\\"io\\":1,\\"n\\":") + n + ",\\"lo\\":[" + lo + "],\\"hi\\":[" + hi + "],\\"join\\":[" + join + "],\\"busy\\":[" + busy + "]}");
  return String("pin check: ") + n + " pins tried" + (text.length() ? text : String(", none dead, none joined"));
}
`;
const command = '  if (cmd == "pins") return mfPinCheck();\n';
const HELP = " | pins";
// The pins to try: the flow's own and the board's other free ones; not those of hardware
// that keeps working in Serial I/O mode (skip), nor pins that choose how the chip starts.
function pinsFor({ board, used = [], skip = [], jumper = null }) {
  const no = new Set([...skip, jumper]);
  const free = board.gpio.filter((p) => !(p in (board.strapping || {})));
  return [...new Set([...used, ...free])].filter((p) => Number.isInteger(p) && p >= 0 && p < 49 && !no.has(p)).sort((a, b) => a - b);
}
module.exports = { code, command, HELP, pinsFor };
