// Problems of the board itself that run onError() in C/C++ nodes (lib/nodes.js), with
// errorText (and `from` empty, as no input sent them):
//
//   WiFiLost             no network (WiFi, or Ethernet) for 15 s; flows that use it
//   MqttLost             network, but no MQTT broker for 15 s; flows with MQTT nodes
//   LowMemory            little free memory left (not checked while it stays low)
//   RestartedAfterCrash  once after a start that a crash or a watchdog caused
//                        (ESP32 and ESP8266; the other boards do not tell)
//
// Each is told once, and again only after it was well in between. WiFi and MQTT are
// watched from the start, so a wrong password is told too. Every C/C++ node with code
// in onError() gets them.
const LOST_MS = 15000;
const LOW_HEAP = { esp32: 20000, esp8266: 6000, rp2040: 16000, ameba: 16000 }; // bytes
const CRASHED = {
  esp32: `  esp_reset_reason_t r = esp_reset_reason();
  return r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT;`,
  esp8266: `  uint32_t r = ESP.getResetInfoPtr()->reason;
  return r == REASON_WDT_RST || r == REASON_EXCEPTION_RST || r == REASON_SOFT_WDT_RST;`,
};
// handlers: the C++ calls' namespaces (node numbers) of the nodes with onError() code.
function globals({ handlers, family, network, mqtt }) {
  if (!handlers.length) return "";
  const low = LOW_HEAP[family] || 16000;
  const lost = (name, bad) => `  { static unsigned long since = millis(); static bool told = false;
    if (!(${bad})) { since = millis(); told = false; }
    else if (!told && millis() - since >= ${LOST_MS}UL) { told = true; mfSystemError("${name}"); } }
`;
  return `
// Problems of the board itself: onError() of the C/C++ nodes (lib/syswatch.js).
void mfSystemError(const char* text) {
${handlers.map((i) => `  mfArduino${i}::mfSystem(text);`).join("\n")}
}
${CRASHED[family] ? `bool mfCrashedBefore() {\n${CRASHED[family]}\n}\n` : ""}void mfSystemWatch() {
${
  CRASHED[family]
    ? `  { static bool first = true; if (first) { first = false; if (mfCrashedBefore()) mfSystemError("RestartedAfterCrash"); } }
`
    : ""
}  static unsigned long checked = 0;
  if (millis() - checked < 250) return;
  checked = millis();
${network ? lost("WiFiLost", "WiFi.status() != WL_CONNECTED") : ""}${mqtt ? lost("MqttLost", "WiFi.status() == WL_CONNECTED && !mqtt.connected()") : ""}  { static bool told = false; unsigned long heap = ESP.getFreeHeap();
    if (heap >= ${low * 1.5}UL) told = false;
    else if (!told && heap < ${low}UL) { told = true; mfSystemError("LowMemory"); } }
}
`;
}
module.exports = { LOST_MS, LOW_HEAP, globals };
