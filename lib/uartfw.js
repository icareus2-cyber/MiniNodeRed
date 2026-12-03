// Serial port (UART) part: a device on two pins (RX, TX) such as a GPS, another
// board or a sensor module that talks in lines of text. The part gives the program
// two signals, each run by a hidden node type that pin nodes become (lib/parts.js):
//   uart-in   Input pin "received line": sends each line received (without the
//             line ending); text that stops without a line ending is sent after
//             50 ms of quiet, and a line stops at 256 characters. Received as
//             "Terminal": as the Terminal node, "<command> <data>" typed there sends
//             <data>, and the port answers (no 50 ms rule: people type slowly).
//   uart-out  Output pin "send": sends the value, then the chosen line ending.
// One serial port per chip. The port object is shared by both nodes:
//   ESP32 family: Serial1 (UART1) on any two pins (Serial stays the USB log).
//   Pico (RP2040 / RP2350): UART0 or UART1 when both pins belong to it, else
//            SerialPIO (a UART in the PIO hardware), any two pins.
//   ESP8266, BW16 (Realtek): not offered (boards.js feature "uart"). The ESP8266's only
//            UART that can receive is the USB log; SoftwareSerial is not used.

const BAUDS = ["1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200", "230400"];
const ENDINGS = { lf: "\\n", crlf: "\\r\\n", cr: "\\r", none: "" };
// The Pico's hardware UART for these pins: "Serial1" (UART0), "Serial2" (UART1) or "".
const PICO_UARTS = { Serial1: { tx: [0, 12, 16, 28], rx: [1, 13, 17, 29] }, Serial2: { tx: [4, 8, 20, 24], rx: [5, 9, 21, 25] } };
const picoUart = (c) =>
  Object.keys(PICO_UARTS).find((k) => PICO_UARTS[k].tx.includes(c.tx) && PICO_UARTS[k].rx.includes(c.rx)) || "";
const fields = [
  // Saved without it: lines. A new part starts as a terminal (public/peripherals.js).
  {
    key: "mode",
    label: "Received text",
    type: "select",
    default: "lines",
    options: {
      terminal: "Terminal: <command> <data> sends <data>",
      lines: "Every line, as it is (GPS, sensor module, another board)",
    },
  },
  { key: "command", label: "Command word", type: "text", default: "say", when: { mode: ["terminal"] } },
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
// The command word, as in a Terminal node.
function checkCommand(c, name) {
  if (c.mode !== "terminal") return;
  c.command = String(c.command).trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,23}$/.test(c.command))
    throw Error(`${name}: Command word may use letters, digits, - and _ (max 24), starting with a letter.`);
}
const help =
  "A serial port (hardware UART) on two pins you choose; the USB port stays free. As a terminal it works like the Terminal node: type '<command> <data>' in a serial terminal on a USB-to-serial adapter and <data> goes into the flow. With every line it suits a device such as a GPS, another board or a sensor module. Wire the device's TX to the RX pin, its RX to the TX pin, and GND to GND. 3.3 V signals only (use a level shifter for a 5 V device). The Input pin node sends what is received; the Output pin node sends text and the line ending. Both ends must use the same speed.";

// The port, once per sketch (both nodes may declare it).
function globals(n, i, build) {
  const c = n.config;
  const family = build?.family;
  const pico = family === "rp2040" ? picoUart(c) : "";
  const port =
    family === "rp2040"
      ? pico
        ? `SerialUART& mfUart = ${pico}; // hardware ${pico === "Serial1" ? "UART0" : "UART1"}`
        : `SerialPIO mfUart(${c.tx}, ${c.rx}); // TX, RX (a PIO UART: these pins share no hardware UART)`
      : "HardwareSerial& mfUart = Serial1; // UART1; Serial stays the USB log";
  const begin =
    family === "rp2040"
      ? `${pico ? `mfUart.setTX(${c.tx}); mfUart.setRX(${c.rx}); ` : ""}mfUart.begin(${c.baud});`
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

// Terminal: CR, LF or both end a line; the answer goes back over the same port.
function terminalLoop(n, i) {
  const c = { ...n.config };
  checkCommand(c, n.label || "Serial port"); // it goes into the code: checked here too
  return `{ static String line${i};
  while (mfUart.available()) {
    char ch = (char)mfUart.read();
    if (ch != '\\r' && ch != '\\n') {
      if (ch == 8 || ch == 127) { if (line${i}.length()) line${i}.remove(line${i}.length() - 1); } // backspace
      else if (line${i}.length() < 256) line${i} += ch;
      continue;
    }
    String l = line${i};
    line${i} = "";
    l.trim();
    if (!l.length()) continue;
    int sp = l.indexOf(' ');
    String cmd = sp < 0 ? l : l.substring(0, sp);
    String data = sp < 0 ? String() : l.substring(sp + 1);
    cmd.toLowerCase();
    data.trim();
    if (cmd == "${c.command}") {
      node${i}(data);
      mfUart.println(String("» → ${c.command}: \\"") + data + "\\"");
    } else mfUart.println("» error: unknown command (${c.command} <data>)");
  } }`;
}
const inFw = {
  globals,
  setup,
  // Bytes into a line; the line goes on at its ending, at 256 characters, or after
  // 50 ms without a byte (devices that send no line ending).
  loop: (n, i) =>
    n.config.mode === "terminal" ? terminalLoop(n, i) : `{ static String line${i}; static unsigned long at${i} = 0;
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
module.exports = { checkCommand, fields, help, inFw, outFw, hostOut, BAUDS, ENDINGS };
