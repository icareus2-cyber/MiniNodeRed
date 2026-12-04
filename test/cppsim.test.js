// C/C++ nodes in the PC simulation: the interpreter (lib/cppsim.js) and the runtime.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { CppNode, sharedScope, Unsupported } = require("../lib/cppsim");
const { FlowRuntime } = require("../lib/runtime");
const { types, withoutShared, sharedVariables } = require("../lib/nodes");
const { upgrade, wiring } = require("../lib/flow");

// What the code sends for one value.
function out(message, { vars = "", value = "", inputs = [], from = "", clock = Date.now, ...more } = {}) {
  const sent = [];
  const n = new CppNode({ code: { vars, message }, inputs, clock, send: (text) => sent.push(text), ...more });
  n.message(value, from);
  return sent;
}
const one = (expr, more) => out(`send(${expr});`, more)[0];

test("numbers behave as on the board", () => {
  for (const [expr, want] of Object.entries({
    "7 / 2": "3", "-7 / 2": "-3", "-7 % 3": "-1", "7 / 2.0": "3.50", "1 + 2 * 3 - 4": "3", "(1 + 2) * 3": "9",
    "2147483647 + 1": "-2147483648", "0u - 1": "4294967295", "(uint8_t)300": "44", "(int8_t)200": "-56", "(int)3.99": "3", "(int)-3.99": "-3",
    "65535 * 65537": "-1", "1 << 10": "1024", "-16 >> 2": "-4", "0xFF & 0x0F": "15", "0b101 | 2": "7", "6 ^ 3": "5", "~0": "-1", "!5": "0",
    "true ? 1 : 2.5": "1.00", "3 > 2 && 1 < 0": "0", "3 > 2 || 1 / 0": "1", "1.5f": "1.50", "0.1f + 0.2f, 3": "0.300", "10'000": "10000", "5000000000LL * 2": "10000000000",
    "map(512, 0, 1023, 0, 180)": "90", "constrain(15, 0, 10)": "10", "min(3, 2)": "2", "abs(-4)": "4", "sqrt(16)": "4.00", "pow(2, 10), 0": "1024",
    "isnan(NAN)": "1", "sizeof(int)": "4", "'A'": "A", "'A' + 1": "66", "(char)('A' + 1)": "B", "PI, 4": "3.1416", "bitRead(5, 2)": "1", "1 ? 2 : 3 ? 4 : 5": "2",
    "static_cast<int>(2.9)": "2",
  }))
    assert.equal(one(expr), want, expr);
});
test("String behaves as on the board", () => {
  for (const [expr, want] of Object.entries({
    'String("a") + 1 + 2.5 + \'c\'': "a12.50c", "String(21.456, 1)": "21.5", "String(255, HEX)": "ff", "String(true)": "1",
    "value.length()": "7", "value.substring(0, 2)": "21", "value.substring(3)": "5 °", "value.toInt()": "21", "value.toFloat()": "21.50",
    'value.indexOf("5")': "3", "value.indexOf('x')": "-1", "value[0]": "2", 'value.startsWith("21")': "1", 'value == "x"': "0",
    'String("°").length()': "2", 'String("abc") < String("abd")': "1", 'jsonQuote("a\\"b")': '"a\\"b"',
  }))
    assert.equal(one(expr, { value: "21.5 °" }), want, expr);
  assert.deepEqual(
    out('String s = "  Hello World "; s.trim(); s.toUpperCase(); s.replace("WORLD", "you"); s += \'!\'; s[0] = \'J\'; s.remove(1, 1); send(s); char b[16]; snprintf(b, sizeof(b), "%05.1f|%-3d|%x|%s", 3.14159, 7, 255, s.c_str()); send(b); send(b[1]);'),
    ["JLLO you!", "003.1|7  |ff|JL", "0"],
  );
});
test("statements, arrays, structs, enums, references and functions", () => {
  assert.deepEqual(
    out(
      `int total = 0;
for (int i = 0; i < 5; i++) { if (i == 1) continue; if (i == 4) break; total += list[i]; }
send(total);
for (auto x : list) total -= x;
send(total);
int k = 3;
while (k) k--;
do { k++; } while (k < 10);
switch (k) { case 1: send("one"); break; case 10: send("ten"); case 11: send("eleven"); break; default: send("other"); }
swap(list[0], list[1]);
send(String(list[0]) + "," + list[1]);
Point p = {1, 2}, q = p;
q.x = 9;
Point& r = p;
r.y *= 10;
send(String(p.x) + "," + p.y + "," + q.x + "," + p.tag);
send(state == Mode::RUN);
send(fact(5));
send(next()); send(next());
send(grid[1][2]);
send(sizeof(list) / sizeof(list[0]));
send(LIMIT_ * 2);
send(area(2.0)); send(area(2.0, 3.0));
int a = 5, b = a++ + ++a; send(b);`,
      {
        vars: `#define LIMIT_ (20 + 1)
int list[] = {1, 2, 3, 4, 5};
int grid[2][3] = {{1, 2, 3}, {4, 5, 6}};
struct Point { int x; int y = 7; String tag = "pt"; };
enum class Mode { STOP, RUN };
Mode state = Mode::RUN;
void swap(int& a, int& b) { int t = a; a = b; b = t; }
long fact(int n) { return n < 2 ? 1 : n * fact(n - 1); }
int next() { static int n = 10; return n++; }
float area(float a, float b = 1) { return a * b; }`,
      },
    ),
    ["8", "-7", "ten", "eleven", "2,1", "1,20,9,pt", "1", "120", "10", "11", "6", "5", "42", "2.00", "6.00", "12"],
  );
});
test("Json and the JSON helpers", () => {
  const value = '{"temp": 21.5, "room": "lab °\\n", "list": [1, {"a": true}]}';
  const get = (expr) => one(expr, { value });
  assert.equal(get('jsonNumber(value, "temp")'), "21.50");
  assert.equal(get('jsonText(value, "room")'), "lab °\n");
  assert.equal(get('jsonBool(value, "list[1].a")'), "1");
  assert.equal(get('jsonHas(value, "list[2]")'), "0");
  assert.equal(get('jsonNumber(value, "none", -1), 0'), "-1");
  assert.equal(
    out('int r[] = {1, 2}; String t[] = {"a", "b c"}; Json j; j.add("r", r).add("t", t); j.add("x", 21.5).add("y", 1.0 / 3, 2).add("on", 3 > 2).add("in", Json().add("n", 1)).addJson("raw", "[3]"); send(j);')[0],
    '{"r":[1,2],"t":["a","b c"],"x":21.5,"y":0.33,"on":true,"in":{"n":1},"raw":[3]}',
  );
});
test("code it cannot run is refused when it is read, with the place", () => {
  for (const [message, why] of Object.entries({
    "int* p = 0;": /on message, line 1: pointers/,
    "\nfoo(1);": /on message, line 2: foo\(\) \(not known in the simulation\)/,
    "send(bar);": /bar \(not known/,
    "std::vector<int> v;": /std \(not known/,
    "int x = 1": /“;” expected before the end/,
    "if (1) {": /missing }/,
    "auto f = [](int x) { return x; };": /\[ here/,
    "value.foo();": /\.foo\(\)/,
    "int a[100000];": /arrays of more than/,
    "#if 1\nsend(1);\n#endif": /#if/,
  }))
    assert.throws(() => out(message), (e) => e instanceof Error && why.test(e.message), message);
  assert.throws(() => out("send(1);", { vars: "struct S { String s[100]; }; S a[100];" }), /Strings in arrays/);
  assert.throws(() => out("(".repeat(3900)), /on message/);
  assert.ok(Unsupported);
});
test("running code is limited: endless loops, memory, nesting, wrong indexes", () => {
  const fails = (message, why, vars) => {
    const t = Date.now();
    assert.throws(() => out(message, { vars }), why, message);
    assert.ok(Date.now() - t < 3000, `${message}: ${Date.now() - t} ms`);
  };
  fails("\nfor (;;) {}", /on message, line 2: it does not end/);
  fails("while (true) ;", /does not end/);
  fails('String s = "x"; while (true) s += s;', /32 KB/);
  fails('String s; for (int i = 0; i < 32000; i++) s += "a"; s.replace("a", s);', /32 KB/);
  fails("f(1);", /variables, line 1: f\(\) calls itself/, "int f(int x) { return f(x + 1); }");
  fails("int a[3]; int i = 3; a[i] = 1;", /element 3 of an array with 3/);
  fails("int z = 0; send(5 / z);", /division by zero/);
  fails("for (;;) { int a[19000]; }", /array elements|does not end/);
  // Nothing of JavaScript is in reach.
  for (const x of ["constructor", "__proto__", "process", "require", "globalThis"]) fails(`send(${x});`, /not known/);
  fails("send(value.constructor);", /\.constructor/);
});
test("delay() moves the node's own time on; waiting with millis() ends", () => {
  let now = 5000;
  const sent = [];
  const n = new CppNode({
    code: { message: "unsigned long t = millis(); delay(500); send(millis() - t); while (millis() - t < 2000) ; send(1);" },
    clock: () => now,
    send: (text) => sent.push([text, n.rt.waited]),
  });
  const waited = n.message("");
  assert.deepEqual(sent[0], ["500", 500]);
  assert.ok(waited >= 1999 && waited <= 2001, String(waited));
});

// Every template and every example's code can be run, but for the camera code.
test("the templates and the examples run in the simulation", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
  const ctx = {};
  require("node:vm").runInNewContext(src + "\nthis.all = CODE_TEMPLATES; this.fill = fillCodeTemplate;", ctx);
  for (const t of ctx.all) {
    const sent = [];
    const n = new CppNode({ code: ctx.fill(t, null), send: (x) => sent.push(x), files: new Map() });
    n.setup();
    n.message("5");
    n.loop();
  }
  const cannot = [];
  let count = 0;
  for (const f of fs.readdirSync(path.join(__dirname, "../examples")).filter((f) => f.endsWith(".json"))) {
    const ex = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples", f)));
    if (!ex.flow?.nodes?.some((n) => n.type === "arduino")) continue;
    const flow = upgrade(structuredClone(ex.flow));
    const edges = wiring(flow);
    const wired = (id, a, b) => edges.filter((e) => e[a] === id).map((e) => flow.nodes.find((m) => m.id === e[b]).name);
    for (const n of flow.nodes.filter((m) => m.type === "arduino")) {
      count++;
      const ins = [...new Set(wired(n.id, "to", "from"))];
      try {
        const c = new CppNode({
          code: { ...n.config, vars: withoutShared(n.config.vars) },
          inputs: ins.map((name) => ({ name, type: "String" })),
          outputs: [...new Set(wired(n.id, "from", "to"))].filter((x) => !ins.includes(x)),
          shared: sharedScope(sharedVariables([n]).decls),
          nodered: flow.language === "nodered",
          send() {},
        });
        c.setup();
        for (const from of ["", ...ins]) c.message('{"seq":1,"t":2}', from);
        c.loop();
      } catch (e) {
        cannot.push(`${f} ${e.message}`);
      }
    }
  }
  assert.ok(count > 25, String(count));
  assert.deepEqual(cannot.filter((x) => !x.startsWith("freenove-s3-camera.json")), []);
  assert.equal(cannot.length, 2, cannot.join("\n"));
});

// ── In a running flow ──
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const node = (id, type, config = {}, name = id.toUpperCase()) => ({ id, type, label: name, name, x: 60, y: 60, config });
async function simulate(flow, act) {
  const events = [];
  const rt = new FlowRuntime((kind, message, extra) => events.push({ kind, message, ...extra }));
  rt.start({ flow: { name: "t", ...flow }, offline: true });
  try {
    await wait(20);
    await act(rt, events);
  } finally {
    rt.stop();
  }
  return events;
}
const debugged = (events) => events.filter((e) => e.kind === "debug").map((e) => String(e.payload));
test("a C/C++ node decides in the simulation, and writes outputs by name", async () => {
  const flow = {
    nodes: [
      node("a", "test-switch"), node("b", "test-switch"),
      node("c", "arduino", { vars: "int n = 0;", message: 'n++;\nif (from == "A") YES = A && B;\nelse NO = String(n) + (B ? " on" : " off");', loop: "", setup: "" }),
      node("yes", "debug"), node("no", "debug"),
    ],
    edges: [{ from: "a", to: "c" }, { from: "b", to: "c" }, { from: "c", to: "yes" }, { from: "c", to: "no" }],
  };
  const events = await simulate(flow, (rt) => ["b", "a"].forEach((id) => rt.inject(id, "1")));
  assert.deepEqual(debugged(events), ["1 on", "1"]);
  assert.ok(!events.some((e) => e.kind === "warning" || e.kind === "error"), JSON.stringify(events));
});
test("setup(), loop(), delay() and shared variables", async () => {
  const flow = {
    nodes: [
      node("c", "arduino", { vars: "shared int seen = 0;\nunsigned long last = 0;", setup: 'send("start");', message: "", loop: "if (millis() - last >= 40) { last = millis(); seen++; }" }),
      node("d", "arduino", { vars: "shared int seen = 0;", setup: "", message: "send(seen > 1); delay(300); send(\"later\");", loop: "" }),
      node("i", "inject", { payload: "1", interval: 0 }), node("out", "debug"),
    ],
    edges: [{ from: "c", to: "out" }, { from: "i", to: "d" }, { from: "d", to: "out" }],
  };
  await simulate(flow, async (rt, events) => {
    assert.deepEqual(debugged(events), ["start"]);
    await wait(200);
    rt.inject("i", "1");
    assert.deepEqual(debugged(events), ["start", "1"]);
    rt.inject("i", "1"); // waits until the first is done
    await wait(40);
    assert.deepEqual(debugged(events), ["start", "1"]);
    const want = ["start", "1", "later", "1", "later"];
    for (let t = 0; t < 60 && debugged(events).length < want.length; t++) await wait(50); // (a busy PC is slower)
    assert.deepEqual(debugged(events), want);
  });
});
test("loop() that sends the same all the time does not flood the browser", async () => {
  const flow = { nodes: [node("c", "arduino", { vars: "", setup: "", message: "", loop: "send(1);" }), node("out", "debug")], edges: [{ from: "c", to: "out" }] };
  await simulate(flow, async (rt, events) => {
    await wait(600);
    const n = debugged(events).length;
    assert.ok(n >= 2 && n <= 4, String(n));
  });
});
test("an error stops that node only; other code passes values through", async () => {
  const code = (message) => ({ vars: "", setup: "", message, loop: "" });
  const flow = {
    nodes: [
      node("i", "inject", { payload: "0", interval: 0 }), node("bad", "arduino", code("send(1 / value.toInt());")), node("ok", "arduino", code("send(7);")),
      node("ptr", "arduino", code("int* p = 0; send(1);")), node("out", "debug"),
    ],
    edges: [
      { from: "i", to: "bad" }, { from: "i", to: "ok" }, { from: "i", to: "ptr" }, { from: "bad", to: "out" }, { from: "ok", to: "out" }, { from: "ptr", to: "out" },
    ],
  };
  const events = await simulate(flow, (rt) => ["i", "i"].forEach((id) => rt.inject(id, "0")));
  assert.deepEqual(debugged(events), ["7", "0", "7", "0"]);
  const errors = events.filter((e) => e.kind === "error").map((e) => e.message);
  assert.equal(errors.filter((e) => /^BAD: on message, line 1: division by zero/.test(e)).length, 1, errors.join("\n"));
  assert.ok(events.some((e) => e.kind === "warning" && /^PTR: .*pointers.*pass through/.test(e.message)));
});
test("Node-RED language: msg, sendMsg() and the fields travel on", async () => {
  const flow = {
    language: "nodered",
    nodes: [
      node("i", "inject", { payload: "31", interval: 0 }),
      node("c", "arduino", { vars: "", setup: "", loop: "", message: 'send(value.toInt() > 30 ? "hot" : "ok"); sendMsg(Json().add("payload", jsonText(msg, "topic")).add("topic", "x"));' }),
      node("out", "debug"),
    ],
    edges: [{ from: "i", to: "c" }, { from: "c", to: "out" }],
  };
  flow.nodes[0].msg = '{"topic":"T1"}';
  const events = await simulate(flow, (rt) => rt.inject("i", "31"));
  assert.deepEqual(events.filter((e) => e.kind === "trace" && e.message === "c").map((e) => e.payload), ["hot", "T1"]);
  assert.ok(types.arduino);
});
test("inputs have the type of their node", () => {
  for (const [type, text, expr, want] of [["int", "7", "X / 2 + 1", "4"], ["double", "7", "X / 2", "3.50"], ["bool", "on", "X && true", "1"], ["String", "7", 'X + "a"', "7a"]])
    assert.equal(one(expr, { inputs: [{ name: "X", type }], from: "X", value: text }), want, type);
});
