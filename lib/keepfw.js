// What the board keeps in its flash across restarts, firmware updates and power cuts.
// ESP32: Preferences (NVS, wear-levelled). ESP8266: EEPROM (one flash sector, shared:
// bytes 0–65 the outputs, 128–1409 the phones' pairings). Other boards: nothing is
// kept (analyze() warns).
//
// 1. "At restart: as it was" (Relay / GPIO output part, the GPIO output node's keep):
//    the output's on / off state is saved (1 s after the last change, so a burst of
//    switching is one write) and set back at boot, before the pin becomes an output.
//    C/C++ nodes read it with keptOn("R1") (the output's name): true when that output
//    keeps its state and was on, so their own state (a relay[] array, the phone
//    panel's switches) starts as the pin does.
//
// 2. Phone pairing (📱 PWA button): each phone's access key belongs to the first phone
//    that uses it. The phone makes up its own code (t, kept on the phone) and sends it
//    with the key; phonePair(key, t, keys) remembers the pair the first time and then
//    accepts the key only with that code, so a copy of the QR code on another phone
//    does nothing. phoneUnpair(key) forgets it (the terminal's "phone unpair N"),
//    phoneIsPaired(key) tells.
//
// Each set of functions is defined when the flow uses it.

const SUPPORTED = new Set(["esp32", "esp8266"]);
const isKept = (n) => n.type === "digital-write" && n.config?.keep === "keep";
const kept = (nodes, family) => (SUPPORTED.has(family) ? nodes.filter(isKept) : []);
const codeOf = (nodes) =>
  nodes
    .filter((n) => n.type === "arduino")
    .map((n) => Object.values(n.config || {}).join("\n"))
    .join("\n");
