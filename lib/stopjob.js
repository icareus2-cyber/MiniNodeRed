// ■ Stop of a running compile or upload (server.js exclusive()). The page names its job with
// a random id and only that id stops it, so nobody stops another person's build.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const KEPT = "Stopped. Nothing was written: the board keeps its program.";
const HALF = "Stopped while the program was being written: the board has no complete program now. Upload again before you use it.";
const stoppedError = (message = KEPT) => Object.assign(Error(message), { stage: "stopped" });
// A program with everything it started (Arduino CLI's compilers, esptool).
function killTree(p) {
  if (process.platform === "win32" && p.pid) {
    const k = spawn("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true });
    k.on("error", () => p.kill());
    return;
  }
  try {
    process.kill(-p.pid, "SIGTERM"); // its own group (spawnOptions)
  } catch {
    p.kill();
  }
}
const spawnOptions = process.platform === "win32" ? {} : { detached: true };
class StopJob {
  constructor(kind, id) {
    this.kind = kind;
    this.id = /^[\w-]{8,64}$/.test(id || "") ? id : null;
    this.ctl = new AbortController();
    this.signal = this.ctl.signal;
    this.ended = new Promise((r) => (this.end = r));
  }
  get stopped() {
    return this.signal.aborted;
  }
  stop() {
    this.ctl.abort();
  }
  // Between two steps: throws once stopped.
  check() {
    if (this.stopped) throw stoppedError();
  }
  // A child process that ends with the job.
  own(p) {
    const kill = () => killTree(p);
    this.signal.addEventListener("abort", kill, { once: true });
    p.on("close", () => this.signal.removeEventListener("abort", kill));
  }
}
// A compiler that was cut off may leave half an object file, which looks finished to the
// next build: what was written in the last seconds is removed, and made again then.
function dropFresh(dir, ms = 20000, now = Date.now()) {
  let n = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(o|d|a|elf|bin|map)$/.test(e.name))
        try {
          if (now - fs.statSync(f).mtimeMs < ms) fs.rmSync(f), n++;
        } catch {}
    }
  };
  try {
    walk(dir);
  } catch {}
  return n;
}
module.exports = { StopJob, stoppedError, killTree, spawnOptions, dropFresh, KEPT, HALF };
