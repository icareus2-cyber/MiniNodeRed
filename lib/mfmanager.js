// Microflow Manager on this PC: Remote Installer's small sibling app that only looks
// after Microflow's runtime on a Linux board (C:\Projects\remote-installer\
// microflow_manager.py, built by its build.ps1 into dist\MicroflowManager.exe).
// Microflow installs it (copies the exe to the user's programs folder and adds a Start
// menu shortcut), offers it as a download, and opens and closes it. Windows only: the
// app is built for Windows.
const { spawn, execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const ri = require("./remoteinstaller");

const ROOT = path.join(__dirname, "..");
const WIN = process.platform === "win32";
const EXE = "MicroflowManager.exe";
const home = (v, ...rest) => (process.env[v] ? path.join(process.env[v], ...rest) : null);
const INSTALL_DIR = home("LOCALAPPDATA", "Programs", "Microflow Manager");
const SHORTCUT = home("APPDATA", "Microsoft", "Windows", "Start Menu", "Programs", "Microflow Manager.lnk");

// Where the built exe is: beside Remote Installer's program (its dist folder), else
// the usual places.
function sources(riProgram) {
  const list = [];
  if (riProgram?.path) {
    const dir = path.dirname(riProgram.path);
    list.push(path.join(riProgram.kind === "py" ? path.join(dir, "dist") : dir, EXE));
  }
  list.push(path.join(ROOT, "..", "remote-installer", "dist", EXE));
  if (WIN) list.push("C:\\Projects\\remote-installer\\dist\\" + EXE);
  return [...new Set(list.map((p) => path.resolve(p)))];
}
// { path, size, time, hash } of a file, or null. The hash is kept while size and time stay.
const hashes = new Map();
function info(p) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const key = `${p}|${st.size}|${st.mtimeMs}`;
  if (!hashes.has(key)) hashes.set(key, crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 12));
  return { path: p, size: st.size, time: st.mtime.toISOString(), hash: hashes.get(key) };
}
function source(riProgram) {
  const tried = sources(riProgram);
  for (const p of tried) {
    const f = info(p);
    if (f) return { ...f, tried };
  }
  return { path: null, tried };
}
const installedPath = () => (INSTALL_DIR ? path.join(INSTALL_DIR, EXE) : null);

// Running copies: [{ pid, name }] (the one-file exe runs as a starter and the program).
function running(deps = {}) {
  if (!WIN) return Promise.resolve([]);
  return ri.processes(["MicroflowManager%"], (list) => ri.topLevel(list, (p) => /^MicroflowManager/i.test(p.name)), deps);
}
async function state(riProgram, deps = {}) {
  const src = source(riProgram);
  const inst = installedPath() && info(installedPath());
  return {
    supported: WIN,
    source: src.path ? src : null,
    tried: src.tried,
    installed: inst || null,
    shortcut: !!(SHORTCUT && fs.existsSync(SHORTCUT)),
    // The installed copy differs from the newest build: Install updates it.
    update: !!(inst && src.path && src.hash !== inst.hash),
    running: await running(deps),
  };
}
// A Start menu shortcut (paths through the environment: no quoting trouble).
function shortcut(target, { run = execFile } = {}) {
  const ps =
    "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:MF_LNK); $s.TargetPath=$env:MF_EXE; " +
    "$s.WorkingDirectory=$env:MF_DIR; $s.Description='Microflow runtime on a Linux board'; $s.Save()";
  return new Promise((resolve, reject) =>
    run(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", ps],
      { windowsHide: true, timeout: 20000, env: { ...process.env, MF_LNK: SHORTCUT, MF_EXE: target, MF_DIR: path.dirname(target) } },
      (e, out, err) => (e ? reject(Error(`Start menu shortcut not made: ${String(err || e.message).trim()}`)) : resolve()),
    ),
  );
}
// Copies the built exe to the programs folder (replacing an older copy) and adds the
// shortcut. It must not be running: Windows locks a running exe.
async function install(riProgram, deps = {}) {
  if (!WIN) throw Object.assign(Error("Microflow Manager is a Windows program. On Linux, use Remote Installer (Luckfox → Microflow)."), { status: 400 });
  const src = source(riProgram);
  if (!src.path)
    throw Object.assign(Error(`MicroflowManager.exe was not found (looked in: ${src.tried.join(", ")}). Build it with build.ps1 in the remote-installer folder, or set Remote Installer's path.`), { status: 404 });
  if ((await running(deps)).length) throw Object.assign(Error("Microflow Manager is open: close it first, then install."), { status: 409 });
  const target = installedPath();
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  const tmp = target + ".new";
  fs.copyFileSync(src.path, tmp);
  fs.renameSync(tmp, target);
  await shortcut(target, deps);
  return target;
}
// Removes the installed copy and its shortcut (not the build in remote-installer).
async function remove(deps = {}) {
  if ((await running(deps)).length) throw Object.assign(Error("Microflow Manager is open: close it first."), { status: 409 });
  for (const f of [installedPath(), SHORTCUT]) if (f) fs.rmSync(f, { force: true });
  try {
    fs.rmdirSync(INSTALL_DIR);
  } catch {} // not empty or not there
}
// Starts the installed copy, else the build.
async function open(riProgram, { start = spawn } = {}) {
  const p = info(installedPath() || "")?.path || source(riProgram).path;
  if (!p) throw Object.assign(Error("Microflow Manager is not installed and its build was not found: Install it first."), { status: 404 });
  return ri.open({ path: p, kind: "exe" }, null, { start, name: "Microflow Manager" });
}
const close = (opts = {}, deps = {}) => ri.close(opts, { list: () => running(deps), run: deps.run });
module.exports = { sources, source, state, install, remove, open, close, running, INSTALL_DIR, SHORTCUT, EXE };
