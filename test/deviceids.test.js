// Device IDs the 📱 PWA button gives boards (lib/store.js device_ids, /api/device-ids):
// each belongs to one account and one board (a chip of a flow), unique on the server,
// so two boards never answer the same phone.
process.env.DB_PATH = ":memory:";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { openStore } = require("../lib/store");

const flowOf = (name) => ({ name, nodes: [], edges: [] });

test("one board per Device ID: another board of the account must take it over; another account never gets it", () => {
  const store = openStore(":memory:");
  const ann = store.createUser({ name: "ann", password: "Correct-horse-9" });
  const bob = store.createUser({ name: "bob", password: "Correct-horse-9" });
  const a1 = store.saveFlow(flowOf("Garage"), ann);
  const a2 = store.saveFlow(flowOf("Garden"), ann);
  const b1 = store.saveFlow(flowOf("Bob's"), bob);
  assert.deepEqual(store.claimDeviceId("relay-abc", a1.id, "", ann), { ok: true, id: "relay-abc" });
  assert.equal(store.claimDeviceId("relay-abc", a1.id, "", ann).ok, true, "the same board again");
  // Another board of Ann's: told which flow has it, then it can take it over.
  const clash = store.claimDeviceId("RELAY-ABC", a2.id, "", ann);
  assert.equal(clash.ok, false);
  assert.equal(clash.taken, "board");
  assert.equal(clash.flowName, "Garage");
  assert.equal(store.claimDeviceId("relay-abc", a2.id, "", ann, true).ok, true);
  assert.equal(store.listDeviceIds(ann)[0].flowName, "Garden");
  // Bob never gets it, not even with move, and doesn't see Ann's.
  assert.deepEqual(store.claimDeviceId("Relay-ABC", b1.id, "", bob, true), { ok: false, taken: "account" });
  assert.deepEqual(store.listDeviceIds(bob), []);
  // A board that gets a new ID frees its old one.
  assert.equal(store.claimDeviceId("relay-new", a2.id, "", ann).ok, true);
  assert.deepEqual(store.listDeviceIds(ann).map((d) => d.id), ["relay-new"]);
  // Chips of a multi-chip project are boards of their own.
  assert.equal(store.claimDeviceId("relay-c1", a1.id, "c1", ann).ok, true);
  assert.equal(store.claimDeviceId("relay-c2", a1.id, "c2", ann).ok, true);
  assert.equal(store.listDeviceIds(ann).length, 3);
  // The board's QR link is kept with it, for its owner only; it stays when the board
  // claims its ID again without one, and goes when the ID moves to another board.
  assert.equal(store.claimDeviceId("relay-c1", a1.id, "c1", ann, false, "http://relay-c1.local/#k=abc").ok, true);
  assert.equal(store.claimDeviceId("relay-c1", a1.id, "c1", ann).ok, true);
  assert.equal(store.listDeviceIds(ann).find((d) => d.id === "relay-c1").link, "http://relay-c1.local/#k=abc");
  assert.equal(store.claimDeviceId("relay-c1", a1.id, "c2", ann, true).ok, true);
  assert.equal(store.listDeviceIds(ann).find((d) => d.id === "relay-c1").link, null, "another board: not its key");
  // Each phone has its own key and QR link; only the owner sets them, and they go
  // when the ID moves to another board.
  const two = [
    { name: "Ann's phone", key: "aaaaaaaaaaaa1", link: "http://relay-c1.local/#k=aaaaaaaaaaaa1" },
    { name: "Tom's phone", key: "bbbbbbbbbbbb2", link: "http://relay-c1.local/#k=bbbbbbbbbbbb2" },
  ];
  assert.equal(store.setPhones("relay-c1", bob, two), false);
  assert.equal(store.setPhones("relay-c1", ann, two), true);
  const kept = store.listDeviceIds(ann).find((d) => d.id === "relay-c1").phones;
  assert.deepEqual(kept.map((p) => [p.name, p.key]), [["Ann's phone", "aaaaaaaaaaaa1"], ["Tom's phone", "bbbbbbbbbbbb2"]]);
  assert.equal(store.setPhones("relay-c1", ann, two.slice(1)), true, "one removed");
  const left = store.listDeviceIds(ann).find((d) => d.id === "relay-c1").phones;
  assert.deepEqual(left.map((p) => p.key), ["bbbbbbbbbbbb2"]);
  assert.equal(left[0].created, kept[1].created, "a kept phone keeps its date");
  assert.equal(store.claimDeviceId("relay-c1", a2.id, "", ann, true).ok, true);
  assert.deepEqual(store.listDeviceIds(ann).find((d) => d.id === "relay-c1").phones, [], "another board: not its phones");
  // Freed: only by its owner.
  assert.equal(store.releaseDeviceId("relay-c1", bob), false);
  assert.equal(store.releaseDeviceId("relay-c1", ann), true);
});

