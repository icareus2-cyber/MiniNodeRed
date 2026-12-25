// Products: start from a complete circuit (examples/products/*.json): a board with its
// parts already wired, e.g. an ESP8266 NodeMCU with a relay module, and a starter flow.
// - PRODUCTS tab (left palette): a click opens the product's starter flow as a new flow.
// - Device panel: Product replaces Board. A product sets its board and adds its parts
//   to the board on screen (those it lacks); a bare board is a product without parts.
//   The board itself is behind "Change board" (the same choice, for other variants).
// The flow remembers its product (flow.product; in a multi-chip project chip.product),
// as long as its board is the product's board.
let products = null; // from /api/products, loaded once
let productsAllChips = false; // PRODUCTS tab: every card, not only the chosen chip's

const loadProducts = async () => (products ||= await api("products"));
const productBoard = (p) => p.board;
// Where this chip's product is kept: the chip of a multi-chip project, else the flow.
const productHolder = () =>
  flow.chips?.length ? flow.chips.find((c) => c.id === currentChipId()) || {} : flow;
const boardLabel = (id) => boards.find((b) => b.id === id)?.label || id;

// Saving, changing and deleting products: an admin, or this PC before any account
// (the server checks it too: /api/products in server.js).
const productAdmin = () =>
  !!(accountMe?.user?.admin || (accountMe && !accountMe.user && accountMe.open && !accountMe.guest));

// ── PRODUCTS tab ────────────────────────────────────────────────
async function renderProducts() {
  const box = $("productList");
  const list = await loadProducts();
  const admin = productAdmin();
  box.replaceChildren();
  if (admin) {
    const add = el("button", "product-save", "＋ Save this flow as a product");
    add.title =
      "Admin: keep the board on screen, its parts and this flow as a product in the database, for everyone to start from";
    add.onclick = attempt(() => editProduct(null));
    box.append(add);
  }
  box.append(el("div", "group-label", "PRODUCTS"));
  if (!list.length) box.append(el("p", "muted", "No products yet."));
  // Only the cards for the chip chosen in the Device panel (ESP8266, ESP32-S3 …),
  // unless "All chips" is ticked.
  const chipOf = (id) => {
    const b = boards.find((x) => x.id === id);
    return typeof boardChipOf === "function" ? boardChipOf(b) || b?.family || id : b?.family || id;
  };
  const chip = chipOf($("board").value);
  const shown = productsAllChips ? list : list.filter((p) => chipOf(productBoard(p)) === chip);
  if (list.length) {
    const filter = el("label", "product-filter");
    const all = Object.assign(el("input"), { type: "checkbox", checked: productsAllChips });
    all.onchange = attempt(async () => {
      productsAllChips = all.checked;
      await renderProducts();
    });
    filter.append(
      all,
      ` All chips (${productsAllChips ? `${list.length} cards` : `showing ${shown.length} for ${chip}`})`,
    );
    box.append(filter);
    if (!shown.length)
      box.append(el("p", "muted", `No ready-made cards for ${chip} yet. Tick All chips to see the others, or change the board in the Device panel.`));
  }
  for (const p of shown) {
    const card = el("div", "product-card");
    const open = el("button", "example-item");
    open.title = `${exampleNo(p)}${p.description}`;
    open.append(
      exampleTitle(p),
      el("span", "product-board", boardLabel(productBoard(p))),
      el(
        "span",
        "muted",
        p.parts.map((x) => `${partTypes[x.type]?.icon || ""} ${x.name}`.trim()).join(" · "),
      ),
    );
    open.onclick = attempt(() => openProduct(p));
    const wiring = el("details", "product-wiring");
    wiring.append(el("summary", "", "Wiring"));
    const steps = el("ol");
    for (const w of p.wiring) steps.append(el("li", "", w));
    wiring.append(steps);
    if (p.safety) wiring.append(el("p", "product-safety", `⚠ ${p.safety}`));
    card.append(open, wiring);
    if (admin) {
      const tools = el("div", "product-tools");
      if (p.ownerName) tools.append(el("span", "muted", `by ${p.ownerName}`));
      const edit = el("button", "", "✎ Edit");
      edit.title = "Change its title, description, wiring or safety note, or replace its circuit with the flow on screen";
      edit.onclick = attempt(() => editProduct(p));
      const del = el("button", "danger", "Delete");
      del.title = "Delete this product from the database (flows made from it stay)";
      del.onclick = attempt(() => deleteProduct(p));
      tools.append(edit, del);
      card.append(tools);
    }
    box.append(card);
  }
}

