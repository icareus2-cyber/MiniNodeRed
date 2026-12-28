// ── The toolbar's buttons say what they do ──
// With the mouse on a button (or Tab to it), a small card under it says at once what it does
// and where things go: this browser, a file on this computer, or the PC that runs Microflow.
// The text is the button's own title: the first line in bold, the rest below it. While the
// card shows, the title is put aside, so the browser's own slow yellow hint does not come too.
const tipLines = (title) => {
  const [head, ...rest] = String(title || "").split("\n");
  return rest.length ? { head, text: rest.join(" ") } : { head: "", text: head };
};
if (typeof document !== "undefined" && document.querySelector(".toolbar .actions")) {
  const bar = document.querySelector(".toolbar .actions");
  const card = el("div", "bar-tip");
  card.setAttribute("role", "tooltip");
  card.hidden = true;
  document.body.append(card);
  let on = null; // { button, title }
  const hide = () => {
    if (on && !on.button.title) on.button.title = on.title;
    on = null;
    card.hidden = true;
  };
  const show = (button) => {
    if (button === on?.button) return;
    hide();
    if (!button?.title) return;
    on = { button, title: button.title };
    button.title = "";
    const { head, text } = tipLines(on.title);
    card.replaceChildren(...(head ? [el("b", "", head)] : []), el("span", "", text));
    card.hidden = false;
    const at = button.getBoundingClientRect();
    card.style.top = at.bottom + 6 + "px";
    card.style.left = Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, at.left + at.width / 2 - card.offsetWidth / 2)) + "px";
  };
  // (A finger has no "on it": there the button just works.)
  bar.addEventListener("pointerover", (e) => e.pointerType !== "touch" && show(e.target.closest("button")));
  bar.addEventListener("pointerleave", hide);
  bar.addEventListener("focusin", (e) => e.target.matches(":focus-visible") && show(e.target.closest("button")));
  for (const gone of ["focusout", "pointerdown", "keydown"]) bar.addEventListener(gone, hide);
  addEventListener("blur", hide);

  // Save: where it goes depends on being logged in.
  Promise.resolve(typeof isGuest === "function" && isGuest())
    .catch(() => false)
    .then((guest) => {
      if (!guest) return;
      $("save").title = "Save in this browser\nYou are not logged in: only this browser on this computer has it. Use Export for a file of your own.";
    });
}
if (typeof module !== "undefined") module.exports = { tipLines };
