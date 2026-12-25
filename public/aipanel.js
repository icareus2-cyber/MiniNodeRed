// ── Microflow AI assistant window ─────────────────────────────────────────
// Opened by the ✦ AI button (aiassist.js). The customer picks the AI company and
// enters their own key; each request goes from here straight to that company. The
// flow on screen comes from the Microflow page over a BroadcastChannel, and the AI's
// edited flow goes back to it to be checked and applied (one undo step).
const $ = (id) => document.getElementById(id);
const channel = new BroadcastChannel("microflow-ai");
const PROVIDERS = {
  anthropic: { label: "Claude", model: "claude-sonnet-5-5" },
  openai: { label: "ChatGPT", model: "gpt-5" },
  gemini: { label: "Gemini", model: "gemini-2.5-flash" },
};
const store = {
  get: (k) => sessionStorage.getItem(k) ?? localStorage.getItem(k),
  set(k, v, keep) {
    try {
      sessionStorage.setItem(k, v);
      keep ? localStorage.setItem(k, v) : localStorage.removeItem(k);
    } catch {}
  },
};
let history = []; // { role: "user" | "assistant", text } (the flow is sent fresh each turn)
try {
  history = JSON.parse(sessionStorage.getItem("mf.ai.history") || "[]");
} catch {}

// ── Settings ──
const provider = () => $("provider").value;
function loadSettings() {
  $("provider").value = localStorage.getItem("mf.ai.provider") || "anthropic";
  showProvider();
}
function showProvider() {
  const p = provider();
  $("key").value = store.get("mf.ai.key." + p) || "";
  $("remember").checked = !!localStorage.getItem("mf.ai.key." + p);
  const m = store.get("mf.ai.model." + p) || PROVIDERS[p].model;
  $("model").innerHTML = "";
  $("model").append(new Option(m, m));
  $("settings").hidden = !!$("key").value;
}
$("provider").onchange = () => {
  localStorage.setItem("mf.ai.provider", provider());
  showProvider();
};
$("key").onchange = $("remember").onchange = () => {
  store.set("mf.ai.key." + provider(), $("key").value.trim(), $("remember").checked);
  if ($("key").value.trim()) loadModels();
};
$("model").onchange = () => store.set("mf.ai.model." + provider(), $("model").value, true);
$("toggle").onclick = () => ($("settings").hidden = !$("settings").hidden);
$("models").onclick = () => loadModels();
$("clear").onclick = () => {
  history = [];
  tests = [];
  sessionStorage.removeItem("mf.ai.tests");
  sessionStorage.removeItem("mf.ai.history");
  $("log").innerHTML = "";
  say("sys", "New conversation.");
};

// ── The AI companies ──
const key = () => $("key").value.trim();
const headers = {
  anthropic: () => ({
    "x-api-key": key(),
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
    "content-type": "application/json",
  }),
  openai: () => ({ authorization: "Bearer " + key(), "content-type": "application/json" }),
  gemini: () => ({ "x-goog-api-key": key(), "content-type": "application/json" }),
};
async function call(url, init) {
  const r = await fetch(url, init);
  const text = await r.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!r.ok) {
    const why = body.error?.message || body.error || body.raw || r.statusText;
    if (r.status === 401 || r.status === 403) throw Error(`The key was refused (${r.status}): ${why}. Check the key in ⚙.`);
    throw Error(`${PROVIDERS[provider()].label} answered ${r.status}: ${typeof why === "string" ? why : JSON.stringify(why)}`);
  }
  return body;
}
async function loadModels() {
  const p = provider();
  if (!key()) return say("sys", "Enter your API key first (⚙).");
  try {
    let ids = [];
    if (p === "anthropic") ids = (await call("https://api.anthropic.com/v1/models?limit=100", { headers: headers.anthropic() })).data.map((m) => m.id);
    if (p === "openai")
      ids = (await call("https://api.openai.com/v1/models", { headers: headers.openai() })).data
        .map((m) => m.id)
        .filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/audio|realtime|tts|transcribe|image|search|embedding/.test(id))
        .sort()
        .reverse();
    if (p === "gemini")
      ids = (await call("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: headers.gemini() })).models
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/.test(m.name))
        .map((m) => m.name.replace(/^models\//, ""))
        .reverse();
    if (!ids.length) return say("sys", "No models came back for this key.");
    const keep = store.get("mf.ai.model." + p);
    $("model").innerHTML = "";
    for (const id of ids) $("model").append(new Option(id, id));
    $("model").value = ids.includes(keep) ? keep : ids.includes(PROVIDERS[p].model) ? PROVIDERS[p].model : ids[0];
    store.set("mf.ai.model." + p, $("model").value, true);
    say("sys", `${ids.length} models found. Using ${$("model").value}.`);
  } catch (e) {
    say("sys err", e.message);
  }
}
// One request: system text + the conversation; returns the reply text.
async function ask(system, messages) {
  const p = provider(),
    model = $("model").value;
  if (p === "anthropic") {
    const b = await call("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: headers.anthropic(),
      body: JSON.stringify({ model, max_tokens: 16000, system, messages: messages.map((m) => ({ role: m.role, content: m.text })) }),
    });
    return b.content.filter((c) => c.type === "text").map((c) => c.text).join("");
  }
  if (p === "openai") {
    const b = await call("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: headers.openai(),
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, ...messages.map((m) => ({ role: m.role, content: m.text }))],
      }),
    });
    return b.choices[0].message.content;
  }
  const b = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: headers.gemini(),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text }] })),
      generationConfig: { responseMimeType: "application/json" },
    }),
  });
  return (b.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join("");
}

