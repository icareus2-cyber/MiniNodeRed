// The syntax check when a C/C++ node's code is closed (public/codecheck.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { upgrade } = require("../lib/flow");

const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");
const app = read("app.js");
// The page's own syntax check, for a node without wires.
const page = app.slice(app.indexOf("function codeMask(text)"), app.indexOf("function codePage(n)"));
const api = async (url, body) => {
  assert.equal(url, "validate");
  try {
    return upgrade(body);
  } catch (e) {
    throw Error(`${e.message} (POST /api/validate, HTTP 400)`); // as public/api.js
  }
};
const load = (call = api) =>
  new Function(
    "loopProblems", "boards", "$", "api", "codeWires", "codeOutputUsage", "codeInputUsage", "document", "nodePopup", "codePageText",
    `const CODE_FUNCS = { setup: "setup", loop: "loop", onMessage: "message" };
    ${page}; ${read("codecheck.js")}; return { codeProblems, compilerErrors, keepCodeDraft, codeDraft };`,
  )(
    require("../public/loopcheck").loopProblems, [{ id: "b", family: "esp8266" }], () => ({ value: "b" }), call, () => ({ ins: [], outs: [] }), () => [], () => [],
    { addEventListener() {}, querySelector: () => null }, null,
    (n) => `${n.config.vars}${String.fromCharCode(10)}${program(n.config.loop)}`,
  );
const node = (loop = "") => ({ id: "c", type: "arduino", label: "Calc", config: { vars: "", setup: "", message: "", loop } });
const program = (loop) => `void setup()\n{\n}\nvoid loop()\n{\n${loop}\n}`;

test("closing: syntax problems come with their line, right code has none", async () => {
  const { codeProblems } = load();
  assert.deepEqual(await codeProblems(node("send(1);"), program("send(1);")), []);
  assert.deepEqual(await codeProblems(node("int a = 1"), program("int a = 1")), [
    "line 6: missing ; at the end  →  int a = 1",
  ]);
});

test("closing: what the server refuses is told too, a server out of reach is not", async () => {
  const code = "digitalWrite(2, HIGH);";
  const [problem] = await load().codeProblems(node(code), program(code));
  assert.match(problem, /^Calc, loop, line 1: digitalWrite accesses hardware/);
  assert.doesNotMatch(problem, /HTTP/);
  const offline = load(async () => { throw Error("Cannot reach the server for POST /api/validate."); });
  assert.deepEqual(await offline.codeProblems(node(code), program(code)), []);
});

test("⚙ Check with compiler: errors go to their node, with the line of the code page", () => {
  const { compilerErrors } = load();
  const n = { ...node("a = b;"), config: { vars: "int a = 1;\nfoo x;", setup: "", message: "", loop: "a = b;" } };
  const other = { ...node(), id: "d", name: "CODE2", config: { vars: "", setup: "c = z;", message: "", loop: "" } };
  const output = [
    "mfcheck_0: variables:2:1: error: 'foo' does not name a type",
    "\x1b[31mmfcheck_0: loop:1:5: error: 'b' was not declared in this scope\x1b[0m",
    "mfcheck_0: loop:1:5: warning: not an error",
    "Compiler errors:",
    "mfcheck_0: loop:1:5: error: 'b' was not declared in this scope",
    "mfcheck_1: setup:1:5: error: 'z' was not declared in this scope (POST /api/compile, HTTP 400)",
  ].join("\n");
  // The page as it is shown: int a, foo x, void setup() { }, void loop() { a = b; }
  assert.deepEqual(compilerErrors(output, n, [n, other]), {
    problems: [
      "line 2: 'foo' does not name a type  →  foo x;",
      "line 8: 'b' was not declared in this scope  →  a = b;",
    ],
    others: ["Calc (CODE2), setup, line 1: 'z' was not declared in this scope  →  c = z;"],
  });
});

test("a page with a missing bracket is kept until it is right or the code changes elsewhere", () => {
  const { keepCodeDraft, codeDraft } = load();
  const n = node("send(1);");
  keepCodeDraft(n, "void loop() {", false);
  assert.equal(codeDraft(n), "void loop() {");
  n.config.loop = "send(2);"; // e.g. a template was chosen
  assert.equal(codeDraft(n), null);
  keepCodeDraft(n, "void loop() {", false);
  keepCodeDraft(n, "void loop() {}", true);
  assert.equal(codeDraft(n), null);
});
