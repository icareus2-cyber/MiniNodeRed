#!/usr/bin/env node
// Two boards joined by wires, both running Board Doctor on this PC's USB: checks every
// wire and how fast it switches (lib/pairtest.js), for a test program to run before it
// starts. Prints JSON on stdout; exits 1 when the check fails (state "fail").
//
//   node tools/mfpair.js COM5 COM6
//   node tools/mfpair.js COM5 COM6 --expect 4-4,5-5,6-7 --min 1000000
//   node tools/mfpair.js COM5 COM6 --no-speed          wires only (a few seconds)
//
// With Microflow running, the same check is POST /api/doctor/pair { a, b, expect, minHz,
// speed }. Close Microflow's serial monitor for these ports first.
const { pairTest } = require("../lib/pairtest");

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};
const ports = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--expect") && !args[i - 1]?.startsWith("--min"));
if (ports.length !== 2) {
  console.error("usage: node tools/mfpair.js <port A> <port B> [--expect 4-4,5-7] [--min <Hz>] [--no-speed] [--quiet]");
  process.exit(2);
}
const quiet = args.includes("--quiet");
pairTest(ports[0], ports[1], {
  expect: opt("expect"),
  minHz: Number(opt("min")) || null,
  speed: !args.includes("--no-speed"),
  log: (text) => quiet || console.error(text),
}).then(
  (r) => {
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  },
  (e) => {
    console.log(JSON.stringify({ ok: false, state: "fail", text: e.message }, null, 2));
    process.exit(1);
  },
);
