// Remote Installer on this PC (C:\Projects\remote-installer): find it, open it (with a
// board filled in) and close it, for the 🧰 buttons. Only the program itself may be
// started: RemoteInstaller*.exe, the Linux build, or its app.py (next to luckfox_ui.py),
// so a saved path can never start anything else.
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WIN = process.platform === "win32";
// Where it usually is: beside Microflow's folder, the exe first.
const DEFAULTS = [
  path.join(ROOT, "..", "remote-installer", "dist", WIN ? "RemoteInstaller.exe" : "RemoteInstaller-linux-x86_64"),
  path.join(ROOT, "..", "remote-installer", "app.py"),
  ...(WIN ? ["C:\\Projects\\remote-installer\\dist\\RemoteInstaller.exe", "C:\\Projects\\remote-installer\\app.py"] : []),
].map((p) => path.resolve(p));

// The program at p: { path, kind: "exe" | "py" }; throws with what is wrong.
function checkPath(p) {
  const raw = String(p || "").trim().replace(/^"(.*)"$/, "$1");
  if (!raw) throw Error("Enter the path to RemoteInstaller.exe or its app.py.");
  if (!path.isAbsolute(raw)) throw Error("Enter the full path, e.g. C:\\Projects\\remote-installer\\dist\\RemoteInstaller.exe");
  let full = path.resolve(raw);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    throw Error(`Not found: ${full}`);
  }
  // A folder: the exe in dist, else app.py.
  if (stat.isDirectory()) {
    const inside = [path.join(full, "dist", WIN ? "RemoteInstaller.exe" : "RemoteInstaller-linux-x86_64"), path.join(full, WIN ? "RemoteInstaller.exe" : "RemoteInstaller-linux-x86_64"), path.join(full, "app.py")].find((f) => fs.existsSync(f));
    if (!inside) throw Error(`No RemoteInstaller.exe or app.py in ${full}`);
    return checkPath(inside);
  }
  const name = path.basename(full);
  if (/^RemoteInstaller[\w .()-]*\.exe$/i.test(name) || /^RemoteInstaller-linux[\w.-]*$/.test(name)) return { path: full, kind: "exe" };
  if (name.toLowerCase() === "app.py" && fs.existsSync(path.join(path.dirname(full), "luckfox_ui.py")))
    return { path: full, kind: "py" };
  throw Error(`${name} is not Remote Installer: choose RemoteInstaller.exe, or app.py in the remote-installer folder.`);
}
// The saved path if it works, else the first default that exists.
function find(saved) {
  const tried = [];
  for (const p of [saved, ...DEFAULTS].filter(Boolean)) {
    try {
      return { ...checkPath(p), saved: p === saved, tried };
    } catch (e) {
      if (!tried.includes(p)) tried.push(p);
    }
  }
  return { path: null, kind: null, saved: false, tried };
}
// pythonw.exe (no console window) beside python, else python itself.
function python() {
  if (!WIN) return "python3";
  return new Promise((resolve) =>
    execFile("where", ["python"], { windowsHide: true }, (e, out) => {
      const py = String(out || "").split(/\r?\n/).map((s) => s.trim()).find((s) => s && !/WindowsApps/i.test(s));
      const pyw = py && path.join(path.dirname(py), "pythonw.exe");
      resolve(pyw && fs.existsSync(pyw) ? pyw : py || "python");
    }),
  );
}
// Starts it, detached (it stays open when Microflow stops); link: remoteinstaller://…
async function open(program, link, { start = spawn, name = "Remote Installer" } = {}) {
  const cwd = path.dirname(program.path);
  const args = link ? [link] : [];
  const [cmd, argv] = program.kind === "py" ? [await python(), [program.path, ...args]] : [program.path, args];
  const child = start(cmd, argv, { cwd, detached: true, stdio: "ignore", windowsHide: false });
  await new Promise((resolve, reject) => {
    child.once("error", (e) => reject(Error(`Could not start ${name}: ${e.message}`)));
    child.once("spawn", resolve);
  });
  child.unref();
  return child.pid;
}
// Running copies: [{ pid, name }] — the exe by name, app.py by its command line.
function running({ run = execFile } = {}) {
  return processes(["RemoteInstaller%", "python%"], pick, { run });
}
// This PC's processes whose name is LIKE one of likes (Windows), through choose(list).
function processes(likes, choose, { run = execFile } = {}) {
  return new Promise((resolve) => {
    const pick = choose;
    if (WIN) {
      const ps =
        `Get-CimInstance Win32_Process -Filter "${likes.map((l) => `Name LIKE '${l}'`).join(" OR ")}" | ` +
        "Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress";
      run("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 15000 }, (e, out) => {
        let list = [];
        try {
          list = [].concat(JSON.parse(String(out || "").trim() || "[]") || []);
        } catch {}
        resolve(pick(list.map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, name: p.Name, cmd: p.CommandLine || "" }))));
      });
    } else
      run("ps", ["-eo", "pid=,ppid=,args="], { timeout: 15000 }, (e, out) => {
        const list = String(out || "")
          .split("\n")
          .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
          .filter(Boolean)
          .map(([, pid, parent, cmd]) => ({ pid: +pid, parent: +parent, name: path.basename(cmd.split(" ")[0]), cmd }));
        resolve(pick(list));
      });
  });
}
// Remote Installer's processes, top-level only (the one-file exe runs as two: a
// starter and the program; closing the starter's tree closes both).
function pick(list) {
  return topLevel(list, (p) => /^RemoteInstaller/i.test(p.name) || (/python/i.test(p.name) && /remote-installer[\\/]+app\.py/i.test(p.cmd)));
}
// The processes that match, without those started by another match.
function topLevel(list, match) {
  const ours = list.filter(match);
  const pids = new Set(ours.map((p) => p.pid));
  return ours.filter((p) => !pids.has(p.parent)).map(({ pid, name }) => ({ pid, name }));
}
// Asks each copy to close (as its window's ✕ does: it asks first while an operation
// runs); force ends it at once. Returns the copies still running afterwards.
async function close({ force = false, wait = 3000 } = {}, { list = running, run = execFile } = {}) {
  const before = await list();
  for (const p of before)
    await new Promise((resolve) => {
      if (WIN) run("taskkill", ["/PID", String(p.pid), "/T", ...(force ? ["/F"] : [])], { windowsHide: true }, () => resolve());
      else {
        try {
          process.kill(p.pid, force ? "SIGKILL" : "SIGTERM");
        } catch {}
        resolve();
      }
    });
  const end = Date.now() + (before.length ? wait : 0);
  let after = before;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 300));
    after = await list();
    if (!after.length) break;
  }
  return { closed: before.length - after.length, still: after };
}
module.exports = { checkPath, find, open, close, running, pick, processes, topLevel, DEFAULTS };
