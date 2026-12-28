// ── C/C++ syntax check on closing ───────────────────────────────────
// Closing a C/C++ node's code (✕ or Esc on the pop-up, or the large code editor)
// checks it first: the C syntax (checkCodePage in app.js), then what the server
// refuses when saving or building (hardware access, #include, brackets). With
// problems the pop-up stays open and lists them: Keep editing, or Close anyway (also
// a second ✕ / Esc). Selecting another node closes the pop-up at once, so the
// problems are then told in a message. This is not the compiler: wrong types or
// unknown names are found by ⚙ Check with compiler (below), or when the flow is compiled.

// A page that cannot be split into its sections (a bracket is missing) is not in the
// node's settings yet: kept here, so closing the pop-up does not lose it. It counts
// only while the node's code is the one it was typed over.
const codeDrafts = new Map(); // node id → { text, over }
const codeOver = (n) => JSON.stringify(["vars", "setup", "message", "loop", "error"].map((k) => n.config[k] ?? ""));
function keepCodeDraft(n, text, saved) {
  if (saved) codeDrafts.delete(n.id);
  else codeDrafts.set(n.id, { text, over: codeOver(n) });
}
function codeDraft(n) {
  const d = codeDrafts.get(n.id);
  return d && d.over === codeOver(n) ? d.text : null;
}
// "line 3: missing ; at the end" with the line itself after it.
function withCodeLine(problem, text) {
  const no = Number(/^line (\d+):/.exec(problem)?.[1]);
  const line = no ? (text.split("\n")[no - 1] || "").trim() : "";
  return line ? `${problem}  →  ${line.slice(0, 80)}` : problem;
}
// All problems of the node's code; text: its page (codePageText).
async function codeProblems(n, text) {
  const found = checkCodePage(text, n);
  if (found.length) return found.map((p) => withCodeLine(p, text));
  const who = n.label || "C/C++";
  try {
    const { id, type, label, config } = n;
    await api("validate", { name: "check", nodes: [{ id, type, label, config }], edges: [] });
  } catch (e) {
    // Only what is said about this code (not "cannot reach the server").
    if (e.message.startsWith(who)) return [e.message.replace(/ \(POST \/api\/[^)]*\)$/, "")];
  }
  return [];
}
// ── ⚙ Check with compiler ──
// Compiles this chip's flow for the selected board (as ✓ Compile; nothing is
// uploaded) and lists the compiler's errors in this node's code. The compiler names
// a node by its label, which several nodes may share: the copy sent has a label of
// its own for each C/C++ node.
const CHECK_SECTIONS = { variables: "vars", setup: "setup", "on message": "message", "on error": "error", loop: "loop" };
const codeCompiled = new Map(); // node id → { over, running, problems, others }
// The line on the code page (text: as shown, else as it would open) for a line of
// one section; 0 when it is not found.
function codePageLine(n, key, line, text) {
  const lines = text.split("\n");
  if (key === "vars") {
    // The variables stand between declarations and functions: found by their text.
    const vars = String(n.config.vars ?? "").split("\n");
    const want = vars[line - 1];
    let nth = vars.slice(0, line).filter((l) => l === want).length;
    return lines.findIndex((l) => l === want && --nth === 0) + 1;
  }
  const name = key === "message" ? "on(?:Message|Change)" : key === "error" ? "onError" : key;
  const head = new RegExp(`\\b${name}\\s*\\(\\s*\\)\\s*\\{[ \\t]*\\n?`).exec(codeMask(text));
  return head ? text.slice(0, head.index + head[0].length).split("\n").length - 1 + line : 0;
}
// The compiler's output → { problems: this node's, others: in other C/C++ nodes }.
function compilerErrors(output, n, coders) {
  const problems = new Set(),
    others = new Set();
  const re = /mfcheck_(\d+): (variables|setup|on message|on error|loop):(\d+):\d+: (?:fatal )?error: ([^\r\n]*)/g;
  const page = document.querySelector(".node-popup textarea.code-page");
  const shown = page && nodePopup?.id === n.id ? page.value : codePageText(n);
  const plain = output.replace(/\x1b\[[0-9;]*m/g, "").replace(/ \(POST \/api\/[^)]*\)$/, "");
  for (const [, k, section, line, text] of plain.matchAll(re)) {
    const m = coders[Number(k)];
    if (!m) continue;
    const key = CHECK_SECTIONS[section];
    const code = (String(m.config[key] ?? "").split("\n")[line - 1] || "").trim();
    const where = m.id === n.id ? `line ${codePageLine(m, key, Number(line), shown) || `${line} of ${section}`}` : `${m.label} (${m.name}), ${section}, line ${line}`;
    (m.id === n.id ? problems : others).add(`${where}: ${text}${code ? `  →  ${code.slice(0, 80)}` : ""}`);
  }
  return { problems: [...problems], others: [...others] };
}
async function checkWithCompiler(n) {
  const over = codeOver(n);
  const done = (result) => {
    codeCompiled.set(n.id, { over, ...result });
    showCompileChecks(n);
  };
  // The quick check first: no need to compile what is known to be wrong.
  const draft = codeDraft(n);
  const quick = await codeProblems(n, draft ?? codePageText(n));
  if (quick.length) return done({ problems: quick, others: [] });
  done({ running: true });
  const sent = structuredClone(chipFlow());
  const coders = sent.nodes.filter((m) => m.type === "arduino");
  const own = coders.map((m) => structuredClone(m));
  coders.forEach((m, k) => (m.label = `mfcheck_${k}`));
  try {
    await api("compile", { flow: sent, settings: settings(), check: true });
    done({ problems: [], others: [] });
  } catch (e) {
    const found = compilerErrors(e.message, n, own);
    // Not about C/C++ code (no Arduino CLI, a setting is missing, a compile runs already …).
    if (!found.problems.length && !found.others.length)
      found.failed = e.message
        .replace(/ \(POST \/api\/[^)]*\)$/, "")
        .replace(/mfcheck_(\d+)/g, (_, k) => own[k]?.label || "C/C++")
        .slice(-600);
    done(found);
  }
  if (!document.querySelector(`.code-compile[data-node="${n.id}"]`)) {
    const r = codeCompiled.get(n.id);
    toast(
      `${n.label}, compiler: ${r.failed ? "could not check" : r.problems.length ? r.problems[0] : r.others.length ? r.others[0] : "✓ no errors"}`,
    );
  }
}
function showCompileChecks(n) {
  for (const bar of document.querySelectorAll(`.code-compile[data-node="${n.id}"]`)) fillCompileCheck(bar, n);
}
function fillCompileCheck(bar, n) {
  const r = codeCompiled.get(n.id);
  const b = button(r?.running ? "Compiling…" : "⚙ Check with compiler", () => checkWithCompiler(n));
  b.disabled = !!r?.running;
  b.title =
    "Compiles this flow for the selected board with the Arduino compiler and lists the errors in this code. Nothing is uploaded. The first time for a board takes minutes.";
  bar.replaceChildren(b);
  if (!r || r.running || r.over !== codeOver(n)) return; // the code changed since
  if (r.failed) bar.append(codeProblemList([`Could not check: ${r.failed}`]));
  else if (r.problems.length) bar.append(codeProblemList(r.problems));
  else bar.append(el("p", "code-ok", r.others.length ? "✓ The compiler found no errors in this node, but in others:" : "✓ The compiler found no errors."));
  if (r.others?.length) bar.append(codeProblemList(r.others));
}
// The button and its result, below the code (pop-up and large editor).
function compileCheckBar(n) {
  const bar = el("div", "code-compile");
  bar.dataset.node = n.id;
  // A Linux board runs the flow with Node.js: there is nothing to compile.
  if (boards.find((b) => b.id === $("board").value)?.linux) bar.hidden = true;
  else fillCompileCheck(bar, n);
  return bar;
}
// Typing makes what the compiler said out of date: only the button stays.
document.addEventListener("input", (event) => {
  if (!event.target.matches?.("textarea.code")) return;
  for (const bar of document.querySelectorAll(".code-compile")) bar.replaceChildren(bar.firstElementChild);
});
const codeProblemList = (problems) => {
  const list = el("div", "code-check");
  list.setAttribute("role", "alert");
  list.append(...problems.map((p) => el("div", "", "✗ " + p)));
  return list;
};

