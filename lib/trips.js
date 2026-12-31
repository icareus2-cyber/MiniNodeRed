// Road trips: phones only, no board. A trip has one invitation (/t/<token>) for several
// people; each phone that joins gets a cookie of its own for this trip and nothing else.
// Every phone sees where the others are, their pictures, and can speak with them: live
// (WebRTC, phone to phone; the server only passes the first messages) or as short voice
// messages through the server, which work on every network.
//
// Two kinds. "friends": everybody sees and hears everybody. "tour": one leader, many who
// follow; those see and hear only the leader, and the leader alone sees and hears them. The
// leader has an invitation of its own, good once. A picture goes to the whole group when its
// sender chose that (open), else to the leader only.
//
// A phone shares its position, and lets others take a picture with it, only while its own
// person has switched that on and its page is open. Voice messages are kept in memory only.
const { randomBytes, createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

const DAY = 864e5;
const INVITE_MS = 7 * DAY;
const COOKIE_S = 90 * 24 * 3600;
const PEOPLE = { friends: 20, tour: 100 }, PHOTOS = 1000, POINTS = 5000, VOICES = 30;
const COLORS = ["#d9480f", "#1864ab", "#2b8a3e", "#862e9c", "#c2255c", "#0b7285", "#5f3dc4", "#846200", "#a61e4d", "#364fc7"];
const fail = (status, message) => Object.assign(Error(message), { status });
const hash = (t) => createHash("sha256").update(String(t)).digest("hex");
const token = () => randomBytes(18).toString("base64url");
const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const cookieName = (trip) => "mf_trip_" + String(trip).replace(/[^\w-]/g, "").slice(0, 24);
const metres = (a, b) => {
  const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
};

class Trips {
  // dir: where the pictures are kept, one folder a trip.
  constructor(db, dir) {
    this.db = db;
    this.dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), "trips-"));
    db.exec(`CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY, user_id INTEGER, name TEXT NOT NULL, invite TEXT NOT NULL, until INTEGER NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trip_people (
      id INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      name TEXT NOT NULL, color TEXT NOT NULL, cookie_hash TEXT NOT NULL, joined TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trip_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      person INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, time INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS trip_points_person ON trip_points (person, id);
    CREATE TABLE IF NOT EXISTS trip_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      person INTEGER NOT NULL, name TEXT NOT NULL, lat REAL, lon REAL, time INTEGER NOT NULL)`);
    const more = (table, column, type) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column) || db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    more("trips", "kind", "TEXT NOT NULL DEFAULT 'friends'");
    more("trips", "lead_invite", "TEXT");
    more("trip_photos", "open", "INTEGER NOT NULL DEFAULT 0");
    more("trip_people", "lead", "INTEGER NOT NULL DEFAULT 0");
    // Announcements, as text on every phone, and who pressed "OK, read".
    db.exec(`CREATE TABLE IF NOT EXISTS trip_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, trip TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      person INTEGER NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, lat REAL, lon REAL, time INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS trip_notes_read (
      note INTEGER NOT NULL REFERENCES trip_notes(id) ON DELETE CASCADE, person INTEGER NOT NULL, PRIMARY KEY (note, person))`);
    const q = (sql) => db.prepare(sql);
    this.q = {
      add: q("INSERT INTO trips (id, user_id, name, invite, until, created, kind, lead_invite) VALUES (?,?,?,?,?,?,?,?)"),
      get: q("SELECT * FROM trips WHERE id = ?"),
      invited: q("SELECT * FROM trips WHERE invite = ? AND until > ?"),
      invitedLead: q("SELECT * FROM trips WHERE lead_invite = ? AND until > ?"),
      lead: q("UPDATE trips SET lead_invite = ?, until = MAX(until, ?) WHERE id = ?"),
      list: q("SELECT * FROM trips WHERE user_id IS ? ORDER BY created DESC"),
      renew: q("UPDATE trips SET invite = ?, until = ? WHERE id = ?"),
      del: q("DELETE FROM trips WHERE id = ?"),
      people: q("SELECT id, name, color, joined, lead FROM trip_people WHERE trip = ? ORDER BY id"),
      person: q("SELECT * FROM trip_people WHERE trip = ? AND cookie_hash = ?"),
      join: q("INSERT INTO trip_people (trip, name, color, cookie_hash, joined, lead) VALUES (?,?,?,?,?,?)"),
      leave: q("DELETE FROM trip_people WHERE trip = ? AND id = ?"),
      point: q("INSERT INTO trip_points (trip, person, lat, lon, time) VALUES (?,?,?,?,?)"),
      points: q("SELECT lat, lon FROM (SELECT id, lat, lon FROM trip_points WHERE person = ? ORDER BY id DESC LIMIT 1500) ORDER BY id"),
      count: q("SELECT COUNT(*) AS n FROM trip_points WHERE person = ?"),
      forget: q("DELETE FROM trip_points WHERE person = ?"),
      note: q("INSERT INTO trip_notes (trip, person, name, text, lat, lon, time) VALUES (?,?,?,?,?,?,?)"),
      notes: q("SELECT * FROM (SELECT * FROM trip_notes WHERE trip = ? ORDER BY id DESC LIMIT 50) ORDER BY id"),
      oneNote: q("SELECT * FROM trip_notes WHERE trip = ? AND id = ?"),
      delNote: q("DELETE FROM trip_notes WHERE id = ?"),
      ok: q("INSERT OR IGNORE INTO trip_notes_read (note, person) VALUES (?,?)"),
      reads: q("SELECT person FROM trip_notes_read WHERE note = ?"),
      photo: q("INSERT INTO trip_photos (trip, person, name, lat, lon, time, open) VALUES (?,?,?,?,?,?,?)"),
      photos: q("SELECT id, person, name, lat, lon, time, open FROM trip_photos WHERE trip = ? ORDER BY id"),
      onePhoto: q("SELECT * FROM trip_photos WHERE trip = ? AND id = ?"),
      delPhoto: q("DELETE FROM trip_photos WHERE id = ?"),
    };
    this.rooms = new Map(); // trip → { lines: Map(person → line), now: Map(person → state), voices: [], n }
  }
  // ── The owner ──
  create(user, name, kind) {
    const tour = kind === "tour";
    const id = randomBytes(9).toString("base64url").replace(/[^A-Za-z0-9]/g, "x");
    this.q.add.run(id, user ?? null, clean(name, 60) || (tour ? "Tour" : "Road trip"), token(), Date.now() + INVITE_MS, new Date().toISOString(), tour ? "tour" : "friends", tour ? token() : null);
    return this.view(this.q.get.get(id));
  }
  owned(user, id) {
    const t = this.q.get.get(String(id));
    if (!t || t.user_id !== (user ?? null)) throw fail(404, "Trip not found");
    return t;
  }
  view(t) {
    const r = this.rooms.get(t.id);
    const open = t.until > Date.now();
    return { id: t.id, name: t.name, kind: t.kind, lead: open && t.lead_invite ? "/t/" + t.lead_invite : null, created: t.created, invite: open ? "/t/" + t.invite : null, until: t.until, photos: this.q.photos.all(t.id).length, people: this.q.people.all(t.id).map((p) => ({ ...p, here: !!r?.lines.has(p.id) })) };
  }
  list(user) {
    return this.q.list.all(user ?? null).map((t) => this.view(t));
  }
  // Another leader (a new phone, or a second guide): one more invitation, good once.
  newLead(t) {
    if (t.kind !== "tour") throw fail(400, "Only a tour has a leader.");
    if (t.until < Date.now()) this.renew(t); // (an old address of the group stays shut)
    this.q.lead.run(token(), Date.now() + INVITE_MS, t.id);
    return this.view(this.q.get.get(t.id));
  }
  renew(t) {
    this.q.renew.run(token(), Date.now() + INVITE_MS, t.id);
    return this.view(this.q.get.get(t.id));
  }
  remove(t) {
    for (const line of this.rooms.get(t.id)?.lines.values() || []) line.write({ kind: "out" }), line.end();
    this.rooms.delete(t.id);
    this.db.transaction(() => {
      for (const p of this.q.people.all(t.id)) this.q.forget.run(p.id);
      for (const table of ["trip_people", "trip_points", "trip_photos", "trip_notes"]) this.db.prepare(`DELETE FROM ${table} WHERE trip = ?`).run(t.id);
      this.q.del.run(t.id);
    })();
    fs.rmSync(path.join(this.dir, t.id), { recursive: true, force: true });
    return { ok: true };
  }
  // Out of the trip: the way it went is forgotten, its pictures stay.
  out(trip, person) {
    const r = this.rooms.get(trip), line = r?.lines.get(person);
    this.q.forget.run(person);
    this.q.leave.run(trip, person);
    r?.now.delete(person);
    if (line) line.write({ kind: "out" }), line.end();
    r?.lines.delete(person);
    this.tell(trip, { kind: "gone", id: person });
    this.people(trip);
    return { ok: true };
  }
  // ── Joining ──
  invited(t) {
    const lead = this.q.invitedLead.get(String(t), Date.now());
    return lead ? { ...lead, asLead: true } : this.q.invited.get(String(t), Date.now()) || null;
  }
  join(t, name) {
    const people = this.q.people.all(t.id);
    if (people.length >= PEOPLE[t.kind] && !t.asLead) throw fail(409, "This trip is full.");
    const secret = token(), color = COLORS.find((c) => !people.some((p) => p.color === c)) || COLORS[people.length % COLORS.length];
    this.q.join.run(t.id, clean(name, 24) || "Phone " + (people.length + 1), color, hash(secret), new Date().toISOString(), t.asLead ? 1 : 0);
    if (t.asLead) this.q.lead.run(null, 0, t.id); // spent
    this.people(t.id);
    return secret;
  }
  // A phone that follows already opened the leader's address.
  promote(t, person) {
    this.db.prepare("UPDATE trip_people SET lead = 1 WHERE id = ?").run(person.id);
    this.q.lead.run(null, 0, t.id);
    this.rooms.get(t.id)?.lines.get(person.id)?.write({ kind: "again" });
    this.people(t.id);
  }
  known(cookies, id) {
    const secret = cookies[cookieName(id)];
    return (secret && this.q.person.get(String(id), hash(secret))) || null;
  }
  // ── Phones that are here now ──
  room(trip) {
    if (!this.rooms.has(trip)) this.rooms.set(trip, { lines: new Map(), now: new Map(), voices: [], n: 0 });
    return this.rooms.get(trip);
  }
  now(trip, person) {
    const r = this.room(trip);
    if (!r.now.has(person)) r.now.set(person, { at: null, share: false, cam: false, call: "", snap: 0, last: null });
    return r.now.get(person);
  }
  // May this phone see and hear that one?
  sees(trip, viewer, id) {
    const t = this.q.get.get(trip);
    if (viewer === id || t?.kind !== "tour") return true;
    return this.q.people.all(trip).some((p) => p.lead && (p.id === viewer || p.id === id));
  }
  all(trip) {
    const r = this.room(trip);
    return this.q.people.all(trip).map((p) => {
      const s = r.now.get(p.id);
      return { id: p.id, name: p.name, color: p.color, lead: !!p.lead, here: r.lines.has(p.id), at: s?.at || null, share: !!s?.share, cam: !!s?.cam, call: s?.call || "" };
    });
  }
  state(trip, me) {
    const t = this.q.get.get(trip), open = this.all(trip).filter((p) => this.sees(trip, me.id, p.id)), ids = new Set(open.map((p) => p.id));
    // (a person who left is in no list: such pictures only where everybody sees everybody)
    return { id: t.id, name: t.name, kind: t.kind, lead: !!me.lead, me: me.id, people: open, notes: this.notes(trip, me), photos: this.q.photos.all(trip).filter((p) => t.kind !== "tour" || me.lead || p.open || ids.has(p.person)).map((p) => this.publicPhoto(p)), ways: Object.fromEntries(open.map((p) => [p.id, this.q.points.all(p.id).map((x) => [x.lat, x.lon])])) };
  }
  // about: whom the event is about; only those who may see that person get it.
  tell(trip, event, { but = null, about = null } = {}) {
    for (const [id, line] of this.rooms.get(trip)?.lines || []) if (id !== but && (about === null || this.sees(trip, id, about))) line.write(event);
  }
  people(trip) {
    const tour = this.q.get.get(trip)?.kind === "tour", all = this.all(trip), leads = new Set(all.filter((p) => p.lead).map((p) => p.id));
    for (const [id, line] of this.rooms.get(trip)?.lines || []) line.write({ kind: "people", people: tour && !leads.has(id) ? all.filter((p) => p.lead || p.id === id) : all });
  }
  // One page per phone: a second one takes over (other), a reconnection of the same does not.
  attach(trip, person, page, write, end) {
    const r = this.room(trip), was = r.lines.get(person), line = { page, write, end };
    r.lines.set(person, line);
    if (was) {
      if (was.page !== page) was.write({ kind: "other" });
      was.end();
    }
    this.people(trip);
    return () => {
      if (r.lines.get(person) !== line) return;
      r.lines.delete(person);
      // The last place stays (with its time): in a dead zone that is what one wants to know.
      const s = r.now.get(person);
      if (s) (s.cam = false), (s.call = "");
      this.people(trip);
    };
  }
  set(trip, person, body) {
    const s = this.now(trip, person);
    if (typeof body.share === "boolean") {
      s.share = body.share;
      if (!body.share) s.at = null;
    }
    if (typeof body.cam === "boolean") s.cam = body.cam;
    if (typeof body.call === "string") s.call = /^[\w-]{0,40}$/.test(body.call) ? body.call : "";
    this.people(trip);
    return { ok: true };
  }
  // Positions, the newest last; several when the phone had no signal for a while.
  position(trip, person, list) {
    const s = this.now(trip, person);
    if (!s.share) throw fail(409, "This phone does not share its position.");
    if (!Array.isArray(list) || !list.length || list.length > 600) throw fail(400, "No positions.");
    const num = (v, max) => (typeof v === "number" && Math.abs(v) <= max ? v : null), t0 = Date.now(), added = [];
    let n = this.q.count.get(person).n;
    this.db.transaction(() => {
      for (const p of list) {
        const lat = num(p?.lat, 90), lon = num(p?.lon, 180);
        if (lat === null || lon === null) throw fail(400, "This is not a position.");
        const time = Math.min(t0, Math.max(t0 - DAY, num(p.t, 9e15) ?? t0));
        const at = { lat, lon, acc: Math.round(Math.abs(num(p.acc, 1e7) ?? 0)), speed: num(p.speed, 500), time };
        if (!s.at || time >= s.at.time) s.at = at;
        if (n < POINTS && at.acc <= 200 && (!s.last || metres(s.last, at) >= 30)) {
          this.q.point.run(trip, person, lat, lon, time);
          s.last = at;
          added.push([lat, lon]);
          n++;
        }
      }
    })();
    this.tell(trip, { kind: "at", id: person, at: s.at, way: added }, { about: person });
    return { ok: true };
  }
  // ── Pictures ──
  file(trip, n) {
    return path.join(this.dir, trip, Number(n) + ".jpg");
  }
  photo(trip, person, body, { lat, lon, time, open } = {}) {
    if (!Buffer.isBuffer(body) || body.length < 100 || body[0] !== 0xff || body[1] !== 0xd8) throw fail(400, "This is not a JPEG picture.");
    if (this.q.photos.all(trip).length >= PHOTOS) throw fail(409, `A trip keeps ${PHOTOS} pictures: delete some first.`);
    const n = (v, max) => (v !== undefined && v !== "" && Math.abs(Number(v)) <= max ? Number(v) : null);
    const la = n(lat, 90), lo = n(lon, 180), placed = la !== null && lo !== null, t = Math.min(Date.now(), Number(time) > 1e12 ? Number(time) : Date.now());
    const id = Number(this.q.photo.run(trip, person.id, person.name, placed ? la : null, placed ? lo : null, t, open === "1" ? 1 : 0).lastInsertRowid);
    try {
      fs.mkdirSync(path.join(this.dir, trip), { recursive: true });
      fs.writeFileSync(this.file(trip, id), body);
    } catch (e) {
      this.q.delPhoto.run(id);
      throw e;
    }
    this.tell(trip, { kind: "photo", photo: this.publicPhoto(this.q.onePhoto.get(trip, id)) }, { about: open === "1" ? null : person.id });
    return { ok: true, id };
  }
  publicPhoto({ id, person, name, lat, lon, time, open }) {
    return { id, person, name, lat, lon, time, open: !!open };
  }
  deletePhoto(trip, person, id) {
    const p = this.q.onePhoto.get(trip, Number(id));
    if (!p) throw fail(404, "Picture not found");
    if (p.person !== person) throw fail(403, "Only the phone that sent a picture can delete it.");
    this.q.delPhoto.run(p.id);
    fs.rmSync(this.file(trip, p.id), { force: true });
    this.tell(trip, { kind: "nophoto", id: p.id });
    return { ok: true };
  }
  // Another phone is asked to take a picture; only when its person allowed that.
  snap(trip, person, to) {
    const s = this.rooms.get(trip)?.now.get(to), line = this.rooms.get(trip)?.lines.get(to);
    if (!line || !this.sees(trip, person, to)) throw fail(409, "That phone is not open now.");
    if (!s?.cam) throw fail(403, "That phone does not allow pictures.");
    if (Date.now() - s.snap < 3000) throw fail(429, "Wait a moment.");
    s.snap = Date.now();
    line.write({ kind: "snap", from: person });
    return { ok: true };
  }
  // ── Announcements ──
  // On a tour the leader makes them; among friends everybody may.
  publicNote(n, viewer) {
    const read = this.q.reads.all(n.id).map((r) => r.person);
    const note = { id: n.id, person: n.person, name: n.name, text: n.text, lat: n.lat, lon: n.lon, time: n.time, mine: n.person === viewer.id, ok: n.person === viewer.id || read.includes(viewer.id) };
    if (note.mine || viewer.lead) note.read = read; // (who has read it: for the leader and the sender)
    return note;
  }
  notes(trip, viewer) {
    return this.q.notes.all(trip).map((n) => this.publicNote(n, viewer));
  }
  tellNote(trip, n) {
    const people = new Map(this.q.people.all(trip).map((p) => [p.id, p]));
    for (const [id, line] of this.rooms.get(trip)?.lines || []) if (people.has(id)) line.write({ kind: "note", note: this.publicNote(n, people.get(id)) });
  }
  announce(trip, person, { text, lat, lon } = {}) {
    if (this.q.get.get(trip).kind === "tour" && !person.lead) throw fail(403, "Only the leader makes announcements.");
    const said = String(text ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, 500);
    if (!said) throw fail(400, "The announcement is empty.");
    const n = (v, max) => (typeof v === "number" && Math.abs(v) <= max ? v : null);
    const la = n(lat, 90), lo = n(lon, 180), placed = la !== null && lo !== null;
    const id = Number(this.q.note.run(trip, person.id, person.name, said, placed ? la : null, placed ? lo : null, Date.now()).lastInsertRowid);
    this.tellNote(trip, this.q.oneNote.get(trip, id));
    return { ok: true, id };
  }
  readNote(trip, person, id) {
    const n = this.q.oneNote.get(trip, Number(id));
    if (!n) throw fail(404, "This announcement was taken back.");
    if (n.person !== person.id && this.q.ok.run(n.id, person.id).changes)
      for (const p of this.q.people.all(trip)) if (p.lead || p.id === n.person) this.rooms.get(trip)?.lines.get(p.id)?.write({ kind: "note", note: this.publicNote(n, p) });
    return { ok: true };
  }
  takeBack(trip, person, id) {
    const n = this.q.oneNote.get(trip, Number(id));
    if (!n) throw fail(404, "This announcement was taken back.");
    if (n.person !== person.id && !person.lead) throw fail(403, "Only its sender can take an announcement back.");
    this.q.delNote.run(n.id);
    this.tell(trip, { kind: "nonote", id: n.id });
    return { ok: true };
  }
  // ── Voice ──
  voice(trip, person, type, body) {
    if (!/^audio\/(webm|mp4|ogg|aac|mpeg)\b/.test(type || "")) throw fail(400, "This is not a voice message.");
    if (!Buffer.isBuffer(body) || body.length < 50) throw fail(400, "The voice message is empty.");
    const r = this.room(trip), v = { n: ++r.n, id: person, type: type.split(";")[0], body, time: Date.now() };
    r.voices.push(v);
    if (r.voices.length > VOICES) r.voices.shift();
    this.tell(trip, { kind: "voice", n: v.n, id: person, time: v.time }, { but: person, about: person });
    return { ok: true, heard: [...r.lines.keys()].filter((id) => id !== person && this.sees(trip, id, person)).length };
  }
  // The first messages of a live call, from one phone to another.
  signal(trip, person, { to, call, data } = {}) {
    const r = this.rooms.get(trip), line = r?.lines.get(to);
    if (!line || !this.sees(trip, person, to) || !r.now.get(to)?.call || !r.now.get(person)?.call) return { ok: false };
    if (JSON.stringify(data ?? null).length > 60_000) throw fail(413, "Too long.");
    line.write({ kind: "signal", from: person, call: String(call).slice(0, 40), data });
    return { ok: true };
  }
}

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function invitePage(t, action) {
  const say = {
    lead: `<p>Use this phone as <b>the leader's</b>? Everybody in the group sees where it is and hears you. This address works once.</p><p lang="zh-Hant">將這部手機設為<b>領隊手機</b>？全團都會看到它的位置並聽到您說話。這個網址只能使用一次。</p>`,
    tour: `<p>Follow the leader of this group with this phone? You see where the leader is and can talk with the leader. Only the leader sees your name, and the group when you send it a picture.</p><p lang="zh-Hant">用這部手機跟隨領隊？您會看到領隊的位置，並可與領隊對話。只有領隊會看到您的名字；向全團發送相片時，團友也會看到。</p>`,
    friends: `<p>Join this trip with this phone? The others see your name; you decide on the next page whether they see where you are.</p><p lang="zh-Hant">用這部手機加入這個行程？其他人會看到您的名字；是否分享位置，由您在下一頁決定。</p>`,
  };
  const inside = t
    ? `<h1>${t.kind === "tour" ? "🚩" : "🚗"} ${escape(t.name)}</h1>${say[t.asLead ? "lead" : t.kind]}<form method="post" action="${escape(action)}"><label>Your name 您的名字<input name="name" maxlength="24" required autocomplete="nickname"></label><button>Join 加入</button></form>`
    : `<h1>This invitation is no longer valid</h1><p>Ask for a new one.</p><p lang="zh-Hant">這個邀請已經失效，請索取新的邀請。</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Road trip · Microflow</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef2ee;color:#17302a;font:18px/1.5 system-ui,sans-serif}main{max-width:400px;margin:16px;padding:26px 24px;border-radius:18px;background:#fff;box-shadow:0 6px 24px #0002}h1{margin:0 0 12px;font-size:25px;overflow-wrap:anywhere}label{display:block;font-weight:600}input{box-sizing:border-box;width:100%;margin-top:6px;padding:13px;border:1px solid #9fb0a6;border-radius:12px;font:inherit}button{width:100%;margin-top:16px;padding:15px;border:0;border-radius:14px;background:#1f6b52;color:#fff;font:700 19px system-ui,sans-serif}</style></head><body><main>${inside}</main></body></html>`;
}

