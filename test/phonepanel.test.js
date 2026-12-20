// Phone panel (phone-panel/, deployed to a static host such as Cloudflare Pages): the
// settings, brokers and messages it shares with the board.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../phone-panel/panelcore");

test("panel settings: 1–10 controls with names, known styles and brokers", () => {
  const c = P.normalize({ style: "push", count: 14, names: ["Pump", "  "], broker: "nope", host: "wss://abc.s1.eu.hivemq.cloud:8884/mqtt" });
  assert.equal(c.count, 10);
  assert.equal(c.names.length, 10);
  assert.deepEqual(c.names.slice(0, 3), ["Pump", "Switch 2", "Switch 3"]);
  assert.equal(c.style, "push");
  assert.equal(c.broker, "emqx");
  assert.equal(c.host, "abc.s1.eu.hivemq.cloud"); // a pasted URL becomes the address
  assert.equal(P.normalize({ count: 0 }).count, 1);
  assert.equal(P.normalize({ style: "dial" }).style, "switch");
  assert.equal(P.normalize({}).count, 2); // two switches to start with
});

test("panel brokers: HiveMQ Cloud needs a cluster and login; the board uses TLS on 8883", () => {
  const cloud = P.normalize({ broker: "hivemq", host: "abc.s1.eu.hivemq.cloud", user: "u", pass: "p", device: "c3panel" });
  assert.deepEqual(P.problems(cloud), []);
  assert.equal(P.brokerUrl(cloud), "wss://abc.s1.eu.hivemq.cloud:8884/mqtt");
  assert.deepEqual(P.chipBroker(cloud), { host: "abc.s1.eu.hivemq.cloud", port: 8883 });
  const missing = P.problems(P.normalize({ broker: "hivemq" }));
  assert.equal(missing.length, 3); // cluster, login, Device ID
  assert.match(missing.join(" "), /cluster address.*username and password.*Device ID/);
  // EMQX Cloud Serverless, which takes over from HiveMQ's free plan: WebSocket on 8084.
  const emqx = P.normalize({ broker: "emqx", host: "mqtts://abc.ala.eu-central-1.emqxsl.com:8883", user: "u", pass: "p", device: "c3panel" });
  assert.deepEqual(P.problems(emqx), []);
  assert.equal(P.brokerUrl(emqx), "wss://abc.ala.eu-central-1.emqxsl.com:8084/mqtt");
  assert.deepEqual(P.chipBroker(emqx), { host: "abc.ala.eu-central-1.emqxsl.com", port: 8883 });
  const pub = P.normalize({ broker: "emqx-public", device: "c3panel" });
  assert.deepEqual(P.problems(pub), []);
  assert.equal(P.brokerUrl(pub), "wss://broker.emqx.io:8084/mqtt");
  assert.deepEqual(P.chipBroker(pub), { host: "broker.emqx.io", port: 8883 });
  const custom = P.normalize({ broker: "custom", url: "mqtt://x", device: "d" });
  assert.match(P.problems(custom).join(" "), /wss:\/\//);
  assert.equal(P.chipBroker(custom), null);
  assert.match(P.problems(P.normalize({ broker: "hivemq-public", device: "bad id!" })).join(" "), /Device ID/);
});

test("panel messages: the PWA node's topics, switch / push / state JSON", () => {
  const c = P.normalize({ device: "c3panel", panel: "panel" });
  assert.deepEqual(P.topics(c), {
    in: "microflow/c3panel/pwa/panel/in",
    out: "microflow/c3panel/pwa/panel/out",
    pic: "microflow/c3panel/pwa/panel/pic",
    status: "microflow/c3panel/status",
  });
  assert.deepEqual(JSON.parse(P.switchMessage(3, true)), { key: "S3", n: 3, on: 1 });
  assert.deepEqual(JSON.parse(P.pushMessage(2, false)), { key: "S2", n: 2, press: 0 });
  assert.deepEqual(JSON.parse(P.getMessage()), { key: "?", get: 1 });
  assert.deepEqual(P.parseState('{"on":[1,0,true,"1"],"text":"hi"}'), { on: [true, false, true, true], text: "hi", shots: null, nopic: 0 });
  assert.deepEqual(P.parseState("Door open"), { on: null, text: "Door open", shots: null, nopic: 0 });
  assert.deepEqual(P.parseState('{"text":"only"}'), { on: null, text: "only", shots: null, nopic: 0 });
  assert.equal(P.parseState('{"on":[1],"shots":3,"nopic":1}').nopic, 1, "📷 requests that gave no picture");
});

test("panel setup link: carries everything but the password", () => {
  const c = P.normalize({ title: "Garage ☀", style: "toggle", count: 3, broker: "hivemq", host: "abc.s1.eu.hivemq.cloud", user: "u", pass: "secret", device: "c3panel" });
  const link = P.setupLink(c, "https://panel.example.pages.dev/#old");
  assert.match(link, /^https:\/\/panel\.example\.pages\.dev\/#setup=[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(Buffer.from(link.split("=")[1], "base64").toString(), /secret/);
  const back = P.parseSetupLink(new URL(link).hash);
  assert.equal(back.title, "Garage ☀");
  assert.equal(back.count, 3);
  assert.equal(back.pass, "");
  assert.equal(P.parseSetupLink("#setup=!!!"), null);
  assert.equal(P.parseSetupLink(""), null);
});

test("panel files: every file the page and service worker load is there", () => {
  const dir = path.join(__dirname, "../phone-panel");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  for (const src of [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]))
    assert.ok(fs.existsSync(path.join(dir, src)), src);
  const sw = fs.readFileSync(path.join(dir, "sw.js"), "utf8");
  for (const f of JSON.parse(/const FILES = (\[[^\]]*\])/.exec(sw)[1].replace(/'/g, '"')).filter((f) => f !== "./"))
    assert.ok(fs.existsSync(path.join(dir, f)), f);
  // Cloudflare's headers: only its own scripts, brokers over wss.
  assert.match(fs.readFileSync(path.join(dir, "_headers"), "utf8"), /script-src 'self';.*/);
});

test("micrologiclink.com/pwa/: the Worker's static files are the panel, with its headers under /pwa", () => {
  const os = require("node:os");
  const { copyPanel } = require("../site/copy-panel");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mfpanel-"));
  try {
    const files = copyPanel(dir);
    for (const f of ["index.html", "panel.js", "panelcore.js", "panel.css", "sw.js", "manifest.webmanifest", "icon.svg", "vendor/mqtt.min.js"])
      assert.ok(files.includes(f) && fs.existsSync(path.join(dir, "pwa", f)), f);
    assert.ok(!files.includes("README.md") && !files.includes("_headers"));
    const headers = fs.readFileSync(path.join(dir, "_headers"), "utf8");
    assert.match(headers, /^\/pwa\/\*$/m);
    assert.match(headers, /^\/pwa\/sw\.js$/m);
    assert.doesNotMatch(headers, /^\/\*$/m); // never the whole site (the app's pages)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.match(fs.readFileSync(path.join(__dirname, "../site/wrangler.toml"), "utf8"), /\[assets\]\s*\ndirectory = "\.\/assets"/);
});

// The 📱 PWA button (public/phonecontrol.js) sets a board up for this panel: its
// brokers and setup link must be the panel's own.
test("PWA button: same brokers and setup link as the panel", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/phonecontrol.js"), "utf8").replace(/\r\n/g, "\n");
  const vm = require("node:vm");
  const pick = (name) => {
    const start = src.indexOf(`const ${name} = `);
    assert.ok(start >= 0, name);
    const body = src.slice(start);
    return body.slice(0, body.indexOf("\n};\n") + 3);
  };
  const box = { btoa: (s) => Buffer.from(s, "binary").toString("base64"), unescape, encodeURIComponent };
  vm.runInNewContext(
    `${pick("PHONE_BROKERS")}\nconst PHONE_HOME = "https://micrologiclink.com/pwa/";\n` +
      src.slice(src.indexOf("function phoneSetupLink"), src.indexOf("// Puts the broker")) +
      "\nthis.B = PHONE_BROKERS; this.link = phoneSetupLink;",
    box,
  );
  for (const [id, b] of Object.entries(box.B)) {
    assert.ok(P.BROKERS[id], id);
    assert.equal(b.ws("abc.s1.eu.hivemq.cloud"), P.BROKERS[id].ws("abc.s1.eu.hivemq.cloud"), id);
    assert.equal(b.board("abc.s1.eu.hivemq.cloud").host, P.BROKERS[id].chip("abc.s1.eu.hivemq.cloud").host, id);
  }
  // The broker the board uses now, from the Device panel's host.
  const mode = (host, tls = true) => {
    const b = { $: () => ({ value: host }), phoneLogicNodes: () => ({}), PHONE_LOCAL: "local" };
    const at = src.indexOf("function phoneModeNow");
    vm.runInNewContext(`${pick("PHONE_BROKERS")}\n${src.slice(at, src.indexOf("\n}", at) + 2)}\nthis.mode = phoneModeNow;`, b);
    return b.mode(tls);
  };
  assert.equal(mode("abc.s1.eu.hivemq.cloud"), "hivemq");
  assert.equal(mode("abc.ala.eu-central-1.emqxsl.com"), "emqx");
  assert.equal(mode("broker.hivemq.com"), "hivemq-public");
  assert.equal(mode("192.168.1.10", false), "emqx-public");
  const want = { title: "Relays", style: "switch", count: 2, names: ["Relay 1 (D1)", "Relay 2 (D2)"], broker: "hivemq-public", host: "", url: "", user: "", device: "relay-ab12cd", panel: "n1234" };
  const link = box.link(want);
  assert.match(link, /^https:\/\/micrologiclink\.com\/pwa\/#setup=[A-Za-z0-9_-]+$/);
  const got = P.parseSetupLink(link.slice(link.indexOf("#")));
  assert.deepEqual({ ...got, pass: undefined }, { ...P.normalize(want), pass: undefined });
});

// The board's access key (📱 PWA button): Microflow's QR code carries it and the
// broker password; a link copied from a phone carries neither.
test("access key: in every message; Microflow's QR link brings it and the password, a phone's link doesn't", () => {
  assert.equal(P.switchMessage(2, true, "k3y"), '{"key":"S2","n":2,"on":1,"k":"k3y"}');
  assert.equal(P.pushMessage(1, false, "k3y"), '{"key":"S1","n":1,"press":0,"k":"k3y"}');
  assert.equal(P.getMessage("k3y"), '{"key":"?","get":1,"k":"k3y"}');
  assert.equal(P.switchMessage(1, true), '{"key":"S1","n":1,"on":1}', "no key: as before (example #56)");
  const json = JSON.stringify({ broker: "hivemq", host: "abc.s1.eu.hivemq.cloud", user: "u", pass: "pw", device: "pump-1", panel: "n1", key: "abc_DEF-9" });
  const fromQr = P.parseSetupLink("#setup=" + Buffer.from(json).toString("base64url"));
  assert.equal(fromQr.key, "abc_DEF-9");
  assert.equal(fromQr.pass, "pw");
  assert.equal(P.normalize({ key: "a b<c>" }).key, "abc", "only key characters");
  const shared = P.setupLink(fromQr, "https://micrologiclink.com/pwa/");
  const back = P.parseSetupLink(new URL(shared).hash);
  assert.equal(back.key, "");
  assert.equal(back.pass, "");
});

// Pairing: each phone sends its own code (t) with the key; the board pairs the key
// with the first phone that uses it. The code is made on the phone, never in a link.
test("phone code: sent with the key, made on the phone, not in any link", () => {
  assert.equal(P.switchMessage(2, true, "k3y", "code1234"), '{"key":"S2","n":2,"on":1,"k":"k3y","t":"code1234"}');
  assert.equal(P.getMessage("k3y", "code1234"), '{"key":"?","get":1,"k":"k3y","t":"code1234"}');
  assert.equal(P.pushMessage(1, true, "", "code1234"), '{"key":"S1","n":1,"press":1}', "no key: no code either");
  const a = P.newPhoneCode(), b = P.newPhoneCode();
  assert.match(a, P.PHONE_CODE);
  assert.notEqual(a, b);
  const link = P.setupLink(P.normalize({ device: "d1", key: "abc" }), "https://micrologiclink.com/pwa/");
  assert.doesNotMatch(Buffer.from(link.split("=")[1], "base64").toString(), /"t"|code/i);
  // The board's own page (local mode) makes and sends one too.
  const src = fs.readFileSync(path.join(__dirname, "../public/phonecontrol.js"), "utf8");
  assert.match(src, /localStorage\.getItem\("mfPhoneCode"\)/);
  assert.match(src, /msg\.t = CODE;/);
});

// 📷 on the phone (local mode, a flow with a Camera node such as product #67): a paired
// phone's {"snap":1} takes a picture and the panel loads camera/<id>.jpg; another
// phone with a copy of the key does nothing. Without a camera: no button, no code.
test("phone panel camera: a paired phone takes a picture, a copied key does not", async () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/phonecontrol.js"), "utf8").replace(/\r\n/g, "\n");
  const vm = require("node:vm");
  const from = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const box = {};
  vm.runInNewContext(
    `const PHONE_MARK = "// phone"; const PHONE_API = "phone"; const PHONE_PAGE_MARK = "<!-- phone -->";\n` +
      from("const PHONE_CMD = ", "// The panel the board serves itself") +
      from("function phoneLocalPage", "// Adds or updates the phone program") +
      "\nthis.code = phoneSwitchCode; this.page = phoneLocalPage;",
    box,
  );
  assert.match(box.page("T", ["A"], "camera/cam.jpg"), /id="snap"[\s\S]*var CAMERA = "camera\/cam\.jpg"/);
  assert.doesNotMatch(box.page("T", ["A"], ""), /id="snap"/);
  assert.doesNotMatch(box.code([], [{ name: "OUT" }], ["k1"], "CMD").message, /snap/);

  const { FlowRuntime } = require("../lib/runtime");
  const { validate } = require("../lib/flow");
  const product = require("../examples/products/freenove-s3cam-4in-4out.json");
  const flow = structuredClone(product.flow);
  const key = "abcdefghijkm2345";
  const outs = flow.nodes.filter((n) => n.type === "pin-out").map((node) => ({ node, part: { name: node.label || node.name } }));
  const cam = flow.nodes.find((n) => n.type === "camera");
  const node = (id, type, config) => ({ id, name: id.toUpperCase(), type, x: 0, y: 0, config });
  const sw = node("phonesw", "arduino", box.code(outs, [{ name: "PHONESTATE" }], [key], "PHONECMD", cam));
  flow.nodes.push(sw, node("phoneweb", "web-in", { name: "phone" }), node("phonestate", "web-out", { name: "phone" }));
  flow.edges.push(
    { from: "phoneweb", to: "phonesw" },
    { from: "phonesw", to: "phonestate" },
    { from: "phonesw", to: cam.id },
    ...outs.map(({ node: o }) => ({ from: "phonesw", to: o.id })),
  );
  const rt = new FlowRuntime(() => {});
  rt.start({ flow: validate(flow), deviceId: "sim", offline: true });
  try {
    const shots = () => JSON.parse(rt.webAll()).phone.shots;
    const post = (m) => rt.webPost("phone", JSON.stringify(m));
    await post({ snap: 1, k: key, t: "aaaaaaaaaaaaaaaa" });
    assert.equal(shots(), 1, "the paired phone");
    await post({ snap: 1, k: key, t: "bbbbbbbbbbbbbbbb" });
    await post({ snap: 1, k: "zzzzzzzzzzzzzzzz", t: "aaaaaaaaaaaaaaaa" });
    assert.equal(shots(), 1, "a copy of the key on another phone, or a wrong key: no picture");
    await post({ n: 2, on: 1, k: key, t: "aaaaaaaaaaaaaaaa" });
    assert.deepEqual(JSON.parse(rt.webAll()).phone.on.slice(0, 4), [0, 1, 0, 0], "the switches still work");
  } finally {
    rt.stop();
  }
});

// 📷 in the cloud panel (micrologiclink.com/pwa): a board with a camera reports "shots"
// in its state, the phone asks with {"snap":1} (with its key and code), and the board
// sends the JPEG on .../pic, which the panel shows as a data: address (its security
// rules allow data: images only).
test("cloud panel camera: snap message, shots in the state, the picture as a data: URL", () => {
  assert.deepEqual(JSON.parse(P.snapMessage("abcdefghijkm2345", "aaaaaaaaaaaaaaaa")), {
    key: "?",
    snap: 1,
    k: "abcdefghijkm2345",
    t: "aaaaaaaaaaaaaaaa",
  });
  assert.equal(P.parseState('{"on":[1,0],"shots":3}').shots, 3);
  assert.equal(P.parseState('{"on":[1,0],"shots":-1}').shots, null);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.equal(P.pictureUrl(jpeg), "data:image/jpeg;base64," + Buffer.from(jpeg).toString("base64"));
  assert.equal(P.pictureUrl(Buffer.from("not a jpeg")), null);
  // A picture larger than one String.fromCharCode call takes (made in pieces).
  const big = new Uint8Array(100000).fill(7);
  big[0] = 0xff;
  big[1] = 0xd8;
  assert.equal(P.pictureUrl(big), "data:image/jpeg;base64," + Buffer.from(big).toString("base64"));
  const page = fs.readFileSync(path.join(__dirname, "../phone-panel/index.html"), "utf8");
  assert.match(page, /id="camera"[^>]*hidden[\s\S]*id="snap"[\s\S]*id="pic"/);
  const panel = fs.readFileSync(path.join(__dirname, "../phone-panel/panel.js"), "utf8");
  assert.match(panel, /client\.subscribe\(\[t\.out, t\.status, t\.pic\]\)/);
});

// The board's side in cloud mode: a paired phone's {"snap":1} takes the picture and
// cameraPublish("pwa/<panel>/pic") sends it; the firmware has cameraPublish when the
// flow has MQTT and a camera; ▶ Simulate still runs the phone code (no picture there).
test("cloud phone camera: the code publishes the picture; the firmware has cameraPublish", async () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/phonecontrol.js"), "utf8").replace(/\r\n/g, "\n");
  const vm = require("node:vm");
  const from = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const box = {};
  vm.runInNewContext(
    `const PHONE_MARK = "// phone"; const PHONE_API = "phone"; const PHONE_PAGE_MARK = "<!-- phone -->";\n` +
      from("const PHONE_CMD = ", "// The panel the board serves itself") +
      "\nthis.code = phoneSwitchCode;",
    box,
  );
  const { FlowRuntime } = require("../lib/runtime");
  const { validate, build } = require("../lib/flow");
  const product = require("../examples/products/freenove-s3cam-4in-4out.json");
  const flow = structuredClone(product.flow);
  const key = "abcdefghijkm2345";
  const outs = flow.nodes.filter((n) => n.type === "pin-out").map((node) => ({ node, part: { name: node.label } }));
  const cam = flow.nodes.find((n) => n.type === "camera");
  const code = box.code(outs, [{ name: "PHONESTATE" }], [key], "PHONECMD", cam, "npanel1");
  // No picture to send (the camera gave none): the state says so, and the phone shows it.
  assert.match(code.message, /if \(!cameraPublish\("pwa\/npanel1\/pic"\)\) phoneNoPics\+\+;/);
  assert.match(code.vars, /"nopic\\":" \+ String\(phoneNoPics\)/);
  assert.doesNotMatch(box.code(outs, [{ name: "S" }], [key], "C", cam).vars, /nopic/, "local mode: the page sees the picture load (or not)");
  assert.doesNotMatch(box.code(outs, [{ name: "S" }], [key], "C", cam).message, /cameraPublish/, "local mode: the page loads the picture");

  const node = (id, type, config) => ({ id, name: id.toUpperCase(), type, label: id, x: 0, y: 0, config });
  flow.nodes.push(node("phonesw", "arduino", code), node("phoneweb", "web-in", { name: "phone" }), node("phonestate", "web-out", { name: "phone" }));
  flow.edges.push(
    { from: "phoneweb", to: "phonesw" },
    { from: "phonesw", to: "phonestate" },
    { from: "phonesw", to: cam.id },
    ...outs.map(({ node: o }) => ({ from: "phonesw", to: o.id })),
  );
  const rt = new FlowRuntime(() => {});
  rt.start({ flow: validate(flow), deviceId: "sim", offline: true });
  try {
    await rt.webPost("phone", JSON.stringify({ snap: 1, k: key, t: "aaaaaaaaaaaaaaaa" }));
    assert.equal(JSON.parse(rt.webAll()).phone.shots, 1, "the simulation runs the code (no broker: no picture sent)");
  } finally {
    rt.stop();
  }
  // With a broker (the PC simulator or a Linux board): the picture goes on the pic topic,
  // in the board's parts, and the phone panel puts it together (a PNG here).
  const sent = [];
  const client = Object.assign(new (require("node:events"))(), {
    connected: true,
    end() {},
    subscribe() {},
    publish: (topic, payload, opts) => sent.push({ topic, payload, opts }),
  });
  const host = new FlowRuntime(() => {}, { connect: () => client });
  host.start({ flow: validate(flow), deviceId: "sim67", broker: { url: "mqtt://localhost:1883" } });
  try {
    await host.webPost("phone", JSON.stringify({ snap: 1, k: key, t: "aaaaaaaaaaaaaaaa" }));
    await new Promise((r) => setImmediate(r));
    const pics = sent.filter((m) => m.topic === "microflow/sim67/pwa/npanel1/pic");
    assert.ok(pics.length >= 1, "the simulated picture is sent");
    assert.ok(pics.every((m) => m.opts.retain === false && m.payload.length <= 4096 + 7));
    const add = P.pictureParts();
    let done;
    for (const m of pics) done = add(new Uint8Array(m.payload));
    assert.deepEqual(Buffer.from(done.jpg), host.stills.get(cam.id), "the Camera's latest picture");
    assert.match(P.pictureUrl(done.jpg), /^data:image\/png;base64,/);
  } finally {
    host.stop();
  }
  const settings = { board: "freenove-s3cam-n16r8", ssid: "x", password: "yyyyyyyy", profile: "debug", deviceId: "t67", online: true, host: "broker.hivemq.com", port: 8883 };
  const sketch = build({ ...flow, board: settings.board }, settings).source;
  assert.match(sketch, /bool cameraPublish\(const String& topic\)/);
  // A picture of now, not of the previous request: the frame waiting in the buffer is dropped.
  assert.match(sketch, /esp_camera_fb_get\(\) : NULL;\r?\n.*\r?\n.*\r?\n  if \(fb\) \{ esp_camera_fb_return\(fb\); fb = esp_camera_fb_get\(\); \}/);
  assert.match(sketch, /network\.setCACert\(MF_MQTT_CA\)/, "port 8883: MQTT over TLS");
  assert.match(sketch, /network\.setConnectionTimeout\(5000\)/, "a stalled write gives up before the MQTT keep-alive");
  // The TLS login gets 15 s (a slow, lossy WiFi), then writes 5 s again.
  assert.match(
    sketch,
    /network\.setConnectionTimeout\(15000\);\r?\n#endif\r?\n    bool linked = mqtt\.connect\([^\n]*\r?\n#if ESP_ARDUINO_VERSION_MAJOR >= 3\r?\n    network\.setConnectionTimeout\(5000\);/,
  );
  assert.match(sketch, /mqtt\.beginPublish\(mfPicTopic\.c_str\(\), n \+ 7, false\)/, "in parts, not retained");
  assert.match(sketch, /mqtt\.loop\(\);\r?\n#ifdef MF_CAMERA_MQTT\r?\n  mfPicPump\(\);/, "one part per pass of loop()");
  const offline = build({ ...flow, board: settings.board }, { ...settings, mqtt: false }).source;
  assert.doesNotMatch(offline, /cameraPublish\(const String/, "no MQTT: no cameraPublish");
});

// The board's parts (lib/camerafw.js mfPicPump): "MF", shot, part, parts, then the bytes.
test("phone panel puts a picture's parts together, in any order; a whole JPEG works too", () => {
  const jpg = Uint8Array.from({ length: 10000 }, (_, i) => (i < 2 ? [0xff, 0xd8][i] : i % 251));
  const part = (shot, p, parts, bytes) => Uint8Array.from([0x4d, 0x46, shot, p >> 8, p & 255, parts >> 8, parts & 255, ...bytes]);
  const add = P.pictureParts();
  const parts = [0, 1, 2].map((p) => part(7, p, 3, jpg.subarray(p * 4096, (p + 1) * 4096)));
  assert.deepEqual(add(parts[2]), { jpg: null, got: 1, parts: 3 });
  assert.equal(add(parts[0]).got, 2);
  const done = add(parts[1]);
  assert.deepEqual([...done.jpg], [...jpg]);
  assert.match(P.pictureUrl(done.jpg), /^data:image\/jpeg;base64,/);
  // A new shot drops an unfinished one.
  add(part(8, 0, 2, [1]));
  assert.deepEqual([...add(part(9, 0, 1, [0xff, 0xd8, 5])).jpg], [0xff, 0xd8, 5]);
  assert.deepEqual([...add(jpg).jpg].length, jpg.length, "older boards: one whole JPEG");
  assert.equal(add(Uint8Array.from([1, 2, 3])).jpg, null);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1]);
  assert.deepEqual([...add(png).jpg], [...png], "the simulator's whole PNG");
  assert.match(P.pictureUrl(png), /^data:image\/png;base64,/);
  assert.equal(P.pictureUrl(Uint8Array.from([1, 2, 3, 4])), null);
});
