// ── ＋ Add part: the parts, in a panel that opens when you need it ──
// The column that stood at the left (.palette in index.html) is this panel now: its search and
// its lists work as before. A part chosen goes on the board and the panel closes; ✕, Esc or a
// click beside it closes it too. "/" opens it with the search ready (palettesearch.js).
// The examples (their tab in it) are put away: the files are kept, no button leads there.
if (typeof document !== "undefined" && document.getElementById("addPart")) {
  const panel = document.querySelector(".palette");
  const isOpen = () => document.body.classList.contains("parts-open");
  const show = (on) => {
    if (on === isOpen()) return;
    document.body.classList.toggle("parts-open", on);
    $("addPart").setAttribute("aria-expanded", String(on));
    if (!on) return;
    showPaletteTab("parts"); // examples.js
    $("paletteSearch").value = "";
    filterTab(); // palettesearch.js
    $("paletteSearch").focus();
  };
  window.partsOpen = show;
  $("addPart").onclick = () => show(!isOpen());
  $("partsClose").onclick = () => show(false);
  panel.addEventListener("click", (e) => {
    const part = e.target.closest(".palette-node");
    if (part && !part.disabled && !e.target.closest(".custom-remove")) show(false);
  });
  // (Before the pane under the click changes the list: capture.)
  document.addEventListener(
    "pointerdown",
    (e) => isOpen() && !e.target.closest(".palette, #addPart, dialog, .ai-menu") && show(false),
    true,
  );
  document.addEventListener("keydown", (e) => e.key === "Escape" && !document.querySelector("dialog[open]") && show(false));
}
