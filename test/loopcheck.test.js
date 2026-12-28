// Loops that hang the program are told (public/loopcheck.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loopProblems } = require("../public/loopcheck");
const { codeOnly } = require("../lib/nodes");
const texts = (code, o) => loopProblems(code, o).map((p) => p.text);
const one = (code, want, o) => {
  const t = texts(code, o);
  assert.equal(t.length, 1, code + " → " + t.join(" | "));
  assert.match(t[0], want, code);
};

test("loops that never end", () => {
  for (const c of ["while (true) {}", "while (1) send(1);", "for (;;) { x++; }", "do { x++; } while (true);"]) one(c, /never ends: the whole board hangs/);
  one("while (true) { send(1); delay(500); }", /never handled/, { waits: true });
  one("while (true) { send(1); delay(500); }", /whole board hangs/);
});
test("waiting for something that cannot change meanwhile", () => {
  one("while (BTN1 == 0) ;", /changes BTN1.*An input gets its next value only after/, { inputs: ["BTN1"] });
  one("while (n < 5) { send(n); }", /changes n, so once it begins/);
  one("do { send(1); } while (go);", /changes go/);
  one("while (ready == false) { delay(10); }", /changes ready/, { waits: true });
  assert.deepEqual(texts("while (ready == false) { delay(10); }", { waits: true, shared: ["ready"] }), []); // another box may
});
test("counting the wrong way, or past what fits", () => {
  one("for (int i = 0; i < 10; i--) send(i);", /wrong way.*i\+\+/);
  one("for (int i = 10; i > 0; i++) send(i);", /wrong way.*i--/);
  one("for (byte i = 0; i < 300; i++) send(i);", /byte goes no further than 255/);
});
test("waiting with millis() keeps the board busy", () => {
  one("while (millis() - t < 2000) ;", /keeps the board busy.*startTimer/);
  assert.deepEqual(texts("while (millis() - t < 2000) { delay(5); }", { waits: true }), []);
});
test("ordinary loops are left alone", () => {
  for (const c of [
    "for (int i = 0; i < 10; i++) send(i);",
    "for (int i = 9; i >= 0; i--) send(i);",
    "while (n < 5) { n++; }",
    "while (true) { if (x) break; x = next; }",
    "while (rest.indexOf(',') >= 0) { rest = rest.substring(1); }",
    "while (s.length() > 3) s.remove(0, 1);",
    "do { n -= 2; } while (n > 0);",
    "while (more) { step(); }",
    "while (at < count && names[at] != from) at++;",
    "for (auto x : list) send(x);",
    "while (a[k] > 0) a[k]--;",
    "for (int i = 0, j = 9; i < j; i++, j--) send(i);",
    "while (n--) send(1);",
    "while (x) if (y) { send(1); } else break;",
  ]) assert.deepEqual(texts(c), [], c);
});
test("no example and no ready template is said to hang", () => {
  const dir = path.join(__dirname, "../examples");
  const said = [];
  for (const f of fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".json"))) {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, String(f)), "utf8"));
    for (const n of (doc.flow || doc).nodes || [])
      if (n.type === "arduino")
        for (const k of ["vars", "setup", "loop", "message", "error"])
          for (const p of loopProblems(codeOnly(n.config?.[k] || ""), { waits: true })) said.push(`${f} ${n.label} ${k}: ${p.text}`);
  }
  const source = fs.readFileSync(path.join(__dirname, "../public/codetemplates.js"), "utf8");
  const T = new Function("codeWires", "varTypeOf", `${source}; return CODE_TEMPLATES;`)(() => ({ ins: [], outs: [] }), () => "double");
  for (const t of T) for (const k of ["vars", "setup", "loop", "message", "error"]) for (const p of loopProblems(codeOnly(t[k] || ""), { waits: true })) said.push(`${t.key} ${k}: ${p.text}`);
  assert.deepEqual(said, []);
});
