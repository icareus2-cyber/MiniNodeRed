// Where the operator app's .exe starts (a Node single executable, lib/panelapp.js). The
// panel is at the end of the file: JSON, its length (8 bytes) and MAGIC. Opens a window
// (Edge or Chrome without its bars, else the browser) and ends when that is closed.
const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const sea = require("node:sea");
const { startApp } = require("./operator");

const MAGIC = "MFPANEL1";
function readPayload(file) {
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd);
    const end = Buffer.alloc(16);
    fs.readSync(fd, end, 0, 16, size - 16);
    if (end.toString("latin1", 8) !== MAGIC) throw Error("This program has no control panel in it.");
    const body = Buffer.alloc(Number(end.readBigUInt64LE(0)));
    fs.readSync(fd, body, 0, body.length, size - 16 - body.length);
    return JSON.parse(body.toString("utf8"));
  } finally {
    fs.closeSync(fd);
  }
}
function openWindow(url, profile) {
  const go = (cmd, args) => spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const name of ["Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe"])
    for (const root of roots) {
      const exe = path.join(root, name);
      if (fs.existsSync(exe))
        return go(exe, [`--app=${url}`, `--user-data-dir=${profile}`, "--start-maximized", "--no-first-run", "--no-default-browser-check", "--disable-background-mode"]);
    }
  go("rundll32", ["url.dll,FileProtocolHandler", url]);
}
async function main() {
  const payload = readPayload(process.execPath);
  const id = String(payload.id).replace(/[^\w-]/g, "");
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
  const dir = path.join(base, "Microflow Panel", id);
  fs.mkdirSync(dir, { recursive: true });
  const log = (e) => fs.appendFileSync(path.join(dir, "error.log"), `${new Date().toISOString()} ${e?.stack || e}\n`);
  process.on("uncaughtException", log);
  process.on("unhandledRejection", log);
  // MF_PANEL_NO_WINDOW=<file>: no window, its address goes into the file (for tests).
  const quiet = process.env.MF_PANEL_NO_WINDOW;
  const show = (app) => (quiet ? fs.writeFileSync(quiet, app.url) : openWindow(app.url, path.join(dir, "window")));
  // Started twice: the one that runs opens its window again.
  const pipe = `\\\\.\\pipe\\microflow-panel-${os.userInfo().username}-${id}`;
  const running = await new Promise((resolve) => {
    const s = net.connect(pipe, () => s.end("show", () => resolve(true)));
    s.on("error", () => resolve(false));
  });
  if (running) return setTimeout(() => process.exit(0), 300);
  const app = await startApp({
    payload,
    dir,
    asset: (name) => sea.getAsset(name, "utf8"),
    empty: async () => {
      await app.stop().catch(log);
      process.exit(0);
    },
  });
  net
    .createServer((s) => {
      s.on("error", () => {});
      s.resume();
      show(app);
    })
    .on("error", log)
    .listen(pipe);
  show(app);
}
main().catch((e) => {
  try {
    fs.appendFileSync(path.join(os.tmpdir(), "microflow-panel-error.log"), `${new Date().toISOString()} ${e?.stack || e}\n`);
  } catch {}
  process.exit(1);
});
