// Browser files: up to 5 flows kept in this browser under a name you choose (Open,
// then In this browser). They stay in this browser only (localStorage), apart from
// the flows Save keeps in SQLite; Export makes a file to keep elsewhere.
const BROWSER_FILES_KEY = "microflow.browserFiles"; // [{ name, saved, flow }]
const BROWSER_FILE_LIMIT = 5;

// A file name as typed: trimmed, single spaces, no control characters, at most 60.
function browserFileName(name) {
  return String(name ?? "")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
}
// The saved files, newest first; [] when there are none or the entry is damaged.
function browserFilesRead(storage) {
  try {
    const list = JSON.parse(storage.getItem(BROWSER_FILES_KEY) || "[]");
    return Array.isArray(list)
      ? list
          .filter((f) => f && typeof f.name === "string" && f.flow && Array.isArray(f.flow.nodes))
          .sort((a, b) => (b.saved || 0) - (a.saved || 0))
      : [];
  } catch {
    return [];
  }
}
// The file with this name (case does not matter), or undefined.
function browserFileFind(list, name) {
  const key = browserFileName(name).toLowerCase();
  return list.find((f) => f.name.toLowerCase() === key);
}
// The list with doc saved as name: a file with the same name is replaced, a new name
// needs a free place (at most BROWSER_FILE_LIMIT). Throws with the reason otherwise.
function browserFileSave(list, name, doc, now = Date.now()) {
  const clean = browserFileName(name);
  if (!clean) throw Error("Enter a file name.");
  const same = browserFileFind(list, clean);
  if (!same && list.length >= BROWSER_FILE_LIMIT)
    throw Error(
      `This browser already keeps ${BROWSER_FILE_LIMIT} files (the most it holds). Delete one, or use the name of one to replace it.`,
    );
  // The flow takes the file's name, so it opens under the name it was saved as.
  const file = { name: clean, saved: now, flow: { ...doc, name: clean } };
  delete file.flow.id; // a copy: never tied to a flow saved in SQLite
  return [file, ...list.filter((f) => f !== same)];
}
function browserFileRemove(list, name) {
  const gone = browserFileFind(list, name);
  return list.filter((f) => f !== gone);
}
function browserFilesWrite(storage, list) {
  try {
    storage.setItem(BROWSER_FILES_KEY, JSON.stringify(list));
  } catch (e) {
    throw Error(
      `The browser did not keep the file (${e.name === "QuotaExceededError" ? "its storage for this site is full" : e.message}). Delete a file, or use Export to download the flow instead.`,
    );
  }
}
// "12 nodes · ESP32-C3 · 2026-12-04 10:15"
function browserFileSummary(f, boardName = (id) => id) {
  const chips = f.flow.chips?.length;
  const board = chips ? `${chips} chips` : f.flow.board ? boardName(f.flow.board) : "";
  const when = f.saved ? new Date(f.saved).toLocaleString() : "";
  return [`${f.flow.nodes.length} node${f.flow.nodes.length === 1 ? "" : "s"}`, board, when].filter(Boolean).join(" · ");
}

// ── The Open window (browser only) ────────────────────────────────────
// The flow on screen as Save and Export keep it: its name, the board (one chip) and
// an unticked Use MQTT, so opening it sets them up again.
function browserFileDoc() {
  const doc = structuredClone(flow);
  doc.name = $("flowName").value.trim() || doc.name;
  if (!doc.chips?.length) doc.board = $("board").value;
  if (!$("mqttOn").checked) doc.mqtt = false;
  return doc;
}
function openBrowserFiles() {
  const files = browserFilesRead(localStorage);
  const area = el("div", "browser-files");
  area.append(
    el(
      "p",
      "muted",
      `Flows kept in this browser under a name, up to ${BROWSER_FILE_LIMIT}. They stay in this browser only (clearing its site data removes them); Save keeps the flow in Microflow, and Export downloads a file.`,
    ),
  );
  const boardName = (id) => (typeof shortBoard === "function" && shortBoard(id)) || id;
  if (!files.length) area.append(el("p", "muted", "No files yet: save the flow on screen below."));
  for (const f of files) {
    const row = el("div", "saved-row");
    const name = el("strong", "", f.name);
    row.append(
      name,
      el("span", "muted", browserFileSummary(f, boardName)),
      button(
        "Open",
        attempt(async () => {
          if (dirty && !confirm(`Open “${f.name}”? The flow on screen has unsaved changes: they will be lost.`)) return;
          await showOpenedFlow(structuredClone(f.flow), f.name);
          $("modal").close();
          toast(`Opened “${f.name}” from this browser. Save keeps it in Microflow too.`);
        }),
      ),
      button(
        "✕",
        attempt(() => {
          if (!confirm(`Delete “${f.name}” from this browser?`)) return;
          browserFilesWrite(localStorage, browserFileRemove(browserFilesRead(localStorage), f.name));
          openBrowserFiles();
        }),
      ),
    );
    row.lastChild.title = "Delete this file from the browser";
    area.append(row);
  }
  // Save the flow on screen under a name (the flow's name to start with).
  const save = el("div", "saved-row browser-file-save");
  const input = el("input");
  input.maxLength = 60;
  input.value = browserFileName($("flowName").value) || "Untitled flow";
  input.setAttribute("aria-label", "File name");
  const full = files.length >= BROWSER_FILE_LIMIT;
  const go = button(
    "Save in browser",
    attempt(() => {
      const list = browserFilesRead(localStorage);
      const same = browserFileFind(list, input.value);
      if (same && !confirm(`Replace “${same.name}” in this browser with the flow on screen?`)) return;
      browserFilesWrite(localStorage, browserFileSave(list, input.value, browserFileDoc()));
      toast(`Saved in this browser as “${browserFileName(input.value)}”.`);
      openBrowserFiles();
    }),
  );
  input.onkeydown = (e) => {
    if (e.key === "Enter") go.click();
  };
  save.append(el("span", "", "Save the flow on screen as"), input, go);
  area.append(save);
  if (full)
    area.append(
      el("p", "muted", `${BROWSER_FILE_LIMIT} files kept (the most): delete one, or save under one of their names to replace it.`),
    );
  modal("Open · files in this browser", area);
  input.focus();
  input.select();
}
if (typeof document !== "undefined" && document.getElementById("openFile"))
  document.getElementById("openFile").onclick = attempt(openLibrary); // app.js; these files are one click further

if (typeof module !== "undefined")
  module.exports = {
    BROWSER_FILES_KEY,
    BROWSER_FILE_LIMIT,
    browserFileName,
    browserFilesRead,
    browserFileFind,
    browserFileSave,
    browserFileRemove,
    browserFilesWrite,
    browserFileSummary,
  };
