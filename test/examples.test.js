// Every example has its own fixed number (examples/numbers.json), shown as #N in the
// examples list so people can name one in a word. A new example needs an entry there.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dir = path.join(__dirname, "../examples");
const numbers = JSON.parse(fs.readFileSync(path.join(dir, "numbers.json"), "utf8"));

test("every example and board design has a number, and no number is used twice", () => {
  const flows = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "numbers.json").map((f) => f.slice(0, -5));
  const designs = fs.readdirSync(path.join(dir, "parts")).filter((f) => f.endsWith(".json")).map((f) => "parts/" + f.slice(0, -5));
  const products = fs.readdirSync(path.join(dir, "products")).filter((f) => f.endsWith(".json")).map((f) => "products/" + f.slice(0, -5));
  const all = [...flows, ...designs, ...products];
  const next = Math.max(0, ...Object.values(numbers)) + 1;
  for (const name of all)
    assert.ok(Number.isInteger(numbers[name]) && numbers[name] > 0, `${name} has no number: add "${name}": ${next} to examples/numbers.json`);
  for (const name of Object.keys(numbers)) assert.ok(all.includes(name), `examples/numbers.json lists ${name}, which is not an example (renamed or removed?)`);
  const seen = new Map();
  for (const [name, n] of Object.entries(numbers)) {
    assert.ok(!seen.has(n), `#${n} is used by both ${seen.get(n)} and ${name}`);
    seen.set(n, name);
  }
});

test("every example uses only nodes the node library (or a part: the pin nodes) offers", () => {
  const { upgrade } = require("../lib/flow");
  const c = require("../lib/nodes").catalog();
  // Threshold, Compare and Logic stay in examples: C/C++ does not run in the PC
  // simulation (the examples' tests) or on Linux boards.
  // Input device is offered as ADC capture and Camera (PALETTE_PRESETS in app.js).
  const offered = (n) => !c[n.type].legacy || (n.type === "input-device" && ["scope", "camera"].includes(n.config.device));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "numbers.json")) {
    const ex = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    assert.deepEqual(upgrade(ex.flow).nodes.filter((n) => !offered(n)).map((n) => n.type), [], f);
  }
});

test("every example fits the board it is saved with; one written for a board is saved with it", () => {
  const { analyze, validate } = require("../lib/flow");
  const { boards } = require("../lib/boards");
  // Boards a description may be written for, and the words that name them.
  const NAMED = { "ttgo-t-display": /TTGO T-Display/, "freenove-s3cam": /Freenove ESP32-S3/, "esp32s3-eth": /ESP32-S3-ETH/, "luckfox-pico-ultra-w": /Luckfox Pico Ultra/ };
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "numbers.json")) {
    const ex = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    if (ex.flow.chips?.length) continue;
    const own = ex.flow.board;
    if (own) {
      assert.ok(boards[own], `${f}: unknown board ${own}`);
      assert.deepEqual(analyze(validate(structuredClone(ex.flow)), own).errors, [], `${f} on its board ${own}`);
    }
    // Written for exactly one of these boards: saved with it (so it opens there).
    const named = Object.entries(NAMED).filter(([, re]) => re.test(ex.description)).map(([id]) => id);
    if (named.length === 1 && !own)
      assert.fail(`${f}: its description is for ${boards[named[0]].label}; save the flow with "board": "${named[0]}"`);
  }
});

test("a flow that does not fit the board on screen goes to the closest board: the same chip first", () => {
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  const fn = /function closestBoards\([\s\S]*?\r?\n\}\r?\n/.exec(app)[0];
  const boards = require("../lib/boards").publicBoards();
  const closestBoards = new Function("boards", `${fn}; return closestBoards;`)(boards);
  const order = closestBoards("esp32s3-eth").map((b) => b.id);
  const s3 = boards.filter((b) => /:esp32s3\b/.test(b.fqbn)).map((b) => b.id);
  assert.deepEqual(order.slice(0, s3.length).sort(), s3.sort(), "ESP32-S3 boards first");
  assert.ok(order.indexOf("esp32") < order.indexOf("esp8266"), "then other ESP32 boards, before the ESP8266");
  assert.equal(closestBoards("esp8266")[0].id, "esp8266");
  assert.match(app, /for \(const b of closestBoards\(current\)\)/);
  assert.match(app, /closestBoards\(current\.id\)\.find\(\(b\) => !b\.linux && fits\(b\)\)/);
});

test("the examples list shows the number in green before the title", () => {
  const src = fs.readFileSync(path.join(__dirname, "../public/examples.js"), "utf8");
  assert.match(src, /el\("span", "example-no", `#\$\{e\.no \|\| e\.number\}`\)/);
  const css = fs.readFileSync(path.join(__dirname, "../public/style.css"), "utf8");
  assert.match(css, /\.example-no \{\s*color: #1e8e4e;/);
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  assert.match(server, /number: numbers\[name\] \?\? null/);
});
