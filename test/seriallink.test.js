// One serial connection per chip (public/seriallink.js): the Console, the Device panel
// and the chip's Upload & Test pane show and use the same one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");

function fakePort(id) {
  let push;
  const port = { id, written: [], opened: 0, getInfo: () => ({}), setSignals: async () => {} };
  port.open = async () => {
    port.opened++;
    port.readable = new ReadableStream({ start: (c) => (push = c) });
    port.writable = new WritableStream({ write: (d) => void port.written.push(new TextDecoder().decode(d)) });
  };
  port.close = async () => {};
  port.print = (t) => push.enqueue(new TextEncoder().encode(t));
  return port;
}
function page(chips) {
  const els = {
    serialTransport: { value: "local" }, baudRate: { value: "115200" }, serialPort: { value: "" },
    upload: { disabled: false }, serialStatus: { textContent: "" },
  };
  const ui = [], logs = [];
  const ctx = vm.createContext({
    $: (id) => els[id], TextEncoder, TextDecoder, setTimeout, clearTimeout,
    webSerialSupported: true, navigator: { serial: {} }, module: undefined,
    chipsOf: () => ctx.chips, currentChipId: () => ctx.at, chips, at: chips[0].id,
    log: (e) => logs.push(e), updateSerialUI: (on, m) => ui.push([on, m]),
    serialBusy: false, emuActive: false, localSerialConnected: false, localSerialPath: null, serialWasConnected: false,
    serialConnected: () => (els.serialTransport.value === "browser" ? !!vm.runInContext("browserSerial.port", ctx) : ctx.localSerialConnected),
  });
  vm.runInContext(read("serial.js") + read("seriallink.js") + "\nvar browserSerial = serialLinkFor(currentChipId());", ctx);
  const pane = (id) => {
    const p = { said: "", states: [], say: (t) => (p.said += t), showState: (on) => p.states.push(on) };
    p.mon = ctx.serialLinkFor(id);
    p.mon.pane = p;
    return p;
  };
  return { ctx, els, ui, logs, pane };
}
const tick = () => new Promise((r) => setTimeout(r, 10));

test("opened in the pane: the Console and the Device panel are connected; closed there: the pane too", async () => {
  const { ctx, els, ui, logs, pane } = page([{ id: "c1" }]);
  const p = pane("c1");
  const port = fakePort("COM19");
  await p.mon.connect(115200, port);
  assert.equal(els.serialTransport.value, "browser", "the Device panel follows");
  assert.equal(ctx.browserSerial.port, port);
  assert.equal(ui.at(-1)[0], true);
  port.print("hello\n");
  await tick();
  assert.equal(logs.at(-1).payload, "hello\n"); // app.js log hands it to the pane
  await ctx.browserSerial.disconnect(); // Device panel: Disconnect
  assert.equal(p.states.at(-1), false);
  assert.equal(ui.at(-1)[0], false);
  assert.equal(port.opened, 1);
});

test("two chips: each its own port; the Device panel shows the chip on screen, and not while an upload runs", async () => {
  const { ctx, els, ui, logs, pane } = page([{ id: "c1" }, { id: "c2" }]);
  const p1 = pane("c1"), p2 = pane("c2");
  const a = fakePort("A"), b = fakePort("B");
  await p1.mon.connect(115200, a);
  await assert.rejects(p2.mon.connect(115200, a), /open for another chip/);
  const n = ui.length;
  await p2.mon.connect(115200, b);
  assert.equal(ui.length, n, "chip 2 is not on screen");
  const l = logs.length;
  b.print("from 2\n");
  await tick();
  assert.equal(p2.said, "from 2\n");
  assert.equal(logs.length, l);
  ctx.at = "c2";
  els.upload.disabled = true;
  ctx.syncSerialLink();
  assert.equal(ctx.browserSerial.port, a);
  els.upload.disabled = false;
  ctx.syncSerialLink();
  assert.equal(ctx.browserSerial.port, b);
  assert.equal(ui.at(-1)[0], true);
  assert.equal(ctx.serialWasConnected, true, "no second hello");
  await p1.mon.disconnect();
  assert.equal(ctx.browserSerial.port, b);
});

test("Local serial belongs to the chip with that port; another chip on screen is not connected", () => {
  const { ctx, els, ui } = page([{ id: "c1", serialPort: "COM19" }, { id: "c2", serialPort: "COM23" }]);
  ctx.localSerialConnected = true;
  ctx.localSerialPath = "COM19";
  els.serialPort.value = "COM19";
  assert.equal(ctx.localSerialChip(), "c1");
  ctx.at = "c2";
  els.serialPort.value = "COM23";
  ctx.syncSerialLink();
  assert.equal(ctx.localSerialChip(), "c1");
  assert.equal(ui.at(-1)[0], false);
  ctx.at = "c1";
  els.serialPort.value = "COM19";
  ctx.syncSerialLink();
  assert.equal(els.serialTransport.value, "local");
  assert.equal(ui.at(-1)[0], true);
});

test("another project: the open connection goes to the chip on screen, the others close", async () => {
  const { ctx, pane } = page([{ id: "c1" }, { id: "c2" }]);
  const a = fakePort("A"), b = fakePort("B");
  await pane("c1").mon.connect(115200, a);
  const second = pane("c2").mon;
  await second.connect(115200, b);
  ctx.chips = [{ id: "n1" }];
  ctx.at = "n1";
  ctx.syncSerialLink();
  await tick();
  assert.equal(ctx.browserSerial.port, a);
  assert.equal(ctx.browserSerial.chipId, "n1");
  assert.equal(second.port, null);
});
