// Which program a board runs. The board's status ("mf?", MF:{…}) carries the name of its
// project, the example it came from ("76A") and a fingerprint of the flow, so Microflow can
// tell whether the board has the flow on screen before it tests it (public/progcheck.js).
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
let numbers;
const exampleNumber = (name) => {
  try {
    numbers ??= JSON.parse(fs.readFileSync(path.join(__dirname, "..", "examples", "numbers.json"), "utf8"));
  } catch {
    numbers = {};
  }
  return Object.hasOwn(numbers, name) ? numbers[name] : null;
};
// Keys in a fixed order, so the same flow gives the same text however it was saved.
const ordered = (v) =>
  Array.isArray(v)
    ? v.map(ordered)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, ordered(v[k])]))
      : v;
const byText = (list) => list.map((x) => JSON.stringify(ordered(x))).sort();
// { hash, name, ex } of a validated flow (before its parts are worked out). Only what the
// program does counts: not the places on the canvas, the tabs, or the project's name.
function progOf(flow) {
  const strip = ({ x, y, tab, chip, w, h, extra, ...rest }) => rest;
  const text = JSON.stringify([byText(flow.nodes.map(strip)), byText(flow.edges), byText((flow.parts || []).map(strip)), flow.language || "", ...(flow.watchdog ? [flow.watchdog] : [])]);
  const no = typeof flow.example === "string" ? exampleNumber(flow.example) : null;
  return {
    hash: createHash("sha256").update(text).digest("hex").slice(0, 10),
    name: String(flow.name || "").replace(/[\x00-\x1f"\\]/g, " ").trim().slice(0, 60),
    ex: no === null ? "" : `${no}${flow.side === 0 || flow.side === 1 ? "AB"[flow.side] : ""}`,
  };
}
// The part of the status line, inside a C++ string literal.
const status = (p, board) => JSON.stringify(`,"prog":"${p.hash}","flow":${JSON.stringify(p.name)}${p.ex ? `,"ex":"${p.ex}"` : ""},"board":"${board}"`).slice(1, -1);
module.exports = { progOf, status };
