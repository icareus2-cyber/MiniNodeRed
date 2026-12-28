// Examples tab (beside Node Library): board tests made for the selected board from
// its own pin list, and the shared example flows (examples/*.json).
// Board tests: Input test (ground a pin, the console shows it), Output test (a switch
// per pin over USB, measure with a voltmeter) and Analog test (the console shows the
// ADC value). Pins the USB serial port or the board itself uses are left out, and
// unless "boot and shared pins" is ticked, so are strapping pins (grounded at reset
// the board does not start), pins without a pull-up and pins shared with an LED or
// another part: on an ESP8266 that leaves D1, D2, D5, D6 and D7.
const BOARD_TEST_MAX = 32; // two nodes per pin, a flow has at most 64 nodes
let boardTestAll = false; // the "boot and shared pins" box
let boardTestOpen = null; // { test, nodes } while a board test is open unedited

// Why a pin is risky for a test ("" = safe).
function pinRisk(b, pin, use) {
  if (b.strapping?.[pin]) return `strapping pin: ${b.strapping[pin]}`;
  if (use === "in" && b.noPull.includes(pin)) return "no internal pull-up";
  return b.notes?.[pin] ? `shared with ${b.notes[pin]}` : "";
}

// The pins a test uses: { pins, left } (left = risky pins left out, with why).
function boardTestSet(b, use) {
  const all = boardTestPins(b, use);
  if (boardTestAll || use === "adc") return { pins: all, left: [] };
  const left = all
    .map((p) => ({ ...p, why: pinRisk(b, p.pin, use) }))
    .filter((p) => p.why);
  return { pins: all.filter((p) => !pinRisk(b, p.pin, use)), left };
}

// The board's usable pins for a test, with the name printed on the board.
function boardTestPins(b, use) {
  const silk = new Map();
  for (const entry of [...(b.look?.left || []), ...(b.look?.right || [])]) {
    const p = headerPin(entry);
    if (p.gpio !== null && !silk.has(p.gpio)) silk.set(p.gpio, p.label);
  }
  const reserved = boardReserved(b);
  const list = use === "adc" ? b.adc : b.gpio;
  return list
    .filter((pin) => !reserved.has(pin))
    .filter((pin) => !/UART|USB|flash|PSRAM/i.test(b.notes?.[pin] || ""))
    .filter((pin) => use !== "out" || !b.inputOnly.includes(pin))
    .map((pin) => {
      const name = silk.get(pin);
      const gpio = `GPIO ${pin}`;
      const printed = name && name !== String(pin) && name !== gpio;
      return { pin, name: printed ? `${name} (${gpio})` : gpio, short: printed ? name : gpio };
    });
}

// Pairs of nodes (source → sink) in two columns of pairs.
function testPairs(pins, make) {
  const nodes = [],
    edges = [];
  pins.forEach((p, i) => {
    const x = i % 2 ? 440 : 40,
      y = 40 + Math.floor(i / 2) * 80;
    const [from, to] = make(p, i);
    nodes.push({ ...from, x, y }, { ...to, x: x + 190, y });
    edges.push({ from: from.id, to: to.id });
  });
  return { nodes, edges };
}

const BOARD_TESTS = [
  {
    id: "input",
    title: "Input test · ground a pin",
    mode: "device",
    use: "in",
    how: "Upload over USB in Real board mode and open the console. Touch any pin to GND with a wire: the console prints the pin's name and 0, then 1 when you let go.",
    flow: (pins, b) =>
      testPairs(pins, (p, i) => [
        {
          id: `in${i}`,
          type: "gpio-watch",
          label: p.name,
          config: {
            pin: p.pin,
            // Pins without an internal pull-up float: they need a resistor to 3.3 V.
            pull: b.noPull.includes(p.pin) ? "none" : "pullup",
            debounce: 50,
            startup: "level",
          },
        },
        { id: `log${i}`, type: "debug", label: `${p.short} level`, config: { show: "payload" } },
      ]),
  },
  {
    id: "output",
    title: "Output test · switch a pin",
    mode: "emulate",
    use: "out",
    how: "Upload over USB in Real board + PC inputs mode, then press ▶ Start. Click a pin's switch ON or OFF on the screen and measure that pin against GND with a voltmeter: about 3.3 V when ON, 0 V when OFF.",
    flow: (pins) =>
      testPairs(pins, (p, i) => [
        { id: `sw${i}`, type: "test-switch", label: `${p.short} switch`, config: {} },
        { id: `out${i}`, type: "digital-write", label: p.name, config: { pin: p.pin } },
      ]),
  },
  {
    id: "analog",
    title: "Analog test · read the ADC",
    mode: "device",
    use: "adc",
    how: "Upload over USB in Real board mode and open the console. Connect an analog pin to a voltage between 0 and 3.3 V (a potentiometer, or GND and 3.3 V): the console prints its value every second.",
    flow: (pins) =>
      testPairs(pins, (p, i) => [
        {
          id: `adc${i}`,
          type: "analog-in",
          label: p.name,
          config: { pin: p.pin, interval: 1000, bits: "native" },
        },
        { id: `log${i}`, type: "debug", label: `${p.short} value`, config: { show: "payload" } },
      ]),
  },
];