// After a product was saved or deleted: the tab, and the Device panel's list.
async function productsChanged() {
  products = null;
  await loadProducts();
  if (!$("productsPane").hidden) await renderProducts();
  syncProduct();
}

// The flow on screen as a product's starter flow: one chip, with its board.
function flowForProduct() {
  if (flow.chips?.length > 1)
    throw Error("A product is one board: open a flow with one chip (this project has several).");
  const f = structuredClone(flow);
  f.board = $("board").value;
  f.mqtt = $("mqttOn").checked ? undefined : false;
  if (!chipParts().length)
    throw Error("A product is a board with its parts: add them in Peripheral devices (PARTS tab) first.");
  return f;
}
// A first draft of the wiring: each part's pins on the board.
function wiringDraft() {
  const board = periBoard();
  return chipParts()
    .map((p) => {
      const pins = partPins(p);
      // One pin: "Relay 1 → D1"; several: "OLED: SDA → D2, SCL → D1".
      return pins.length === 1
        ? `${p.name} → ${shortPin(board, pins[0].pin, pins[0].use)}`
        : `${p.name}: ${pins.map((x) => `${x.label} → ${shortPin(board, x.pin, x.use)}`).join(", ")}`;
    })
    .join("\n");
}

// The Save / Edit window. p = null: a new product from the flow on screen.
function editProduct(p) {
  const fresh = !p;
  const draft = fresh ? flowForProduct() : null; // checks the flow before the window opens
  const form = el("form", "product-form");
  const field = (label, input, hint) => {
    const l = el("label", "", label);
    l.append(input);
    if (hint) l.append(el("small", "muted", hint));
    form.append(l);
    return input;
  };
  const input = (value, max) => Object.assign(el("input"), { value, maxLength: max, required: true });
  const area = (value, rows, max) => Object.assign(el("textarea"), { value, rows, maxLength: max });
  const title = field("Title", input(fresh ? flow.name || "" : p.title, 80));
  const description = field(
    "Description",
    area(fresh ? "" : p.description, 4, 1500),
    "What it is and how to use it (shown when pointing at the product).",
  );
  const wiring = field(
    "Wiring",
    area(fresh ? wiringDraft() : p.wiring.join("\n"), 6, 6000),
    "One step per line, e.g. D1 (GPIO 5) → IN1.",
  );
  const safety = field("Safety note", area(fresh ? "" : p.safety, 2, 600), "Optional, e.g. for mains voltage.");
  let replace = null;
  if (!fresh) {
    const l = el("label", "product-replace");
    replace = Object.assign(el("input"), { type: "checkbox" });
    l.append(replace, " Replace its board, parts and flow with the flow on screen");
    form.append(l);
  }
  const save = el("button", "primary", fresh ? "Save product" : "Save changes");
  save.type = "submit";
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = () => $("modal").close();
  const row = el("div", "product-form-buttons");
  row.append(save, cancel);
  form.append(row);
  form.onsubmit = (e) => {
    e.preventDefault();
    attempt(async () => {
      const body = {
        title: title.value,
        description: description.value,
        wiring: wiring.value,
        safety: safety.value,
      };
      if (fresh) body.flow = draft;
      else if (replace.checked) body.flow = flowForProduct();
      const saved = fresh
        ? await api("products", body)
        : await api("products/" + encodeURIComponent(p.name), body, "PUT");
      $("modal").close();
      // The flow on screen is now that product (when it was made from it).
      if (body.flow && productBoard(saved) === $("board").value) {
        productHolder().product = saved.name;
        changed();
      }
      await productsChanged();
      toast(fresh ? `Saved “${saved.title}” as a product: everyone can start from it in PRODUCTS.` : `Saved “${saved.title}”.`);
    })();
  };
  modal(fresh ? "Save this flow as a product" : `Edit product · ${p.title}`, form);
  title.focus();
}

