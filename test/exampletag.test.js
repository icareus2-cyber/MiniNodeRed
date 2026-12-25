const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");
const js = read("examples.js");
const from = js.indexOf("function exampleTagOf");
const exampleTagOf = new Function(js.slice(from, js.indexOf("\n}\n", from) + 3) + "return exampleTagOf;")();

test("the example on screen is named by its number: #76A", () => {
  const numbers = new Map([["chat", 76], ["learn", 1]]);
  assert.equal(exampleTagOf({ example: "chat", side: 0 }, numbers), "#76A");
  assert.equal(exampleTagOf({ example: "chat", side: 1 }, numbers), "#76B");
  assert.equal(exampleTagOf({ example: "learn" }, numbers), "#1");
  assert.equal(exampleTagOf({ name: "mine" }, numbers), "", "a project of one's own has none");
  assert.equal(exampleTagOf({ example: "chat" }, null), "", "numbers not here yet");
  assert.match(read("index.html"), /id="exampleTag"/);
});
