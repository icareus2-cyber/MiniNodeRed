// Two boards joined by wires (lib/pairtest.js), with simulated boards: Board Doctor's
// answers to one, read, wave and count, and wires that each pass up to some speed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pair = require("../lib/pairtest");
const doctorfw = require("../lib/doctorfw");

const ALL = [1, 2, 4, 5, 6, 7, 8, 9, 10, 45];
const SAFE = ALL.filter((p) => p !== 45);
// wires: [{ a, b, hz (fastest it passes), way? "ab" | "ba" (a diode) }]. extra: { a: { tied: [[p, q]], high: [p], dead: [p] } }
function bench(wires, extra = {}, chips = {}) {
  const boards = {};
  const mode = { a: {}, b: {} }; // pin → "h" | "l" | "d" | "W:hz"
  const level = (s, p) => {
    const m = mode[s][p];
    if (m === "h") return !(extra[s]?.dead || []).includes(p);
    if ((extra[s]?.high || []).includes(p)) return true;
    const o = s === "a" ? "b" : "a";
    for (const t of extra[s]?.tied || []) if (t.includes(p)) for (const q of t) if (q !== p && mode[s][q] === "h") return true;
    for (const w of wires) {
      if (w[s] !== p || (w.way && w.way[1] !== s)) continue;
      if (mode[o][w[o]] === "h") return true;
    }
    return false;
  };
  const lv = (s) => ALL.map((p) => (level(s, p) ? "1" : "0")).join("");
  for (const s of ["a", "b"]) {
    const o = s === "a" ? "b" : "a";
    boards[s] = {
      name: s === "a" ? "COM5" : "COM6",
      async ask(cmd) {
        const [, verb, x, y] = cmd.split(" ");
        if (verb === "info") return { dr: "info", chip: chips[s] || "ESP32-S3", mac: s === "a" ? "AA" : "BB", board: "esp32s3", build: "t" };
        if (verb === "echo") return { dr: "echo", d: x };
        if (verb === "pins") return { dr: "pins", all: ALL, safe: SAFE };
        if (verb === "read") return { dr: "read", lv: lv(s) };
        if (verb === "one") {
          for (const p of SAFE) mode[s][p] = "d";
          if (+x >= 0) mode[s][+x] = "h";
          return { dr: "one", p: +x, lv: lv(s) };
        }
        if (verb === "set") {
          for (const p of SAFE) mode[s][p] = undefined;
          return { dr: "set" };
        }
        if (verb === "wave") {
          for (const p of y.split(",")) mode[s][+p] = +x ? `W:${x}` : undefined;
          return { dr: "wave", hz: +x, n: 1 };
        }
        if (verb === "count") {
          const us = +x * 1000 + 37;
          const c = y.split(",").map((p) => {
            const w = wires.find((w) => w[s] === +p);
            const f = +(mode[o][w?.[o]] || "").slice(2) || 0;
            const fine = w && (!w.way || w.way[1] === s) && f <= w.hz;
            return fine ? Math.round((f * us) / 1e6) : Math.round((f * us) / 2e6); // too fast: edges lost
          });
          return { dr: "count", us, c, pr: 1 };
        }
        throw Error("unknown " + cmd);
      },
    };
  }
  return boards;
}

test("pair: wires found both ways, with the speed each passes", async () => {
  const { a, b } = bench([
    { a: 4, b: 4, hz: 4e7 },
    { a: 5, b: 7, hz: 1e7 },
    { a: 6, b: 6, hz: 2e6 },
  ]);
  const steps = [];
  const r = await pair.run(a, b, { log: (t, d) => steps.push(d) });
  assert.equal(r.state, "pass", r.text);
  assert.deepEqual(r.wires.map((w) => [w.a, w.b, w.way, w.maxHz]), [
    [4, 4, "both", 4e7],
    [5, 7, "both", 1e7],
    [6, 6, "both", 2e6],
  ]);
  assert.equal(r.wires[0].atLeast.ab, true); // the fastest step passed: "or more"
  assert.match(r.text, /3 wires work both ways, 2 MHz or faster/);
  assert.equal(steps.at(-1), 1);
  assert.ok(steps.every((d, i) => !i || d >= steps[i - 1]), "progress only goes forward");
  assert.equal(r.a.chip, "ESP32-S3");
  assert.ok(r.a.usbMs.avg >= 0);
});

