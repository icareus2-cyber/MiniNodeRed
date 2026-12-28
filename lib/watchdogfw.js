// Watchdog (flow.watchdog, seconds; ticked on the CPU, public/chipuses.js): when loop() does
// not come round for that long, the program hangs somewhere, and the board restarts by
// itself. ESP32: the task watchdog, which the Arduino core feeds once per loop().
const FAMILY = "esp32"; // (an ESP8266 always has one of its own, of a few seconds)
const DEFAULT = 10;
const MIN = 5;
const MAX = 600;
const secondsOf = (flow, family) => (family === FAMILY ? flow.watchdog || 0 : 0);
const includes = "#include <esp_task_wdt.h>\n";
// Off for as long as an MfNoWatch lives: work with a time limit of its own that may take
// longer (logging in to a broker, an update over WiFi, a command typed in the terminal).
const globals = (seconds) => `// Watchdog: the board restarts when the program hangs for ${seconds} s.
bool mfWatching = false;
struct MfNoWatch {
  bool was;
  MfNoWatch() : was(mfWatching) { if (was) { disableLoopWDT(); mfWatching = false; } }
  ~MfNoWatch() { if (was) { enableLoopWDT(); mfWatching = true; } }
};
void mfWatchdogBegin() {
#if ESP_IDF_VERSION_MAJOR >= 5
  esp_task_wdt_config_t c = {};
  c.timeout_ms = ${seconds * 1000};
  c.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&c) != ESP_OK) esp_task_wdt_init(&c);
#else
  esp_task_wdt_init(${seconds}, true);
#endif
  enableLoopWDT();
  mfWatching = true;
  if (esp_reset_reason() == ESP_RST_TASK_WDT) Serial.println("Watchdog: the program was stuck for ${seconds} s, so the board restarted itself.");
}`;
module.exports = { FAMILY, DEFAULT, MIN, MAX, secondsOf, includes, globals };
