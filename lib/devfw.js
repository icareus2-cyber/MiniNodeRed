// Dev mode: machine-readable diagnostics in debug builds for ESP32-S3 boards with
// PSRAM, for self-testing and debugging by the PC (tools/mfdev.js) and AI agents.
// "dev <command>" in the test terminal (USB serial, MQTT cmd, or the LAN's /mf
// terminal) replies with one JSON line. It keeps, without changing the flow:
// - each node's calls and run time (µs, including the nodes it calls);
// - the last 2048 values that reached a node, in PSRAM ("dev trace");
// - which node was running when the board crashed or a watchdog fired (RTC memory
//   survives the reset), plus the core dump's task, PC and backtrace (ESP32-S3 core:
//   core dump to flash, ELF format), which the PC turns into source lines;
// - FreeRTOS tasks (stack never used, CPU), heap and PSRAM, and a self-test.
const RING = 2048; // trace entries in PSRAM (32 bytes each: 64 KB)
const TRACE_PAGE = 40; // trace entries per "dev trace" reply
const COMMANDS = ["info", "heap", "tasks", "nodes", "trace [after]", "crash", "selftest", "clear", "panic yes"];
const HELP = ` | dev [${COMMANDS.join("|")}]`;
// ESP32-S3 with PSRAM: room for the trace ring, and the core's core dump / FreeRTOS
// statistics (both on in the ESP32-S3 core's sdkconfig).
const supports = (b) =>
  !!b && b.family === "esp32" && /:esp32s3\b/.test(b.fqbn) && /PSRAM=(opi|enabled)/.test(b.fqbn);