const usesKeptOn = (nodes) => /\bkeptOn\s*\(/.test(codeOf(nodes));
const usesPairing = (nodes) => /\bphone(Pair|Unpair|IsPaired)\s*\(/.test(codeOf(nodes));
const PAIR_SLOTS = 20; // phones per board (the PWA button allows 20)

function includes(nodes, family) {
  if (!SUPPORTED.has(family) || (!kept(nodes, family).length && !usesPairing(nodes))) return "";
  return family === "esp32" ? "#include <Preferences.h>\n" : "#include <EEPROM.h>\n";
}

// ESP8266: one EEPROM buffer for both.
const eeprom = `// The board's EEPROM (one flash sector): 0–65 outputs that keep their state,
// 128–1409 the phones' pairings.
const int MF_EEPROM_BYTES = 1536;
void mfEepromBegin() {
  static bool begun = false;
  if (begun) return;
  begun = true;
  EEPROM.begin(MF_EEPROM_BYTES);
}
`;

// mfKeptOn(pin) / mfKeep(pin, on) / mfKeepLoop() for the GPIO output nodes, and
// keptOn(name) for C/C++ nodes.
function keepGlobals(nodes, family) {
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
${esp32 ? "Preferences mfKeepPrefs;\n" : ""}void mfKeepBegin() {
  if (mfKeepReady) return;
  mfKeepReady = true;
${
  esp32
    ? `  mfKeepPrefs.begin("mfkeep", false);
  for (int i = 0; i < MF_KEEP_N; i++) {
    uint8_t v = mfKeepPrefs.getUChar((String("p") + MF_KEEP_PINS[i]).c_str(), 0xFF);
    mfKeepVal[i] = mfKeepSaved[i] = v <= 1 ? v : 0xFF;
  }`
    : `  mfEepromBegin();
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

// phonePair / phoneUnpair / phoneIsPaired for C/C++ nodes (the PWA button's switches).
function pairGlobals(nodes, family) {
  if (!usesPairing(nodes)) return "";
  const store = SUPPORTED.has(family);
  const esp32 = family === "esp32";
  const load = !store
    ? "  // This board keeps no pairing in flash: after a restart each key pairs again."
    : esp32
      ? `  mfPairPrefs.begin("mfpair", false);
  for (int i = 0; i < MF_PAIR_N; i++) {
    mfPairKeys[i] = mfPairPrefs.getString((String("k") + i).c_str(), "");
    mfPairCodes[i] = mfPairPrefs.getString((String("t") + i).c_str(), "");
  }`
      : `  mfEepromBegin();
  if (EEPROM.read(128) != 'M' || EEPROM.read(129) != 'P') return; // nothing saved yet
  for (int i = 0; i < MF_PAIR_N; i++) {
    mfPairKeys[i] = mfPairText(130 + i * 64, 40);
    mfPairCodes[i] = mfPairText(130 + i * 64 + 40, 24);
  }`;
  const save = !store
    ? ""
    : esp32
      ? `  mfPairPrefs.putString((String("k") + i).c_str(), key);
  mfPairPrefs.putString((String("t") + i).c_str(), code);`
      : `  EEPROM.write(128, 'M');
  EEPROM.write(129, 'P');
  for (int j = 0; j < 40; j++) EEPROM.write(130 + i * 64 + j, j < (int)key.length() ? key[j] : 0);
  for (int j = 0; j < 24; j++) EEPROM.write(130 + i * 64 + 40 + j, j < (int)code.length() ? code[j] : 0);
  EEPROM.commit();`;
  return `// Phone pairing (📱 PWA button): each access key belongs to the first phone that used
// it, known by the code that phone made up (t). ${
    store ? (esp32 ? 'Preferences (NVS) "mfpair": k<slot>, t<slot>.' : 'EEPROM: "MP" at 128, then 64 bytes a slot (key 40, code 24).') : "Kept in RAM only on this board."
  }
const int MF_PAIR_N = ${PAIR_SLOTS};
String mfPairKeys[MF_PAIR_N];
String mfPairCodes[MF_PAIR_N];
${esp32 ? "Preferences mfPairPrefs;\n" : ""}${
    store && !esp32
      ? `String mfPairText(int at, int len) {
  String s;
  for (int j = 0; j < len; j++) {
    uint8_t c = EEPROM.read(at + j);
    if (c == 0 || c == 0xFF) break;
    s += (char)c;
  }
  return s;
}
`
      : ""
  }void mfPairBegin() {
  static bool begun = false;
  if (begun) return;
  begun = true;
${load}
}
void mfPairPut(int i, const String& key, const String& code) {
  mfPairKeys[i] = key;
  mfPairCodes[i] = code;
${save}
}
// A phone's own code: 8–24 letters and digits.
bool mfPairCodeOk(const String& t) {
  if (t.length() < 8 || t.length() > 24) return false;
  for (unsigned int j = 0; j < t.length(); j++)
    if (!isalnum((unsigned char)t[j])) return false;
  return true;
}
// True when the phone with code t may use key: the key's first phone pairs it.
// keys: the board's keys (",k1,k2,"), so the slot of a removed phone is reused.
bool phonePair(const String& key, const String& t, const String& keys) {
  if (!mfPairCodeOk(t) || key.length() == 0 || key.length() > 40) return false;
  mfPairBegin();
  int empty = -1, stale = -1;
  for (int i = 0; i < MF_PAIR_N; i++) {
    if (mfPairKeys[i] == key) return mfPairCodes[i] == t;
    if (mfPairKeys[i].length() == 0) { if (empty < 0) empty = i; }
    else if (stale < 0 && keys.indexOf(String(",") + mfPairKeys[i] + ",") < 0) stale = i;
  }
  int i = empty >= 0 ? empty : stale;
  if (i < 0) return false;
  mfPairPut(i, key, t);
  return true;
}
// Forgets the phone paired with key: the next phone that uses the key pairs it.
bool phoneUnpair(const String& key) {
  mfPairBegin();
  for (int i = 0; i < MF_PAIR_N; i++)
    if (key.length() && mfPairKeys[i] == key) {
      mfPairPut(i, "", "");
      return true;
    }
  return false;
}
bool phoneIsPaired(const String& key) {
  mfPairBegin();
  for (int i = 0; i < MF_PAIR_N; i++)
    if (key.length() && mfPairKeys[i] == key) return true;
  return false;
}
`;
}

function globals(nodes, family) {
  const eep = family === "esp8266" && (kept(nodes, family).length || usesPairing(nodes)) ? eeprom : "";
  return eep + keepGlobals(nodes, family) + pairGlobals(nodes, family);
}

// The GPIO output node, keeping its state: set back before the pin becomes an
// output (no off pulse), saved whenever it is written.
const keepsOn = (n, f) => isKept(n) && SUPPORTED.has(f?.family);
const level = (n, on) => (n.config.active === "low" ? `${on} ? LOW : HIGH` : `${on} ? HIGH : LOW`);
const setup = (n) =>
  `{ bool on = mfKeptOn(${n.config.pin}); digitalWrite(${n.config.pin}, ${level(n, "on")}); pinMode(${n.config.pin}, OUTPUT); digitalWrite(${n.config.pin}, ${level(n, "on")}); }`;
const body = (n) =>
  n.config.strict // a Relay: only a clear on or off
    ? `{ bool on; if (mfOnOff(value, on)) { digitalWrite(${n.config.pin}, ${level(n, "on")}); mfKeep(${n.config.pin}, on); } }`
    : `{ bool on = !mfOff(value); digitalWrite(${n.config.pin}, ${level(n, "on")}); mfKeep(${n.config.pin}, on); }`;
const loop = () => "mfKeepLoop();";

// analyze(): a board that can't keep them.
const warnings = (nodes, family, boardLabel) => {
  if (SUPPORTED.has(family)) return [];
  const out = [];
  const list = nodes.filter(isKept);
  if (list.length)
    out.push(
      `${list.map((n) => n.name || n.label).join(", ")}: "At restart: as it was" works on ESP32 and ESP8266 boards; on ${boardLabel} ${list.length > 1 ? "these outputs start" : "it starts"} off after every restart.`,
    );
  if (usesPairing(nodes))
    out.push(`Phone pairing: ${boardLabel} keeps the phones' pairings only until it restarts (ESP32 and ESP8266 keep them in flash); after a restart each key pairs with the next phone that uses it.`);
  return out;
};

module.exports = { SUPPORTED, PAIR_SLOTS, isKept, keepsOn, includes, globals, setup, body, loop, warnings };
