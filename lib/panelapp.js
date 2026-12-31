// Makes the operator app: a control panel as one Windows program (.exe) that runs on a
// PC without Microflow or Node. Node itself is the program ("single executable
// application", node --build-sea, Node 25.5 or later) with the code of lib/panelapp/ in
// it; that part is built once and kept in builds/panel-app. Each panel's .exe is this
// program with the panel added at its end (lib/panelapp/exe.js reads it).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire, isBuiltin } = require("node:module");
const { execFile } = require("node:child_process");
const { FILES, checkConnection } = require("./panelapp/operator");
const { checkPanel, demoFlow } = require("./controlpanel");
const machineIo = require("./machineio");

const ROOT = path.join(__dirname, "..");
const MAGIC = "MFPANEL1";
const bad = (message, status = 400) => Object.assign(Error(message), { status });

// One file with a program and everything it requires (CommonJS; Node's own modules stay).
function bundle(entry) {
  const ids = new Map(); // file → number
  const out = [];
  const add = (file) => {
    if (ids.has(file)) return ids.get(file);
    const id = ids.size;
    ids.set(file, id);
    const code = fs.readFileSync(file, "utf8");
    if (file.endsWith(".json")) {
      out.push(`${id}:[(module)=>{module.exports=${code.trim()}},{}]`);
      return id;
    }
    const from = createRequire(file);
    const needs = {};
    for (const [, name] of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      if (isBuiltin(name) || name in needs) continue;
      try {
        needs[name] = add(from.resolve(name));
      } catch (e) {
        if (e.code !== "MODULE_NOT_FOUND") throw e; // (an optional module: missing here too)
      }
    }
    out.push(`${id}:[(module,exports,require,__filename,__dirname)=>{${code.replace(/^#!.*/, "")}\n},${JSON.stringify(needs)}]`);
    return id;
  };
  const start = add(entry);
  return `const mods={${out.join(",\n")}};
const done={};
const own=require;
function load(id){
  if(done[id])return done[id].exports;
  const [fn,needs]=mods[id],m=done[id]={exports:{}};
  const req=(name)=>{
    if(Object.hasOwn(needs,name))return load(needs[name]);
    if(!own("node:module").isBuiltin(name))throw Object.assign(Error("Cannot find module "+name),{code:"MODULE_NOT_FOUND"});
    return own(name);
  };
  fn.call(m.exports,m,m.exports,req,"app.js",".");
  return m.exports;
}
load(${start});
`;
}
// A Windows program with a black text window → without one (the subsystem in its header).
function hideConsole(file) {
  const fd = fs.openSync(file, "r+");
  try {
    const head = Buffer.alloc(4096);
    fs.readSync(fd, head, 0, head.length, 0);
    const pe = head.readUInt32LE(0x3c);
    if (head.toString("latin1", 0, 2) !== "MZ" || pe + 94 > head.length || head.toString("latin1", pe, pe + 4) !== "PE\0\0")
      throw Error("not a Windows program");
    head.writeUInt16LE(2, pe + 92);
    fs.writeSync(fd, head, pe + 92, 2, pe + 92);
  } finally {
    fs.closeSync(fd);
  }
}
let building = null;
// The program without a panel (built when its code or Node changed).
function base(dir) {
  building ||= make(dir).finally(() => (building = null));
  return building;
}
async function make(dir) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 25 || (major === 25 && minor < 5))
    throw bad(`Making a program needs Node 25.5 or later on the Microflow server (it has ${process.version}).`, 501);
  if (process.platform !== "win32" || process.arch !== "x64")
    throw bad("Making a Windows program needs the Microflow server to run on a 64-bit Windows PC.", 501);
  const code = bundle(path.join(__dirname, "panelapp", "exe.js"));
  const assets = Object.fromEntries(["control.html", ...FILES].map((f) => [f, path.join(ROOT, "public", f)]));
  const hash = crypto.createHash("sha256").update(process.version + code);
  for (const f of Object.values(assets)) hash.update(fs.readFileSync(f));
  const name = `panel-${hash.digest("hex").slice(0, 16)}.exe`;
  const file = path.join(dir, name);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(dir, { recursive: true });
  const main = path.join(dir, "main.js");
  const config = path.join(dir, "sea.json");
  const part = path.join(dir, "new.exe");
  fs.rmSync(part, { force: true });
  fs.writeFileSync(main, code);
  fs.writeFileSync(config, JSON.stringify({ main, output: part, assets, disableExperimentalSEAWarning: true, execArgvExtension: "none" }));
  await new Promise((resolve, reject) =>
    execFile(process.execPath, ["--build-sea", config], { windowsHide: true, timeout: 180_000 }, (e, stdout, stderr) =>
      e ? reject(Error("The program could not be made: " + (stderr || e.message).trim().slice(-400))) : resolve(),
    ),
  );
  hideConsole(part);
  // Older ones go (one that is being downloaded stays: Windows keeps it).
  for (const f of fs.readdirSync(dir))
    if (/^panel-.*\.exe$/.test(f))
      try {
        fs.rmSync(path.join(dir, f));
      } catch {}
  fs.renameSync(part, file);
  return file;
}
// What goes into the program: the panel as saved, and the choices of the dialog.
function payloadFor(panel, options = {}) {
  const { id, updated, owner, other, ...doc } = panel;
  const machine = panel.demo && machineIo.MACHINES[panel.demo];
  const flow = machine ? machineIo.applyIo(panel.demo, demoFlow(panel.demo), null) : null;
  const clean = checkPanel({ ...doc, broker: { url: "" } });
  const x = options?.connection || {};
  // The saved password goes in only when asked, and only for the broker it belongs to.
  const saved = x.mode === "broker" && x.savedPassword === true;
  if (saved && x.url !== panel.broker?.url) throw bad("The saved password belongs to the panel's broker. For another broker, enter its password.");
  const payload = { v: 1, id: String(id), panel: clean, flow, locked: options?.locked === true };
  payload.connection = checkConnection({ ...x, password: saved ? panel.broker.password : x.password }, payload);
  const c = payload.connection;
  if (payload.locked && (!c.device || (c.mode === "broker" && !c.url)))
    throw bad("A program with a fixed connection needs the Device ID and the broker address.");
  return payload;
}
function trailer(payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const end = Buffer.alloc(16);
  end.writeBigUInt64LE(BigInt(body.length), 0);
  end.write(MAGIC, 8, "latin1");
  return Buffer.concat([body, end]);
}
const fileName = (name) =>
  (name.replace(/[^\p{L}\p{N} ._()-]+/gu, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "") || "Control panel") + ".exe";
module.exports = { bundle, base, payloadFor, trailer, fileName };