// ── The Microflow page ──
let waiting = {};
let seq = 0;
const PAGE = new URLSearchParams(location.search).get("page") || undefined; // the tab that opened this window
channel.onmessage = ({ data }) => {
  // 📄 In words on the Microflow page: its document, to make the program from.
  if (data.type === "ask") {
    if (data.page !== PAGE) return;
    $("input").value = data.text;
    return go();
  }
  if (data.type === "progress") return waiting[data.to]?.progress?.(data);
  const w = waiting[data.id];
  if (w) {
    delete waiting[data.id];
    data.ok === false ? w.reject(Error(data.error)) : w.resolve(data);
  }
};
function page(type, extra = {}, { ms = 15000, progress } = {}) {
  const id = ++seq + ":" + Date.now();
  return new Promise((resolve, reject) => {
    waiting[id] = { resolve, reject };
    // A test runs for minutes: it is given up only when nothing is heard for a while.
    let heard = Date.now();
    waiting[id].progress = (d) => {
      heard = Date.now();
      progress?.(d);
    };
    channel.postMessage({ type, id, page: PAGE, ...extra });
    const look = () => {
      if (!waiting[id]) return;
      if (Date.now() - heard < ms) return setTimeout(look, ms - (Date.now() - heard) + 10);
      delete waiting[id];
      reject(Error("The Microflow page did not answer. Keep Microflow open in its tab (and reload it once if this window was opened before an update)."));
    };
    setTimeout(look, ms);
  });
}

const SYSTEM = (ctx) => `You are the assistant inside Microflow, a visual flow editor that builds firmware for ESP32 / ESP8266 and similar boards. The customer chats with you to build or change the flow on screen, and asks what to do next.

Reply with ONE JSON object and nothing else:
{"say": "<what you tell the customer>", "what": "<3-6 word name of the change, for Undo>", "flow": <the whole new flow, or null when nothing on the canvas should change>, "tests": [<tests of what the customer asked for, see TESTS>]}

Rules for "flow":
- Return the complete flow (all of name, board, nodes, edges, tabs, chips, parts that the current flow has), not a fragment. Keep the ids, positions and settings of everything you do not change.
- A node is {"id","type","label","name","x","y","config"}; "type" must be one of the NODE TYPES below; "name" is an UPPERCASE C variable name, unique in the flow; config keys come from that type's config list. If the flow has "tabs", every node also has the "tab" of the tab it is on.
- An edge is {"from": node id, "to": node id}.
- Hardware (pins) goes through "parts" (PART TYPES below): a pin-in / pin-out node has config.kind = the part type, config.signal, config.pin and config.part = the part's id. Use only pins the board offers; never put two parts on one pin.
- "string" values shown as "__KEEP__" are secrets hidden from you: leave them exactly as "__KEEP__".
- Space nodes about 260 px apart left to right (inputs left, logic middle, outputs right), 90 px apart top to bottom.
- You cannot upload to a board: when the flow is ready, tell the customer to check it and press Upload themselves.
- If BOARD B is given, it is the other board this one works with. You can change only the flow on screen (board 0): if board 1 must change, say what.

TESTS: after your change Microflow simulates the flow and tries every command, message, pin and timer by itself, and also runs your "tests"; the results come back to you, and you repair what fails. Give 1 to 6 tests that prove what the customer asked for works, above all the logic between nodes (limits, conditions, order, text made). A test is {"name": "<short>", "steps": [...]}; the steps run in order:
- {"board":0,"do":"command","text":"say hello"} types a line in the board's terminal
- {"board":0,"do":"send","node":"<id>","value":"25"} makes a node handle a value (also instead of a sensor)
- {"board":0,"do":"press","node":"<id>"} and "release": a button (digital Input pin); {"do":"set","node":"<id>","value":2000}: an analog input
- {"board":0,"do":"expect","node":"<id>","value":"1","ms":3000}: that node handles this value after the last action ("contains" for a part of it, neither for any value; ms up to 20000)
- {"board":0,"do":"quiet","node":"<id>","ms":600}: that node handles nothing after the last action (a condition that must block)
- {"do":"wait","ms":500}
"board" is 0 for the flow on screen, 1 for the other. What a node "handles" is the value it passes on (a Function: its result; an output: the value it was given; a filter that blocks: nothing). When a test fails, find the cause: repair the flow, or repair the test only if the test itself was wrong. Never make a test weaker just to pass. Leave "tests" out to keep the last ones.
- If the request is unclear, ask one short question in "say" and return "flow": null.
- Answer in the customer's language (for example Cantonese if they write Cantonese). Keep "say" short and practical.

The board on screen: ${ctx.boardLabel} (${ctx.board}). Other boards (id: label) for "board" if the customer asks to change it:
${ctx.boards}

${ctx.catalog}`;

