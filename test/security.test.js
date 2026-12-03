// Security: host names, simulated pages, the login lock and what C/C++ code may do to
// the PC that compiles it (lib/auth.js, lib/simpage.js, lib/codesafe.js).
process.env.DB_PATH = ":memory:";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { app, store, stop } = require("../server");
const { unsafe } = require("../lib/codesafe");
const { validate } = require("../lib/flow");

const serve = async (work) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = server.address().port;
  // http.request: fetch() cannot set Host.
  const ask = (method, path, { headers = {}, body } = {}) =>
    new Promise((ok, fail) => {
      const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const req = http.request({ host: "127.0.0.1", port, method, path, headers: { ...(data !== undefined && { "Content-Type": "application/json" }), ...headers } }, (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => ok({ status: res.statusCode, text, headers: res.headers }));
      });
      req.on("error", fail);
      req.end(data);
    });
  try {
    await work(ask, port);
  } finally {
    stop();
    await new Promise((r) => server.close(r));
  }
};

test("a website's name pointed at this PC is refused; local names are answered", () =>
  serve(async (ask, port) => {
    const evil = `evil.example:${port}`;
    for (const headers of [{ Host: evil, Origin: `http://${evil}` }, { Host: evil }])
      assert.equal((await ask("GET", "/api/settings", { headers })).status, 403);
    // Pretending to be a proxy does not help: without accounts a proxied request is refused.
    assert.equal((await ask("GET", "/api/settings", { headers: { Host: evil, "X-Forwarded-For": "1.2.3.4" } })).status, 503);
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, "[::1]:3500"])
      assert.equal((await ask("GET", "/api/settings", { headers: { Host: host } })).status, 200, host);
    process.env.MICROFLOW_HOSTS = "lab-pc, other";
    assert.equal((await ask("GET", "/api/settings", { headers: { Host: "lab-pc:3500" } })).status, 200);
    delete process.env.MICROFLOW_HOSTS;
  }));

test("simulated pages run apart from the IDE and reach only the simulated board", () =>
  serve(async (ask) => {
    const example = require("../examples/web-and-terminal.json");
    const started = await ask("POST", "/api/runtime/start", { body: { flow: example.flow, offline: true } });
    assert.equal(started.status, 200, started.text);
    const first = await ask("GET", "/sim/");
    assert.equal(first.status, 302);
    const base = first.headers.location;
    assert.match(base, /^\/sim\/~[A-Za-z0-9_-]{20,}\/$/);
    const page = await ask("GET", base);
    assert.equal(page.status, 200);
    const csp = page.headers["content-security-policy"];
    assert.match(csp, /^sandbox .*allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin/);
    const headers = { Origin: "null" };
    // Its own board API, also with a JSON body (preflight first).
    assert.equal((await ask("OPTIONS", base + "api/led", { headers })).status, 204);
    const posted = await ask("POST", base + "api/led", { headers, body: "1" });
    assert.equal(posted.status, 200);
    assert.equal(posted.headers["access-control-allow-origin"], "null");
    // Not Microflow's API, and not /sim without the secret address.
    assert.equal((await ask("GET", "/api/settings", { headers })).status, 403);
    assert.equal((await ask("GET", "/sim/api", { headers })).status, 403);
    assert.notEqual((await ask("GET", base + "../../api/settings", { headers })).status, 200);
    assert.notEqual((await ask("GET", "/sim/~wrong/api")).status, 200);
  }));

const node = (code) => ({ name: "t", nodes: [{ id: "c", type: "arduino", label: "C", config: { vars: "", setup: "", message: "", loop: "", ...code } }], edges: [] });
test("C/C++ code that could read files of the compiling PC is refused", () => {
  const bs = "\\";
  for (const vars of [
    '#include "x.h"', '%:include "C:/x"', '#include_next "C:/x"', `#${bs}\ninclude "C:/x"`, `#${bs} \n include "C:/x"`,
    '#embed "C:/x"', '/* a */ # /* b */ include "C:/x"', '#pragma GCC dependency "C:/x"', "#if __has_include(<x>)\n#endif",
    "#define J(a,b) a##b", "#define J(a,b) a%:%:b", "asm(\"\");", "__asm(\"\");", "int a __attribute__((section(\"x\")));", "[[gnu::section(\"x\")]] int a;",
    // Places where a simple reader loses track of what is code.
    'const char* s = R"(")"; asm("");', "int a = 1'0; asm(\"\"); // '", `// note ${bs}\n/*\nasm("");\n/* */`, `const char* s = "a${bs}\nb"; asm("");`,
    "/* not closed", 'const char* s = "open', 'const char* s = R"(open', '??=include "x"', `const char* s = R"(a)${bs}\n"; b)"; asm(""); //"`,
  ]) {
    assert.ok(unsafe(vars), vars);
    assert.throws(() => validate(node({ vars })), undefined, vars);
  }
  assert.throws(() => validate(node({ setup: '*/ asm(""); /*' })));
});
test("ordinary C/C++ code passes", () => {
  const bs = "\\";
  for (const vars of [
    "#define MAX 10\n#if MAX > 5\nint a = 1'000;\n#else\nint a;\n#endif", `#define TWO(x) ${bs}\n  ((x) * 2)`, "#pragma once",
    'String s = "#include <x> asm // \\" /*";', "char q = '\"'; char b = '\\\\'; // it's #include", 'const char* p = R"html(<a href="x">)html";',
    "float f = 1.5e-3f; int h = 0xFF; /* asm, ## */", "shared bool ready = false;", 'const char* u = u8"é";',
  ]) {
    assert.equal(unsafe(vars), "", vars);
    validate(node({ vars }));
  }
});

// Last: from here on the server has an account.
test("the login lock counts by the proxy's address, and a bad cookie locks nobody out", () =>
  serve(async (ask) => {
    store.createUser({ name: "boss", password: "Correct-horse-9", admin: true });
    const tries = async (forwarded) => {
      const out = [];
      for (let i = 0; i < 7; i++)
        out.push((await ask("POST", "/api/auth/login", { headers: { "X-Forwarded-For": forwarded(i) }, body: { name: "boss", password: `wrong${i}` } })).status);
      return out;
    };
    // The visitor makes up the first part; the proxy adds the last.
    assert.deepEqual(await tries((i) => `10.0.0.${i}, 9.9.9.9`), [401, 401, 401, 401, 401, 429, 429]);
    // Someone else is not locked out by it.
    const ok = await ask("POST", "/api/auth/login", { headers: { "X-Forwarded-For": "8.8.8.8" }, body: { name: "boss", password: "Correct-horse-9" } });
    assert.equal(ok.status, 200);
    const cookie = ok.headers["set-cookie"][0].split(";")[0];
    const me = await ask("GET", "/api/auth/me", { headers: { Cookie: `other=%zz; ${cookie}` } });
    assert.equal(JSON.parse(me.text).user.name, "boss");
  }));
