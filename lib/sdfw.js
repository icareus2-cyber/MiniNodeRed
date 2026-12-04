// SD card part (lib/parts.js "sdcard") and the file functions of C/C++ nodes.
//
// With an SD card part on the board, every C/C++ node can call:
//   fileWrite(path, text)     replace the file with text          → true when written
//   fileAppend(path, text)    add text at the end (made if new)   → true when written
//   fileRead(path)            the whole file as a String (at most 16 KB; "" if missing)
//   fileReadLine(path, n)     line n (0 = first), without its line ending ("" if none)
//   fileLines(path)           the number of lines
//   fileExists(path)  fileSize(path) (−1: missing)  fileRemove(path)
//   fileRename(from, to)      a new name (or folder); fails when "to" exists
//   fileList(dir)             the names in a folder, comma separated (folders end in /)
//   sdReady()                 true when the card was found at start
// Paths start at the card's root: "log.csv" and "/log.csv" are the same file.
// The card is mounted in setup(), before the nodes' own setup() runs. The Output pin
// signal "append a line" lowers to a C/C++ node calling fileAppend (lib/parts.js).
// ESP32 boards: SPI modules (an SPI controller of their own where the chip has two,
// so a W5500 on SPI keeps its bus) or the SD_MMC slot in 1-bit mode (ESP32-CAM,
// Freenove ESP32-S3 CAM). The PC simulator keeps the files in memory (lib/cppsim.js).
const { expectedChip } = require("./chipcheck");

const FUNCTIONS = ["fileWrite", "fileAppend", "fileRead", "fileReadLine", "fileLines", "fileExists", "fileSize", "fileRemove", "fileRename", "fileList", "sdReady"];
const MAX_READ = 16384; // fileRead(): at most this much (RAM)
// The classic ESP32's SD_MMC pins are fixed (IO_MUX); the S3 and P4 route any.
const ESP32_SDMMC = { clk: 14, cmd: 15, d0: 2 };

const partOf = (flow) => (flow.parts || []).find((p) => p.type === "sdcard") || null;
// Code with comments and strings blanked (as lib/nodes.js codeOnly).
const codeOnly = (code) =>
  String(code || "").replace(/\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|"(\\.|[^"\\\n])*"?|'(\\.|[^'\\\n])*'?/g, (m) => m.replace(/[^\n]/g, " "));
const CALL = new RegExp(`\\b(${FUNCTIONS.join("|")})\\s*\\(`);
// The first file function a C/C++ node calls, or null.
function fileCall(n) {
  if (n.type !== "arduino") return null;
  const c = n.config || {};
  return CALL.exec(codeOnly([c.vars, c.setup, c.message, c.loop, c.error].join("\n")))?.[1] || null;
}
const sdmmcChip = (chip) => ["ESP32", "ESP32-S3", "ESP32-P4"].includes(chip);
// The part's pins in use: { cs, sck, miso, mosi } or { clk, cmd, d0 }.
const pinsIn = (p) =>
  p.config.bus === "sdmmc"
    ? { clk: p.pins.clk, cmd: p.pins.cmd, d0: p.pins.d0 }
    : { cs: p.pins.cs, sck: p.pins.sck, miso: p.pins.miso, mosi: p.pins.mosi };

// Errors for the flow on this board (lib/flow.js analyze). pinsOf: lib/nodes.js pinsOf.
function check(flow, board, pinsOf = () => []) {
  const part = partOf(flow);
  const coder = flow.nodes.find(fileCall);
  if (!part) {
    // (A pin node of the part needs the part, so only code can call without one.)
    return coder
      ? [`${coder.label}: ${fileCall(coder)}() needs an SD card: add one from PARTS (PORTS → SD card) and wire it to the board in Peripheral devices.`]
      : [];
  }
  if (board.family !== "esp32")
    return [`${part.name}: SD cards work on ESP32 boards for now, not on ${board.label}.`];
  const errors = [];
  const chip = expectedChip(board);
  const pins = pinsIn(part);
  if (part.config.bus === "sdmmc") {
    if (!sdmmcChip(chip))
      errors.push(`${part.name}: the ${chip} has no SD_MMC controller. Choose Wiring: SPI module.`);
    else if (chip === "ESP32" && Object.entries(ESP32_SDMMC).some(([k, g]) => pins[k] !== g))
      errors.push(`${part.name}: on the ESP32, SD_MMC uses fixed pins: CLK 14, CMD 15, D0 2.`);
  }
  // The board's own slot may use pins the board does not offer for other parts.
  const slot = new Set(Object.values(board.sd || {}).filter(Number.isInteger));
  for (const [key, g] of Object.entries(pins)) {
    if (!(board.gpio || []).includes(g) && !slot.has(g))
      errors.push(`${part.name}: GPIO ${g} (${key.toUpperCase()}) is not a pin of ${board.label}.`);
    else if (key !== "miso" && (board.inputOnly || []).includes(g))
      errors.push(`${part.name}: GPIO ${g} can only read, but ${key.toUpperCase()} drives the card.`);
    for (const n of flow.nodes)
      if (pinsOf(n).some((x) => x.pin === g))
        errors.push(`${part.name} and ${n.label} both use GPIO ${g} (${key.toUpperCase()}): move one of them.`);
  }
  return errors;
}

