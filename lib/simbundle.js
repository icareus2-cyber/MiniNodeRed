// The PC simulator for the browser (public/guestsim.js): lib/simgroup.js with everything it
// needs, put in one script by the server from the files as they are now, so there is no
// build step and no second copy that can fall behind. A visitor without an account simulates
// on their own computer with it: nothing of theirs runs on the server, and any number can.
// (The simulator reads C/C++ and follows it, lib/cppsim.js; it does not run it.)
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const ENTRY = path.join(__dirname, "simgroup.js");
const NEEDS = /\brequire\(\s*"([^"]+)"\s*\)/g;

// What the browser has instead of Node's own modules: only what the simulator uses.
const SHIM = `
var setImmediate = globalThis.setImmediate || function (f) { return setTimeout(f, 0); };
var Buffer = globalThis.Buffer || (function () {
  function B(bytes) { var a = new Uint8Array(bytes); Object.setPrototypeOf(a, B.prototype); return a; }
  B.prototype = Object.create(Uint8Array.prototype);
  B.prototype.toString = function (kind) {
    if (kind === "hex") return Array.from(this, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    if (kind === "base64") return btoa(String.fromCharCode.apply(null, this));
    if (kind === "latin1" || kind === "binary") return String.fromCharCode.apply(null, this);
    return new TextDecoder().decode(this);
  };
  B.from = function (v, kind) {
    if (typeof v !== "string") return B(v);
    if (kind === "hex") return B((v.match(/../g) || []).map(function (h) { return parseInt(h, 16); }));
    if (kind === "base64") return B(Array.from(atob(v), function (c) { return c.charCodeAt(0); }));
    if (kind === "latin1" || kind === "binary") return B(Array.from(v, function (c) { return c.charCodeAt(0) & 255; }));
    return B(new TextEncoder().encode(v));
  };
  B.alloc = function (n, fill) { var b = B(n); if (fill) b.fill(fill); return b; };
  B.byteLength = function (v) { return typeof v === "string" ? new TextEncoder().encode(v).length : v.length; };
  B.isBuffer = function (v) { return v instanceof B; };
  B.concat = function (list) { var n = 0, at = 0; list.forEach(function (x) { n += x.length; }); var b = B(n); list.forEach(function (x) { b.set(x, at); at += x.length; }); return b; };
  return B;
})();
function EventEmitter() {}
EventEmitter.prototype.on = function (name, f) { var all = (this._on = this._on || {}); (all[name] = all[name] || []).push(f); return this; };
EventEmitter.prototype.once = function (name, f) { var me = this; return this.on(name, function g() { me.off(name, g); f.apply(me, arguments); }); };
EventEmitter.prototype.off = EventEmitter.prototype.removeListener = function (name, f) { var all = (this._on || {})[name]; if (all && all.indexOf(f) >= 0) all.splice(all.indexOf(f), 1); return this; };
EventEmitter.prototype.emit = function (name) { var args = [].slice.call(arguments, 1), me = this; var all = ((this._on || {})[name] || []).slice(); all.forEach(function (f) { f.apply(me, args); }); return all.length > 0; };
EventEmitter.prototype.setMaxListeners = function () { return this; };
EventEmitter.EventEmitter = EventEmitter;
// Not in a browser: it says so only when something really uses it.
function none(name) { return new Proxy({}, { get: function (t, k) { if (k in t) return t[k]; return typeof k === "symbol" || k === "then" ? undefined : function () { throw Error("The simulator in the browser has no " + name + "." + k + "."); }; } }); }
// (Only names a build: no secret depends on it.)
function createHash() { var h = 2166136261, me = { update: function (v) { v = String(v); for (var i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619) >>> 0; return me; }, digest: function () { return h.toString(16).padStart(8, "0").repeat(8); } }; return me; }
var OWN = { crypto: Object.assign(none("crypto"), { createHash: createHash }), fs: Object.assign(none("fs"), { readdirSync: function () { return []; } }), events: EventEmitter, path: { join: function () { return [].join.call(arguments, "/"); }, resolve: function () { return [].join.call(arguments, "/"); }, dirname: function (p) { return p; }, basename: function (p) { return p.split("/").pop(); } } };
`;

function collect() {
  const files = new Map(); // absolute path → { id, code }
  const visit = (file) => {
    if (files.has(file)) return files.get(file).id;
    const entry = { id: files.size, code: "" };
    files.set(file, entry);
    entry.code = fs.readFileSync(file, "utf8").replace(NEEDS, (whole, name) => {
      if (!name.startsWith(".")) return whole;
      let to = path.resolve(path.dirname(file), name);
      if (!fs.existsSync(to) || fs.statSync(to).isDirectory()) to = fs.existsSync(to + ".js") ? to + ".js" : to + ".json";
      return `require(${visit(to)})`;
    });
    if (file.endsWith(".json")) entry.code = "module.exports = " + entry.code;
    return entry.id;
  };
  visit(ENTRY);
  return files;
}
let made = null; // { at, text }
function bundle() {
  const files = made && [...made.files].every(([f, at]) => fs.statSync(f).mtimeMs === at) ? null : collect();
  if (files) {
    const parts = [...files].map(([file, { id, code }]) => `// ${path.relative(ROOT, file).replace(/\\/g, "/")}\n${id}: function (module, exports, require, __dirname) {\n${code}\n}`);
    made = {
      files: [...files.keys()].map((f) => [f, fs.statSync(f).mtimeMs]),
      text: `// Made by lib/simbundle.js. (c) Maxtron USA, all rights reserved.
var MicroflowSim = (function () {
${SHIM}
var MODULES = {
${parts.join(",\n")}
};
var LOADED = {};
function require(id) {
  if (typeof id === "string") { var own = id.replace(/^node:/, ""); return OWN[own] || none(own); }
  if (!LOADED[id]) { LOADED[id] = { exports: {} }; MODULES[id].call(LOADED[id].exports, LOADED[id], LOADED[id].exports, require, "/"); }
  return LOADED[id].exports;
}
var bus = require(${files.get(path.join(__dirname, "localbus.js")).id}).createBus();
return { SimGroup: require(0).SimGroup, connect: bus.connect };
})();
`,
    };
  }
  return made.text;
}
module.exports = { bundle };
