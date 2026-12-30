// The Robot page (public/robot.html), its panel (examples/panels/phone-robot.json) and
// the board's program (example #79): the three understand each other, and the motors
// stop by themselves.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { CppNode } = require("../lib/cppsim");
const { analyze, validate, build } = require("../lib/flow");
const cp = require("../lib/controlpanel");
const W = require("../public/control/widgets");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const flow = JSON.parse(read("examples/ttgo-robot.json")).flow;
const { panel, product } = cp.templates(path.join(__dirname, "../examples/panels")).find((t) => t.name === "phone-robot");

function board() {
  const pins = {}, at = { ms: 1000 };
  const n = new CppNode({
    code: flow.nodes.find((x) => x.id === "robot").config,
    inputs: [["PHONE", "String"], ["BTN1", "bool"], ["BTN2", "bool"], ["SUPPLY", "int"]].map(([name, type]) => ({ name, type })),
    outputs: flow.edges.filter((e) => e.from === "robot").map((e) => flow.nodes.find((x) => x.id === e.to).name),
    clock: () => at.ms,
    began: 0,
    send: (text, to) => (pins[to] = text),
  });
  const wait = (ms) => {
    for (const end = at.ms + ms; at.ms < end; at.ms += 10) n.loop();
  };
  return { pins, wait, says: (line) => n.message(line, "PHONE"), press: (v) => n.message(v, "BTN1"), motors: () => ["LEFT_FWD", "LEFT_BACK", "RIGHT_FWD", "RIGHT_BACK"].map((k) => Number(pins[k])) };
}
test("example #79 fits its board and needs no network", () => {
  assert.equal(JSON.parse(read("examples/numbers.json"))["ttgo-robot"], 79);
  assert.equal(product, 79);
  assert.deepEqual(analyze(validate(structuredClone(flow)), "ttgo-t-display").errors, []);
  build(validate(structuredClone(flow)), { board: "ttgo-t-display", network: false, mqtt: false });
});
test("the board drives while orders come and stops half a second after the last", () => {
  const b = board();
  for (let i = 0; i < 10; i++) b.says("go f 60"), b.wait(200);
  assert.deepEqual(b.motors(), [153, 0, 153, 0]);
  b.wait(200); // 400 ms since the last order
  assert.deepEqual(b.motors(), [153, 0, 153, 0]);
  b.wait(200);
  assert.deepEqual(b.motors(), [0, 0, 0, 0]);
  assert.equal(JSON.parse(b.pins.STATE).stops, 1);
  assert.equal(b.pins.MOVE, "STOP");
  // Never both directions of a motor at once, and nothing above 100 %.
  for (const d of ["f", "b", "l", "r", "fl", "fr", "bl", "br"]) {
    b.says(`go ${d} 250`);
    const [lf, lb, rf, rb] = b.motors();
    assert.ok(!(lf && lb) && !(rf && rb) && lf + lb > 0 && rf + rb > 0 && Math.max(lf, lb, rf, rb) === 255, d);
  }
  b.says("stop");
  assert.deepEqual(b.motors(), [0, 0, 0, 0]);
});
test("the panel's switches and lamps read what the board says", () => {
  const b = board();
  const w = (id) => panel.widgets.find((x) => x.id === id);
  const line = (id, input) => W.payloadFor(w(id), input).replace(/^ble /, "");
  b.says(line("out2", { on: true }));
  b.press("1");
  b.wait(300);
  const shown = (id) => W.pick(b.pins.STATE, w(id).read.field);
  assert.deepEqual([shown("out1"), shown("out2"), shown("in1"), shown("in2")], [0, 1, 1, 0]);
  assert.equal(b.pins.OUT2, "1");
  b.says(line("out2", { on: false }));
  b.wait(300);
  assert.equal(shown("out2"), 0);
});
test("every order of the panel is one the phone app knows, and the page has every button it uses", () => {
  const phone = read("public/phone/phone.js");
  const ids = new Set(panel.widgets.map((w) => w.id));
  for (const w of panel.widgets)
    for (const k of ["on", "off", "press", "release", "payload"])
      if (w.write?.[k]) {
        const [word, arg] = w.write[k].split(" ");
        if (word === "drive") assert.ok(arg === "stop" || phone.includes(`"${arg}"`), w.id);
        else assert.ok(phone.includes(`case "${word}"`), `${w.id}: ${word}`);
      }
  const page = read("public/robot.html"), js = read("public/robot.js");
  for (const [, d] of page.matchAll(/data-go="(\w+)"/g)) assert.ok(ids.has("go_" + d), d);
  for (const [, id] of js.matchAll(/use\("(\w+)"/g)) assert.ok(ids.has(id) || id === "out", id);
  for (const [, id] of js.matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), id);
  assert.match(read("public/index.html"), /id="robotPage"/);
});
test("a program with its own Bluetooth phone is uploaded without setting up phone control", () => {
  const src = read("public/phonecontrol.js");
  const part = src.slice(src.indexOf("const blePhoneWired"), src.indexOf("// For the upload buttons inside"));
  const missing = (flow) =>
    new Function("flow", "chipFlow", "$", "PHONE_MARK", "PHONE_PAGE_MARK", `${part}; return pwaMissing();`)(flow, () => flow, () => ({ checked: false, value: "" }), "\0mark", "\0page");
  assert.deepEqual(missing(flow), []);
  assert.ok(missing({ ...flow, edges: [] }).length, "a phone wired to nothing still asks");
  const product = JSON.parse(read("examples/products/esp32-ble-phone-4out.json")).flow;
  assert.ok(missing({ ...product, product: "esp32-ble-phone-4out" }).length, "#69 has its own set-up");
});
test("example #80: the same robot over MQTT, and its panel speaks to it", () => {
  const f80 = JSON.parse(read("examples/ttgo-robot-mqtt.json")).flow;
  assert.equal(JSON.parse(read("examples/numbers.json"))["ttgo-robot-mqtt"], 80);
  assert.deepEqual(analyze(validate(structuredClone(f80)), "ttgo-t-display").errors, []);
  const p80 = cp.templates(path.join(__dirname, "../examples/panels")).find((t) => t.name === "robot-mqtt").panel;
  const topic = (id) => f80.nodes.find((n) => n.id === id).config.topic;
  const w = (id) => p80.widgets.find((x) => x.id === id);
  assert.equal(W.fullTopic(w("go_f").write.topic, p80.device), topic("cmd"));
  assert.equal(W.fullTopic(w("in1").read.topic, p80.device), topic("st"));
  const pins = {}, at = { ms: 1000 };
  const n = new CppNode({
    code: f80.nodes.find((x) => x.id === "robot").config,
    inputs: [["ORDERS", "String"], ["BTN1", "bool"], ["BTN2", "bool"], ["SUPPLY", "int"]].map(([name, type]) => ({ name, type })),
    outputs: f80.edges.filter((e) => e.from === "robot").map((e) => f80.nodes.find((x) => x.id === e.to).name),
    clock: () => at.ms, began: 0, send: (text, to) => (pins[to] = text),
  });
  const order = (id, input) => n.message(W.payloadFor(w(id), input), "ORDERS");
  const wait = (ms) => { for (const end = at.ms + ms; at.ms < end; at.ms += 10) n.loop(); };
  order("speed", { value: 80 });
  order("go_b", { down: true });
  wait(300);
  assert.deepEqual([pins.LEFT_FWD, pins.LEFT_BACK, pins.MOVE], ["0", "204", "BACK"]);
  wait(300);
  assert.deepEqual([pins.LEFT_BACK, pins.MOVE], ["0", "STOP"]);
  // A lost broker: the program runs on for a second before the first, blocking, try.
  const { source } = build(validate(structuredClone(f80)), { board: "ttgo-t-display", ssid: "n", host: "h", port: 1883 });
  assert.match(source, /millis\(\) - linkedAt >= 1000UL/);
});
test("the GPIO numbers and the motor percentages on the Robot page are those of the programs", () => {
  const page = read("public/robot.html"), js = read("public/robot.js");
  const motorPins = new Function(js.slice(js.indexOf("  function motorPins"), js.indexOf("  // The list of changes")) + "; return motorPins;")();
  for (const name of ["ttgo-robot", "ttgo-robot-mqtt"]) {
    const f = JSON.parse(read(`examples/${name}.json`)).flow;
    const pin = (id) => f.nodes.find((n) => n.id === id).config.pin;
    for (const [label, id] of [["Output 1", "o1"], ["Output 2", "o2"], ["Button 1", "btn1"], ["Button 2", "btn2"], ["Supply", "supply"], ["Left forward", "lf"], ["Left back", "lb"], ["Right forward", "rf"], ["Right back", "rb"]])
      assert.ok(page.includes(`${label} <small>GPIO ${pin(id)}</small>`), `${name}: ${label}`);
  }
  const b = board();
  for (const d of ["f", "b", "l", "r", "fl", "fr", "bl", "br"]) {
    b.says(`go ${d} 70`);
    const [lf, lb, rf, rb] = b.motors();
    assert.deepEqual(motorPins({ go: d, speed: 70 }).map((x) => Math.trunc((x * 255) / 100)), [lf, rf, lb, rb], d);
  }
});
test("a camera-only phone is known by the same words on the Robot page and on the phone", () => {
  const words = /const CAMERA_ONLY = "(Camera only)/.exec(read("public/robot.js"))[1];
  assert.ok(read("public/phone/phone.js").includes(`.startsWith("${words}")`));
  const saved = cp.publicPanel(cp.checkPanel({ ...structuredClone(panel), name: `${panel.name} · Door`, device: "door", description: "Camera only: no ESP32 by Bluetooth." }, null));
  assert.deepEqual([saved.name, saved.device, saved.description.startsWith(words)], ["Phone robot · Door", "door", true]);
});
// ── The garage door (example #81, public/garage.js) ──
const { codeFor } = require("../public/garage.js");
function doorBoard() {
  const g = JSON.parse(read("examples/ttgo-garage-door.json")).flow;
  const pins = {}, at = { ms: 100000 }, log = [];
  const n = new CppNode({
    code: g.nodes.find((x) => x.id === "door").config,
    inputs: [["ORDERS", "String"], ["SENSOR", "bool"], ["TRY", "bool"]].map(([name, type]) => ({ name, type })),
    outputs: g.edges.filter((e) => e.from === "door").map((e) => g.nodes.find((x) => x.id === e.to).name),
    clock: () => at.ms, began: 0,
    send: (text, to) => { if (pins[to] !== text && to === "RELAY") log.push([at.ms, text]); pins[to] = text; },
  });
  const wait = (ms) => { for (const end = at.ms + ms; at.ms < end; at.ms += 10) n.loop(); };
  wait(200);
  return { pins, log, at, wait, state: () => JSON.parse(pins.STATE), say: (t) => n.message(t, "ORDERS"), door: (v) => n.message(v, "SENSOR") };
}
test("garage door: opens at once, warns before it closes, and the relay never stays on", () => {
  const b = doorBoard();
  const press = (key = "test-key") => b.say("press " + codeFor(b.state().n, key));
  b.door("1");
  b.wait(200);
  assert.equal(b.state().closed, 1);
  press();
  b.wait(1000);
  assert.equal(b.log.length, 2);
  assert.ok(b.log[1][0] - b.log[0][0] <= 520, "the relay is on for half a second");
  b.door("0");
  b.wait(3000);
  press();
  b.wait(4500);
  assert.equal(b.pins.WARNING, "1");
  assert.equal(b.log.length, 2, "not yet moved");
  b.wait(1500);
  assert.equal(b.log.length, 4);
  assert.equal(b.pins.WARNING, "0");
  assert.equal(b.pins.RELAY, "0");
  // Cancelled during the warning: nothing moves.
  b.wait(3000);
  press();
  b.wait(1000);
  b.say("cancel");
  b.wait(8000);
  assert.equal(b.log.length, 4);
});
test("garage door: a wrong key, an old code and a code used twice do nothing", () => {
  const b = doorBoard();
  b.door("1");
  b.wait(200);
  const n = b.state().n, code = "press " + codeFor(n, "test-key");
  b.say("press " + codeFor(n, "another-key"));
  b.say("press");
  b.say("press 1");
  b.wait(300);
  assert.equal(b.log.length, 0);
  b.say(code);
  b.wait(3000);
  assert.equal(b.log.length, 2);
  b.say(code); // heard by someone and sent again
  b.wait(300);
  assert.equal(b.log.length, 2);
  const late = "press " + codeFor(b.state().n, "test-key");
  b.wait(6000);
  b.say(late);
  b.wait(300);
  assert.equal(b.log.length, 2);
  for (let i = 0; i < 6; i++) b.say("press 5");
  b.wait(300);
  assert.equal(b.state().locked, 1);
  b.say("press " + codeFor(b.state().n, "test-key"));
  b.wait(300);
  assert.equal(b.log.length, 2, "locked: not even the right key");
  b.wait(61000);
  b.say("press " + codeFor(b.state().n, "test-key"));
  b.wait(300);
  assert.equal(b.log.length, 3);
});
test("garage door: the panel speaks the board's topics, and the page has what garage.js uses", () => {
  const g = JSON.parse(read("examples/ttgo-garage-door.json")).flow;
  const p = cp.templates(path.join(__dirname, "../examples/panels")).find((t) => t.name === "garage-door").panel;
  const w = (id) => p.widgets.find((x) => x.id === id);
  const topic = (id) => g.nodes.find((n) => n.id === id).config.topic;
  assert.equal(W.fullTopic(w("press").write.topic, p.device), topic("cmd"));
  assert.equal(W.fullTopic(w("closed").read.topic, p.device), topic("st"));
  assert.equal(W.payloadFor(w("press"), { value: 999999999 }), "press 999999999");
  assert.equal(W.payloadFor(w("cancel"), { down: true }), "cancel");
  const page = read("public/robot.html");
  for (const [, id] of read("public/garage.js").matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), id);
  assert.deepEqual(analyze(validate(structuredClone(g)), "ttgo-t-display").errors, []);
});
test("one page for every remote: each screen has its tab, its app for the phone, and what remote.js uses", () => {
  const page = read("public/robot.html"), js = read("public/remote.js"), css = read("public/robot.css");
  for (const [, id] of js.matchAll(/\$\("(\w+)"\)/g)) assert.ok(page.includes(`id="${id}"`), id);
  for (const tab of ["toRobot", "toGarage", "toDirect", "toPhones", "toMore"]) assert.ok(page.includes(`id="${tab}"`), tab);
  assert.deepEqual([...page.matchAll(/src="\/(remote|garage|robot)\.js/g)].map((m) => m[1]), ["remote", "garage", "robot"]);
  for (const f of ["robot-mqtt", "robot-ble", "garage", "phones"]) {
    const app = JSON.parse(read(`public/remotes/${f}.webmanifest`));
    const q = new URL("http://x" + app.start_url).searchParams;
    assert.equal(q.get("remote"), "1");
    assert.equal(f.startsWith("robot") ? "robot-" + q.get("way") : q.get("page"), f);
  }
  assert.match(css, /body\.remote nav/);
});
test("direct over the WiFi (#83): the board's page sends what its program knows, and the screen shows the address", () => {
  const f = JSON.parse(read("examples/ttgo-robot-direct.json")).flow, same = JSON.parse(read("examples/ttgo-robot-mqtt.json")).flow;
  const code = (g) => g.nodes.find((n) => n.id === "robot").config;
  assert.equal(code(f).message.replace(/\/\/.*/g, ""), code(same).message.replace(/\/\/.*/g, ""), "the program of #80");
  const html = f.nodes.find((n) => n.type === "web-page").config.html;
  assert.ok(!/https?:\/\//.test(html), "nothing from outside");
  assert.ok(!f.nodes.some((n) => /^(mqtt|ble)/.test(n.type)));
  const { source } = require("../lib/flow").build(validate(structuredClone(f)), { board: "ttgo-t-display", ssid: "home", password: "pw", mqtt: false, profile: "release" });
  assert.match(source, /mfLcd\(0, 2, ST77XX_CYAN, "Joining WiFi\.\.\."/);
  assert.match(source, /mfShown = mfNow; mfLcd\(0, 2, ST77XX_CYAN, String\(""\) \+ mfNow \+ ""/);
  const src = read("public/remote.js");
  const boardUrl = new Function(`${/const boardUrl = [\s\S]*?\r?\n  \};/.exec(src)[0]}; return boardUrl;`)();
  assert.equal(boardUrl(" http://192.168.1.50/ "), "http://192.168.1.50/");
  assert.equal(boardUrl("robot-1.local"), "http://robot-1.local/");
  for (const bad of ["", "192.168.1", "300.1.1.1", "javascript:alert(1)", "example.com"]) assert.equal(boardUrl(bad), "", bad);
});
test("the garage door by the phone's Bluetooth (#85): the door of #81, and two outputs that need no key", () => {
  const g = JSON.parse(read("examples/ttgo-garage-phone.json")).flow, same = JSON.parse(read("examples/ttgo-garage-door.json")).flow;
  assert.equal(JSON.parse(read("examples/numbers.json"))["ttgo-garage-phone"], 85);
  assert.deepEqual(analyze(validate(structuredClone(g)), "ttgo-t-display").errors, []);
  assert.ok(!g.nodes.some((n) => /^mqtt/.test(n.type)));
  build(validate(structuredClone(g)), { board: "ttgo-t-display", network: false, mqtt: false });
  const code = (f) => f.nodes.find((n) => n.id === "door").config, w = (id) => panel.widgets.find((x) => x.id === id);
  const lock = (f) => code(f).message.slice(code(f).message.indexOf('v.startsWith("press ")'));
  assert.equal(lock(g), lock(same), "the same lock");
  const pins = {}, at = { ms: 100000 };
  let moved = 0;
  const n = new CppNode({
    code: code(g),
    inputs: [["PHONE", "String"], ["SENSOR", "bool"], ["TRY", "bool"]].map(([name, type]) => ({ name, type })),
    outputs: g.edges.filter((e) => e.from === "door").map((e) => g.nodes.find((x) => x.id === e.to).name),
    clock: () => at.ms, began: 0,
    send: (text, to) => { if (to === "RELAY" && text === "1") moved++; pins[to] = text; },
  });
  const wait = (ms) => { for (const end = at.ms + ms; at.ms < end; at.ms += 10) n.loop(); };
  const says = (id, input) => n.message(W.payloadFor(w(id), input).replace(/^ble /, ""), "PHONE");
  n.message("1", "SENSOR");
  wait(200);
  says("door_press", { value: codeFor(JSON.parse(pins.STATE).n, "another-key") });
  wait(300);
  assert.equal(moved, 0);
  says("door_press", { value: codeFor(JSON.parse(pins.STATE).n, "test-key") });
  wait(300);
  assert.equal(moved, 1);
  says("out2", { on: true });
  wait(1200);
  const s = JSON.parse(pins.STATE);
  assert.deepEqual([s.out, s.in, s.io, pins.OUT2], [[0, 1], [0, 1], [25, 26, 0, 21], "1"]);
  n.message("0", "SENSOR");
  wait(3000);
  says("door_press", { value: codeFor(JSON.parse(pins.STATE).n, "test-key") });
  wait(500);
  says("door_cancel", { down: true });
  wait(8000);
  assert.equal(moved, 1, "cancelled");
});
