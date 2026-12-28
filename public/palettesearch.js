// ── Search the palette (the box under the four tabs) ───────────────
// NODES: the node library search below. PARTS, EXAMPLES and PRODUCTS: every word typed
// must be in an item's text or tooltip; group labels without a match hide. The box
// keeps its words when the tab changes, so "relay" can be looked up on every tab.
// ── Search the node library ─────────────────────────────────────────
// Type to show only matching nodes (name, group, help text, or the Node-RED name
// the AI helper knows), groups without a match hide. Enter adds the first match
// (outlined; a name match beats a help-text match), Esc clears, "/" anywhere outside a text field jumps to the box.
// Every word typed must match ("radio mqtt", "timer reset").
// Pins are not in the library (PALETTE_FROM_PARTS in app.js): who looks for them is
// told where they are.
const PALETTE_PIN_WORDS = /^(gpio|pins?)$/;
function paletteText(b) {
  const type = b.dataset.type;
  const c = catalog[type] || {};
  const red =
    typeof NODE_RED_NAME !== "undefined" ? NODE_RED_NAME[type] || "" : "";
  return [b.textContent, c.label, c.group, type, c.help, red, b.title]
    .join(" ")
    .toLowerCase();
}
function filterPalette() {
  const box = $("palette");
  const words = $("paletteSearch")
    .value.toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  let first = null,
    firstScore = -1,
    shown = 0,
    group = null,
    groupHas = false;
  const closeGroup = () => group && (group.hidden = !groupHas);
  for (const p of box.querySelectorAll(".palette-empty")) p.remove();
  for (const item of box.children) {
    if (item.classList.contains("group-label")) {
      closeGroup();
      group = item;
      groupHas = false;
      continue;
    }
    if (!item.classList.contains("palette-node")) {
      item.hidden = words.length > 0; // hints (e.g. CUSTOM's) only without a search
      continue;
    }
    const text = paletteText(item);
    const hit = !paletteHides(item.dataset.type) && words.every((w) => text.includes(w));
    item.hidden = !hit;
    item.classList.remove("search-first");
    if (hit) {
      groupHas = true;
      shown++;
      // The outlined pick: a node whose name matches beats a help-text match.
      const name = (item.textContent + " " + (catalog[item.dataset.type]?.label || "")).toLowerCase();
      const score = words.every((w) => name.includes(w)) ? (name.includes(words.join(" ")) ? 2 : 1) : 0;
      if (!item.disabled && (!first || score > firstScore)) {
        first = item;
        firstScore = score;
      }
    }
  }
  closeGroup();
  if (words.length && first) first.classList.add("search-first");
  if (words.some((w) => PALETTE_PIN_WORDS.test(w)))
    box.append(
      el("p", "palette-empty", "For a GPIO pin, add a part (GPIO input, GPIO output, button, LED …), then click + Input pin or + Output pin in its Properties."),
    );
  // Inject, Terminal, the cameras, the phones and the test tools are on the PARTS tab: say so when their name
  // is searched.
  const onBoard = (b) => chipUseOf({ type: b.dataset.type, config: { protocol: b.dataset.preset } })?.part; // Terminal, another board
  const tools = [...usbPalette.children, ...cameraPalette.children, ...phonePalette.children, ...$("testPalette").children, ...usePalette.children].filter((b) => b.parentElement !== usePalette || onBoard(b)).map((b) => b.querySelector("b").textContent);
  const found = words.length ? tools.filter((t) => words.every((w) => t.toLowerCase().includes(w))) : [];
  const inside = words.length ? [...usePalette.children].filter((b) => !onBoard(b)).map((b) => b.querySelector("b").textContent).filter((t) => words.every((w) => t.toLowerCase().includes(w))) : [];
  if (inside.length) box.append(el("p", "palette-empty", `${inside.join(", ")}: inside the chip. Tick it on the CPU, in Peripheral devices.`));
  if (found.length) box.append(el("p", "palette-empty", `${found.join(", ")}: on the PARTS tab.`));
  else if (words.length && !shown && !box.querySelector(".palette-empty"))
    box.append(el("p", "palette-empty", "No node matches. Try fewer words."));
  return first;
}
// ── The other tabs ──
const SEARCH_ITEM = ".palette-node, .example-item, .product-card";
const SEARCH_LISTS = {
  parts: ["partPalette", "testList", "customList"],
  examples: ["partExamples", "boardTests", "exampleFlows", "productList"],
};
const SEARCH_HINT = { parts: "parts", library: "nodes", examples: "examples" };
const paletteTabNow = () =>
  document.querySelector('.palette-tab[aria-selected="true"]')?.dataset.tab || "library";
const searchWords = () => $("paletteSearch").value.toLowerCase().split(/\s+/).filter(Boolean);
// Filters one list (and the lists inside it); returns how many items show.
function filterBox(box, words) {
  let shown = 0,
    label = null,
    labelHas = false;
  const close = () => label && (label.hidden = words.length > 0 && !labelHas);
  for (const child of box.children) {
    if (child.classList.contains("group-label")) {
      close();
      label = child;
      labelHas = false;
    } else if (child.matches(SEARCH_ITEM)) {
      const text = `${child.textContent} ${child.title} ${child.querySelector("[title]")?.title || ""}`.toLowerCase();
      child.hidden = !words.every((w) => text.includes(w));
      if (!child.hidden) (shown++, (labelHas = true));
    } else if (child.querySelector(SEARCH_ITEM)) {
      const n = filterBox(child, words);
      child.hidden = words.length > 0 && !n;
      if (n) ((shown += n), (labelHas = true));
    } else child.hidden = words.length > 0; // buttons and notes between the items: back without a search
  }
  close();
  return shown;
}
// The first item that shows (Enter clicks it).
function firstShown(tab) {
  for (const id of SEARCH_LISTS[tab] || [])
    for (const item of $(id).querySelectorAll(SEARCH_ITEM))
      if (item.offsetParent !== null) return item.matches(".product-card") ? item.querySelector(".example-item") : item;
  return null;
}
function filterTab() {
  const tab = paletteTabNow();
  $("paletteSearch").placeholder = `Search ${SEARCH_HINT[tab]}…  ( / )`;
  $("paletteSearch").setAttribute("aria-label", `Search the ${SEARCH_HINT[tab]}`);
  if (tab === "library") {
    $("paletteNoMatch").hidden = true;
    return filterPalette();
  }
  const words = searchWords();
  let shown = 0;
  for (const id of SEARCH_LISTS[tab] || []) shown += filterBox($(id), words);
  $("paletteNoMatch").hidden = !words.length || shown > 0;
  return firstShown(tab);
}
// Lists made again (examples for another board, products saved…) are searched again.
const searchAgain = new MutationObserver(() => searchWords().length && filterTab());
for (const id of Object.values(SEARCH_LISTS).flat()) searchAgain.observe($(id), { childList: true });

$("paletteSearch").addEventListener("input", filterTab);
$("paletteSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const first = filterTab();
    if (first) first.click();
  } else if (e.key === "Escape") {
    $("paletteSearch").value = "";
    filterTab();
    $("paletteSearch").blur();
  }
});
document.addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.target.closest?.("input, textarea, select, [contenteditable]") &&
    !document.querySelector("dialog[open]")
  ) {
    e.preventDefault();
    if (typeof partsOpen === "function") partsOpen(true); // partspanel.js
    $("paletteSearch").focus();
    $("paletteSearch").select();
  }
});
