// Programming with sentences (public/nextstep.js): each sentence, filled in, makes a box
// that does what it says.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { radioPairs, STEPS, firstValues, stepsFor, alsoGone } = require("../public/nextstep");
const { types, catalog } = require("../lib/nodes");
const { validate } = require("../lib/flow");
const { CppNode } = require("../lib/cppsim");
const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
const { CODE_TEMPLATES, fillCodeTemplate } = new Function("codeWires", "varTypeOf", `${source}; return { CODE_TEMPLATES, fillCodeTemplate };`)(() => ({ ins: [], outs: [] }), () => "double");
const make = (id, values = {}) => {
  const step = STEPS.find((s) => s.id === id);
  const v = { ...firstValues(step), ...values };
  const x = step.add(v);
  if (typeof x === "string") return x;
  const type = x.node || "arduino";
  const n = { id: "n", type, label: step.name(v), config: { ...Object.fromEntries(catalog()[type].fields.map((f) => [f.key, f.default])), ...x.config } };
  if (x.code) Object.assign(n.config, fillCodeTemplate(CODE_TEMPLATES.find((t) => t.key === x.code), null));
  step.tune?.(n, v);
  return validate({ name: "t", nodes: [n], edges: [] }).nodes[0];
};
const run = (n, ...inputs) => {
  const out = [];
  if (n.type === "arduino") {
    const c = new CppNode({ code: n.config, clock: () => 0, began: 0, send: (x) => out.push(String(x)) });
    for (const v of inputs) c.message(v);
  } else for (const v of inputs) out.push(types[n.type].host(v, n, { state: {}, now: Date.now, later: () => 0 }));
  return out;
};
test("every sentence makes a valid box from its first values, with a name", () => {
  for (const s of STEPS) {
    const n = make(s.id, s.id === "both" ? { other: "b2" } : {});
    assert.equal(typeof n, "object", `${s.id}: ${n}`);
    assert.ok(n.label.length > 3, s.id);
    assert.ok(s.kinds.every((k) => ["number", "digital", "text"].includes(k)));
  }
  assert.ok(stepsFor("number").length >= 5 && stepsFor("digital").length >= 5 && stepsFor("text").length >= 4);
  assert.ok(!stepsFor("digital").some((s) => s.id === "when"));
  assert.ok(stepsFor("text").some((s) => s.id === "when")); // a number that comes as a text
});
test("more than, at least, less than, at most", () => {
  const say = (op, level) => run(make("when", { op, level }), "29.5", "30", "30.5");
  assert.deepEqual(say("gt", "30"), ["0", "0", "1"]);
  assert.deepEqual(say("gte", "30"), ["0", "1", "1"]);
  assert.deepEqual(say("lt", "30"), ["1", "0", "0"]);
  assert.deepEqual(say("lte", "30"), ["1", "1", "0"]);
  assert.deepEqual(run(make("when", { op: "lt", level: "-5.25" }), "-6", "-5"), ["1", "0"]);
  assert.deepEqual(run(make("through", { op: "gt", level: "30" }), "22", "31"), [undefined, "31"]);
  assert.deepEqual(run(make("word", { op: "eq", word: "open" }), "closed", "open"), [undefined, "open"]);
  assert.deepEqual(run(make("thermostat", { on: "25", off: "20" }), "26", "22", "19"), ["1", "1", "0"]);
  assert.deepEqual(run(make("field", { name: "temp" }), '{"temp":21.5}'), ["21.5"]);
  assert.deepEqual(run(make("text", { t: "Too hot: {{payload}} °C" }), "31"), ["Too hot: 31 °C"]);
});
test("a colour for the RGB LED: for a word, a number, on / off, or each time", () => {
  assert.deepEqual(run(make("colourWord", { yes: "red", word: "open", no: "green" }), "open", "closed"), ["red", "green"]);
  assert.deepEqual(run(make("colourLevel", { yes: "red", op: "gte", level: "30", no: "off" }), "22", "30"), ["off", "red"]);
  assert.deepEqual(run(make("colourOn", { yes: "blue", no: "off" }), "1", "0"), ["blue", "off"]);
  assert.deepEqual(run(make("colourAny", { yes: "purple" }), "Door opened!", "x"), ["purple", "purple"]);
  assert.equal(typeof make("colourWord", { word: 'a"b' }), "string");
  const { parse } = require("../lib/rgbfw");
  for (const f of STEPS.flatMap((s) => (s.goes ? s.say.filter((p) => ["yes", "no"].includes(p.id)) : [])))
    for (const name of Object.keys(f.options)) assert.ok(parse(name)?.rgb, name);
});
test("Lesson 7 is one line of five boxes: it goes out by MQTT, comes back, and opens or closes the door", () => {
  const { nodes, edges } = validate(structuredClone(require("../examples/learn-04-decisions.json").flow));
  assert.equal(nodes.length, 5);
  assert.equal(edges.length, 3);
  const by = (id) => nodes.find((n) => n.id === id);
  assert.equal(by("send").config.topic, by("receive").config.topic);
  assert.deepEqual(run(by("decide"), "31", "22", "30", "30.5"), ["open", "closed", "closed", "open"]);
  // As the board's RGB LED: the words become colours.
  const js = fs.readFileSync(path.join(__dirname, "../public/examples.js"), "utf8");
  const leds = new Function(`return ${/const EXAMPLE_LEDS = (\{[\s\S]*?\n\});/.exec(js.replace(/\r\n/g, "\n"))[1]}`)();
  for (const [name, led] of Object.entries(leds)) {
    const all = require(`../examples/${name}.json`).flow.nodes;
    assert.ok(all.some((n) => n.id === led.to));
    for (const word of Object.keys(led.colours || {})) assert.ok(all.find((n) => n.id === led.from).config.vars.includes(`"${word}"`));
  }
});
test("MQTT out and in are offered to each other until they share a topic, never in a circle", () => {
  const box = (id, type, topic, protocol) => ({ id, type, config: { topic, ...(protocol ? { protocol } : {}) } });
  const out = box("o", "mqtt-out", "a/alarm"), into = box("i", "mqtt-in", "a/door");
  const ids = (nodes, edges, n) => radioPairs(nodes, edges, n).map((p) => p.from.id + ">" + p.to.id);
  assert.deepEqual(ids([out, into], [], into), ["o>i"]);
  assert.deepEqual(ids([out, into], [], out), ["o>i"]);
  assert.deepEqual(ids([out, box("i", "mqtt-in", "a/alarm", "mqtt")], [], out), []);
  assert.deepEqual(ids([out, into], [{ from: "i", to: "x" }, { from: "x", to: "o" }], into), []);
  assert.deepEqual(ids([out, into], [], { id: "z", type: "debug", config: {} }), []);
});
test("the lessons are 1 to 8 without a gap, each with its number in its name", () => {
  const numbers = require("../examples/numbers.json");
  const lessons = Object.entries(numbers).filter(([k]) => k.startsWith("learn-")).sort((a, b) => a[1] - b[1]);
  assert.deepEqual(lessons.map((l) => l[1]), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const [k, no] of lessons) {
    const { flow, description } = require(`../examples/${k}.json`);
    assert.ok(flow.name.startsWith(`Lesson ${no} · `) && description.startsWith(`Lesson ${no} · `), k);
  }
});
test("Lessons 2, 3 and 4: from a part on the board to a part on the board", () => {
  const of = (k) => validate(structuredClone(require(`../examples/${k}.json`).flow));
  assert.deepEqual(of("learn-02-switch-and-led").nodes.map((n) => n.type), ["pin-in", "pin-out"]);
  const blink = of("learn-03-blink").nodes;
  assert.deepEqual(blink.map((n) => n.type), ["pin-in", "arduino", "pin-out"]);
  assert.deepEqual(run(blink[1], "1", "0"), ["1", "0"]);
  assert.deepEqual(of("learn-05-map-range").nodes.map((n) => n.type), ["inject", "pin-out"]); // the Inject becomes a potentiometer read with 8 bits (examples.js)
});
test("Lesson 6 is two boxes: what comes in by MQTT switches the lamp", () => {
  const { nodes, edges, parts } = validate(structuredClone(require("../examples/learn-08-mqtt-remote.json").flow));
  assert.deepEqual(nodes.map((n) => n.type), ["mqtt-in", "pin-out"]);
  assert.equal(edges.length, 1);
  assert.deepEqual(parts.map((p) => p.type), ["led"]);
});
test("Lesson 8 is the same four boxes on two boards: each lights the other's lamp", () => {
  const { splitChips } = require("../public/onechip");
  const [a, b] = splitChips(validate(structuredClone(require("../examples/learn-10-espnow-link.json").flow)));
  for (const [me, other] of [[a, b], [b, a]]) {
    assert.deepEqual(me.nodes.map((n) => n.type), ["inject", "mqtt-out", "mqtt-in", "pin-out"]);
    assert.equal(me.edges.length, 2);
    const topic = (p, type) => p.nodes.find((n) => n.type === type).config.topic;
    assert.equal(topic(me, "mqtt-out"), topic(other, "mqtt-in"));
    assert.notEqual(topic(me, "mqtt-out"), topic(me, "mqtt-in"));
  }
});
test("Lesson 5: the lamp needs both buttons", () => {
  const { nodes, parts } = validate(structuredClone(require("../examples/learn-11-logic.json").flow));
  assert.deepEqual(nodes.map((n) => n.type), ["pin-in", "pin-in", "logic", "pin-out"]);
  assert.ok(parts.filter((p) => p.type === "button").every((p) => p.config.pull === "pulldown")); // pressed = 1
  const { FlowRuntime } = require("../lib/runtime");
  const rt = new FlowRuntime(() => {});
  rt.start({ flow: structuredClone(require("../examples/learn-11-logic.json").flow), mode: "host", deviceId: "l11", broker: { url: "mqtt://simulated" } });
  try {
    const lamp = (pin, on) => (rt.setPin(pin, on), rt.status().pins[2] || 0);
    assert.deepEqual([lamp(14, 1), lamp(21, 1), lamp(14, 0), lamp(14, 1), lamp(21, 0)], [0, 1, 0, 1, 0]);
  } finally {
    rt.stop();
  }
});
test("Not too often: of five numbers a second, one a second gets through", () => {
  const n = make("slow", { s: 1 });
  const state = {}, passed = [];
  for (let k = 1; k <= 25; k++) if (types.throttle.host(String(k), n, { state, now: () => k * 200 }) !== undefined) passed.push(k);
  assert.deepEqual(passed, [1, 6, 11, 16, 21]);
});
test("an older saved copy of an example lacks boxes of the new one; a full copy with more does not", () => {
  const js = fs.readFileSync(path.join(__dirname, "../public/examples.js"), "utf8").replace(/\r\n/g, "\n");
  const lacks = new Function(`${/const exampleLacks = [\s\S]*?\n};/.exec(js)[0]}; return exampleLacks;`)();
  const { flow } = require("./fixtures/two-rows.json");
  const old = { nodes: flow.nodes.filter((n) => !["cool", "normalText", "doorTry", "doorSend"].includes(n.id)) };
  assert.deepEqual(lacks(old, flow).map((n) => n.id), ["cool", "normalText", "doorTry", "doorSend"]);
  assert.deepEqual(lacks({ nodes: [...flow.nodes, { id: "led" }] }, flow), []);
});
test("a field left empty or wrong is told, and nothing is added", () => {
  for (const [id, v] of [["when", { level: "" }], ["when", { level: "abc" }], ["range", { a: 5, b: 5 }], ["thermostat", { on: 20, off: 30 }], ["average", { n: 1 }], ["word", { word: " " }], ["field", { name: 'a"; bad' }], ["times", { n: 0 }]])
    assert.equal(typeof make(id, v), "string", id + JSON.stringify(v));
});
test("what stands behind a deleted box goes too, but not what still gets a value", () => {
  const { nodes, edges } = require("./fixtures/two-rows.json").flow;
  const gone = (id, stays = () => false) => [...alsoGone(nodes, edges, new Set([id]), stays)].sort();
  assert.deepEqual(gone("temp"), ["alarm", "alarmLog", "alarmText", "cool", "hot", "normalText", "temp"]); // the Door row stays
  assert.deepEqual(gone("doorText"), ["doorLog", "doorText"]);
  assert.deepEqual(gone("temp", (n) => n.id === "alarmText"), ["cool", "hot", "normalText", "temp"]);
  const two = [{ id: "a" }, { id: "b" }, { id: "both" }];
  assert.deepEqual([...alsoGone(two, [{ from: "a", to: "both" }, { from: "b", to: "both" }], new Set(["a"]), () => false)], ["a"]);
});
