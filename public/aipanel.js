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
channel.onmessage = ({ data }) => {
  const w = waiting[data.id];
  if (w) {
    delete waiting[data.id];
    data.ok === false ? w.reject(Error(data.error)) : w.resolve(data);
  }
};
function page(type, extra = {}) {
  const id = ++seq + ":" + Date.now();
  return new Promise((resolve, reject) => {
    waiting[id] = { resolve, reject };
    channel.postMessage({ type, id, ...extra });
    setTimeout(() => {
      if (waiting[id]) {
        delete waiting[id];
        reject(Error("The Microflow page did not answer. Keep Microflow open in its tab (and reload it once if this window was opened before an update)."));
      }
    }, 15000);
  });
}

const SYSTEM = (ctx) => `You are the assistant inside Microflow, a visual flow editor that builds firmware for ESP32 / ESP8266 and similar boards. The customer chats with you to build or change the flow on screen, and asks what to do next.

Reply with ONE JSON object and nothing else:
{"say": "<what you tell the customer>", "what": "<3-6 word name of the change, for Undo>", "flow": <the whole new flow, or null when nothing on the canvas should change>}

Rules for "flow":
- Return the complete flow (all of name, board, nodes, edges, tabs, chips, parts that the current flow has), not a fragment. Keep the ids, positions and settings of everything you do not change.
- A node is {"id","type","label","name","x","y","config"}; "type" must be one of the NODE TYPES below; "name" is an UPPERCASE C variable name, unique in the flow; config keys come from that type's config list. If the flow has "tabs", every node also has the "tab" of the tab it is on.
- An edge is {"from": node id, "to": node id}.
- Hardware (pins) goes through "parts" (PART TYPES below): a pin-in / pin-out node has config.kind = the part type, config.signal, config.pin and config.part = the part's id. Use only pins the board offers; never put two parts on one pin.
- "string" values shown as "__KEEP__" are secrets hidden from you: leave them exactly as "__KEEP__".
- Space nodes about 260 px apart left to right (inputs left, logic middle, outputs right), 90 px apart top to bottom.
- You cannot upload to a board or press buttons: when the flow is ready, tell the customer to check it and press Upload themselves.
- If the request is unclear, ask one short question in "say" and return "flow": null.
- Answer in the customer's language (for example Cantonese if they write Cantonese). Keep "say" short and practical.

The board on screen: ${ctx.boardLabel} (${ctx.board}). Other boards (id: label) for "board" if the customer asks to change it:
${ctx.boards}

${ctx.catalog}`;

function userTurn(text, ctx) {
  return `CURRENT FLOW (JSON):
${JSON.stringify(ctx.flow)}

MICROFLOW'S CHECK OF IT: errors: ${ctx.errors.length ? ctx.errors.join(" | ") : "none"}; warnings: ${ctx.warnings.length ? ctx.warnings.slice(0, 15).join(" | ") : "none"}

CUSTOMER: ${text}`;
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

async function send(text, retries = 2) {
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
  if (!reply.flow) return;
  let result;
  try {
    result = await page("apply", { flow: reply.flow, what: "AI: " + (reply.what || "edit") });
  } catch (e) {
    say("sys err", "Microflow did not take the AI's flow: " + e.message);
    if (retries > 0) return send(`Microflow refused your flow: ${e.message}. Fix it and send the whole flow again.`, retries - 1);
    return;
  }
  say("sys", "✓ Changed on the canvas. Undo (Ctrl+Z) takes it back." + (result.warnings.length ? `\nWarnings: ${result.warnings.slice(0, 5).join("; ")}` : ""));
  if (result.errors.length) {
    say("sys err", "Microflow found problems: " + result.errors.slice(0, 5).join("; "));
    if (retries > 0) await send(`Microflow's check found these errors in the flow you made: ${result.errors.join(" | ")}. Fix them.`, retries - 1);
  }
}

async function go() {
  const text = $("input").value.trim();
  if (!text) return;
  if (!key()) {
    $("settings").hidden = false;
    return say("sys err", "Enter your API key first (⚙), and pick the AI company.");
  }
  $("input").value = "";
  say("you", text);
  $("send").disabled = true;
  try {
    await send(text);
  } catch (e) {
    say("sys err", e.message);
  } finally {
    $("send").disabled = false;
    $("input").focus();
  }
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
if (!history.length) say("sys", "Tell me what you want to build, for example: \"Blink an LED on GPIO 2 every second\" or \"add a temperature sensor and show it on a web page\". I change the flow on the canvas; you check it and press Upload yourself.");
