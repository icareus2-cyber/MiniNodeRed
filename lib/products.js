// Products: a complete circuit to start a flow from (a board with its parts wired,
// wiring steps, a safety note and a starter flow). They live in the products table of
// the SQLite store (lib/store.js). The ones shipped in examples/products/*.json are
// added once at start; an admin saves more from the editor (PRODUCTS tab).
const fs = require("node:fs");
const path = require("node:path");
const { validate, analyze } = require("./flow");
const { boards } = require("./boards");

const LIMITS = { title: 80, description: 1500, wiring: 30, step: 200, safety: 600 };
const NAME = /^[a-z0-9-]{1,64}$/;

// "ESP8266 + 2-channel relay" → "esp8266-2-channel-relay"
function nameFor(title) {
  const s = String(title)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "");
  return s || "product";
}

const text = (v, most, what) => {
  const s = String(v ?? "").trim();
  if (s.length > most) throw bad(`${what} is limited to ${most} characters.`);
  return s;
};
const bad = (message) => Object.assign(Error(message), { status: 400 });

// Checks what an admin sends; returns { name, title, description, wiring, safety, flow }.
// The flow is one chip (a product is one board) with its board and at least one part.
function checkProduct(body) {
  if (!body || typeof body !== "object") throw bad("A product needs a title and a flow.");
  const title = text(body.title, LIMITS.title, "The title");
  if (!title) throw bad("Give the product a title.");
  const description = text(body.description, LIMITS.description, "The description");
  const list = Array.isArray(body.wiring)
    ? body.wiring
    : String(body.wiring ?? "").split(/\r?\n/);
  const wiring = list.map((w) => text(w, LIMITS.step, "A wiring step")).filter(Boolean);
  if (wiring.length > LIMITS.wiring) throw bad(`At most ${LIMITS.wiring} wiring steps.`);
  const safety = text(body.safety, LIMITS.safety, "The safety note");
  const raw = structuredClone(body.flow);
  if (!raw || typeof raw !== "object") throw bad("A product needs its flow.");
  if (raw.chips?.length > 1) throw bad("A product is one board: save a flow with one chip.");
  delete raw.chips;
  delete raw.id;
  delete raw.product;
  if (!boards[raw.board]) throw bad("Choose the product's board first.");
  const flow = validate(raw);
  if (!flow.parts?.length) throw bad("A product is a board with its parts: add them in Peripheral devices first.");
  const errors = analyze(structuredClone(flow), flow.board).errors;
  if (errors.length) throw bad(`The flow does not fit ${boards[flow.board].label}: ${errors[0]}`);
  flow.name = title;
  return { name: nameFor(title), title, description, wiring, safety, flow };
}

// The products shipped with Microflow: examples/products/<name>.json, numbered in
// examples/numbers.json as "products/<name>".
function shippedProducts(examples) {
  const dir = path.join(examples, "products");
  let numbers = {};
  try {
    numbers = JSON.parse(fs.readFileSync(path.join(examples, "numbers.json"), "utf8"));
  } catch {}
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && NAME.test(f.slice(0, -5)))
    .map((f) => {
      const name = f.slice(0, -5);
      const p = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      return { name, number: numbers["products/" + name] ?? null, ...p, tests: p.tests || [] };
    });
}

// The list the PRODUCTS tab and the Device panel show (no flow: it is fetched on open).
const summary = (p) => ({
  name: p.name,
  number: p.number,
  title: p.title,
  description: p.description,
  wiring: p.wiring,
  safety: p.safety,
  board: p.flow.board,
  parts: p.flow.parts || [],
  builtin: p.builtin,
  ownerName: p.ownerName,
  updated: p.updated,
});

module.exports = { checkProduct, shippedProducts, summary, nameFor, NAME, LIMITS };
