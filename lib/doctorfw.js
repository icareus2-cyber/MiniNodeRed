// Board Doctor (the Diagnostic program, page /diagnostic): self-tests, pin control and
// speed tests in a debug build for ESP32-S3 boards and the 30-pin ESP32-C3, switched on with settings.doctor.
// "doctor <command>" in the test terminal (USB serial, MQTT cmd, Bluetooth) answers one
// JSON line of fewer than 480 characters (an MQTT reply's limit); "menu", a number or
// "auto" answer in plain text, for a person with any serial monitor.
const { boards, publicBoards } = require("./boards");
const { TESTS, SPEEDS } = require("../public/diagnostic/core");
const PSRAM = ["auto", "none", "opi", "enabled"]; // enabled = quad PSRAM
// What differs between the chips. uart: the serial monitor's pins; flash: not on headers.
// adc: ADC1's pins, first and last; boot: the BOOT button; pwm: LEDC channels.
const CHIPS = {
  esp32s3: { name: "ESP32-S3", model: "CHIP_ESP32S3", cores: 2, strapping: [0, 3, 45, 46], usb: [19, 20], uart: [43, 44], flash: [26, 27, 28, 29, 30, 31, 32, 33, 34], octal: [35, 36, 37], adc: [1, 10], boot: 0, pwm: 8, psram: true },
  esp32c3: { name: "ESP32-C3", model: "CHIP_ESP32C3", cores: 1, strapping: [2, 8, 9], usb: [18, 19], uart: [20, 21], flash: [11, 12, 13, 14, 15, 16, 17], octal: [], adc: [0, 4], boot: 9, pwm: 6, psram: false },
};
const chipOf = (b) => CHIPS[/:(esp32s3|esp32c3)\b/.exec(b?.fqbn || "")?.[1]];
const supports = (b) => !!b && b.family === "esp32" && b.wifi !== false && (chipOf(b) === CHIPS.esp32s3 || b === boards["esp32c3-dual"]);
// settings.doctor, checked; null when off.
function options(doctor, boardId) {
  if (!doctor) return null;
  if (!supports(boards[boardId]))
    throw Error(`Board Doctor runs on ESP32-S3 boards and the 30-pin ESP32-C3; ${boards[boardId]?.label || boardId} is not one of them.`);
  const psram = doctor.psram ?? "auto";
  if (!PSRAM.includes(psram)) throw Error("Board Doctor: PSRAM must be auto, none, opi or enabled.");
  return { psram: chipOf(boards[boardId]).psram ? psram : "auto" }; // (a choice left from another board)
}
const fqbnOptions = (o) => (o && o.psram !== "auto" ? [`PSRAM=${o.psram === "none" ? "disabled" : o.psram}`] : []);
// The pins the doctor may use: those of the board's headers (a camera board's camera
// pins too: they are free while no camera is plugged in). all: the page's buttons
// (strapping pins too); safe: the automatic pin check and the drive test.
function pins(boardId, o) {
  const board = boards[boardId];
  const chip = chipOf(board);
  const look = publicBoards().find((b) => b.id === boardId)?.look;
  const header = [...(look?.left || []), ...(look?.right || [])].map((l) => /:(\d+)$/.exec(l)?.[1]).filter(Boolean).map(Number);
  const gpio = [...new Set(header.length ? header : board.gpio)].sort((a, b) => a - b);
  const noOctal = o?.psram === "none" || o?.psram === "enabled";
  const all = gpio.filter((p) => ![...chip.usb, ...chip.uart, ...chip.flash].includes(p) && (noOctal || !chip.octal.includes(p)));
  return { all, safe: all.filter((p) => !chip.strapping.includes(p)) };
}
const includes = `#include <esp_system.h>
#include <esp_flash.h>
#include <esp_mac.h>
#include <esp_partition.h>
#include <esp_ota_ops.h>
#include <esp_heap_caps.h>
#include <esp_chip_info.h>
#include <esp_timer.h>
#include <esp_rom_crc.h>
#include <esp_cpu.h>
#include <esp_random.h>
#include <esp_bt.h>
#include <esp_idf_version.h>
#include <Preferences.h>
#include <Wire.h>
#include <soc/soc_caps.h>
#if SOC_PCNT_SUPPORTED
#include <driver/pulse_cnt.h>
#endif
`;
// Before the node functions: the C/C++ node passes Bluetooth lines to it.
const globals = "String mfDoctorLine(String line);\n";
const c = (s) => JSON.stringify(s);
// After the globals, before the test terminal (whose mfCommand calls mfDoctor).
function code({ board, boardId, options: o, online, net, otaMqtt, host, port, i2c, phone }) {
  const { all, safe } = pins(boardId, o);
  const chip = chipOf(board);
  return (
    String.raw`
// ── Board Doctor (lib/doctorfw.js) ──
String mfCommand(String line);
static const uint8_t MF_DR_ALL[] = { ${all.join(", ")} };
static const uint8_t MF_DR_SAFE[] = { ${safe.join(", ")} };
static char mfDrMode[49]; // how a pin was set: 0 free, h l b(link) P(WM) i u d a
static int mfDrDuty[49];
static bool mfDrIs(const uint8_t* list, size_t n, long p) { for (size_t i = 0; i < n; i++) if (list[i] == p) return true; return false; }
static String mfDrWord(String& rest) {
  rest.trim();
  int sp = rest.indexOf(' ');
  String w = sp < 0 ? rest : rest.substring(0, sp);
  rest = sp < 0 ? String() : rest.substring(sp + 1);
  rest.trim();
  return w;
}
static bool mfDrInt(const String& s, long& out) { if (!s.length()) return false; char* e; out = strtol(s.c_str(), &e, 10); return *e == 0; }
struct MfDrJ {
  String s = "{"; bool any = false;
  MfDrJ& k(const char* n) { if (any) s += ','; any = true; s += '"'; s += n; s += "\":"; return *this; }
  MfDrJ& str(const char* n, const String& v) {
    k(n); s += '"';
    for (size_t i = 0; i < v.length(); i++) { char ch = v[i]; if (ch == '"' || ch == '\\') s += '\\'; s += (unsigned char)ch < 32 ? ' ' : ch; }
    s += '"'; return *this;
  }
  MfDrJ& num(const char* n, double v, int dec = 0) { k(n); s += String(v, (unsigned int)dec); return *this; }
  MfDrJ& raw(const char* n, const String& v) { k(n); s += v; return *this; }
  String end() { return s + "}"; }
};
static String mfDrError(const String& why) { return MfDrJ().str("dr", "error").str("d", why).end(); }
// A test's result. r: pass, warn, fail or skip.
struct MfDr { const char* r; String d; };
static String mfDrMB(double b) { return String(b / 1048576.0, 0) + " MB"; }
static const char* mfDrResetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power-on";
    case ESP_RST_EXT: return "reset button";
    case ESP_RST_SW: return "software restart";
    case ESP_RST_PANIC: return "crash";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog (program hung)";
    case ESP_RST_DEEPSLEEP: return "deep sleep";
    case ESP_RST_BROWNOUT: return "brownout (weak power supply)";
    case ESP_RST_USB: return "USB";
    default: return "unknown";
  }
}
static uint32_t mfDrFlashSize() { uint32_t size = 0; esp_flash_get_physical_size(esp_flash_default_chip, &size); return size; }
static MfDr mfDrChip() {
  esp_chip_info_t ci; esp_chip_info(&ci);
  uint32_t real = mfDrFlashSize(), want = ESP.getFlashChipSize();
  String d = String(ESP.getChipModel()) + " revision " + (ci.revision / 100) + "." + (ci.revision % 100) + ", " + ci.cores + " core${chip.cores > 1 ? "s" : ""}, flash " + mfDrMB(real);
  if (ci.model != ${chip.model}) return { "fail", d + ": not an ${chip.name}" };
  if (ci.cores != ${chip.cores}) return { "fail", d + ": ${chip.cores} expected" };
  if (real < want) return { "fail", d + ", but this program is built for " + mfDrMB(want) };
  return { "pass", d };
}
static MfDr mfDrReset() {
  esp_reset_reason_t r = esp_reset_reason();
  bool bad = r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT || r == ESP_RST_BROWNOUT;
  return { bad ? "warn" : "pass", mfDrResetReason() };
}
// CRC-32 bit by bit: integer arithmetic with a known answer.
static uint32_t mfDrCrc(const uint8_t* p, size_t n) {
  uint32_t v = 0xFFFFFFFFu;
  while (n--) { v ^= *p++; for (int k = 0; k < 8; k++) v = (v >> 1) ^ ((v & 1) ? 0xEDB88320u : 0); }
  return ~v;
}
static MfDr mfDrCpu() {
  bool crc = mfDrCrc((const uint8_t*)"123456789", 9) == 0xCBF43926u;
  volatile uint64_t a = 123456789ULL; // volatile: the chip calculates, not the compiler
  bool mul = a * 987654321ULL == 121932631112635269ULL;
  volatile int32_t x = -1000003;
  bool div = x / 17 == -58823 && x % 17 == -12;
  volatile float f = 2.0f;
  bool fl = fabsf(sqrtf(f) - 1.4142135f) < 1e-6f && fabsf(f * 3.25f / 1.625f - 4.0f) < 1e-6f;
  volatile double g = 0.5;
  bool db = fabs(sin(g) * sin(g) + cos(g) * cos(g) - 1.0) < 1e-12;
  String bad = String(crc ? "" : " CRC") + (mul ? "" : " multiply") + (div ? "" : " divide") + (fl ? "" : " float") + (db ? "" : " double");
  return bad.length() ? MfDr{ "fail", "wrong answer:" + bad } : MfDr{ "pass", "all answers right" };
}
struct MfDrJob { volatile uint32_t out; volatile int core; volatile bool done; };
static uint32_t mfDrWork() { uint32_t v = 1; for (uint32_t i = 0; i < 200000; i++) v = v * 1664525u + 1013904223u + (v >> 13); return v; }
static MfDr mfDrCores() {
  static MfDrJob jobs[2] = {};
  for (int k = 0; k < ${chip.cores}; k++) {
    jobs[k].done = false; jobs[k].core = -1;
    if (xTaskCreatePinnedToCore([](void* p) {
          MfDrJob* j = (MfDrJob*)p;
          j->core = xPortGetCoreID(); j->out = mfDrWork(); j->done = true;
          vTaskDelete(NULL);
        }, "doctor", 4096, &jobs[k], 1, NULL, k) != pdPASS) return { "fail", String("core ") + k + " did not start a task" };
  }
  unsigned long t0 = millis();
  while (!(${chip.cores > 1 ? "jobs[0].done && jobs[1].done" : "jobs[0].done"}) && millis() - t0 < 3000) delay(2);
  uint32_t want = mfDrWork();
  for (int k = 0; k < ${chip.cores}; k++) {
    if (!jobs[k].done) return { "fail", String("core ") + k + " did not finish" };
    if (jobs[k].core != k || jobs[k].out != want) return { "fail", String("core ") + k + ": wrong answer" };
  }
  return { "pass", "${chip.cores > 1 ? "core 0 and core 1 agree" : "its one core gives the right answer"}" };
}
static MfDr mfDrClock() {
  int64_t t0 = esp_timer_get_time();
  uint32_t c0 = esp_cpu_get_cycle_count();
  while (esp_timer_get_time() - t0 < 50000) {}
  uint32_t cycles = esp_cpu_get_cycle_count() - c0;
  double mhz = cycles / (double)(esp_timer_get_time() - t0), want = ESP.getCpuFreqMHz();
  bool ok = fabs(mhz - want) < want * 0.01;
  return { ok ? "pass" : "fail", String(mhz, 1) + " MHz measured, " + String(want, 0) + " MHz expected" };
}
static MfDr mfDrHeap() {
  size_t f = heap_caps_get_free_size(MALLOC_CAP_INTERNAL), m = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
  String d = String(f / 1024) + " KB free, lowest " + (m / 1024) + " KB";
  if (!heap_caps_check_integrity_all(false)) return { "fail", "damaged memory blocks, " + d };
  return { f < 30720 ? "warn" : "pass", d };
}
// Four patterns through n words: alternating bits, their inverse, the address, its inverse.
static bool mfDrPattern(volatile uint32_t* m, size_t n) {
  for (int k = 0; k < 4; k++) {
    auto v = [&](size_t i) -> uint32_t { uint32_t x = k < 2 ? 0x55555555u : (uint32_t)i * 2654435761u; return k & 1 ? ~x : x; };
    for (size_t i = 0; i < n; i++) m[i] = v(i);
    for (size_t i = 0; i < n; i++) if (m[i] != v(i)) return false;
  }
  return true;
}
static MfDr mfDrRam() {
  size_t tested = 0;
  bool ok = true;
  void* held[8]; int n = 0;
  // Several pieces, so different chips of RAM are covered; 40 KB stays free for the radios.
  while (n < 8) {
    size_t big = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    size_t spare = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (spare < 49152) break;
    size_t size = min(min(big, spare - 40960), (size_t)32768) & ~3u;
    if (size < 4096) break;
    void* p = heap_caps_malloc(size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (!p) break;
    held[n++] = p;
    if (!mfDrPattern((volatile uint32_t*)p, size / 4)) ok = false;
    tested += size;
  }
  while (n) heap_caps_free(held[--n]);
  if (!tested) return { "warn", "too little free memory to test" };
  return { ok ? "pass" : "fail", String(tested / 1024) + " KB, 4 patterns" + (ok ? "" : ": wrong value read back") };
}
static MfDr mfDrPsram() {
  size_t size = ESP.getPsramSize();
  if (!size) return ${o.psram === "opi" || o.psram === "enabled" || /PSRAM=(opi|enabled)/.test(board.fqbn) ? `{ "fail", "this program expects PSRAM, but none was found" }` : chip.psram ? `{ "skip", "not used by this program (choose the PSRAM type in Update to test it)" }` : `{ "skip", "the ${chip.name} has none" }`};
  size_t n = heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM) & ~3u;
  uint32_t* m = n ? (uint32_t*)heap_caps_malloc(n, MALLOC_CAP_SPIRAM) : nullptr;
  if (!m) return { "fail", "no free PSRAM" };
  bool ok = true;
  // The whole block at once (address, then its inverse), so mixed-up addresses show too.
  for (int k = 0; k < 2 && ok; k++) {
    for (size_t i = 0; i < n / 4; i++) { uint32_t x = (uint32_t)i * 2654435761u; m[i] = k ? ~x : x; if (!(i & 0xFFFF)) delay(1); }
    for (size_t i = 0; i < n / 4; i++) {
      uint32_t x = (uint32_t)i * 2654435761u;
      if (m[i] != (k ? ~x : x)) { ok = false; break; }
      if (!(i & 0xFFFF)) delay(1);
    }
  }
  heap_caps_free(m);
  return { ok ? "pass" : "fail", mfDrMB(size) + ", " + String(n / 1024) + " KB tested" + (ok ? "" : ": wrong value read back") };
}
static bool mfDrFlashCrc(uint32_t& out) {
  const esp_partition_t* p = esp_ota_get_running_partition();
  uint8_t* b = (uint8_t*)heap_caps_malloc(4096, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  if (!p || !b) { free(b); return false; }
  bool ok = true;
  out = 0;
  for (size_t at = 0; at < 524288 && at < p->size; at += 4096) {
    if (esp_flash_read(esp_flash_default_chip, b, p->address + at, 4096) != ESP_OK) { ok = false; break; }
    out = esp_rom_crc32_le(out, b, 4096);
  }
  free(b);
  return ok;
}
static MfDr mfDrFlash() {
  uint32_t a = 0, b = 1;
  if (!mfDrFlashCrc(a) || !mfDrFlashCrc(b)) return { "fail", "reading failed" };
  return a == b ? MfDr{ "pass", "512 KB read twice, the same" } : MfDr{ "fail", "two readings differ" };
}
// The last 4 KB of the spare program slot (the one the next update writes): saved first,
// put back after. The running program is never touched.
static MfDr mfDrFlashRw() {
${otaMqtt ? '  if (mfOta.active) return { "skip", "an update is running" };\n' : ""}  const esp_partition_t* p = esp_ota_get_next_update_partition(NULL);
  if (!p || p == esp_ota_get_running_partition()) return { "skip", "no spare program slot" };
  size_t at = p->size - 4096;
  uint8_t* keep = (uint8_t*)malloc(4096);
  uint8_t* b = (uint8_t*)malloc(4096);
  if (!keep || !b) { free(keep); free(b); return { "warn", "too little free memory" }; }
  const char* bad = nullptr;
  if (esp_partition_read(p, at, keep, 4096) != ESP_OK) bad = "reading failed";
  else {
    if (esp_partition_erase_range(p, at, 4096) != ESP_OK || esp_partition_read(p, at, b, 4096) != ESP_OK) bad = "erasing failed";
    for (int i = 0; !bad && i < 4096; i++) if (b[i] != 0xFF) bad = "not erased";
    if (!bad) {
      for (int i = 0; i < 4096; i++) b[i] = (uint8_t)(i * 167 + (i >> 8));
      if (esp_partition_write(p, at, b, 4096) != ESP_OK || esp_partition_read(p, at, b, 4096) != ESP_OK) bad = "writing failed";
      for (int i = 0; !bad && i < 4096; i++) if (b[i] != (uint8_t)(i * 167 + (i >> 8))) bad = "wrong value read back";
    }
    // Put back.
    bool blank = true;
    for (int i = 0; i < 4096; i++) if (keep[i] != 0xFF) { blank = false; break; }
    esp_err_t e = esp_partition_erase_range(p, at, 4096);
    if (e == ESP_OK && !blank) e = esp_partition_write(p, at, keep, 4096);
    if (e != ESP_OK && !bad) bad = "could not be put back";
  }
  free(keep); free(b);
  return bad ? MfDr{ "fail", bad } : MfDr{ "pass", "4 KB erased, written and checked" };
}
static MfDr mfDrNvs() {
  Preferences prefs;
  if (!prefs.begin("mfdoctor", false)) return { "fail", "cannot open the settings area" };
  uint32_t v = esp_random();
  bool ok = prefs.putUInt("t", v) == 4 && prefs.getUInt("t", ~v) == v;
  prefs.remove("t");
  prefs.end();
  return { ok ? "pass" : "fail", ok ? "stored and read back" : "wrong value read back" };
}
static MfDr mfDrRng() {
  int ones = 0, same = 0;
  uint32_t last = esp_random();
  for (int i = 0; i < 256; i++) { uint32_t v = esp_random(); ones += __builtin_popcount(v); if (v == last) same++; last = v; }
  double pct = ones * 100.0 / (256 * 32);
  bool ok = pct > 45 && pct < 55 && same < 3;
  return { ok ? "pass" : "fail", String(pct, 1) + " % ones" };
}
static MfDr mfDrTemp() {
  float t = temperatureRead();
  if (!isfinite(t) || t < -30 || t > 125) return { "fail", "no sensible reading" };
  return { t > 80 ? "warn" : "pass", String(t, 1) + " C" + (t > 80 ? ": hot" : "") };
}
static MfDr mfDrWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    int r = WiFi.RSSI();
    return { r < -80 ? "warn" : "pass", String("connected, IP ") + WiFi.localIP().toString() + ", signal " + r + " dBm" + (r < -80 ? " (weak)" : "") };
  }
  ${online ? "WiFi.disconnect(); delay(100); // a connection attempt would block the scan" : "WiFi.mode(WIFI_STA); delay(100);"}
  int n = WiFi.scanNetworks();
  int best = -127;
  for (int i = 0; i < n; i++) if (WiFi.RSSI(i) > best) best = WiFi.RSSI(i);
  WiFi.scanDelete();
  ${online ? "WiFi.begin(MF_SSID, MF_PASS);" : "WiFi.mode(WIFI_OFF);"}
  if (n < 0) return { "fail", "the scan did not work" };
  if (!n) return { "warn", "no networks found: check the antenna, or none is near" };
  return { ${online ? '"warn"' : '"pass"'}, String(n) + " networks, strongest " + best + " dBm${online ? "; not connected: check the WiFi name and password" : ""}" };
}
static MfDr mfDrBle() {
  ${phone ? `bool on = esp_bt_controller_get_status() == ESP_BT_CONTROLLER_STATUS_ENABLED;
  return { on ? "pass" : "fail", on ? (mfPhoneConnected() ? "running, a device is connected" : "running, waiting for a device") : "the Bluetooth controller did not start" };` : `return { "skip", "not in this program" };`}
}
static bool mfDrLedc(int p) { return mfDrMode[p] == 'P' || mfDrMode[p] == 'W'; } // PWM, or a square wave
static void mfDrFree(int p) { if (mfDrLedc(p)) ledcDetach(p); pinMode(p, INPUT); mfDrMode[p] = 0; }
static MfDr mfDrPins() {
  String low, high, own;
  int n = 0, good = 0;
  for (uint8_t p : MF_DR_SAFE) {
    if (mfDrMode[p]) continue; // in use from the page's pin buttons
    n++;
    pinMode(p, INPUT_PULLUP); delay(2);
    bool up = digitalRead(p);
    pinMode(p, INPUT_PULLDOWN); delay(2);
    bool down = !digitalRead(p);
    pinMode(p, INPUT);
    // The board's own pull-up resistors (SD slot, camera bus) hold these HIGH.
    bool pulled = ${[board.sd?.clk, board.sd?.cmd, board.sd?.d0, board.camera?.sda, board.camera?.scl].filter((p) => p >= 0).map((p) => `p == ${p}`).join(" || ") || "false"};
    if (up && !down && pulled) { good++; own += String(own.length() ? "," : "") + p; continue; }
    if (up && down) good++;
    if (!up) low += String(low.length() ? "," : "") + p;
    if (!down) high += String(high.length() ? "," : "") + p;
  }
  String d = String(good) + " of " + n + " pins good";
  if (own.length()) d += "; pulled up by the board itself: GPIO " + own;
  if (low.length()) d += "; held LOW: GPIO " + low;
  if (high.length()) d += "; held HIGH: GPIO " + high;
  if (good == n) return { "pass", d };
  return { "warn", d + " (a connected part can do this: unplug it and test again)" };
}
struct MfDrTest { const char* id; const char* name; MfDr (*fn)(); };
static const MfDrTest MF_DR_TESTS[] = {
${TESTS.map((t) => `  { ${c(t.id)}, ${c(t.name)}, mfDr${{ chip: "Chip", reset: "Reset", cpu: "Cpu", cores: "Cores", clock: "Clock", heap: "Heap", ram: "Ram", psram: "Psram", flash: "Flash", flashrw: "FlashRw", nvs: "Nvs", rng: "Rng", temp: "Temp", wifi: "Wifi", ble: "Ble", pins: "Pins" }[t.id]} },`).join("\n")}
};
static const int MF_DR_COUNT = sizeof(MF_DR_TESTS) / sizeof(MF_DR_TESTS[0]);
static const char* mfDrWordOf(const char* r) { return *r == 'p' ? "PASS" : *r == 'w' ? "WARNING" : *r == 'f' ? "FAIL" : "SKIPPED"; }
static String mfDrRun(const String& id) {
  for (const MfDrTest& t : MF_DR_TESTS)
    if (id == t.id) {
      unsigned long t0 = millis();
      MfDr x = t.fn();
      return MfDrJ().str("dr", "test").str("t", t.id).str("r", x.r).str("d", x.d.substring(0, 300)).num("ms", millis() - t0).end();
    }
  return mfDrError("unknown test " + id);
}
static String mfDrText(int k) { // a test in plain text: "PASS  RAM: 128 KB"
  MfDr x = MF_DR_TESTS[k].fn();
  return String(k + 1) + ". " + mfDrWordOf(x.r) + "  " + MF_DR_TESTS[k].name + ": " + x.d;
}
static String mfDrAuto() {
  int f = 0, w = 0;
  String bad;
  for (int k = 0; k < MF_DR_COUNT; k++) {
    String line = mfDrText(k);
    Serial.println(line);
    if (line.indexOf(". FAIL") > 0) { f++; bad += "\n" + line.substring(0, 90); }
    if (line.indexOf(". WARNING") > 0) w++;
    delay(5);
  }
  return String(f ? "BOARD DOCTOR: FAIL" : w ? "BOARD DOCTOR: PASS with warnings" : "BOARD DOCTOR: PASS") + " (" + (MF_DR_COUNT - f) + " of " + MF_DR_COUNT + " without failure, " + w + " warnings)" + bad.substring(0, 280);
}
static String mfDrMenu() {
  String s = "BOARD DOCTOR - type a number, or auto for all:";
  for (int k = 0; k < MF_DR_COUNT; k++) s += String("\n") + (k + 1) + " " + MF_DR_TESTS[k].name;
  return s + "\nauto = all tests\nhelp = other commands";
}
// ── Speed ──
static double mfDrRate(double n, int64_t t0) { int64_t us = esp_timer_get_time() - t0; return us > 0 ? n / us : 0; } // per µs = million per s
static double mfDrCopy(uint32_t caps, size_t size, int times) {
  uint8_t* a = (uint8_t*)heap_caps_malloc(size, caps);
  uint8_t* b = (uint8_t*)heap_caps_malloc(size, caps);
  double v = 0;
  if (a && b) {
    memset(a, 0xA5, size);
    int64_t t0 = esp_timer_get_time();
    for (int i = 0; i < times; i++) { memcpy(b, a, size); a[i] = b[size - 1 - i]; }
    v = mfDrRate((double)size * times, t0);
  }
  heap_caps_free(a); heap_caps_free(b);
  return v;
}
static String mfDrSpeed(const String& id) {
  double v = 0; const char* u = ""; String d;
  if (id == "cpu") {
    uint32_t x = 1; int64_t t0 = esp_timer_get_time();
    for (uint32_t i = 0; i < 4000000; i++) x = x * 1664525u + 1013904223u;
    volatile uint32_t keep = x; (void)keep;
    v = mfDrRate(8000000.0, t0); u = "million operations/s"; d = "multiply and add, one core";
  } else if (id == "float") {
    float x = 1.0f; int64_t t0 = esp_timer_get_time();
    for (uint32_t i = 0; i < 2000000; i++) x = x * 0.999999f + 0.5f;
    volatile float keep = x; (void)keep;
    v = mfDrRate(4000000.0, t0); u = "million operations/s"; d = "decimal multiply and add, one core";
  } else if (id == "ram") {
    v = mfDrCopy(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT, 16384, 256); u = "MB/s"; d = "16 KB copied 256 times";
  } else if (id == "psram") {
    if (!ESP.getPsramSize()) d = "no PSRAM in use";
    else { v = mfDrCopy(MALLOC_CAP_SPIRAM, 524288, 4); u = "MB/s"; d = "512 KB copied 4 times"; }
  } else if (id == "flash") {
    const esp_partition_t* p = esp_ota_get_running_partition();
    uint8_t* b = (uint8_t*)heap_caps_malloc(16384, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (p && b) {
      int64_t t0 = esp_timer_get_time();
      for (int i = 0; i < 32; i++) esp_flash_read(esp_flash_default_chip, b, p->address + i * 16384, 16384);
      v = mfDrRate(32 * 16384.0, t0); u = "MB/s"; d = "512 KB read";
    }
    heap_caps_free(b);
  } else if (id == "wifi") {
${
  net
    ? `    if (WiFi.status() != WL_CONNECTED) d = "WiFi is not connected";
    else {
      WiFiClient probe;
      int64_t t0 = esp_timer_get_time();
      if (probe.connect(${c(host)}, ${port}, 3000)) { v = (esp_timer_get_time() - t0) / 1000.0; u = "ms"; d = String("signal ") + WiFi.RSSI() + " dBm"; }
      else d = "the broker did not answer";
      probe.stop();
    }`
    : `    d = "no MQTT broker in this program";`
}
  } else return mfDrError("unknown speed test " + id);
  return MfDrJ().str("dr", "speed").str("t", id).num("v", v, 2).str("u", u).str("d", d).end();
}
// ── Pins ──
static String mfDrPin(String rest) {
  long p, duty = 128;
  if (!mfDrInt(mfDrWord(rest), p) || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), p)) return mfDrError("this pin is not free to test");
  String m = mfDrWord(rest);
  int v = -1, mv = -1;
  if (mfDrMode[p] == 'W' || (mfDrMode[p] == 'P' && m != "pwm")) { ledcDetach(p); mfDrMode[p] = 0; }
  if (m == "high" || m == "low") { pinMode(p, OUTPUT); digitalWrite(p, m == "high"); mfDrMode[p] = m == "high" ? 'h' : 'l'; delay(1); v = digitalRead(p); }
  else if (m == "blink") { pinMode(p, OUTPUT); mfDrMode[p] = 'b'; }
  else if (m == "pwm") {
    mfDrInt(mfDrWord(rest), duty);
    if (duty < 0 || duty > 255) return mfDrError("PWM is 0 to 255");
    if (mfDrMode[p] != 'P' && !ledcAttach(p, 1000, 8)) { mfDrFree(p); return mfDrError("no free PWM channel (${chip.pwm} at most): set another PWM pin free"); }
    ledcWrite(p, duty); mfDrMode[p] = 'P'; mfDrDuty[p] = duty; v = duty;
  }
  else if (m == "in" || m == "pullup" || m == "pulldown") {
    pinMode(p, m == "in" ? INPUT : m == "pullup" ? INPUT_PULLUP : INPUT_PULLDOWN);
    mfDrMode[p] = m == "in" ? 'i' : m == "pullup" ? 'u' : 'd';
    delay(2); v = digitalRead(p);
  }
  else if (m == "adc") {
    if (p < ${chip.adc[0]} || p > ${chip.adc[1]}) return mfDrError("analog inputs are GPIO ${chip.adc.join(" to ")}");
    pinMode(p, INPUT); mfDrMode[p] = 'a';
    mv = analogReadMilliVolts(p); v = analogRead(p);
    pinMode(p, INPUT); // (digital reading works again)
  }
  else if (m == "free") { mfDrFree(p); v = digitalRead(p); }
  else return mfDrError("use high, low, blink, pwm, in, pullup, pulldown, adc or free");
  MfDrJ j; j.str("dr", "pin").num("p", p).str("m", m).num("v", v);
  if (mv >= 0) j.num("mv", mv);
  return j.end();
}
// All the safe pins flash for some seconds, then go back: pull-ups and pull-downs as
// they were, every other pin free. The board ends it by itself, connected or not.
static unsigned long mfDrFlashEnd = 0; // 0 = not flashing
static char mfDrFlashWas[49];
static void mfDrFlashStop() {
  mfDrFlashEnd = 0;
  for (uint8_t p : MF_DR_SAFE) {
    if (mfDrMode[p] != 'b') continue; // set by hand meanwhile
    char was = mfDrFlashWas[p];
    mfDrFree(p);
    if (was == 'u' || was == 'd') { pinMode(p, was == 'u' ? INPUT_PULLUP : INPUT_PULLDOWN); mfDrMode[p] = was; }
  }
}
static String mfDrFlash(String rest) {
  long s = 5;
  mfDrInt(mfDrWord(rest), s);
  s = constrain(s, 0, 30);
  if (mfDrFlashEnd) mfDrFlashStop();
  if (s) {
    for (uint8_t p : MF_DR_SAFE) {
      mfDrFlashWas[p] = mfDrMode[p];
      if (mfDrLedc(p)) ledcDetach(p);
      pinMode(p, OUTPUT); digitalWrite(p, LOW); mfDrMode[p] = 'b';
    }
    mfDrFlashEnd = (millis() + s * 1000) | 1;
  }
  return MfDrJ().str("dr", "flash").num("s", s).num("n", (int)sizeof(MF_DR_SAFE)).end();
}
static String mfDrList(const uint8_t* l, size_t n) { String s = "["; for (size_t i = 0; i < n; i++) { if (i) s += ','; s += l[i]; } return s + "]"; }
// Millivolts at the pins of ADC1 (ADC2 does not work beside WiFi) that
// nothing drives: "4:1650,5:0". Each pin gets its input mode back afterwards.
static String mfDrVolts() {
  String s;
  for (uint8_t p : MF_DR_SAFE) {
    char m = mfDrMode[p];
    if (p < ${chip.adc[0]} || p > ${chip.adc[1]} || m == 'h' || m == 'l' || m == 'b' || m == 'P' || m == 'W' || m == 'u') continue; // (measuring would switch a pull-up off)
    uint32_t sum = 0;
    for (int k = 0; k < 4; k++) sum += analogReadMilliVolts(p);
    pinMode(p, m == 'd' ? INPUT_PULLDOWN : INPUT);
    if (s.length()) s += ",";
    s += String(p) + ":" + sum / 4;
  }
  return s;
}
// A pin never set up reads LOW always: the free ones become inputs before the first
// look. (Not in use yet: no mode, and only once, so a test's own setup stays.)
static void mfDrInputs() {
  static bool done = false;
  if (done) return;
  done = true;
  for (uint8_t p : MF_DR_ALL) if (!mfDrMode[p]) pinMode(p, INPUT);
}
static String mfDrRead(const String& what) { // levels and modes in "pins" order; "volts": voltages too
  mfDrInputs();
  String lv, md;
  for (uint8_t p : MF_DR_ALL) { lv += digitalRead(p) ? '1' : '0'; md += mfDrMode[p] ? mfDrMode[p] : '.'; }
  MfDrJ j; j.str("dr", "read").str("lv", lv).str("md", md);
  if (what == "volts") j.str("mv", mfDrVolts());
  return j.end();
}
// Two pins joined by a wire: each drives the other high and low.
static String mfDrJumper(String rest) {
  long a, b;
  if (!mfDrInt(mfDrWord(rest), a) || !mfDrInt(mfDrWord(rest), b) || a == b || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), a) || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), b)) return mfDrError("choose two different free pins");
  mfDrFree(a); mfDrFree(b);
  bool ok[2];
  for (int k = 0; k < 2; k++) {
    int out = k ? b : a, in = k ? a : b;
    bool good = true;
    pinMode(out, OUTPUT);
    for (int n = 0; n < 4 && good; n++) {
      bool v = n & 1;
      pinMode(in, v ? INPUT_PULLDOWN : INPUT_PULLUP); // pulled the other way: only the wire can win
      digitalWrite(out, v); delay(2);
      good = digitalRead(in) == v;
    }
    pinMode(out, INPUT); pinMode(in, INPUT);
    ok[k] = good;
  }
  return MfDrJ().str("dr", "jumper").num("a", a).num("b", b).str("r", ok[0] && ok[1] ? "pass" : "fail")
    .str("d", ok[0] && ok[1] ? "signals pass both ways" : ok[0] || ok[1] ? "signals pass one way only" : "no connection between these pins").end();
}
// Every free pin as an output, and which others follow it (short circuits). Only with
// nothing wired to the board.
static String mfDrDrive(const String& yes) {
  if (yes != "yes") return mfDrError("unplug everything from the pins, then send: doctor drive yes");
  String stuck, shorts;
  const int n = sizeof(MF_DR_SAFE);
  for (uint8_t p : MF_DR_SAFE) mfDrFree(p);
  for (int level = 0; level < 2; level++) {
    uint8_t pull = level ? INPUT_PULLDOWN : INPUT_PULLUP;
    bool rest[n];
    for (uint8_t p : MF_DR_SAFE) pinMode(p, pull);
    delay(5);
    for (int i = 0; i < n; i++) rest[i] = digitalRead(MF_DR_SAFE[i]) == !level;
    for (int i = 0; i < n; i++) {
      pinMode(MF_DR_SAFE[i], OUTPUT); digitalWrite(MF_DR_SAFE[i], level); delay(1);
      if (digitalRead(MF_DR_SAFE[i]) != level) stuck += String(stuck.length() ? "," : "") + MF_DR_SAFE[i];
      if (rest[i])
        for (int j = i + 1; j < n; j++)
          if (rest[j] && digitalRead(MF_DR_SAFE[j]) == level) {
            String pair = String(MF_DR_SAFE[i]) + "-" + MF_DR_SAFE[j];
            if ((" " + shorts + ",").indexOf(" " + pair + ",") < 0) shorts += String(shorts.length() ? ", " : "") + pair;
          }
      pinMode(MF_DR_SAFE[i], pull); delay(1);
    }
  }
  for (uint8_t p : MF_DR_SAFE) pinMode(p, INPUT);
  String d = String(n) + " pins driven high and low";
  if (stuck.length()) d += "; does not follow: GPIO " + stuck;
  if (shorts.length()) d += "; joined together: GPIO " + shorts;
  return MfDrJ().str("dr", "drive").str("r", stuck.length() || shorts.length() ? "fail" : "pass").str("d", d.substring(0, 340)).end();
}
// ── Two boards joined by wires (the page's Two boards tab, lib/pairtest.js) ──
// Pins from "4,5,6", "safe" or "all" (up to max). -1: a pin that is not free to test.
static int mfDrPinList(const String& s, uint8_t* out, int max) {
  int n = 0;
  if (s == "safe" || s == "all") {
    const uint8_t* l = s == "safe" ? MF_DR_SAFE : MF_DR_ALL;
    size_t k = s == "safe" ? sizeof(MF_DR_SAFE) : sizeof(MF_DR_ALL);
    for (size_t i = 0; i < k && n < max; i++) out[n++] = l[i];
    return n;
  }
  for (int at = 0; at < (int)s.length(); ) {
    int c = s.indexOf(',', at);
    if (c < 0) c = s.length();
    long p;
    if (!mfDrInt(s.substring(at, c), p) || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), p) || n >= max) return -1;
    out[n++] = p;
    at = c + 1;
  }
  return n;
}
static String mfDrLevels() { String lv; for (uint8_t p : MF_DR_ALL) lv += digitalRead(p) ? '1' : '0'; return lv; }
// Several pins at once: "doctor set pulldown safe", "doctor set high 4,5".
static String mfDrSet(String rest) {
  String m = mfDrWord(rest);
  uint8_t ps[49];
  int n = mfDrPinList(mfDrWord(rest), ps, 49);
  char code = m == "high" ? 'h' : m == "low" ? 'l' : m == "in" ? 'i' : m == "pullup" ? 'u' : m == "pulldown" ? 'd' : m == "free" ? '-' : 0;
  if (n < 0 || !code) return mfDrError("doctor set <high|low|in|pullup|pulldown|free> <4,5,6 | safe | all>");
  for (int i = 0; i < n; i++) {
    uint8_t p = ps[i];
    if (mfDrMode[p]) mfDrFree(p);
    if (code == 'h' || code == 'l') { pinMode(p, OUTPUT); digitalWrite(p, code == 'h'); }
    else if (code != '-') pinMode(p, code == 'i' ? INPUT : code == 'u' ? INPUT_PULLUP : INPUT_PULLDOWN);
    mfDrMode[p] = code == '-' ? 0 : code;
  }
  return MfDrJ().str("dr", "set").num("n", n).end();
}
// The wire test: one safe pin HIGH, every other safe pin an input pulled LOW, and the
// levels of all the pins then ("pins" order: a pin joined to the driven one reads 1).
// "doctor one -1": none driven.
static String mfDrOne(String rest) {
  long p;
  if (!mfDrInt(mfDrWord(rest), p) || (p >= 0 && !mfDrIs(MF_DR_SAFE, sizeof(MF_DR_SAFE), p))) return mfDrError("doctor one <safe pin | -1>");
  for (uint8_t q : MF_DR_SAFE)
    if (q != p && mfDrMode[q] != 'd') { if (mfDrMode[q]) mfDrFree(q); pinMode(q, INPUT_PULLDOWN); mfDrMode[q] = 'd'; }
  if (p >= 0) { if (mfDrLedc(p)) ledcDetach(p); pinMode(p, OUTPUT); digitalWrite(p, HIGH); mfDrMode[p] = 'h'; }
  delayMicroseconds(300);
  return MfDrJ().str("dr", "one").num("p", p).str("lv", mfDrLevels()).end();
}
// Square waves on up to 4 pins, all at one frequency: "doctor wave 1000000 4,5";
// "doctor wave 0 safe" stops them. hz: the frequency the chip really makes.
static String mfDrWave(String rest) {
  long hz;
  uint8_t ps[49];
  bool num = mfDrInt(mfDrWord(rest), hz);
  int n = mfDrPinList(mfDrWord(rest), ps, 49);
  if (!num || hz < 0 || hz > 40000000 || n < 0) return mfDrError("doctor wave <0 to 40000000 Hz> <4,5,6,7>");
  for (int i = 0; i < n; i++) if (mfDrMode[ps[i]]) mfDrFree(ps[i]);
  if (!hz) return MfDrJ().str("dr", "wave").num("hz", 0).num("n", n).end();
  if (n > 4) return mfDrError("4 pins at most");
  int bits = 1; // as many steps as the 80 MHz clock allows (a divider of 1 or more)
  while (bits < 14 && (double)hz * (1u << (bits + 1)) <= 80e6) bits++;
  uint32_t real = 0;
  for (int i = 0; i < n; i++) {
    if (!ledcAttach(ps[i], hz, bits)) {
      for (int k = 0; k <= i; k++) mfDrFree(ps[k]);
      return mfDrError(String("the chip cannot make ") + hz + " Hz on GPIO " + ps[i] + " (or no PWM channel is free)");
    }
    ledcWrite(ps[i], 1u << (bits - 1)); // half on, half off
    mfDrMode[ps[i]] = 'W';
    real = ledcReadFreq(ps[i]);
  }
  return MfDrJ().str("dr", "wave").num("hz", real).num("n", n).num("bits", bits).end();
}
// Rising edges on up to 4 pins during ms milliseconds: "doctor count 50 4,5" →
// "c":[edges, …] and "us": the time really counted. The chip's pulse counter (PCNT)
// counts tens of MHz; a chip without one counts by interrupt (pr: 0), up to some 100 kHz.
#if SOC_PCNT_SUPPORTED
static String mfDrCount(String rest) {
  long ms;
  uint8_t ps[49];
  bool num = mfDrInt(mfDrWord(rest), ms);
  int n = mfDrPinList(mfDrWord(rest), ps, 49);
  if (!num || ms < 1 || ms > 2000 || n < 1 || n > 4) return mfDrError("doctor count <1 to 2000 ms> <1 to 4 pins: 4,5,6,7>");
  pcnt_unit_handle_t u[4] = {};
  pcnt_channel_handle_t ch[4] = {};
  String bad;
  for (int i = 0; i < n && !bad.length(); i++) {
    if (mfDrMode[ps[i]]) mfDrFree(ps[i]);
    pinMode(ps[i], INPUT);
    pcnt_unit_config_t uc = {};
    uc.low_limit = -1; uc.high_limit = 30000; uc.flags.accum_count = 1;
    pcnt_chan_config_t cc = {};
    cc.edge_gpio_num = ps[i]; cc.level_gpio_num = -1;
    if (pcnt_new_unit(&uc, &u[i]) != ESP_OK) { u[i] = NULL; bad = "no free pulse counter"; break; }
    if (pcnt_new_channel(u[i], &cc, &ch[i]) != ESP_OK) { ch[i] = NULL; bad = "the pulse counter did not start"; break; }
    pcnt_channel_set_edge_action(ch[i], PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_HOLD);
    pcnt_unit_add_watch_point(u[i], 30000); // counts past 30000 are added up (accum_count)
    pcnt_unit_enable(u[i]);
    pcnt_unit_clear_count(u[i]);
  }
  int64_t us = 0;
  if (!bad.length()) {
    int64_t t0 = esp_timer_get_time();
    for (int i = 0; i < n; i++) pcnt_unit_start(u[i]);
    delay(ms);
    for (int i = 0; i < n; i++) pcnt_unit_stop(u[i]);
    us = esp_timer_get_time() - t0;
  }
  String c = "[";
  for (int i = 0; i < n; i++) {
    int v = 0;
    if (u[i] && !bad.length()) pcnt_unit_get_count(u[i], &v);
    if (i) c += ',';
    c += v;
    if (ch[i]) pcnt_del_channel(ch[i]);
    if (u[i]) { pcnt_unit_disable(u[i]); pcnt_unit_remove_watch_point(u[i], 30000); pcnt_del_unit(u[i]); }
    pinMode(ps[i], INPUT);
  }
  if (bad.length()) return mfDrError(bad);
  return MfDrJ().str("dr", "count").num("us", (double)us).raw("c", c + "]").num("pr", 1).end();
}
#else
static volatile uint32_t mfDrEdges[4];
static void IRAM_ATTR mfDrEdge(void* a) { mfDrEdges[(intptr_t)a]++; }
static String mfDrCount(String rest) {
  long ms;
  uint8_t ps[49];
  bool num = mfDrInt(mfDrWord(rest), ms);
  int n = mfDrPinList(mfDrWord(rest), ps, 49);
  if (!num || ms < 1 || ms > 2000 || n < 1 || n > 4) return mfDrError("doctor count <1 to 2000 ms> <1 to 4 pins: 4,5,6,7>");
  for (int i = 0; i < n; i++) { if (mfDrMode[ps[i]]) mfDrFree(ps[i]); pinMode(ps[i], INPUT); mfDrEdges[i] = 0; }
  int64_t t0 = esp_timer_get_time();
  for (int i = 0; i < n; i++) attachInterruptArg(ps[i], mfDrEdge, (void*)(intptr_t)i, RISING);
  delay(ms);
  for (int i = 0; i < n; i++) detachInterrupt(ps[i]);
  int64_t us = esp_timer_get_time() - t0;
  String c = "[";
  for (int i = 0; i < n; i++) { if (i) c += ','; c += mfDrEdges[i]; pinMode(ps[i], INPUT); }
  return MfDrJ().str("dr", "count").num("us", (double)us).raw("c", c + "]").num("pr", 0).end();
}
#endif
static String mfDrI2c(String rest) {
  long sda = ${i2c.sda}, scl = ${i2c.scl};
  String a = mfDrWord(rest), b = mfDrWord(rest);
  if (a.length() && (!mfDrInt(a, sda) || !mfDrInt(b, scl))) return mfDrError("doctor i2c <sda> <scl>");
  if (sda == scl || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), sda) || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), scl)) return mfDrError("choose two different free pins");
  mfDrFree(sda); mfDrFree(scl);
  String found; int n = 0;
  if (!Wire.begin((int)sda, (int)scl, (uint32_t)100000)) return mfDrError("I2C did not start on these pins");
  Wire.setTimeOut(20);
  unsigned long t0 = millis();
  for (int x = 8; x < 120 && millis() - t0 < 3000; x++) {
    Wire.beginTransmission(x);
    if (Wire.endTransmission() == 0) { char h[8]; snprintf(h, sizeof(h), "0x%02X", x); if (n++ < 20) found += String(found.length() ? " " : "") + h; }
  }
  Wire.end();
  pinMode(sda, INPUT); pinMode(scl, INPUT);
  return MfDrJ().str("dr", "i2c").num("sda", sda).num("scl", scl).num("n", n).str("d", found).end();
}
static String mfDrRgb(String rest) {
  long p, r = 0, g = 0, b = 0;
  if (!mfDrInt(mfDrWord(rest), p) || !mfDrIs(MF_DR_ALL, sizeof(MF_DR_ALL), p)) return mfDrError("this pin is not free to test");
  mfDrInt(mfDrWord(rest), r); mfDrInt(mfDrWord(rest), g); mfDrInt(mfDrWord(rest), b);
  if (mfDrMode[p]) mfDrFree(p);
  rgbLedWrite(p, constrain(r, 0, 255), constrain(g, 0, 255), constrain(b, 0, 255));
  return MfDrJ().str("dr", "rgb").num("p", p).end();
}
// The WiFi address from the chip itself: WiFi.macAddress() is zeros while WiFi is off.
static String mfDrMac() {
  uint8_t m[6] = {}; esp_read_mac(m, ESP_MAC_WIFI_STA);
  char b[18]; snprintf(b, sizeof(b), "%02X:%02X:%02X:%02X:%02X:%02X", m[0], m[1], m[2], m[3], m[4], m[5]);
  return b;
}
static String mfDrInfo() {
  esp_chip_info_t ci; esp_chip_info(&ci);
  return MfDrJ().str("dr", "info").str("id", mfId).str("board", "${boardId}").str("build", MF_BUILD).str("chip", ESP.getChipModel())
    .str("rev", String(ci.revision / 100) + "." + (ci.revision % 100)).num("cores", ci.cores).num("mhz", ESP.getCpuFreqMHz())
    .str("mac", mfDrMac()).num("flash", mfDrFlashSize()).num("psram", ESP.getPsramSize()).str("idf", esp_get_idf_version())
    .str("reset", mfDrResetReason()).num("up", millis() / 1000).end();
}
static String mfDrNet() {
  return MfDrJ().str("dr", "net").num("wifi", WiFi.status() == WL_CONNECTED).str("ip", WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String(""))
    .num("rssi", WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0).num("mqtt", ${net ? "mqtt.connected()" : "0"}).num("broker", ${net ? 1 : 0})
    .str("ssid", ${online ? "MF_SSID" : '""'}).num("st", (int)WiFi.status()) // ssid "": no WiFi in this program
    .num("ble", ${phone ? "mfPhoneConnected() ? 2 : 1" : "0"}).end();
}
static String mfDoctor(String rest) {
  String v = mfDrWord(rest);
  v.toLowerCase();
  mfLoopPauseOk = true; // a test may block on purpose
  if (v == "" || v == "menu") return mfDrMenu();
  if (v == "auto") return mfDrAuto();
  long k;
  if (mfDrInt(v, k)) return k >= 1 && k <= MF_DR_COUNT ? mfDrText(k - 1) : String("type 1 to ") + MF_DR_COUNT;
  if (v == "info") return mfDrInfo();
  if (v == "net") return mfDrNet();
  if (v == "run") return mfDrRun(rest);
  if (v == "speed") return mfDrSpeed(rest);
  if (v == "pins") return MfDrJ().str("dr", "pins").raw("all", mfDrList(MF_DR_ALL, sizeof(MF_DR_ALL))).raw("safe", mfDrList(MF_DR_SAFE, sizeof(MF_DR_SAFE))).end();
  if (v == "read") return mfDrRead(rest);
  if (v == "flash") return mfDrFlash(rest);
  if (v == "pin") return mfDrPin(rest);
  if (v == "free") { for (uint8_t p : MF_DR_ALL) mfDrFree(p); return MfDrJ().str("dr", "free").end(); }
  if (v == "jumper") return mfDrJumper(rest);
  if (v == "drive") return mfDrDrive(rest);
  if (v == "set") return mfDrSet(rest);
  if (v == "one") return mfDrOne(rest);
  if (v == "wave") return mfDrWave(rest);
  if (v == "count") return mfDrCount(rest);
  if (v == "i2c") return mfDrI2c(rest);
  if (v == "rgb") return mfDrRgb(rest);
  if (v == "button") { if (!mfDrMode[${chip.boot}]) pinMode(${chip.boot}, INPUT_PULLUP); return MfDrJ().str("dr", "button").num("v", digitalRead(${chip.boot}) == LOW).end(); }
  if (v == "echo") return MfDrJ().str("dr", "echo").str("d", rest.substring(0, 100)).end();
  if (v == "blob") { // a line of n characters, to time a link
    long n = 0; mfDrInt(rest, n);
    n = constrain(n, 1, 4096);
    String s; s.reserve(n + 24);
    s = "{\"dr\":\"blob\",\"d\":\"";
    while ((long)s.length() < n - 2) s += 'U';
    return s + "\"}";
  }
  return mfDrError("unknown doctor command " + v);
}
// A line over Bluetooth: only the doctor's commands.
String mfDoctorLine(String line) {
  line.trim();
  String low = line; low.toLowerCase();
  if (low.startsWith("doctor ") || low == "doctor") return mfDoctor(line.substring(6));
  long k;
  if (low == "menu" || low == "auto" || mfDrInt(low, k)) return mfDoctor(low);
  return "Board Doctor: type menu";
}
// In loop(): blinking pins.
void mfDoctorLoop() {
  static unsigned long last = 0;
  static bool on = false;
  if (mfDrFlashEnd && (long)(millis() - mfDrFlashEnd) >= 0) mfDrFlashStop();
  if (millis() - last < 400) return;
  last = millis(); on = !on;
  for (uint8_t p : MF_DR_ALL) if (mfDrMode[p] == 'b') digitalWrite(p, on);
}
`
  );
}
// In mfCommand: "doctor …", "menu", "auto" and the menu's numbers.
const command = `  if (cmd == "doctor") return mfDoctor(rest);
  if (cmd == "menu" || cmd == "auto" || (cmd.length() < 3 && isdigit((unsigned char)cmd[0]))) return mfDoctor(cmd);
`;
const HELP = " | menu | auto | doctor <command>";
const setup = 'Serial.println("Board Doctor: type menu for the tests, auto for all of them.");';
const loop = "mfDoctorLoop(); // Board Doctor: blinking pins";
module.exports = { supports, options, fqbnOptions, pins, includes, globals, code, command, HELP, setup, loop, TESTS, SPEEDS };
