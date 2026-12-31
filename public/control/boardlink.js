// A panel and its own board over Bluetooth: what each widget can be connected to (GPIO), and
// the link itself (Web Bluetooth, Nordic UART service: lines of text). Shared by the page
// (control.js) and the server (lib/panelpins.js makes the board's program from the same list).
//
// Lines to the board:  hello · key <code> [<mark of this phone>] · wait · allow · ping · <widget id> <value>
//                     gyro <x> <y> <z> (a phone's angles, in degrees)
// Lines from the board: ask <number> [c: it wants the mark] · confirm (press Button 1 on it) ·
//                      no press · ok <version> · no · locked · <widget id>=<value>
// The board's key never travels: the page answers a new number with a code made from it.
(function (root) {
  // out: 1 / 0. scale: the widget's Minimum … Maximum becomes the pin's whole range.
  const KINDS = {
    out: { label: "GPIO output, on / off (relay, LED, motor driver)", dir: "out" },
    hold: { label: "GPIO output, on while the button is held", dir: "out" },
    pulse: { label: "GPIO output, on for half a second (door relay)", dir: "out" },
    pwm: { label: "PWM output: brightness, speed", dir: "out", scale: true },
    servo: { label: "Servo, 0° to 180°", dir: "out", scale: true },
    in: { label: "GPIO input: switch, button, sensor contact", dir: "in" },
    adc: { label: "Analog input, 0 to 3.3 V (potentiometer, sensor)", dir: "adc", scale: true },
    temp: { label: "Temperature sensor DS18B20", dir: "data" },
    alloff: { label: "Switches all outputs of this panel off", dir: "" },
  };
  const FOR = {
    ...Object.fromEntries(["switch", "pump", "valve", "motor", "fan", "heater", "bulb"].map((t) => [t, ["out"]])),
    button: ["hold", "pulse", "alloff"],
    slider: ["pwm", "servo"], setpoint: ["pwm", "servo"],
    lamp: ["in"], pipe: ["in"],
    ...Object.fromEntries(["value", "gauge", "bar", "tank", "chart"].map((t) => [t, ["adc", "temp"]])),
  };
  const kindsFor = (type) => FOR[type] || [];
  const isSet = (w) => !!w.pin && kindsFor(w.type).includes(w.pin.kind) && (w.pin.kind === "alloff" || Number.isInteger(w.pin.gpio));
  const pinned = (panel) => (panel?.widgets || []).filter(isSet);
  // What a kind suggests for a widget when nothing was chosen (null: the person chooses).
  function suggest(w) {
    const k = kindsFor(w.type)[0];
    if (!k || k === "adc") return null;
    if (w.type !== "button") return k;
    if (/\bon\b/i.test(w.label) && /\ball\b/i.test(w.label)) return null;
    if (/\bstop\b|\ball off\b|all off/i.test(w.label)) return "alloff";
    return w.write?.release ? "hold" : "pulse";
  }
  // Pins for every widget that has none: pins = [{ gpio, use, adc }] of the board.
  function autoPins(panel, pins) {
    const taken = new Set(pinned(panel).map((w) => w.pin.gpio));
    const left = [];
    for (const w of panel.widgets) {
      if (isSet(w)) continue;
      const kind = suggest(w);
      if (!kind) continue;
      if (kind === "alloff") {
        w.pin = { kind };
        continue;
      }
      const free = pins.filter((p) => !taken.has(p.gpio) && p.use === "good");
      // Analog pins last, so that they stay free for sensors.
      const p = free.find((x) => !x.adc) || free[0];
      if (!p) left.push(w.label || w.type);
      else (taken.add(p.gpio), (w.pin = { kind, gpio: p.gpio, active: kind === "in" ? "low" : "high" }));
    }
    return left;
  }
  const range = (w) => {
    const p = w.props || {}, n = (v, d) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
    const min = n(p.min, 0), max = n(p.max, (w.type === "value" || w.type === "chart") && p.unit !== "%" ? 3.3 : 100);
    return max > min ? { min, max } : { min, max: min + 1 };
  };
  // Changes with everything the board's program was made from (4: how the program is made).
  function versionOf(panel) {
    const text = JSON.stringify([4, panel.chip?.board, panel.chip?.key, pinned(panel).map((w) => [w.id, w.pin.kind, w.pin.gpio ?? -1, w.pin.active || "", KINDS[w.pin.kind].scale ? range(w) : 0])]);
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    return h.toString(36);
  }
  // HalfSipHash-2-4 of the number, the same as codeFor() in the board's program.
  function codeFor(m, key) {
    const part = (h) => {
      for (const b of new TextEncoder().encode(key)) h = Math.imul(h ^ b, 16777619) >>> 0;
      return h;
    };
    const rol = (x, b) => ((x << b) | (x >>> (32 - b))) >>> 0;
    const k0 = part(2166136261), k1 = part(2538058380), last = 0x04000000;
    let v0 = k0, v1 = k1, v2 = (0x6c796765 ^ k0) >>> 0, v3 = (0x74656462 ^ k1) >>> 0;
    for (let r = 0; r < 8; r++) {
      if (r === 0) v3 ^= m;
      if (r === 2) (v0 ^= m), (v3 ^= last);
      if (r === 4) (v0 ^= last), (v2 ^= 0xff);
      v0 = (v0 + v1) >>> 0; v1 = rol(v1, 5) ^ v0; v0 = rol(v0, 16);
      v2 = (v2 + v3) >>> 0; v3 = rol(v3, 8) ^ v2;
      v0 = (v0 + v3) >>> 0; v3 = rol(v3, 7) ^ v0;
      v2 = (v2 + v1) >>> 0; v1 = rol(v1, 13) ^ v2; v2 = rol(v2, 16);
    }
    return ((v1 ^ v3) >>> 0) % 1000000000;
  }
  const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e", RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e", TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
  // This phone's own mark: the board remembers which phones were allowed on it.
  function markOf() {
    let m = "";
    try {
      m = localStorage.getItem("mf.phone.mark") || "";
      if (!/^[a-z0-9]{16}$/.test(m)) localStorage.setItem("mf.phone.mark", (m = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join("")));
    } catch {}
    return m;
  }
  // on: { state(text, "ok" | "bad" | ""), value(id, text), ready(version), fail(text) }
  class Link {
    constructor(key, on) {
      Object.assign(this, { key, on, device: null, rx: null, ok: false, wanted: false, buffer: "", queue: Promise.resolve(), heard: 0 });
    }
    // Needs a click: Chrome shows its list of boards.
    async choose() {
      if (!navigator.bluetooth) throw Error(isSecureContext ? "This browser has no Bluetooth: use Chrome on an Android phone or a computer." : "Bluetooth needs a safe address (https://), such as micrologiclink.com.");
      const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [NUS] }], optionalServices: [NUS] });
      this.take(device);
      try {
        await this.open();
      } catch (e) {
        this.close();
        throw e;
      }
    }
    take(device) {
      this.device = device;
      this.wanted = true;
      device.addEventListener("gattserverdisconnected", () => this.lost());
    }
    // The board chosen before, without the list. Chrome gives it to a page only with its
    // setting “Use the new permissions backend for Web Bluetooth” (chrome://flags).
    // Resolves false when there is none.
    async again_() {
      const all = (await navigator.bluetooth?.getDevices?.().catch(() => [])) || [];
      const device = all.filter((d) => /^MF /.test(d.name || "")).at(-1);
      if (!device) return false;
      this.take(device);
      this.on.state("Bluetooth: looking for the board…", "");
      if (device.watchAdvertisements) {
        // (Chrome connects only to a board it has heard since the page was opened)
        const stop = new AbortController();
        device.addEventListener("advertisementreceived", () => {
          stop.abort();
          if (this.wanted && !this.rx) this.open().catch(() => this.lost());
        }, { once: true });
        await device.watchAdvertisements({ signal: stop.signal }).catch(() => this.lost());
      } else this.open().catch(() => this.lost());
      return true;
    }
    async open() {
      this.on.state("Bluetooth: connecting…", "");
      const server = await this.device.gatt.connect();
      const service = await server.getPrimaryService(NUS);
      const rx = await service.getCharacteristic(RX), tx = await service.getCharacteristic(TX);
      await tx.startNotifications();
      if (this.tx) this.tx.removeEventListener("characteristicvaluechanged", this.listen);
      this.tx = tx;
      this.listen = (e) => this.data(new TextDecoder().decode(e.target.value));
      tx.addEventListener("characteristicvaluechanged", this.listen);
      Object.assign(this, { rx, buffer: "", ok: false, confirming: false, heard: Date.now() });
      clearInterval(this.beat);
      // The board lets held buttons go when it hears nothing for 2 s.
      this.beat = setInterval(() => {
        if (this.ok) this.write("ping");
        else if (this.confirming) this.write("wait");
        else if (Date.now() - this.heard > 2500) (this.heard = Date.now()), this.write("hello");
      }, 700);
      this.write("hello");
    }
    data(chunk) {
      this.buffer += chunk;
      for (let i; (i = this.buffer.indexOf("\n")) >= 0; ) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (line) this.line(line);
      }
      if (this.buffer.length > 2000) this.buffer = "";
    }
    line(line) {
      this.heard = Date.now();
      const eq = line.indexOf("=");
      if (line.startsWith("ask ")) {
        const [, n, c] = line.split(" ");
        this.confirming = false;
        this.write("key " + codeFor(Number(n) >>> 0, this.key) + (c === "c" ? " " + (this.mark ||= markOf()) : ""));
      } else if (line === "confirm") {
        this.confirming = true;
        this.on.state("Press Button 1 on the TTGO 請按 TTGO 的按鈕 1", "confirm");
      } else if (line === "no press") {
        this.close();
        this.on.fail("Button 1 of the TTGO was not pressed within a minute. Connect again, and press it.");
      }
      else if (line === "locked") (this.ok = false), this.write("hello");
      else if (line === "no") {
        this.close();
        this.on.fail("This board has another key: it has the program of another panel. Make the program of this panel and upload it.");
      } else if (line.startsWith("ok ")) {
        this.ok = true;
        this.confirming = false;
        this.on.state("Bluetooth ✓ " + (this.device?.name || ""), "ok");
        this.on.ready(line.slice(3));
      } else if (eq > 0 && this.ok) this.on.value(line.slice(0, eq), line.slice(eq + 1));
    }
    write(text) {
      const rx = this.rx;
      if (!rx) return Promise.reject(Error("The board is not connected.")).catch(() => {});
      const bytes = new TextEncoder().encode(text + "\n");
      this.queue = this.queue.then(async () => {
        for (let i = 0; i < bytes.length && this.rx === rx; i += 20) {
          const part = bytes.slice(i, i + 20);
          if (rx.properties.writeWithoutResponse) await rx.writeValueWithoutResponse(part);
          else await rx.writeValueWithResponse(part);
        }
      }).catch(() => {});
      return this.queue;
    }
    send(id, value) {
      if (!this.ok) throw Error("The board is not connected: press 🔵 Connect the board.");
      return this.write(id + " " + value);
    }
    lost() {
      clearInterval(this.beat);
      Object.assign(this, { rx: null, ok: false });
      if (!this.wanted) return this.on.state("Bluetooth: not connected", "");
      this.on.state("Bluetooth lost: trying again…", "bad");
      clearTimeout(this.again);
      this.again = setTimeout(() => this.wanted && !this.rx && this.open().catch(() => this.lost()), 2500);
    }
    close() {
      this.wanted = false;
      clearTimeout(this.again);
      clearInterval(this.beat);
      Object.assign(this, { rx: null, ok: false });
      if (this.device?.gatt?.connected) this.device.gatt.disconnect();
      this.on.state("Bluetooth: not connected", "");
    }
  }
  const api = { KINDS, kindsFor, isSet, pinned, suggest, autoPins, range, versionOf, codeFor, Link };
  if (typeof module !== "undefined") module.exports = api;
  else root.BoardLink = api;
})(typeof window !== "undefined" ? window : globalThis);