async function deleteProduct(p) {
  if (!confirm(`Delete the product “${p.title}”? Flows made from it stay as they are.`)) return;
  await api("products/" + encodeURIComponent(p.name), undefined, "DELETE");
  await productsChanged();
  toast(`Deleted the product “${p.title}”.`);
}

// Opens the product's starter flow as a new flow (saved, or kept in this browser for
// a guest), on the product's board.
async function openProduct(p) {
  if (dirty && !confirm("Discard unsaved changes?")) return;
  dirty = false;
  const saved = await api("products/" + encodeURIComponent(p.name), {});
  if (p.number) await api("flows", { ...saved, example: "products/" + p.name }); // its number shows (examples.js)
  await loadFlow(saved.id, "example");
  toast(
    `Opened ${p.number ? `#${p.number} ` : ""}“${p.title}”. Wire it as shown under Wiring (PRODUCTS tab), then upload it over USB.${boardNote ? ` ${boardNote}` : ""}`,
  );
}

// ── Device panel: Product in place of Board ─────────────────────
// Options: the products (p:<name>), then every bare board (b:<board id>).
let productChoiceKey = "";
function fillProductChoice() {
  const box = $("product");
  // Rebuilt when a product is saved, renamed or deleted (not on every board change).
  const key = JSON.stringify([products?.map((p) => [p.name, p.title, p.number]), boards.length]);
  if (key === productChoiceKey) return;
  productChoiceKey = key;
  const group = (label, items) => {
    const g = el("optgroup");
    g.label = label;
    g.append(...items);
    return g;
  };
  const option = (value, text) => Object.assign(el("option", "", text), { value });
  box.replaceChildren(
    ...(products?.length
      ? [group("Products · a board with its parts", products.map((p) => option(`p:${p.name}`, `${p.number ? `#${p.number} ` : ""}${p.title}`)))]
      : []),
    group("Boards", boards.map((b) => option(`b:${b.id}`, b.label))),
  );
}

// Shows what the chip on screen is built on: its product when the board is still the
// product's, else the bare board (a product whose board was changed is forgotten).
function syncProduct() {
  if (!$("product") || !boards.length) return;
  fillProductChoice();
  const board = $("board").value;
  const holder = productHolder();
  const found = products?.find((x) => x.name === holder.product);
  const p = found && productBoard(found) === board ? found : null;
  if (holder.product && products && !p) delete holder.product;
  $("product").value = p ? `p:${p.name}` : `b:${board}`;
  $("boardSummary").textContent = boardLabel(board);
  $("boardChoice").hidden = !p; // a bare board is chosen in Product itself
  if (!p) $("boardChoice").open = false;
}

// Switches the board through the Board list's own handler (it asks to save first,
// and puts the old board back when that is cancelled). True when the board is now id.
async function switchBoard(id) {
  if ($("board").value === id) return true;
  $("board").value = id;
  await $("board").onchange();
  return $("board").value === id;
}

$("product").onchange = attempt(async () => {
  const [kind, name] = [$("product").value.slice(0, 1), $("product").value.slice(2)];
  const holder = productHolder();
  if (kind === "b") {
    if (await switchBoard(name)) {
      if (holder.product) changed();
      delete holder.product;
    }
    return syncProduct();
  }
  const p = (await loadProducts()).find((x) => x.name === name);
  if (!p || !(await switchBoard(productBoard(p)))) return syncProduct();
  // The parts the board on screen lacks (same type on the same pin counts as there).
  const has = (want) =>
    chipParts().some((x) => x.type === want.type && JSON.stringify(x.pins) === JSON.stringify(want.pins));
  const missing = p.parts.filter((x) => !has(x));
  // The parts are one undo step (examples.js). The product, like the board, is the
  // Device panel's: Undo takes the parts back and leaves both.
  if (missing.length) addDesign({ title: p.title, parts: missing });
  else toast(`“${p.title}”: the board already has its parts.`);
  productHolder().product = p.name;
  changed();
  syncProduct();
});

// The board can change elsewhere too (a flow opened, a chip switched, Change board).
$("board").addEventListener("change", syncProduct);
// The PRODUCTS tab follows the board: its chip's cards only.
$("board").addEventListener("change", () => {
  if (!$("productsPane").hidden) renderProducts().catch(() => {});
});
loadProducts()
  .then(syncProduct)
  .catch(() => {}); // no products: the Product list offers the bare boards
