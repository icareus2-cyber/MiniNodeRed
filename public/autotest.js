// ── 🧪 Auto test: Microflow tests a flow by itself ──
// The tests come from the flow (autoTests) and, with the AI assistant, from the AI. They
// work the board as a person would: type a command, press a button, send a message; then
// look at what each node handled (the node reports of the simulator, or of the real chip
// over the serial port). The same steps run on this PC (simulated) and on real boards.
//
// A test: { name, steps: [step…], moves } — moves: it works pins (not on real pins).
// A step: { board: 0 | 1, do: "command", text }          types text in the terminal
//         { board, do: "send", node, value }             runs a node with a value
//         { board, do: "press" | "release", node }       a button of an Input pin
//         { board, do: "set", node, value }              an analog input or a sensor
//         { board, do: "expect", node, value?, contains?, ms? }  the node handled this
//                                                        (any value without value / contains)
//         { board, do: "quiet", node, ms? }               the node handles nothing (for ms)
//         { do: "wait", ms }
// node: a node's id, or its variable name. Only what came after the last action counts.
const AUTO_WAIT = 4000;
const AUTO_MAX_MS = 20000;

const autoNode = (flow, key) => flow.nodes.find((n) => n.id === key) || flow.nodes.find((n) => n.name && n.name === key) || null;
function autoTopic(filter, topic) {
  const f = String(filter).split("/"),
    t = String(topic).split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length || (f[i] !== "+" && f[i] !== t[i])) return false;
  }
  return f.length === t.length;
}
const isRadio = (n, dir) => n.type === "mqtt-" + dir || n.type === "ble-" + dir;
const radioProtocol = (n) => (/^ble-/.test(n.type) ? "ble" : n.config?.protocol || "mqtt");
// Does what Radio out o (board a) sends reach Radio in i (board b)?
function autoReaches(o, a, i, b, ids, simulated) {
  const p = radioProtocol(o),
    q = radioProtocol(i);
  if (p === "ble" || q === "ble") return p === q && a !== b && o.config?.link === i.config?.link;
  if (p === "i2c" || q === "i2c")
    return !simulated && p === q && a !== b && (o.config.i2cRole || "controller") !== (i.config.i2cRole || "controller");
  const at = (n, k) => String(n.config?.topic || "").replaceAll("{{device}}", ids[k] || "{{device}}");
  if (!at(i, b) || !autoTopic(at(i, b), at(o, a))) return false;
  if (p === "espnow" || q === "espnow") return p === q && a !== b;
  if (q === "local") return p === "local" && a === b; // a board's own broker
  if (p === "local") return a !== b && !!simulated; // (a real board: when its broker is that board)
  return true;
}
// A value that passes a node unchanged (no fixed text, template or type of its own).
const autoPlain = (n, flow) => !n.itype && !n.vtype && (n.config?.payloadMode || "payload") === "payload" && flow.language !== "nodered";