// On a Linux board (Luckfox) the flow goes over SSH and runs there; it prints to the
// console through MQTT (Device mode), or to the board's own log page without one.
const LINUX_HOW = {
  input:
    "Press Upload (SSH to the board). Touch a pin to GND with a wire: the Debug value goes to the console when the board has an MQTT broker (Device mode), or see http://<board IP>:1880/mf/log. The Linux runtime sets no pull-up: wire 10 kΩ from the pin to 3.3 V.",
  output:
    "Press Upload (SSH to the board) with an MQTT broker set, then click a pin's switch on the screen and measure the pin against GND: about 3.3 V when ON, 0 V when OFF.",
  analog:
    "Press Upload (SSH to the board). Connect ADC 144 / 145 to 0–1.8 V only (a divider for 3.3 V signals): the value (0–1023) goes to the console through MQTT, or see http://<board IP>:1880/mf/log.",
};
const testHow = (test, b) => (b?.linux && LINUX_HOW[test.id]) || test.how;
// Opens a board test as a new, unsaved flow on the selected board. again: the board
// changed under an unedited board test, which is made again for the new board.
async function openBoardTest(test, again = false) {
  const b = selectedBoard();
  const { pins: all, left } = boardTestSet(b, test.use);
  if (!all.length)
    throw Error(`${shortBoard(b.id)} has no safe pins for this test: tick “Include boot and shared pins”.`);
  const pins = all.slice(0, BOARD_TEST_MAX);
  const made = {
    name: `${shortBoard(b.id)} · ${test.title}`,
    board: b.id,
    ...test.flow(pins, b),
  };
  const normalized = await api("validate", made);
  if (!again && dirty && !unchangedBoardTest() && !confirm("Replace current flow and discard unsaved changes?"))
    return;
  delete normalized.id;
  flow = normalized;
  currentTab = null;
  showFlowInUrl();
  $("flowName").value = flow.name;
  selected = null;
  selectedLink = null;
  pending = null;
  changed();
  boardTestOpen = { test, nodes: JSON.stringify(flow.nodes) };
  if (!again) await openedFlow();
  else {
    boardMatchSettled(); // made again for this board
    render();
    undoClear();
  }
  // Input and analog tests print over USB serial; the output test needs PC inputs.
  if ($("runtimeMode").value !== test.mode) {
    $("runtimeMode").value = test.mode;
    $("runtimeMode").dispatchEvent(new Event("change"));
  }
  if ($("buildProfile").value === "release") {
    $("buildProfile").value = "debug";
    $("buildProfile").dispatchEvent(new Event("change"));
  }
  const skipped = left.length
    ? ` Left out: ${left.map((p) => p.short).join(", ")} (boot or shared pins).`
    : "";
  toast(
    again
      ? `${test.title} made again for ${shortBoard(b.id)}: ${pins.length} pins.${skipped}`
      : all.length > pins.length
        ? `${test.title}: the first ${pins.length} of ${all.length} pins (a flow holds ${BOARD_TEST_MAX}). ${testHow(test, b)}`
        : `${testHow(test, b)}${skipped}`,
  );
}
// A board test still as it was opened (same flow, nodes not edited).
const unchangedBoardTest = () =>
  !!boardTestOpen && JSON.stringify(flow.nodes) === boardTestOpen.nodes;

