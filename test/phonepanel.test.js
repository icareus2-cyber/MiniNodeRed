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
  assert.equal(c.broker, "hivemq");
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
    status: "microflow/c3panel/status",
  });
  assert.deepEqual(JSON.parse(P.switchMessage(3, true)), { key: "S3", n: 3, on: 1 });
  assert.deepEqual(JSON.parse(P.pushMessage(2, false)), { key: "S2", n: 2, press: 0 });
  assert.deepEqual(JSON.parse(P.getMessage()), { key: "?", get: 1 });
  assert.deepEqual(P.parseState('{"on":[1,0,true,"1"],"text":"hi"}'), { on: [true, false, true, true], text: "hi" });
  assert.deepEqual(P.parseState("Door open"), { on: null, text: "Door open" });
  assert.deepEqual(P.parseState('{"text":"only"}'), { on: null, text: "only" });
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
