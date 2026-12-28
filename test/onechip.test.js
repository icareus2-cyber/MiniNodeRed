// One project = one chip: projects saved before with several chips, and ⧉ Two boards.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { splitChips } = require("../public/onechip");
const { validate, analyze } = require("../lib/flow");

const read = (f) => fs.readFileSync(path.join(__dirname, "../public/" + f), "utf8").replace(/\r\n/g, "\n");
const examples = path.join(__dirname, "../examples");
const twoChip = fs
  .readdirSync(examples)
  .filter((f) => f.endsWith(".json") && f !== "numbers.json")
  .map((f) => ({ f, flow: JSON.parse(fs.readFileSync(path.join(examples, f), "utf8")).flow }))
  .filter((e) => e.flow?.chips?.length > 1);

test("every two-chip example splits into one complete project per chip", () => {
  assert.equal(twoChip.length, 11);
  for (const { f, flow } of twoChip) {
    const all = validate(structuredClone(flow));
    const parts = splitChips(all);
    assert.equal(parts.length, all.chips.length, f);
    const sum = (key) => parts.reduce((n, p) => n + (p[key] || []).length, 0);
    for (const key of ["nodes", "edges", "tabs", "parts"]) assert.equal(sum(key), (all[key] || []).length, `${f}: ${key}`);
    parts.forEach((p, i) => {
      assert.equal(p.chips, undefined);
      assert.equal(p.board, all.chips[i].board);
      assert.equal(p.deviceId, all.chips[i].deviceId);
      assert.ok(p.name.startsWith(all.chips[i].name) && p.name.length <= 100, p.name);
      assert.ok(!JSON.stringify(p.tabs).includes("chip\":"), f);
      const kept = validate(structuredClone({ ...p, partner: "x" }));
      assert.equal(kept.board, p.board);
      assert.equal(kept.deviceId, p.deviceId); // saved with the project
      assert.equal(kept.partner, "x");
      assert.deepEqual(analyze(kept, p.board).errors, [], `${f}: ${p.name}`);
    });
  }
});

test("a project with one chip in its list keeps its name; nodes without a tab go to the first chip", () => {
  const flow = {
    name: "One",
    chips: [{ id: "a", name: "Chip 1", board: "esp32", deviceId: "d" }],
    tabs: [{ id: "t1", name: "Flow 1", chip: "a" }],
    nodes: [{ id: "n", type: "debug", config: {} }],
    edges: [],
  };
  const [p] = splitChips(flow);
  assert.equal(p.name, "One");
  assert.equal(p.nodes.length, 1);
  assert.equal(p.board, "esp32");
});

test("the editor has no chip bar, split screens or link table", () => {
  const html = read("index.html");
  for (const id of ["chipTabs", "splitToggle", "slotB", "logSplit", "linksButton"]) assert.ok(!html.includes(`id="${id}"`), id);
  for (const f of ["splitview.js", "consolesplit.js", "linktable.js"]) {
    assert.ok(!html.includes(f), f);
    assert.ok(!fs.existsSync(path.join(__dirname, "../public", f)), f);
  }
  assert.doesNotMatch(read("app.js"), /flow\.chips\b|addChip|showChip/);
  // panelook.js in the head (a test window's look), splash.js right after its own markup; then onechip.js first (it says which window this
  // is), pair.js last (it wraps the buttons).
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts.slice(0, 3), ["panelook.js", "splash.js", "onechip.js"]);
  assert.deepEqual(scripts.slice(-2), ["pair.js", "testdock.js"]);
});

