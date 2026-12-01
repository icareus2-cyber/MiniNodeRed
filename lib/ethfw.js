// Ethernet instead of WiFi: a W5500 module on SPI (ESP32 boards, Arduino-ESP32
// core 3 or newer). The board's web server, MQTT and remote update run on it
// unchanged: in core 3+ the network clients work on any network interface.
// The rest of the firmware is written for WiFi; port() maps its WiFi status and
// IP calls onto Ethernet, the way lib/amebafw.js maps calls for Realtek boards.
//
// Wiring (3.3 V module): VCC 3.3 V, GND, SCK, MISO, MOSI and CS to the pins set in
// the Device panel; INT and RST are optional (-1: polling, the module's own reset).

// Pins of a board without SPI defaults: the Freenove ESP32-S3 CAM's free pins.
const FREENOVE = { cs: 1, irq: -1, rst: -1, sck: 47, miso: 21, mosi: 14 };
const ROLES = ["cs", "irq", "rst", "sck", "miso", "mosi"];
const OPTIONAL = new Set(["irq", "rst"]);
const NAMES = { cs: "CS", irq: "INT", rst: "RST", sck: "SCK", miso: "MISO", mosi: "MOSI" };

// Default pins: an onboard W5500's (board.eth), else the board's SPI pins (CS on SS),
// else the Freenove set.
function defaults(board, spi) {
  if (board?.eth) return { ...board.eth };
  if (spi && [spi.sck, spi.miso, spi.mosi, spi.ss].every(Number.isInteger))
    return { cs: spi.ss, irq: -1, rst: -1, sck: spi.sck, miso: spi.miso, mosi: spi.mosi };
  return { ...FREENOVE };
}

// The settings' pins, checked against the board. Throws with a readable message.
function pinsOf(raw, board) {
  const pins = {};
  for (const role of ROLES) {
    const v = raw?.[role];
    const n = v === "" || v === undefined || v === null ? (OPTIONAL.has(role) ? -1 : NaN) : Number(v);
    if (!Number.isInteger(n))
      throw Error(`Ethernet (W5500): set the ${NAMES[role]} pin in the Device panel.`);
    if (n === -1 && OPTIONAL.has(role)) {
      pins[role] = -1;
      continue;
    }
    // An onboard W5500's own pins are not offered to nodes, but are right here.
    if (board?.gpio && !board.gpio.includes(n) && board.eth?.[role] !== n)
      throw Error(
        `Ethernet (W5500): GPIO ${n} (${NAMES[role]}) is not a free pin on ${board.label}. Free pins: ${board.gpio.join(", ")}.`,
      );
    pins[role] = n;
  }
  const used = ROLES.filter((r) => pins[r] !== -1);
  for (const [k, a] of used.entries())
    for (const b of used.slice(k + 1))
      if (pins[a] === pins[b])
        throw Error(
          `Ethernet (W5500): ${NAMES[a]} and ${NAMES[b]} are both on GPIO ${pins[a]}; each needs its own pin.`,
        );
  return pins;
}

// GPIOs the module takes (for the flow's pin check).
const usedPins = (pins) =>
  ROLES.filter((r) => pins[r] !== -1).map((r) => [pins[r], `Ethernet ${NAMES[r]}`]);

const includes = "#include <ETH.h>\n#include <SPI.h>\n";

const globals = (pins) => `// Ethernet (W5500 on SPI): the LAN connection instead of WiFi.
#if ESP_ARDUINO_VERSION_MAJOR < 3
#error "Ethernet with a W5500 needs the Arduino-ESP32 core 3 or newer (Boards Manager: esp32)."
#endif
const int MF_ETH_CS = ${pins.cs}, MF_ETH_INT = ${pins.irq}, MF_ETH_RST = ${pins.rst};
const int MF_ETH_SCK = ${pins.sck}, MF_ETH_MISO = ${pins.miso}, MF_ETH_MOSI = ${pins.mosi};
bool mfEthFound = false;
// Cable in, link up and an address from the router (DHCP). The link is read from the
// W5500 over SPI, so at most every 250 ms (loop() runs many times a second).
bool mfNetUp() {
  static bool up = false;
  static unsigned long at = 0;
  if (!at || millis() - at >= 250UL) { at = millis() | 1; up = mfEthFound && ETH.linkUp() && ETH.hasIP(); }
  return up;
}
`;

const setup = [
  "WiFi.mode(WIFI_OFF); // the LAN is Ethernet (W5500); WiFi stays off",
  "SPI.begin(MF_ETH_SCK, MF_ETH_MISO, MF_ETH_MOSI);",
  "mfEthFound = ETH.begin(ETH_PHY_W5500, 1, MF_ETH_CS, MF_ETH_INT, MF_ETH_RST, SPI);",
  'if (!mfEthFound) Serial.println("Ethernet: no W5500 found. Check its 3.3 V, GND, SCK, MISO, MOSI and CS wires.");',
];

// Says on USB serial when the cable / router connection comes and goes (a missing
// connection only after 8 s from start, while DHCP may still be answering). A change
// is told once it has lasted 2 s, so a link that flickers does not fill the console
// with the same address.
const loop = `  { static int mfEthWas = -1, mfEthSeen = -1;
    static unsigned long mfEthSince = 0;
    int up = mfNetUp() ? 1 : 0;
    if (up != mfEthSeen) { mfEthSeen = up; mfEthSince = millis(); }
    if (up != mfEthWas && millis() - mfEthSince >= 2000UL && (up || millis() > 8000UL)) {
      mfEthWas = up;
      if (up) Serial.println(String("Ethernet connected: ") + ETH.localIP().toString() + " (" + String(ETH.linkSpeed()) + " Mbps)");
      else if (mfEthFound) Serial.println(ETH.linkUp() ? "Ethernet: cable in, waiting for an address from the router (DHCP)" : "Ethernet: no link. Is the cable plugged into the router or switch?");
    } }
`;

// The firmware's WiFi status, IP and signal calls, on Ethernet.
function port(source) {
  return source
    .replace(/String\(WiFi\.RSSI\(\)\) \+ " dBm"/g, 'String(ETH.linkSpeed()) + " Mbps"')
    .replace(/" · wifi "/g, '" · ethernet "')
    .replace(/\(int\)WiFi\.status\(\)/g, "(mfNetUp() ? 3 : 6)") // WL_CONNECTED : WL_DISCONNECTED
    .replace(/WiFi\.status\(\) == WL_CONNECTED/g, "mfNetUp()")
    .replace(/WiFi\.status\(\) != WL_CONNECTED/g, "!mfNetUp()")
    .replace(/WiFi\.localIP\(\)/g, "ETH.localIP()")
    .replace(/WiFi\.RSSI\(\)/g, "0");
}

module.exports = {
  FREENOVE,
  ROLES,
  NAMES,
  defaults,
  pinsOf,
  usedPins,
  includes,
  globals,
  setup,
  loop,
  port,
};
