// C++ for PC input emulation (hardware-in-the-loop), an option of debug builds.
// The flow runs on the real chip with real outputs and communication, but input
// nodes read through mfDigitalRead/mfAnalogRead: "emu <pin> <value>" (USB serial or
// MQTT cmd) makes them see the PC's value instead of the pin. Every node reports
// its output as MF:{"n":"<node id>","v":"<value>"} so the IDE can show what the
// real board does (pin circles, Oscilloscope, flashing nodes).
// It is off after every reset: the flow then runs as usual, nothing is reported. "sim on"
// (or any "emu" value) switches it on, "sim off" (or "emu off") hands every input back to
// its pin or sensor and stops the reports. Outputs stay real.
// Input devices (sensors) can be emulated too: "emu node <node id> <value>" makes the
// node send the PC's value at its own interval instead of reading the sensor, until
// "emu node <node id> off" (or "emu off"). Nothing in the flow changes for this.
const PINS = 55; // GPIO 0–54 (ESP32-P4), as pinField allows
// Highest number of node reports per 100 ms: about 200 lines/s keeps 115200 baud
// USB serial (≈ 11 KB/s) from falling behind.
const REPORTS_PER_100MS = 20;
const MAX_VALUE = 64; // report at most this many characters of a value
// With the board's web server (web = true), the latest reports also wait in a ring
// for the IDE over the LAN: GET /mf/trace?after=<seq> (lib/webfw.js).
const RING = 48;
const ring = (web) =>
  web
    ? `// The latest node reports, for the IDE over the LAN (GET /mf/trace?after=<seq>).
const uint8_t MF_RING = ${RING};
uint16_t mfRingNode[MF_RING];
String mfRingVal[MF_RING];
unsigned long mfRingSeq = 0;
String mfTraceJson(unsigned long after) {
  unsigned long from = mfRingSeq > MF_RING ? mfRingSeq - MF_RING : 0;
  if (after > from && after <= mfRingSeq) from = after; // (after > seq: the board restarted)
  String o = String("{\\"seq\\":") + mfRingSeq + ",\\"t\\":[";
  for (unsigned long k = from; k < mfRingSeq; k++) {
    if (k > from) o += ",";
    o += String("{\\"n\\":\\"") + MF_TRACE_IDS[mfRingNode[k % MF_RING]] + "\\",\\"v\\":\\"" + mfRingVal[k % MF_RING] + "\\"}";
  }
  return o + "]}";
}
`
    : "";
const globals = (nodes, web = false) => `
// ── PC input emulation (debug build option) ──
int16_t mfEmu[${PINS}]; // -1 = read the real pin
// Pins set to I/O "Simulated" (Input pin): never read; this value until the PC sets one.
int16_t mfEmuIdle[${PINS}];
// Simulation is on ("sim on", or an "emu" command): node reports are sent only then.
bool mfEmuLive = false;
bool mfEmuAlways = false; // Serial I/O mode (lib/iomodefw.js): it stays on
int mfDigitalRead(uint8_t pin) {
  return pin < ${PINS} && mfEmu[pin] >= 0 ? (mfEmu[pin] ? HIGH : LOW) : digitalRead(pin);
}
int mfAnalogRead(uint8_t pin) {
  return pin < ${PINS} && mfEmu[pin] >= 0 ? mfEmu[pin] : analogRead(pin);
}
// Input devices whose reading comes from the PC (per node, in flow order).
bool mfEmuOn[${Math.max(1, nodes.length)}] = { false };
bool mfEmuLock[${Math.max(1, nodes.length)}] = { false }; // I/O "Simulated": always from the PC
String mfEmuVal[${Math.max(1, nodes.length)}];
const char* const MF_TRACE_IDS[] = { ${nodes.length ? nodes.map((n) => JSON.stringify(n.id)).join(", ") : '""'} };
${ring(web)}// Reports a node's output value to the IDE (rate-limited; excess reports are dropped).
void mfTrace(size_t i, const String& value) {
  if (!mfEmuLive) return; // simulation off: no work, no output
  static unsigned long window = 0;
  static uint8_t sent = 0;
  if (millis() - window >= 100UL) { window = millis(); sent = 0; }
  if (sent >= ${REPORTS_PER_100MS}) return;
  sent++;
  String v;
  for (unsigned int k = 0; k < value.length() && k < ${MAX_VALUE}; k++) {
    char c = value[k];
    if (c == '"' || c == '\\\\') v += '\\\\';
    v += (uint8_t)c < 32 ? ' ' : c;
  }
  Serial.println(String("MF:{\\"n\\":\\"") + MF_TRACE_IDS[i] + "\\",\\"v\\":\\"" + v + "\\"}");${
    web
      ? `
  mfRingNode[mfRingSeq % MF_RING] = i;
  mfRingVal[mfRingSeq % MF_RING] = v;
  mfRingSeq++;`
      : ""
  }
}
`;
// sims: { pins: [[pin, idle value, label]], nodes: [[node index, label]] } — the
// Input pin nodes set to I/O "Simulated" (lib/flow.js simNodes).
const setupFor = (sims = {}) =>
  [
    `for (size_t p = 0; p < ${PINS}; p++) mfEmu[p] = mfEmuIdle[p] = -1;`,
    ...(sims.pins || []).map(
      ([pin, idle, label]) => `mfEmu[${pin}] = mfEmuIdle[${pin}] = ${idle}; // ${label}: simulated (value from the PC)`,
    ),
    ...(sims.nodes || []).map(
      ([i, label]) => `mfEmuOn[${i}] = mfEmuLock[${i}] = true; mfEmuVal[${i}] = "0"; // ${label}: simulated (value from the PC)`,
    ),
  ].join("\n  ");
