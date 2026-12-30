// ? Help floats above the page, so that a step can be read and tried at the same time:
// drag its bar, pull its corner. Used by robot.html and control.html (the link with
// data-help); Ctrl + click still opens the help in a tab of its own.
(() => {
  const link = document.querySelector("[data-help]");
  const PLACE = "mf.help.place", OPEN = "mf.help.open";
  const style = document.createElement("style");
  style.textContent = `
#helpFloat { position: fixed; z-index: 2000; display: flex; flex-direction: column; min-width: 280px; min-height: 220px; border: 2px solid #1f6b52; border-radius: 14px; background: #fff; box-shadow: 0 14px 44px #0c1f1873; overflow: hidden; }
#helpFloat .hfBar { display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 14px; background: #1f6b52; color: #fff; font: 700 16px system-ui, sans-serif; cursor: move; touch-action: none; user-select: none; -webkit-user-select: none; }
#helpFloat .hfBar span { flex: 1; }
#helpFloat .hfBar button { min-width: 38px; min-height: 34px; padding: 2px 10px; border: 0; border-radius: 8px; background: #ffffff26; color: #fff; font: 600 15px system-ui, sans-serif; cursor: pointer; }
#helpFloat .hfBar button:hover { background: #ffffff4d; }
#helpFloat iframe { flex: 1; width: 100%; border: 0; background: #f1f6ee; }
#helpFloat.moving iframe { pointer-events: none; }
#helpFloat.large .hfSize { display: none; }
#helpFloat.large .hfBar { cursor: default; }
#helpFloat.small { min-height: 0; }
#helpFloat.small iframe, #helpFloat.small .hfSize { display: none; }
#helpFloat .hfSize { position: absolute; right: 0; bottom: 0; width: 26px; height: 26px; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 50%, #1f6b52 50%); }
dialog.besideHelp { position: fixed; inset: 0; z-index: 2100; margin: auto; height: fit-content; box-shadow: 0 14px 44px #0c1f1873; }`;
  document.head.append(style);
  let box = null;
  const kept = (store, key) => {
    try {
      return JSON.parse(store.getItem(key));
    } catch {
      return null;
    }
  };
  const keep = (store, key, value) => {
    try {
      value === null ? store.removeItem(key) : store.setItem(key, JSON.stringify(value));
    } catch {}
  };
  // Always inside the window, with its bar in reach.
  function put(p) {
    if (box.classList.contains("large")) {
      box.place = p; // where it goes back to
      Object.assign(box.style, { left: "6px", top: "6px", width: innerWidth - 12 + "px", height: innerHeight - 12 + "px" });
      return;
    }
    const w = Math.min(Math.max(280, p.w), innerWidth - 12), h = Math.min(Math.max(220, p.h), innerHeight - 12);
    const x = Math.max(6, Math.min(innerWidth - w - 6, p.x)), y = Math.max(6, Math.min(innerHeight - 52, p.y));
    Object.assign(box.style, { left: x + "px", top: y + "px", width: w + "px", height: box.classList.contains("small") ? "auto" : Math.min(h, innerHeight - y - 6) + "px" });
    box.place = { x, y, w, h };
  }
  // First time: at the left, away from the buttons; on a phone the lower half.
  const usual = () => (innerWidth < 700 ? { x: 6, y: innerHeight * 0.52, w: innerWidth - 12, h: innerHeight * 0.48 - 6 } : { x: 18, y: innerHeight - Math.min(620, innerHeight - 90) - 14, w: 470, h: Math.min(620, innerHeight - 90) });
  const pull = (handle, how) => {
    handle.onpointerdown = (e) => {
      if (e.button || e.target.closest("button") || box.classList.contains("large")) return;
      e.preventDefault();
      const from = { ...box.place }, x = e.clientX, y = e.clientY;
      handle.setPointerCapture(e.pointerId);
      box.classList.add("moving");
      handle.onpointermove = (m) => put(how(from, m.clientX - x, m.clientY - y));
      handle.onpointerup = handle.onpointercancel = () => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        box.classList.remove("moving");
        keep(localStorage, PLACE, box.place);
      };
    };
  };
  // Opened by hand: from its start. Still open on the way to another tab: that tab's part.
  const part = () => link.dataset.part || "";
  function open(carried) {
    if (box) return;
    box = document.createElement("div");
    box.id = "helpFloat";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Help");
    const bar = document.createElement("div"), name = document.createElement("span"), size = document.createElement("div"), frame = document.createElement("iframe");
    const button = (text, title, act) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = title;
      b.setAttribute("aria-label", title);
      b.onclick = act;
      return b;
    };
    bar.className = "hfBar";
    size.className = "hfSize";
    size.title = "Pull to make it larger or smaller";
    name.textContent = "Help";
    bar.title = "Drag to move";
    frame.title = "Help";
    const href = link.getAttribute("href");
    frame.src = href.replace(/(#.*)?$/, (hash) => "?float=1" + (carried && part() && carried !== part() ? "#" + part() : hash));
    const fold = button("–", "Fold up", () => {
      if (box.classList.contains("large")) grow.click();
      const small = box.classList.toggle("small");
      fold.textContent = small ? "▢" : "–";
      fold.title = small ? "Unfold" : "Fold up";
      fold.setAttribute("aria-label", fold.title);
      put(box.place);
    });
    const grow = button("⛶", "Large", () => {
      if (box.classList.contains("small")) fold.click();
      const large = box.classList.toggle("large");
      grow.textContent = large ? "❐" : "⛶";
      grow.title = large ? "Back to the small window" : "Large";
      grow.setAttribute("aria-label", grow.title);
      put(box.place);
    });
    bar.ondblclick = (e) => e.target.closest("button") || grow.click();
    bar.append(name, fold, grow, button("↗", "Open in a tab of its own", () => (window.open(href, "_blank", "noopener"), close())), button("✕", "Close the help", close));
    box.append(bar, frame, size);
    document.body.append(box);
    put(kept(localStorage, PLACE) || usual());
    pull(bar, (p, dx, dy) => ({ ...p, x: p.x + dx, y: p.y + dy }));
    pull(size, (p, dx, dy) => ({ ...p, w: p.w + dx, h: p.h + dy }));
    link.setAttribute("aria-expanded", "true");
    keep(sessionStorage, OPEN, part() || "-"); // the next tab of Remote control opens with it
  }
  function close() {
    box?.remove();
    box = null;
    link.setAttribute("aria-expanded", "false");
    keep(sessionStorage, OPEN, null);
  }
  link.addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    box ? close() : open();
  });
  addEventListener("resize", () => box && put(box.place));
  // A window of the page (a QR code, settings) would lock the help: beside it, it does not.
  const modal = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    this.classList.toggle("besideHelp", !!box);
    // On the side where the help is not.
    const left = box && box.place.x + box.place.w / 2 < innerWidth / 2;
    this.style.margin = box && innerWidth >= 700 ? (left ? "auto 16px auto auto" : "auto auto auto 16px") : "";
    return box ? this.show() : modal.call(this);
  };
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.querySelector("dialog.besideHelp[open]")?.close();
  });
  if (kept(sessionStorage, OPEN)) open(kept(sessionStorage, OPEN));
})();
