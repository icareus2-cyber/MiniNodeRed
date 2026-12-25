// 📄 In words (public/words.js), the drawn parts (public/partpics.js), and what the
// project keeps of them.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { wordsDocument, wordsRequest, wordsAnswer } = require("../public/words");
const { PART_PICS } = require("../public/partpics");
const { validate, build } = require("../lib/flow");
const parts = require("../lib/parts");
const { progOf } = require("../lib/progfw");

const LED = { part: "LED", kind: "LED", pin: "Pin", gpio: "GPIO 2", dir: "board drives it", settings: "Active | HIGH" };
test("the document: board, wiring, words, and the program so far", () => {
  const text = wordsDocument({ name: "Lamp", board: "ESP32", facts: ["Arduino board: a:b:c"], wiring: [LED], words: "撳個掣，LED 着 5 秒。\n", program: ["BTN1: Button → CODE1"], code: [{ name: "CODE1", text: "LED2 = 1;" }] });
  assert.match(text, /^# Lamp\n\n## Board\n\nESP32\n- Arduino board: a:b:c\n\n## Wiring\n/);
  assert.match(text, /\| LED \| LED \| Pin \| GPIO 2 \| board drives it \| Active \/ HIGH \|/);
  assert.match(text, /## What it should do\n\n撳個掣，LED 着 5 秒。\n\n## The program so far\n\n- BTN1: Button → CODE1\n/);
  assert.match(text, /```cpp\nLED2 = 1;\n```\n$/);
  const empty = wordsDocument({ name: "", board: "ESP32", facts: [], wiring: [], words: "", program: [], code: [] });
  assert.match(empty, /# Project[\s\S]*No parts yet\.[\s\S]*\(not written yet\)\n$/);
  assert.match(wordsRequest("microflow", true), /^Update the Microflow program/);
  assert.match(wordsRequest("microflow"), /^Make the Microflow program/);
  assert.match(wordsRequest("platformio"), /platformio\.ini and src\/main\.cpp/);
});

test("an AI's answer: the flow is found in the text around it", () => {
  const flow = { nodes: [], edges: [] };
  const json = JSON.stringify(flow);
  for (const t of [json, `Here:\n\`\`\`json\n${json}\n\`\`\`\nGood luck {you}`, `Sure! {"flow": ${json}, "say": "done"} Bye`]) assert.deepEqual(wordsAnswer(t), flow, t);
  for (const t of ["", "hello", "{}", "```json\n{\"a\":1}\n```"]) assert.equal(wordsAnswer(t), null, t);
});

test("words and places are kept with the project, and do not change its program", () => {
  const flow = () => ({ name: "t", nodes: [{ id: "a", type: "inject", config: {} }], edges: [] });
  const with_ = { ...flow(), words: "x".repeat(9000), places: { cpu: { x: 10.4, y: -5 }, a: { x: "7", y: 1e9 }, gone: { x: 1, y: 1 }, bad: 3 } };
  const v = validate(structuredClone(with_));
  assert.equal(v.words.length, 8000);
  assert.deepEqual(v.places, { cpu: { x: 10, y: 0 }, a: { x: 7, y: 4000 } });
  assert.equal(progOf(v).hash, progOf(validate(flow())).hash);
  assert.deepEqual([validate({ ...flow(), phone: true }).phone, validate({ ...flow(), places: { phone: { x: 1, y: 2 } } }).places], [true, { phone: { x: 1, y: 2 } }]);
  const none = validate({ ...flow(), words: "  ", places: "no", phone: "yes" });
  assert.ok(!("words" in none) && !("places" in none) && !("phone" in none));
  build({ ...flow(), words: "hi", places: { cpu: { x: 1, y: 1 } } }, { board: "esp32", ssid: "n", host: "broker.local" });
});

test("every part has a drawing, of plain shapes", () => {
  const types = Object.keys(parts.partCatalog?.() || parts.types || parts.PARTS || {});
  for (const t of [...types, "led", "button", "camera", "phone", "inject", "terminal"]) assert.ok(PART_PICS[t], t);
  for (const [t, svg] of Object.entries(PART_PICS)) assert.doesNotMatch(svg, /script|href|undefined|NaN/, t);
});
