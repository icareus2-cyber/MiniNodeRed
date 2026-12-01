// Bluetooth LE link firmware (ESP32 family only), used by the BLE in / BLE out nodes.
// Connectionless: BLE out broadcasts each message as a non-connectable advertisement
// for BURST_MS; every board scanning for the same link name receives it. No pairing,
// no roles, and any number of boards can share a link. Advertisement payload:
//   flags (3 B) + manufacturer data: FF FF | link id (3 B) | sequence (1 B) | value (≤ 20 B)
// The library callback runs in the BLE task, so received values are queued and the
// flow runs from loop(), like every other source.
const MAX_PAYLOAD = 20;
const BURST_MS = 250;
const QUEUE = 8;

// 3-byte link id: FNV-1a of the link name. Bytes are kept non-zero.
function linkId(name) {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from("microflow-ble:" + name, "utf8")) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return [h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255].map((b) => b || 1);
}
const hex = (b) => "0x" + b.toString(16).padStart(2, "0");
// C++ arguments for mfBleSend: the link's id bytes.
const sendArgs = (name) => linkId(name).map(hex).join(", ");

// Distinct link names in node order; their index is used in the generated code.
const links = (nodes) => [
  ...new Set(
    nodes
      .filter((n) => n.type === "ble-in" || n.type === "ble-out")
      .map((n) => n.config.link),
  ),
];
const uses = (nodes) => links(nodes).length > 0;

// ESP32 core 4 replaced the BLE library's API (BLE.begin(), value-type BLEScan /
// BLEAdvertising, lambda callbacks); core 3 keeps BLEDevice. The advertisement bytes
// are the same, so boards on either core hear each other.
const includes = `#include <esp_arduino_version.h>
#if ESP_ARDUINO_VERSION_MAJOR >= 4
#include <BLE.h>
#define MF_BLE4 1
#else
#include <BLEDevice.h>
#endif
`;

function globals(nodes, index) {
  const all = links(nodes.filter((n) => n.type === "ble-in"));
  const receive = nodes.some((n) => n.type === "ble-in");
  const send = nodes.some((n) => n.type === "ble-out");
  const table = all
    .map((l) => `  {${linkId(l).map(hex).join(", ")}}, // ${l}`)
    .join("\n");
  const dispatch = nodes
    .filter((n) => n.type === "ble-in")
    .map(
      (n) =>
        `    if (m.link == ${all.indexOf(n.config.link)}) node${index.get(n.id)}(v);`,
    )
    .join("\n");
  return `// Bluetooth LE link (connectionless advertising)
${
  send
    ? `struct MfBleOut { uint8_t id[3]; String value; };
MfBleOut mfBleOut[${QUEUE}];
uint8_t mfBleOutHead = 0, mfBleOutCount = 0, mfBleSeq = 1;
// Queues a value; each one is advertised for ${BURST_MS} ms in turn. A full queue drops the oldest.
void mfBleSend(uint8_t a, uint8_t b, uint8_t c, const String& value) {
  if (mfBleOutCount == ${QUEUE}) { mfBleOutHead = (mfBleOutHead + 1) % ${QUEUE}; mfBleOutCount--; }
  MfBleOut& o = mfBleOut[(mfBleOutHead + mfBleOutCount++) % ${QUEUE}];
  o.id[0] = a; o.id[1] = b; o.id[2] = c;
  o.value = value.substring(0, ${MAX_PAYLOAD});
}
void mfBleAdvertise() {
  static bool on = false;
  static unsigned long since = 0;
  if (on && millis() - since < ${BURST_MS}UL) return;
#ifdef MF_BLE4
  BLEAdvertising advertising = BLE.getAdvertising();
  BLEAdvertising* adv = &advertising;
#else
  BLEAdvertising* adv = BLEDevice::getAdvertising();
#endif
  if (on) { adv->stop(); on = false; }
  if (!mfBleOutCount) return;
  MfBleOut& o = mfBleOut[mfBleOutHead];
  mfBleOutHead = (mfBleOutHead + 1) % ${QUEUE};
  mfBleOutCount--;
  if (++mfBleSeq == 0) mfBleSeq = 1;
  BLEAdvertisementData data;
#ifdef MF_BLE4
  uint8_t m[4 + ${MAX_PAYLOAD}];
  for (int i = 0; i < 3; i++) m[i] = o.id[i];
  m[3] = mfBleSeq;
  memcpy(m + 4, o.value.c_str(), o.value.length());
  data.setFlags(BLEAdvFlag::BrEdrNotSupported); // BLE only, not discoverable
  data.setManufacturerData(0xFFFF, m, 4 + o.value.length()); // company ID 0xFFFF: no company (testing)
#else
  String m;
  m.reserve(6 + o.value.length());
  m += (char)0xFF; m += (char)0xFF; // company ID 0xFFFF: no company (testing)
  for (int i = 0; i < 3; i++) m += (char)o.id[i];
  m += (char)mfBleSeq;
  m += o.value;
  data.setFlags(0x04); // BLE only, not discoverable
  data.setManufacturerData(m);
#endif
  adv->setAdvertisementData(data);
  adv->start();
  on = true;
  since = millis();
}
`
    : ""
}${
    receive
      ? `const uint8_t MF_BLE_LINK[][3] = {
${table}
};
struct MfBleMsg { uint8_t link; uint8_t len; char data[${MAX_PAYLOAD}]; };
QueueHandle_t mfBleQueue;
volatile bool mfBleScanDone = true;
// Last sequence number per sender: each message is heard many times during its burst.
struct MfBleSeen { uint8_t mac[6]; uint8_t seq; };
MfBleSeen mfBleSeen[8] = {};
uint8_t mfBleSeenNext = 0;
// One advertisement: manufacturer data p (company ID first), from address mac.
void mfBleHeard(const uint8_t* p, size_t len, const uint8_t* mac) {
  if (!p || len < 6 || len > ${6 + MAX_PAYLOAD} || p[0] != 0xFF || p[1] != 0xFF) return;
  for (uint8_t k = 0; k < sizeof(MF_BLE_LINK) / 3; k++) {
    if (memcmp(p + 2, MF_BLE_LINK[k], 3)) continue;
    MfBleSeen* s = nullptr;
    for (MfBleSeen& e : mfBleSeen) if (!memcmp(e.mac, mac, 6)) s = &e;
    if (s && s->seq == p[5]) return; // already delivered
    if (!s) { s = &mfBleSeen[mfBleSeenNext]; mfBleSeenNext = (mfBleSeenNext + 1) % 8; memcpy(s->mac, mac, 6); }
    s->seq = p[5];
    MfBleMsg msg;
    msg.link = k;
    msg.len = len - 6;
    memcpy(msg.data, p + 6, msg.len);
    xQueueSend(mfBleQueue, &msg, 0);
    return;
  }
}
#ifndef MF_BLE4
void mfBleScanEnd(BLEScanResults) { mfBleScanDone = true; }
class MfBleScan : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice d) override {
    if (!d.haveManufacturerData()) return;
    String m = d.getManufacturerData();
    BLEAddress address = d.getAddress();
    mfBleHeard((const uint8_t*)m.c_str(), m.length(), address.getNative());
  }
};
#endif
void mfBleReceive() {
  // Scan in 30 s rounds and clear the stored results between them, so nearby
  // devices do not slowly fill the heap.
#ifdef MF_BLE4
  if (mfBleScanDone) { BLEScan scan = BLE.getScan(); mfBleScanDone = false; scan.clearResults(); scan.start(30000); }
#else
  BLEScan* scan = BLEDevice::getScan();
  if (mfBleScanDone) { mfBleScanDone = false; scan->clearResults(); scan->start(30, mfBleScanEnd, false); }
#endif
  MfBleMsg m;
  while (xQueueReceive(mfBleQueue, &m, 0) == pdTRUE) {
    String v;
    v.reserve(m.len);
    for (uint8_t i = 0; i < m.len; i++) v += m.data[i];
${dispatch}
  }
}
`
      : ""
  }`;
}

