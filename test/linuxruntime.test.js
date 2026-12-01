// The Microflow runtime for Linux boards (linux/agent.js): the flow engine of the PC
// simulator with real pins through sysfs (a fake /sys folder here), and the SSH
// deployment bundle (lib/linuxdeploy.js).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

let agent;
try {
  agent = require("../linux/agent");
} catch {
  agent = null; // no mqtt package (fresh checkout)
}
const deploy = require("../lib/linuxdeploy");

// A fake sysfs: exporting a GPIO creates its folder, as the kernel does.
function fakeSys() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mf-sys-"));
  const sys = (...p) => path.join(root, "sys", ...p);
  fs.mkdirSync(sys("class", "gpio"), { recursive: true });
  fs.mkdirSync(sys("class", "pwm", "pwmchip7"), { recursive: true });
  fs.mkdirSync(sys("bus", "iio", "devices", "iio_device0"), { recursive: true });
  fs.writeFileSync(sys("bus", "iio", "devices", "iio_device0", "in_voltage1_raw"), "381\n");
  fs.writeFileSync(sys("bus", "iio", "devices", "iio_device0", "in_voltage0_raw"), "1023\n");
  const hw = new agent.LinuxPins({ root, iio: "iio_device0" });
  const write = hw.write.bind(hw);
  hw.write = (file, value) => {
    if (file === sys("class", "gpio", "export")) {
      fs.mkdirSync(sys("class", "gpio", `gpio${value}`), { recursive: true });
      fs.writeFileSync(sys("class", "gpio", `gpio${value}`, "value"), "0");
      return;
    }
    if (file === sys("class", "pwm", "pwmchip7", "export"))
      return fs.mkdirSync(sys("class", "pwm", "pwmchip7", "pwm0"), { recursive: true });
    write(file, value);
  };
  const read = (...p) => fs.readFileSync(sys(...p), "utf8");
  const set = (pin, v) => fs.writeFileSync(sys("class", "gpio", `gpio${pin}`, "value"), String(v));
  return { hw, read, set, root };
}
const flowOf = (nodes, pairs = []) => ({ name: "t", nodes, edges: pairs.map(([from, to]) => ({ from, to })) });

test("Linux runtime: GPIO output, PWM and ADC on the board's sysfs", { skip: !agent }, () => {
  const { hw, read } = fakeSys();
  const events = [];
  const rt = new agent.BoardRuntime((k, m) => events.push([k, m]), { hw });
  rt.start({
    offline: true,
    deviceId: "lf",
    flow: flowOf(
      [
        { id: "i", type: "inject", config: { payload: "1", interval: 0 } },
        { id: "o", type: "digital-write", config: { pin: 34 } },
        { id: "p", type: "pwm-write", config: { pin: 32 } },
        { id: "a", type: "analog-in", config: { pin: 145, interval: 60000 } },
      ],
      [["i", "o"], ["i", "p"]],
    ),
  });
  assert.equal(read("class", "gpio", "gpio34", "direction"), "low", "output, starts LOW");
  assert.equal(read("class", "pwm", "pwmchip7", "pwm0", "enable"), "1", "GPIO 32 is PWM7");
  rt.run("i", "1");
  assert.equal(read("class", "gpio", "gpio34", "value"), "1");
  rt.run("p", "255");
  assert.equal(read("class", "pwm", "pwmchip7", "pwm0", "duty_cycle"), "1000000");
  assert.equal(rt.readPin(145), 381, "ADC1 raw value");
  assert.deepEqual(rt.status().real, { 34: "out", 32: "pwm", 145: "adc" });
  rt.stop();
  assert.equal(read("class", "gpio", "gpio34", "direction"), "in", "released as input");
  assert.equal(read("class", "pwm", "pwmchip7", "pwm0", "enable"), "0");
});

test("Linux runtime: a GPIO input (change) node fires on a real pin change", { skip: !agent }, async () => {
  const { hw, set } = fakeSys();
  const sent = [];
  const rt = new agent.BoardRuntime(() => {}, { hw });
  const visit = rt.visit.bind(rt);
  rt.visit = (id, value, ...rest) => (id === "w" && sent.push(value), visit(id, value, ...rest));
  rt.start({
    offline: true,
    deviceId: "lf",
    flow: flowOf([{ id: "w", type: "gpio-watch", config: { pin: 35, debounce: 0, pull: "none" } }]),
  });
  set(35, 1);
  await new Promise((r) => setTimeout(r, 60));
  rt.stop();
  assert.deepEqual(sent, ["1"]);
});

