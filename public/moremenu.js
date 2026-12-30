// ── ☰: what is not needed every day ──
// In place of the dark bar that stood at the left: its tools by name, in a menu at the top left.
// (Saved flows are under Open, your account at the top right.)
if (typeof document !== "undefined" && document.getElementById("menuButton")) {
  // The other pages find this window by its name (topbar.js) and come back to it.
  if (window === window.top) window.name = "microflow-editor";
  const open = $("menuButton"),
    menu = $("moreMenu");
  const show = (on) => {
    menu.hidden = !on;
    open.setAttribute("aria-expanded", String(on));
    if (!on) return;
    const at = open.getBoundingClientRect();
    menu.style.left = at.left + "px";
    menu.style.top = at.bottom + 4 + "px";
    menu.querySelector("button").focus();
  };
  open.onclick = () => show(menu.hidden);
  menu.addEventListener("click", () => show(false)); // chosen
  document.addEventListener("pointerdown", (e) => menu.hidden || menu.contains(e.target) || open.contains(e.target) || show(false));
  window.addEventListener("blur", () => show(false)); // a click in the Test page beside it
  document.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    const all = [...menu.querySelectorAll("button")];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
    } else if (e.key === "Escape") {
      show(false);
      open.focus();
    }
  });
}
