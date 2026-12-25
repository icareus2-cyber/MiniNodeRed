// The ready-made functions of C/C++ nodes (lib/codelib.js), as the PC simulator runs them.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { GROUPS, prepare } = require("../lib/codelib");
const { CppNode } = require("../lib/cppsim");
const { build } = require("../lib/flow");
const { catalog } = require("../lib/nodes");

// A node with this code, a clock of its own, and what it sent.
function run(code, outputs = []) {
  const t = { now: 1000, out: [] };
  t.node = new CppNode({ code, outputs, clock: () => t.now, began: 1000, send: (x) => t.out.push(x) });
  t.loop = (ms) => ((t.now += ms), t.node.loop());
  t.got = () => t.out.splice(0);
  return t;
}
const names = GROUPS.flatMap((g) => Object.keys(g.names).map((n) => /^\w+/.exec(n)[0]));

test("a node gets only the functions it uses, and no code of its own changes lines", () => {
  assert.equal(prepare({ message: "send(value);" }).library, "");
  assert.equal(prepare({ message: '// every(1000)\nsend("every(5)");' }).library, "", "comments and texts do not count");
  const p = prepare({ vars: "int n = 0;", loop: "if (every(1000)) n++;\nif (every(50)) send(n);" });
  assert.deepEqual(p.groups, ["time"]);
  assert.equal(p.loop, "if (mfEvery(0, 1000)) n++;\nif (mfEvery(1, 50)) send(n);");
  assert.match(p.library, /mfEveryAt\[2\]/);
  assert.equal(new Set(names).size, names.length);
});

test("names that the node declares itself win", () => {
  for (const vars of [
    "unsigned long checksum(const String& s) { return 5; }",
    "#define checksum(x) 5",
    "int a = 1, checksum = 5;",
    "const int checksum[] = {5};",
  ])
    assert.equal(prepare({ vars, message: "send(checksum(value));" }).library, "", vars);
  // Using one in the variables is not declaring it.
  for (const vars of [
    'void f(String x) { if (checksum(x) > 3) startTimer("a", 1); }',
    "bool f(String x) { return checksum(x) == 3; }",
    "unsigned long f(String x) { unsigned long s = checksum(x); return s; }",
  ])
    assert.ok(prepare({ vars }).library.includes("checksum("), vars);
  const t = run({ vars: "bool every(int n) { return n > 3; }", message: "send(every(value.toInt()) ? 1 : 0);" });
  t.node.message("5");
  assert.deepEqual(t.got(), ["1"]);
});

test("every(ms): each place keeps its own time", () => {
  const t = run({ loop: 'if (every(100)) send("a");\nif (every(250)) send("b");' });
  for (let k = 0; k < 50; k++) t.loop(10);
  const got = t.got();
  assert.equal(got.filter((x) => x === "a").length, 5);
  assert.equal(got.filter((x) => x === "b").length, 2);
});

test("timers by name: once, started again, stopped", () => {
  const t = run({
    message: 'if (value == "go") startTimer("lamp", 80);\nif (value == "stop") stopTimer("lamp");',
    loop: 'if (timerDone("lamp")) send("off");\nif (timerDone("never")) send("?");',
  });
  t.loop(500);
  assert.deepEqual(t.got(), []);
  t.node.message("go");
  t.loop(70);
  t.node.message("go"); // from the beginning
  t.loop(70);
  assert.deepEqual(t.got(), []);
  t.loop(20);
  t.loop(500);
  assert.deepEqual(t.got(), ["off"]);
  t.node.message("go");
  t.node.message("stop");
  t.loop(500);
  assert.deepEqual(t.got(), []);
});

test("ping: round trip, lost, twice the same, silence", () => {
  const t = run({
    message: 'if (value == "ping") send(pingNext());\nelse if (pingBack(value)) send(pingResult());',
    loop: 'if (pingSilent(3000)) send("silent");',
  });
  const next = () => (t.node.message("ping"), t.got()[0]);
  t.loop(9000);
  assert.deepEqual(t.got(), [], "nothing sent yet: nothing to wait for");
  const one = next();
  assert.deepEqual(JSON.parse(one), { seq: 1, t: 9000 });
  t.loop(40);
  t.node.message(one);
  t.node.message(one);
  t.node.message("hello");
  assert.deepEqual(t.got().map(JSON.parse), [{ seq: 1, rtt_ms: 40, received: 1, lost: 0 }]);
  next();
  t.loop(3100);
  t.loop(3100);
  assert.deepEqual(t.got(), ["silent"], "said once");
  const three = next();
  t.loop(5);
  t.node.message(three);
  assert.deepEqual(t.got().map(JSON.parse), [{ seq: 3, rtt_ms: 5, received: 2, lost: 1 }]);
  // A node that only hears them: 5 s after the start at the earliest.
  const hears = run({ message: "pingBack(value);", loop: 'if (pingSilent(3000)) send("silent");' });
  hears.loop(4900);
  assert.deepEqual(hears.got(), []);
  hears.loop(200);
  hears.loop(200);
  assert.deepEqual(hears.got(), ["silent"]);
});

test("the firmware has them before the node's own code, in its namespace", () => {
  const code = (id, loop) => ({ id, type: "arduino", name: id.toUpperCase(), label: id, config: { vars: "int own = 0;", setup: "", message: "", loop, error: "" } });
  const flow = { name: "t", nodes: [code("a", "if (every(1000)) send(1);"), code("b", "if (every(20)) send(2);"), code("c", "send(3);")], edges: [] };
  const { source } = build(flow, { board: "esp32", ssid: "n", host: "broker.local" });
  assert.equal(source.split("bool mfEvery(int place").length, 3, "one for each node that uses it");
  assert.ok(source.indexOf("bool mfEvery(") < source.indexOf("int own = 0;"));
  assert.match(source, /if \(mfEvery\(0, 1000\)\) send\(1\);/);
});

test("the IDE lists every function with its help", () => {
  const groups = catalog().arduino.functions;
  assert.deepEqual(groups.map((g) => g.id), GROUPS.map((g) => g.id));
  for (const g of GROUPS)
    for (const [name, help] of Object.entries(g.names)) {
      const id = /^\w+/.exec(name)[0];
      assert.match(g.code({ places: 1, all: "" }) + (id === "every" ? "every" : ""), new RegExp(`\\b${id}\\b`), id);
      assert.ok(help.length > 5, id);
    }
});
