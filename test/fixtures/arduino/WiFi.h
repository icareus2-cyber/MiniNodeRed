// Stand-in for tests (see Arduino.h).
#pragma once
#define WL_CONNECTED 3
#define WIFI_STA 1
#define WIFI_OFF 0
// The core's WiFi events (WiFi.onEvent), as far as the sketch uses them.
enum WiFiEvent_t { ARDUINO_EVENT_WIFI_STA_DISCONNECTED = 5, ARDUINO_EVENT_WIFI_STA_GOT_IP = 7 };
struct WiFiEventInfo_t { struct { uint8_t bssid[6]; uint8_t reason; int8_t rssi; } wifi_sta_disconnected; };
enum wifi_power_t { WIFI_POWER_11dBm = 44, WIFI_POWER_15dBm = 60 };
struct IPAddress { String toString() const { return String("1.2.3.4"); } };
struct WiFiT { int status() { return WL_CONNECTED; } void persistent(bool) {} void mode(int) {} void begin(const char*, const char*) {} void disconnect() {} IPAddress localIP() { return IPAddress(); } int RSSI(int = 0) { return -50; } int scanNetworks() { return 0; } String SSID(int = 0) { return String(); } int channel(int = 0) { return 1; } void scanDelete() {} void onEvent(void (*)(WiFiEvent_t, WiFiEventInfo_t)) {} bool setTxPower(wifi_power_t) { return true; } bool setSleep(bool) { return true; } wifi_power_t getTxPower() { return WIFI_POWER_15dBm; } IPAddress gatewayIP() { return IPAddress(); } uint8_t* BSSID() { static uint8_t b[6] = {}; return b; } } WiFi;
// What a raw web response (e.g. the camera's live video) writes; it stays connected
// for mfClientChecks calls of connected().
inline std::string mfClientOut;
inline int mfClientChecks = 3;
struct WiFiClient {
  bool connect(IPAddress, uint16_t, int32_t = 0) { return true; }
  bool connected() { return mfClientChecks-- > 0; }
  size_t print(const char* s) { mfClientOut += s; return strlen(s); }
  size_t write(const uint8_t* p, size_t n) { mfClientOut.append((const char*)p, n); return n; }
  void stop() {}
};
// The board's name on the network (ESPmDNS).
struct MDNST { bool begin(const char*) { return true; } bool addService(const char*, const char*, uint16_t) { return true; } };
inline MDNST MDNS;
