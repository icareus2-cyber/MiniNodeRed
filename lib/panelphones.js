// Two phones for a control panel. "home", the passive phone 被動手機, stands beside the board and reaches it by
// Bluetooth; "away", the active phone 主動手機, is the one that controls: what it asks goes to this server, to the phone at
// home, to the board, and the board's answer comes back the same way.
//
// Each phone has an address of its own (/p/<token>), good once and for a day. Opening it
// asks "Use this phone?" (a GET changes nothing: chat apps open links to preview them);
// Yes gives that phone a cookie, and the address is spent. The cookie opens this one panel
// and nothing else; the database keeps only its hash. A new address removes the phone
// that had the place.
//
// Every link has a reference number (482-913), shown on the phone and to the owner, to tell
// many phones apart. It is only a name: knowing it opens nothing.
const { randomBytes, randomInt, createHash } = require("node:crypto");
const L = require("../public/control/boardlink");

const PLACES = ["home", "away"];
const DAY = 864e5;
const COOKIE_S = 400 * 24 * 3600; // what browsers keep at most
const LOOK_MS = 12_000; // the phone that looks says so again every 5 s
const ANSWER_MS = 5000; // the passive phone says that the board got it
const fail = (status, message) => Object.assign(Error(message), { status });
const hash = (t) => createHash("sha256").update(String(t)).digest("hex");
const token = () => randomBytes(24).toString("base64url");
const day = (back = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const isPlace = (p) => PLACES.includes(p);
const cookieName = (panel, place) => `mf_phone_${place}_${String(panel).replace(/[^A-Za-z0-9]/g, "").slice(0, 16)}`;

class PanelPhones {
  constructor(db) {
    this.db = db;
    // Not one of store.js's numbered migrations: an older version of Microflow opens the
    // same database and leaves this table alone.
    db.exec(`CREATE TABLE IF NOT EXISTS panel_phones (
      panel TEXT NOT NULL REFERENCES control_panels(id) ON DELETE CASCADE,
      place TEXT NOT NULL,
      token TEXT,
      token_hash TEXT NOT NULL,
      until INTEGER NOT NULL,
      cookie_hash TEXT,
      joined TEXT,
      ref TEXT,
      PRIMARY KEY (panel, place))`);
    const has = new Set(db.prepare("PRAGMA table_info(panel_phones)").all().map((c) => c.name));
    for (const c of ["ref", "seen"]) if (!has.has(c)) db.exec(`ALTER TABLE panel_phones ADD COLUMN ${c} TEXT`);
    // How much each linked phone sent (up) and got (down) a day, in bytes; cam: the part of
    // it that was camera pictures. By the number of the link, and gone with it.
    db.exec(`CREATE TABLE IF NOT EXISTS panel_phone_use (
      ref TEXT NOT NULL,
      day TEXT NOT NULL,
      up INTEGER NOT NULL,
      down INTEGER NOT NULL,
      cam INTEGER NOT NULL,
      PRIMARY KEY (ref, day))`);
    this.q = {
      list: db.prepare("SELECT * FROM panel_phones WHERE panel = ?"),
      get: db.prepare("SELECT * FROM panel_phones WHERE panel = ? AND place = ?"),
      byToken: db.prepare("SELECT * FROM panel_phones WHERE token_hash = ?"),
      put: db.prepare("INSERT OR REPLACE INTO panel_phones (panel, place, token, token_hash, until, ref) VALUES (?,?,?,?,?,?)"),
      refs: db.prepare("SELECT 1 FROM panel_phones WHERE ref = ?"),
      byRef: db.prepare("SELECT * FROM panel_phones WHERE ref = ?"),
      del: db.prepare("DELETE FROM panel_phones WHERE panel = ? AND place = ?"),
      seen: db.prepare("UPDATE panel_phones SET seen = ? WHERE ref = ?"),
      addUse: db.prepare("INSERT INTO panel_phone_use (ref, day, up, down, cam) VALUES (?,?,?,?,?) ON CONFLICT (ref, day) DO UPDATE SET up = up + excluded.up, down = down + excluded.down, cam = cam + excluded.cam"),
      use: db.prepare("SELECT COALESCE(SUM(up),0) AS up, COALESCE(SUM(down),0) AS down, COALESCE(SUM(cam),0) AS cam FROM panel_phone_use WHERE ref = ? AND day >= ?"),
      delUse: db.prepare("DELETE FROM panel_phone_use WHERE ref = ?"),
      all: db.prepare("SELECT x.panel, x.place, x.joined, x.ref, x.seen, p.name FROM panel_phones x JOIN control_panels p ON p.id = x.panel WHERE x.cookie_hash IS NOT NULL ORDER BY x.joined DESC"),
      // Only one of two phones that press Yes together gets the place.
      join: db.prepare("UPDATE panel_phones SET token = NULL, cookie_hash = ?, joined = ? WHERE token_hash = ? AND token IS NOT NULL AND until > ?"),
    };
    // Phones linked before there were numbers get one.
    for (const r of db.prepare("SELECT panel, place FROM panel_phones WHERE ref IS NULL").all()) db.prepare("UPDATE panel_phones SET ref = ? WHERE panel = ? AND place = ?").run(this.newRef(), r.panel, r.place);
    db.exec("DELETE FROM panel_phone_use WHERE ref NOT IN (SELECT ref FROM panel_phones)"); // (of panels deleted since)
    this.used = new Map(); // ref → bytes not written yet
    this.write = db.transaction(() => {
      for (const [ref, u] of this.used) this.q.addUse.run(ref, day(), u.up, u.down, u.cam), this.q.seen.run(new Date().toISOString(), ref);
      this.used.clear();
    });
    setInterval(() => this.flush(), 15_000).unref();
    this.rooms = new Map(); // panel id → { lines: Set, values: Map, seq: Map, board }
    this.waiting = new Map(); // order number → done(ok)
    this.number = 0;
    this.kept = new Map(); // panel id → widget → value: switches that no board answers for
  }
  // A number that no other link has now.
  newRef() {
    for (;;) {
      const n = String(randomInt(100000, 1000000)), ref = n.slice(0, 3) + "-" + n.slice(3);
      if (!this.q.refs.get(ref)) return ref;
    }
  }
  // Every linked phone of the panels in ids: number, panel, place, since when, here now.
  linked(ids) {
    return this.q.all.all().filter((r) => ids.has(r.panel)).map((r) => ({ ...r, here: this.presence(r.panel)[r.place], use: { today: this.q.use.get(r.ref, day()), month: this.q.use.get(r.ref, day(29)), total: this.q.use.get(r.ref, "") } }));
  }
  // ── Data used ──
  // Counts one request of a linked phone: what came in, and what goes out until it ends.
  meter(req, res, panel, place) {
    const ref = this.q.get.get(panel, place)?.ref;
    if (!ref) return;
    const cam = /\/picture$/.test(req.path);
    const add = (up, down) => {
      const u = this.used.get(ref) || { up: 0, down: 0, cam: 0 };
      u.up += up;
      u.down += down;
      if (cam) u.cam += up + down;
      this.used.set(ref, u);
    };
    add(Number(req.headers["content-length"]) || 0, 0);
    for (const name of ["write", "end"]) {
      const was = res[name].bind(res);
      res[name] = (chunk, ...rest) => {
        if (typeof chunk === "string" || Buffer.isBuffer(chunk)) add(0, Buffer.byteLength(chunk));
        return was(chunk, ...rest);
      };
    }
  }
  flush() {
    if (!this.used.size || !this.db.open) return;
    // (a link removed meanwhile is not written again)
    for (const ref of [...this.used.keys()]) if (!this.q.refs.get(ref)) this.used.delete(ref);
    this.write();
  }
  // Removes a link by its number, both: the other phone of the panel too. The phone is out
  // at once; its cookie opens nothing any more.
  remove(ref, both = false) {
    const row = this.q.byRef.get(ref);
    if (!row) return false;
    for (const place of both ? PLACES : [row.place]) this.unlink(row.panel, place);
    return true;
  }
  unlink(panel, place) {
    const row = this.q.get.get(panel, place);
    if (!row) return;
    this.used.delete(row.ref);
    this.q.delUse.run(row.ref);
    this.q.del.run(panel, place);
    this.drop(panel, place);
  }
  // ── Addresses ──
  // Both places, each with its address while it is not used. renew: a new address for one.
  addresses(panel, renew) {
    for (const place of PLACES) {
      const row = this.q.get.get(panel, place);
      if (row && place !== renew && (row.cookie_hash || row.until > Date.now())) continue;
      if (row) this.unlink(panel, place);
      const t = token();
      this.q.put.run(panel, place, t, hash(t), Date.now() + DAY, this.newRef());
    }
    return this.phones(panel);
  }
  phones(panel) {
    const here = this.presence(panel);
    return PLACES.map((place) => {
      const row = this.q.get.get(panel, place);
      const joined = !!row?.cookie_hash;
      return { place, ref: row?.ref || null, joined: joined ? row.joined : null, here: here[place], path: !joined && row?.token && row.until > Date.now() ? "/p/" + row.token : null, until: joined ? null : row?.until || null };
    });
  }
  // The address someone opened: { panel, place, state: "new" | "used" | "old" } or null.
  look(t) {
    const row = this.q.byToken.get(hash(t));
    if (!row) return null;
    return { panel: row.panel, place: row.place, state: row.cookie_hash ? "used" : row.until > Date.now() ? "new" : "old" };
  }
  // Yes: the address is spent; returns the cookie for this phone, or null when too late.
  join(t) {
    const secret = token();
    if (!this.q.join.run(hash(secret), new Date().toISOString(), hash(t), Date.now()).changes) return null;
    const { panel, place } = this.q.byToken.get(hash(t));
    this.tell(panel);
    return { panel, place, name: cookieName(panel, place), secret };
  }
  setCookie(res, name, secret, https) {
    res.append("Set-Cookie", `${name}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_S}${https ? "; Secure" : ""}`);
  }
  // Is this phone the one of that place?
  known(cookies, panel, place) {
    if (!isPlace(place)) return false;
    const secret = cookies[cookieName(panel, place)];
    const row = secret && this.q.get.get(String(panel), place);
    return !!row?.cookie_hash && row.cookie_hash === hash(secret);
  }
  // ── The phones that are here now ──
  room(panel) {
    if (!this.rooms.has(panel)) this.rooms.set(panel, { lines: new Set(), values: new Map(), seq: new Map(), board: false, tests: 0, cam: false, gps: {}, look: null, pic: null, gyro: null, pair: "" });
    return this.rooms.get(panel);
  }
  presence(panel) {
    const r = this.rooms.get(panel), has = (p) => !!r && [...r.lines].some((l) => l.place === p);
    return { home: has("home"), away: has("away"), board: !!r?.board, pair: (!r?.board && r?.pair) || "" };
  }
  tell(panel, event = { kind: "phones", ...this.presence(panel) }, but = null) {
    for (const l of this.rooms.get(panel)?.lines || []) if (l !== but) l.write(event);
  }
  // place: "home", "away", or "owner" (the page of the panel's owner). Returns leave().
  attach(panel, place, write, end = () => {}) {
    const r = this.room(panel), line = { place, write, end };
    r.lines.add(line);
    this.tell(panel);
    for (const [id, value] of new Map([...(this.kept.get(panel) || []), ...r.values])) write({ kind: "board", id, value });
    if (isPlace(place)) {
      write({ kind: "me", ref: this.q.get.get(panel, place)?.ref || "" });
      write({ kind: "cam", on: r.cam });
      for (const p of PLACES) if (p !== place && r.gps[p]) write({ kind: "gps", place: p, at: r.gps[p] });
      if (place === "home" && r.look) write({ kind: "look", on: true, facing: r.look.facing });
    }
    // The passive phone knows by these how old an order is when it arrives.
    const clock = place === "home" && setInterval(() => write({ kind: "clock", t: Date.now() }), 5000);
    if (clock) write({ kind: "clock", t: Date.now() }), clock.unref?.();
    return () => {
      clearInterval(clock);
      if (!r.lines.delete(line)) return;
      // A phone that is gone shares nothing: its picture and its place are not kept.
      if (isPlace(place) && !this.presence(panel)[place]) {
        if (place === "home") {
          this.boardGone(r);
          this.camera(panel, false);
        } else this.lookAt(panel, false), this.gyroAsk(panel, false);
        this.position(panel, place, null);
      }
      this.tell(panel);
      if (!r.lines.size) this.rooms.delete(panel);
    };
  }
  // The active phone starts the connection of the passive one with the ESP32, or allows it
  // there in place of Button 1. Resolves how it goes: allowed, looking, tap, connected.
  async pair(panel) {
    const home = [...(this.rooms.get(panel)?.lines || [])].filter((l) => l.place === "home").at(-1);
    if (!home) throw fail(409, "The passive phone is not open: open its page there.");
    const say = await this.ask(panel, home, { kind: "pair" });
    if (!say) throw fail(504, "The passive phone did not answer: is its page open and its screen on?");
    return { ok: true, say: say === true ? "" : say };
  }
  boardGone(r) {
    r.board = false;
    r.values.clear();
  }
  // The place got a new address: the phone that had it is out at once.
  drop(panel, place) {
    for (const l of [...(this.rooms.get(panel)?.lines || [])]) if (l.place === place) l.write({ kind: "out" }), l.end();
  }
  // ── What the phones share: the camera of the one at home, and where each is ──
  // Only what the person allowed on that phone, only while its page is open, and only in
  // memory: the last picture and the last position, nothing in the database.
  toOther(panel, place, event) {
    for (const l of this.rooms.get(panel)?.lines || []) if (isPlace(l.place) && l.place !== place) l.write(event);
  }
  camera(panel, on) {
    const r = this.rooms.get(panel);
    if (!r) return { ok: false };
    r.cam = on;
    if (!on) r.pic = null;
    this.toOther(panel, "home", { kind: "cam", on });
    return { ok: true };
  }
  // The other phone looks (again every few seconds) or stops.
  lookAt(panel, on, facing) {
    const r = this.rooms.get(panel);
    if (!r) return { ok: false };
    clearTimeout(r.look?.timer);
    const side = facing === "user" ? "user" : "environment", was = r.look;
    r.look = on ? { facing: side, timer: setTimeout(() => this.lookAt(panel, false), LOOK_MS) } : null;
    r.look?.timer.unref?.();
    if (!on) r.pic = null;
    if (!!was !== !!on || (on && was.facing !== side)) this.toOther(panel, "away", { kind: "look", on: !!on, facing: side });
    return { ok: true };
  }
  // The angles of a phone for the ESP32: those of the active phone pass through here (gyro),
  // those of the passive one are asked for (gyroAsk, again every few seconds).
  gyro(panel, v) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => Number.isInteger(n) && Math.abs(n) <= 360)) throw fail(400, "These are not angles.");
    if (!this.presence(panel).home) throw fail(409, "The passive phone is not open: open its page there.");
    this.toOther(panel, "away", { kind: "gyro", v, t: Date.now() });
    return { ok: true };
  }
  gyroAsk(panel, on) {
    const r = this.rooms.get(panel);
    if (!r) return { ok: false };
    if (on && !this.presence(panel).home) throw fail(409, "The passive phone is not open: open its page there.");
    const was = !!r.gyro;
    clearTimeout(r.gyro);
    r.gyro = on ? setTimeout(() => this.gyroAsk(panel, false), LOOK_MS) : null;
    r.gyro?.unref?.();
    if (was !== !!on) this.toOther(panel, "away", { kind: "gyroAsk", on: !!on });
    return { ok: true };
  }
  picture(panel, body) {
    const r = this.rooms.get(panel);
    if (!r?.cam || !r.look) throw fail(409, "Nobody looks now.");
    if (!Buffer.isBuffer(body) || body.length < 100 || body[0] !== 0xff || body[1] !== 0xd8) throw fail(400, "This is not a JPEG picture.");
    r.pic = { n: ++this.number, body, time: Date.now() };
    this.toOther(panel, "home", { kind: "eye", n: r.pic.n });
    return { ok: true };
  }
  position(panel, place, at) {
    const r = this.rooms.get(panel);
    if (!r) return { ok: false };
    const n = (v, max) => (typeof v === "number" && Math.abs(v) <= max ? v : null);
    const lat = n(at?.lat, 90), lon = n(at?.lon, 180);
    if (at && (lat === null || lon === null)) throw fail(400, "This is not a position.");
    if (!at && !r.gps[place]) return { ok: true };
    r.gps[place] = at ? { lat, lon, acc: Math.round(Math.abs(n(at.acc, 1e7) ?? 0)), time: Date.now() } : null;
    this.toOther(panel, place, { kind: "gps", place, at: r.gps[place] });
    return { ok: true };
  }
  // ── Orders and values ──
  // What a widget on a pin sends to the board, checked (the same as board.js use()).
  static valueOf(w, input) {
    if (["button"].includes(w.type)) return input?.down ? "1" : "0";
    if (["slider", "setpoint"].includes(w.type)) {
      const n = input?.value === null || input?.value === "" ? NaN : Number(input?.value), { min, max } = L.range(w);
      if (!Number.isFinite(n) || n < min || n > max) throw fail(400, `Enter a number from ${min} to ${max}.`);
      return String(n);
    }
    if (!L.kindsFor(w.type).includes("out")) throw fail(400, "This widget sends nothing.");
    return input?.on ? "1" : "0";
  }
  // Says something to the passive phone and waits for its answer: true, false, or null (none).
  ask(panel, line, event) {
    const n = ++this.number;
    return new Promise((resolve) => {
      const timer = setTimeout(() => (this.waiting.delete(n), resolve(null)), ANSWER_MS);
      this.waiting.set(n, { panel, done: (ok, say) => (clearTimeout(timer), this.waiting.delete(n), resolve(ok && say ? say : ok)) });
      line.write({ ...event, n });
    });
  }
  // Is the way open? The passive phone counts one up and shows what was pressed; the answer
  // brings the number back. Nothing goes to a board.
  // A switch or a slider stays where it was put (latched), on both phones, until a board
  // speaks for it.
  async test(panel, { label = "", value = "", w = null, widgets = [] } = {}) {
    const r = this.rooms.get(panel), home = [...(r?.lines || [])].filter((l) => l.place === "home").at(-1);
    if (!home) throw fail(409, "The passive phone is not open: open its page there.");
    const count = ++r.tests, start = Date.now();
    if (!(await this.ask(panel, home, { kind: "test", count, id: w?.id || "", label: String(label).slice(0, 60), value: String(value).slice(0, 20) }))) throw fail(504, "The passive phone did not answer: is its page open and its screen on?");
    if (w) this.latch(panel, w, value, widgets);
    return { ok: true, test: true, count, ms: Date.now() - start };
  }
  latch(panel, w, value, widgets) {
    const r = this.rooms.get(panel), set = new Map();
    const stays = (x) => ["switch", "pump", "valve", "motor", "fan", "heater", "bulb"].includes(x.type);
    if (stays(w) || ["slider", "setpoint"].includes(w.type)) set.set(w.id, value);
    else if (w.type === "button" && value === "1") {
      // "All off" and "All on" work the switches too, as they would with a board.
      const all = w.pin?.kind === "alloff" || /\ball off\b/i.test(w.label) ? "0" : /\ball on\b/i.test(w.label) ? "1" : "";
      if (all) for (const x of widgets) if (stays(x)) set.set(x.id, all);
    }
    if (!this.kept.has(panel)) {
      if (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value);
      this.kept.set(panel, new Map());
    }
    const pins = new Set(L.pinned({ widgets }).map((x) => x.id));
    for (const [id, v] of set) {
      if (r?.board && pins.has(id)) continue; // (the board says how this one is)
      this.kept.get(panel).set(id, v);
      this.tell(panel, { kind: "board", id, value: v });
    }
  }
  // An order for the passive phone. from, seq: the page and its running number, so that a
  // late "on" never comes after its "off".
  async order(panel, w, input, { from = "", seq = 0, widgets = [] } = {}) {
    const value = PanelPhones.valueOf(w, input), r = this.rooms.get(panel);
    const homes = [...(r?.lines || [])].filter((l) => l.place === "home");
    if (!homes.length) throw fail(409, "The passive phone is not open: open its page there.");
    // No ESP32 yet: the press is shown on the passive phone, and never reaches a board later.
    if (!r.board) return this.test(panel, { label: w.label || w.type, value, w, widgets });
    const key = `${String(from).slice(0, 40)}|${w.id}`, last = r.seq.get(key) || 0;
    if (seq && seq <= last) return { ok: true, late: true };
    if (r.seq.size > 500) r.seq.clear();
    if (seq) r.seq.set(key, seq);
    const hold = w.pin.kind === "hold" && value === "1";
    const ok = await this.ask(panel, homes.at(-1), { kind: "order", id: w.id, value, hold, t: Date.now() });
    if (!ok) throw fail(504, ok === null ? "The passive phone did not answer: is its page open and its screen on?" : "The passive phone could not reach the board.");
    return { ok: true };
  }
  // From the passive phone: the board's values, whether it is connected, an order done.
  relay(panel, ids, body) {
    const r = this.rooms.get(panel);
    if (!r) return { ok: false };
    if (Number.isInteger(body?.ack) && this.waiting.get(body.ack)?.panel === panel) this.waiting.get(body.ack).done(body.ok === true, ["allowed", "looking", "tap", "connected"].includes(body.say) ? body.say : "");
    // How far the passive phone is with the board: "confirm" (a new phone, not allowed yet),
    // "looking", "tap" (someone has to press there).
    if (["", "confirm", "looking", "tap"].includes(body?.pair) && body.pair !== r.pair) {
      r.pair = body.pair;
      this.tell(panel);
    }
    if (typeof body?.board === "boolean" && body.board !== r.board) {
      if (body.board) {
        r.board = true;
        for (const id of ids) this.kept.get(panel)?.delete(id); // now the board speaks for them
      }
      else this.boardGone(r);
      this.tell(panel);
    }
    if (body?.values && typeof body.values === "object")
      for (const [id, v] of Object.entries(body.values)) {
        if (!ids.has(id) || (!r.board && id !== "gyro")) continue;
        const value = String(v).slice(0, 40);
        if (id !== "gyro") r.values.set(id, value);
        for (const l of r.lines) if (l.place !== "home") l.write({ kind: "board", id, value });
      }
    return { ok: true };
  }
}
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The page of an address.
function page(state, { name = "", place = "", action = "" } = {}) {
  const where = place === "home" ? ["the passive phone, beside the board", "被動手機，放在開發板附近"] : ["the active phone, which controls", "主動手機，用來控制"];
  const text = {
    new: [`<h1>${escape(name)}</h1><p>Use this phone as <b>${where[0]}</b>?</p><p lang="zh-Hant">將這部手機設為<b>${where[1]}</b>？</p><form method="post" action="${escape(action)}"><button>Yes, use this phone<br><small lang="zh-Hant">是，使用這部手機</small></button></form><p class="s">This address works once, for one phone. This phone then stays linked by a cookie.<br><span lang="zh-Hant">這個網址只能使用一次。之後這部手機會以 cookie 保持連接。</span></p>`],
    used: [`<h1>This address was used already</h1><p>Another phone, or another browser, is linked with it. Ask for a new address: 🔗 Two phones, on the page of the panel.</p><p lang="zh-Hant">這個網址已經用過，連接了另一部手機或另一個瀏覽器。請在控制畫面按「Two phones」取得新網址。</p>`],
    old: [`<h1>This address is no longer valid</h1><p>Ask for a new one: 🔗 Two phones, on the page of the panel.</p><p lang="zh-Hant">這個網址已經失效。請在控制畫面按「Two phones」取得新網址。</p>`],
  }[state][0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Microflow · Link this phone</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef2ee;color:#17302a;font:17px/1.5 system-ui,sans-serif}main{max-width:380px;margin:16px;padding:26px 24px;border-radius:18px;background:#fff;text-align:center;box-shadow:0 6px 24px #0002}h1{margin:0 0 12px;font-size:23px;overflow-wrap:anywhere}button{width:100%;margin:14px 0;padding:14px;border:0;border-radius:14px;background:#1f6b52;color:#fff;font:700 18px/1.35 inherit;font-family:inherit}.s{color:#64727f;font-size:14px}</style></head><body><main>${text}</main></body></html>`;
}
module.exports = { PanelPhones, PLACES, isPlace, cookieName, page };
