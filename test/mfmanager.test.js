// Microflow Manager on this PC (lib/mfmanager.js): finding its build, installing, removing.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// The programs folder and Start menu in a temporary place (read when the module loads).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mf-mfm-"));
process.env.LOCALAPPDATA = path.join(tmp, "local");
process.env.APPDATA = path.join(tmp, "roaming");
delete require.cache[require.resolve("../lib/mfmanager")];
const mfm = require("../lib/mfmanager");

// A fake remote-installer folder with a build.
function folder(bytes = "MZ build 1") {
  const dir = path.join(fs.mkdtempSync(path.join(tmp, "ri-")), "remote-installer");
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "dist", "MicroflowManager.exe"), bytes);
  fs.writeFileSync(path.join(dir, "dist", "RemoteInstaller.exe"), "MZ");
  fs.writeFileSync(path.join(dir, "app.py"), "");
  return dir;
}
// Fakes: the process list (PowerShell's JSON) and the shortcut maker.
function fakes(procs = []) {
  const calls = [];
  const run = (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    if (/CreateShortcut/.test(args.join(" "))) {
      fs.mkdirSync(path.dirname(opts.env.MF_LNK), { recursive: true });
      fs.writeFileSync(opts.env.MF_LNK, opts.env.MF_EXE);
      return cb(null, "", "");
    }
    cb(null, JSON.stringify(procs));
  };
  return { run, calls };
}

test("its build is found beside Remote Installer's program, the exe or app.py", () => {
  const dir = folder();
  const build = path.join(dir, "dist", "MicroflowManager.exe");
  assert.equal(mfm.sources({ path: path.join(dir, "dist", "RemoteInstaller.exe"), kind: "exe" })[0], build);
  assert.equal(mfm.sources({ path: path.join(dir, "app.py"), kind: "py" })[0], build);
  const s = mfm.source({ path: path.join(dir, "app.py"), kind: "py" });
  assert.equal(s.path, build);
  assert.equal(s.size, 10);
  assert.match(s.hash, /^[0-9a-f]{12}$/);
});

test("install copies it with a Start menu shortcut, offers an update for a new build, and uninstalls", { skip: process.platform !== "win32" }, async () => {
  const dir = folder();
  const prog = { path: path.join(dir, "app.py"), kind: "py" };
  const f = fakes();
  let s = await mfm.state(prog, f);
  assert.equal(s.installed, null);
  assert.equal(s.update, false);
  const to = await mfm.install(prog, f);
  assert.equal(to, path.join(process.env.LOCALAPPDATA, "Programs", "Microflow Manager", "MicroflowManager.exe"));
  assert.equal(fs.readFileSync(to, "utf8"), "MZ build 1");
  s = await mfm.state(prog, f);
  assert.equal(s.shortcut, true);
  assert.equal(s.update, false, "the same build");
  // A new build: Update.
  fs.writeFileSync(path.join(dir, "dist", "MicroflowManager.exe"), "MZ build 2!");
  s = await mfm.state(prog, f);
  assert.equal(s.update, true);
  await mfm.install(prog, f);
  assert.equal(fs.readFileSync(to, "utf8"), "MZ build 2!");
  assert.equal((await mfm.state(prog, f)).update, false);
  // While it runs, it is not replaced or removed.
  const busy = fakes([{ ProcessId: 7, ParentProcessId: 1, Name: "MicroflowManager.exe", CommandLine: "" }, { ProcessId: 8, ParentProcessId: 7, Name: "MicroflowManager.exe", CommandLine: "" }]);
  assert.deepEqual(await mfm.running(busy), [{ pid: 7, name: "MicroflowManager.exe" }]);
  await assert.rejects(mfm.install(prog, busy), /close it first/);
  await assert.rejects(mfm.remove(busy), /close it first/);
  await mfm.remove(f);
  s = await mfm.state(prog, f);
  assert.equal(s.installed, null);
  assert.equal(s.shortcut, false);
  assert.ok(s.source, "the build stays");
});

test("install without a build says where it looked", { skip: process.platform !== "win32" }, async () => {
  const empty = fs.mkdtempSync(path.join(tmp, "none-"));
  const prog = { path: path.join(empty, "RemoteInstaller.exe"), kind: "exe" };
  const src = mfm.source(prog);
  if (src.path) return; // this PC has a real build in a default place
  await assert.rejects(mfm.install(prog, fakes()), /was not found.*build\.ps1/s);
});