// The tests a flow gives, and what cannot be tested: { tests, notes }.
// sides: one or two { name, flow, id }; model(flow): ioModel (iopanel.js).
function autoTests(sides, { model, simulated = true } = {}) {
  const tests = [],
    notes = [];
  const ids = sides.map((s) => s.id || "");
  const many = sides.length > 1;
  const on = (k) => (many ? `${sides[k].name}: ` : "");
  // Does a value arriving at node id end at an output pin of that board (not its own RGB
  // LED: that moves nothing)? colour: at an RGB LED?
  const reachesPin = (k, id, colour = false) => {
    const { flow: doc } = sides[k];
    const outs = new Set(sides[k].model.outputs.filter((o) => (colour ? o.kind === "colour" : !o.own)).map((o) => o.id));
    const seen = new Set(),
      todo = [id];
    while (todo.length) {
      const x = todo.pop();
      if (seen.has(x)) continue;
      seen.add(x);
      if (outs.has(x)) return true;
      for (const e of doc.edges) if (e.from === x) todo.push(e.to);
      const n = autoNode(doc, x);
      if (n?.type === "link-out") for (const m of doc.nodes) if (m.type === "link-in" && m.config?.link === n.config?.link) todo.push(m.id);
    }
    return false;
  };
  for (const s of sides) s.model ||= model(s.flow);
  const receivers = (k, out) =>
    sides.flatMap((s, b) => s.flow.nodes.filter((n) => isRadio(n, "in") && autoReaches(out, k, n, b, ids, simulated)).map((n) => ({ n, b })));
  let token = 0;
  sides.forEach((s, k) => {
    const { flow: doc, model: m } = s;
    const label = (n) => n.label || n.name || n.type;
    for (const c of m.commands) {
      const n = autoNode(doc, c.id);
      const outs = doc.edges.filter((e) => e.from === c.id).map((e) => autoNode(doc, e.to)).filter((x) => x && isRadio(x, "out"));
      // A command for an RGB LED gets a colour, so that the LED shows it.
      const colour = reachesPin(k, c.id, true) || outs.some((o) => receivers(k, o).some((r) => reachesPin(r.b, r.n.id, true)));
      const text = colour ? ["green", "blue"][k] : `mf${++token}`;
      const steps = [
        { board: k, do: "command", text: `${c.word} ${text}` },
        { board: k, do: "expect", node: c.id, ...(autoPlain(n, doc) ? { value: text } : {}) },
      ];
      let moves = reachesPin(k, c.id);
      for (const o of outs)
        for (const r of receivers(k, o)) {
          const plain = autoPlain(n, doc) && autoPlain(o, doc) && autoPlain(r.n, sides[r.b].flow);
          steps.push({ board: r.b, do: "expect", node: r.n.id, ...(plain ? { value: text } : {}) });
          moves ||= reachesPin(r.b, r.n.id);
        }
      if (colour) steps.push({ do: "wait", ms: 700 }); // long enough to see
      tests.push({ name: `${on(k)}command “${c.word}”${steps.length > 2 ? " arrives at the other side" : ""}`, steps, moves });
    }
    const typed = new Set(m.commands.flatMap((c) => doc.edges.filter((e) => e.from === c.id).map((e) => e.to)));
    for (const o of doc.nodes.filter((n) => isRadio(n, "out"))) {
      const to = receivers(k, o);
      if (!to.length) {
        if (many)
          notes.push(
            `${on(k)}“${label(o)}” sends to ${radioProtocol(o) === "i2c" ? "an I2C address" : `“${o.config?.topic || o.config?.link || ""}”`}, and no Radio in of these two projects listens there${simulated && radioProtocol(o) === "i2c" ? " (I2C is not simulated between boards)" : ""}.`,
          );
        continue;
      }
      if (typed.has(o.id)) continue; // tested with its command
      const text = `mf${++token}`;
      tests.push({
        name: `${on(k)}message “${label(o)}” arrives`,
        moves: to.some((r) => reachesPin(r.b, r.n.id)),
        steps: [
          { board: k, do: "send", node: o.id, value: text },
          ...to.map((r) => ({ board: r.b, do: "expect", node: r.n.id, ...(autoPlain(o, doc) && autoPlain(r.n, sides[r.b].flow) ? { value: text } : {}) })),
        ],
      });
    }
    for (const i of m.inputs)
      if (i.kind === "button")
        tests.push({
          name: `${on(k)}button “${i.label}” (GPIO ${i.pin})`,
          moves: true,
          steps: [
            { board: k, do: "press", node: i.id },
            { board: k, do: "expect", node: i.id },
            { board: k, do: "release", node: i.id },
          ],
        });
      else if (i.kind === "slider")
        tests.push({
          name: `${on(k)}analog input “${i.label}” (GPIO ${i.pin})`,
          moves: true,
          steps: [
            // (another value first: a knob that sends only a new one may stand at 900 already)
            { board: k, do: "set", node: i.id, value: 100 },
            { do: "wait", ms: Math.min(AUTO_MAX_MS, (Number(autoNode(doc, i.id)?.config?.interval) || 1000) + 300) },
            { board: k, do: "set", node: i.id, value: 900 },
            { board: k, do: "expect", node: i.id, ms: Math.min(AUTO_MAX_MS, 2 * (Number(autoNode(doc, i.id)?.config?.interval) || 1000) + 2000) },
          ],
        });
    for (const o of m.outputs) {
      const value = o.kind === "colour" ? "red" : o.kind === "lamp" ? "1" : "90";
      tests.push({
        name: `${on(k)}output “${o.label}”${o.pin === null ? "" : ` (GPIO ${o.pin})`}`,
        moves: !o.own,
        steps: [
          { board: k, do: "send", node: o.id, value },
          { board: k, do: "expect", node: o.id },
          ...(o.kind === "colour"
            ? ["green", "blue"].flatMap((c) => [{ do: "wait", ms: 500 }, { board: k, do: "send", node: o.id, value: c }, { board: k, do: "expect", node: o.id, value: c }])
            : []),
          ...(o.kind === "value" ? [] : [{ do: "wait", ms: 500 }]),
          ...(o.kind === "value" ? [] : [{ board: k, do: "send", node: o.id, value: "0" }]),
        ],
      });
    }
    for (const t of doc.nodes.filter((n) => n.type === "inject" && !(Number(n.config?.interval) > 0)))
      tests.push({
        name: `${on(k)}“${label(t)}”, run by hand`,
        moves: reachesPin(k, t.id),
        steps: [
          { board: k, do: "send", node: t.id, value: String(t.config?.payload ?? "1") || "1" },
          { board: k, do: "expect", node: t.id },
        ],
      });
    for (const t of doc.nodes.filter((n) => n.type === "inject" && Number(n.config?.interval) > 0 && Number(n.config.interval) <= 10000))
      tests.push({
        name: `${on(k)}timer “${label(t)}” runs by itself`,
        moves: false,
        steps: [{ board: k, do: "expect", node: t.id, ms: Math.min(AUTO_MAX_MS, Number(t.config.interval) * 2 + 1500) }],
      });
  });
  return { tests, notes };
}

