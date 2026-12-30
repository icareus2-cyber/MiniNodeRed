// USB from a phone: Chrome on Android opens the board's USB chip itself (WebUSB), where
// Web Serial has no USB ports (Android 16 and older, and many newer phones). One class
// per kind of USB chip, each looking like a Web Serial port, so public/webflash.js
// writes the board with it as it does on a computer.
//   WCH CH340 / CH341: esptool-js's own WebUSBSerialPort.
//   USB "CDC" devices: CH343 / CH9102, and an ESP32-S3 / C3 / C6 on its own USB.
//   Silicon Labs CP2102 / CP2104.
// Not here: FTDI. (Loaded by public/mobile.js as a module.)
import { WebUSBSerialPort } from "./vendor/esptool-js-0.7.1.js";

const WCH = 0x1a86, SILABS = 0x10c4, ESPRESSIF = 0x303a;
export const FILTERS = [{ vendorId: WCH }, { vendorId: ESPRESSIF }, { vendorId: SILABS }];

const ok = (r, what) => {
  if (r.status !== "ok") throw Error(`USB: ${what} failed (${r.status})`);
};
const has = (alt, dir) => alt.endpoints.find((e) => e.type === "bulk" && e.direction === dir);

// What the two classes share: open, the data endpoints, the queue of control requests.
class UsbPort extends WebUSBSerialPort {
  async open({ baudRate = 115200 } = {}) {
    const d = this.usbDevice;
    if (d.opened) await this.close();
    await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const all = d.configuration.interfaces;
    const data = all.find((i) => i.alternates[0].interfaceClass === this.dataClass && has(i.alternates[0], "in") && has(i.alternates[0], "out"));
    if (!data) throw Error("This USB device has no serial port.");
    const control = all.find((i) => i.alternates[0].interfaceClass === 2);
    this.interfaceNumber = data.interfaceNumber;
    this.controlNumber = (this.dataClass === 10 && control ? control : data).interfaceNumber;
    this.endpointIn = has(data.alternates[0], "in").endpointNumber;
    this.endpointOut = has(data.alternates[0], "out").endpointNumber;
    if (this.controlNumber !== this.interfaceNumber) await d.claimInterface(this.controlNumber);
    await d.claimInterface(this.interfaceNumber);
    await this.start();
    await this.setBaudRate(baudRate);
    await this.setSignals({ dataTerminalReady: false, requestToSend: false });
    this.createStreams();
  }
  async start() {}
  // One control request after the other (setBaudRate, setSignals).
  ask(requestType, request, value, data) {
    const run = this.controlQueue.then(async () =>
      ok(
        await this.usbDevice.controlTransferOut({ requestType, recipient: "interface", request, value, index: this.controlNumber }, ...(data ? [data] : [])),
        `control request 0x${request.toString(16)}`,
      ),
    );
    this.controlQueue = run.catch(() => {});
    return run;
  }
}

// USB CDC-ACM (USB CDC specification 1.1, 6.2.12 and 6.2.14).
export class CdcPort extends UsbPort {
  dataClass = 10;
  setBaudRate(baud) {
    const d = new DataView(new ArrayBuffer(7));
    d.setUint32(0, baud, true);
    d.setUint8(6, 8); // 8 data bits, no parity, 1 stop bit
    return this.ask("class", 0x20, 0, d.buffer);
  }
  setSignals({ dataTerminalReady, requestToSend }) {
    this.currentDtr = dataTerminalReady ?? this.currentDtr;
    this.currentRts = requestToSend ?? this.currentRts;
    return this.ask("class", 0x22, (this.currentDtr ? 1 : 0) | (this.currentRts ? 2 : 0));
  }
}

// CP210x (Silicon Labs AN571: IFC_ENABLE, SET_LINE_CTL, SET_BAUDRATE, SET_MHS).
export class Cp210xPort extends UsbPort {
  dataClass = 0xff;
  async start() {
    await this.ask("vendor", 0x00, 1);
    await this.ask("vendor", 0x03, 0x0800); // 8 data bits, no parity, 1 stop bit
  }
  setBaudRate(baud) {
    const d = new DataView(new ArrayBuffer(4));
    d.setUint32(0, baud, true);
    return this.ask("vendor", 0x1e, 0, d.buffer);
  }
  setSignals({ dataTerminalReady, requestToSend }) {
    this.currentDtr = dataTerminalReady ?? this.currentDtr;
    this.currentRts = requestToSend ?? this.currentRts;
    // Bits 0 and 1: DTR and RTS; bits 8 and 9: both are set by this request.
    return this.ask("vendor", 0x07, 0x0300 | (this.currentDtr ? 1 : 0) | (this.currentRts ? 2 : 0));
  }
  async close() {
    if (this.usbDevice.opened) await this.ask("vendor", 0x00, 0).catch(() => {});
    return super.close();
  }
}

// The port of a USB device the visitor chose, by what the device says it is.
export function portOf(device) {
  if (device.vendorId === SILABS) return new Cp210xPort(device);
  const cdc = (device.configurations || []).some((c) => c.interfaces.some((i) => i.alternates[0].interfaceClass === 10));
  if (cdc) return new CdcPort(device);
  if (device.vendorId === WCH) return new WebUSBSerialPort(device);
  const hex = (n) => n.toString(16).padStart(4, "0");
  throw Error(`The phone sees “${device.productName || "no name"}” (USB ${hex(device.vendorId)}:${hex(device.productId || 0)}), but this page does not know that USB chip yet.`);
}
// The board plugged in, when it is the only one and the visitor allowed it before: at
// once. Else Chrome's own list, which it shows only right after a tap; asking() is called
// before it opens.
export async function chooseBoard(asking, usb = navigator.usb) {
  const known = (await usb.getDevices?.().catch(() => [])) || [];
  const mine = known.filter((d) => FILTERS.some((f) => f.vendorId === d.vendorId));
  if (mine.length === 1) return portOf(mine[0]);
  asking?.();
  return portOf(await usb.requestDevice({ filters: FILTERS }));
}
// Every USB device the phone sees: is the board missing, or only not known here?
export async function chooseAny(asking, usb = navigator.usb) {
  asking?.();
  return portOf(await usb.requestDevice({ filters: [] }));
}