test("Linux runtime: Simulated nodes keep virtual pins; a PWM pin without PWM is explained", { skip: !agent }, () => {
  const { hw } = fakeSys();
  const rt = new agent.BoardRuntime(() => {}, { hw });
  rt.start({ offline: true, deviceId: "lf", flow: flowOf([{ id: "o", type: "digital-write", config: { pin: 34, io: "sim" } }]) });
  assert.deepEqual(rt.status().real, {});
  rt.run("o", "1");
  assert.equal(rt.readPin(34), 1, "virtual");
  assert.throws(
    () => rt.start({ offline: true, deviceId: "lf", flow: flowOf([{ id: "p", type: "pwm-write", config: { pin: 33 } }]) }),
    /PWM on GPIO 33 is off: turn on PWM4 in luckfox-config/,
  );
  assert.equal(rt.flow, null, "not left half started");
});

test("SSH deployment: the bundle writes the runtime and lib files, with a version", () => {
  const files = deploy.bundleFiles();
  const names = files.map(([n]) => n);
  assert.ok(names.includes("agent.js") && names.includes("package.json") && names.includes("lib/runtime.js"));
  const v = deploy.bundleVersion(files);
  assert.match(v, /^[0-9a-f]{12}$/);
  const script = deploy.bundleScript(files.slice(0, 2), v);
  assert.match(script, /base64 -d > "\$D\/agent\.js\.new" <<'MF_EOF'/);
  assert.match(script, new RegExp(`echo ${v} > "\\$D/VERSION"`));
  assert.match(deploy.SERVICE("pico"), /ExecStart=\/opt\/microflow-node\/bin\/node \/home\/pico\/microflow\/agent\.js/);
});

test("SSH deployment: board address and user are checked before ssh runs", () => {
  assert.throws(() => deploy.checkTarget({ host: "1.2.3.4; rm -rf /", user: "pico" }), /IP address/);
  assert.throws(() => deploy.checkTarget({ host: "192.168.1.188", user: "pico -oProxyCommand=x" }), /user name/);
  assert.doesNotThrow(() => deploy.checkTarget({ host: "192.168.1.188", user: "pico" }));
});

test("Luckfox examples fit the Luckfox; ESP32-only nodes are stopped there", () => {
  const { analyze, validate } = require("../lib/flow");
  const fit = (file, board) => analyze(validate(structuredClone(require(`../examples/${file}.json`).flow)), board).errors;
  for (const f of ["luckfox-blink", "luckfox-button-led", "luckfox-web-panel", "luckfox-camera", "luckfox-mqtt"]) {
    assert.deepEqual(fit(f, "luckfox-pico-ultra-w"), [], f);
    assert.equal(require(`../examples/${f}.json`).flow.board, "luckfox-pico-ultra-w");
  }
  assert.match(fit("esp32s3-web-calculator", "luckfox-pico-ultra-w")[0], /C\/C\+\+ code runs only in ESP32/);
  assert.match(fit("espnow-loopback", "luckfox-pico-ultra-w").join(" "), /ESP-NOW radio is ESP32 hardware/);
  assert.deepEqual(fit("learn-01-hello-flow", "luckfox-pico-ultra-w"), [], "plain flows still run");
});

test("Luckfox examples run on the Linux runtime: the blink drives GPIO 42, the panel serves its values", { skip: !agent }, async () => {
  const { hw, read } = fakeSys();
  const rt = new agent.BoardRuntime(() => {}, { hw });
  rt.start({ offline: true, deviceId: "lf", flow: require("../examples/luckfox-blink.json").flow });
  assert.deepEqual(rt.status().real, { 42: "out" });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(read("class", "gpio", "gpio42", "value"), "1", "the pulse train switched the LED on");
  rt.stop();
  const panel = require("../examples/luckfox-web-panel.json").flow;
  rt.start({ offline: true, deviceId: "lf", flow: panel });
  assert.deepEqual(rt.status().real, { 42: "out", 144: "adc" });
  assert.equal(rt.webPost("led", "1"), '{"mv":null,"led":1}');
  assert.equal(read("class", "gpio", "gpio42", "value"), "1");
  assert.equal(rt.command("led 0"), '→ led: "0"');
  assert.equal(read("class", "gpio", "gpio42", "value"), "0");
  rt.stop();
});

