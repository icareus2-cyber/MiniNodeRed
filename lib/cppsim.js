// Runs a C/C++ node's code in the PC simulation: an interpreter for the C++ that such
// nodes use (numbers with their C++ types, String, Json, arrays, structs, enums,
// references, functions, all control statements). It reads and runs the code itself:
// nothing is compiled, and the code can reach only its own variables, the inputs, the
// outputs and the functions below.
//
// Code it cannot run (pointers, templates, chip libraries, #if …) throws Unsupported
// when it is read, before anything runs. While running, time, memory and nesting are
// limited (Fault), so a node cannot stop Microflow.
//
// Texts are kept as bytes (one JS character per UTF-8 byte), so length(), s[i] and
// checksums are the same as on the board.
const codelib = require("./codelib");
class Unsupported extends Error {}
class Fault extends Error {}

const LIMIT = {
  ms: 250, // one run of setup, loop or onMessage
  steps: 100000, // always allowed, however slow the PC is
  cells: 20000, // array elements in one array, and in the node's variables
  runCells: 200000, // array elements made in one run
  text: 32768, // bytes of one String
  texts: 1024, // String elements in one array
  depth: 60, // functions calling functions
};
const toBytes = (s) => Buffer.from(String(s), "utf8").toString("latin1");
const fromBytes = (s) => Buffer.from(s, "latin1").toString("utf8");

// ── Types ──
const num = (name, rank, bits, signed) => ({ k: "num", name, rank, bits, signed, int: bits > 0 });
const BOOL = num("bool", 0, 1, false);
const CHAR = num("char", 1, 8, false); // unsigned on ESP32 / ESP8266
const I8 = num("int8_t", 1, 8, true);
const U8 = num("uint8_t", 1, 8, false);
const I16 = num("short", 2, 16, true);
const U16 = num("unsigned short", 2, 16, false);
const I32 = num("int", 3, 32, true);
const U32 = num("unsigned", 4, 32, false);
const I64 = num("long long", 5, 64, true);
const U64 = num("unsigned long long", 6, 64, false);
const FLOAT = num("float", 7, 0, true);
const DOUBLE = num("double", 8, 0, true);
const STRING = { k: "String", name: "String" };
const CSTR = { k: "cstr", name: "const char*" };
const JSON_T = { k: "Json", name: "Json" };
const VOID = { k: "void", name: "void" };
const AUTO = { k: "auto", name: "auto" };
const BASIC = new Map(
  Object.entries({
    bool: BOOL, boolean: BOOL, char: CHAR, float: FLOAT, double: DOUBLE, String: STRING, Json: JSON_T,
    void: VOID, auto: AUTO, byte: U8, word: U16, int8_t: I8, uint8_t: U8, int16_t: I16, uint16_t: U16,
    int32_t: I32, uint32_t: U32, int64_t: I64, uint64_t: U64, size_t: U32, time_t: I64,
  }),
);
const INT_WORDS = new Set(["unsigned", "signed", "long", "short", "int"]);
const QUALIFIERS = new Set(["const", "constexpr", "static", "inline"]);
const KEYWORDS = new Set(
  "if else for while do switch case default break continue return struct enum class union typedef using namespace template typename new delete this goto sizeof operator virtual public private protected try catch throw extern register volatile mutable friend explicit static_cast reinterpret_cast const_cast dynamic_cast decltype nullptr NULL".split(" "),
);
const ZERO = (t) => ({ t, v: t.bits === 64 ? 0n : 0 });
const VOID_VALUE = { t: VOID, v: 0 };

// A number as type t (from any number: JS number or BigInt).
function fit(t, v) {
  if (t === BOOL) return Number(v) !== 0 ? 1 : 0;
  if (t === DOUBLE) return Number(v);
  if (t === FLOAT) return Math.fround(Number(v));
  if (t.bits === 64) {
    if (typeof v !== "bigint") v = Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n;
    return t.signed ? BigInt.asIntN(64, v) : BigInt.asUintN(64, v);
  }
  if (typeof v === "bigint") v = Number(BigInt.asIntN(32, v));
  else if (!Number.isFinite(v)) v = 0;
  else v = Math.trunc(v);
  if (t === I32) return v | 0;
  if (t === U32) return v >>> 0;
  const m = t.bits === 8 ? 0xff : 0xffff;
  v &= m;
  return t.signed && v > m >> 1 ? v - m - 1 : v;
}
const isNum = (x) => x.t.k === "num";
const common = (a, b) => {
  if (a.rank < 3) a = I32;
  if (b.rank < 3) b = I32;
  return a.rank >= b.rank ? a : b;
};
const isText = (x) => x.t === STRING || x.t === CSTR || (x.t.k === "array" && x.t.of === CHAR);
const truthy = (x) => {
  if (isNum(x)) return Number(x.v) !== 0; // NaN is true, as in C++
  if (x.t === CSTR || x.t === STRING) return true;
  throw new Fault(`a ${x.t.name} is not true or false`);
};
const asNumber = (x) => {
  if (isNum(x)) return x.v;
  throw new Fault(`a ${x.t.name} is not a number (text: toInt() or toFloat())`);
};
// A whole number for indexes, lengths and such.
const asInt = (x) => {
  const v = Number(asNumber(x));
  return Number.isFinite(v) ? Math.trunc(v) : 0;
};
const checked = (s) => {
  if (s.length > LIMIT.text) throw new Fault("a text grew over 32 KB (the board would run out of memory)");
  return s;
};
// A decimal number as String(x, places) writes it.
function decimals(x, places) {
  x = Number(x);
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x < 0 ? "-inf" : "inf";
  return x.toFixed(Math.max(0, Math.min(20, places)));
}
function charsOf(a) {
  let s = "";
  for (const c of a.v) {
    if (!c.v) break;
    s += String.fromCharCode(c.v & 255);
  }
  return s;
}
// Text of a value, as String(x) makes it.
function textOf(x) {
  if (x.t === STRING || x.t === CSTR) return x.v;
  if (x.t === JSON_T) return "{" + x.v.body + "}";
  if (x.t.k === "array" && x.t.of === CHAR) return charsOf(x);
  if (!isNum(x)) throw new Fault(`a ${x.t.name} is not a text`);
  if (x.t === CHAR) return String.fromCharCode(x.v & 255);
  return x.t.int ? String(x.v) : decimals(x.v, 2);
}
const str = (s) => ({ t: STRING, v: checked(s) });
const bool = (v) => ({ t: BOOL, v: v ? 1 : 0 });
const int = (v) => ({ t: I32, v: v | 0 });
const dbl = (v) => ({ t: DOUBLE, v });
// C's strtod(): the number at the start of a text, or null.
function strtod(s) {
  const m = /^[ \t\r\n\v\f]*([+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan))/i.exec(s);
  if (!m) return null;
  if (/nan$/i.test(m[1])) return NaN;
  if (/inf/i.test(m[1])) return m[1][0] === "-" ? -Infinity : Infinity;
  return Number(m[1]);
}
const strtol = (s) => {
  const m = /^[ \t\r\n\v\f]*([+-]?\d+)/.exec(s);
  return m ? Math.max(-2147483648, Math.min(2147483647, Number(m[1]))) : 0;
};