// ── 📡 MQTT test ──
// Does a message come back from the broker? Each board sends one to its own command topic
// (microflow/<Device ID>/cmd, every Debug build listens there) that gives a value to one of
// its nodes, and with two boards also to the other's. The node is one that moves nothing.
// sides: { name, flow, id, model, status } (status: what the board says of itself).
// Returns { rows, tests }: what the boards say, and the messages to try.
function autoMqtt(sides) {
  const rows = [],
    tests = [];
  const many = sides.length > 1;
  const on = (k) => (many ? `${sides[k].name}: ` : "");
  const quiet = ({ flow: doc, model }) => {
    const outs = new Set(model.outputs.map((o) => o.id));
    const moves = (id, seen = new Set()) =>
      outs.has(id) || (!seen.has(id) && (seen.add(id), doc.edges.some((e) => e.from === id && moves(e.to, seen))));
    // A Debug box first; else a box that nothing follows, or that reaches no output or radio.
    const ends = (n) => !doc.edges.some((e) => e.from === n.id);
    return doc.nodes.find((n) => n.type === "debug") || doc.nodes.find((n) => ends(n) && !outs.has(n.id) && !/-out$|^web-/.test(n.type)) || doc.nodes.find((n) => n.type === "mqtt-in" && !moves(n.id)) || null;
  };
  const up = sides.map((s, k) => {
    const { wifi, mqtt, net, ip } = s.status || {};
    if (net === 0) return rows.push({ name: `${on(k)}MQTT is not in this program`, ok: null, detail: "It was built without MQTT (Device panel: Use MQTT)." }), false;
    if (wifi !== undefined && wifi !== 3) return rows.push({ name: `${on(k)}no WiFi`, ok: false, detail: "Check the network name and password in the Device panel, and upload again. The boards need 2.4 GHz." }), false;
    if (mqtt !== 0)
      return rows.push({ name: `${on(k)}the MQTT broker is not reached`, ok: false, detail: `WiFi is connected${ip ? ` (${ip})` : ""}, but the broker gave no answer (state ${mqtt}). A public broker may be down: try again later, or upload with another broker.` }), false;
    rows.push({ name: `${on(k)}WiFi and broker connected`, ok: true, detail: ip ? `Address ${ip}` : "" });
    return true;
  });
  if (many && sides[0].id && sides[0].id === sides[1].id)
    rows.push({ name: "Both boards have the same Device ID", ok: false, detail: `“${sides[0].id}”: the broker keeps only one of them connected. Give each its own (Device panel), and upload again.` });
  else
    for (const a of sides.keys())
      for (const b of a ? [a, 0] : [...sides.keys()]) {
        const to = quiet(sides[b]);
        if (!up[a] || !up[b] || !to) continue;
        const token = `mq${a}${b}${Math.random().toString(36).slice(2, 6)}`;
        tests.push({
          name: a === b ? `${on(a)}its own message, to the broker and back` : `${sides[a].name} → broker → ${sides[b].name}`,
          moves: false,
          steps: [
            { board: a, do: "command", text: `pub microflow/${sides[b].id}/cmd send ${to.id} ${token}` },
            { board: b, do: "expect", node: to.id, value: token, ms: 8000, lost: "No feedback within 8 s: the message was lost on the way." },
          ],
        });
      }
  return { rows, tests };
}

