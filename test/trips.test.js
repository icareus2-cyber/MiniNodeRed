// Road trips (lib/trips.js): one invitation for several phones, what each may see and do.
process.env.DB_PATH = ":memory:";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { app, store } = require("../server");

let server, base, owner, bob, trip;
const WEB = { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": "micro.example" };
const call = async (path, { body, cookie = "", method, headers = {} } = {}) => {
  const res = await fetch(base + path, { method: method || (body ? "POST" : "GET"), redirect: "manual", headers: { ...WEB, "Content-Type": "application/json", cookie, ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, to: res.headers.get("location"), cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), set: res.headers.getSetCookie()[0] || "" };
};
// A live stream: the events so far, and wait for one.
async function live(path, cookie) {
  const stop = new AbortController(), events = [];
  const res = await fetch(base + path, { headers: { ...WEB, cookie }, signal: stop.signal });
  let ended = false;
  if (res.ok) (async () => {
    let text = "";
    try {
      for await (const part of res.body) {
        text += Buffer.from(part).toString();
        for (let i; (i = text.indexOf("\n\n")) >= 0; text = text.slice(i + 2)) if (text.startsWith("data: ")) events.push(JSON.parse(text.slice(6, i)));
      }
    } catch {}
    ended = true;
  })();
  const wait = async (what) => {
    for (let t = 0; t < 200; t++) {
      const e = events.findLast(what);
      if (e) return e;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error("no such event: " + JSON.stringify(events.slice(-4)));
  };
  return { status: res.status, events, wait, stop: () => stop.abort(), ended: () => ended };
}
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(300, 7)]);
const raw = (path, body, type, cookie) => fetch(base + path, { method: "POST", headers: { ...WEB, "Content-Type": type, cookie }, body });
const joinAs = async (name, invite = trip.invite) => {
  const res = await fetch(base + invite, { method: "POST", redirect: "manual", headers: { ...WEB, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ name }) });
  return { status: res.status, to: res.headers.get("location"), set: res.headers.getSetCookie()[0] || "", cookie: (res.headers.getSetCookie()[0] || "").split(";")[0] };
};
const own = (path, body, method) => call("/api/trips" + path, { body, method, cookie: owner });
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  store.createUser({ name: "ada", password: "correct horse 1", admin: true });
  store.createUser({ name: "bob", password: "correct horse 2" });
  owner = (await call("/api/auth/login", { body: { name: "ada", password: "correct horse 1" } })).cookie;
  bob = (await call("/api/auth/login", { body: { name: "bob", password: "correct horse 2" } })).cookie;
  trip = (await own("", { name: "Route <66>" })).data;
});
after(() => (server.closeAllConnections(), server.close()));