test("⧉ Two boards: each side is a page of its own, and only hears its own board", () => {
  const page = read("pairpage.js");
  assert.match(page, /frame\.src = `\/\?pane=\$\{side\}&flow=/);
  assert.match(page, /frame\.allow = "serial;/);
  // The page's own rules, run as window A.
  const src = read("onechip.js");
  const hears = (mode, uploading) =>
    new Function(
      "window", "location", "document", "module",
      `${src.replace('let paneIs = "real"', `let paneIs = "${mode}"`)}; return paneHears;`,
    )(
      { parent: {} },
      { search: "?pane=A&flow=1" },
      { documentElement: { classList: { add() {} } }, getElementById: () => ({ disabled: uploading }) },
      undefined,
    );
  assert.equal(hears("sim")({ kind: "debug", chip: "A" }), true);
  assert.equal(hears("sim")({ kind: "debug", chip: "B" }), false);
  assert.equal(hears("sim")({ kind: "progress" }), false);
  assert.equal(hears("real", true)({ kind: "progress" }), true); // its own upload
  assert.equal(hears("real", false)({ kind: "progress" }), false); // the other window's
  // A window reads the settings and never writes them.
  assert.match(read("app.js"), /function saveSettings\(\) \{\n  if \(PANE\) return;/);
});

test("🧪 Test board: the project a board runs is found, or opened from its example", async () => {
  const { projectOf, exampleOf } = require("../public/findboard");
  const { analyze } = require("../lib/flow");
  global.splitChips = splitChips;
  const ex = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/freenove-s3-two-board-chat.json"), "utf8"));
  const server = () => {
    const db = new Map();
    const ask = async (url, body) => {
      if (url === "flows" && !body) return [...db.values()].map(({ id, name }) => ({ id, name }));
      if (url === "flows") return db.set(body.id, structuredClone(body)), body;
      if (url === "flows/delete") return body.ids.forEach((id) => db.delete(id));
      if (url === "analyze") return analyze(structuredClone(body.flow), body.board);
      if (url === "examples") return [{ name: "freenove-s3-two-board-chat", number: 76 }, { name: "freenove-s3-two-board-chat-espnow", number: 77 }];
      if (url.startsWith("examples/")) {
        const doc = { ...validate(structuredClone(ex.flow)), id: "copy" };
        db.set("copy", doc);
        return structuredClone(doc);
      }
      return structuredClone(db.get(decodeURIComponent(url.slice(6))));
    };
    return { db, ask };
  };
  assert.deepEqual([exampleOf("76B"), exampleOf("5"), exampleOf("")], [{ number: 76, side: 1 }, { number: 5, side: undefined }, null]);
  const { db, ask } = server();
  const told = (f, board = "freenove-s3cam-n16r8") => {
    const p = analyze(structuredClone(f), board).prog;
    return { prog: p.hash, flow: p.name, ex: p.ex, board };
  };
  const [, b] = splitChips(validate(structuredClone(ex.flow))).map((f, side) => ({ ...f, side, example: "freenove-s3-two-board-chat" }));
  // Not saved here: opened from example 76, as its side B on this board, with A as partner.
  const first = await projectOf(told(b), [], ask);
  assert.equal(first.state, "same");
  assert.equal(db.size, 2);
  const doc = db.get(first.id);
  assert.deepEqual([doc.side, doc.board, db.get(doc.partner).side], [1, "freenove-s3cam-n16r8", 0]);
  // Saved now: that one, and no new copy.
  assert.deepEqual(await projectOf(told(b), [], ask), first);
  assert.equal(db.size, 2);
  // The board has a program changed since: the saved project of that name, told as older.
  assert.deepEqual(await projectOf({ ...told(b), prog: "0" }, [], ask), { id: first.id, state: "older" });
  assert.equal(db.size, 2);
  // A saved project of another example with the same first 60 letters is not taken for it.
  db.set("77", { ...structuredClone(doc), id: "77", example: "freenove-s3-two-board-chat-espnow" });
  assert.notEqual((await projectOf({ ...told(b), prog: "0" }, ["77"], ask)).id, "77");
  db.delete("77");
  assert.equal(await projectOf({ prog: "1", flow: "unknown", ex: "" }, [], ask), null);
  assert.equal(await projectOf({ build: "old" }, [], ask), null);
});

test("two-board examples are listed as A and B, each for its own board", () => {
  const { TWO_BOARDS, exampleEntries } = require("../public/onechip");
  assert.deepEqual(TWO_BOARDS, Object.fromEntries(twoChip.map(({ f, flow }) => [f.slice(0, -5), flow.chips.map((c) => [c.name, c.board])])));
  const boards = [
    { id: "esp8266", label: "ESP8266" },
    { id: "esp32", label: "ESP32" },
    { id: "freenove-s3cam", label: "Freenove" },
    { id: "freenove-s3cam-n16r8", label: "Freenove N16R8", variantOf: "freenove-s3cam" },
  ];
  const list = (board) =>
    exampleEntries(
      [
        { name: "learn-01-hello-flow", number: 1, title: "Hello", problem: null },
        { name: "freenove-s3-two-board-chat", number: 76, title: "Chat", problem: null },
        { name: "esp8266-esp32-i2c-link-test", number: 62, title: "I2C", problem: null },
      ],
      board,
      boards,
    ).map((e) => [e.no, !e.problem]);
  assert.deepEqual(list("freenove-s3cam-n16r8").slice(0, 3), [[1, true], ["76A", true], ["76B", true]]);
  assert.deepEqual(list("esp32").slice(3), [["62A", false], ["62B", true]]);
});
