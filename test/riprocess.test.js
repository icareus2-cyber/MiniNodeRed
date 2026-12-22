// Remote Installer on this PC (lib/remoteinstaller.js): its path, opening and closing.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const ri = require("../lib/remoteinstaller");

const EXE = process.platform === "win32" ? "RemoteInstaller.exe" : "RemoteInstaller-linux-x86_64"; // this system's build

// A fake remote-installer folder: the program in dist, app.py and luckfox_ui.py.
function folder({ exe = true, py = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mf-ri-"));
  const dir = path.join(root, "remote-installer");
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  if (exe) fs.writeFileSync(path.join(dir, "dist", EXE), "MZ");
  if (py) {
    fs.writeFileSync(path.join(dir, "app.py"), "");
    fs.writeFileSync(path.join(dir, "luckfox_ui.py"), "");
  }
  return dir;
}

test("a path must be Remote Installer itself: the exe, its app.py, or its folder", () => {
  const dir = folder();
  assert.deepEqual(ri.checkPath(path.join(dir, "dist", EXE)), { path: path.join(dir, "dist", EXE), kind: "exe" });
  assert.equal(ri.checkPath(`"${path.join(dir, "app.py")}"`).kind, "py", "quotes from Copy as path are fine");
  assert.equal(ri.checkPath(dir).path, path.join(dir, "dist", EXE), "a folder: its exe");
  assert.equal(ri.checkPath(folder({ exe: false })).kind, "py", "a folder without the exe: app.py");
  assert.throws(() => ri.checkPath(""), /Enter the path/);
  assert.throws(() => ri.checkPath("dist\\RemoteInstaller.exe"), /full path/);
  assert.throws(() => ri.checkPath(path.join(dir, "missing.exe")), /Not found/);
  // Anything else is refused, so a saved path can never start another program.
  const other = path.join(dir, "notepad.exe");
  fs.writeFileSync(other, "MZ");
  assert.throws(() => ri.checkPath(other), /is not Remote Installer/);
  const lone = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mf-py-")), "app.py");
  fs.writeFileSync(lone, "");
  assert.throws(() => ri.checkPath(lone), /is not Remote Installer/, "an app.py without luckfox_ui.py");
});

test("find: the saved path when it works, else a default place, else what was tried", () => {
  const dir = folder();
  const saved = path.join(dir, "app.py");
  const r = ri.find(saved);
  assert.equal(r.path, saved);
  assert.equal(r.saved, true);
  const gone = path.join(dir, "gone", "RemoteInstaller.exe");
  const r2 = ri.find(gone);
  assert.ok(r2.tried.includes(gone));
  if (!r2.path) assert.ok(r2.tried.length > 1, "the default places were tried too");
  else assert.equal(r2.saved, false);
});

test("running copies: the exe's starter only, and app.py by its command line", () => {
  const list = [
    { pid: 10, parent: 1, name: "RemoteInstaller.exe", cmd: "RemoteInstaller.exe" },
    { pid: 11, parent: 10, name: "RemoteInstaller.exe", cmd: "RemoteInstaller.exe" }, // the one-file exe's program
    { pid: 20, parent: 1, name: "pythonw.exe", cmd: '"pythonw.exe" "C:\\Projects\\remote-installer\\app.py" remoteinstaller://ssh?host=x' },
    { pid: 30, parent: 1, name: "python.exe", cmd: "python other.py" },
  ];
  assert.deepEqual(ri.pick(list), [
    { pid: 10, name: "RemoteInstaller.exe" },
    { pid: 20, name: "pythonw.exe" },
  ]);
});

test("open starts it detached in its folder, with the board link", async () => {
  const dir = folder();
  const calls = [];
  const start = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    child.pid = 4242;
    child.unref = () => (child.unrefd = true);
    setImmediate(() => child.emit("spawn"));
    return child;
  };
  const exe = ri.checkPath(path.join(dir, "dist", EXE));
  const pid = await ri.open(exe, "remoteinstaller://ssh?host=192.168.2.109&user=pico&tab=microflow", { start });
  assert.equal(pid, 4242);
  assert.equal(calls[0].cmd, exe.path);
  assert.deepEqual(calls[0].args, ["remoteinstaller://ssh?host=192.168.2.109&user=pico&tab=microflow"]);
  assert.equal(calls[0].opts.cwd, path.dirname(exe.path));
  assert.equal(calls[0].opts.detached, true);
  // A start that fails says so.
  const failing = () => {
    const child = new EventEmitter();
    setImmediate(() => child.emit("error", Error("spawn EACCES")));
    return child;
  };
  await assert.rejects(ri.open(exe, null, { start: failing }), /Could not start Remote Installer: spawn EACCES/);
});

test("close asks each copy, and reports one that is still open", async (t) => {
  let alive = [{ pid: 10, name: "RemoteInstaller.exe" }];
  const killed = [];
  const run = (cmd, args, opts, cb) => {
    killed.push([cmd, ...args].join(" "));
    if (args.includes("/F")) alive = [];
    cb(null, "");
  };
  // Not Windows: close() signals the process itself. Never a real one here.
  t.mock.method(process, "kill", (pid, signal) => {
    killed.push(`${signal} ${pid}`);
    if (signal === "SIGKILL") alive = [];
    return true;
  });
  // Not forced: it stays open (an operation is running and it asks first).
  let r = await ri.close({ wait: 400 }, { list: async () => alive, run });
  assert.deepEqual(r, { closed: 0, still: [{ pid: 10, name: "RemoteInstaller.exe" }] });
  r = await ri.close({ force: true, wait: 400 }, { list: async () => alive, run });
  assert.deepEqual(r, { closed: 1, still: [] });
  if (process.platform === "win32") {
    assert.equal(killed[0], "taskkill /PID 10 /T");
    assert.equal(killed[1], "taskkill /PID 10 /T /F");
  } else assert.deepEqual(killed, ["SIGTERM 10", "SIGKILL 10"]);
  // Nothing running: nothing to do, at once.
  assert.deepEqual(await ri.close({}, { list: async () => [], run }), { closed: 0, still: [] });
});
