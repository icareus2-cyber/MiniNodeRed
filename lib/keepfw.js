// "At restart: as it was" (Relay / GPIO output part, the GPIO output node's keep):
// the output's on / off state is saved in flash and set back at boot, before the
// pin becomes an output, so a firmware update, a reset or a power cut doesn't turn
// a relay off. ESP32: Preferences (NVS, wear-levelled). ESP8266: EEPROM (one flash
// sector; written 1 s after the last change, so a burst of switching is one write).
// Other boards: the output starts off, as before (analyze() warns).
//
// C/C++ nodes read it with keptOn("R1") (the output's name): true when that output
// keeps its state and was on, so their own state (a relay[] array, the phone panel's
// switches) starts as the pin does. Always defined when a C/C++ node uses it.

const SUPPORTED = new Set(["esp32", "esp8266"]);
const isKept = (n) => n.type === "digital-write" && n.config?.keep === "keep";
const kept = (nodes, family) => (SUPPORTED.has(family) ? nodes.filter(isKept) : []);
const usesKeptOn = (nodes) => nodes.some((n) => n.type === "arduino" && /\bkeptOn\s*\(/.test(Object.values(n.config || {}).join("\n")));

function includes(nodes, family) {
  if (!kept(nodes, family).length) return "";
  return family === "esp32" ? "#include <Preferences.h>\n" : "#include <EEPROM.h>\n";
}

// mfKeptOn(pin) / mfKeep(pin, on) / mfKeepLoop() for the GPIO output nodes, and
// keptOn(name) for C/C++ nodes.
function globals(nodes, family) {
  const list = kept(nodes, family);
  if (!list.length)
    return usesKeptOn(nodes)
      ? `// keptOn(name): no output keeps its state across restarts in this flow (or this board can't).
bool keptOn(const char* name) { (void)name; return false; }
`
      : "";
  const pins = list.map((n) => Number(n.config.pin));
  const names = list.map((n) => JSON.stringify(String(n.name || "")));
  const esp32 = family === "esp32";
  return `// Outputs that keep their state across restarts (At restart: as it was): 0 off, 1 on,
// 0xFF nothing saved yet. ${esp32 ? "Preferences (NVS) \"mfkeep\", key p<GPIO>." : "EEPROM: \"MK\", then one byte per GPIO."}
const int MF_KEEP_N = ${list.length};
const uint8_t MF_KEEP_PINS[MF_KEEP_N] = {${pins.join(", ")}};
const char* const MF_KEEP_NAMES[MF_KEEP_N] = {${names.join(", ")}};
uint8_t mfKeepVal[MF_KEEP_N];
uint8_t mfKeepSaved[MF_KEEP_N];
bool mfKeepReady = false;
bool mfKeepDirty = false;
unsigned long mfKeepAt = 0;
${esp32 ? "Preferences mfKeepPrefs;\n" : "const int MF_KEEP_BYTES = 2 + 64;\n"}void mfKeepBegin() {
  if (mfKeepReady) return;
  mfKeepReady = true;
${
  esp32
    ? `  mfKeepPrefs.begin("mfkeep", false);
  for (int i = 0; i < MF_KEEP_N; i++) {
    uint8_t v = mfKeepPrefs.getUChar((String("p") + MF_KEEP_PINS[i]).c_str(), 0xFF);
    mfKeepVal[i] = mfKeepSaved[i] = v <= 1 ? v : 0xFF;
  }`
    : `  EEPROM.begin(MF_KEEP_BYTES);
  bool ok = EEPROM.read(0) == 'M' && EEPROM.read(1) == 'K';
  for (int i = 0; i < MF_KEEP_N; i++) {
    uint8_t v = ok ? EEPROM.read(2 + MF_KEEP_PINS[i]) : 0xFF;
    mfKeepVal[i] = mfKeepSaved[i] = v <= 1 ? v : 0xFF;
  }`
}
}
int mfKeepIndex(int pin) {
  for (int i = 0; i < MF_KEEP_N; i++)
    if (MF_KEEP_PINS[i] == pin) return i;
  return -1;
}
// Was the output on this pin on when the board last saved it?
bool mfKeptOn(int pin) {
  mfKeepBegin();
  int i = mfKeepIndex(pin);
  return i >= 0 && mfKeepVal[i] == 1;
}
// The output was just written: saved 1 s after the last change (mfKeepLoop).
void mfKeep(int pin, bool on) {
  mfKeepBegin();
  int i = mfKeepIndex(pin);
  if (i < 0 || mfKeepVal[i] == (on ? 1 : 0)) return;
  mfKeepVal[i] = on ? 1 : 0;
  mfKeepDirty = true;
  mfKeepAt = millis();
}
void mfKeepLoop() {
  if (!mfKeepDirty || millis() - mfKeepAt < 1000) return;
  mfKeepDirty = false;
${
  esp32
    ? `  for (int i = 0; i < MF_KEEP_N; i++)
    if (mfKeepVal[i] != mfKeepSaved[i]) {
      mfKeepPrefs.putUChar((String("p") + MF_KEEP_PINS[i]).c_str(), mfKeepVal[i]);
      mfKeepSaved[i] = mfKeepVal[i];
    }`
    : `  EEPROM.write(0, 'M');
  EEPROM.write(1, 'K');
  for (int i = 0; i < MF_KEEP_N; i++) {
    EEPROM.write(2 + MF_KEEP_PINS[i], mfKeepVal[i]);
    mfKeepSaved[i] = mfKeepVal[i];
  }
  EEPROM.commit(); // one sector write for every output`
}
}
// C/C++ nodes: keptOn("R1") is true when the output named R1 keeps its state and
// was on, so their own state starts as the pin does.
bool keptOn(const char* name) {
  for (int i = 0; i < MF_KEEP_N; i++)
    if (strcmp(MF_KEEP_NAMES[i], name) == 0) return mfKeptOn(MF_KEEP_PINS[i]);
  return false;
}
`;
}

// The GPIO output node, keeping its state: set back before the pin becomes an
// output (no off pulse), saved whenever it is written.
const keepsOn = (n, f) => isKept(n) && SUPPORTED.has(f?.family);
const level = (n, on) => (n.config.active === "low" ? `${on} ? LOW : HIGH` : `${on} ? HIGH : LOW`);
const setup = (n) =>
  `{ bool on = mfKeptOn(${n.config.pin}); digitalWrite(${n.config.pin}, ${level(n, "on")}); pinMode(${n.config.pin}, OUTPUT); digitalWrite(${n.config.pin}, ${level(n, "on")}); }`;
const body = (n) => `{ bool on = !mfOff(value); digitalWrite(${n.config.pin}, ${level(n, "on")}); mfKeep(${n.config.pin}, on); }`;
const loop = () => "mfKeepLoop();";

// analyze(): a board that can't keep it.
const warnings = (nodes, family, boardLabel) => {
  const list = nodes.filter(isKept);
  if (!list.length || SUPPORTED.has(family)) return [];
  return [
    `${list.map((n) => n.name || n.label).join(", ")}: "At restart: as it was" works on ESP32 and ESP8266 boards; on ${boardLabel} ${list.length > 1 ? "these outputs start" : "it starts"} off after every restart.`,
  ];
};

module.exports = { SUPPORTED, isKept, keepsOn, includes, globals, setup, body, loop, warnings };