// ── Cancel: the code as it was when the window opened ──
const CODE_KEYS = ["vars", "setup", "message", "loop", "error"];
function codeSnapshot(n) {
  return {
    code: Object.fromEntries(CODE_KEYS.map((k) => [k, n.config[k]])),
    draft: codeDraft(n),
    shown: codeOver(n), // the code the window started with
  };
}
// Puts it back; false: the user would rather keep editing. Undo (Ctrl+Z) brings the
// cancelled code back, but not text that could not be split into its sections.
function cancelCode(n, before) {
  const draft = codeDraft(n);
  if (draft !== null && draft !== before.draft && !confirm("Cancel: what you typed has a missing bracket and cannot be brought back with Undo. Discard it?"))
    return false;
  const edited = codeOver(n) !== before.shown;
  if (edited) remember("cancel C/C++ changes");
  else undoSettle();
  for (const k of CODE_KEYS)
    if (before.code[k] === undefined) delete n.config[k];
    else n.config[k] = before.code[k];
  followTemplate(n); // a wire may have changed meanwhile
  codeDrafts.delete(n.id);
  if (before.draft !== null) keepCodeDraft(n, before.draft, false);
  changed();
  if (!edited) undoRebase(); // only what opening the window filled in: not an edit to undo
  render();
  toast(`${n.label}: ${edited ? "changes cancelled (Undo brings them back)" : draft !== before.draft ? "changes cancelled" : "nothing changed"}.`);
  return true;
}
function cancelCodePopup() {
  const pop = nodePopup;
  const n = pop && flow.nodes.find((m) => m.id === pop.id);
  if (!n) return closeNodePopup(true);
  const box = pop.body.querySelector("textarea.code-page");
  if (box && box.value !== pop.opened) box.onchange(); // what was typed just now, for Undo
  if (!cancelCode(n, pop.before)) return;
  closeNodePopup(true);
  showNode();
}