// ── Before a real board is tested ──
// Does it run the flow on screen? status: what the board says of itself; want: the flow's
// { hash, name, ex } (lib/progfw.js). state: same | older (another version of it) | other |
// unknown (firmware from before this, or none of Microflow's).
const autoProgName = (p) => `${p.ex ? `#${p.ex} ` : ""}“${p.name || "no name"}”`;
function autoProgram(status, want) {
  if (!status?.prog || !want?.hash) return { state: "unknown", text: "The board does not tell which program it runs: it was uploaded before Microflow could read that. Upload it once more." };
  const has = { name: status.flow, ex: status.ex };
  if (status.prog === want.hash) return { state: "same", text: `${autoProgName(has)}, the flow on screen` };
  if (status.flow === want.name && (status.ex || "") === (want.ex || ""))
    return { state: "older", text: `The board has another version of ${autoProgName(want)} than the one on screen. Upload it, then test again.` };
  return { state: "other", text: `The board runs ${autoProgName(has)}, but the flow on screen is ${autoProgName(want)}. Upload it, or open the program that is on the board.` };
}
// The rows for the pin check (lib/pincheckfw.js); found: its result, or null without an answer.
// A dead output is a fault; an input may be held by a pressed button or a sensor.
function autoPinRows(found, model, possible = true) {
  const row = (name, ok, detail = "") => ({ name, ok, detail, hw: true });
  if (!found)
    return [row("Pins not checked", null, possible ? "The program on the board cannot do it yet: upload it once more (Debug build)." : "This board has no pin check.")];
  const list = (m, kind) => m.filter((x) => x.pin !== null).map((x) => [x.pin, { label: x.label, kind }]);
  const uses = new Map([...list(model.inputs, "input"), ...list(model.outputs, "output")]);
  const who = (p) => `GPIO ${p}${uses.has(p) ? ` (${uses.get(p).label})` : ""}`;
  const out = [];
  const care = "Look for a solder bridge or a wire that touches. Do not run it on its real pins before that.";
  for (const [pins, level, to] of [[found.lo, "LOW", "GND"], [found.hi, "HIGH", "3.3 V"]])
    for (const p of pins || []) {
      const kind = uses.get(p)?.kind;
      if (kind === "output") out.push(row(`${who(p)} is dead: it stays ${level}`, false, `Joined to ${to}, or broken. ${care}`));
      else if (kind === "input") out.push(row(`${who(p)} is held ${level}`, null, `A pressed button or a sensor can do this. If there is none: joined to ${to}.`));
      else out.push(row(`${who(p)} is held ${level}`, null, `This flow does not use it. Joined to ${to}, or a part on the board holds it.`));
    }
  for (const [a, b] of found.join || []) {
    const output = [a, b].some((p) => uses.get(p)?.kind === "output");
    out.push(row(`${who(a)} and ${who(b)} are joined`, output ? false : null, output ? `When one changes, the other does too. ${care}` : "When one changes, the other does too."));
  }
  for (const [p, want] of found.bad || [])
    out.push(row(`${who(p)} does not follow the program`, false, `It should be ${want ? "HIGH" : "LOW"} but reads ${want ? "LOW" : "HIGH"}: joined to ${want ? "GND" : "3.3 V"}, overloaded, or broken.`));
  const busy = found.busy?.length ? `Not tried (a part of the chip works them): GPIO ${found.busy.join(", ")}.` : "";
  if (found.io === 0) {
    if (!out.length) out.push(row(found.n ? `Outputs: ${found.n} read back, as the program sets them` : "Pins not checked", found.n ? true : null, `On its real pins they are not pushed. ${busy}`));
  } else if (!out.length) out.push(row(`Pins: ${found.n} tried, none dead, none joined`, true, busy));
  return out;
}