// ── JSON, as lib/jsonfw.js does on the board ──
const jws = (s, p) => {
  while (p < s.length && " \t\r\n".includes(s[p])) p++;
  return p;
};
function jskip(s, p) {
  p = jws(s, p);
  if (s[p] === '"') {
    for (p++; p < s.length && s[p] !== '"'; p++) if (s[p] === "\\" && p + 1 < s.length) p++;
    return p < s.length ? p + 1 : -1;
  }
  if (s[p] === "{" || s[p] === "[") {
    let depth = 0;
    while (p < s.length) {
      if (s[p] === '"') {
        p = jskip(s, p);
        if (p < 0) return -1;
        continue;
      }
      if (s[p] === "{" || s[p] === "[") depth++;
      else if ((s[p] === "}" || s[p] === "]") && --depth === 0) return p + 1;
      p++;
    }
    return -1;
  }
  const start = p;
  while (p < s.length && !",}] \t\r\n".includes(s[p])) p++;
  return p > start ? p : -1;
}
// The text of the field at path, or null.
function jfind(s, path) {
  let p = jws(s, 0);
  for (const key of path.split(/[.[\]]+/).filter(Boolean)) {
    if (key.length > 32) return null;
    if (s[p] === "{") {
      p = jws(s, p + 1);
      let found = false;
      while (s[p] === '"') {
        const after = jskip(s, p);
        if (after < 0) return null;
        const match = s.slice(p + 1, after - 1) === key;
        p = jws(s, after);
        if (s[p] !== ":") return null;
        p = jws(s, p + 1);
        if (match) {
          found = true;
          break;
        }
        p = jskip(s, p);
        if (p < 0) return null;
        p = jws(s, p);
        if (s[p] === ",") p = jws(s, p + 1);
      }
      if (!found) return null;
    } else if (s[p] === "[") {
      if (!/^\d+$/.test(key)) return null;
      p = jws(s, p + 1);
      for (let i = Number(key); i > 0; i--) {
        if (s[p] === "]") return null;
        p = jskip(s, p);
        if (p < 0) return null;
        p = jws(s, p);
        if (s[p] !== ",") return null;
        p = jws(s, p + 1);
      }
      if (s[p] === "]") return null;
    } else return null;
  }
  const e = jskip(s, p);
  if (e < 0) return null;
  const raw = s.slice(p, e);
  if (raw[0] !== '"') return raw;
  return raw.slice(1, -1).replace(/\\(?:u([dD][89abAB][0-9a-fA-F]{2})\\u([dD][c-fC-F][0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|([^]))/g, (_, hi, lo, u, c) => {
    if (hi) return toBytes(String.fromCharCode(parseInt(hi, 16), parseInt(lo, 16)));
    if (u) return toBytes(String.fromCharCode(parseInt(u, 16)));
    return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[c] ?? c;
  });
}
const jquote = (s) =>
  '"' +
  s.replace(/["\\\x00-\x1f]/g, (c) =>
    c === '"' || c === "\\" ? "\\" + c : { "\n": "\\n", "\r": "\\r", "\t": "\\t" }[c] || "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  ) +
  '"';
const boolText = (s) => ["true", "on", "yes"].includes(s) || (strtod(s) ?? 0) !== 0;
const doubleText = (s) => strtod(s) ?? (boolText(s) ? 1 : 0);
function intText(s) {
  const x = doubleText(s);
  return Number.isNaN(x) ? 0 : Math.trunc(Math.max(-2147483648, Math.min(2147483647, x)));
}
function jvalue(x, places = 6) {
  if (isText(x)) return jquote(textOf(x));
  if (x.t === JSON_T) return textOf(x);
  if (x.t === BOOL) return x.v ? "true" : "false";
  if (x.t.k === "array") return "[" + x.v.map((e) => jvalue(e)).join(",") + "]";
  if (!isNum(x)) throw new Fault(`a ${x.t.name} cannot go into a Json`);
  if (x.t.int) return String(x.v);
  if (!Number.isFinite(x.v)) return "null";
  const s = x.v.toFixed(Math.min(20, places));
  const short = s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
  return short === "-0" ? "0" : short;
}

// printf-style text.
function format(args) {
  let k = 1;
  const next = () => {
    if (k >= args.length) throw new Fault("a format such as %d has no value");
    return args[k++];
  };
  const out = textOf(args[0]).replace(/%([-+ 0#]*)(\*|\d*)(?:\.(\*|\d*))?(hh|h|ll|l|z)?([a-zA-Z%])/g, (all, flags, width, prec, _len, kind) => {
    if (kind === "%") return "%";
    if (width === "*") width = asInt(next());
    if (prec === "*") prec = asInt(next());
    width = Math.min(1000, Number(width) || 0);
    const p = prec === undefined ? null : Math.min(100, Number(prec) || 0);
    const x = next();
    let s;
    const sign = (text, v) => (v < 0 ? text : flags.includes("+") ? "+" + text : flags.includes(" ") ? " " + text : text);
    if (kind === "s") s = p === null ? textOf(x) : textOf(x).slice(0, p);
    else if (kind === "c") s = String.fromCharCode(asInt(x) & 255);
    else if ("di".includes(kind)) s = sign(String(x.t.bits === 64 ? x.v : fit(I32, asNumber(x))), Number(x.v));
    else if ("uxXo".includes(kind)) {
      const v = x.t.bits === 64 ? BigInt.asUintN(64, x.v) : fit(U32, asNumber(x));
      s = v.toString(kind === "u" ? 10 : kind === "o" ? 8 : 16);
      if (kind === "X") s = s.toUpperCase();
      if (flags.includes("#") && "xX".includes(kind) && Number(v)) s = "0" + kind + s;
    } else if ("fF".includes(kind)) s = sign(decimals(asNumber(x), p ?? 6), Number(x.v));
    else if ("eE".includes(kind)) {
      s = Number(asNumber(x)).toExponential(Math.min(100, p ?? 6)).replace(/e([+-])(\d)$/, "e$10$2");
      if (kind === "E") s = s.toUpperCase();
    } else if ("gG".includes(kind)) s = String(Number(Number(asNumber(x)).toPrecision(Math.max(1, p ?? 6))));
    else throw new Fault(`${all} in a format is not supported in the simulation`);
    if (s.length >= width) return s;
    if (flags.includes("-")) return s.padEnd(width);
    if (flags.includes("0") && kind !== "s" && kind !== "c") {
      const m = /^[-+ ]/.exec(s)?.[0] || "";
      return m + s.slice(m.length).padStart(width - m.length, "0");
    }
    return s.padStart(width);
  });
  return checked(out);
}
// Writes a text into a char array; size: how much of it may be used.
function intoChars(a, text, size = Infinity) {
  if (!(a.t.k === "array" && a.t.of === CHAR)) throw new Fault("the first value must be a char array, e.g. char text[32]");
  const room = Math.min(size, a.v.length);
  if (text.length >= room && size === Infinity) throw new Fault(`the text (${text.length} characters) does not fit in char[${a.v.length}]`);
  if (room < 1) return;
  const n = Math.min(text.length, room - 1);
  for (let i = 0; i < n; i++) a.v[i].v = text.charCodeAt(i);
  a.v[n].v = 0;
}
const math = (fn) => [1, 1, (rt, [x]) => dbl(fn(Number(asNumber(x)))), DOUBLE];
const chars = (re) => [1, 1, (rt, [c]) => bool(re.test(String.fromCharCode(asInt(c) & 255)))];
const jtext = (rt, [j, p]) => jfind(textOf(j), textOf(p));
const same = (list, pick) => {
  const t = list.map((x) => (asNumber(x), x.t)).reduce(common);
  return { t, v: fit(t, pick(...list.map((x) => fit(t, x.v)))) };
};
// name: [least, most arguments, (rt, values) → value, its type when always the same]
const FUNCTIONS = new Map(
  Object.entries({
    millis: [0, 0, (rt) => ({ t: U32, v: fit(U32, rt.now()) }), U32],
    // The Camera's picture over MQTT (lib/camerafw.js): sent by the runtime (CppNode's
    // cameraPublish option); with none, nothing is sent.
    cameraPublish: [1, 1, () => bool(0), BOOL],
    micros: [0, 0, (rt) => ({ t: U32, v: fit(U32, rt.now() * 1000) }), U32],
    delay: [1, 1, (rt, [ms]) => (rt.wait(Number(asNumber(ms))), VOID_VALUE)],
    delayMicroseconds: [1, 1, (rt, [us]) => (rt.wait(Number(asNumber(us)) / 1000), VOID_VALUE)],
    yield: [0, 0, () => VOID_VALUE],
    random: [1, 2, (rt, a) => {
      const lo = a.length > 1 ? asInt(a[0]) : 0, hi = asInt(a.at(-1));
      return int(hi <= lo ? lo : lo + Math.floor(Math.random() * (hi - lo)));
    }, I32],
    randomSeed: [1, 1, () => VOID_VALUE],
    map: [5, 5, (rt, a) => {
      const [x, a0, a1, b0, b1] = a.map((v) => fit(I32, asNumber(v)));
      if (a1 === a0) return int(-1); // as the ESP32 core
      return int(Math.trunc(((x - a0) * (b1 - b0)) / (a1 - a0)) + b0);
    }, I32],
    constrain: [3, 3, (rt, a) => same(a, (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x))],
    min: [2, 2, (rt, a) => same(a, (x, y) => (y < x ? y : x))],
    max: [2, 2, (rt, a) => same(a, (x, y) => (x < y ? y : x))],
    abs: [1, 1, (rt, a) => same(a, (x) => (x < 0 ? -x : x))],
    sq: [1, 1, (rt, [x]) => arith("*", x, x)],
    round: [1, 1, (rt, [x]) => dbl(Math.sign(Number(asNumber(x))) * Math.round(Math.abs(Number(x.v)))), DOUBLE],
    floor: math(Math.floor), ceil: math(Math.ceil), trunc: math(Math.trunc), sqrt: math(Math.sqrt),
    sin: math(Math.sin), cos: math(Math.cos), tan: math(Math.tan), asin: math(Math.asin), acos: math(Math.acos),
    atan: math(Math.atan), sinh: math(Math.sinh), cosh: math(Math.cosh), tanh: math(Math.tanh),
    exp: math(Math.exp), log: math(Math.log), log10: math(Math.log10), log2: math(Math.log2), fabs: math(Math.abs),
    radians: math((x) => (x * Math.PI) / 180), degrees: math((x) => (x * 180) / Math.PI),
    pow: [2, 2, (rt, [x, y]) => dbl(Number(asNumber(x)) ** Number(asNumber(y))), DOUBLE],
    atan2: [2, 2, (rt, [y, x]) => dbl(Math.atan2(Number(asNumber(y)), Number(asNumber(x)))), DOUBLE],
    hypot: [2, 2, (rt, [y, x]) => dbl(Math.hypot(Number(asNumber(y)), Number(asNumber(x)))), DOUBLE],
    fmod: [2, 2, (rt, [x, y]) => dbl(Number(asNumber(x)) % Number(asNumber(y))), DOUBLE],
    fmin: [2, 2, (rt, [x, y]) => dbl(Math.min(Number(asNumber(x)), Number(asNumber(y)))), DOUBLE],
    fmax: [2, 2, (rt, [x, y]) => dbl(Math.max(Number(asNumber(x)), Number(asNumber(y)))), DOUBLE],
    isnan: [1, 1, (rt, [x]) => bool(Number.isNaN(Number(asNumber(x)))), BOOL],
    isinf: [1, 1, (rt, [x]) => bool(Math.abs(Number(asNumber(x))) === Infinity), BOOL],
    isfinite: [1, 1, (rt, [x]) => bool(Number.isFinite(Number(asNumber(x)))), BOOL],
    lowByte: [1, 1, (rt, [x]) => ({ t: U8, v: fit(U8, asNumber(x)) })],
    highByte: [1, 1, (rt, [x]) => ({ t: U8, v: fit(U8, fit(I32, asNumber(x)) >> 8) })],
    bit: [1, 1, (rt, [n]) => ({ t: U32, v: (1 << asInt(n)) >>> 0 })],
    bitRead: [2, 2, (rt, [x, n]) => int((fit(I32, asNumber(x)) >>> asInt(n)) & 1)],
    bitSet: [2, 2, (rt, [x, n]) => store(x, int(fit(I32, asNumber(x)) | (1 << asInt(n))))],
    bitClear: [2, 2, (rt, [x, n]) => store(x, int(fit(I32, asNumber(x)) & ~(1 << asInt(n))))],
    bitWrite: [3, 3, (rt, [x, n, b]) => {
      const m = 1 << asInt(n), v = fit(I32, asNumber(x));
      return store(x, int(truthy(b) ? v | m : v & ~m));
    }],
    isDigit: chars(/\d/), isAlpha: chars(/[A-Za-z]/), isAlphaNumeric: chars(/[A-Za-z0-9]/), isSpace: chars(/[ \t\r\n\v\f]/),
    isUpperCase: chars(/[A-Z]/), isLowerCase: chars(/[a-z]/), isPunct: chars(/[!-/:-@[-`{-~]/), isHexadecimalDigit: chars(/[0-9A-Fa-f]/),
    isdigit: chars(/\d/), isalpha: chars(/[A-Za-z]/), isalnum: chars(/[A-Za-z0-9]/), isspace: chars(/[ \t\r\n\v\f]/),
    isupper: chars(/[A-Z]/), islower: chars(/[a-z]/),
    toupper: [1, 1, (rt, [c]) => int(asInt(c) >= 97 && asInt(c) <= 122 ? asInt(c) - 32 : asInt(c))],
    tolower: [1, 1, (rt, [c]) => int(asInt(c) >= 65 && asInt(c) <= 90 ? asInt(c) + 32 : asInt(c))],
    F: [1, 1, (rt, [s]) => ({ t: CSTR, v: textOf(s) }), CSTR],
    strlen: [1, 1, (rt, [s]) => ({ t: U32, v: textOf(s).length }), U32],
    strcmp: [2, 2, (rt, [a, b]) => int(textOf(a) < textOf(b) ? -1 : textOf(a) > textOf(b) ? 1 : 0), I32],
    strcpy: [2, 2, (rt, [a, s]) => (intoChars(a, textOf(s)), a)],
    strcat: [2, 2, (rt, [a, s]) => (intoChars(a, textOf(a) + textOf(s)), a)],
    atoi: [1, 1, (rt, [s]) => int(strtol(textOf(s))), I32],
    atol: [1, 1, (rt, [s]) => int(strtol(textOf(s))), I32],
    atof: [1, 1, (rt, [s]) => dbl(strtod(textOf(s)) ?? 0), DOUBLE],
    sprintf: [2, 40, (rt, [a, ...f]) => {
      const s = format(f);
      intoChars(a, s);
      return int(s.length);
    }, I32],
    snprintf: [3, 40, (rt, [a, n, ...f]) => {
      const s = format(f);
      intoChars(a, s, Math.max(0, asInt(n)));
      return int(s.length);
    }, I32],
    jsonHas: [2, 2, (rt, a) => bool(jtext(rt, a) !== null), BOOL],
    // An output's state from before the restart (lib/keepfw.js): the simulator starts
    // every output off.
    keptOn: [1, 1, () => bool(0), BOOL],
    // Phone pairing (lib/keepfw.js): kept while the simulation runs.
    phonePair: [3, 3, (rt, [k, t, keys]) => {
      const key = textOf(k), code = textOf(t);
      if (!/^[A-Za-z0-9]{8,24}$/.test(code) || !key || key.length > 40) return bool(0);
      const pairs = (rt.phonePairs ||= new Map());
      if (pairs.has(key)) return bool(pairs.get(key) === code);
      if (pairs.size >= 20) {
        const stale = [...pairs.keys()].find((x) => !textOf(keys).includes(`,${x},`));
        if (stale === undefined) return bool(0);
        pairs.delete(stale);
      }
      pairs.set(key, code);
      return bool(1);
    }, BOOL],
    phoneUnpair: [1, 1, (rt, [k]) => bool(!!rt.phonePairs?.delete(textOf(k))), BOOL],
    phoneIsPaired: [1, 1, (rt, [k]) => bool(!!rt.phonePairs?.has(textOf(k))), BOOL],
    jsonText: [2, 2, (rt, a) => str(jtext(rt, a) ?? ""), STRING],
    jsonNumber: [2, 3, (rt, a) => {
      const s = jtext(rt, a), other = a[2] ? Number(asNumber(a[2])) : 0;
      return dbl(s === null ? other : strtod(s) ?? (s === "true" ? 1 : s === "false" ? 0 : other));
    }, DOUBLE],
    jsonBool: [2, 2, (rt, a) => bool(boolText(jtext(rt, a) ?? "")), BOOL],
    jsonQuote: [1, 1, (rt, [s]) => str(jquote(textOf(s))), STRING],
    asBool: [1, 1, (rt, [s]) => bool(boolText(textOf(s))), BOOL],
    asDouble: [1, 1, (rt, [s]) => dbl(doubleText(textOf(s))), DOUBLE],
    asInt: [1, 1, (rt, [s]) => int(intText(textOf(s))), I32],
  }),
);
for (const f of ["floor", "ceil", "sqrt", "sin", "cos", "pow", "fabs", "round", "fmod"]) FUNCTIONS.set(f + "f", FUNCTIONS.get(f));
const CONSTANTS = new Map(
  Object.entries({
    true: bool(1), false: bool(0), HIGH: int(1), LOW: int(0), PI: dbl(Math.PI), HALF_PI: dbl(Math.PI / 2), TWO_PI: dbl(Math.PI * 2),
    M_PI: dbl(Math.PI), EULER: dbl(Math.E), DEG_TO_RAD: dbl(Math.PI / 180), RAD_TO_DEG: dbl(180 / Math.PI),
    NAN: { t: FLOAT, v: NaN }, INFINITY: { t: FLOAT, v: Infinity }, DEC: int(10), HEX: int(16), OCT: int(8), BIN: int(2),
    INT_MAX: int(2147483647), INT_MIN: int(-2147483648), LONG_MAX: int(2147483647), LONG_MIN: int(-2147483648),
    UINT_MAX: { t: U32, v: 4294967295 }, ULONG_MAX: { t: U32, v: 4294967295 }, INT32_MAX: int(2147483647), UINT32_MAX: { t: U32, v: 4294967295 },
    FLT_MAX: { t: FLOAT, v: 3.4028234663852886e38 }, DBL_MAX: dbl(Number.MAX_VALUE),
  }),
);
const clip = (i, n) => Math.max(0, Math.min(n, i));
// Unsigned arguments, as the String class takes them: −1 is a very large index.
const uint = (x) => fit(U32, asNumber(x));
function replaceAll(s, a, b) {
  if (!a) return s;
  const parts = s.split(a);
  // (checked before it is made: it could be a gigabyte)
  if (s.length + (parts.length - 1) * (b.length - a.length) > LIMIT.text) checked({ length: Infinity });
  return parts.join(b);
}
function trimmed(s) {
  let a = 0, b = s.length;
  while (a < b && " \t\r\n\v\f".includes(s[a])) a++;
  while (b > a && " \t\r\n\v\f".includes(s[b - 1])) b--;
  return s.slice(a, b);
}
const set = (s, v) => ((s.v = checked(v)), VOID_VALUE);
const upper = (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase());
const lower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
// String methods: [least, most arguments, (text cell, values) → value]
const TEXT_METHODS = new Map(
  Object.entries({
    length: [0, 0, (s) => ({ t: U32, v: s.v.length })],
    isEmpty: [0, 0, (s) => bool(!s.v.length)],
    c_str: [0, 0, (s) => ({ t: CSTR, v: s.v })],
    reserve: [1, 1, () => bool(1)],
    charAt: [1, 1, (s, [i]) => ({ t: CHAR, v: s.v.charCodeAt(uint(i)) || 0 })],
    setCharAt: [2, 2, (s, [i, c]) => {
      const k = uint(i);
      if (k < s.v.length) s.v = s.v.slice(0, k) + String.fromCharCode(asInt(c) & 255) + s.v.slice(k + 1);
      return VOID_VALUE;
    }],
    indexOf: [1, 2, (s, [x, at]) => {
      const k = at ? uint(at) : 0;
      return int(k >= s.v.length ? -1 : s.v.indexOf(textOf(x), k));
    }],
    lastIndexOf: [1, 2, (s, [x, at]) => int(!s.v.length ? -1 : s.v.lastIndexOf(textOf(x), at ? uint(at) : Infinity))],
    substring: [1, 2, (s, [a, b]) => {
      let i = uint(a), k = b ? uint(b) : s.v.length;
      if (i > k) [i, k] = [k, i];
      return str(i >= s.v.length ? "" : s.v.slice(i, clip(k, s.v.length)));
    }],
    toInt: [0, 0, (s) => int(strtol(s.v))],
    toFloat: [0, 0, (s) => ({ t: FLOAT, v: Math.fround(strtod(s.v) ?? 0) })],
    toDouble: [0, 0, (s) => dbl(strtod(s.v) ?? 0)],
    trim: [0, 0, (s) => set(s, trimmed(s.v))],
    toLowerCase: [0, 0, (s) => set(s, lower(s.v))],
    toUpperCase: [0, 0, (s) => set(s, upper(s.v))],
    replace: [2, 2, (s, [a, b]) => set(s, replaceAll(s.v, textOf(a), textOf(b)))],
    remove: [1, 2, (s, [i, n]) => {
      const k = uint(i);
      return set(s, k >= s.v.length ? s.v : s.v.slice(0, k) + (n ? s.v.slice(k + uint(n)) : ""));
    }],
    startsWith: [1, 2, (s, [x, at]) => bool(s.v.startsWith(textOf(x), at ? uint(at) : 0))],
    endsWith: [1, 1, (s, [x]) => bool(s.v.endsWith(textOf(x)))],
    equals: [1, 1, (s, [x]) => bool(s.v === textOf(x))],
    equalsIgnoreCase: [1, 1, (s, [x]) => bool(lower(s.v) === lower(textOf(x)))],
    compareTo: [1, 1, (s, [x]) => int(s.v < textOf(x) ? -1 : s.v > textOf(x) ? 1 : 0)],
    concat: [1, 1, (s, [x]) => (set(s, s.v + textOf(x)), bool(1))],
    toCharArray: [2, 2, (s, [a, n]) => (intoChars(a, s.v, asInt(n)), VOID_VALUE)],
  }),
);
const jsonAdd = (j, key, json) => {
  j.v.body = checked(j.v.body + (j.v.body ? "," : "") + jquote(textOf(key)) + ":" + json);
  return j;
};
const JSON_METHODS = new Map(
  Object.entries({
    add: [2, 3, (j, [k, x, places]) => jsonAdd(j, k, places && isNum(x) ? jvalue({ t: DOUBLE, v: Number(x.v) }, uint(places)) : jvalue(x))],
    addJson: [2, 2, (j, [k, x]) => jsonAdd(j, k, textOf(x))],
    text: [0, 0, (j) => str(textOf(j))],
  }),
);

// ── Values ──
// A value is { t: type, v }: a variable is such an object too, so a reference is the
// object itself. Arrays hold a list of them, structs an object of them.
function copy(x) {
  if (x.t.k === "array") return { t: x.t, v: x.v.map(copy) };
  if (x.t.k === "struct") return { t: x.t, v: copyFields(x.v) };
  if (x.t === JSON_T) return { t: JSON_T, v: { body: x.v.body } };
  return { t: x.t, v: x.v };
}
function copyFields(v) {
  const out = Object.create(null);
  for (const k in v) out[k] = copy(v[k]);
  return out;
}
// x as type t, in a new object.
function convert(t, x) {
  if (t === AUTO) {
    if (x.t === VOID) throw new Fault("this function returns nothing");
    return copy(x);
  }
  if (t.k === "num") return { t, v: fit(t, asNumber(x)) };
  if (t === STRING) return { t, v: checked(textOf(x)) };
  if (t === CSTR) {
    if (!isText(x)) throw new Fault(`a ${x.t.name} is not a text`);
    return { t, v: textOf(x) };
  }
  if (x.t === t) return copy(x);
  throw new Fault(`a ${x.t.name} cannot become a ${t.name}`);
}
function store(to, x) {
  if (to.out) {
    // An output node: LED = 1; sends to it.
    to.out(outText(x));
    return to;
  }
  if (to.t === VOID) throw new Fault("this cannot be assigned");
  if (to.t.k === "array") throw new Fault("a whole array cannot be assigned");
  to.v = convert(to.t, x).v;
  return to;
}
// What send(x) and LED = x; pass on.
const outText = (x) => textOf(x.t === BOOL ? int(x.v) : x);

function arith(op, a, b) {
  if (op === "+" && (a.t === STRING || b.t === STRING)) {
    const part = (x) => {
      if (x.t === JSON_T) throw new Fault("add a Json to a text with .text()");
      return textOf(x);
    };
    return str(part(a) + part(b));
  }
  const cmp = { "==": 1, "!=": 1, "<": 1, ">": 1, "<=": 1, ">=": 1 }[op];
  if (cmp && isText(a) && isText(b)) {
    if (a.t !== STRING && b.t !== STRING) throw new Fault("texts in quotes are compared by address here: make one a String");
    return bool(compare(op, textOf(a), textOf(b)));
  }
  if (!isNum(a) || !isNum(b)) throw new Fault(`${op} between ${a.t.name} and ${b.t.name} is not supported in the simulation`);
  if (op === "<<" || op === ">>") {
    const t = common(a.t, I32);
    if (!t.int) throw new Fault(`${op} needs whole numbers`);
    const n = asInt(b);
    if (t.bits === 64) return { t, v: fit(t, op === "<<" ? a.v << BigInt(n & 63) : BigInt(a.v) >> BigInt(n & 63)) };
    const v = fit(t, a.v);
    return { t, v: fit(t, op === "<<" ? (n > 31 ? 0 : v << n) : t.signed ? v >> Math.min(31, n) : n > 31 ? 0 : v >>> n) };
  }
  const t = common(a.t, b.t);
  const x = fit(t, a.v),
    y = fit(t, b.v);
  if (cmp) return bool(compare(op, x, y));
  if (!t.int) {
    const v = op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? x / y : undefined;
    if (v === undefined) throw new Fault(`${op} needs whole numbers (fmod(a, b) for decimals)`);
    return { t, v: t === FLOAT ? Math.fround(v) : v };
  }
  if ((op === "/" || op === "%") && !y) throw new Fault("division by zero (the board would restart)");
  let v;
  switch (op) {
    case "+": v = x + y; break;
    case "-": v = x - y; break;
    case "*": v = t.bits === 64 ? x * y : Math.imul(x, y); break;
    case "/": v = x / y; break;
    case "%": v = x % y; break;
    case "&": v = x & y; break;
    case "|": v = x | y; break;
    case "^": v = x ^ y; break;
  }
  return { t, v: fit(t, v) };
}
const compare = (op, x, y) =>
  op === "==" ? x === y : op === "!=" ? x !== y : op === "<" ? x < y : op === ">" ? x > y : op === "<=" ? x <= y : x >= y;

// ── Reading the code ──
const OPS = ["<<=", ">>=", "...", "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "::", ..."+-*/%=<>!~&|^?:;,.(){}[]#"];
const ESCAPES = { n: "\n", t: "\t", r: "\r", 0: "\0", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
const unescape = (s) =>
  s.replace(/\\(?:x([0-9a-fA-F]{1,2})|([0-7]{1,3})|u([0-9a-fA-F]{4})|([^]))/g, (all, x, o, u, c) => {
    if (x) return String.fromCharCode(parseInt(x, 16));
    if (o) return String.fromCharCode(parseInt(o, 8) & 255);
    if (u) return toBytes(String.fromCharCode(parseInt(u, 16)));
    if (ESCAPES[c] === undefined) throw new Unsupported(`${all} in a text`);
    return ESCAPES[c];
  });
function numberToken(s) {
  const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/.exec(s.replace(/'/g, ""));
  if (!m) throw new Unsupported(`the number ${s}`);
  const [, digits, tail] = m;
  const suffix = tail.toLowerCase();
  if (/[.]|^\d+[eE]/.test(digits) && !/^0x/i.test(digits)) {
    if (suffix === "f") return { t: FLOAT, v: Math.fround(Number(digits)) };
    if (suffix) throw new Unsupported(`the number ${s}`);
    return dbl(Number(digits));
  }
  if (!/^(u|l|ul|lu|ll|ull|llu)?$/.test(suffix)) throw new Unsupported(`the number ${s}`);
  const plain = /^[1-9]|^0$/.test(digits);
  const v = /^0\d+$/.test(digits) ? BigInt("0o" + digits.slice(1)) : BigInt(digits);
  let t = suffix.includes("ll") ? (suffix.includes("u") ? U64 : I64) : suffix.includes("u") ? U32 : I32;
  if (t === I32 && v > 2147483647n) t = !plain && v <= 4294967295n ? U32 : I64;
  if (t === U32 && v > 4294967295n) t = U64;
  return { t, v: fit(t, v) };
}
// source → tokens { k: "id" | "num" | "str" | "char" | "op" | "end", s, v, line }.
function lex(source, macros) {
  const text = toBytes(source).replace(/\r\n?/g, "\n");
  const out = [];
  let i = 0,
    line = 1,
    fresh = true; // at the start of a line
  const fail = (what) => {
    throw Object.assign(new Unsupported(what), { line });
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "\n") {
      line++;
      i++;
      fresh = true;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "\\" && text[i + 1] === "\n") {
      i += 2;
      line++;
      continue;
    }
    if (text.startsWith("//", i)) {
      const e = text.indexOf("\n", i);
      i = e < 0 ? text.length : e;
      continue;
    }
    if (text.startsWith("/*", i)) {
      const e = text.indexOf("*/", i + 2);
      if (e < 0) fail("a comment that is not closed");
      line += text.slice(i, e).split("\n").length - 1;
      i = e + 2;
      continue;
    }
    if (c === "#" && fresh) {
      const e = text.indexOf("\n", i);
      const row = text.slice(i, e < 0 ? text.length : e);
      const m = /^#\s*define\s+([A-Za-z_]\w*)(?!\w|\()\s*(.*)$/.exec(row);
      if (m && !row.trimEnd().endsWith("\\")) macros.set(m[1], lex(fromBytes(m[2]), new Map()).slice(0, -1));
      else if (!/^#\s*pragma\b/.test(row)) fail(`${/^#\s*\w*/.exec(row)[0]}${/define/.test(row) ? " with parameters" : ""}`);
      i += row.length;
      continue;
    }
    fresh = false;
    const rest = text.slice(i, i + 4096);
    let m;
    if ((m = /^R"([^()\\\s"]{0,16})\(/.exec(rest))) {
      const e = text.indexOf(`)${m[1]}"`, i);
      if (e < 0) fail("a raw text that is not closed");
      const v = text.slice(i + m[0].length, e);
      out.push({ k: "str", v, line });
      line += v.split("\n").length - 1;
      i = e + m[1].length + 2;
    } else if (out.length > 20000) fail("code this long (#define)");
    else if ((m = /^[A-Za-z_]\w*/.exec(rest))) {
      const macro = macros.get(m[0]);
      if (macro) out.push(...expand(macro, macros, new Set([m[0]])).map((t) => ({ ...t, line })));
      else out.push({ k: "id", s: m[0], line });
      i += m[0].length;
    } else if ((m = /^(?:\d|\.\d)(?:'?[\w.]|(?<=[eE])[+-])*/.exec(rest))) {
      // (0x1E+1 is a sum, 1e+1 a number)
      const s = /^0[xXbB]/.test(m[0]) ? /^0[xXbB][0-9a-fA-F']*\w*/.exec(m[0])[0] : m[0];
      try {
        out.push({ k: "num", v: numberToken(s), line });
      } catch (e) {
        fail(e.message);
      }
      i += s.length;
    } else if (c === '"' || c === "'") {
      m = c === '"' ? /^"((?:[^"\\\n]|\\[^])*)"/.exec(text.slice(i, i + 32000)) : /^'((?:[^'\\\n]|\\[^])*)'/.exec(rest);
      if (!m) fail("a quote that is not closed");
      const v = unescape(m[1]);
      if (c === "'" && v.length !== 1) fail(`${m[0]} (one character in single quotes)`);
      out.push({ k: c === '"' ? "str" : "char", v, line });
      i += m[0].length;
    } else {
      const op = OPS.find((o) => text.startsWith(o, i));
      if (!op || op === "#") fail(`the character ${c}`);
      out.push({ k: "op", s: op, line });
      i += op.length;
    }
  }
  out.push({ k: "end", line });
  return out;
}
function expand(tokens, macros, seen) {
  const out = tokens.flatMap((t) => {
    const m = t.k === "id" && !seen.has(t.s) && macros.get(t.s);
    return m ? expand(m, macros, new Set([...seen, t.s])) : [t];
  });
  if (out.length > 5000) throw new Unsupported("a #define this large");
  return out;
}

const BREAK = 1,
  CONTINUE = 2,
  RETURN = 3;
const BINARY = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
// Expressions become functions (f) => value, f being the list of the running function's
// variables; `st` on them is the C++ type when it is known. Statements become
// functions (f) => undefined | BREAK | CONTINUE | RETURN (f.ret: the value).
class Reader {
  constructor(program, source, section, scope) {
    this.p = program;
    this.section = section;
    this.tokens = lex(source, program.macros);
    this.i = 0;
    this.scopes = [scope]; // Map name → { cell } | { slot } | { fn } | { type } | { out }
    this.fn = null; // the function being read: { slots, ret }
  }
  get tok() {
    return this.tokens[this.i];
  }
  fail(what, line = this.tok.line) {
    throw Object.assign(new Unsupported(what), { line });
  }
  is(s, at = 0) {
    const t = this.tokens[Math.min(this.i + at, this.tokens.length - 1)];
    return (t.k === "op" || t.k === "id") && t.s === s;
  }
  eat(s) {
    if (!this.is(s)) return false;
    this.i++;
    return true;
  }
  shown() {
    const t = this.tok;
    return t.k === "end" ? "the end" : t.s ?? (t.k === "num" ? String(t.v.v) : `"${fromBytes(t.v)}"`);
  }
  need(s) {
    if (!this.eat(s)) this.fail(`“${s}” expected before ${this.shown()}`);
  }
  name() {
    const t = this.tok;
    if (t.k !== "id" || KEYWORDS.has(t.s)) this.fail(`a name expected before ${this.shown()}`);
    this.i++;
    return t.s;
  }
  find(name) {
    for (let k = this.scopes.length - 1; k >= 0; k--) {
      const d = this.scopes[k].get(name);
      if (d) return d;
    }
    return null;
  }
  declare(name, d) {
    const scope = this.scopes.at(-1);
    if (scope.has(name) && !scope.get(name).weak) this.fail(`${name} is declared twice`);
    scope.set(name, d);
    return d;
  }
  inScope(fn) {
    this.scopes.push(new Map());
    try {
      return fn();
    } finally {
      this.scopes.pop();
    }
  }
  slot(name) {
    return this.declare(name, { slot: this.fn.slots++ }).slot;
  }

  // ── Types ──
  // A type at this place? (a variable of the same name hides it)
  typeAt(at = 0) {
    const t = this.tokens[this.i + at];
    if (t?.k !== "id") return false;
    if (INT_WORDS.has(t.s) || QUALIFIERS.has(t.s)) return true;
    const d = this.find(t.s);
    return d ? !!d.type : BASIC.has(t.s);
  }
  // → { t, isStatic }: the words, without * and &.
  type() {
    const words = [];
    let t = null,
      isStatic = false;
    for (;;) {
      const x = this.tok;
      if (x.k !== "id") break;
      if (QUALIFIERS.has(x.s)) {
        if (x.s === "static") isStatic = true;
      } else if (!t && INT_WORDS.has(x.s)) words.push(x.s);
      else if (!t && words.length && (x.s === "char" || x.s === "double")) {
        if (x.s === "double") t = DOUBLE;
        else t = words.includes("signed") ? I8 : U8;
      } else if (!t && !words.length) {
        const d = this.find(x.s);
        t = d ? d.type : BASIC.get(x.s);
        if (!t) break;
      } else break;
      this.i++;
    }
    if (!t) {
      if (!words.length) this.fail(`a type expected before ${this.shown()}`);
      const u = words.includes("unsigned");
      const longs = words.filter((w) => w === "long").length;
      t = longs > 1 ? (u ? U64 : I64) : words.includes("short") ? (u ? U16 : I16) : u ? U32 : I32;
    }
    return { t, isStatic };
  }
  // * and & after a type: only const char* and references.
  declarator(t) {
    if (this.eat("*")) {
      while (this.eat("const"));
      if (t !== CHAR || this.is("*")) this.fail("pointers (other than const char*)");
      return { t: CSTR, ref: false };
    }
    if (this.is("&&")) this.fail("&& references");
    return { t, ref: this.eat("&") };
  }
  // [4][2] after a name → sizes (0 = from the list).
  sizes() {
    const out = [];
    while (this.eat("[")) {
      if (this.eat("]")) {
        out.push(0);
        continue;
      }
      const line = this.tok.line;
      const x = this.expression();
      this.need("]");
      let n;
      try {
        n = asInt(x([]));
      } catch (e) {
        this.fail("an array size that is not a constant", line);
      }
      if (!(n > 0)) this.fail("an array without elements", line);
      out.push(n);
    }
    return out;
  }
  arrayType(of, sizes) {
    return sizes.reduceRight((t, n) => ({ k: "array", of: t, n, name: `${t.name}[${n || ""}]` }), of);
  }

  // ── Declarations ──
  // { a, b } or an expression.
  initializer() {
    if (!this.eat("{")) return this.assignment();
    const list = [];
    while (!this.is("}")) {
      list.push(this.initializer());
      if (!this.eat(",")) break;
    }
    this.need("}");
    return { list };
  }
  // Makes a value of type t from an initializer (undefined: zeros).
  maker(t, init) {
    const { rt } = this.p;
    if (t.k === "array") {
      if (init && !init.list) {
        if (t.of !== CHAR || init.st !== CSTR) this.fail("an array made from this");
        const text = init.text;
        if (text === undefined) this.fail("a char array made from this");
        if (!t.n) t.n = text.length + 1;
        if (text.length >= t.n) this.fail(`a text longer than char[${t.n}]`);
        this.p.room(t.n, t.of);
        return () => {
          rt.made(t.n);
          return { t, v: Array.from({ length: t.n }, (_, k) => ({ t: CHAR, v: text.charCodeAt(k) || 0 })) };
        };
      }
      const list = init?.list || [];
      if (!t.n) t.n = list.length;
      if (!t.n) this.fail("an array without a size");
      if (list.length > t.n) this.fail("more values than the array has elements");
      this.p.room(t.n, t.of);
      const make = list.map((x) => this.maker(t.of, x));
      const rest = this.maker(t.of);
      return (f) => {
        rt.made(t.n);
        return { t, v: Array.from({ length: t.n }, (_, k) => (make[k] || rest)(f)) };
      };
    }
    if (t.k === "struct" && (!init || init.list)) {
      const list = init?.list || [];
      if (list.length > t.fields.length) this.fail("more values than the struct has fields");
      const make = t.fields.map((x, k) => [x.name, list[k] ? this.maker(x.t, list[k]) : x.make]);
      return (f) => {
        const v = Object.create(null);
        for (const [name, m] of make) v[name] = m(f);
        return { t, v };
      };
    }
    if (init?.list) {
      if (init.list.length > 1) this.fail("a list of values for one variable");
      init = init.list[0];
    }
    if (init) return (f) => convert(t, init(f));
    if (t === AUTO) this.fail("auto without a value");
    if (t === VOID) this.fail("a void variable");
    if (t === STRING || t === CSTR) return () => ({ t, v: "" });
    if (t === JSON_T) return () => ({ t, v: { body: "" } });
    return () => ZERO(t);
  }
  // type name = value, name2[3]; → a statement (or, at the top, runs at start).
  variables(top) {
    const { t: base, isStatic } = this.type();
    const all = [];
    do {
      const line = this.tok.line;
      const d = this.declarator(base);
      const name = this.name();
      if (top && this.is("(") && !all.length && this.parameters(true)) return this.functionAt(name, d);
      const sizes = this.sizes();
      const t = this.arrayType(d.t, sizes);
      let init;
      if (this.eat("=")) init = this.initializer();
      else if (this.is("{")) init = this.initializer();
      else if (this.eat("(")) {
        const args = this.args();
        init = args.length === 1 ? args[0] : this.construct(d.t, args);
      }
      if (d.ref) {
        if (!init || init.list || sizes.length) this.fail(`the reference ${name} made from this`, line);
        const st = d.t === AUTO ? init.st : d.t;
        const get = (f) => {
          const x = init(f);
          return d.t !== AUTO && x.t !== d.t ? convert(d.t, x) : x;
        };
        if (top) {
          this.declare(name, { cell: get([]), st });
          continue;
        }
        const slot = this.slot(name);
        this.find(name).st = st;
        all.push((f) => void (f[slot] = get(f)));
        continue;
      }
      const make = this.maker(t, init);
      const st = t === AUTO ? init?.st : t;
      if (top || isStatic) {
        // (a static variable is made when first reached)
        const cell = this.declare(name, { cell: top ? this.p.start(() => make([]), line, this.section) : { t, v: 0 }, st }).cell;
        if (!top) {
          let made = false;
          all.push((f) => {
            if (!made) Object.assign(cell, make(f));
            made = true;
          });
        }
        continue;
      }
      const slot = this.slot(name);
      this.find(name).st = st;
      all.push((f) => void (f[slot] = make(f)));
    } while (this.eat(","));
    this.need(";");
    return (f) => {
      for (const x of all) x(f);
    };
  }
  // At "(" of a declaration: parameters of a function (and not values)?
  parameters() {
    return this.is(")", 1) || this.typeAt(1);
  }
  functionAt(name, ret) {
    this.need("(");
    const params = [];
    while (!this.is(")")) {
      if (this.is("void") && this.is(")", 1)) {
        this.i++;
        break;
      }
      const d = this.declarator(this.type().t);
      const p = { ...d, name: this.tok.k === "id" ? this.name() : "" };
      const sizes = this.is("[") ? this.sizes() : [];
      // An array parameter is the caller's array.
      if (sizes.length) Object.assign(p, { ref: true, array: true });
      if (this.eat("=")) p.def = this.assignment();
      params.push(p);
      if (!this.eat(",")) break;
    }
    this.need(")");
    const known = this.scopes[0].get(name);
    if (known && !known.fn && !known.weak) this.fail(`${name} is declared twice`);
    const list = known?.fn || [];
    if (!known?.fn) this.scopes[0].set(name, { fn: list });
    const least = params.filter((p) => !p.def).length;
    let fn = list.find((x) => x.params.length === params.length);
    if (fn?.body) this.fail(`two functions ${name} with ${params.length} values each`);
    if (!fn) list.push((fn = { name, least, params, ret, body: null, slots: 0 }));
    if (this.eat(";")) return () => undefined; // a prototype; the body follows
    fn.params = params.map((p, k) => ({ ...p, def: p.def || fn.params[k].def }));
    const outer = this.fn;
    this.fn = fn;
    this.inScope(() => {
      for (const p of params) if (p.name) this.declare(p.name, { slot: fn.slots++, st: p.array ? undefined : p.t });
      else fn.slots++;
      this.need("{");
      fn.body = this.block();
    });
    this.fn = outer;
    return () => undefined;
  }
  struct() {
    this.need("struct");
    const name = this.name();
    if (!this.is("{")) this.fail("a struct declared without its fields");
    this.i++;
    const t = { k: "struct", name, fields: [] };
    while (!this.eat("}")) {
      const base = this.type().t;
      do {
        const d = this.declarator(base);
        if (d.ref) this.fail("a reference in a struct");
        const field = this.name();
        if (this.is("(")) this.fail("functions in a struct");
        const ft = this.arrayType(d.t, this.sizes());
        const init = this.eat("=") || this.is("{") ? this.initializer() : undefined;
        t.fields.push({ name: field, t: ft, make: this.maker(ft, init) });
        this.p.fields.add(field);
      } while (this.eat(","));
      this.need(";");
    }
    this.declare(name, { type: t });
    if (!this.is(";")) this.fail("variables right after a struct (put them on a line of their own)");
    this.need(";");
  }
  enumeration() {
    this.need("enum");
    const scoped = this.eat("class") || this.eat("struct");
    const name = this.is("{") || this.is(":") ? "" : this.name();
    let t = I32;
    if (this.eat(":")) t = this.type().t;
    this.need("{");
    const values = new Map();
    let next = 0;
    while (!this.is("}")) {
      const key = this.name();
      if (this.eat("=")) next = asInt(this.ternary()([]));
      const cell = { t, v: fit(t, next++) };
      if (scoped) values.set(key, cell);
      else this.declare(key, { cell, st: t });
      values.set(key, cell);
      if (!this.eat(",")) break;
    }
    this.need("}");
    this.need(";");
    if (name) this.declare(name, { type: t, values });
  }
  // The variables box: declarations and functions.
  top() {
    while (this.tok.k !== "end") {
      if (this.eat(";")) continue;
      if (this.is("struct")) this.struct();
      else if (this.is("enum")) this.enumeration();
      else if (this.typeAt()) this.variables(true);
      else this.fail(this.unknown());
    }
  }
  // setup, loop or on message: the inside of a function.
  inside(first = []) {
    const fn = (this.fn = { name: this.section, params: [], ret: { t: VOID }, slots: 0 });
    this.scopes.push(new Map());
    for (const [name, st] of first) this.declare(name, { slot: fn.slots++, st });
    this.scopes.push(new Map());
    const list = [];
    while (this.tok.k !== "end") list.push(this.statement());
    fn.body = this.sequence(list);
    return fn;
  }
  unknown() {
    const t = this.tok;
    if (t.k !== "id") return `${this.shown()} here`;
    return KEYWORDS.has(t.s) ? `“${t.s}”` : `${t.s} (not known in the simulation)`;
  }

  // ── Statements ──
  sequence(list) {
    return (f) => {
      for (let k = 0; k < list.length; k++) {
        const r = list[k](f);
        if (r) return r;
      }
    };
  }
  block() {
    return this.inScope(() => {
      const list = [];
      while (!this.eat("}")) {
        if (this.tok.k === "end") this.fail("a missing }");
        list.push(this.statement());
      }
      return this.sequence(list);
    });
  }
  // Each statement counts as a step and notes its line.
  statement() {
    const line = this.tok.line;
    const { rt } = this.p;
    const section = this.section;
    const run = this.plain();
    return (f) => {
      rt.line = line;
      rt.section = section;
      rt.step();
      return run(f);
    };
  }
  condition() {
    this.need("(");
    const x = this.expression();
    this.need(")");
    return (f) => truthy(x(f));
  }
  plain() {
    if (this.eat(";")) return () => undefined;
    if (this.eat("{")) return this.block();
    if (this.eat("if")) {
      this.eat("constexpr");
      const test = this.condition();
      const yes = this.inScope(() => this.statement());
      const no = this.eat("else") ? this.inScope(() => this.statement()) : null;
      return (f) => (test(f) ? yes(f) : no?.(f));
    }
    const { rt } = this.p;
    if (this.eat("while")) {
      const test = this.condition();
      const body = this.inScope(() => this.statement());
      return (f) => {
        while (test(f)) {
          rt.step();
          const r = body(f);
          if (r === BREAK) break;
          if (r === RETURN) return r;
        }
      };
    }
    if (this.eat("do")) {
      const body = this.inScope(() => this.statement());
      this.need("while");
      const test = this.condition();
      this.need(";");
      return (f) => {
        do {
          rt.step();
          const r = body(f);
          if (r === BREAK) break;
          if (r === RETURN) return r;
        } while (test(f));
      };
    }
    if (this.eat("for")) return this.inScope(() => this.forLoop());
    if (this.eat("switch")) return this.switchOf();
    if (this.eat("break")) return this.need(";"), () => BREAK;
    if (this.eat("continue")) return this.need(";"), () => CONTINUE;
    if (this.eat("return")) {
      const ret = this.fn.ret;
      if (this.eat(";")) return () => RETURN;
      const x = this.is("{") ? this.maker(ret.t, this.initializer()) : this.expression();
      this.need(";");
      if (ret.t === VOID) return (f) => (x(f), RETURN);
      return (f) => {
        const v = x(f);
        f.ret = ret.ref ? v : convert(ret.t, v);
        return RETURN;
      };
    }
    if (this.is("struct")) return this.struct(), () => undefined;
    if (this.is("enum")) return this.enumeration(), () => undefined;
    if (this.declares()) return this.variables(false);
    const x = this.expression();
    this.need(";");
    return (f) => void x(f);
  }
  // A declaration (String s;) and not an expression (String(x).length();)?
  declares() {
    if (!this.typeAt()) return false;
    const next = this.tokens[this.i + 1];
    return !(next.k === "op" && ["(", "::", ".", "{"].includes(next.s));
  }
  forLoop() {
    const { rt } = this.p;
    this.need("(");
    // for (int x : list)
    const start = this.i;
    if (this.declares()) {
      const d = this.declarator(this.type().t);
      if (this.tok.k === "id" && this.is(":", 1)) {
        const slot = this.slot(this.name());
        if (d.t !== AUTO) this.scopes.at(-1).forEach((x) => (x.st = d.t));
        this.need(":");
        const list = this.is("{") ? this.fail("a list written in a for") : this.expression();
        this.need(")");
        const body = this.inScope(() => this.statement());
        return (f) => {
          const all = list(f);
          const items = all.t === STRING ? [...all.v].map((c) => ({ t: CHAR, v: c.charCodeAt(0) })) : all.t.k === "array" ? all.v : null;
          if (!items) throw new Fault("for (… : …) needs an array or a String");
          for (const item of items) {
            rt.step();
            f[slot] = d.ref ? item : convert(d.t, item);
            const r = body(f);
            if (r === BREAK) break;
            if (r === RETURN) return r;
          }
        };
      }
      this.i = start;
    }
    const init = this.eat(";") ? null : this.declares() ? this.variables(false) : this.expression();
    if (init && this.tokens[this.i - 1].s !== ";") this.need(";");
    const test = this.is(";") ? null : this.expression();
    this.need(";");
    const next = this.is(")") ? null : this.expression();
    this.need(")");
    const body = this.inScope(() => this.statement());
    return (f) => {
      for (init?.(f); !test || truthy(test(f)); next?.(f)) {
        rt.step();
        const r = body(f);
        if (r === BREAK) break;
        if (r === RETURN) return r;
      }
    };
  }
  switchOf() {
    this.need("(");
    const x = this.expression();
    this.need(")");
    this.need("{");
    const list = [],
      cases = [];
    let other = -1;
    this.inScope(() => {
      while (!this.eat("}")) {
        if (this.tok.k === "end") this.fail("a missing }");
        if (this.eat("case")) {
          cases.push([this.ternary(), list.length]);
          this.need(":");
        } else if (this.eat("default")) {
          this.need(":");
          other = list.length;
        } else list.push(this.statement());
      }
    });
    return (f) => {
      const v = asNumber(x(f));
      const hit = cases.find(([c]) => Number(asNumber(c(f))) === Number(v));
      const from = hit ? hit[1] : other;
      if (from < 0) return;
      for (let k = from; k < list.length; k++) {
        const r = list[k](f);
        if (r === BREAK) return;
        if (r) return r;
      }
    };
  }

  // ── Expressions ──
  expression() {
    let x = this.assignment();
    while (this.eat(",")) {
      const a = x,
        b = this.assignment();
      x = Object.assign((f) => (a(f), b(f)), { st: b.st });
    }
    return x;
  }
  assignment() {
    const a = this.ternary();
    const op = this.tok.k === "op" && ASSIGN.has(this.tok.s) ? this.tok.s : "";
    if (!op) return a;
    if (a.fixed) this.fail("an assignment to this");
    this.i++;
    if (op === "=" && this.is("{")) this.fail("a list assigned to a variable");
    const b = this.assignment();
    if (op === "=")
      return Object.assign((f) => {
        const v = b(f); // (C++17: the right side first)
        return store(a(f), v);
      }, { st: a.st });
    const real = op.slice(0, -1);
    return Object.assign((f) => {
      const v = b(f),
        to = a(f);
      if (to.out) throw new Fault("an output can only be written (LED = 1;)");
      return store(to, arith(real, to, v));
    }, { st: a.st });
  }
  ternary() {
    const test = this.binary(0);
    if (!this.eat("?")) return test;
    const a = this.assignment();
    this.need(":");
    const b = this.assignment();
    // Both sides have one type: true ? 1 : 2.5 is 1.0.
    let st;
    if (a.st && b.st) {
      if (a.st === b.st) st = a.st;
      else if (a.st.k === "num" && b.st.k === "num") st = common(a.st, b.st);
      else if ([a.st, b.st].includes(STRING)) st = STRING;
    }
    const mixed = st && a.st !== b.st;
    return Object.assign((f) => {
      const v = truthy(test(f)) ? a(f) : b(f);
      return mixed ? convert(st, v) : v;
    }, { st });
  }
  binary(level) {
    if (level === BINARY.length) return this.unary();
    let a = this.binary(level + 1);
    while (this.tok.k === "op" && BINARY[level].includes(this.tok.s)) {
      const op = this.tok.s;
      this.i++;
      const x = a,
        b = this.binary(level + 1);
      if (op === "&&") a = Object.assign((f) => bool(truthy(x(f)) && truthy(b(f))), { st: BOOL });
      else if (op === "||") a = Object.assign((f) => bool(truthy(x(f)) || truthy(b(f))), { st: BOOL });
      else {
        const compares = level === 5 || level === 6;
        const st = compares
          ? BOOL
          : x.st === STRING || b.st === STRING
            ? STRING
            : x.st?.k === "num" && b.st?.k === "num"
              ? level === 7 ? common(x.st, I32) : common(x.st, b.st)
              : undefined;
        a = Object.assign((f) => {
          let v = x(f);
          // x() + y(): y must not change what x gave
          if (v.t.k === "num" || v.t === STRING) v = { t: v.t, v: v.v };
          return arith(op, v, b(f));
        }, { st });
      }
      a.fixed = true;
    }
    return a;
  }
  // A cast (long)x at "("? → its type
  cast() {
    if (!this.is("(") || !this.typeAt(1)) return null;
    const start = this.i;
    this.i++;
    const d = this.declarator(this.type().t);
    if (this.eat(")")) return d.t;
    this.i = start; // (String(x) + y)
    return null;
  }
  unary() {
    const t = this.tok;
    if (t.k === "op") {
      if (t.s === "!") {
        this.i++;
        const x = this.unary();
        return Object.assign((f) => bool(!truthy(x(f))), { st: BOOL, fixed: true });
      }
      if (t.s === "-" || t.s === "+" || t.s === "~") {
        this.i++;
        const x = this.unary();
        return Object.assign((f) => {
          const v = x(f);
          const to = common((asNumber(v), v.t), I32);
          if (t.s === "~" && !to.int) throw new Fault("~ needs a whole number");
          const n = fit(to, v.v);
          return { t: to, v: fit(to, t.s === "-" ? -n : t.s === "~" ? ~n : n) };
        }, { st: x.st?.k === "num" ? common(x.st, I32) : undefined, fixed: true });
      }
      if (t.s === "++" || t.s === "--") {
        this.i++;
        const x = this.unary();
        return Object.assign((f) => {
          const c = x(f);
          return store(c, arith(t.s[0], c, int(1)));
        }, { st: x.st });
      }
      if (t.s === "*" || t.s === "&") this.fail("pointers (* and &)");
      const to = this.cast();
      if (to) {
        const x = this.unary();
        return Object.assign((f) => (to === VOID ? (x(f), VOID_VALUE) : convert(to, x(f))), { st: to, fixed: true });
      }
    }
    if (this.eat("sizeof")) return this.sizeOf();
    return this.postfix();
  }
  bytes(t) {
    if (t.k === "num") return t === BOOL ? 1 : t.int ? t.bits / 8 : t === FLOAT ? 4 : 8;
    if (t.k === "array") return t.n * this.bytes(t.of);
    if (t === CSTR) return 4;
    return this.fail(`sizeof a ${t.name}`);
  }
  sizeOf() {
    let t;
    if (this.is("(") && this.typeAt(1)) {
      this.i++;
      t = this.declarator(this.type().t).t;
      this.need(")");
    } else t = this.unary().st;
    if (!t) this.fail("sizeof of this");
    const n = this.bytes(t);
    return Object.assign(() => ({ t: U32, v: n }), { st: U32, fixed: true });
  }
  args() {
    const list = [];
    while (!this.is(")")) {
      list.push(this.assignment());
      if (!this.eat(",")) break;
    }
    this.need(")");
    return list;
  }
  // String(x, 2), Json(), int(x)
  construct(t, args) {
    if (args.length === 0) {
      const make = this.maker(t, t.k === "array" ? this.fail("this") : undefined);
      return Object.assign(make, { st: t, fixed: true });
    }
    if (t === STRING && args.length === 2) {
      const [x, p] = args;
      return Object.assign((f) => {
        const v = x(f),
          n = asInt(p(f));
        if (!isNum(v)) throw new Fault("String(x, n) needs a number");
        if (!v.t.int) return str(decimals(v.v, n));
        if (n < 2 || n > 36) throw new Fault("String(x, base): the base is 2 to 36");
        return str((n !== 10 && v.t !== I64 ? (v.t.bits === 64 ? v.v : v.v >>> 0) : v.v).toString(n));
      }, { st: STRING, fixed: true });
    }
    if (args.length > 1) this.fail(`${t.name}(…) with ${args.length} values`);
    const x = args[0];
    // (String(true) is "1")
    return Object.assign((f) => convert(t, t === STRING ? ((v) => (v.t === BOOL ? int(v.v) : v))(x(f)) : x(f)), { st: t, fixed: true });
  }
  primary() {
    const t = this.tok;
    const value = (v, text) => Object.assign(() => v, { st: v.t, fixed: true, text });
    if (t.k === "num") return this.i++, value(t.v);
    if (t.k === "char") return this.i++, value({ t: CHAR, v: t.v.charCodeAt(0) });
    if (t.k === "str") {
      let s = "";
      while (this.tok.k === "str") s += this.tokens[this.i++].v;
      return value({ t: CSTR, v: s }, s);
    }
    if (this.eat("(")) {
      const x = this.expression();
      this.need(")");
      return x;
    }
    if (t.k !== "id" || (KEYWORDS.has(t.s) && t.s !== "static_cast")) this.fail(this.unknown());
    if (this.eat("static_cast")) {
      this.need("<");
      const to = this.declarator(this.type().t).t;
      this.need(">");
      this.need("(");
      const x = this.expression();
      this.need(")");
      return Object.assign((f) => convert(to, x(f)), { st: to, fixed: true });
    }
    if (this.typeAt()) {
      const d = this.find(t.s);
      if (d?.values && this.is("::", 1)) {
        this.i += 2;
        const v = d.values.get(this.name());
        if (!v) this.fail(`${t.s}::… with this name`);
        return value(v);
      }
      const { t: to } = this.type();
      if (this.is("{")) {
        const make = this.maker(to, this.initializer());
        return Object.assign(make, { st: to, fixed: true });
      }
      this.need("(");
      return this.construct(to, this.args());
    }
    const d = this.find(t.s);
    if (this.is("(", 1)) {
      if (d && !d.fn && !d.call) this.fail(`a call of ${t.s}`);
      this.i += 2;
      return this.call(t, d, this.args());
    }
    if (d && !d.fn && !d.call) {
      this.i++;
      if (d.slot !== undefined) {
        const s = d.slot;
        return Object.assign((f) => f[s], { st: d.st });
      }
      const cell = d.cell;
      return Object.assign(() => cell, { st: d.st });
    }
    const c = !d && CONSTANTS.get(t.s);
    if (c) return this.i++, value(c);
    return this.fail(this.unknown());
  }
  call(t, d, args) {
    const { rt } = this.p;
    const count = (least, most) => {
      if (args.length < least || args.length > most) this.fail(`${t.s}() with ${args.length} value${args.length === 1 ? "" : "s"}`, t.line);
    };
    if (d?.fn) {
      const fn = d.fn.find((x) => args.length >= x.least && args.length <= x.params.length);
      if (!fn) this.fail(`${t.s}() with ${args.length} value${args.length === 1 ? "" : "s"}`, t.line);
      return Object.assign((f) => {
        const values = fn.params.map((p, k) => {
          const x = (args[k] || p.def)(f);
          if (p.array) return x;
          return p.ref && x.t === p.t ? x : convert(p.t, x);
        });
        return rt.enter(fn, values, t.s);
      }, { st: fn.ret.t === VOID ? undefined : fn.ret.t, fixed: !fn.ret.ref });
    }
    const own = d?.call || FUNCTIONS.get(t.s);
    if (!own) {
      this.i -= 1;
      throw Object.assign(new Unsupported(`${t.s}() (not known in the simulation)`), { line: t.line });
    }
    const [least, most, run, st] = own;
    count(least, most);
    return Object.assign((f) => run(rt, args.map((a) => a(f))), { st, fixed: true });
  }
  postfix() {
    let x = this.primary();
    for (;;) {
      const t = this.tok;
      if (t.k !== "op") return x;
      const a = x;
      if (t.s === "++" || t.s === "--") {
        this.i++;
        x = Object.assign((f) => {
          const c = a(f),
            before = { t: c.t, v: c.v };
          store(c, arith(t.s[0], c, int(1)));
          return before;
        }, { st: a.st, fixed: true });
      } else if (this.eat("[")) {
        const k = this.expression();
        this.need("]");
        x = Object.assign((f) => {
          const list = a(f),
            i = asInt(k(f));
          if (list.t.k === "array") {
            if (i < 0 || i >= list.v.length) throw new Fault(`element ${i} of an array with ${list.v.length}`);
            return list.v[i];
          }
          if (list.t !== STRING && list.t !== CSTR) throw new Fault(`[ ] on a ${list.t.name}`);
          const c = { t: CHAR };
          Object.defineProperty(c, "v", {
            get: () => list.v.charCodeAt(i) || 0,
            set: (v) => {
              if (list.t !== STRING) throw new Fault("a const char* text cannot be changed");
              if (i >= 0 && i < list.v.length) list.v = list.v.slice(0, i) + String.fromCharCode(v) + list.v.slice(i + 1);
            },
          });
          return c;
        }, { st: a.st?.k === "array" ? a.st.of : a.st === STRING || a.st === CSTR ? CHAR : undefined });
      } else if (this.eat(".")) {
        const name = this.name();
        if (this.eat("(")) {
          const args = this.args();
          const m = TEXT_METHODS.get(name) || JSON_METHODS.get(name);
          if (!m) this.fail(`.${name}()`, t.line);
          if (args.length < m[0] || args.length > m[1]) this.fail(`.${name}() with ${args.length} values`, t.line);
          const st = a.st === JSON_T && name !== "text" ? JSON_T : ["substring", "text"].includes(name) ? STRING : undefined;
          x = Object.assign((f) => {
            const self = a(f);
            const own = self.t === STRING ? TEXT_METHODS.get(name) : self.t === JSON_T ? JSON_METHODS.get(name) : null;
            if (!own) throw new Fault(`.${name}() on a ${self.t.name}`);
            return own[2](self, args.map((g) => g(f)));
          }, { st, fixed: true });
        } else {
          if (!this.p.fields.has(name)) this.fail(`.${name}`, t.line);
          x = Object.assign((f) => {
            const self = a(f);
            if (self.t.k !== "struct" || !self.v[name]) throw new Fault(`.${name} on a ${self.t.name}`);
            return self.v[name];
          }, { st: a.st?.fields?.find((q) => q.name === name)?.t });
        }
      } else if (t.s === "->" || t.s === "::") this.fail(t.s === "->" ? "pointers (->)" : "::");
      else return x;
    }
  }
}

// What a running node may use: steps, time, memory.
class Run {
  constructor(clock, began = clock()) {
    this.clock = clock; // () → ms
    this.began = began; // when the chip started: millis() is the same in all its nodes
    this.waited = 0; // ms of delay() in this run
    this.asked = 0; // times millis() was called in this run
    this.depth = 0;
    this.reset();
  }
  reset() {
    this.steps = 0;
    this.cells = 0;
    this.asked = 0;
    this.waited = 0;
    this.started = Date.now();
  }
  // delay() does not stop the PC: the node's own time moves on, and what it sends
  // afterwards goes out later. So does a loop that waits by asking millis() again and
  // again.
  now() {
    if (++this.asked > 1000) this.waited++;
    return this.clock() - this.began + this.waited;
  }
  wait(ms) {
    if (!(ms >= 0)) return;
    this.waited += ms;
    if (this.waited > 3600000) throw new Fault("delay() of more than an hour");
  }
  step() {
    if (++this.steps & 255) return;
    const ms = Date.now() - this.started;
    if (ms > 4 * LIMIT.ms || (ms > LIMIT.ms && this.steps > LIMIT.steps))
      throw new Fault("it does not end (an endless loop?)");
  }
  made(n) {
    if ((this.cells += n) > LIMIT.runCells) throw new Fault("too many array elements");
  }
  enter(fn, values) {
    if (!fn.body) throw new Fault(`${fn.name}() has no body`);
    if (++this.depth > LIMIT.depth) throw new Fault(`${fn.name}() calls itself too many times`);
    const { line, section } = this;
    let done = false;
    try {
      this.step();
      const f = values;
      f.ret = undefined;
      fn.body(f);
      if (fn.ret.t !== VOID && !f.ret) throw new Fault(`${fn.name}() ended without return`);
      done = true;
      return fn.ret.t === VOID ? VOID_VALUE : f.ret;
    } finally {
      this.depth--;
      // (an error keeps the line it happened on)
      if (done) Object.assign(this, { line, section });
    }
  }
}
const REPORT = "\0report"; // send()'s `to` for message(x): a line to the terminal
const SECTION_NAMES = { vars: "variables", setup: "setup", message: "on message", loop: "loop", error: "on error", shared: "shared variables", library: "ready-made functions" };
const says = (e, section, line) => `${SECTION_NAMES[section] || section}, line ${line}: ${e.message}`;

// The code of one node. shared: a Map from sharedScope(); inputs: [{ name, type }];
// outputs: [names]; send(text, to, msg): to = output name or null, text in normal
// (not byte) form; nodered: with msg and sendMsg(). Throws Unsupported.
// fileRead(), fileAppend(), … as lib/sdfw.js has them on the board, on files (a Map
// path → bytes). FILE_LIMIT: all files together, as a small card would fill up.
const FILE_LIMIT = 1 << 20;
const FILE_READ_MAX = 16384;
function fileFunctions(files) {
  const at = (x) => {
    const p = textOf(x);
    return p.startsWith("/") ? p : "/" + p;
  };
  const used = () => [...files.values()].reduce((n, s) => n + s.length, 0);
  const put = (p, text, append) => {
    const before = files.get(p) || "";
    const next = append ? before + text : text;
    if (used() - before.length + next.length > FILE_LIMIT) return bool(0); // the card is full
    files.set(p, next);
    return bool(1);
  };
  // Lines without their endings; a last line ending in \n adds no empty line.
  const lines = (p) => {
    const s = files.get(p);
    if (!s) return [];
    const list = s.split("\n").map((l) => l.replace(/\r$/, ""));
    if (list.at(-1) === "") list.pop();
    return list;
  };
  const list = (dir) => {
    const base = dir.endsWith("/") ? dir : dir + "/";
    const names = new Set();
    for (const p of files.keys())
      if (p.startsWith(base)) {
        const rest = p.slice(base.length);
        const k = rest.indexOf("/");
        names.add(k < 0 ? rest : rest.slice(0, k + 1));
      }
    return [...names].join(",");
  };
  return new Map(
    Object.entries({
      sdReady: [0, 0, () => bool(1), BOOL],
      fileWrite: [2, 2, (rt, [p, x]) => put(at(p), outText(x), false), BOOL],
      fileAppend: [2, 2, (rt, [p, x]) => put(at(p), outText(x), true), BOOL],
      fileRead: [1, 1, (rt, [p]) => str((files.get(at(p)) || "").slice(0, FILE_READ_MAX)), STRING],
      fileReadLine: [2, 2, (rt, [p, n]) => str(lines(at(p))[asInt(n)] ?? ""), STRING],
      fileLines: [1, 1, (rt, [p]) => int(lines(at(p)).length), I32],
      fileExists: [1, 1, (rt, [p]) => bool(files.has(at(p))), BOOL],
      fileSize: [1, 1, (rt, [p]) => int(files.has(at(p)) ? files.get(at(p)).length : -1), I32],
      fileRemove: [1, 1, (rt, [p]) => bool(files.delete(at(p))), BOOL],
      fileRename: [2, 2, (rt, [a, b]) => {
        const from = at(a), to = at(b);
        if (!files.has(from) || files.has(to)) return bool(0);
        files.set(to, files.get(from));
        files.delete(from);
        return bool(1);
      }, BOOL],
      fileList: [0, 1, (rt, [d]) => str(list(d ? at(d) : "/")), STRING],
    }),
  );
}
class CppNode {
  constructor({ code, inputs = [], outputs = [], shared = new Map(), nodered = false, send, clock = Date.now, began = clock(), files = null, cameraPublish = null }) {
    this.onlyNew = code.trigger === "change"; // onChange()
    this.was = new Map(); // input → its last value
    code = codelib.prepare(code); // every(), startTimer(), … (the same C++ as on the board)
    this.rt = new Run(clock, began);
    this.send = send;
    this.macros = new Map();
    this.fields = new Set();
    this.size = 0;
    this.texts = 0;
    const scope = (this.scope = new Map());
    const give = (name, d) => scope.set(name, d);
    this.from = { t: STRING, v: "" };
    this.msg = { t: STRING, v: "{}" };
    give("from", { cell: this.from, st: STRING });
    const out = (to) => (text) => this.send(fromBytes(text), to, fromBytes(this.msg.v));
    give("send", {
      call: [1, 2, (rt, [x, places]) => {
        out(null)(places ? decimals(asNumber(x), asInt(places)) : outText(x));
        return VOID_VALUE;
      }],
    });
    if (nodered) {
      give("msg", { cell: this.msg, st: STRING });
      give("sendMsg", {
        call: [1, 1, (rt, [m]) => (this.send(null, null, fromBytes(textOf(m))), VOID_VALUE)],
      });
    }
    // message(x), error(text) and errorText (names of the code's own hide them).
    this.errorText = { t: STRING, v: "" };
    give("errorText", { cell: this.errorText, st: STRING, weak: true });
    give("message", { call: [1, 1, (rt, [x]) => (out(REPORT)(outText(x)), VOID_VALUE)], weak: true });
    give("error", { call: [1, 1, (rt, [x]) => (this.error(textOf(x)), VOID_VALUE)], weak: true });
    // The SD card's file functions (lib/sdfw.js), on files kept in memory: one Map
    // (path → bytes) for every C/C++ node of the chip.
    if (files) for (const [name, call] of fileFunctions(files)) give(name, { call, weak: true });
    // cameraPublish(topic): the runtime sends the simulated Camera's picture (lib/runtime.js).
    if (cameraPublish)
      give("cameraPublish", { call: [1, 1, (rt, [t]) => bool(cameraPublish(fromBytes(textOf(t))) ? 1 : 0), BOOL], weak: true });
    // (names the code declares itself hide shared ones, as on the board)
    for (const [name, d] of shared) if (!scope.has(name)) give(name, { ...d, weak: true });
    for (const name of outputs) {
      const cell = { t: { k: "output", name: "output" }, v: 0, out: out(name) };
      give(name, { cell });
    }
    this.inputs = new Map();
    for (const { name, type } of inputs) {
      const t = type === "int" ? I32 : BASIC.get(type) || STRING;
      const cell = t === STRING ? { t, v: "" } : ZERO(t);
      this.inputs.set(name, cell);
      give(name, { cell, st: t });
    }
    const read = (section, fn) => {
      try {
        return fn(new Reader(this, String(code[section] || ""), section, scope));
      } catch (e) {
        throw explained(e, section, this.rt, true);
      }
    };
    read("library", (r) => r.top());
    read("vars", (r) => r.top());
    this.parts = {
      setup: read("setup", (r) => r.inside()),
      message: read("message", (r) => r.inside([["value", STRING]])),
      loop: read("loop", (r) => r.inside()),
      error: read("error", (r) => r.inside()),
    };
    // onError(), and the silence of inputs when the code declares signalTimeout.
    this.handler = /\S/.test(stripped(code.error));
    this.timeout = this.handler && inputs.length && /\bsignalTimeout\s*[={]/.test(stripped(code.vars)) ? scope.get("signalTimeout")?.cell : null;
    this.seen = new Map(inputs.map((x) => [x.name, { at: clock(), lost: false }]));
    this.clock = clock;
    this.hasLoop = !!this.timeout || this.parts.loop.slots > 0 || /\S/.test(stripped(code.loop));
  }
  // Memory of the variables and arrays, counted while reading the code.
  room(n, of) {
    const w = weight(of);
    this.size += n * w.cells;
    this.texts += n * w.texts;
    if (this.size > LIMIT.cells) throw new Unsupported(`arrays of more than ${LIMIT.cells} elements`);
    if (this.texts > LIMIT.texts) throw new Unsupported(`more than ${LIMIT.texts} Strings in arrays`);
  }
  // The start value of a variable of the node.
  start(make, line, section) {
    Object.assign(this.rt, { line, section });
    return make();
  }
  // Runs a section. Returns the ms it waited in delay(). Throws Error (a Fault, told
  // with its place).
  run(section, values = []) {
    const { rt } = this;
    // A value that comes back while the code is sending: part of the same run.
    const nested = rt.busy;
    if (!nested) rt.reset();
    rt.busy = true;
    const at = { line: rt.line, section: rt.section };
    try {
      rt.enter(this.parts[section], values);
      return rt.waited;
    } catch (e) {
      throw explained(e, section, rt);
    } finally {
      rt.busy = nested;
      if (nested) Object.assign(rt, at);
      else rt.depth = 0;
    }
  }
  // error("text"): runs onError(), but not again from inside it.
  error(text) {
    if (this.inError) return;
    this.inError = true;
    this.errorText.v = text;
    try {
      if (this.handler) this.run("error");
      else this.send(fromBytes(text), REPORT, "{}");
    } finally {
      this.inError = false;
    }
  }
  // A problem outside the code (MqttLost): onError(), with `from` empty.
  system(text) {
    this.msg.v = "{}";
    const before = this.from.v;
    this.from.v = "";
    this.error(text);
    this.from.v = before;
    return this.rt.waited;
  }
  // Inputs that sent nothing for signalTimeout ms: once each, until they send again.
  watch() {
    let waited = 0;
    const limit = this.timeout ? Number(this.timeout.v) : 0;
    if (!(limit > 0)) return 0;
    for (const [name, s] of this.seen) {
      if (s.lost || this.clock() - s.at < limit) continue;
      s.lost = true;
      const before = this.from.v;
      this.from.v = name;
      this.error("NoSignalDetected");
      waited = Math.max(waited, this.rt.waited);
      this.from.v = before;
    }
    return waited;
  }
  setup() {
    this.msg.v = "{}";
    return this.run("setup");
  }
  loop() {
    this.msg.v = "{}";
    // (after a delay() in onError(), loop() has its turn in the next pass)
    return this.watch() || this.run("loop");
  }
  // A value arrived from the input of this name ("" = none).
  message(text, from = "", msg = "{}") {
    const bytes = toBytes(text);
    this.msg.v = toBytes(msg);
    const cell = this.inputs.get(from);
    if (cell) Object.assign(this.seen.get(from), { at: this.clock(), lost: false });
    if (cell && this.onlyNew) {
      if (this.was.get(from) === bytes) return undefined;
      this.was.set(from, bytes);
    }
    if (cell)
      cell.v = cell.t === STRING ? bytes : cell.t === BOOL ? (boolText(bytes) ? 1 : 0) : cell.t === I32 ? intText(bytes) : fit(cell.t, doubleText(bytes));
    this.from.v = cell ? from : "";
    return this.run("message", [{ t: STRING, v: bytes }]);
  }
}
// What one value of a type holds: { cells, texts }.
function weight(t) {
  if (t.k === "array") {
    const w = weight(t.of);
    return { cells: t.n * w.cells, texts: t.n * w.texts };
  }
  if (t.k !== "struct") return { cells: 1, texts: t === STRING || t === CSTR || t === JSON_T ? 1 : 0 };
  const all = t.fields.map((x) => weight(x.t));
  return { cells: all.reduce((n, w) => n + w.cells, 1), texts: all.reduce((n, w) => n + w.texts, 0) };
}
const stripped = (code) => String(code || "").replace(/\/\*[^]*?\*\/|\/\/.*/g, "");
// The error with its place; a stack overflow or a mistake of the interpreter is told
// as "cannot run" and never passes on as something else.
function explained(e, section, rt, reading = false) {
  if (e.told) return e;
  const known = e instanceof Unsupported || e instanceof Fault;
  const place = e instanceof Unsupported ? [section, e.line || 1] : [rt.section || section, rt.line || 1];
  const what = known ? e : { message: e instanceof RangeError ? "too deeply nested" : `cannot run this (${e.message})` };
  return Object.assign(new (reading ? Unsupported : Fault)(says(what, ...place)), { told: true });
}
// The variables all C/C++ nodes of a chip share, from their declarations.
function sharedScope(decls) {
  const scope = new Map();
  const program = { rt: new Run(Date.now), macros: new Map(), fields: new Set(), size: 0, texts: 0, room: CppNode.prototype.room, start: CppNode.prototype.start };
  try {
    new Reader(program, decls.join("\n"), "shared", scope).top();
  } catch (e) {
    throw explained(e, "shared", program.rt, true);
  }
  return scope;
}
module.exports = { REPORT, CppNode, sharedScope, Unsupported, Fault };
