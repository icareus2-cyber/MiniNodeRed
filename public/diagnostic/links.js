// Board Doctor's three connections to the board: USB (through the server's serial
// monitor), MQTT (the server's test terminal) and Bluetooth (the browser's own). Each
// has ask(command, ms) → the board's answer; DoctorLinks.ask() sends one at a time.
const DoctorLinks = (() => {
  const NUS = { service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e", rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e" };
  const state = { link: null, onChange: () => {}, onEvent: () => {} };
  const late = (ms, what) => Error(`${what} did not answer within ${Math.round(ms / 1000)} s.`);
  const OTHER = "The board runs another program. Install Board Doctor on it: Update program.";
  // Waits for lines: the link passes each received line to take().
  function waiter() {
    let want = null;
    return {
      take(line) {
        if (!want) return;
        const reply = DoctorCore.parse(line);
        if (reply && DoctorCore.answers(reply, want.command)) want.done(reply);
        else if (/^error: unknown command 'doctor'/.test(line)) want.fail(Error(OTHER));
      },
      wait(command, ms, send) {
        return new Promise((resolve, reject) => {
          const end = (fn) => (x) => {
            clearTimeout(timer);
            want = null;
            fn(x);
          };
          const timer = setTimeout(() => want?.fail(late(ms, "The board")), ms);
          want = { command, done: end(resolve), fail: end(reject) };
          Promise.resolve(send()).catch((e) => want?.fail(e));
        });
      },
      drop: (e) => want?.fail(e),
    };
  }
  // ── Server events: serial text, build and upload progress ──
  let source = null;
  let usbTake = null;
  let usbClosed = null;
  function events() {
    if (source) return;
    source = new EventSource("/api/events");
    source.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.kind === "serial" && e.payload && e.message.includes("←")) usbTake?.(e.payload, e.message);
      if (e.kind === "serial-status" && e.connected === false) usbClosed?.();
      state.onEvent(e);
    };
  }
  async function usb(path) {
    events();
    const now = await api("serial/status");
    if (!now.connected || now.path !== path || now.baudRate !== 115200) {
      if (now.connected) await api("serial/disconnect", {});
      await api("serial/connect", { path, baudRate: 115200 });
    }
    const w = waiter();
    const read = DoctorCore.lineReader(w.take);
    usbTake = (text, message) => message.startsWith(path + " ") && read(text);
    const link = {
      kind: "usb",
      name: `USB ${path}`,
      ask: (command, ms = 6000) => w.wait(command, ms, () => api("serial/send", { text: command + "\n" })),
      close: async () => {
        usbTake = usbClosed = null;
        await api("serial/disconnect", {}).catch(() => {});
      },
    };
    usbClosed = () => {
      w.drop(Error("The USB port was closed."));
      lost(link);
    };
    return link;
  }
  // The IP address of a program other than Board Doctor, just uploaded over USB: its
  // test terminal is asked ("status") until WiFi is connected. null = not in time.
  async function flowIp(path, ms = 40000) {
    const link = await usb(path);
    let ip = null;
    const read = DoctorCore.lineReader((line) => (ip = /wifi connected (\d+(?:\.\d+){3})/.exec(line)?.[1] || ip));
    usbTake = (text, message) => message.startsWith(path + " ") && read(text);
    try {
      for (const end = Date.now() + ms; !ip && Date.now() < end; ) {
        await api("serial/send", { text: "status\n" });
        await new Promise((r) => setTimeout(r, 2000));
      }
    } finally {
      await link.close();
    }
    return ip;
  }
  function mqtt(deviceId, broker) {
    return {
      kind: "mqtt",
      name: `MQTT ${deviceId}`,
      async ask(command) {
        const { reply } = await api("terminal", { broker: broker(), deviceId, line: command });
        const answer = DoctorCore.parse(reply);
        if (!answer) throw Error(/unknown command/.test(reply) ? OTHER : `Unexpected answer: ${reply.slice(0, 80)}`);
        return answer;
      },
      close: async () => {},
    };
  }
  async function ble() {
    if (!navigator.bluetooth) throw Error("This browser has no Bluetooth. Use Chrome or Edge, on https or on this PC (localhost).");
    const device = await navigator.bluetooth.requestDevice({ filters: [{ name: DoctorCore.BLE_NAME }], optionalServices: [NUS.service] });
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NUS.service);
    const rx = await service.getCharacteristic(NUS.rx);
    const tx = await service.getCharacteristic(NUS.tx);
    const w = waiter();
    const decoder = new TextDecoder();
    const read = DoctorCore.lineReader(w.take);
    tx.addEventListener("characteristicvaluechanged", (e) => read(decoder.decode(e.target.value, { stream: true })));
    await tx.startNotifications();
    const link = {
      kind: "ble",
      name: "Bluetooth",
      ask: (command, ms = 8000) =>
        w.wait(command, ms, async () => {
          const bytes = new TextEncoder().encode(command + "\n");
          for (let k = 0; k < bytes.length; k += 20) {
            const part = bytes.slice(k, k + 20);
            await (rx.writeValueWithResponse ? rx.writeValueWithResponse(part) : rx.writeValue(part));
          }
        }),
      close: async () => device.gatt.disconnect(),
    };
    device.addEventListener("gattserverdisconnected", () => {
      w.drop(Error("Bluetooth was disconnected."));
      lost(link);
    });
    return link;
  }
  function lost(link) {
    if (state.link !== link) return;
    state.link = null;
    state.onChange(null);
  }
  // ── One command at a time ──
  let queue = Promise.resolve();
  let waiting = 0;
  function ask(command, ms) {
    waiting++;
    const run = queue.then(async () => {
      if (!state.link) throw Error("Connect the board first.");
      const reply = await state.link.ask(command, ms);
      if (reply.dr === "error") throw Error(reply.d);
      return reply;
    });
    queue = run.catch(() => {}).then(() => waiting--);
    return run;
  }
  // Opens a link and checks that Board Doctor answers on it.
  async function open(make) {
    await close();
    const link = await make();
    state.link = link;
    let error;
    for (let k = 0; k < 3; k++) {
      try {
        const info = await ask("doctor info", 4000);
        state.onChange(link, info);
        return info;
      } catch (e) {
        error = e;
        if (e.message === OTHER || state.link !== link) break;
      }
    }
    await close();
    throw /did not answer/.test(error.message) && link.kind === "usb"
      ? Error(`${error.message} Is Board Doctor on this board? Install it: Update program. (On a board with two USB sockets, try the other one.)`)
      : error;
  }
  async function close() {
    const link = state.link;
    state.link = null;
    if (link) {
      await link.close().catch(() => {});
      state.onChange(null);
    }
  }
  return { state, ask, open, close, usb, flowIp, mqtt, ble, events, idle: () => waiting === 0 };
})();