function userTurn(text, ctx) {
  return `CURRENT FLOW (JSON):
${JSON.stringify(ctx.flow)}

MICROFLOW'S CHECK OF IT: errors: ${ctx.errors.length ? ctx.errors.join(" | ") : "none"}; warnings: ${ctx.warnings.length ? ctx.warnings.slice(0, 15).join(" | ") : "none"}

${ctx.partner ? `BOARD B, the other board (JSON, read only): ${JSON.stringify(ctx.partner)}\n\n` : ""}CUSTOMER: ${text}`;
}

function parseReply(text) {
  const a = text.indexOf("{"),
    b = text.lastIndexOf("}");
  if (a < 0 || b < a) return { say: text.trim(), flow: null };
  try {
    return JSON.parse(text.slice(a, b + 1));
  } catch {
    return { say: text.trim(), flow: null };
  }
}

// ── Chat ──
function say(cls, text) {
  const d = document.createElement("div");
  d.className = "msg " + cls;
  d.textContent = text;
  $("log").append(d);
  $("log").scrollTop = $("log").scrollHeight;
  return d;
}
const saveHistory = () => sessionStorage.setItem("mf.ai.history", JSON.stringify(history.slice(-30)));

// ── Tests (autotest.js, run by the Microflow page) ──
const ROUNDS = 4; // repairs by itself after one request
let tests = []; // the AI's own tests of the last request
try {
  tests = JSON.parse(sessionStorage.getItem("mf.ai.tests") || "[]");
} catch {}
let stopped = false;
async function runTests(real) {
  const box = say("test", real ? "🔌 Testing the board…" : "🧪 Testing on this PC…");
  const head = box.firstChild;
  const r = await page("test", { tests, real }, {
    ms: 90000,
    progress: ({ result, done, of }) => {
      const line = document.createElement("div");
      line.className = result.ok ? "ok" : result.ok === null ? "skip" : "bad";
      line.textContent = `${result.ok ? "✓" : result.ok === null ? "–" : "✗"} ${result.name}${result.ok ? "" : ` — ${result.detail}`}`;
      box.append(line);
      head.textContent = `${real ? "🔌" : "🧪"} Testing… ${done} of ${of}`;
      $("log").scrollTop = $("log").scrollHeight;
    },
  }).catch((e) => {
    head.textContent = "The test did not run.";
    throw e;
  });
  head.textContent = "🧪 " + r.summary;
  for (const n of r.notes) box.append(Object.assign(document.createElement("div"), { className: "skip", textContent: "! " + n }));
  $("log").scrollTop = $("log").scrollHeight;
  return r;
}
// Test; what fails goes to the AI, which repairs it; again, until all pass, nothing
// more changes, or the rounds are used up.
async function testAndFix(rounds = ROUNDS, real = false) {
  if (stopped) return;
  const r = await runTests(real);
  if (stopped || r.stopped) return say("sys", "Stopped.");
  const bad = r.results.filter((x) => x.ok === false && !x.hw).length;
  if (!r.results.length) return;
  // A dead pin is not the program's fault: no work for the AI.
  if (r.results.some((x) => x.ok === false && x.hw)) say("sys err", "The board itself has a fault (see the pins above). Repair that first: changing the program does not help.");
  if (!bad && r.results.some((x) => x.ok === false)) return;
  if (!bad) return say("sys", r.where === "sim" ? "✓ Works on this PC. The real board can still differ (wiring, WiFi, timing): upload it, then 🔌 Test the board." : "✓ The board passed.");
  if (!key()) return say("sys", "Enter your API key (⚙) and the AI can repair this.");
  if (rounds <= 0) return say("sys err", `Still ${bad} failing after ${ROUNDS} repairs. Tell the AI more about what should happen, or press 🧪 Test & fix to go on.`);
  say("sys", `The AI looks at the ${bad} that failed (${ROUNDS - rounds + 1} of ${ROUNDS})…`);
  const changed = await send(
    `TEST RESULTS (${r.where === "sim" ? "simulated on the PC" : "on the real chip, with the program uploaded last"}):\n${r.text}\n\nRepair what failed. If the flow is right and a test was wrong, return "flow": null and the corrected "tests".`,
    2,
    rounds - 1,
    real,
  );
  if (!changed && !stopped) say("sys", "Nothing was changed.");
}

