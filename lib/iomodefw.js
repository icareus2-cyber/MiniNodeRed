// Serial I/O mode: the program runs on the real chip, with real communication (WiFi,
// MQTT, ESP-NOW…), but every pin of the flow goes over the serial port instead of to the
// hardware: inputs take the PC's values ("emu …", lib/emufw.js), outputs are reported and
// the pins are left alone. A jumper chooses it when the board starts (board.ioJumper to
// GND); without the jumper the same program works the real pins. Debug builds only.
// "With Simulate" (settings.serialIo, a box beside ↥ Upload) builds a program that is always
// in this mode: no jumper, any board. Uploading without it gives the real pins back.
const always = `
// ── Serial I/O mode: built "With Simulate", all pins go over the serial port ──
bool mfIo = true;
`;
const code = (pin) => `
// ── Serial I/O mode: GPIO ${pin} joined to GND at the start ──
#if CONFIG_IDF_TARGET_ESP32S3
#include "soc/usb_serial_jtag_reg.h"
#endif
bool mfIo = false; // read once, in setup(): a jumper that comes loose starts nothing
bool mfIoJumper() {
  pinMode(${pin}, INPUT_PULLUP);
  delay(5);
  bool low = true;
  for (int k = 0; k < 5 && low; k++) { low = digitalRead(${pin}) == LOW; delay(1); }
  // A computer on the USB socket also pulls this line down, but weakly (15 k): the
  // weakest drive still lifts it. A jumper to GND holds it low.
  if (low) {
    gpio_set_drive_capability((gpio_num_t)${pin}, GPIO_DRIVE_CAP_0);
    pinMode(${pin}, OUTPUT);
    digitalWrite(${pin}, HIGH);
    delayMicroseconds(20);
    low = digitalRead(${pin}) == LOW;
  }
  pinMode(${pin}, INPUT);
#if CONFIG_IDF_TARGET_ESP32S3
  if (!low) SET_PERI_REG_MASK(USB_SERIAL_JTAG_CONF0_REG, USB_SERIAL_JTAG_USB_PAD_ENABLE); // the USB socket works again
#endif
  return low;
}
`;
// Hardware code that does not run in Serial I/O mode.
const real = (code) => (code ? `if (!mfIo) { // real pins only (not in Serial I/O mode)\n  ${code}\n  }` : code);
// setup(), first thing: pins = [[pin, start value]] of the Input pins, devices = the
// indexes of the sensors (their readings come from the PC).
const setup = (pin, { pins = [], devices = [] } = {}) =>
  `${pin === null ? "" : "mfIo = mfIoJumper();\n  "}if (mfIo) { // Serial I/O mode
    mfEmuLive = mfEmuAlways = true;
${[
  ...pins.map(([p, idle]) => `    mfEmu[${p}] = mfEmuIdle[${p}] = ${idle};`),
  ...devices.map((i) => `    mfEmuOn[${i}] = mfEmuLock[${i}] = true; mfEmuVal[${i}] = "0";`),
].join("\n")}
  }`;
// (C/C++ nodes cannot use pins themselves: lib/nodes.js checkArduino.)
module.exports = { always, code, real, setup };
