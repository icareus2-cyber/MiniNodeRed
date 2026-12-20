// Start page: how to begin a flow. Shown once the intro (splash.js) has gone, unless a
// flow is opened by its link (?flow=) or "Show this when Microflow opens" is unticked,
// and again from the toolbar's New button.
// - Build from modules: pick a bare board; you add parts (PARTS tab) and nodes yourself.
// - Ready-made board: a product (products.js): a board with its parts wired and a starter flow.
(() => {
  const KEY = "mf.startPage";
  const css = `
.startpage { position: fixed; inset: 0; z-index: 9000; display: grid; place-items: center; padding: 16px;
  background: radial-gradient(circle at 50% 30%, #24584a, #193d32 70%); color: #eaf5e3; overflow: auto; }
.startpage-card { width: min(920px, 100%); max-height: 100%; overflow: auto; }
.startpage h2 { margin: 0 0 4px; font: 700 26px "Space Grotesk", system-ui, sans-serif; }
.startpage .sp-sub { margin: 0 0 18px; color: #b7d3c2; font-size: 14px; }
.startpage .sp-cols { display: grid; grid-template-columns: 1fr 1.4fr; gap: 16px; }
@media (max-width: 760px) { .startpage .sp-cols { grid-template-columns: 1fr; } }
.startpage .sp-box { background: #ffffff12; border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.startpage .sp-box h3 { margin: 0; font: 700 18px "Space Grotesk", system-ui, sans-serif; color: #c3e7aa; }
.startpage .sp-box p { margin: 0; color: #d6e8dc; font-size: 13px; line-height: 1.45; }
.startpage select { width: 100%; padding: 8px; border-radius: 8px; border: 1px solid #ffffff40; background: #122e26; color: #eaf5e3; font-size: 14px; }
.startpage button { cursor: pointer; border-radius: 8px; border: 1px solid #ffffff40; background: transparent; color: #eaf5e3; padding: 8px 12px; font-size: 14px; }
.startpage button:hover { background: #ffffff1a; }
.startpage button.sp-go { background: #c3e7aa; color: #122e26; border-color: #c3e7aa; font-weight: 700; }
.startpage button.sp-go:hover { background: #d6f2c2; }
.startpage .sp-products { display: grid; gap: 8px; max-height: 52vh; overflow: auto; padding-right: 4px; }
.startpage .sp-product { text-align: left; display: grid; gap: 3px; padding: 10px 12px; }
.startpage .sp-product b { font-size: 14px; color: #fff; }
.startpage .sp-product .sp-board { color: #c3e7aa; font-size: 12px; }
.startpage .sp-product .sp-parts { color: #b7d3c2; font-size: 12px; }
.startpage .sp-foot { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 16px; }
.startpage .sp-foot label { color: #b7d3c2; font-size: 13px; display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.startpage .sp-foot input { width: auto; margin: 0; }
.startpage .sp-foot .sp-spacer { flex: 1; }`;
  document.head.append(Object.assign(document.createElement("style"), { textContent: css }));

  const show = () => localStorage.getItem(KEY) !== "0";
  let page = null;

  const close = () => {
    if (!page) return;
    document.removeEventListener("keydown", onKey);
    page.remove();
    page = null;
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  // Unsaved changes are lost when a new flow starts, so it asks first.
  const okToLeave = () =>
    !dirty ||
    confirm(
      `Start a new flow?\n\n“${$("flowName").value || flow.name}” has unsaved changes: they will be lost. Cancel, then Save (or Export) to keep them.`,
    );

  // The board list, grouped like "ESP32-S3", "ESP8266" (the part of the label before " · ").
  function boardSelect() {
    const sel = el("select");
    const groups = new Map();
    for (const b of boards) {
      const g = b.label.includes(" · ") ? b.label.split(" · ")[0] : b.family || "Other";
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(b);
    }
    for (const [g, list] of groups) {
      const og = document.createElement("optgroup");
      og.label = g;
      for (const b of list) {
        const o = el("option", "", b.label.includes(" · ") ? b.label.split(" · ").slice(1).join(" · ") : b.label);
        o.value = b.id;
        og.append(o);
      }
      sel.append(og);
    }
    sel.value = $("board").value;
    return sel;
  }

  async function startFromBoard(id) {
    if (!okToLeave()) return;
    close();
    resetDeletedFlow();
    await switchBoard(id);
    if (typeof syncProduct === "function") syncProduct();
    toast(
      `New flow on ${boards.find((b) => b.id === id)?.label || id}: add parts (sensors, relays, motors…) from PARTS and logic from NODES.`,
    );
  }

  async function open(reason) {
    if (page) return;
    page = el("div", "startpage");
    page.setAttribute("role", "dialog");
    page.setAttribute("aria-label", "How do you want to start?");
    const card = el("div", "startpage-card");
    card.append(
      el("h2", "", reason === "new" ? "Start a new flow" : "How do you want to start?"),
      el("p", "sp-sub", "Build your own circuit from modules, or start from a ready-made board that already has its parts wired."),
    );
    const cols = el("div", "sp-cols");

    // Left: a bare board, then modules
    const left = el("div", "sp-box");
    const sel = boardSelect();
    const go = el("button", "sp-go", "Start with this board ›");
    go.onclick = attempt(() => startFromBoard(sel.value));
    left.append(
      el("h3", "", "🧩 Build from modules"),
      el("p", "", "Choose your development board. You then add the modules yourself — buttons, sensors, relays, motors, displays — from PARTS, and connect the logic from NODES."),
      sel,
      go,
    );

    // Right: the products
    const right = el("div", "sp-box");
    const list = el("div", "sp-products");
    list.append(el("p", "", "Loading the ready-made boards…"));
    right.append(
      el("h3", "", "📦 Start from a ready-made board"),
      el("p", "", "A board with its parts already wired and a starter flow. Pick one to program it straight away; the PRODUCTS tab shows how to wire it."),
      list,
    );
    cols.append(left, right);

    const foot = el("div", "sp-foot");
    const keep = el("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: show() });
    box.onchange = () => localStorage.setItem(KEY, box.checked ? "1" : "0");
    keep.append(box, document.createTextNode("Show this when Microflow opens"));
    const stay = el("button", "", reason === "new" ? "Cancel" : "Continue with the flow on screen");
    stay.onclick = close;
    foot.append(keep, el("span", "sp-spacer"), stay);

    card.append(cols, foot);
    page.append(card);
    page.onclick = (e) => e.target === page && close();
    document.body.append(page);
    document.addEventListener("keydown", onKey);
    sel.focus();

    try {
      const products = await loadProducts();
      list.replaceChildren();
      if (!products.length) list.append(el("p", "", "No ready-made boards yet. An admin adds them from the PRODUCTS tab."));
      for (const p of products) {
        const b = el("button", "sp-product");
        const parts = (p.parts || [])
          .map((x) => `${(typeof partTypes === "object" && partTypes[x.type]?.icon) || ""} ${x.name}`.trim())
          .join(" · ");
        b.append(
          el("b", "", `${p.number ? `#${p.number} ` : ""}${p.title}`),
          el("span", "sp-board", boardLabel(p.board)),
          el("span", "sp-parts", parts),
        );
        if (p.description) b.title = p.description;
        b.onclick = attempt(async () => {
          if (!okToLeave()) return;
          dirty = false; // already asked
          close();
          await openProduct(p);
        });
        list.append(b);
      }
    } catch (e) {
      list.replaceChildren(el("p", "", `Couldn't load the ready-made boards: ${e.message}`));
    }
  }

  // The toolbar's New button opens the start page.
  $("newFlow").title = "Start a new flow: from a board and modules, or from a ready-made board";
  $("newFlow").onclick = () => open("new");

  // At start: after the intro has gone and the board list is in.
  const opened = new URLSearchParams(location.search).has("flow");
  if (opened || !show()) return;
  const t0 = Date.now();
  const wait = setInterval(() => {
    const ready = !document.getElementById("splash") && Array.isArray(boards) && boards.length;
    if (ready || Date.now() - t0 > 20000) {
      clearInterval(wait);
      if (ready) open("start");
    }
  }, 200);
})();