// A tiny JPEG: start, a frame header (SOF0) of w × h, end.
const fakeJpeg = (w, h, tag = 0) =>
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, ...Array(9).fill(tag), 0xff, 0xd9]);
// A camera server (ri-cam) that answers like the real one, or not at all.
function fakeCameraServer({ down = false, delay = 0 } = {}) {
  const asked = [];
  let n = 0;
  const fetch = async (url) => {
    asked.push(url);
    if (down) throw Object.assign(Error("connect ECONNREFUSED 127.0.0.1:8080"), { name: "TypeError" });
    await new Promise((r) => setTimeout(r, delay));
    const width = Number(new URL(url).searchParams.get("width")) || 1280;
    const data = fakeJpeg(width, Math.round((width * 9) / 16), ++n);
    return { ok: true, status: 200, arrayBuffer: async () => data, text: async () => "" };
  };
  return { asked, camera: new agent.BoardCamera({ url: "http://127.0.0.1:8080/snapshot.jpg", fetch }) };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test("Luckfox camera without a camera server: simulated pictures at /camera/<node id>", { skip: !agent }, async () => {
  const { hw } = fakeSys();
  const events = [];
  const { camera } = fakeCameraServer({ down: true });
  const rt = new agent.BoardRuntime((kind, message) => events.push([kind, message]), { hw, camera });
  rt.start({ offline: true, deviceId: "lf", flow: require("../examples/luckfox-camera.json").flow });
  rt.webPost("shoot", "1");
  const first = rt.stills.get("cam");
  assert.ok(first && first.subarray(1, 4).toString() === "PNG", "a PNG test picture");
  const size = require("../examples/luckfox-camera.json").flow.nodes.find((n) => n.id === "cam").config.size;
  assert.equal(first.readUInt32BE(16), require("../lib/camerafw").SIZES[size][0], "at the node's size");
  await settle();
  assert.equal(rt.picture("cam").type, "image/png");
  assert.equal(rt.status().camera.source, "simulated");
  assert.match(rt.status().camera.error, /Remote Installer: Luckfox > Camera > Start camera at boot/);
  assert.equal(events.filter(([k]) => k === "warning").length, 1, "said once");
  rt.webPost("shoot", "0");
  rt.webPost("shoot", "1");
  assert.ok(!rt.stills.get("cam").equals(first), "a new picture on the next off → on");
  await settle();
  assert.equal(events.filter(([k]) => k === "warning").length, 1, "not said again for the same reason");
  rt.stop();
});

test("Luckfox camera with the camera server: real JPEGs at the node's size", { skip: !agent }, async () => {
  const { hw } = fakeSys();
  const { camera, asked } = fakeCameraServer();
  const rt = new agent.BoardRuntime(() => {}, { hw, camera });
  rt.start({ offline: true, deviceId: "lf", flow: require("../examples/luckfox-camera.json").flow });
  const size = require("../examples/luckfox-camera.json").flow.nodes.find((n) => n.id === "cam").config.size;
  const width = require("../lib/camerafw").SIZES[size][0];
  rt.webPost("shoot", "1");
  await settle();
  assert.match(asked[0], new RegExp(`/snapshot\\.jpg\\?width=${width}$`));
  const p = rt.picture("cam");
  assert.equal(p.type, "image/jpeg");
  assert.deepEqual(agent.jpegSize(p.data), { width, height: Math.round((width * 9) / 16) });
  const st = rt.status().camera;
  assert.equal(st.source, "real");
  assert.equal(st.last.width, width);
  rt.stop();
});

test("Luckfox camera: a shot while the last picture is still being made is left out", { skip: !agent }, async () => {
  const { hw } = fakeSys();
  const { camera, asked } = fakeCameraServer({ delay: 60 });
  const rt = new agent.BoardRuntime(() => {}, { hw, camera });
  rt.start({ offline: true, deviceId: "lf", flow: require("../examples/luckfox-camera.json").flow });
  for (const v of ["1", "0", "1", "0", "1"]) rt.webPost("shoot", v);
  assert.equal(asked.length, 1);
  assert.equal(rt.status().camera.skipped, 2);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(rt.picture("cam").type, "image/jpeg");
  rt.stop();
});

test("jpegSize reads the frame header, and refuses what is not a JPEG", { skip: !agent }, () => {
  assert.deepEqual(agent.jpegSize(fakeJpeg(1280, 720)), { width: 1280, height: 720 });
  // An APP0 segment before the frame header is skipped.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]);
  const withApp0 = Buffer.concat([fakeJpeg(640, 360).subarray(0, 2), app0, fakeJpeg(640, 360).subarray(2)]);
  assert.deepEqual(agent.jpegSize(withApp0), { width: 640, height: 360 });
  assert.equal(agent.jpegSize(Buffer.from("not a picture")), null);
});