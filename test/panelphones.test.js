// Two phones of a control panel (lib/panelphones.js): addresses good once, cookies, and
// orders through the phone at home, on a server with accounts behind a proxy.
process.env.DB_PATH = ":memory:";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { app, store } = require("../server");
const { widgetsOf, DESIGNS } = require("../public/control/phonedesigns");
const L = require("../public/control/boardlink");
const P = require("../lib/panelpins");

let server, base, owner, panel, widgets;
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
const address = async (place, renew) => (await call(`/api/control-panels/${panel.id}/phones`, { body: renew ? { renew: place } : {}, cookie: owner })).data.phones.find((p) => p.place === place);
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  store.createUser({ name: "ada", password: "correct horse 1", admin: true });
  owner = (await call("/api/auth/login", { body: { name: "ada", password: "correct horse 1" } })).cookie;
  const doc = { name: "My <home>", size: { w: 400, h: 720 }, widgets: widgetsOf(DESIGNS.find((d) => d.id === "robot")), chip: { board: "ttgo-t-display" } };
  L.autoPins(doc, P.pinsOf("ttgo-t-display"));
  panel = (await call("/api/control-panels", { body: doc, cookie: owner })).data;
  widgets = Object.fromEntries(panel.widgets.map((w) => [w.type + ":" + w.label, w]));
});
after(() => (server.closeAllConnections(), server.close()));