// Tests written by the AI: checked, so that a wrong one is told instead of run.
function autoCheckTests(list, sides) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 12).map((t, i) => {
    const name = String(t?.name || `Test ${i + 1}`).slice(0, 80);
    const steps = Array.isArray(t?.steps) ? t.steps.slice(0, 30) : [];
    let problem = steps.length ? "" : "it has no steps";
    const clean = steps.map((s) => {
      const step = { ...s, board: s?.board ? 1 : 0 };
      if (!["command", "send", "press", "release", "set", "expect", "quiet", "wait"].includes(step.do)) problem ||= `unknown step “${step.do}”`;
      else if (step.board >= sides.length) problem ||= "there is one board only (board 0)";
      else if (step.do === "wait") step.ms = Math.min(AUTO_MAX_MS, Math.max(0, Number(step.ms) || 0));
      else if (step.do === "command") step.text = String(step.text ?? "").slice(0, 400);
      else {
        const n = autoNode(sides[step.board].flow, step.node);
        if (!n) problem ||= `no node “${step.node}” on board ${step.board}`;
        else step.node = n.id;
      }
      if (step.ms !== undefined) step.ms = Math.min(AUTO_MAX_MS, Number(step.ms) || AUTO_WAIT);
      return step;
    });
    return { name, steps: clean, moves: true, ai: true, ...(problem ? { problem } : {}) };
  });
}