// Returns whether the flow or the tests changed. rounds: repairs left after this answer.
async function send(text, retries = 2, rounds = ROUNDS, real = false) {
  if (stopped) return true;
  const ctx = await page("hello");
  const system = SYSTEM(ctx);
  // Earlier turns as plain text; only the newest carries the flow (fewer tokens).
  const messages = [...history, { role: "user", text: userTurn(text, ctx) }];
  const thinking = say("sys", "Thinking…");
  let reply;
  try {
    reply = parseReply(await ask(system, messages));
  } finally {
    thinking.remove();
  }
  history.push({ role: "user", text }, { role: "assistant", text: JSON.stringify({ say: reply.say, what: reply.what || null }) });
  saveHistory();
  if (reply.say) say("ai", reply.say);
  const newTests = Array.isArray(reply.tests) && reply.tests.length > 0;
  if (newTests) {
    tests = reply.tests;
    try {
      sessionStorage.setItem("mf.ai.tests", JSON.stringify(tests));
    } catch {}
  }
  if (stopped) return true;
  if (!reply.flow) {
    if (newTests && $("autofix").checked && rounds < ROUNDS) await testAndFix(rounds, real);
    return newTests;
  }
  let result;
  try {
    result = await page("apply", { flow: reply.flow, what: "AI: " + (reply.what || "edit") });
  } catch (e) {
    say("sys err", "Microflow did not take the AI's flow: " + e.message);
    if (retries > 0) return send(`Microflow refused your flow: ${e.message}. Fix it and send the whole flow again.`, retries - 1, rounds, real);
    return false;
  }
  say("sys", "✓ Changed on the canvas. Undo (Ctrl+Z) takes it back." + (result.warnings.length ? `\nWarnings: ${result.warnings.slice(0, 5).join("; ")}` : ""));
  if (result.errors.length) {
    say("sys err", "Microflow found problems: " + result.errors.slice(0, 5).join("; "));
    if (retries > 0) await send(`Microflow's check found these errors in the flow you made: ${result.errors.join(" | ")}. Fix them.`, retries - 1, rounds, real);
    return true;
  }
  if (real) say("sys", "Upload the changed program to the board, then 🔌 Test the board again.");
  if ($("autofix").checked) await testAndFix(rounds);
  return true;
}
// One job at a time: the buttons wait, ■ Stop ends it.
async function job(work) {
  const buttons = [$("send"), $("testfix"), $("testboard")];
  for (const b of buttons) b.disabled = true;
  $("stop").hidden = false;
  stopped = false;
  try {
    await work();
  } catch (e) {
    say("sys err", e.message);
  } finally {
    for (const b of buttons) b.disabled = false;
    $("stop").hidden = true;
  }
}
$("stop").onclick = () => {
  stopped = true;
  channel.postMessage({ type: "teststop", page: PAGE });
};
$("testfix").onclick = () => job(() => testAndFix());
$("testboard").onclick = () => job(() => testAndFix(ROUNDS, true));
$("autofix").checked = localStorage.getItem("mf.ai.autofix") !== "off";
$("autofix").onchange = () => localStorage.setItem("mf.ai.autofix", $("autofix").checked ? "on" : "off");

async function go() {
  const text = $("input").value.trim();
  if (!text) return;
  if (!key()) {
    $("settings").hidden = false;
    return say("sys err", "Enter your API key first (⚙), and pick the AI company.");
  }
  if ($("send").disabled) return; // Enter while it works
  $("input").value = "";
  say("you", text);
  await job(() => send(text));
  $("input").focus();
}
$("send").onclick = go;
$("input").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    go();
  }
};

loadSettings();
for (const m of history) say(m.role === "user" ? "you" : "ai", m.role === "user" ? m.text : parseReply(m.text).say || "");
if (!history.length) say("sys", "Tell me what you want to build, for example: \"Blink an LED on GPIO 2 every second\" or \"add a temperature sensor and show it on a web page\". I change the flow on the canvas, test it on this PC and repair what fails; you check it and press Upload yourself.");
channel.postMessage({ type: "ready", page: PAGE });
