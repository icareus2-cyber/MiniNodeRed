// Upload from an Android phone: public/mobile.js (the first program, what a program
// needs) and public/webusb.js (the USB chips).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { build, validate } = require("../lib/flow");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
const page = (() => {
  const s = read("mobile.js");
  const part = s.slice(s.indexOf("// ── The first program"), s.indexOf("// ── The page ──")).replace(/^export /gm, "");
  return new Function("call", `${part}; return { FIRST, firstFlow, needs };`)();
})();
const ask = async (_url, { flow, settings }) => build(validate(flow), settings);
const example = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, `../examples/${n}.json`), "utf8")).flow;

test("the first program builds for every board that has one, without a network", async () => {
  for (const board of Object.keys(page.FIRST))
    assert.deepEqual(await page.needs(page.firstFlow(board), board, ask), { network: false, mqtt: false, wifi: false }, board);
});
test("the page asks for WiFi and a broker only when the program needs them", async () => {
  assert.equal((await page.needs(example("learn-02-switch-and-led"), "esp32", ask)).wifi, false);
  assert.deepEqual(await page.needs(example("hotspot-web-page"), "freenove-s3cam", ask), { network: true, mqtt: false, wifi: false });
  assert.deepEqual(await page.needs(example("learn-08-mqtt-remote"), "esp32", ask), { network: true, mqtt: true, wifi: true });
  await assert.rejects(page.needs(example("learn-02-switch-and-led"), "ttgo-t-display", ask), /GPIO 14 is not available/);
});

const usb = (() => {
  class WebUSBSerialPort {
    constructor(d) {
      Object.assign(this, { usbDevice: d, currentDtr: false, currentRts: false, controlQueue: Promise.resolve() });
    }
    createStreams() {}
    async close() {}
  }
  const s = read("webusb.js").replace(/^import .*$/m, "").replace(/^export /gm, "");
  return new Function("WebUSBSerialPort", `${s}; return { portOf, chooseBoard, CdcPort, Cp210xPort, WebUSBSerialPort };`)(WebUSBSerialPort);
})();
function device(vendorId, classes) {
  const ends = [{ type: "bulk", direction: "in", endpointNumber: 1 }, { type: "bulk", direction: "out", endpointNumber: 2 }];
  const interfaces = classes.map((c, i) => ({ interfaceNumber: i, alternates: [{ interfaceClass: c, endpoints: c === 2 ? [] : ends }] }));
  const conf = { interfaces }, asked = [], claimed = [];
  return {
    vendorId, configurations: [conf], configuration: conf, asked, claimed,
    async open() {}, async claimInterface(n) { claimed.push(n); },
    async controlTransferOut(q, data) {
      asked.push([q.requestType, q.request, q.value, q.index, ...(data ? [Buffer.from(data).toString("hex")] : [])]);
      return { status: "ok" };
    },
  };
}
test("each USB chip gets its own commands", async () => {
  const s3 = device(0x303a, [2, 10]);
  const cdc = usb.portOf(s3);
  assert.ok(cdc instanceof usb.CdcPort);
  await cdc.open({ baudRate: 115200 });
  await cdc.setSignals({ requestToSend: true });
  assert.deepEqual(s3.claimed, [0, 1]);
  assert.deepEqual(s3.asked, [["class", 0x20, 0, 0, "00c20100000008"], ["class", 0x22, 0, 0], ["class", 0x22, 2, 0]]);
  const cp = device(0x10c4, [255]);
  const p = usb.portOf(cp);
  await p.open({ baudRate: 460800 });
  await p.setSignals({ dataTerminalReady: true });
  assert.deepEqual(cp.asked, [["vendor", 0, 1, 0], ["vendor", 3, 0x800, 0], ["vendor", 0x1e, 0, 0, "00080700"], ["vendor", 7, 0x300, 0], ["vendor", 7, 0x301, 0]]);
  assert.ok(usb.portOf(device(0x1a86, [2, 10])) instanceof usb.CdcPort, "CH343 / CH9102");
  assert.equal(usb.portOf(device(0x1a86, [255])).constructor, usb.WebUSBSerialPort, "CH340");
  assert.throws(() => usb.portOf(device(0x1234, [255])), /USB 1234:0000.*does not know/);
});
test("a board allowed before is used at once; two boards, or none, open the list", async () => {
  const run = async (known) => {
    const seen = [];
    const api = { getDevices: async () => known, requestDevice: async (o) => (seen.push(o.filters.length), device(0x10c4, [255])) };
    const port = await usb.chooseBoard(() => seen.push("asking"), api);
    return [port.usbDevice, seen];
  };
  const one = device(0x10c4, [255]);
  assert.deepEqual(await run([one, device(0x1234, [255])]), [one, []]);
  assert.deepEqual((await run([one, device(0x303a, [2, 10])]))[1], ["asking", 3]);
  assert.deepEqual((await run([]))[1], ["asking", 3]);
});