test("an address works once: looking does not spend it, Yes gives a cookie", async () => {
  assert.equal((await call(`/api/control-panels/${panel.id}/phones`, { body: {} })).status, 403, "only the owner makes addresses");
  const { path } = await address("away");
  assert.equal((await address("away")).path, path, "the same address until it is used");
  for (let i = 0; i < 2; i++) {
    const seen = await call(path);
    assert.equal(seen.status, 200);
    assert.match(seen.data, /My &#60;home&#62;/);
    assert.equal(seen.cookie, "");
  }
  const [a, b] = await Promise.all([call(path, { method: "POST" }), call(path, { method: "POST" })]);
  assert.deepEqual([a.status, b.status].sort(), [303, 410], "one of two phones");
  const yes = a.status === 303 ? a : b;
  assert.match(yes.set, /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);
  assert.equal(yes.to, `/controlpanel?phone=${panel.id}&as=away&remote=1`);
  assert.equal((await call(path)).status, 410);
  assert.equal((await call(path, { cookie: yes.cookie })).status, 303, "the same phone opens it again");
  assert.equal((await address("away")).path, null);
  assert.equal((await call("/p/" + "x".repeat(32))).status, 404);
  assert.equal((await call(path, { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);
  // What this phone may do, and what not.
  const me = `/api/panel-phone/${panel.id}/away`, cookie = yes.cookie;
  const got = await call(me, { cookie });
  assert.equal(got.status, 200);
  assert.equal(got.data.chip.key, undefined, "the board's key is not for this phone");
  for (const [p, body] of [["/api/control-panels"], [`/api/control-panels/${panel.id}`], ["/api/control-panels", { ...panel, name: "x" }], [`/api/panel-phone/${panel.id}/home`], [me + "/relay", { board: true }], ["/api/flows"].slice(0, 1)])
    assert.equal((await call(p, { body, cookie })).status, 403, p);
  assert.equal((await call(me)).status, 403, "without the cookie");
  // A new address: the old phone is out at once.
  const line = await live(me + "/live", cookie);
  const next = await address("away", true);
  assert.ok(next.path && next.path !== path);
  await line.wait((e) => e.kind === "out");
  assert.equal((await call(me, { cookie })).status, 403);
});
test("orders go through the phone at home, and its answers come back", async () => {
  const join = async (place) => (await call((await address(place)).path, { method: "POST" })).cookie;
  const home = await join("home"), away = await join("away");
  const at = (place) => `/api/panel-phone/${panel.id}/${place}`;
  assert.ok((await call(at("home"), { cookie: home })).data.chip.key);
  const up = widgets["button:▲"], lamp = widgets["switch:💡"], speed = panel.widgets.find((w) => w.type === "slider");
  const send = (widget, input, seq) => call(at("away") + "/send", { body: { widget, input, from: "a", seq }, cookie: away });
  const b = await live(at("away") + "/live", away);
  assert.match((await send(lamp.id, { on: true })).data.error, /passive phone is not open/);
  const a = await live(at("home") + "/live", home);
  await b.wait((e) => e.kind === "phones" && e.home && e.away);
  const relay = (body) => call(at("home") + "/relay", { body, cookie: home });
  // No ESP32 yet: a press is a number on the phone at home, and no order for a board.
  for (const [body, label] of [[{ test: true }, ""], [{ widget: lamp.id, input: { on: true } }, "💡"]]) {
    const press = call(at("away") + "/send", { body, cookie: away });
    const t = await a.wait((e) => e.kind === "test" && e.label === label);
    await relay({ ack: t.n, ok: true });
    const r = await press;
    assert.deepEqual([r.status, r.data.test, r.data.count, t.count], [200, true, label ? 2 : 1, label ? 2 : 1]);
  }
  assert.ok(!a.events.some((e) => e.kind === "order"));
  // It stays on, on both phones, also for one that comes back.
  for (const line of [a, b]) assert.equal((await line.wait((e) => e.kind === "board" && e.id === lamp.id)).value, "1");
  const back = await live(at("away") + "/live", away);
  assert.equal((await back.wait((e) => e.kind === "board" && e.id === lamp.id)).value, "1");
  back.stop();
  await relay({ board: true, values: { [lamp.id]: "0", nobody: "7" } });
  await b.wait((e) => e.kind === "phones" && e.board);
  await b.wait((e) => e.kind === "board" && e.id === lamp.id && e.value === "0");
  assert.ok(!b.events.some((e) => e.id === "nobody"));
  // The order, with the answer of the phone at home.
  const answer = send(lamp.id, { on: true }, 1);
  const o = await a.wait((e) => e.kind === "order");
  assert.deepEqual([o.id, o.value, o.hold], [lamp.id, "1", false]);
  await relay({ ack: o.n, ok: true, values: { [lamp.id]: "1" } });
  assert.equal((await answer).status, 200);
  await b.wait((e) => e.kind === "board" && e.value === "1");
  // The other phone cannot say that it did.
  const second = send(up.id, { down: true }, 3);
  const h = await a.wait((e) => e.kind === "order" && e.id === up.id);
  assert.equal(h.hold, true);
  assert.equal((await call(at("away") + "/relay", { body: { ack: h.n, ok: true }, cookie: away })).status, 403);
  await relay({ ack: h.n, ok: false });
  assert.equal((await second).status, 504);
  // A late "on" after its "off" is dropped.
  const before = a.events.length;
  assert.equal((await send(up.id, { down: true }, 2)).data.late, true);
  assert.equal(a.events.slice(before).filter((e) => e.kind === "order").length, 0);
  assert.equal((await send(speed.id, { value: 1000 })).status, 400);
  // The phone at home goes: no board any more.
  a.stop();
  await b.wait((e) => e.kind === "phones" && !e.home && !e.board);
  b.stop();
});
test("the camera and the place of a phone: only when shared, only while looked at, not kept", async () => {
  const cookies = {};
  for (const p of ["home", "away"]) cookies[p] = (await call((await address(p, true)).path, { method: "POST" })).cookie;
  const at = (p) => `/api/panel-phone/${panel.id}/${p}`;
  const share = (p, body) => call(at(p) + "/share", { body, cookie: cookies[p] });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(500, 7)]);
  const send = async (p, body = jpeg) => (await fetch(base + at(p) + "/picture", { method: "POST", headers: { ...WEB, "Content-Type": "image/jpeg", cookie: cookies[p] }, body })).status;
  const home = await live(at("home") + "/live", cookies.home), away = await live(at("away") + "/live", cookies.away);
  await away.wait((e) => e.kind === "phones" && e.home);
  assert.equal(await send("home"), 409, "not shared");
  await share("home", { cam: true });
  await away.wait((e) => e.kind === "cam" && e.on);
  assert.equal(await send("home"), 409, "nobody looks");
  await share("away", { look: true, facing: "user" });
  assert.equal((await home.wait((e) => e.kind === "look" && e.on)).facing, "user");
  assert.equal(await send("home", Buffer.from("not a picture".repeat(20))), 400);
  assert.equal(await send("away"), 403);
  assert.equal(await send("home"), 200);
  await away.wait((e) => e.kind === "eye");
  const got = await fetch(base + at("away") + "/picture", { headers: { ...WEB, cookie: cookies.away } });
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), jpeg);
  assert.equal((await fetch(base + at("away") + "/picture", { headers: WEB })).status, 403);
  // The person at home stops: the last picture is gone too. The other phone cannot start it.
  await share("away", { cam: true });
  await share("home", { cam: false });
  await away.wait((e) => e.kind === "cam" && !e.on);
  assert.equal((await fetch(base + at("away") + "/picture", { headers: { ...WEB, cookie: cookies.away } })).status, 404);
  // Where it is.
  assert.equal((await share("home", { gps: { lat: 141, lon: 2 } })).status, 400);
  await share("home", { gps: { lat: 41.9, lon: -87.7, acc: 12.4 } });
  assert.equal((await away.wait((e) => e.kind === "gps" && e.at)).at.acc, 12);
  home.stop();
  await away.wait((e) => e.kind === "gps" && e.place === "home" && !e.at);
  away.stop();
});
test("every connection has a reference number of its own, which opens nothing", async () => {
  const before = await address("away", true);
  assert.match(before.ref, /^\d{3}-\d{3}$/);
  assert.notEqual(before.ref, (await address("home")).ref);
  const cookie = (await call(before.path, { method: "POST" })).cookie;
  assert.equal((await address("away")).ref, before.ref, "the same once it is linked");
  const line = await live(`/api/panel-phone/${panel.id}/away/live`, cookie);
  assert.equal((await line.wait((e) => e.kind === "me")).ref, before.ref);
  const row = (await call("/api/panel-phones", { cookie: owner })).data.find((r) => r.ref === before.ref);
  assert.deepEqual([row.panel, row.place, row.here, row.name], [panel.id, "away", true, panel.name]);
  assert.equal((await call("/api/panel-phones", { cookie })).status, 403, "a phone does not see the others");
  assert.equal((await call("/p/" + before.ref)).status, 404);
  line.stop();
  assert.notEqual((await address("away", true)).ref, before.ref, "another phone, another number");
});
test("phones linked before there were numbers get one", () => {
  const { openStore } = require("../lib/store"), { PanelPhones } = require("../lib/panelphones");
  const s = openStore(":memory:");
  s.db.exec("CREATE TABLE panel_phones (panel TEXT NOT NULL, place TEXT NOT NULL, token TEXT, token_hash TEXT NOT NULL, until INTEGER NOT NULL, cookie_hash TEXT, joined TEXT, PRIMARY KEY (panel, place))");
  s.db.exec("INSERT INTO panel_phones VALUES ('p','home',NULL,'h',0,'c','2026-12-30'),('p','away',NULL,'i',0,'d','2026-12-30')");
  const refs = new PanelPhones(s.db).phones("p").map((x) => x.ref);
  assert.ok(refs.every((r) => /^\d{3}-\d{3}$/.test(r)) && refs[0] !== refs[1]);
  assert.deepEqual(new PanelPhones(s.db).phones("p").map((x) => x.ref), refs, "they stay");
  s.close();
});
test("the management page: pairs, data used, delete", async () => {
  assert.equal((await call("/phonelinks")).status, 200);
  const cookies = {}, refs = {};
  for (const p of ["home", "away"]) {
    const x = await address(p, true);
    refs[p] = x.ref;
    cookies[p] = (await call(x.path, { method: "POST" })).cookie;
  }
  const at = (p) => `/api/panel-phone/${panel.id}/${p}`;
  const rows = async () => Object.fromEntries((await call("/api/panel-phones", { cookie: owner })).data.map((r) => [r.ref, r]));
  assert.equal((await rows())[refs.away].use.total.up, 0);
  const got = await call(at("away"), { cookie: cookies.away });
  const text = JSON.stringify({ gps: { lat: 1, lon: 2, acc: 3 } });
  await call(at("away") + "/share", { body: JSON.parse(text), cookie: cookies.away });
  await call(at("away"), {}); // without the cookie: nobody's data
  const u = (await rows())[refs.away];
  assert.equal(u.use.total.up, text.length);
  assert.equal(u.use.total.down, JSON.stringify(got.data).length + JSON.stringify({ ok: true }).length + 0 * u.use.total.cam + (Buffer.byteLength(JSON.stringify(got.data)) - JSON.stringify(got.data).length));
  assert.deepEqual(u.use.today, u.use.total);
  assert.ok(u.seen);
  // Only the owner deletes; the phone is out at once and leaves nothing.
  const line = await live(at("away") + "/live", cookies.away);
  assert.equal((await call("/api/panel-phones/" + refs.away, { method: "DELETE", cookie: cookies.away })).status, 403);
  store.createUser({ name: "bob", password: "correct horse 2" });
  const bob = (await call("/api/auth/login", { body: { name: "bob", password: "correct horse 2" } })).cookie;
  assert.deepEqual((await call("/api/panel-phones", { cookie: bob })).data, []);
  assert.equal((await call("/api/panel-phones/" + refs.away, { method: "DELETE", cookie: bob })).status, 404);
  assert.equal((await call("/api/panel-phones/" + refs.away, { method: "DELETE", cookie: owner })).status, 200);
  await line.wait((e) => e.kind === "out");
  assert.equal((await call(at("away"), { cookie: cookies.away })).status, 403);
  assert.equal((await call(at("home"), { cookie: cookies.home })).status, 200, "the other phone stays");
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM panel_phone_use WHERE ref = ?").get(refs.away).n, 0);
  assert.ok(!(await rows())[refs.away]);
  assert.equal((await call(`/api/panel-phones/${refs.home}?both=1`, { method: "DELETE", cookie: owner })).status, 200);
  assert.deepEqual((await call("/api/panel-phones", { cookie: owner })).data, []);
  assert.ok((await address("away")).path, "Save makes new codes");
});
test("the gyroscope: the active phone's own goes to the passive one, or it asks for that one's", async () => {
  const cookies = {};
  for (const p of ["home", "away"]) cookies[p] = (await call((await address(p, true)).path, { method: "POST" })).cookie;
  const at = (p) => `/api/panel-phone/${panel.id}/${p}`;
  const share = (p, body) => call(at(p) + "/share", { body, cookie: cookies[p] });
  assert.equal((await share("away", { gyro: [1, 2, 3] })).status, 409, "the passive phone is not there");
  const home = await live(at("home") + "/live", cookies.home), away = await live(at("away") + "/live", cookies.away);
  await away.wait((e) => e.kind === "phones" && e.home);
  for (const bad of [[1, 2], [1, 2, "3"], [1, 2, 999], "x"]) assert.equal((await share("away", { gyro: bad })).status, 400);
  assert.equal((await share("away", { gyro: [1, -2, 300] })).status, 200);
  assert.deepEqual((await home.wait((e) => e.kind === "gyro")).v, [1, -2, 300]);
  await call(at("home") + "/relay", { body: { values: { gyro: "1 -2 300" } }, cookie: cookies.home });
  assert.equal((await away.wait((e) => e.kind === "board" && e.id === "gyro")).value, "1 -2 300");
  await share("away", { gyroAsk: true });
  assert.equal((await home.wait((e) => e.kind === "gyroAsk")).on, true);
  away.stop(); // it leaves: the passive phone stops
  await home.wait((e) => e.kind === "gyroAsk" && !e.on);
  home.stop();
});
test("the active phone starts the connection with the ESP32", async () => {
  const cookies = {};
  for (const p of ["home", "away"]) cookies[p] = (await call((await address(p, true)).path, { method: "POST" })).cookie;
  const at = (p) => `/api/panel-phone/${panel.id}/${p}`;
  const pair = (p = "away") => call(at(p) + "/pair", { body: {}, cookie: cookies[p] });
  const relay = (body) => call(at("home") + "/relay", { body, cookie: cookies.home });
  assert.equal((await pair()).status, 409);
  const home = await live(at("home") + "/live", cookies.home), away = await live(at("away") + "/live", cookies.away);
  await away.wait((e) => e.kind === "phones" && e.home);
  assert.equal((await pair("home")).status, 403);
  const asked = pair(), e = await home.wait((x) => x.kind === "pair");
  await relay({ ack: e.n, ok: true, say: "tap" });
  assert.equal((await asked).data.say, "tap");
  await relay({ pair: "confirm" });
  await away.wait((x) => x.kind === "phones" && x.pair === "confirm");
  await relay({ board: true });
  assert.equal((await away.wait((x) => x.kind === "phones" && x.board)).pair, "");
  home.stop();
  away.stop();
});
