// Serial port (UART) part: a device on two pins (RX, TX) such as a GPS, another
// board or a sensor module that talks in lines of text. The part gives the program
// two signals, each run by a hidden node type that pin nodes become (lib/parts.js):
//   uart-in   Read pin "received line": sends each line received (without the
//             line ending); text that stops without a line ending is sent after
//             50 ms of quiet, and a line stops at 256 characters.
//   uart-out  Write pin "send": sends the value, then the chosen line ending.
// One serial port per chip. The port object is shared by both nodes:
//   ESP32 family: Serial1 (UART1) on any two pins (Serial stays the USB log).
//   ESP8266: SoftwareSerial (bundled with the core), any two pins; up to about
//            57600 baud is reliable.
//   Pico (RP2040 / RP2350): SerialPIO, a UART made by the PIO, any two pins.
//   BW16 (Realtek): not offered (boards.js feature "uart").

const BAUDS = ["1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200", "230400"];
const ENDINGS = { lf: "\\n", crlf: "\\r\\n", cr: "\\r", none: "" };
const fields = [
  {
    key: "baud",
    label: "Speed (baud)",
    type: "select",
    default: "9600",
    options: Object.fromEntries(BAUDS.map((b) => [b, b])),
  },
  {
    key: "ending",
    label: "Line ending when sending",
    type: "select",
    default: "lf",
    options: {
      lf: "Newline (\\n)",
      crlf: "Carriage return + newline (\\r\\n)",
      cr: "Carriage return (\\r)",
      none: "None (the text only)",
    },
  },
];
const help =
  "A device that talks over a serial port (UART), such as a GPS, another board or a sensor module: its TX to the RX pin, its RX to the TX pin, and GND to GND. 3.3 V signals only (use a level shifter for a 5 V device). The Read pin node sends each line received; the Write pin node sends text and the line ending. Both ends must use the same speed.";

// The port, once per sketch (both nodes may declare it).
function globals(n, i, build) {
  const c = n.config;
  const family = build?.family;
  const port =
    family === "esp8266"
      ? `#include <SoftwareSerial.h>\nSoftwareSerial mfUart(${c.rx}, ${c.tx}); // RX, TX`
      : family === "rp2040"
        ? `SerialPIO mfUart(${c.tx}, ${c.rx}); // TX, RX (a PIO UART)`
        : "HardwareSerial& mfUart = Serial1; // UART1; Serial stays the USB log";
  const begin =
    family === "esp8266" || family === "rp2040"
      ? `mfUart.begin(${c.baud});`
      : `mfUart.begin(${c.baud}, SERIAL_8N1, ${c.rx}, ${c.tx});`;
  return `#ifndef MF_UART
#define MF_UART
// Serial port: RX GPIO ${c.rx}, TX GPIO ${c.tx}, ${c.baud} baud.
${port}
bool mfUartOn = false;
void mfUartBegin() { if (mfUartOn) return; mfUartOn = true; ${begin} }
#endif`;
}
const setup = () => "mfUartBegin();";

const inFw = {
  globals,
  setup,
  // Bytes into a line; the line goes on at its ending, at 256 characters, or after
  // 50 ms without a byte (devices that send no line ending).
  loop: (n, i) =>
    `{ static String line${i}; static unsigned long at${i} = 0;
  while (mfUart.available()) {
    char ch = (char)mfUart.read();
    at${i} = millis();
    if (ch == '\\r') continue;
    if (ch == '\\n') { String l = line${i}; line${i} = ""; if (l.length()) node${i}(l); continue; }
    line${i} += ch;
    if (line${i}.length() >= 256) { String l = line${i}; line${i} = ""; node${i}(l); }
  }
  if (line${i}.length() && millis() - at${i} >= 50) { String l = line${i}; line${i} = ""; node${i}(l); } }`,
};
const outFw = {
  globals,
  setup,
  body: (n) => {
    const end = ENDINGS[n.config.ending] ?? "\\n";
    return end ? `mfUart.print(value); mfUart.print("${end}");` : "mfUart.print(value);";
  },
};
// Simulator: lines typed on the box come in; sent text goes to the log.
function hostOut(v, n, ctx) {
  ctx.log?.(`${n.label}: serial TX ← ${String(v)}`);
  return v;
}
module.exports = { fields, help, inFw, outFw, hostOut, BAUDS, ENDINGS };