// Firmware pieces for the part (null when the flow has none): includes, code (file
// scope, before the C/C++ nodes), setup lines.
function firmware(flow, board, f = {}) {
  const part = partOf(flow);
  if (!part || board.family !== "esp32") return null;
  const chip = expectedChip(board);
  const mmc = part.config.bus === "sdmmc";
  const p = pinsIn(part);
  // A second SPI controller where the chip has one (Ethernet keeps SPI); C-series: one.
  const ownSpi = !mmc && ["ESP32", "ESP32-S2", "ESP32-S3", "ESP32-P4"].includes(chip);
  const fs = mmc ? "::SD_MMC" : "::SD";
  const includes = `#include <FS.h>\n${mmc ? "#include <SD_MMC.h>\n" : "#include <SD.h>\n#include <SPI.h>\n"}`;
  const code = `// SD card (${mmc ? `SD_MMC 1-bit: CLK ${p.clk}, CMD ${p.cmd}, D0 ${p.d0}` : `SPI: CS ${p.cs}, SCK ${p.sck}, MISO ${p.miso}, MOSI ${p.mosi}`}) and the file functions of C/C++ nodes.
${ownSpi ? "SPIClass mfSdSpi(HSPI); // its own SPI controller (a W5500 keeps SPI)\n" : ""}namespace mfFile {
bool mfSdOk = false;
const size_t MF_FILE_MAX = ${MAX_READ}; // fileRead() returns at most this much (RAM)
static String mfPath(const String& p) { return p.startsWith("/") ? p : String("/") + p; }
// true when the card was found at start.
bool sdReady() { return mfSdOk; }
static bool mfPut(const String& path, const String& text, bool append) {
  if (!mfSdOk) return false;
  File f = ${fs}.open(mfPath(path), append ? FILE_APPEND : FILE_WRITE);
  if (!f) return false;
  size_t n = f.print(text);
  f.close();
  return n == text.length();
}
// fileWrite(path, x): the file holds x only; fileAppend(path, x): x is added at its end.
bool fileWrite(const String& path, const String& text) { return mfPut(path, text, false); }
bool fileAppend(const String& path, const String& text) { return mfPut(path, text, true); }
bool fileWrite(const String& path, const mfJson::Json& v) { return fileWrite(path, v.text()); }
bool fileAppend(const String& path, const mfJson::Json& v) { return fileAppend(path, v.text()); }
template <typename T> bool fileWrite(const String& path, const T& v) { return fileWrite(path, String(v)); }
template <typename T> bool fileAppend(const String& path, const T& v) { return fileAppend(path, String(v)); }
// The whole file ("" when it is missing), at most MF_FILE_MAX bytes.
String fileRead(const String& path) {
  String s;
  if (!mfSdOk) return s;
  File f = ${fs}.open(mfPath(path), FILE_READ);
  if (!f || f.isDirectory()) return s;
  size_t want = f.size() < MF_FILE_MAX ? f.size() : MF_FILE_MAX;
  s.reserve(want);
  char buf[256];
  while (s.length() < want) {
    size_t room = want - s.length();
    int k = f.read((uint8_t*)buf, room < sizeof(buf) ? room : sizeof(buf));
    if (k <= 0) break;
    s.concat(buf, k);
  }
  f.close();
  return s;
}
// Walks the file's lines: each(line number, text) returns false to stop.
template <typename F> static long mfEachLine(const String& path, F each) {
  if (!mfSdOk) return 0;
  File f = ${fs}.open(mfPath(path), FILE_READ);
  if (!f || f.isDirectory()) return 0;
  long n = 0;
  String line;
  bool go = true;
  while (go && f.available()) {
    int c = f.read();
    if (c == '\\n') { if (line.endsWith("\\r")) line.remove(line.length() - 1); go = each(n++, line); line = ""; }
    else if (line.length() < 1024) line += (char)c;
  }
  if (go && line.length()) { if (line.endsWith("\\r")) line.remove(line.length() - 1); each(n++, line); }
  f.close();
  return n;
}
// Line n (0 = the first) without its line ending; "" when the file is shorter.
String fileReadLine(const String& path, long n) {
  String out;
  mfEachLine(path, [&](long k, const String& line) { if (k == n) { out = line; return false; } return true; });
  return out;
}
long fileLines(const String& path) { return mfEachLine(path, [](long, const String&) { return true; }); }
bool fileExists(const String& path) { return mfSdOk && ${fs}.exists(mfPath(path)); }
// Its size in bytes, −1 when it is missing.
long fileSize(const String& path) {
  if (!mfSdOk) return -1;
  File f = ${fs}.open(mfPath(path), FILE_READ);
  if (!f) return -1;
  long n = f.isDirectory() ? 0 : (long)f.size();
  f.close();
  return n;
}
bool fileRemove(const String& path) { return mfSdOk && ${fs}.remove(mfPath(path)); }
bool fileRename(const String& from, const String& to) { return mfSdOk && ${fs}.rename(mfPath(from), mfPath(to)); }
// The names in a folder, comma separated; folders end in "/".
String fileList(const String& dir = "/") {
  String out;
  if (!mfSdOk) return out;
  File d = ${fs}.open(mfPath(dir));
  if (!d || !d.isDirectory()) return out;
  for (File e = d.openNextFile(); e; e = d.openNextFile()) {
    if (out.length()) out += ",";
    out += e.name();
    if (e.isDirectory()) out += "/";
    e.close();
  }
  d.close();
  return out;
}
}
`;
  const begin = mmc
    ? [
        ...(chip === "ESP32" ? [] : [`SD_MMC.setPins(${p.clk}, ${p.cmd}, ${p.d0});`]),
        `mfFile::mfSdOk = SD_MMC.begin("/sdcard", true); // 1-bit mode`,
      ]
    : [
        `${ownSpi ? "mfSdSpi" : "SPI"}.begin(${p.sck}, ${p.miso}, ${p.mosi}, ${p.cs});`,
        `mfFile::mfSdOk = SD.begin(${p.cs}, ${ownSpi ? "mfSdSpi" : "SPI"});`,
      ];
  const card = mmc ? "SD_MMC" : "SD";
  const setup = [
    "// SD card: mounted before the C/C++ nodes' setup() runs.",
    ...begin,
    `if (mfFile::mfSdOk) Serial.printf("SD card: %llu MB, %llu MB used\\n", ${card}.cardSize() >> 20, ${card}.usedBytes() >> 20);`,
    `else Serial.println(${JSON.stringify(`SD card: not found. Check that a card is in (FAT32) and the wiring (${Object.entries(p).map(([k, g]) => `${k.toUpperCase()} ${g}`).join(", ")}, 3.3 V, GND).`)});`,
  ];
  return { includes, code, setup, terminal: terminal(fs) };
}
// The debug terminal's "sd" command: card state and the root's files.
const terminal = (fs) => `  if (cmd == "sd") {
    if (!mfFile::mfSdOk) return "SD card: not found (send reboot after putting one in)";
    String sub = mfWord(rest);
    if (sub == "cat") {
      String text = mfFile::fileRead(rest);
      return text.length() ? text.substring(0, 400) : String("no file ") + rest + " (or it is empty)";
    }
    if (sub != "" && sub != "ls") return "error: use sd, sd ls <folder> or sd cat <file>";
    String dir = rest.length() ? rest : String("/");
    String list = mfFile::fileList(dir);
    return String("SD card: ") + String((double)${fs}.usedBytes() / 1048576.0, 1) + " of " + String((double)${fs}.totalBytes() / 1048576.0, 1) + " MB used · " + dir + ": " + (list.length() ? list : String("(empty)"));
  }
`;
const HELP = " | sd | sd ls <folder> | sd cat <file>";
module.exports = { FUNCTIONS, MAX_READ, partOf, fileCall, check, firmware, HELP, ESP32_SDMMC };