let testsBoard = null; // the board the list (and an open board test) was made for
function renderBoardTests() {
  const box = $("boardTests");
  const b = selectedBoard();
  if (!box || !b) return;
  // The board changed under an unedited board test: make it for the new board.
  if (testsBoard && testsBoard !== b.id && unchangedBoardTest())
    openBoardTest(boardTestOpen.test, true).catch((e) => toast(e.message));
  if (testsBoard !== b.id && $("exampleFlows")?.childElementCount)
    renderExampleFlows().catch((e) => toast(e.message));
  testsBoard = b.id;
  box.replaceChildren(el("div", "group-label", `TESTS · ${shortBoard(b.id).toUpperCase()}`));
  for (const test of BOARD_TESTS) {
    const { pins, left } = boardTestSet(b, test.use);
    const item = el("button", "example-item");
    item.disabled = !pins.length;
    item.title =
      testHow(test, b) + (left.length ? `\nLeft out: ${left.map((p) => `${p.name} (${p.why})`).join("; ")}` : "");
    item.append(
      el("b", "", test.title),
      el(
        "span",
        "muted",
        pins.length
          ? `${pins.map((p) => p.short).join(", ")} · ${test.mode === "emulate" ? "Real board + PC inputs" : "Real board"}`
          : left.length
            ? "no safe pins: tick the box below"
            : "no usable pins on this board",
      ),
    );
    item.onclick = attempt(() => openBoardTest(test));
    box.append(item);
  }
  const all = el("label", "example-check");
  const tick = Object.assign(el("input"), { type: "checkbox", checked: boardTestAll });
  tick.onchange = () => {
    boardTestAll = tick.checked;
    boardTestOpen = null; // list again, without remaking an open test
    renderBoardTests();
  };
  all.title =
    "Strapping pins stop the board from starting if held at GND during reset; pins shared with an LED or a part, or without a pull-up, read or drive unexpectedly.";
  all.append(tick, " Include boot and shared pins");
  box.append(all);
}