test("a trip belongs to its owner; guests and others get nothing", async () => {
  assert.equal((await call("/api/trips")).status, 403);
  assert.equal((await call("/api/trips", { body: { name: "x" } })).status, 403);
  assert.deepEqual((await call("/api/trips", { cookie: bob })).data, []);
  assert.equal((await call("/api/trips/" + trip.id, { cookie: bob, method: "DELETE" })).status, 404);
  assert.equal((await call("/api/trips/" + trip.id + "/invite", { cookie: bob, method: "POST" })).status, 404);
  assert.equal((await call("/api/trip/" + trip.id)).status, 403);
  assert.equal((await call("/api/trip/" + trip.id, { cookie: owner })).status, 403, "the owner joins like everybody");
});
test("one invitation for several phones; looking at it joins nobody", async () => {
  const page = await call(trip.invite);
  assert.equal(page.status, 200);
  assert.match(page.data, /Route &#60;66&#62;/);
  assert.equal(page.set, "");
  const a = await joinAs("Ann"), b = await joinAs("Ben");
  assert.equal(a.status, 303);
  assert.equal(a.to, "/trip/" + trip.id);
  assert.match(a.set, /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
  assert.notEqual(a.cookie, b.cookie);
  assert.equal((await call(trip.invite, { cookie: a.cookie })).to, "/trip/" + trip.id, "the same phone does not join twice");
  assert.deepEqual((await own("")).data[0].people.map((p) => p.name), ["Ann", "Ben"]);
  const old = trip.invite;
  trip = (await own(`/${trip.id}/invite`, {})).data;
  assert.equal((await joinAs("Eve", old)).status, 404);
  assert.equal((await call("/api/trip/" + trip.id, { cookie: b.cookie })).status, 200, "those inside stay");
});
test("positions, pictures, voice and calls between the phones", async () => {
  const at = "/api/trip/" + trip.id, a = await joinAs("Cy"), b = await joinAs("Di");
  const A = (p, body, method) => call(at + p, { body, method, cookie: a.cookie }), B = (p, body, method) => call(at + p, { body, method, cookie: b.cookie });
  const ida = (await A("")).data.me, idb = (await B("")).data.me;
  const la = await live(at + "/live?page=1", a.cookie), lb = await live(at + "/live?page=2", b.cookie);
  await lb.wait((e) => e.kind === "people" && e.people.filter((p) => p.here).length === 2);
  // A position only when its person shares it.
  assert.equal((await A("/at", { list: [{ lat: 41, lon: -87 }] })).status, 409);
  await A("/set", { share: true });
  assert.equal((await A("/at", { list: [{ lat: 200, lon: 0 }] })).status, 400);
  assert.equal((await A("/at", { list: [{ lat: 41, lon: -87, acc: 9, t: Date.now() - 9000 }, { lat: 41.01, lon: -87, acc: 9, t: Date.now() }] })).status, 200);
  const e = await lb.wait((x) => x.kind === "at");
  assert.deepEqual([e.id, e.at.lat, e.way.length], [ida, 41.01, 2]);
  await A("/set", { share: false });
  await lb.wait((x) => x.kind === "people" && x.people.find((p) => p.id === ida).at === null);
  // Pictures.
  assert.equal((await raw(at + "/photo", Buffer.alloc(300, 1), "image/jpeg", a.cookie)).status, 400);
  assert.equal((await raw(at + "/photo?lat=41&lon=-87", jpg, "image/jpeg", a.cookie)).status, 200);
  const { photo } = await lb.wait((x) => x.kind === "photo");
  assert.deepEqual([photo.name, photo.lat], ["Cy", 41]);
  const got = await fetch(`${base}${at}/photo/${photo.id}`, { headers: { ...WEB, cookie: b.cookie } });
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), jpg);
  assert.equal((await call(`${at}/photo/${photo.id}`)).status, 403);
  assert.equal((await B("/photo/" + photo.id, undefined, "DELETE")).status, 403);
  // A picture asked of another phone: only when allowed there.
  assert.equal((await B("/snap", { to: ida })).status, 403);
  await A("/set", { cam: true });
  assert.equal((await B("/snap", { to: ida })).status, 200);
  await la.wait((x) => x.kind === "snap" && x.from === idb);
  assert.equal((await B("/snap", { to: ida })).status, 429);
  // Voice messages.
  assert.equal((await raw(at + "/voice", jpg, "text/html", a.cookie)).status, 400);
  assert.equal((await (await raw(at + "/voice", jpg, "audio/webm;codecs=opus", a.cookie)).json()).heard, 1);
  const v = await lb.wait((x) => x.kind === "voice");
  assert.equal((await fetch(`${base}${at}/voice/${v.n}`, { headers: { ...WEB, cookie: b.cookie } })).headers.get("content-type"), "audio/webm");
  assert.ok(!la.events.some((x) => x.kind === "voice"));
  // Messages of a call pass only between phones in the call.
  assert.equal((await A("/signal", { to: idb, call: "aa", data: { ice: 1 } })).data.ok, false);
  await A("/set", { call: "aa" });
  await B("/set", { call: "bb" });
  assert.equal((await A("/signal", { to: idb, call: "aa", data: { ice: 1 } })).data.ok, true);
  assert.equal((await lb.wait((x) => x.kind === "signal")).from, ida);
  // A second page takes over; gone from the call when the page is shut.
  const lb2 = await live(at + "/live?page=3", b.cookie);
  await lb.wait((x) => x.kind === "other");
  lb2.stop();
  await la.wait((x) => x.kind === "people" && x.people.some((p) => p.id === idb && !p.here && !p.call));
  // Another trip is closed to them; removed: out at once.
  const second = (await own("", { name: "Other" })).data;
  assert.equal((await call("/api/trip/" + second.id, { cookie: a.cookie })).status, 403);
  await own(`/${trip.id}/people/${ida}`, undefined, "DELETE");
  await la.wait((x) => x.kind === "out");
  assert.equal((await A("")).status, 403);
});
test("deleting a trip deletes its people, routes and pictures", async () => {
  const c = await joinAs("Flo"), at = "/api/trip/" + trip.id;
  assert.equal((await own("/" + trip.id, undefined, "DELETE")).status, 200);
  assert.equal((await call(at, { cookie: c.cookie })).status, 403);
  for (const t of ["trip_people", "trip_points", "trip_photos"]) assert.equal(store.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE trip = ?`).get(trip.id).n, 0);
});
test("a tour: all see and hear the leader, only the leader sees them", async () => {
  const t = (await own("", { name: "Zion", kind: "tour" })).data, at = "/api/trip/" + t.id;
  assert.ok(t.lead && t.invite && t.lead !== t.invite);
  const g = await joinAs("Guide", t.lead), x = await joinAs("Xu", t.invite), y = await joinAs("Yan", t.invite);
  assert.equal((await joinAs("Thief", t.lead)).status, 404, "the leader's address works once");
  const as = (c) => (p, body, method) => call(at + p, { body, method, cookie: c.cookie }), G = as(g), X = as(x), Y = as(y);
  const seen = async (who) => (await who("")).data.people.map((p) => p.name).sort();
  assert.deepEqual([await seen(G), await seen(X), await seen(Y)], [["Guide", "Xu", "Yan"], ["Guide", "Xu"], ["Guide", "Yan"]]);
  const idg = (await G("")).data.me, idx = (await X("")).data.me;
  assert.deepEqual([(await G("")).data.lead, (await X("")).data.lead], [true, false]);
  const lg = await live(at + "/live?page=1", g.cookie), lx = await live(at + "/live?page=2", x.cookie), ly = await live(at + "/live?page=3", y.cookie);
  await ly.wait((e) => e.kind === "people" && e.people.length === 2);
  for (const who of [G, X]) await who("/set", { share: true, cam: true });
  await G("/at", { list: [{ lat: 37.2, lon: -112.9 }] });
  assert.equal((await ly.wait((e) => e.kind === "at")).id, idg);
  await X("/at", { list: [{ lat: 37.3, lon: -112.8 }] });
  await lg.wait((e) => e.kind === "at" && e.id === idx);
  // What Xu says and sends reaches the leader only.
  assert.equal((await (await raw(at + "/voice", jpg, "audio/webm", x.cookie)).json()).heard, 1);
  const v = await lg.wait((e) => e.kind === "voice");
  assert.equal((await fetch(`${base}${at}/voice/${v.n}`, { headers: { ...WEB, cookie: y.cookie } })).status, 404);
  assert.equal((await (await raw(at + "/voice", jpg, "audio/webm", g.cookie)).json()).heard, 2);
  await raw(at + "/photo", jpg, "image/jpeg", x.cookie);
  const { photo } = await lg.wait((e) => e.kind === "photo");
  assert.equal((await fetch(`${base}${at}/photo/${photo.id}`, { headers: { ...WEB, cookie: y.cookie } })).status, 404);
  assert.deepEqual((await Y("")).data.photos, []);
  assert.equal((await Y("/snap", { to: idx })).status, 409);
  // …unless Xu sends it to the whole group.
  await raw(at + "/photo?open=1", jpg, "image/jpeg", x.cookie);
  const open = (await ly.wait((e) => e.kind === "photo" && e.photo.open)).photo;
  assert.equal((await fetch(`${base}${at}/photo/${open.id}`, { headers: { ...WEB, cookie: y.cookie } })).status, 200);
  assert.deepEqual((await Y("")).data.photos.map((p) => p.id), [open.id]);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!ly.events.some((e) => (e.kind !== "photo" && JSON.stringify(e).includes("Xu")) || e.id === idx), "Yan learns nothing else of Xu");
  // Announcements: the leader's, as text for all; only the leader learns who has read them.
  assert.equal((await X("/note", { text: "hi" })).status, 403);
  assert.equal((await G("/note", { text: "  " })).status, 400);
  assert.equal((await G("/note", { text: "3:00 PM at the gate", lat: 37.2, lon: -112.9 })).status, 200);
  const note = (await lx.wait((e) => e.kind === "note")).note;
  assert.deepEqual([note.text, note.name, note.lat, note.ok, note.read], ["3:00 PM at the gate", "Guide", 37.2, false, undefined]);
  await X(`/note/${note.id}/ok`, {});
  assert.deepEqual((await lg.wait((e) => e.kind === "note" && e.note.read.length)).note.read, [idx]);
  assert.deepEqual([(await X("")).data.notes[0].ok, (await Y("")).data.notes[0].ok], [true, false], "Yan sees it still when she comes back");
  assert.equal((await X("/note/" + note.id, undefined, "DELETE")).status, 403);
  assert.equal((await G("/note/" + note.id, undefined, "DELETE")).status, 200);
  await ly.wait((e) => e.kind === "nonote");
  assert.deepEqual((await Y("")).data.notes, []);
  // A second leader: a phone that follows already.
  const again = (await own(`/${t.id}/lead`, {})).data;
  await fetch(base + again.lead, { method: "POST", redirect: "manual", headers: { ...WEB, cookie: y.cookie } });
  assert.deepEqual(await seen(Y), ["Guide", "Xu", "Yan"]);
  assert.equal((await own(`/${trip.id}/lead`, {})).status, 404);
  for (const l of [lg, lx, ly]) l.stop();
});