const setup = setupFor();
// In loop(): an input device's reading, or the PC's value while it is emulated.
const deviceRead = (i, read) =>
  `if (mfEmuOn[${i}]) node${i}(mfEmuVal[${i}]); // value from the PC (emulation)
      else { ${read} }`;
// Test terminal command (inside mfCommand, which provides mfWord and mfInt).
const command = `  if (cmd == "sim") { // the debug simulation: on / off / its state
    String a = mfWord(rest);
    if (a == "on") mfEmuLive = true;
    else if (a == "off") { cmd = "emu"; rest = "off"; }
    else if (a != "") return "error: sim on | sim off";
    if (cmd == "sim") return mfEmuLive ? "sim on: node reports on, inputs take PC values (emu ...); sim off ends it" : "sim off: normal operation";
  }
  if (cmd == "emu") {
    String a = mfWord(rest), b = mfWord(rest);
    if (a != "off" && b != "off") mfEmuLive = true; // the IDE is listening: node reports from now on
    if (a == "" || a == "list") {
      String out = "emu:";
      for (size_t p = 0; p < ${PINS}; p++) if (mfEmu[p] >= 0) out += String(" ") + p + "=" + mfEmu[p];
      for (size_t i = 0; i < MF_NODE_COUNT; i++) if (mfEmuOn[i]) out += String(" ") + MF_NODES[i].id + "=" + mfEmuVal[i];
      return out == "emu:" ? String("emu: none (inputs read the real pins)") : out;
    }
    if (a == "off") {
      mfEmuLive = mfEmuAlways; // (Serial I/O mode keeps it on)
      for (size_t p = 0; p < ${PINS}; p++) mfEmu[p] = mfEmuIdle[p];
      for (size_t i = 0; i < MF_NODE_COUNT; i++) { mfEmuOn[i] = mfEmuLock[i]; if (mfEmuLock[i]) mfEmuVal[i] = "0"; }
      return "emu off (sim off): inputs read the real pins and sensors (simulated ones: back to their start value)";
    }
    // emu node <node id> <value…|off>: an input device sends the PC's value.
    if (a == "node") {
      String v = rest;
      v.trim();
      for (size_t i = 0; i < MF_NODE_COUNT; i++) {
        if (b != MF_NODES[i].id) continue;
        if (v == "" || v == "off") { mfEmuOn[i] = mfEmuLock[i]; return String("emu node ") + b + (mfEmuLock[i] ? " is simulated: keeps its PC value" : " off"); }
        mfEmuOn[i] = true;
        mfEmuVal[i] = v;
        MF_NODES[i].fn(v); // at once, then at the node's interval
        return String("emu node ") + b + " = " + v;
      }
      return String("error: no node '") + b + "' (try nodes)";
    }
    if (!mfInt(a, pin) || pin < 0 || pin >= ${PINS}) return "error: emu <pin> <0-4095|off>";
    if (b == "off") { mfEmu[pin] = mfEmuIdle[pin]; return String("emu ") + pin + (mfEmuIdle[pin] >= 0 ? " is simulated: back to its start value" : " off"); }
    if (!mfInt(b, v) || v < 0 || v > 4095) return "error: emu <pin> <0-4095|off>";
    mfEmu[pin] = v;
    return String("emu ") + pin + " = " + v;
  }
`;
const HELP =
  " | sim [on|off] | emu [<pin> <0-4095|off>] | emu node <node id> <value|off> | emu off";
module.exports = { globals, setup, setupFor, command, deviceRead, HELP, PINS, RING };