test("pair: one-way wires, joined pins and missing expected wires fail", async () => {
  const { a, b } = bench(
    [
      { a: 4, b: 4, hz: 4e7 },
      { a: 5, b: 5, hz: 4e7, way: "ab" },
      { a: 6, b: 8, hz: 4e7 },
      { a: 6, b: 9, hz: 4e7 },
    ],
    { a: { tied: [[1, 2]], high: [10] } },
  );
  const r = await pair.run(a, b, { expect: "4-4, 5-5, 7-7", speed: false });
  assert.equal(r.state, "fail");
  const texts = r.problems.map((p) => p.d).join("\n");
  assert.match(texts, /Board A: GPIO 1 and GPIO 2 are joined together/);
  assert.match(texts, /Board A GPIO 6 reaches board B GPIO 8 and 9/);
  assert.match(texts, /Board A: GPIO 10 is HIGH while nothing drives it/);
  assert.match(texts, /Wire A7–B7 was expected but not found/);
  assert.equal(r.wires.find((w) => w.a === 5).d, "signals pass from A to B only");
  assert.equal(r.wires.find((w) => w.a === 4).expected, true);
  assert.equal(r.wires.find((w) => w.b === 8).r, "fail"); // B8 → A6 too, but B9 also: a "both" wire, not expected
  assert.equal(r.steps, null);
});

test("pair: a minimum speed, a slow counter, no wires, the same board twice", async () => {
  let { a, b } = bench([{ a: 4, b: 4, hz: 4e7 }, { a: 5, b: 5, hz: 1e6 }]);
  let r = await pair.run(a, b, { minHz: 5e6 });
  assert.equal(r.state, "fail");
  assert.match(r.wires[1].d, /1 MHz at most; 5 MHz needed/);
  assert.deepEqual(r.wires[1].first.ab, { hz: 2e6, ok: false, want: 100074, got: 50037 });
  // An ESP32-C3 counts by interrupt: speeds above 100 kHz are not tried on it.
  ({ a, b } = bench([{ a: 4, b: 4, hz: 4e7 }], {}, { b: "ESP32-C3" }));
  r = await pair.run(a, b);
  assert.equal(r.wires[0].hz.ab, 1e5);
  assert.equal(r.wires[0].atLeast.ab, true);
  assert.equal(r.wires[0].hz.ba, 4e7);
  ({ a, b } = bench([]));
  r = await pair.run(a, b);
  assert.equal(r.state, "fail");
  assert.match(r.text, /No wires found/);
  ({ a, b } = bench([]));
  b.ask = a.ask;
  await assert.rejects(pair.run(a, b), /same board/);
  await assert.rejects(pair.run(a, bench([]).b, { stopped: () => true }), /Stopped/);
});

test("pair: expected wires, counting, port names", () => {
  assert.deepEqual(pair.parseExpect("4-4, 5-7;6:6"), [[4, 4], [5, 7], [6, 6]]);
  assert.deepEqual(pair.parseExpect([[1, 2]]), [[1, 2]]);
  assert.equal(pair.parseExpect(""), null);
  assert.throws(() => pair.parseExpect("4-"), /pairs of GPIO numbers/);
  assert.equal(pair.counted(1e6, 50000, 50000).ok, true);
  assert.equal(pair.counted(1e6, 50000, 50600).ok, false);
  assert.equal(pair.counted(1000, 50000, 52).ok, true); // ±2 edges at slow speeds
  assert.ok(pair.PORT.test("COM12") && pair.PORT.test("/dev/ttyACM0") && !pair.PORT.test("COM1; rm"));
  assert.equal(pair.hz(13333333), "13.33 MHz");
});

test("pair: Board Doctor's firmware answers one, set, wave and count", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "lib", "doctorfw.js"), "utf8");
  for (const v of ["set", "one", "wave", "count"]) assert.ok(src.includes(`if (v == "${v}") return mfDr`), v);
  assert.match(doctorfw.includes, /#if SOC_PCNT_SUPPORTED\n#include <driver\/pulse_cnt.h>/);
});