test("the API: each account sees and claims its own Device IDs", async () => {
  const { app, store, stop } = require("../server");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = server.address().port;
  const ask = (method, url, { cookie, body } = {}) =>
    new Promise((ok, fail) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        { host: "127.0.0.1", port, method, path: url, headers: { ...(data && { "Content-Type": "application/json" }), ...(cookie && { Cookie: cookie }) } },
        (res) => {
          let text = "";
          res.on("data", (d) => (text += d));
          res.on("end", () => ok({ status: res.statusCode, json: text ? JSON.parse(text) : null, headers: res.headers }));
        },
      );
      req.on("error", fail);
      req.end(data);
    });
  try {
    store.createUser({ name: "dee", password: "Correct-horse-9", admin: true });
    store.createUser({ name: "eve", password: "Correct-horse-9" });
    const login = async (name) =>
      (await ask("POST", "/api/auth/login", { body: { name, password: "Correct-horse-9" } })).headers["set-cookie"][0].split(";")[0];
    const dee = await login("dee");
    const eve = await login("eve");
    const flow = (await ask("POST", "/api/flows", { cookie: dee, body: flowOf("Pump house") })).json;
    const evesFlow = (await ask("POST", "/api/flows", { cookie: eve, body: flowOf("Eve's") })).json;
    const claim = await ask("POST", "/api/device-ids", { cookie: dee, body: { id: "pump-7x", flowId: flow.id } });
    assert.deepEqual(claim.json, { ok: true, id: "pump-7x" });
    assert.equal((await ask("GET", "/api/device-ids", { cookie: dee })).json[0].flowName, "Pump house");
    const link = "https://micrologiclink.com/pwa/#setup=eyJrZXkiOiJhYmMifQ";
    assert.equal((await ask("POST", "/api/device-ids", { cookie: dee, body: { id: "pump-7x", flowId: flow.id, link } })).json.ok, true);
    assert.equal((await ask("GET", "/api/device-ids", { cookie: dee })).json[0].link, link);
    assert.equal((await ask("POST", "/api/device-ids", { cookie: dee, body: { id: "pump-7x", flowId: flow.id, link: "javascript:alert(1)" } })).status, 400);
    assert.deepEqual((await ask("GET", "/api/device-ids", { cookie: eve })).json, []);
    assert.equal((await ask("POST", "/api/device-ids", { cookie: eve, body: { id: "pump-7x", flowId: evesFlow.id } })).json.taken, "account");
    // Not on someone else's flow, and only sensible IDs.
    assert.equal((await ask("POST", "/api/device-ids", { cookie: eve, body: { id: "eve-1", flowId: flow.id } })).status, 404);
    assert.equal((await ask("POST", "/api/device-ids", { cookie: eve, body: { id: "bad id!", flowId: evesFlow.id } })).status, 400);
    // Its phones: one key each, checked; only Dee's.
    const phones = (list) => ask("PUT", "/api/device-ids/pump-7x/phones", { cookie: dee, body: { phones: list } });
    const p1 = { name: "Dee", key: "k1k1k1k1k1k1k1", link: "https://micrologiclink.com/pwa/#setup=abc" };
    const p2 = { name: "Sam", key: "k2k2k2k2k2k2k2", link: "http://pump-7x.local/#k=k2k2k2k2k2k2k2" };
    assert.deepEqual((await phones([p1, p2])).json, { ok: true });
    assert.deepEqual((await ask("GET", "/api/device-ids", { cookie: dee })).json[0].phones.map((p) => p.name), ["Dee", "Sam"]);
    assert.equal((await phones([p1, { ...p2, key: p1.key }])).status, 400, "the same key twice");
    assert.equal((await phones([{ ...p1, key: "a,b" + "c".repeat(12) }])).status, 400, "a comma would open the list");
    assert.equal((await phones([{ ...p1, key: "short" }])).status, 400);
    assert.equal((await phones([{ ...p1, name: "  " }])).status, 400);
    assert.equal((await phones([{ ...p1, link: "javascript:alert(1)" }])).status, 400);
    assert.equal((await phones(Array.from({ length: 21 }, (_, i) => ({ ...p1, key: `key${i}`.padEnd(12, "x") })))).status, 400);
    assert.equal((await ask("PUT", "/api/device-ids/pump-7x/phones", { cookie: eve, body: { phones: [p1] } })).status, 404);
    assert.equal((await ask("GET", "/api/device-ids", { cookie: dee })).json[0].phones.length, 2, "unchanged");
    assert.equal((await ask("DELETE", "/api/device-ids/pump-7x", { cookie: eve })).json.deleted, false);
    assert.equal((await ask("DELETE", "/api/device-ids/pump-7x", { cookie: dee })).json.deleted, true);
    // Guests have none on the server (theirs stay in the browser).
    assert.notEqual((await ask("GET", "/api/device-ids")).status, 200);
  } finally {
    stop();
    await new Promise((r) => server.close(r));
  }
});
