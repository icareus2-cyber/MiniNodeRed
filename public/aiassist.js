// ── AI assistant (main page side) ─────────────────────────────────────────
// The ✦ AI button opens aipanel.html in a window of its own, so it can be moved to
// any monitor. The panel talks to this page over a BroadcastChannel: it asks for the
// flow on screen (passwords and keys left out) and sends back the AI's edited flow,
// which is checked here and applied as one undo step (Undo / Ctrl+Z takes it back).
// The customer's AI key stays in the panel: it goes from the browser straight to the
// AI company, never to the Microflow server. The AI never uploads to a board.
(() => {
  const channel = new BroadcastChannel("microflow-ai");
  const KEEP = "__KEEP__"; // stands for a secret value the AI is not shown
  const secretKey = (k) => /pass|key|token|secret/i.test(k);
  let panel = null;
  if (PANE) return; // a window of 🧪 Test board: the editor page talks to the AI
  // The panel this page opened talks to this page only (several may be open).
  let me = "";
  try {
    me = sessionStorage.getItem("mf.ai.page") || crypto.randomUUID();
    sessionStorage.setItem("mf.ai.page", me);
  } catch {
    me = String(Math.random());
  }

  function openPanel() {
    if (panel && !panel.closed) return panel.focus();
    panel = window.open("aipanel.html?page=" + encodeURIComponent(me), "microflowAI", "popup=yes,width=460,height=780");
    if (!panel) toast("The browser blocked the AI window: allow pop-ups for this page.");
  }

  // The catalog the AI may use: node types with their settings, and part types.
  function catalogText() {
    const field = (f) =>
      f.key + (f.options ? "(" + Object.keys(f.options).join("|") + ")" : f.type ? ":" + f.type : "");
    const nodes = Object.entries(catalog || {})
      .filter(([, v]) => !v.legacy)
      .map(([k, v]) => `${k} [${v.group || ""}] ${v.label}: ${String(v.help || "").slice(0, 160)} | config: ${(v.fields || []).map(field).join(", ")}`);
    const parts = Object.entries(partTypes || {}).map(
      ([k, v]) => `${k}: ${v.label} | pins: ${(v.pins || []).map((p) => p.key + "(" + p.use + ")").join(", ")} | config: ${(v.fields || []).map(field).join(", ")}`,
    );
    return "NODE TYPES\n" + nodes.join("\n") + "\n\nPART TYPES (flow.parts, the pin nodes refer to them with config.part)\n" + parts.join("\n");
  }

  function hide(obj) {
    if (Array.isArray(obj)) return obj.map(hide);
    if (!obj || typeof obj !== "object") return obj;
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, secretKey(k) && typeof v === "string" && v ? KEEP : hide(v)]),
    );
  }
  // Puts the hidden values back: same node / part id, same key.
  function restore(next) {
    const old = new Map([...(flow.nodes || []), ...(flow.parts || [])].map((x) => [x.id, x]));
    const put = (now, was) => {
      if (!now || typeof now !== "object") return;
      for (const [k, v] of Object.entries(now)) {
        if (v === KEEP) now[k] = was?.[k] ?? "";
        else if (v && typeof v === "object") put(v, was?.[k]);
      }
    };
    for (const x of [...(next.nodes || []), ...(next.parts || [])]) put(x, old.get(x.id));
  }

  async function analysis() {
    try {
      return await api("analyze", { flow: chipFlow(), board: $("board").value });
    } catch (e) {
      return { errors: [e.message], warnings: [] };
    }
  }

  async function context() {
    const { id, ...rest } = flow;
    const a = await analysis();
    const other = flow.partner ? await api("flows/" + encodeURIComponent(flow.partner)).catch(() => null) : null;
    const { id: _, ...partner } = other?.flow || other || {};
    return {
      flow: hide(rest),
      board: $("board").value,
      boardLabel: boards.find((b) => b.id === $("board").value)?.label || $("board").value,
      boards: boards.map((b) => `${b.id}: ${b.label}`).join("\n"),
      catalog: catalogText(),
      errors: a.errors || [],
      warnings: a.warnings || [],
      partner: other ? hide(partner) : null,
    };
  }
  // 🧪 for the AI: the flow's own tests and the AI's (autotest.js), on this PC or on the
  // connected board. Each result is told as it comes.
  async function test(data) {
    const run = data.real ? autoRunReal : autoRunSim;
    const r = await run({
      own: data.tests,
      report: (result, done, of) => channel.postMessage({ type: "progress", to: data.id, result, done, of }),
    });
    return { results: r.results, notes: r.notes, where: r.where, stopped: autoLog.stop, summary: autoVerdict(r), text: autoReportText(r.results, r.notes) };
  }

  async function apply(next, what) {
    if (!next || typeof next !== "object" || !Array.isArray(next.nodes)) throw Error("The AI's reply has no flow with nodes.");
    restore(next);
    const checked = await api("validate", { ...next, id: flow.id, name: flow.name });
    remember(what || "AI edit"); // undo.js: one step, named
    for (const k of ["nodes", "edges", "tabs", "chips", "parts", "language"])
      if (k in checked) flow[k] = checked[k];
      else delete flow[k];
    selected = null;
    selectedLink = null;
    changed();
    render();
    return analysis();
  }

  const ANSWER = { hello: "context", apply: "applied", test: "tested" };
  channel.onmessage = async ({ data }) => {
    if (data.page && data.page !== me) return; // another tab's panel
    try {
      if (data.type === "hello") channel.postMessage({ type: "context", id: data.id, ...(await context()) });
      else if (data.type === "apply") {
        const a = await apply(data.flow, data.what);
        channel.postMessage({ type: "applied", id: data.id, ok: true, errors: a.errors || [], warnings: a.warnings || [] });
        toast("AI changed the flow. Undo takes it back.");
      } else if (data.type === "test") channel.postMessage({ type: "tested", id: data.id, ok: true, ...(await test(data)) });
      else if (data.type === "teststop") autoLog.stop = true;
    } catch (e) {
      channel.postMessage({ type: ANSWER[data.type] || "context", id: data.id, ok: false, error: e.detail || e.message });
    }
  };

  // The button, after Test window in the toolbar.
  const go = () => {
    const bar = document.querySelector(".toolbar .actions");
    if (!bar || $("aiAssist")) return;
    const b = el("button", "", "✦ AI");
    b.id = "aiAssist";
    b.title = "AI assistant in a window of its own (move it to any monitor): chat to build or change this flow. Uses your own AI key.";
    b.onclick = openPanel;
    const after = $("testWindow");
    after ? after.after(b) : bar.append(b);
  };
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", go) : go();
})();