// The addresses. ice: the servers that help two phones find each other for a live call.
function setupTrips(app, trips, { route, cookies, https }) {
  let ice = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
  try {
    if (process.env.MICROFLOW_ICE) ice = JSON.parse(process.env.MICROFLOW_ICE);
  } catch {
    console.warn("MICROFLOW_ICE is not JSON: ignored.");
  }
  const user = (req) => req.user?.id ?? null;
  const page = (file) => (req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(__dirname, "../public", file));
  app.get(["/trips", "/trips/"], page("trips.html"));
  app.get("/trip/:id", page("trip.html"));
  app.get("/api/trips", route((req) => trips.list(user(req))));
  app.post("/api/trips", route((req) => trips.create(user(req), req.body?.name, req.body?.kind)));
  app.post("/api/trips/:id/invite", route((req) => trips.renew(trips.owned(user(req), req.params.id))));
  app.post("/api/trips/:id/lead", route((req) => trips.newLead(trips.owned(user(req), req.params.id))));
  app.delete("/api/trips/:id", route((req) => trips.remove(trips.owned(user(req), req.params.id))));
  app.delete("/api/trips/:id/people/:person", route((req) => trips.out(trips.owned(user(req), req.params.id).id, Number(req.params.person))));
  const setCookie = (req, res, id, secret) => res.append("Set-Cookie", `${cookieName(id)}=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_S}${https(req) ? "; Secure" : ""}`);
  const invite = (res, status, t, action) => res.status(status).set({ "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" }).type("html").send(invitePage(t, action));
  app.get("/t/:token", (req, res) => {
    const t = trips.invited(req.params.token);
    const p = t && trips.known(cookies(req), t.id);
    if (p && (p.lead || !t.asLead)) return res.redirect(303, "/trip/" + t.id);
    invite(res, t ? 200 : 404, t, "/t/" + encodeURIComponent(req.params.token));
  });
  app.post("/t/:token", express.urlencoded({ extended: false, limit: "4kb" }), (req, res, next) => {
    try {
      const t = trips.invited(req.params.token);
      if (!t) return invite(res, 404, null);
      const p = trips.known(cookies(req), t.id);
      if (p && t.asLead && !p.lead) trips.promote(t, p);
      if (!p) setCookie(req, res, t.id, trips.join(t, req.body?.name));
      res.set("Cache-Control", "no-store").redirect(303, "/trip/" + t.id);
    } catch (e) {
      next(e);
    }
  });
  // What a phone of the trip may do.
  const me = (req) => {
    const p = trips.known(cookies(req), req.params.id);
    if (!p) throw fail(403, "This phone is not in the trip. Ask for an invitation.");
    return p;
  };
  const at = "/api/trip/:id";
  app.get(at, route((req, res) => {
    const p = me(req);
    setCookie(req, res, p.trip, cookies(req)[cookieName(p.trip)]); // kept while it is used
    return { ...trips.state(p.trip, p), ice };
  }));
  app.get(at + "/live", (req, res, next) => {
    try {
      const p = me(req);
      res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      res.flushHeaders();
      const say = (text) => res.writableEnded || res.destroyed || res.write(text);
      const leave = trips.attach(p.trip, p.id, String(req.query.page || "").slice(0, 40), (e) => say(`data: ${JSON.stringify(e)}\n\n`), () => res.end());
      const beat = setInterval(() => say(": heartbeat\n\n"), 20000);
      res.on("close", () => (clearInterval(beat), leave()));
    } catch (e) {
      next(e);
    }
  });
  const post = (name, fn) => app.post(at + name, route((req) => fn(me(req), req.body || {}, req)));
  post("/set", (p, b) => trips.set(p.trip, p.id, b));
  post("/at", (p, b) => trips.position(p.trip, p.id, b.list));
  post("/snap", (p, b) => trips.snap(p.trip, p.id, Number(b.to)));
  post("/signal", (p, b) => trips.signal(p.trip, p.id, b));
  post("/note", (p, b) => trips.announce(p.trip, p, b));
  post("/note/:n/ok", (p, b, req) => trips.readNote(p.trip, p, req.params.n));
  app.delete(at + "/note/:n", route((req) => {
    const p = me(req);
    return trips.takeBack(p.trip, p, req.params.n);
  }));
  post("/leave", (p) => trips.out(p.trip, p.id));
  app.post(at + "/photo", express.raw({ type: "image/jpeg", limit: "3mb" }), route((req) => {
    const p = me(req);
    return trips.photo(p.trip, p, req.body, req.query);
  }));
  app.delete(at + "/photo/:n", route((req) => {
    const p = me(req);
    return trips.deletePhoto(p.trip, p.id, req.params.n);
  }));
  app.get(at + "/photo/:n", (req, res, next) => {
    try {
      const p = me(req), photo = trips.q.onePhoto.get(p.trip, Number(req.params.n)), file = photo && trips.file(p.trip, photo.id);
      if (!photo || !(photo.open || trips.sees(p.trip, p.id, photo.person)) || !fs.existsSync(file)) throw fail(404, "Picture not found");
      res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff" }).send(fs.readFileSync(file));
    } catch (e) {
      next(e);
    }
  });
  app.post(at + "/voice", express.raw({ type: "audio/*", limit: "2mb" }), route((req) => {
    const p = me(req);
    return trips.voice(p.trip, p.id, req.headers["content-type"], req.body);
  }));
  app.get(at + "/voice/:n", (req, res, next) => {
    try {
      const p = me(req), v = trips.rooms.get(p.trip)?.voices.find((x) => x.n === Number(req.params.n));
      if (!v || !trips.sees(p.trip, p.id, v.id)) throw fail(404, "This voice message is gone.");
      res.set({ "Content-Type": v.type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).send(v.body);
    } catch (e) {
      next(e);
    }
  });
}
module.exports = { Trips, setupTrips, cookieName };
