// ── One project = one chip ──
// Loaded first. PANE: this page is one window of a pair ("A" left, "B" right), shown by
// pair.html for Simulate / Start real with two boards; "" in the editor.
const PANE =
  typeof window !== "undefined" && window.parent !== window
    ? /[?&]pane=([AB])\b/.exec(location.search)?.[1] || ""
    : "";
let paneIs = "real"; // "sim" (both simulated on this PC) or "real" (this window's own board)
if (PANE) document.documentElement.classList.add("pane");
// Does a message from the server concern this window's board? (The server tells every
// page; in "real" its only news here is this window's own upload.)
function paneHears(event) {
  if (paneIs === "sim") return event.chip ? event.chip === PANE : event.kind === "status";
  return !event.chip && document.getElementById("upload").disabled;
}

// Two versions of a project with the same boxes, settings and links? Where the boxes lie, and
// when it was saved, does not count.
function sameProgram(a, b) {
  const plain = (doc) =>
    JSON.stringify([doc.name, doc.board, doc.deviceId || "", doc.mqtt !== false, doc.nodes, doc.edges, doc.parts || [], doc.tabs || []], (key, value) =>
      key === "x" || key === "y"
        ? undefined
        : value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([p], [q]) => (p < q ? -1 : 1)))
          : value,
    );
  return plain(a) === plain(b);
}
// A project from before, with several chips, as one project per chip: its own tabs,
// nodes, wires, parts, board, product and Device ID. (No page needed, for tests.)
function splitChips(flow) {
  const { chips = [], tabs = [], nodes = [], edges = [], parts = [], id, name, board, product, deviceId, ...rest } = flow;
  const known = new Set(chips.map((c) => c.id));
  const own = (x) => (known.has(x?.chip) ? x.chip : chips[0].id);
  const tabIds = new Set(tabs.map((t) => t.id));
  const chipOfTab = new Map(tabs.map((t) => [t.id, own(t)]));
  const homeTab = tabs[0]?.id;
  return chips.map((c) => {
    const mine = nodes.filter((n) => own({ chip: chipOfTab.get(tabIds.has(n.tab) ? n.tab : homeTab) }) === c.id);
    const ids = new Set(mine.map((n) => n.id));
    const without = ({ chip, ...x }) => x;
    const myParts = parts.filter((p) => own(p) === c.id).map(without);
    const myTabs = tabs.filter((t) => own(t) === c.id).map(without);
    return structuredClone({
      ...rest,
      name: chips.length > 1 ? `${c.name} · ${name || "Project"}`.slice(0, 100) : name, // "Board A · Terminal chat"
      ...(c.board ? { board: c.board } : {}),
      ...(c.product ? { product: c.product } : {}),
      deviceId: c.deviceId || "",
      ...(myTabs.length ? { tabs: myTabs } : {}),
      ...(myParts.length ? { parts: myParts } : {}),
      nodes: mine,
      edges: edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
    });
  });
}

// Examples with two boards are listed as A and B (#76A, #76B), a project each: example →
// [name, board] of A and of B, as in its file (test/onechip.test.js checks).
const TWO_BOARDS = {
  "esp32s3-two-chip-all-radios-test": [["Chip 1 · Pinger", "esp32s3"], ["Chip 2 · Echo", "esp32s3"]],
  "esp32s3-two-chip-espnow-mqtt-json": [["Chip 1 · Sender", "esp32s3"], ["Chip 2 · Relay", "esp32s3"]],
  "esp32s3-two-chip-espnow-remote": [["Chip 1 · Remote", "esp32s3"], ["Chip 2 · Remote", "esp32s3"]],
  "esp32s3-two-chip-espnow-test": [["Chip 1 · Pinger", "esp32s3"], ["Chip 2 · Echo", "esp32s3"]],
  "esp32s3-two-chip-mqtt-loopback": [["Chip 1 · Loopback", "esp32s3"], ["Chip 2 · Loopback", "esp32s3"]],
  "esp32s3-two-chip-mqtt-test": [["Chip 1 · Pinger", "esp32s3"], ["Chip 2 · Echo", "esp32s3"]],
  "esp8266-esp32-i2c-link-test": [["Chip 1 · ESP8266 (controller)", "esp8266"], ["Chip 2 · ESP32 (peripheral)", "esp32"]],
  "learn-10-espnow-link": [["Board A", "freenove-s3cam"], ["Board B", "freenove-s3cam"]],
  "freenove-s3-two-board-chat": [["Board A", "freenove-s3cam"], ["Board B", "freenove-s3cam"]],
  "freenove-s3-two-board-chat-espnow": [["Board A", "freenove-s3cam"], ["Board B", "freenove-s3cam"]],
  "freenove-s3-two-board-chat-bluetooth": [["Board A", "freenove-s3cam"], ["Board B", "freenove-s3cam"]],
};
// The list's entries: such an example as its two boards, each for its own board.
function exampleEntries(list, board, boards) {
  const kin = (id) => boards.find((b) => b.id === id)?.variantOf || id;
  return list.flatMap((e) =>
    TWO_BOARDS[e.name]
      ? TWO_BOARDS[e.name].map(([name, made], side) => ({
          ...e,
          side,
          no: e.number ? `${e.number}${"AB"[side]}` : null,
          title: `${name} · ${e.title}`,
          problem: e.problem || (kin(made) === kin(board) ? null : `Made for ${boards.find((b) => b.id === made)?.label || made}.`),
        }))
      : [{ ...e, no: e.number }],
  );
}

if (typeof module !== "undefined") module.exports = { sameProgram, splitChips, TWO_BOARDS, exampleEntries };
