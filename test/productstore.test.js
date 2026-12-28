// Products in the SQLite store (lib/store.js, lib/products.js) and their API: the
// shipped ones are added once, an admin saves, changes and deletes them, guests and
// other users only read them.
process.env.DB_PATH = ":memory:";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { openStore } = require("../lib/store");
const { checkProduct, shippedProducts, nameFor } = require("../lib/products");

const examples = path.join(__dirname, "../examples");
const relay2 = require("../examples/products/esp8266-relay-2ch.json");

test("the shipped products are added once; one an admin deleted stays deleted", () => {
  const store = openStore(":memory:");
  const shipped = shippedProducts(examples);
  assert.ok(shipped.length >= 3);
  assert.equal(store.seedProducts(shipped), shipped.length);
  assert.equal(store.seedProducts(shipped), 0, "a second start adds nothing");
  // A newer shipped copy replaces one nobody changed, not one an admin changed.
  const newer = shipped.map((p) => ({ ...p, description: p.description + " (newer)" }));
  store.saveProduct(checkProduct({ ...shipped[2], wiring: shipped[2].wiring.join("\n"), title: "Changed" }), null, shipped[2].name);
  store.seedProducts(newer);
  assert.match(store.getProduct(shipped[0].name).description, /\(newer\)$/);
  assert.equal(store.getProduct(shipped[2].name).title, "Changed");
  assert.doesNotMatch(store.getProduct(shipped[2].name).description, /\(newer\)$/);
  const list = store.listProducts();
  assert.deepEqual(list.map((p) => p.number).slice(0, 3), [63, 64, 65], "numbered, in order");
  assert.ok(list.every((p) => p.builtin && p.flow.board && p.wiring.length));
  assert.ok(store.deleteProduct("esp8266-relay-1ch"));
  assert.equal(store.seedProducts(shipped), 0);
  assert.equal(store.getProduct("esp8266-relay-1ch"), null);
});

test("a saved product gets a free name; changing it keeps its name and creation time", () => {
  const store = openStore(":memory:");
  store.seedProducts(shippedProducts(examples));
  const body = { title: "Garage door", description: "Opens the door", wiring: "D1 → IN1\n\nGND → GND", safety: "", flow: relay2.flow };
  const one = store.saveProduct(checkProduct(body), null);
  assert.equal(one.name, "garage-door");
  assert.deepEqual(one.wiring, ["D1 → IN1", "GND → GND"], "one step per line, blank lines dropped");
  assert.equal(one.number, null, "only shipped products have a number");
  assert.equal(one.builtin, false);
  assert.equal(one.flow.name, "Garage door");
  const two = store.saveProduct(checkProduct(body), null);
  assert.equal(two.name, "garage-door-2");
  // A name a shipped product had (even deleted) is not given out again.
  store.deleteProduct("esp8266-relay-2ch");
  const again = store.saveProduct(checkProduct({ ...body, title: "ESP8266 relay 2ch" }), null);
  assert.equal(again.name, "esp8266-relay-2ch-2");
  const changed = store.saveProduct(checkProduct({ ...body, title: "Garage door opener" }), null, "garage-door");
  assert.equal(changed.name, "garage-door");
  assert.equal(changed.title, "Garage door opener");
  assert.equal(changed.created, one.created);
  assert.throws(() => store.saveProduct(checkProduct(body), null, "nope"), /not found/);
});

test("a product is checked: a title, one board, its parts, a flow that fits", () => {
  const flow = relay2.flow;
  assert.throws(() => checkProduct({ title: "", flow }), /title/);
  assert.throws(() => checkProduct({ title: "x".repeat(81), flow }), /80 characters/);
  assert.throws(() => checkProduct({ title: "No board", flow: { ...flow, board: undefined } }), /board/);
  assert.throws(() => checkProduct({ title: "No parts", flow: { ...flow, parts: [] } }), /parts/);
  assert.throws(() => checkProduct({ title: "Two chips", flow: { ...flow, chips: [{ id: "a" }, { id: "b" }] } }), /one board/);
  assert.throws(() => checkProduct({ title: "Wrong board", flow: { ...flow, board: "freenove-s3cam" } }), /does not fit/);
  assert.throws(() => checkProduct({ title: "Long", flow, wiring: Array(31).fill("x") }), /30 wiring/);
  assert.equal(nameFor("ESP32 · Relay (4×)!"), "esp32-relay-4");
  assert.equal(nameFor("…"), "product");
});

test("the API: everyone reads products, only an admin saves, changes and deletes them", async () => {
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
    const list = await ask("GET", "/api/products");
    assert.equal(list.status, 200);
    assert.ok(list.json.some((p) => p.name === "esp8266-relay-4ch" && p.number === 65 && p.parts.length === 4));
    assert.equal(list.json[0].flow, undefined, "the list leaves the flows out");
    const one = await ask("GET", "/api/products/esp8266-relay-2ch");
    assert.equal(one.json.flow.board, "esp8266");
    assert.equal((await ask("GET", "/api/products/nope")).status, 404);
    // Before any account this PC is the admin; afterwards only an admin is.
    const body = { title: "Pump", wiring: ["D1 → IN1"], flow: relay2.flow };
    const made = await ask("POST", "/api/products", { body });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(made.json.name, "pump");
    store.createUser({ name: "boss", password: "Correct-horse-9", admin: true });
    store.createUser({ name: "bob", password: "Correct-horse-9" });
    const login = async (name) =>
      (await ask("POST", "/api/auth/login", { body: { name, password: "Correct-horse-9" } })).headers["set-cookie"][0].split(";")[0];
    const boss = await login("boss");
    const bob = await login("bob");
    assert.equal((await ask("POST", "/api/products", { cookie: bob, body })).status, 403);
    assert.equal((await ask("PUT", "/api/products/pump", { cookie: bob, body })).status, 403);
    assert.equal((await ask("DELETE", "/api/products/pump", { cookie: bob })).status, 403);
    assert.equal((await ask("GET", "/api/products", { cookie: bob })).status, 200, "users read them");
    // Opening a product makes the user's own flow from it, which remembers the product.
    const opened = await ask("POST", "/api/products/pump", { cookie: bob });
    assert.equal(opened.status, 200);
    assert.equal(opened.json.product, "pump");
    // The admin changes the texts only (the circuit stays), then deletes it.
    const put = await ask("PUT", "/api/products/pump", { cookie: boss, body: { title: "Water pump", safety: "Mains: ask an electrician." } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal(put.json.title, "Water pump");
    assert.equal(put.json.parts.length, 2);
    assert.equal((await ask("DELETE", "/api/products/pump", { cookie: boss })).json.deleted, true);
    assert.equal((await ask("GET", "/api/products/pump")).status, 404);
  } finally {
    stop();
    await new Promise((r) => server.close(r));
  }
});