const includes = `#include <esp_system.h>
#include <esp_timer.h>
#include <esp_heap_caps.h>
#include <esp_chip_info.h>
#include <esp_core_dump.h>
#include <esp_app_desc.h>
#include <esp_idf_version.h>
`;
// Before the node functions: the scope each node function opens (MfDevScope).
const globals = (nodes) => String.raw`
// ── Dev mode (lib/devfw.js): node statistics, trace ring, crash breadcrumb ──
RTC_NOINIT_ATTR uint32_t mfDevMagic;
RTC_NOINIT_ATTR int32_t mfDevNode;   // the node running now (-1: none); kept over a crash
RTC_NOINIT_ATTR uint32_t mfDevUpS;   // seconds up; kept over a crash
RTC_NOINIT_ATTR uint32_t mfDevBoots; // starts since power-on
int32_t mfDevPrevNode = -1;
uint32_t mfDevPrevUpS = 0;
const uint16_t MF_DEV_N = ${nodes.length};
const char* const MF_DEV_IDS[] = { ${nodes.length ? nodes.map((n) => JSON.stringify(n.id)).join(", ") : '""'} };
struct MfDevStat { uint32_t calls; uint32_t maxUs; uint64_t totalUs; };
MfDevStat* mfDevStats = nullptr;
struct MfDevEvent { uint32_t ms; uint16_t node; char v[26]; };
const uint32_t MF_DEV_RING = ${RING};
MfDevEvent* mfDevRing = nullptr; // in PSRAM
uint32_t mfDevSeq = 0;
// Opened first in every node function: counts the call, times it (including the
// nodes it calls) and notes the node as running, for the crash breadcrumb.
struct MfDevScope {
  int32_t prev; uint16_t i; int64_t t0;
  MfDevScope(uint16_t n, const String& v) : prev(mfDevNode), i(n), t0(esp_timer_get_time()) {
    mfDevNode = n;
    if (mfDevRing) {
      MfDevEvent& e = mfDevRing[mfDevSeq % MF_DEV_RING];
      e.ms = millis(); e.node = n;
      strlcpy(e.v, v.c_str(), sizeof(e.v));
      mfDevSeq++;
    }
  }
  ~MfDevScope() {
    uint32_t us = (uint32_t)(esp_timer_get_time() - t0);
    if (mfDevStats) { MfDevStat& s = mfDevStats[i]; s.calls++; s.totalUs += us; if (us > s.maxUs) s.maxUs = us; }
    mfDevNode = prev;
  }
};
`;
// After the globals, before the test terminal (which calls mfDevCommand).
const code = ({ board, boardId, online }) => String.raw`
// ── Dev mode commands: "dev <command>", one JSON line each (tools/mfdev.js) ──
static String mfDevEsc(const char* s) {
  String o = "\"";
  for (const char* p = s; *p; p++) {
    unsigned char c = *p;
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else o += c < 32 ? ' ' : (char)c;
  }
  return o + "\"";
}
static String mfDevHex(uint32_t v) { char b[12]; snprintf(b, sizeof(b), "0x%08lx", (unsigned long)v); return String(b); }
struct MfDevJ {
  String s = "{"; bool any = false;
  MfDevJ& k(const char* n) { if (any) s += ','; any = true; s += '"'; s += n; s += "\":"; return *this; }
  MfDevJ& str(const char* n, const String& v) { k(n); s += mfDevEsc(v.c_str()); return *this; }
  MfDevJ& num(const char* n, int64_t v) { k(n); char b[24]; snprintf(b, sizeof(b), "%lld", (long long)v); s += b; return *this; }
  MfDevJ& flag(const char* n, bool v) { k(n); s += v ? "true" : "false"; return *this; }
  MfDevJ& raw(const char* n, const String& v) { k(n); s += v; return *this; }
  String end() { return s + "}"; }
};
static const char* mfDevNodeId(int32_t i) {
  if (i == MF_DEV_N) return "(dev panic)";
  return i >= 0 && i < MF_DEV_N ? MF_DEV_IDS[i] : "";
}
static const char* mfDevReason(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "power-on";
    case ESP_RST_EXT: return "reset pin";
    case ESP_RST_SW: return "software restart";
    case ESP_RST_PANIC: return "panic (crash)";
    case ESP_RST_INT_WDT: return "interrupt watchdog";
    case ESP_RST_TASK_WDT: return "task watchdog";
    case ESP_RST_WDT: return "other watchdog";
    case ESP_RST_DEEPSLEEP: return "deep sleep";
    case ESP_RST_BROWNOUT: return "brownout (power dipped)";
    case ESP_RST_SDIO: return "SDIO";
    case ESP_RST_USB: return "USB";
    case ESP_RST_JTAG: return "JTAG";
    default: return "unknown";
  }
}
static bool mfDevCrashed() {
  esp_reset_reason_t r = esp_reset_reason();
  return r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT || r == ESP_RST_BROWNOUT;
}
// In setup(), before the nodes start.
void mfDevBoot() {
  bool warm = mfDevMagic == 0x4D46444Eu && esp_reset_reason() != ESP_RST_POWERON;
  if (warm) { mfDevPrevNode = mfDevNode; mfDevPrevUpS = mfDevUpS; mfDevBoots++; }
  else mfDevBoots = 1;
  mfDevMagic = 0x4D46444Eu; mfDevNode = -1; mfDevUpS = 0;
  mfDevStats = (MfDevStat*)calloc(MF_DEV_N ? MF_DEV_N : 1, sizeof(MfDevStat));
  mfDevRing = (MfDevEvent*)heap_caps_calloc(MF_DEV_RING, sizeof(MfDevEvent), MALLOC_CAP_SPIRAM);
  Serial.println(String("Dev mode: type dev for diagnostics (JSON)") + (mfDevRing ? "" : " · no PSRAM: no trace"));
  if (mfDevCrashed())
    Serial.println(String("Dev mode: the last reset was ") + mfDevReason(esp_reset_reason()) +
      (mfDevPrevNode >= 0 ? String(" while node ") + mfDevNodeId(mfDevPrevNode) + " ran" : String("")) +
      " after " + String(mfDevPrevUpS) + " s · dev crash shows where");
}
// In loop(): the uptime the crash breadcrumb keeps.
void mfDevTick() { mfDevUpS = millis() / 1000; }
static bool mfDevDump(esp_core_dump_summary_t& sum) {
  return esp_core_dump_image_check() == ESP_OK && esp_core_dump_get_summary(&sum) == ESP_OK;
}
static String mfDevDumpSha(const esp_core_dump_summary_t& sum) {
  char b[sizeof(sum.app_elf_sha256) + 1];
  memcpy(b, sum.app_elf_sha256, sizeof(sum.app_elf_sha256));
  b[sizeof(sum.app_elf_sha256)] = 0;
  return String(b);
}
static String mfDevElfSha() { char b[65] = ""; esp_app_get_elf_sha256(b, sizeof(b)); return String(b); }
static String mfDevInfo() {
  esp_chip_info_t ci; esp_chip_info(&ci);
  esp_core_dump_summary_t sum;
  return MfDevJ().str("dev", "info").str("build", MF_BUILD).str("board", "${boardId}").str("id", mfId)
    .str("chip", ESP.getChipModel()).num("rev", ci.revision).num("cores", ci.cores).num("mhz", ESP.getCpuFreqMHz())
    .num("flash", ESP.getFlashChipSize()).num("flashWant", ${board.flashMB ? board.flashMB * 1048576 : 0})
    .num("psram", ESP.getPsramSize()).str("idf", esp_get_idf_version()).str("elfSha", mfDevElfSha())
    .str("reset", mfDevReason(esp_reset_reason())).num("boots", mfDevBoots).num("uptime", millis() / 1000)
    .num("nodes", MF_DEV_N).num("ring", mfDevRing ? MF_DEV_RING : 0).flag("coredump", mfDevDump(sum)).end();
}
static String mfDevHeap() {
  return MfDevJ().str("dev", "heap")
    .num("free", heap_caps_get_free_size(MALLOC_CAP_INTERNAL)).num("min", heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL))
    .num("largest", heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL))
    .num("psramFree", heap_caps_get_free_size(MALLOC_CAP_SPIRAM)).num("psramMin", heap_caps_get_minimum_free_size(MALLOC_CAP_SPIRAM))
    .num("psramLargest", heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM))
    .flag("intact", heap_caps_check_integrity_all(false)).end();
}
static String mfDevTasks() {
  UBaseType_t n = uxTaskGetNumberOfTasks() + 4;
  TaskStatus_t* t = (TaskStatus_t*)malloc(sizeof(TaskStatus_t) * n);
  if (!t) return "{\"dev\":\"tasks\",\"error\":\"out of memory\"}";
  configRUN_TIME_COUNTER_TYPE total = 0;
  n = uxTaskGetSystemState(t, n, &total);
  static const char* const ST[] = { "running", "ready", "blocked", "suspended", "deleted", "invalid" };
  String a = "[";
  for (UBaseType_t i = 0; i < n; i++) {
    if (i) a += ',';
    int st = t[i].eCurrentState <= 5 ? (int)t[i].eCurrentState : 5;
    int core = t[i].xCoreID > 1 ? -1 : (int)t[i].xCoreID;
    a += MfDevJ().str("name", t[i].pcTaskName).str("state", ST[st]).num("prio", t[i].uxCurrentPriority)
      .num("stackFree", t[i].usStackHighWaterMark).num("core", core)
      .num("cpu", total ? (int64_t)((uint64_t)t[i].ulRunTimeCounter * 100 / total) : 0).end();
  }
  free(t);
  // stackFree: bytes of the task's stack never used; cpu: % of one core since start.
  return MfDevJ().str("dev", "tasks").num("count", n).raw("tasks", a + "]").end();
}
static String mfDevNodes() {
  String a = "[";
  for (uint16_t i = 0; i < MF_DEV_N; i++) {
    if (i) a += ',';
    MfDevStat s = mfDevStats ? mfDevStats[i] : MfDevStat{0, 0, 0};
    a += MfDevJ().str("id", MF_DEV_IDS[i]).num("calls", s.calls).num("maxUs", s.maxUs)
      .num("avgUs", s.calls ? (int64_t)(s.totalUs / s.calls) : 0).end();
  }
  // Times include the nodes each node calls (wires run as function calls).
  return MfDevJ().str("dev", "nodes").raw("nodes", a + "]").end();
}
static String mfDevTrace(String after) {
  if (!mfDevRing) return "{\"dev\":\"trace\",\"error\":\"no PSRAM for the trace\"}";
  uint32_t seq = mfDevSeq, from = seq > MF_DEV_RING ? seq - MF_DEV_RING : 0;
  long a = after.length() ? after.toInt() : (long)seq - ${TRACE_PAGE};
  if (a > (long)from && a <= (long)seq) from = (uint32_t)a;
  String t = "[";
  uint32_t k = from, count = 0;
  for (; k < seq && count < ${TRACE_PAGE}; k++, count++) {
    MfDevEvent e = mfDevRing[k % MF_DEV_RING];
    if (count) t += ',';
    t += String("[") + k + "," + e.ms + "," + mfDevEsc(mfDevNodeId(e.node)) + "," + mfDevEsc(e.v) + "]";
  }
  // events: [seq, ms, node id, value (first 25 bytes)]; next: ask "dev trace <next>".
  return MfDevJ().str("dev", "trace").num("seq", seq).num("next", k).flag("more", k < seq).raw("events", t + "]").end();
}
static String mfDevCrash() {
  MfDevJ j;
  j.str("dev", "crash").str("reset", mfDevReason(esp_reset_reason())).flag("crashed", mfDevCrashed())
    .str("lastNode", mfDevNodeId(mfDevPrevNode)).num("upBefore", mfDevPrevUpS).num("boots", mfDevBoots).str("elfSha", mfDevElfSha());
  esp_core_dump_summary_t sum;
  if (!mfDevDump(sum)) return j.flag("coredump", false).end();
  String bt = "[";
  for (uint32_t i = 0; i < sum.exc_bt_info.depth && i < 16; i++) { if (i) bt += ','; bt += mfDevEsc(mfDevHex(sum.exc_bt_info.bt[i]).c_str()); }
  char why[160] = "";
  esp_core_dump_get_panic_reason(why, sizeof(why));
  // dumpSha: the first bytes of the crashed program's ELF SHA-256 (the PC needs that ELF).
  return j.flag("coredump", true).str("task", sum.exc_task).str("pc", mfDevHex(sum.exc_pc)).raw("backtrace", bt + "]")
    .flag("corrupted", sum.exc_bt_info.corrupted).num("cause", sum.ex_info.exc_cause).str("vaddr", mfDevHex(sum.ex_info.exc_vaddr))
    .str("why", why).str("dumpSha", mfDevDumpSha(sum)).end();
}
static String mfDevSelftest() {
  String a = "[";
  int passed = 0, failed = 0;
  auto check = [&](const char* name, bool ok, const String& detail, bool hard) {
    if (a.length() > 1) a += ',';
    a += MfDevJ().str("name", name).flag("ok", ok).flag("hard", hard).str("detail", detail).end();
    if (ok) passed++; else if (hard) failed++;
  };
  check("heap intact", heap_caps_check_integrity_all(false), "heap_caps_check_integrity_all", true);
  size_t freeB = heap_caps_get_free_size(MALLOC_CAP_INTERNAL), minB = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL);
  check("internal heap", freeB >= 32768 && minB >= 16384, String(freeB) + " B free, lowest " + minB + " B", true);
  size_t big = heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL);
  check("largest block", big >= 16384, String(big) + " B in one piece", true);
  size_t ps = ESP.getPsramSize();
  check("psram found", ps > 0, String(ps) + " B", true);
  bool psOk = false;
  if (ps) {
    const size_t N = 65536;
    uint32_t* m = (uint32_t*)heap_caps_malloc(N, MALLOC_CAP_SPIRAM);
    if (m) {
      for (size_t i = 0; i < N / 4; i++) m[i] = (uint32_t)(i * 2654435761u) ^ 0xA5A5A5A5u;
      psOk = true;
      for (size_t i = 0; i < N / 4; i++) if (m[i] != ((uint32_t)(i * 2654435761u) ^ 0xA5A5A5A5u)) { psOk = false; break; }
      free(m);
    }
  }
  check("psram read/write", psOk, "64 KB pattern", true);
  uint32_t want = ${board.flashMB ? board.flashMB * 1048576 : 0}, fl = ESP.getFlashChipSize();
  check("flash size", !want || fl == want, String(fl / 1048576) + " MB" + (want ? String(", build expects ") + (want / 1048576) + " MB" : String("")), true);
  UBaseType_t hwm = uxTaskGetStackHighWaterMark(NULL);
  check("loop stack", hwm >= 1024, String(hwm) + " B never used", true);
  check("loop running", mfLoopHz > 0 && mfLoopMaxMs < 2000, String(mfLoopHz) + " loops/s, longest pause " + mfLoopMaxMs + " ms", true);
  check("trace ring", mfDevRing != nullptr, mfDevRing ? String(MF_DEV_RING) + " entries in PSRAM" : String("not allocated"), true);
  check("last reset", !mfDevCrashed(), String(mfDevReason(esp_reset_reason())) + (mfDevPrevNode >= 0 ? String(", node ") + mfDevNodeId(mfDevPrevNode) : String("")), false);
  esp_core_dump_summary_t sum;
  bool dump = mfDevDump(sum);
  check("no core dump", !dump, dump ? String("a crash in task ") + sum.exc_task + " is stored: dev crash" : String("none stored"), false);
${online ? `  check("wifi", WiFi.status() == WL_CONNECTED, WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() + " " + WiFi.RSSI() + " dBm" : String("status ") + (int)WiFi.status(), false);\n` : ""}  // hard checks decide ok; the others (hard:false) are for information.
  return MfDevJ().str("dev", "selftest").flag("ok", failed == 0).num("passed", passed).num("failed", failed).raw("checks", a + "]").end();
}
String mfDevCommand(String rest) {
  rest.trim();
  int sp = rest.indexOf(' ');
  String sub = sp < 0 ? rest : rest.substring(0, sp);
  String arg = sp < 0 ? String() : rest.substring(sp + 1);
  arg.trim();
  sub.toLowerCase();
  if (sub == "" || sub == "help") return "{\"dev\":\"help\",\"commands\":[${COMMANDS.map((c) => `\\"${c}\\"`).join(",")}]}";
  if (sub == "info") return mfDevInfo();
  if (sub == "heap") return mfDevHeap();
  if (sub == "tasks") return mfDevTasks();
  if (sub == "nodes") return mfDevNodes();
  if (sub == "trace") return mfDevTrace(arg);
  if (sub == "crash") return mfDevCrash();
  if (sub == "selftest") return mfDevSelftest();
  if (sub == "clear") {
    if (mfDevStats) memset(mfDevStats, 0, sizeof(MfDevStat) * (MF_DEV_N ? MF_DEV_N : 1));
    mfDevSeq = 0; mfDevPrevNode = -1; mfDevPrevUpS = 0;
    bool erased = esp_core_dump_image_erase() == ESP_OK;
    return MfDevJ().str("dev", "clear").flag("ok", true).flag("coredumpErased", erased).end();
  }
  // A deliberate crash, to check the crash report end to end (dev crash after the restart).
  if (sub == "panic") {
    if (arg != "yes") return "{\"dev\":\"panic\",\"error\":\"type dev panic yes: the board crashes and restarts\"}";
    Serial.println("» {\"dev\":\"panic\",\"ok\":true}");
    Serial.flush();
    mfDevNode = MF_DEV_N;
    volatile uint32_t* p = nullptr;
    *p = 1;
  }
  return String("{\"dev\":\"error\",\"error\":") + mfDevEsc((String("unknown dev command '") + sub + "' (try dev help)").c_str()) + "}";
}
`;
// In node functions, first: the scope (statistics, trace, breadcrumb).
const scope = (i) => `\n  MfDevScope mfDevScope(${i}, value);`;
const command = '  if (cmd == "dev") return mfDevCommand(rest);\n';
module.exports = { supports, includes, globals, code, scope, command, HELP, RING, TRACE_PAGE, COMMANDS };