// ✕ or Esc on the pop-up.
async function closeCodePopup() {
  const pop = nodePopup;
  if (!pop) return;
  const n = flow.nodes.find((m) => m.id === pop.id);
  const box = pop.body.querySelector("textarea.code-page");
  // Asked already, or checking now: close.
  if (!n || !box || pop.checking || pop.box.querySelector(".code-close")) return closeNodePopup(true);
  box.onchange(); // what was typed just now
  pop.checking = true;
  const problems = await codeProblems(n, box.value);
  pop.checking = false;
  if (nodePopup !== pop || pop.id !== n.id) return; // closed or changed meanwhile
  if (!problems.length) {
    const edited = pop.opened !== undefined && pop.opened !== box.value;
    closeNodePopup(true);
    if (edited) toast(`${n.label}: ✓ no syntax problems found.`);
    return;
  }
  const bar = el("div", "code-close");
  const again = () => {
    bar.remove();
    const no = Number(/^line (\d+):/.exec(problems[0])?.[1]);
    box.focus();
    if (!no) return;
    const lines = box.value.split("\n");
    const start = lines.slice(0, no - 1).join("\n").length + (no > 1 ? 1 : 0);
    box.setSelectionRange(start, start + (lines[no - 1] || "").length);
  };
  const row = el("div", "step-row");
  row.append(button("Keep editing", again, "primary"), button("Close anyway", () => closeNodePopup(true)));
  bar.append(el("b", "", "Syntax check before closing"), codeProblemList(problems), row);
  pop.body.after(bar);
  box.addEventListener("input", () => bar.remove(), { once: true }); // checked again next time
  row.querySelector("button").focus();
}
// The pop-up closes by itself (another node was selected): say what is wrong.
function codeLeft(pop) {
  const n = flow.nodes.find((m) => m.id === pop.id);
  const box = pop.body.querySelector("textarea.code-page");
  if (!n || !box) return;
  const problems = checkCodePage(box.value, n);
  if (problems.length)
    toast(
      `${n.label}, C/C++ syntax: ${withCodeLine(problems[0], box.value)}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}. Click the node to fix it.`,
    );
}
// The large code editor was closed.
async function codeEditorClosed(n, before) {
  const problems = await codeProblems(n, codePageText(n));
  if (!problems.length || $("modal").open || !flow.nodes.includes(n)) return;
  const area = el("div", "run-check");
  const row = el("div", "step-row");
  row.append(
    button("Keep editing", () => openCodeEditor(n, before), "primary"),
    button("Close anyway", () => $("modal").close()),
  );
  area.append(codeProblemList(problems), row);
  modal(`Syntax check · ${n.label}`, area);
}
