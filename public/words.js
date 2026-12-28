// ── The project in words: one document an AI can write the program from ─────────
// Left pane: the wiring, drawn. Right pane, 📄 In words: what it should do, written as
// you would tell a person (flow.words, saved with the project). Together they are one
// document: board, wiring table, what it should do, and the program there is so far.
//  • ✦ Make the program: the ✦ AI window writes it (your own AI key), tests and repairs.
//  • ⧉ Copy: for any AI you already use (Claude, ChatGPT …). For a Microflow program the
//    copy also says how its answer must look, and 📥 Paste puts that on the canvas;
//    or the AI writes a plain Arduino / PlatformIO program from the same document.
const WORDS_MAX = 8000;
const cell = (t) => String(t ?? "").replace(/\s*\n\s*/g, " ").replace(/\|/g, "/").trim();
// d: { name, board, facts: [text], wiring: [{ part, kind, pin, gpio, dir, settings }],
// words, program: [text], code: [{ name, text }] }
function wordsDocument(d) {
  const out = [`# ${cell(d.name) || "Project"}`, "", "## Board", "", cell(d.board), ...d.facts.map((f) => `- ${f}`), "", "## Wiring", ""];
  if (d.wiring.length) {
    out.push("| Part | What it is | Its pin | Board pin | Direction | Settings |", "| --- | --- | --- | --- | --- | --- |");
    for (const w of d.wiring) out.push(`| ${[w.part, w.kind, w.pin, w.gpio, w.dir, w.settings].map(cell).join(" | ")} |`);
    out.push("", "GND and power of every part are connected too.");
  } else out.push("No parts yet.");
  out.push("", "## What it should do", "", d.words.trim() || "(not written yet)");
  if (d.program.length) out.push("", "## The program so far", "", ...d.program.map((l) => `- ${l}`));
  for (const c of d.code) out.push("", `Code of ${c.name}:`, "", "```cpp", c.text, "```");
  return out.join("\n") + "\n";
}
const WORDS_ASK = {
  microflow: "Microflow program (paste the answer back here)",
  arduino: "Arduino program (.ino)",
  platformio: "PlatformIO project",
};
// What goes in front of the document for an AI outside Microflow.
function wordsRequest(target, update = false) {
  const same = "Use exactly the pins and settings of the wiring table. If something in the description is unclear or cannot work with this wiring, say so first. Answer in the language of the description.";
  if (target === "arduino") return `Write the complete Arduino program (one .ino file) for the project described below, ready to compile. Name the libraries it needs. No delay() that blocks the program. ${same}`;
  if (target === "platformio") return `Write the complete PlatformIO project (platformio.ini and src/main.cpp) for the project described below, ready to build and upload. No delay() that blocks the program. ${same}`;
  return update
    ? `Update the Microflow program of the project described below: change and add what the description and the wiring ask for now, and keep the rest. ${same}`
    : `Make the Microflow program for the project described below. ${same}`;
}
// The flow in an AI's answer: the JSON object itself, or { flow: … }, with text around it.
function wordsAnswer(text) {
  const tries = [...String(text).matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  tries.push(String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1));
  for (const t of tries) {
    try {
      const j = JSON.parse(t);
      const found = j?.flow || j;
      if (Array.isArray(found?.nodes)) return found;
    } catch {}
  }
  return null;
}
if (typeof module !== "undefined") module.exports = { wordsDocument, wordsRequest, wordsAnswer };
else
  (() => {
    if (PANE) return; // a window of 🧪 Test board shows no design
    let open = false;
    // ── The document of the project on screen ──
    const wiring = () => {
      const board = periBoard();
      const gpio = (x) => periPinName(board, x.pin, x.use);
      const rows = chipParts().flatMap((p) => {
        const def = partDef(p);
        const how = def.fields
          .filter((f) => partWhen(p.config, f.when, def.fields))
          .map((f) => `${f.label}: ${f.options?.[p.config[f.key] ?? f.default] ?? p.config[f.key] ?? f.default}`)
          .join("; ");
        return partPins(p).map((x, k) => ({
          part: p.name,
          kind: def.label,
          pin: x.label || x.key,
          gpio: gpio(x),
          dir: x.shared ? "bus" : pinRole(x.use) === "input" ? "board reads it" : "board drives it",
          settings: k ? "" : how,
          note: k ? "" : def.help || "",
        }));
      });
      if (linkOnBoard())
        for (const x of linkPins()) rows.push({ part: "Another board", kind: "A second board, over I2C", pin: x.label.replace(" pin", ""), gpio: gpio(x), dir: "bus", settings: "", note: x.key === "sda" ? "SDA to SDA, SCL to SCL and GND to GND of the other board." : "" });
      if (terminalOnBoard())
        rows.push({ part: "Terminal", kind: "Terminal on the PC", pin: "USB", gpio: "USB serial (115200)", dir: "both ways", settings: useNodes(TERMINAL).filter((n) => n.type === "terminal").map(summary).join("; "), note: "On the PC, over the USB cable: no wires." });
      for (const n of chipFlow().nodes.filter(partNode))
        for (const [k, x] of nodePins(n).entries())
          rows.push({ part: n.label, kind: catalog[n.type].label, pin: x.label || x.key, gpio: gpio(x), dir: pinRole(x.use) === "input" ? "board reads it" : "board drives it", settings: k ? "" : summary(n), note: "" });
      const own = phoneOnBoard() ? phoneLogicNodes().pwa : null;
      if (phoneOnBoard())
        rows.push({ part: "Phone", kind: "Phone with a web page (PWA)", pin: "no wire", gpio: "WiFi", dir: "both ways", settings: `switches: ${phoneOutputs().map((x) => x.part.name).join(", ") || "none yet"}`, note: "Over WiFi: no wires." });
      for (const n of chipFlow().nodes.filter((x) => nodeIsPart(x) && x !== own && !partNode(x) && !chipUseOf(x)))
        rows.push(
          isPhoneNode(n)
            ? { part: n.label, kind: catalog[n.type].label, pin: "no wire", gpio: n.type === "pwa" ? "WiFi" : "Bluetooth", dir: "both ways", settings: summary(n), note: "Through the air: no wires." }
            : isCamera(n)
            ? { part: n.label, kind: `Camera, ${summary(n)}`, pin: "flat cable", gpio: "camera connector", dir: "board reads it", settings: "", note: "Its flat cable goes into the board's camera connector: no wires." }
            : { part: n.label, kind: catalog[n.type].label, pin: "USB", gpio: "USB serial (115200)", dir: "typed on the PC", settings: summary(n), note: "On the PC, over the USB cable: no wires." },
        );
      return rows;
    };
    function documentNow() {
      const board = periBoard();
      const camera = chipFlow().nodes.some(isCamera) && board?.camera;
      const facts = [
        board?.fqbn && `Arduino board: ${board.fqbn}`,
        board?.display && `Built-in screen: ${board.display.driver || ""} ${board.display.width} × ${board.display.height}, pins ${JSON.stringify(board.display.pins).replace(/[{}"]/g, "")}`,
        usesNow().some((u) => !u.part) && `Uses, inside the chip: ${usesNow().filter((u) => !u.part).map((u) => u.label + (u.id === "mqtt" && $("brokerUrl").value.trim() ? ` (broker ${$("brokerUrl").value.trim().replace(/\/\/[^/@]*@/, "//")})` : "")).join(", ")}`,
        flow.watchdog && `Watchdog: the board restarts itself when the program hangs for ${flow.watchdog} s`,
        camera && `Camera connector pins: ${Object.entries(camera).filter(([, v]) => Number.isInteger(v)).map(([k, v]) => `${k} ${v}`).join(", ")}`,
      ].filter(Boolean);
      const nodes = chipFlow().nodes;
      const name = (id) => nodes.find((n) => n.id === id)?.name;
      const program = nodes.map((n) => {
        const to = flow.edges.filter((e) => e.from === n.id).map((e) => name(e.to)).filter(Boolean);
        return cell(`${n.name}: ${n.label} (${catalog[n.type]?.label || n.type}${summary(n) && n.type !== "arduino" ? ", " + summary(n) : ""})${to.length ? ` → ${to.join(", ")}` : ""}. ${nodeSays(n)}`).trim();
      });
      const code = nodes
        .filter((n) => n.type === "arduino" && !codeUntouched(n))
        .map((n) => ({
          name: n.name,
          text: catalog.arduino.fields
            .filter((f) => String(n.config[f.key] || "").trim())
            .map((f) => `// ${f.label.split(" · ")[0]}\n${n.config[f.key].trim()}`)
            .join("\n\n"),
        }));
      return wordsDocument({ name: $("flowName").value || flow.name, board: board?.label || $("board").value, facts, wiring: wiring(), words: flow.words || "", program, code });
    }
    // ── 🖨 Wiring diagram: the left pane on paper, to solder by ──
    // The board as it is drawn now, and a table with every connection.
    function wiringSheet() {
      const rows = wiring();
      if (!rows.length) return toast("No parts on the board yet: add them from PARTS, on the left.");
      const win = window.open("", "_blank", "popup,width=1000,height=900");
      if (!win) return toast("The browser blocked the new window: allow pop-ups for this page.");
      const doc = win.document;
      const title = `${$("flowName").value || flow.name || "Project"} · wiring diagram`;
      doc.title = title;
      // The styles as text: there at once, also when the web fonts cannot be reached.
      const css = doc.createElement("style");
      css.textContent = [...document.styleSheets]
        .filter((x) => x.href && new URL(x.href).origin === location.origin)
        .flatMap((x) => [...x.cssRules].filter((r) => r.type !== CSSRule.IMPORT_RULE).map((r) => r.cssText))
        .join("\n");
      doc.head.append(css);
      doc.body.className = "wiring-sheet";
      const print = el("button", "primary", "🖨 Print or save as PDF");
      print.onclick = () => win.print();
      const top = el("div", "wiring-top");
      top.append(el("h1", "", title), print);
      const stage = peri.stage.cloneNode(true); // positions and wires as on screen
      stage.removeAttribute("id");
      for (const x of stage.querySelectorAll(".peri-hint")) x.remove();
      for (const x of stage.querySelectorAll(".selected")) x.classList.remove("selected");
      // Cut to the drawing, and made to fit the paper's width.
      const boxes = [...peri.stage.querySelectorAll(".peri-part, .cpu-block")];
      const left = Math.min(...boxes.map((b) => b.offsetLeft)) - 16;
      const upper = Math.min(...boxes.map((b) => b.offsetTop)) - 12;
      const w = Math.max(...boxes.map((b) => b.offsetLeft + b.offsetWidth)) + 16 - left;
      const h = Math.max(...boxes.map((b) => b.offsetTop + b.offsetHeight)) + 16 - upper;
      const scale = Math.min(1, 700 / w);
      const frame = el("div", "wiring-frame");
      frame.style.cssText = `width:${w * scale}px;height:${h * scale}px`;
      stage.style.transformOrigin = "0 0";
      stage.style.transform = `scale(${scale}) translate(${-left}px, ${-upper}px)`;
      frame.append(stage);
      const table = el("table");
      const line = (tag, cells) => {
        const tr = el("tr");
        tr.append(...cells.map((t) => el(tag, "", t)));
        return tr;
      };
      table.append(line("th", ["✓", "Part", "Its pin", "Board pin", "How it is connected"]), ...rows.map((r) => line("td", ["☐", r.part, r.pin, r.gpio, r.note || ""])));
      doc.body.replaceChildren(
        top,
        el("p", "", periBoard()?.label || ""),
        frame,
        table,
        el("p", "", "The drawing shows the signal wires. Connect the GND of every part to the GND of the board as well, and its power to the voltage it needs. Motors, servos and relays get a supply of their own, with its GND joined to the board's."),
      );
    }
    const sheet = el("button", "", "🖨 Wiring diagram");
    sheet.id = "wiringSheet";
    sheet.title = "The board on a page of its own, with a table of every connection: to print, to save as PDF, to solder by";
    sheet.onclick = wiringSheet;
    $("periTidy").before(sheet);
    const written = () => {
      if ((flow.words || "").trim()) return true;
      toast("Write first what it should do (the box at the top).");
      box.focus();
      return false;
    };
    // ── The pane ──
    const area = el("div", "words");
    area.id = "words";
    area.hidden = true;
    const box = el("textarea", "words-box");
    box.id = "wordsBox";
    box.maxLength = WORDS_MAX;
    box.placeholder =
      "Write it as you would tell a person, in any language. For example:\n\nWhen the button is pressed, the LED goes on for 5 seconds and the camera takes a picture.\nWhen it is warmer than 30 °C, the buzzer beeps once a second until it is below 28 °C.\nEvery 10 seconds, send the temperature over MQTT.";
    const names = el("div", "words-names");
    const view = el("pre", "words-doc");
    // With a program there already it is an update.
    const updates = () => hasProgram(); // sources.js
    const askAi = () =>
      (updates()
        ? "Update the program to this project document: change and add what the words and the wiring ask for now, and keep the rest."
        : "Make the whole program from this project document.") + " Keep the parts and pins as they are.";
    const refresh = () => {
      const up = updates();
      $("genCode").textContent = up ? "⟳ Update code" : "⚙ Gen code";
      $("genCode").title = up
        ? "Brings the program up to date with the parts on the left and what you wrote in 📄 In words"
        : "Makes the program from the whole design: the parts on the left and what you wrote in 📄 In words";
      make.textContent = up ? "✦ Update the program" : "✦ Make the program";
      if (!open) return;
      if (box.value !== (flow.words || "")) box.value = flow.words || "";
      const parts = [...new Set(wiring().map((w) => w.part))];
      names.replaceChildren(
        ...(parts.length
          ? [el("span", "muted", "On the board:"), ...parts.map((t) => {
              const b = el("button", "", t);
              b.title = "Put this name in the text";
              b.onclick = () => {
                box.setRangeText(t, box.selectionStart, box.selectionEnd, "end");
                box.dispatchEvent(new Event("input"));
                box.focus();
              };
              return b;
            })]
          : [el("span", "muted", "No parts on the board yet: add them from PARTS, on the left.")]),
      );
      view.textContent = documentNow();
    };
    box.oninput = () => {
      flow.words = box.value;
      if (!flow.words) delete flow.words;
      changed();
      view.textContent = documentNow();
    };
    const make = el("button", "primary", "✦ Make the program");
    make.id = "wordsMake";
    make.title = "The ✦ AI window writes the whole program from this document, tests it on this PC and repairs it (your own AI key)";
    make.onclick = () =>
      written() &&
      window.microflowAi.ask(`${askAi()}\n\n${documentNow()}`);
    const target = el("select");
    target.id = "wordsTarget";
    target.title = "What the AI you paste it into should write";
    for (const [k, t] of Object.entries(WORDS_ASK)) target.append(new Option(t, k));
    const copy = el("button", "", "⧉ Copy for any AI");
    copy.id = "wordsCopy";
    copy.title = "Copies the document with the request in front: paste it into Claude, ChatGPT …";
    copy.onclick = async () => {
      if (!written()) return;
      const text =
        `${wordsRequest(target.value, updates())}\n\n${documentNow()}` + (target.value === "microflow" ? `\n${await window.microflowAi.format()}` : "");
      try {
        await navigator.clipboard.writeText(text);
        toast(target.value === "microflow" ? "Copied. Paste it into your AI, copy its whole answer, then press 📥 Paste its answer here." : "Copied. Paste it into your AI.");
      } catch {
        downloadText("project-for-ai.txt", text, "text/plain");
        toast("The browser did not allow copying: saved as project-for-ai.txt instead.");
      }
    };
    const paste = el("button", "", "📥 Paste its answer");
    paste.id = "wordsPaste";
    paste.title = "The Microflow program another AI wrote from the copied document";
    paste.onclick = () => {
      answer.hidden = !answer.hidden;
      if (!answer.hidden) answerBox.focus();
    };
    const save = el("button", "", "⤓ Save");
    save.title = "Saves the document as a text file (.md)";
    save.onclick = () => downloadText(`${(flow.name || "project").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60)}.md`, documentNow(), "text/markdown");
    const answer = el("div", "words-answer");
    answer.hidden = true;
    const answerBox = el("textarea");
    answerBox.id = "wordsAnswer";
    answerBox.placeholder = "Paste the AI's whole answer here, then press Put it on the canvas.";
    const put = el("button", "primary", "Put it on the canvas");
    put.id = "wordsPut";
    const note = el("p", "words-note");
    put.onclick = async () => {
      const next = wordsAnswer(answerBox.value);
      if (!next) return (note.textContent = "No Microflow program in this text. Copy the AI's whole answer; it must contain a JSON object with nodes and edges.");
      try {
        const a = await window.microflowAi.apply(next, "program from the document");
        answerBox.value = "";
        note.textContent = "";
        if (a.errors?.length) {
          note.textContent = `It is on the canvas, but has mistakes. Tell the AI, and paste its new answer:\n${a.errors.join("\n")}`;
          return;
        }
        answer.hidden = true;
        show(false);
        toast("The program is on the canvas. Try it with ▶ Simulate; Undo takes it back.");
      } catch (e) {
        note.textContent = `Microflow could not take it. Tell the AI, and paste its new answer:\n${e.detail || e.message}`;
      }
    };
    answer.append(answerBox, put, note);
    const row = el("div", "words-actions");
    row.append(make, copy, target, paste, save);
    const fold = el("details", "words-fold");
    fold.open = true;
    fold.append(el("summary", "", "The document the AI gets: board, wiring, words, program so far"), view);
    area.append(el("h3", "", "What should it do?"), names, box, row, answer, fold);
    $("panes").after(area);
    // ── ⚙ Gen code (toolbar): the program from the whole design ──
    $("genCode").onclick = () => {
      const page = el("div", "gen-code");
      const up = updates();
      const parts = [...new Set(wiring().map((w) => w.part))];
      page.append(el("p", "", parts.length ? `On the board: ${parts.join(", ")}.` : "No parts on the board yet: add them from PARTS, on the left."));
      const text = el("textarea");
      text.id = "genWords";
      text.maxLength = WORDS_MAX;
      text.value = flow.words || "";
      text.placeholder = box.placeholder;
      const label = el("label", "", "What should it do?");
      label.append(text);
      page.append(label);
      const way = (name, what, id, run, cls = "") => {
        const row = el("div", "gen-way");
        const b = el("button", cls, name);
        b.id = id;
        b.onclick = run;
        row.append(b, el("p", "muted", what));
        page.append(row);
        return b;
      };
      const close = (run) => () => ($("modal").close(), run());
      const ai = way(up ? "✦ Update it with AI" : "✦ Write it with AI", (up ? "The AI window changes the program to fit the board and the text, tests" : "The AI window writes the whole program, tests") + " it on this PC and repairs it. Needs your own AI key.", "genAi", close(() => make.onclick()), "primary");
      const other = way("⧉ Copy for another AI", "No key needed: paste it into Claude, ChatGPT …, and paste its answer back here.", "genCopy", close(async () => {
        target.value = "microflow";
        show(true);
        await copy.onclick();
        answer.hidden = false;
      }));
      const code = chipFlow().nodes.filter((n) => n.type === "arduino" && !n.extra && !Object.values(phoneLogicNodes()).includes(n));
      const own = way("✎ Write it yourself", code.length === 1 ? "Opens the C/C++ box between the inputs and the outputs. The ready-made functions are listed under it." : "Shows the program, to wire and write it by hand.", "genOwn", close(() => {
        show(false);
        if (!code.length) autoBoxes([], true); // one between what is not wired yet
        code.push(...(code.length ? [] : chipFlow().nodes.filter((n) => n.type === "arduino" && !n.extra)));
        if (code.length !== 1) return;
        selected = code[0].id;
        selectedPart = selectedLink = null;
        render();
        showNode();
        openCodeEditor(code[0]);
      }));
      const can = () => {
        ai.disabled = other.disabled = !text.value.trim();
        ai.title = other.title = ai.disabled ? "Write first what it should do" : "";
      };
      own.disabled = !flow.nodes.length;
      text.oninput = () => {
        flow.words = text.value;
        if (!flow.words) delete flow.words;
        changed();
        refresh();
        can();
      };
      can();
      modal(up ? "⟳ Update code" : "⚙ Gen code", page);
      text.focus();
    };
    // ── ⌘ Program | 📄 In words, in the pane's title row ──
    const tabs = el("span", "words-tabs");
    const program = el("button", "", "⌘ Program");
    const inWords = el("button", "", "📄 In words");
    inWords.id = "wordsTab";
    program.id = "programTab";
    program.title = "The flow that runs inside the chip";
    inWords.title = "Say in words what it should do: with the wiring on the left it is one document an AI can write the program from";
    const show = (on) => {
      open = design.words = on; // (the pane gets its room, peripherals.js)
      layoutDesign();
      area.hidden = !on;
      $("panes").hidden = on;
      program.setAttribute("aria-pressed", String(!on));
      inWords.setAttribute("aria-pressed", String(on));
      if (on) refresh();
      else render(); // wires are measured on the visible canvas
    };
    program.onclick = () => show(false);
    inWords.onclick = () => (show(true), box.focus());
    tabs.append(program, inWords);
    const title = document.querySelector(".prog-pane .design-title");
    title.after(tabs);
    program.setAttribute("aria-pressed", "true");
    inWords.setAttribute("aria-pressed", "false");
    window.wordsRefresh = refresh; // render() (app.js)
  })();
