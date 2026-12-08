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
    // A board on the home WiFi by its IP (Android phones can't always open .local names).
    assert.equal((await phones([{ ...p1, link: "http://192.168.1.145/phone#k=k1k1k1k1k1k1k1" }])).status, 200);
    assert.equal((await phones([{ ...p1, link: "http://10.0.0.7/#k=k1k1k1k1k1k1k1" }])).status, 200);
    assert.equal((await phones([{ ...p1, link: "http://8.8.8.8/#k=k1k1k1k1k1k1k1" }])).status, 400, "only home-network addresses");
    assert.equal((await phones([{ ...p1, link: "http://192.168.1.145.evil.com/#k=x" }])).status, 400);
    assert.deepEqual((await phones([p1, p2])).json, { ok: true });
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

// The 📱 PWA dialog (public/phonecontrol.js): the same board set up again from another
// flow (an example opened again is a new copy) keeps its Device ID, its phones' keys
// and its panel ID, so the phones' QR codes keep working.
test("phone control: the connected board keeps its Device ID, phones and panel across flows", async () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const src = fs.readFileSync(require("node:path").join(__dirname, "../public/phonecontrol.js"), "utf8").replace(/\r\n/g, "\n");
  const from = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
  const asked = [];
  const box = {
    flow: { id: "flow-new", nodes: [], edges: [] },
    chipLast: null,
    deviceField: "",
    calls: [],
    crypto: require("node:crypto").webcrypto,
  };
  vm.runInNewContext(
    `const $ = (id) => ({ value: deviceField });
     const api = async (url, body) => { calls.push(body); return calls.length === 1 ? { ok: false, taken: "board", flowName: "Old copy" } : { ok: true }; };
     const confirm = (text) => { asked.push(text); return false; };
     const saveFlow = async () => {};
     ` +
      from("const PHONE_HOME = ", "\n") +
      "\n" +
      from("function phoneSetupLink(c)", "\n}\n") +
      "\n}\n" +
      from("const randomDeviceId = ", "// The board's phones (each its own key") +
      from("const phoneLinkJson = ", "// ── 🔒 Security") +
      "\nthis.fns = { phoneDeviceIdFor, claimDeviceId, phonePanelOf, phoneSetupLink, phoneLocalHost, phoneHostOf };",
    Object.assign(box, { asked, btoa: (s) => Buffer.from(s, "binary").toString("base64"), atob: (s) => Buffer.from(s, "base64").toString("binary") }),
  );
  const { phoneDeviceIdFor, claimDeviceId, phonePanelOf, phoneSetupLink, phoneLocalHost, phoneHostOf } = box.fns;
  const link = phoneSetupLink({ device: "board-0p6p1j", panel: "n3c7ce627834c", key: "abcdefghijkm2345" });
  const ids = [
    { id: "board-0p6p1j", flowId: "flow-old", flowName: "Old copy", chip: "", phones: [{ name: "Mum", key: "abcdefghijkm2345", link }] },
    { id: "board-4f6k0g", flowId: "flow-older", flowName: "Older", chip: "", phones: [] },
  ];
  // Nothing connected: a new ID, as before.
  assert.match(phoneDeviceIdFor(ids, "board").id, /^board-/);
  assert.ok(!ids.some((d) => d.id === phoneDeviceIdFor(ids, "board").id));
  // The connected board reports one of the account's IDs: offered, with its phones.
  box.chipLast = { id: "BOARD-0P6P1J", at: Date.now() };
  const offer = phoneDeviceIdFor(ids, "board");
  assert.equal(offer.id, "board-0p6p1j");
  assert.equal(offer.running, true);
  assert.match(offer.note, /keeps that Device ID, and its phones keep their QR codes/);
  // An old status (over 10 minutes) is not trusted: another board may be on the port now.
  box.chipLast = { id: "board-0p6p1j", at: Date.now() - 11 * 60000 };
  assert.notEqual(phoneDeviceIdFor(ids, "board").id, "board-0p6p1j");
  // This flow's own ID still comes first.
  box.chipLast = { id: "board-0p6p1j", at: Date.now() };
  assert.equal(phoneDeviceIdFor([...ids, { id: "board-mine", flowId: "flow-new", chip: "", phones: [] }], "board").id, "board-mine");
  // The panel ID comes back from the phone's link (local mode or no links: none).
  assert.equal(phonePanelOf(ids[0]), "n3c7ce627834c");
  assert.equal(phonePanelOf(ids[1]), null);
  assert.equal(phonePanelOf({ phones: [{ link: "http://board.local/#k=abc" }] }), null);
  // The same board takes its ID over without asking; another board's ID asks first.
  assert.equal(await claimDeviceId("board-0p6p1j", true), true);
  assert.equal(asked.length, 0);
  assert.equal(box.calls[1].move, true);
  box.calls.length = 0;
  assert.equal(await claimDeviceId("board-0p6p1j", false), false, "Cancel: not taken over");
  assert.equal(asked.length, 1);
  // Local mode: the QR codes carry the connected board's IP (Android phones often
  // can't open .local names), else the address in the board's earlier links.
  box.chipLast = { id: "board-5o2d57", ip: "192.168.1.145", at: Date.now() };
  assert.equal(phoneLocalHost(ids, "board-5o2d57"), "192.168.1.145");
  box.chipLast = { id: "board-5o2d57", ip: "192.168.1.145", at: Date.now() - 11 * 60000 };
  assert.equal(phoneLocalHost(ids, "board-5o2d57"), "", "an old status: no address");
  box.chipLast = { id: "board-5o2d57", ip: "(IP unset)", at: Date.now() };
  const local = [
    { id: "board-5o2d57", phones: [{ link: "http://192.168.1.150/phone#k=abc" }] },
    { id: "board-x", phones: [{ link: "http://board-x.local/phone#k=abc" }] },
  ];
  assert.equal(phoneLocalHost(local, "board-5o2d57"), "192.168.1.150");
  assert.equal(phoneLocalHost(local, "board-x"), "", "a .local link: no address");
  assert.equal(phoneHostOf(" http://192.168.1.145/phone#k=x "), "192.168.1.145");
  assert.equal(phoneHostOf("Board-5o2d57.local"), "board-5o2d57.local");
  assert.equal(phoneHostOf("192.168.1.145:80 x"), "");
  assert.equal(phoneHostOf("10.0.0.7"), "10.0.0.7");
  assert.equal(phoneHostOf("8.8.8.8"), "", "only home-network addresses (as the server keeps them)");
  assert.equal(phoneHostOf("192.168.1.999"), "");
  assert.equal(phoneHostOf("example.com"), "");
});
