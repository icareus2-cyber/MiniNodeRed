// The board program made from a panel (lib/panelpins.js) and the Bluetooth link to it
// (public/control/boardlink.js), with the simulated C++ as the board.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../lib/panelpins");
const L = require("../public/control/boardlink");
const { DESIGNS, WIDE, widgetsOf } = require("../public/control/phonedesigns");
const { checkPanel, machineProgram } = require("../lib/controlpanel");
const { analyze, validate, build } = require("../lib/flow");
const { CppNode } = require("../lib/cppsim");

const panelOf = (design, board) => {
  const doc = { name: design.name, size: WIDE.includes(design) ? { w: 1280, h: 720 } : { w: 400, h: 720 }, widgets: widgetsOf(design), chip: { board } };
  L.autoPins(doc, P.pinsOf(board));
  return checkPanel(doc);
};
test("the key of the link is that of the garage door page", () => {
  const { codeFor } = require("../public/garage.js");
  for (const n of [1, 77, 2147483646]) assert.equal(L.codeFor(n, "abcDEF123456"), codeFor(n, "abcDEF123456"));
});
test("every ready-made design becomes a program without mistakes, on every board with Bluetooth", () => {
  for (const { id } of P.boards())
    for (const d of [...DESIGNS, ...WIDE]) {
      const p = panelOf(d, id);
      if (!L.pinned(p).some((w) => w.pin.kind !== "alloff")) continue; // (a board with no pin to spare)
      const flow = machineProgram(p);
      assert.deepEqual(analyze(validate(structuredClone(flow)), id).errors, [], `${d.name} on ${id}`);
    }
});
test("the pins are checked when the program is made", () => {
  const p = panelOf(DESIGNS.find((d) => d.id === "robot"), "ttgo-t-display");
  const [a, b] = p.widgets.filter((w) => w.pin?.kind === "hold");
  const with_ = (gpio) => (b.pin.gpio = gpio, () => P.programOf(p));
  assert.throws(with_(a.pin.gpio), /used twice/);
  assert.throws(with_(36), /input only/);
  assert.throws(with_(19), /cannot be used/);
  assert.throws(() => P.programOf({ ...p, widgets: [] }), /No widget is connected/);
  assert.throws(() => checkPanel({ name: "x", chip: { board: "uno" }, widgets: [] }), /no Bluetooth/);
  assert.equal(checkPanel(p).chip.key, p.chip.key, "the key stays");
});
test("page and board: key, orders, held buttons, inputs", async () => {
  const size = { w: 400, h: 720 };
  const w = (id, type, pin, props = {}, more = {}) => ({ id, type, x: 0, y: 0, w: 100, h: 60, label: id, props, pin, ...more });
  const p = checkPanel({ name: "Test", size, chip: { board: "ttgo-t-display" }, widgets: [
    w("light", "switch", { kind: "out", gpio: 25 }), w("go", "button", { kind: "hold", gpio: 26 }), w("door", "button", { kind: "pulse", gpio: 27 }),
    w("dim", "slider", { kind: "pwm", gpio: 13 }, { min: 10, max: 30 }), w("stop", "button", { kind: "alloff" }), w("contact", "lamp", { kind: "in", gpio: 21, active: "low" }),
    w("level", "gauge", { kind: "adc", gpio: 32 }, { min: 0, max: 50 }),
  ] });
  const flow = P.programOf(p), out = {}, name = (id) => flow.nodes.find((n) => n.id === id);
  let toPage = () => {};
  const to = flow.edges.filter((e) => e.to === "panel").map((e) => name(e.from));
  const board = new CppNode({
    code: name("panel").config,
    inputs: to.map((n) => ({ name: n.name, type: n.id === "phone" ? "String" : n.config.kind === "button" ? "bool" : "double" })),
    outputs: flow.edges.filter((e) => e.from === "panel").map((e) => name(e.to).name),
    send: (text, node) => (node === "STATE" ? toPage(text) : (out[node] = text)),
  });
  const seen = {}, events = [];
  const connect = (key) => {
    const link = new L.Link(key, { state: (t, c) => events.push(c), value: (id, v) => (seen[id] = v), ready: (v) => events.push("ready " + v), fail: () => events.push("fail") });
    link.rx = { properties: { writeWithoutResponse: true }, writeValueWithoutResponse: async (part) => void (link.sent = (link.sent || "") + new TextDecoder().decode(part)) };
    toPage = (t) => link.data(t + "\n");
    return link;
  };
  const run = async (link, ms = 150) => {
    for (let t = 0; t < ms; t += 10) {
      const text = link.sent || "";
      const end = text.lastIndexOf("\n") + 1;
      link.sent = text.slice(end);
      for (const line of text.slice(0, end).split("\n").filter(Boolean)) board.message(line, "PHONE");
      board.loop();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  // Another key: refused, and nothing moves.
  let link = connect("wrongwrongwrong");
  link.write("light 1");
  link.write("hello");
  await run(link);
  assert.ok(events.includes("fail"));
  assert.equal(out.LIGHT, undefined);
  link = connect(p.chip.key);
  link.mark = "aaaabbbbccccdddd";
  link.write("hello");
  await run(link);
  // A phone that is new: Button 1 of the TTGO first.
  assert.equal(events.at(-1), "confirm");
  assert.equal(out.PIN_NR, "New phone");
  link.write("light 1");
  await run(link);
  assert.equal(out.LIGHT, undefined, "no order before the press");
  assert.ok(!link.ok);
  board.message("1", "CONFIRM");
  await run(link);
  board.message("0", "CONFIRM");
  assert.equal(out.PIN_IS, "{green}ALLOWED");
  assert.ok(events.includes("ready " + L.versionOf(p)));
  assert.equal(seen.light, "0");
  link.send("light", "1");
  link.send("dim", "20");
  link.send("go", "1");
  link.send("door", "1");
  await run(link, 250);
  assert.deepEqual([out.LIGHT, out.DIM, out.GO, out.DOOR, seen.light, Number(seen.dim)], ["1", "128", "1", "1", "1", 20]);
  // The display of the TTGO: the pin, how it is, its name.
  const screen = () => [out.PIN_NR, out.PIN_IS, out.PIN_NAME];
  assert.deepEqual([out.LINKED, ...screen(), out.ORDERS], ["{green}CONNECTED", "GPIO 27", "{green}ON", "door", "Orders: 4"]);
  await run(link, 500); // (half a second later the door relay is off again)
  assert.deepEqual(screen(), ["GPIO 27", "{red}OFF", "door"]);
  link.send("dim", "21.6");
  await run(link);
  assert.deepEqual(screen(), ["GPIO 13", "PWM 58%", "dim"]);
  link.write("gyro 12 -45 359");
  await run(link);
  assert.deepEqual([...screen(), seen.gyro], ["X 12", "{yellow}Y -45", "Z 359   gyro", "12 -45 359"]);
  link.send("light", "0");
  await run(link);
  assert.deepEqual(screen(), ["GPIO 25", "{red}OFF", "light"]);
  link.send("light", "1");
  link.send("go", "1");
  await run(link);
  board.message("1", "CONTACT");
  board.message("4095", "LEVEL");
  await run(link, 600);
  assert.deepEqual([out.DOOR, seen.contact, Number(seen.level)], ["0", "1", 50]);
  // Nothing heard for 2 s: the held button is let go, the switch stays.
  await run(link, 1700);
  assert.deepEqual([out.GO, out.LIGHT], ["0", "1"]);
  link.send("stop", "1");
  await run(link);
  assert.deepEqual([out.LIGHT, Number(out.DIM), seen.light], ["0", 0, "0"]);
});
test("a phone allowed once needs no press again; another one does", async () => {
  const p = panelOf(DESIGNS[0], "ttgo-t-display"), flow = P.programOf(p), code = flow.nodes.find((n) => n.id === "panel").config, sent = [];
  const board = new CppNode({
    code,
    inputs: flow.edges.filter((e) => e.to === "panel").map((e) => flow.nodes.find((n) => n.id === e.from)).map((n) => ({ name: n.name, type: n.id === "phone" ? "String" : "bool" })),
    outputs: flow.edges.filter((e) => e.from === "panel").map((e) => flow.nodes.find((n) => n.id === e.to).name),
    send: (text, node) => node === "STATE" && sent.push(...text.split("\n")),
  });
  const say = async (line) => {
    sent.length = 0;
    if (line) board.message(line, "PHONE");
    for (let i = 0; i < 9; i++) board.loop(), await new Promise((r) => setTimeout(r, 10));
    return sent[0] || "";
  };
  const key = async (mark) => say(`key ${L.codeFor(Number((await say("hello")).split(" ")[1]), p.chip.key)} ${mark}`);
  assert.match(await say("hello"), /^ask \d+ c$/);
  assert.equal(await key("phone1phone1aaaa"), "confirm");
  board.message("1", "CONFIRM");
  assert.match(await say(), /^ok /);
  board.message("0", "CONFIRM");
  assert.match(await key("phone1phone1aaaa"), /^ok /);
  assert.equal(await key("phone2phone2bbbb"), "confirm");
  assert.match(await say("allow"), /^ok /, "the active phone allows it");
  assert.match(await key("phone2phone2bbbb"), /^ok /);
  assert.equal(await say("hello").then(() => say("allow")), "locked", "allow without the key is nothing");
  assert.equal(await say("hello").then(() => say(`key 1 phone1phone1aaaa`)), "no", "the mark alone is nothing");
  assert.match(sent.join() + (await say("home1 1")), /locked/);
});
test("the source is the board's whole program", () => {
  const flow = P.programOf(panelOf(DESIGNS[0], "ttgo-t-display"));
  const { source } = build(validate(structuredClone(flow)), { board: flow.board, ssid: "", password: "", mqtt: false, profile: "release" });
  assert.match(source, /MF Smart home/);
  assert.ok(!/WiFi\.begin/.test(source));
});