// Runs before WiFi starts. With WiFi on, the scan listens half the time so WiFi keeps its share of the radio.
function setup(nodes, net) {
  const receive = nodes.some((n) => n.type === "ble-in");
  const send = nodes.some((n) => n.type === "ble-out");
  return [
    `#ifdef MF_BLE4
  BLE.begin("");
#else
  BLEDevice::init("");
#endif`,
    send &&
      `{
#ifdef MF_BLE4
    BLEAdvertising adv = BLE.getAdvertising();
    adv.setScanResponse(false);
    adv.setType(BLEAdvType::NonConnectable);
    adv.setInterval(20, 30); // ms
#else
    BLEAdvertising* adv = BLEDevice::getAdvertising();
    adv->setScanResponse(false);
#if defined(CONFIG_NIMBLE_ENABLED)
    adv->setAdvertisementType(BLE_GAP_CONN_MODE_NON);
#else
    adv->setAdvertisementType(ADV_TYPE_NONCONN_IND);
#endif
    adv->setMinInterval(0x20); // 20 ms (units of 0.625 ms)
    adv->setMaxInterval(0x30);
#endif
    mfBleSeq = esp_random(); } // a rebooted sender must not repeat the sequence receivers saw last`,
    receive &&
      `mfBleQueue = xQueueCreate(${QUEUE}, sizeof(MfBleMsg));
  {
#ifdef MF_BLE4
    BLEScan scan = BLE.getScan();
    scan.onResult([](const BLEAdvertisedDevice& d) {
      size_t len = 0;
      const uint8_t* p = d.getManufacturerData(&len);
      BTAddress address = d.getAddress();
      mfBleHeard(p, len, address.data());
    });
    scan.onComplete([](BLEScan::Results&) { mfBleScanDone = true; });
    scan.setFilterDuplicates(false); // report every advertisement
    scan.setActiveScan(false);
    scan.setInterval(100);
    scan.setWindow(${net ? 50 : 99});
#else
    BLEScan* scan = BLEDevice::getScan();
    scan->setAdvertisedDeviceCallbacks(new MfBleScan(), true); // true: report every advertisement
    scan->setActiveScan(false);
    scan->setInterval(100);
    scan->setWindow(${net ? 50 : 99});
#endif
  }`,
  ].filter(Boolean);
}

const loop = (nodes) =>
  [
    nodes.some((n) => n.type === "ble-out") && "mfBleAdvertise();",
    nodes.some((n) => n.type === "ble-in") && "mfBleReceive();",
  ].filter(Boolean);

module.exports = {
  MAX_PAYLOAD,
  BURST_MS,
  linkId,
  sendArgs,
  links,
  uses,
  includes,
  globals,
  setup,
  loop,
};
