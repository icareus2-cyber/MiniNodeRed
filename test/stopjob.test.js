// ■ Stop of an upload or compile: lib/stopjob.js (the server's part) and the browser's upload
// (public/stopupload.js, webflash.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { StopJob, spawnOptions, dropFresh, KEPT } = require("../lib/stopjob");

test("a stopped job ends its program and what that started; later steps do not run", async () => {
  const job = new StopJob("compile", "0123456789abcdef");
  job.check();
  // A program with a child, as Arduino CLI and its compiler.
  const code = 'const c=require("node:child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"]);console.log(c.pid);setInterval(()=>{},1000)';
  const p = spawn(process.execPath, ["-e", code], { ...spawnOptions, windowsHide: true });
  job.own(p);
  const child = Number(await new Promise((r) => p.stdout.once("data", (d) => r(String(d)))));
  const closed = new Promise((r) => p.once("exit", r));
  job.stop();
  await closed;
  await new Promise((r) => setTimeout(r, 300));
  let alive = true;
  try {
    process.kill(child, 0);
    // (Ended, but not yet collected by the system: a "zombie".)
    if (process.platform === "linux") alive = !/\) Z /.test(fs.readFileSync(`/proc/${child}/stat`, "utf8"));
  } catch {
    alive = false;
  }
  assert.equal(alive, false);
  assert.throws(() => job.check(), (e) => e.stage === "stopped" && e.message === KEPT);
  assert.equal(new StopJob("compile", "x").id, null); // no proper id: nobody can stop it
});
test("half-written object files of a stopped compile are removed, older ones stay", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mfstop-"));
  fs.mkdirSync(path.join(dir, "core"));
  for (const f of ["core/new.o", "core/old.o", "sketch.ino.cpp"]) fs.writeFileSync(path.join(dir, f), "x");
  fs.utimesSync(path.join(dir, "core/old.o"), new Date(0), new Date(0));
  assert.equal(dropFresh(dir), 1);
  assert.deepEqual(fs.readdirSync(path.join(dir, "core")), ["old.o"]);
  assert.ok(fs.existsSync(path.join(dir, "sketch.ino.cpp")));
  fs.rmSync(dir, { recursive: true });
});
test("in the browser: at once before writing; while writing the second click stops", async () => {
  const calls = [];
  global.api = async (u, b) => (calls.push([u, b.job]), { ok: true });
  const { newStopJob, stopButton, wasStopped, UPLOAD_KEPT, UPLOAD_HALF } = require("../public/stopupload.js");
  const doc = { createElement: () => ({}) };
  const a = newStopJob();
  const never = a.race(new Promise(() => {}));
  const b = stopButton(a, doc);
  assert.equal(b.textContent, "■ Stop");
  b.onclick();
  await assert.rejects(never, (e) => wasStopped(e) && e.message === UPLOAD_KEPT);
  assert.deepEqual(calls, [["build/stop", a.id]]);
  assert.equal(b.disabled, true);
  const w = newStopJob();
  w.server = false;
  const wb = stopButton(w, doc);
  w.set("write");
  wb.onclick();
  w.check(); // still going on
  assert.match(wb.textContent, /needs a new upload/);
  wb.onclick();
  assert.throws(() => w.check(), (e) => wasStopped(e) && e.message === UPLOAD_HALF);
  assert.equal(calls.length, 1); // the server has nothing left to stop
  w.set("after");
  assert.equal(wb.hidden, true);
  delete global.api;
});