const autoSame = (got, want) => {
  const a = String(got).trim(),
    b = String(want).trim();
  return a === b || (a !== "" && b !== "" && Number(a) === Number(b));
};
// Runs the tests one after another. io: { act(board, step), traces(board) → [{ id, value,
// at }], now(), sleep(ms), stopped?() }. nodeName(board, id) names a node in the report.
// Each result: { name, ok: true | false | null (left out), detail, ai }.
async function runAutoTests(tests, io, { real = false, nodeName = (_, id) => id, report = () => {}, before = [] } = {}) {
  const results = [...before]; // the program and the pins of a real board
  before.forEach((r, i) => report(r, i + 1, before.length + tests.length));
  const add = (t, ok, detail) => {
    const r = { name: t.name, ok, detail, ...(t.ai ? { ai: true } : {}) };
    results.push(r);
    report(r, results.length, before.length + tests.length);
  };
  for (const t of tests) {
    if (io.stopped?.()) break;
    if (t.problem) {
      add(t, false, `The test itself is wrong: ${t.problem}.`);
      continue;
    }
    // On real pins nothing is moved that may be a relay or a motor.
    if (real && t.moves) {
      add(t, null, "Left out: it works pins, and this program was uploaded without Simulate, on its real pins. Tick With Simulate and upload again to test it.");
      continue;
    }
    let since = io.now(),
      failed = "",
      acted = null;
    const used = new Set();
    for (const s of t.steps) {
      if (io.stopped?.()) break;
      if (s.do === "wait") {
        await io.sleep(s.ms);
        continue;
      }
      if (s.do === "quiet") {
        const ms = s.ms || 600;
        const end = io.now() + ms;
        const heard = () => io.traces(s.board).find((x) => x.id === s.node && x.at >= since);
        while (!heard() && io.now() <= end && !io.stopped?.()) await io.sleep(40);
        if (!heard()) continue;
        failed = `${nodeName(s.board, s.node)} handled “${String(heard().value).slice(0, 60)}”, but should have handled nothing.`;
        break;
      }
      if (s.do !== "expect") {
        since = io.now();
        acted = s;
        try {
          await io.act(s.board, s);
        } catch (e) {
          failed = `Could not ${s.do} on ${nodeName(s.board, null)}: ${e.message}`;
          break;
        }
        continue;
      }
      const ms = s.ms || AUTO_WAIT;
      const end = io.now() + ms;
      let hit = null;
      const seen = () => io.traces(s.board).filter((x) => x.id === s.node && x.at >= since);
      while (!hit && io.now() <= end && !io.stopped?.()) {
        hit = seen().find((x) => !used.has(x) && (s.value !== undefined ? autoSame(x.value, s.value) : s.contains !== undefined ? String(x.value).includes(String(s.contains)) : true));
        if (!hit) await io.sleep(40);
      }
      if (hit) {
        used.add(hit);
        continue;
      }
      const want = s.value !== undefined ? `“${s.value}”` : s.contains !== undefined ? `something with “${s.contains}”` : "a value";
      const others = [...new Set(seen().map((x) => `“${String(x.value).slice(0, 60)}”`))].slice(0, 4);
      failed = s.lost || `${nodeName(s.board, s.node)} did not handle ${want} within ${ms / 1000} s${others.length ? `; it handled ${others.join(", ")}` : ""}.`;
      break;
    }
    if (io.stopped?.()) break;
    // What the action set off, for the reader (and the AI).
    let then = "";
    if (!failed && acted) {
      const last = new Map();
      for (const b of io.boards || [0]) for (const x of io.traces(b)) if (x.at >= since && x.id !== acted.node) last.set(`${nodeName(b, x.id)}`, String(x.value).slice(0, 40));
      then = [...last].slice(0, 6).map(([n, v]) => `${n} = ${v}`).join(", ");
    }
    // A failed press is let go again.
    if (failed && acted?.do === "press") await Promise.resolve(io.act(acted.board, { ...acted, do: "release" })).catch(() => {});
    add(t, !failed, failed || (then ? `Then: ${then}` : ""));
    await io.sleep(60);
  }
  return results;
}
const autoSummary = (results) => {
  const n = (ok) => results.filter((r) => r.ok === ok).length;
  return `${n(true)} passed, ${n(false)} failed${n(null) ? `, ${n(null)} left out` : ""}`;
};
// The report as text, for the AI and for copying.
const autoReportText = (results, notes = []) =>
  [...results.map((r) => `${r.ok ? "PASS" : r.ok === null ? "LEFT OUT" : "FAIL"} ${r.name}${r.detail ? ` — ${r.detail}` : ""}`), ...notes.map((x) => `NOTE ${x}`)].join("\n");

// The result list (used by the editor and by pair.html, so it makes its own elements).
function autoResultsView(onStop) {
  const box = document.createElement("div");
  box.className = "auto-results";
  const make = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const head = make("div", "auto-head", ""),
    title = make("strong", "", "🧪 Auto test"),
    stop = make("button", "", "■ Stop"),
    list = make("ol", "auto-list", "");
  title.setAttribute("role", "status");
  stop.onclick = onStop;
  head.append(title, stop);
  box.append(head, list);
  const row = (mark, cls, name, detail) => {
    const li = make("li", cls, "");
    li.append(make("b", "", `${mark} ${name}`));
    if (detail) li.append(make("span", "", detail));
    list.append(li);
    li.scrollIntoView?.({ block: "nearest" });
  };
  return {
    box,
    stop,
    say: (text) => (title.textContent = `🧪 ${text}`),
    add: (r) => row(r.ok ? "✓" : r.ok === null ? "–" : "✗", r.ok ? "auto-ok" : r.ok === null ? "auto-skip" : "auto-bad", r.name + (r.ai ? " (AI)" : ""), r.detail),
    note: (text) => row("!", "auto-skip", text, ""),
    clear: () => list.replaceChildren(),
  };
}
if (typeof module !== "undefined") module.exports = { autoMqtt, autoProgram, autoPinRows, autoTests, autoCheckTests, runAutoTests, autoSummary, autoReportText, autoReaches };