// The example the project on screen was opened from, "#76A", before its name and in the
// browser tab. (A name like "Board A · Two Freenove ESP32-S3…" is cut before it tells.)
let exampleNumbers = null; // example → number
function exampleTagOf(doc, numbers) {
  const no = doc?.example && numbers?.get(doc.example);
  return no ? `#${no}${doc.side === 0 || doc.side === 1 ? "AB"[doc.side] : ""}` : "";
}
function showExampleTag() {
  const tag = exampleTagOf(flow, exampleNumbers);
  $("exampleTag").textContent = tag;
  $("exampleTag").hidden = !tag;
  $("exampleTag").title = tag ? `This project was opened from example ${tag}` : "";
  $("flowName").title = flow.name || "";
  document.title = `${tag ? tag + " " : ""}${flow.name} · Microflow`;
  if (flow.example && !exampleNumbers) {
    exampleNumbers = new Map(); // asked once
    Promise.all([api("examples"), loadProducts()])
      .then(([list, made]) => {
        for (const e of list) if (e.number) exampleNumbers.set(e.name, e.number);
        for (const p of made) if (p.number) exampleNumbers.set("products/" + p.name, p.number);
        showExampleTag();
      })
      .catch(() => (exampleNumbers = null));
  }
}
// Opens an example as a new project. A and B of one example belong together: with one of
// them on screen, the other opens as its partner, not as another copy.
// Examples whose last box becomes the board's own RGB LED, on a board that has one: that one
// needs no wire, and lights also With Simulate. to: a Debug box, or an LED on a pin.
// colours: the words of the C/C++ box `from` before it, as colours. Not so in the example
// itself, whose LED pin would then keep it from every board without that LED.
const EXAMPLE_LEDS = {
  "learn-02-switch-and-led": { to: "light" },
  "learn-03-blink": { to: "light" },
  "learn-04-decisions": { to: "result", from: "decide", colours: { open: "green", closed: "off" } },
  "learn-08-mqtt-remote": { to: "light" },
  "learn-11-logic": { to: "light" },
};
async function exampleLed(name) {
  const led = EXAMPLE_LEDS[name];
  const from = led && flow.nodes.find((x) => x.id === led.from),
    to = led && flow.nodes.find((x) => x.id === led.to);
  const board = periBoard();
  const pin = Object.keys(board?.notes || {}).map(Number).find((g) => /onboard RGB LED/.test(board.notes[g]));
  if (!to || (led.from && !from) || pin === undefined || pinsTaken().has(pin)) return;
  const before = isPinNode(to) ? pinNodeSignal(to)?.part.id : null;
  const { part } = addPart("rgbled", { name: to.label, pins: { pin } }, true);
  if (before) flow.parts = flow.parts.filter((p) => p.id !== before);
  to.type = "pin-out";
  to.config = Object.fromEntries(catalog["pin-out"].fields.map((f) => [f.key, f.default]));
  setPinSignal(to, { part, sig: partSignals(part, board).find((x) => x.dir === "out") });
  to.name = autoName(to);
  for (const [word, colour] of Object.entries(led.colours || {})) from.config.vars = from.config.vars.replace(`"${word}"`, `"${colour}"`);
  changed();
  render();
  await saveFlow();
}
// Examples that start with a part on the board: box: the Inject that stands for it (so that
// the example fits every board), which becomes the part, on an analog pin that is free here.
const EXAMPLE_PARTS = { "learn-05-map-range": { box: "knob", part: "potentiometer", every: 200, bits: "8" } };
async function examplePart(name) {
  const want = EXAMPLE_PARTS[name];
  const n = want && flow.nodes.find((x) => x.id === want.box);
  if (!n || !periBoard()) return;
  const before = flow.parts;
  const { part, short } = addPart(want.part, { name: n.label }, true);
  if (short.length) return void (before ? (flow.parts = before) : delete flow.parts);
  n.type = "pin-in";
  n.config = Object.fromEntries(catalog["pin-in"].fields.map((f) => [f.key, f.default]));
  setPinSignal(n, { part, sig: partSignals(part, periBoard()).find((x) => x.dir === "in") });
  n.config.interval = want.every;
  if (want.bits) n.config.bits = want.bits;
  n.name = autoName(n);
  changed();
  render();
  await saveFlow();
}
// A saved copy of an example stays as it was, also when the example itself was improved
// since; F5 and Upload then go on with the old one. Boxes that the example has now and the
// copy lacks tell it: Microflow asks, once for each copy and version ("Keep").
const exampleLacks = (doc, example) => {
  const have = new Set(doc.nodes.map((n) => n.id));
  return example.nodes.filter((n) => !have.has(n.id));
};
async function exampleNewer() {
  const { id, example: name } = flow;
  if (!id || !name || flow.side !== undefined || flow.partner) return;
  const now = await api("examples/" + encodeURIComponent(name)).catch(() => null);
  if (!now || now.flow.chips?.length || flow.id !== id) return;
  const lacks = exampleLacks(flow, now.flow);
  // “Lesson 11 · Logic” is Lesson 5 now: an old number on screen would name another lesson.
  const lesson = (s) => /^Lesson \d+/.exec(s || "")?.[0];
  const moved = lesson(flow.name) && lesson(now.flow.name) !== lesson(flow.name);
  if (!lacks.length && !moved) return;
  const key = "mf.exampleKept." + id,
    version = lacks.map((n) => n.id).join() + (moved ? now.flow.name : "");
  try {
    if (localStorage.getItem(key) === version) return;
  } catch {}
  choose(`There is a newer “${now.flow.name}”`, [[`This is your older saved copy, “${flow.name}”.`, moved && "The lessons have new numbers.", lacks.length && `It lacks: ${lacks.map((n) => n.label || n.type).join(", ")}.`].filter(Boolean).join(" "), "The new one opens as a copy of its own; this one stays among your saved flows. For the board: ↥ Upload again."], [
    { label: "Open the new version", primary: true, run: attempt(() => openExample({ name, title: now.flow.name })) },
    {
      label: "Keep this one",
      run: () => {
        try {
          localStorage.setItem(key, version);
        } catch {}
      },
    },
  ]);
}
// On a board with a screen of its own, the example shows its value there as well.
const EXAMPLE_SCREENS = { "learn-05-map-range": { from: "knob", label: "Knob: " } };
async function exampleScreen(name) {
  const want = EXAMPLE_SCREENS[name];
  const from = want && flow.nodes.find((x) => x.id === want.from);
  if (!from || !periBoard()?.features?.includes("display") || flow.nodes.some((x) => x.type === "display")) return;
  const n = { id: newNodeId(), type: "display", label: "Screen", x: from.x + 195, y: from.y + 110, config: Object.fromEntries(catalog.display.fields.map((f) => [f.key, f.default])) };
  Object.assign(n.config, { row: 0, size: "2", label: want.label });
  n.name = autoName(n);
  flow.nodes.push(n);
  flow.edges.push({ from: from.id, to: n.id });
  changed();
  render();
  await saveFlow();
}
async function openExample(e) {
  if (dirty && !confirm("Discard unsaved changes?")) return;
  dirty = false;
  if (e.side !== undefined && flow.example === e.name && flow.side !== e.side) {
    const partner = await pairPartner(); // pair.js
    if (partner) {
      await loadFlow(partner.id);
      return toast(`Opened #${e.no}, the partner of #${e.number}${"AB"[1 - e.side]}. 🧪 Test board runs them side by side.`);
    }
  }
  const saved = await api("examples/" + encodeURIComponent(e.name), {});
  if (e.side !== undefined) return void (await loadFlow(await splitSaved({ ...saved, example: e.name }, true, e.side), "example"));
  await api("flows", { ...saved, example: e.name }); // the board can then tell which one it runs (lib/progfw.js)
  await loadFlow(saved.id, "example");
  await exampleLed(e.name);
  await examplePart(e.name);
  await exampleScreen(e.name);
  toast(`Added ${e.number ? `#${e.number} ` : ""}"${e.title}" to Saved flows.${boardNote ? ` ${boardNote}` : ""}`);
}

// The examples follow the board selected in the Device panel; those for other boards
// (or that do not fit this one) are folded away under a button.
let exampleOthers = false;
async function renderExampleFlows() {
  const box = $("exampleFlows");
  const board = selectedBoard()?.id || "";
  const list = exampleEntries(await api("examples?board=" + encodeURIComponent(board)), board, boards);
  box.replaceChildren(el("div", "group-label", `EXAMPLE FLOWS · ${shortBoard(board).toUpperCase()}`));
  // The ones that run on the selected board first (by number); the others open on a board they fit.
  list.sort((a, b) => !!a.problem - !!b.problem || (a.number ?? 1e9) - (b.number ?? 1e9) || (a.side || 0) - (b.side || 0));
  const others = list.filter((e) => e.problem).length;
  if (others === list.length) box.append(el("p", "muted", "No examples for this board yet."));
  let folded = false;
  for (const e of list) {
    if (e.problem && !folded) {
      folded = true;
      const more = el(
        "button",
        "example-more",
        `${exampleOthers ? "▾ Hide" : "▸ Show"} ${others} example${others > 1 ? "s" : ""} that need another board`,
      );
      more.title = "Examples written for another board, or using pins or parts this board lacks (point at one to see why): they open on a board they fit.";
      more.onclick = () => {
        exampleOthers = !exampleOthers;
        renderExampleFlows().catch((err) => toast(err.message));
      };
      box.append(more);
    }
    if (e.problem && !exampleOthers) continue;
    const item = el("button", `example-item${e.problem ? " other-board" : ""}`);
    item.title = `${exampleNo(e)}${e.problem ? `${e.problem}\n\n` : ""}${e.description}`;
    item.append(
      exampleTitle(e),
      el(
        "span",
        "muted",
        e.problem
          ? "not for this board: opens on one it fits"
          : e.tests
            ? `${e.tests} test${e.tests > 1 ? "s" : ""}`
            : "example",
      ),
    );
    item.onclick = attempt(() => openExample(e));
    box.append(item);
  }
}
// Every example has a fixed number (examples/numbers.json), shown in green before its
// title, so it can be named in a word: "example #17".
const exampleNo = (e) => (e.number ? `Example #${e.no || e.number}\n` : "");
function exampleTitle(e) {
  const b = el("b", "");
  if (e.number) b.append(el("span", "example-no", `#${e.no || e.number}`), " ");
  b.append(e.title);
  return b;
}

// ── Peripheral examples: board designs (examples/parts/*.json), only parts ──
let partExamples = null; // from /api/part-examples, loaded once
async function renderPartExamples() {
  const box = $("partExamples");
  partExamples ||= await api("part-examples");
  box.replaceChildren(el("div", "group-label", "BOARD DESIGNS"));
  for (const e of partExamples) {
    const item = el("button", "example-item");
    item.title = exampleNo(e) + e.description;
    item.append(
      exampleTitle(e),
      el(
        "span",
        "muted",
        e.parts.map((p) => `${partTypes[p.type]?.icon || ""} ${p.name}`.trim()).join(" · "),
      ),
    );
    item.onclick = attempt(() => addDesign(e));
    box.append(item);
  }
}
// Puts a design on the board as a new project: what was there, parts and program, goes
// (it would not belong to this board). One undo step brings it back; a saved project
// stays as it was saved, as this is another one.
// Each takes its pin when that pin is free and suits the board, else a free one.
function addDesign(e) {
  const old = flow.nodes.length || flow.parts?.length || flow.words;
  remember(`open ${e.title}`);
  const project = ["id", "name", "example", "side", "product", "partner"];
  undoStack.at(-1).project = Object.fromEntries(project.map((k) => [k, flow[k]])); // Undo: that project again
  Object.assign(flow, { name: e.title, nodes: [], edges: [], parts: [] });
  for (const k of ["id", "words", "uses", "watchdog", "phone", "places", "tabs", "example", "side", "product", "partner"]) delete flow[k];
  currentTab = null;
  selected = selectedLink = pending = null;
  updateTestsButton();
  $("flowName").value = flow.name;
  showFlowInUrl();
  showExampleTag();
  const board = periBoard();
  const moved = [],
    short = [];
  let added = 0;
  for (const want of e.parts) {
    const r = addPart(want.type, want, true);
    if (!r) continue;
    added++;
    const now = partPins(r.part);
    if (now.some((x) => want.pins?.[x.key] !== undefined && want.pins[x.key] !== x.pin))
      moved.push(`${r.part.name} → ${now.map((x) => shortPin(board, x.pin, x.use)).join(" / ")}`);
    short.push(...r.short.map((s) => `${r.part.name} (${s})`));
  }
  selectedPart = null;
  changed();
  render();
  autoBoxes(); // the program's boxes for these parts
  $("properties").replaceChildren(el("p", "muted", "Select a node to edit."));
  panel(false); // (it showed a node or part that is gone)
  toast(
    `“${e.title}”: ${added} part${added === 1 ? "" : "s"} on the board.` +
      (old ? " What was there is cleared, the program too; Undo brings it back." : "") +
      (moved.length ? ` On other pins (taken or not on this board): ${moved.join(", ")}.` : "") +
      (short.length ? ` No free pin for ${short.join(", ")}: choose one in Properties.` : "") +
      " Next: ⚙ Gen code.",
  );
}

// The Examples tab lists the examples of one pane: Peripheral devices (board
// designs, board tests) or CPU program (example flows). It follows the pane you
// work in, as the library does, or the switch at its top.
let examplesSide = "program";
function showExamplesSide(side) {
  examplesSide = side;
  for (const b of document.querySelectorAll(".example-side"))
    b.setAttribute("aria-selected", String(b.dataset.side === side));
  $("periExamples").hidden = side !== "peripheral";
  $("progExamples").hidden = side !== "program";
  if ($("examplesPane").hidden) return;
  if (side === "peripheral") {
    renderBoardTests();
    if (!$("partExamples").childElementCount)
      renderPartExamples().catch((e) => toast(e.message));
  } else {
    if (!$("exampleFlows").childElementCount) renderExampleFlows().catch((e) => toast(e.message));
    renderProducts().catch((e) => toast(e.message)); // complete circuits, below them (products.js)
  }
}
for (const b of document.querySelectorAll(".example-side"))
  b.onclick = () => showExamplesSide(b.dataset.side);

// The tabs at the top of the left column.
function showPaletteTab(name) {
  if (name === "library" && !nodesTab()) name = "parts"; // app.js: boxes come from the board
  for (const t of document.querySelectorAll(".palette-tab"))
    t.setAttribute("aria-selected", String(t.dataset.tab === name));
  $("libraryPane").hidden = name !== "library";
  $("examplesPane").hidden = name !== "examples";
  $("partsPane").hidden = name !== "parts";
  if (name === "parts" && typeof buildPartPalette === "function") buildPartPalette();
  if (name === "examples") showExamplesSide(examplesSide);
  if (typeof filterTab === "function") filterTab(); // palettesearch.js: the search follows the tab
}
for (const t of document.querySelectorAll(".palette-tab"))
  t.onclick = () => showPaletteTab(t.dataset.tab);
$("board").addEventListener("change", renderBoardTests);
