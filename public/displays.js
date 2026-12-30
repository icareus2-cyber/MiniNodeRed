// ── Displays: each kind by its own name in PARTS, and a line for every value ──
// [label, part type, settings, picture]
const DISPLAY_KINDS = [
  ["OLED 0.96″ · 128×64", "i2cdisplay", { screen: "oled64" }, "i2cdisplay"],
  ["OLED 0.91″ · 128×32", "i2cdisplay", { screen: "oled32" }, "oled32"],
  ["OLED 1.3″ · 128×64 (SH1106)", "i2cdisplay", { screen: "oled13" }, "i2cdisplay"],
  ["LCD 16×2 (I2C)", "i2cdisplay", { screen: "lcd1602" }, "lcd"],
  ["LCD 20×4 (I2C)", "i2cdisplay", { screen: "lcd2004" }, "lcd"],
  ["Colour LCD 1.3″ / 1.54″ · 240×240", "tftdisplay", { panel: "st7789_240x240" }, "tftdisplay"],
  ["Colour LCD 1.8″ · 128×160", "tftdisplay", { panel: "st7735_128x160" }, "tftdisplay"],
  ["Colour LCD 2.0″ · 240×320", "tftdisplay", { panel: "st7789_240x320" }, "tftdisplay"],
  ["Colour LCD 2.4″ / 2.8″ · 240×320 (ILI9341)", "tftdisplay", { panel: "ili9341_240x320" }, "tftdisplay"],
  ["E-paper 2.9″ · red (WeAct)", "epaper", { panel: "weact29r_128x296" }, "epaperred"],
  ["E-paper 2.9″ · black / white (WeAct)", "epaper", { panel: "weact29_128x296" }, "epaper"],
  ["E-paper 2.13″ · red (WeAct)", "epaper", { panel: "weact213r_122x250" }, "epaperred"],
  ["E-paper 2.13″ · black / white (WeAct)", "epaper", { panel: "weact213_122x250" }, "epaper"],
];
// Displays on SPI: colour ones and e-paper.
const isSpiDisplay = (p) => p?.type === "tftdisplay" || p?.type === "epaper";
const isDisplayPart = (p) => p?.type === "i2cdisplay" || isSpiDisplay(p);
// An e-paper panel with red (by its name in lib/epaperfw.js).
const hasRedInk = (config) => /^\w+r_\d+x\d+$/.test(config?.panel || "");
// The picture of a part: a display's follows its kind.
const partLook = (p) =>
  p.type === "epaper" ? (hasRedInk(p.config) ? "epaperred" : "epaper") : p.type !== "i2cdisplay" ? p.type : String(p.config?.screen).startsWith("lcd") ? "lcd" : p.config?.screen === "oled32" ? "oled32" : p.type;
// [lines, characters per line] of a display with this text size.
function displayGridOf(type, config, size) {
  if (isSpiDisplay({ type })) {
    const m = /_(\d+)x(\d+)$/.exec(config.panel || "") || [0, 240, 240];
    const [w, h] = Number(config.rotation) % 2 ? [+m[2], +m[1]] : [+m[1], +m[2]];
    return [Math.floor(h / (8 * size + 2)), Math.floor(w / (6 * size))];
  }
  if (config.screen === "lcd2004") return [4, 20];
  if (config.screen === "lcd1602") return [2, 16];
  return [Math.floor((config.screen === "oled32" ? 32 : 64) / (8 * size)), Math.floor(128 / (6 * size))];
}
// What stands before a value on the display, short enough for 16 characters.
function shortName(label, part) {
  const known = { temperature: "Temp", humidity: "Hum", voltage: "Volt", level: "", value: "", "received text": "", "on / off": "" }[label];
  return known || String(part || label).slice(0, 8).trim();
}
if (typeof module !== "undefined") module.exports = { DISPLAY_KINDS, isDisplayPart, partLook, isSpiDisplay, hasRedInk, displayGridOf, shortName };

// Their buttons in PARTS (peripherals.js buildPartPalette()).
function displayPalette() {
  const list = el("div");
  list.id = "displayPalette";
  for (const [label, type, config, pic] of DISPLAY_KINDS) {
    const d = partTypes[type];
    if (!d) continue;
    const b = el("button", "palette-node");
    b.style.cssText = `--color:${d.color};--tint:${d.color}1f`;
    b.title = d.help;
    const icon = el("span", "node-icon");
    icon.replaceChildren(partPic(pic));
    b.append(icon, el("b", "", label), el("span", "", "+"));
    b.onclick = () => addPart(type, { name: label.split(/ · | \(/)[0], config });
    list.append(b);
  }
  return list;
}
// The boxes that write to a display, top line first.
const displayBoxes = (p) => pinNodeUsers(p, null, "out").sort((a, b) => (a.config.line || 0) - (b.config.line || 0));
const boxText = (n) => Number(n.config[isSpiDisplay(pinNodeSignal(n)?.part) ? "tftSize" : "textSize"]) || 1;
// In a display's Properties: a tick for each value; each has a line of its own.
function displayLines(p, again) {
  const area = el("div", "extras sources");
  area.append(el("div", "group-label", "WHAT IT SHOWS"));
  const boxes = displayBoxes(p);
  const first = boxes[0];
  if (!first) return area;
  area.append(screenSetupButton(first), ...boxes.map(lineWays)); // screensetup.js
  if (p.type === "epaper") area.append(el("p", "muted", hasRedInk(p.config) ? "The screen changes about a second after the last new text, and flashes for 15 to 27 s while it does." : "The screen changes about a second after the last new text, and flashes for about 4 s while it does."));
  const [rows, cols] = displayGridOf(p.type, p.config, boxText(first));
  const choices = packChoices(first);
  if (!choices.length) area.append(el("p", "muted", "Add a button, a sensor … on the board: it appears here to tick."));
  const done = () => {
    changed();
    render();
    again();
  };
  for (const c of choices) {
    const box = boxes.find((b) => sourceWire(b, c));
    const label = el("label", "pack-tick");
    const tick = Object.assign(el("input"), { type: "checkbox", checked: !!box });
    tick.onchange = () => {
      if (!tick.checked) {
        remember(`take ${nodeTitle(c)} off ${p.name}`);
        const wire = sourceWire(box, c);
        flow.edges = flow.edges.filter((e) => e !== wire);
        // A line of its own goes too (not the last one, nor one with something added).
        if (boxes.length > 1 && !extrasOf(box).length && !flow.edges.some((e) => e.to === box.id || e.from === box.id)) flow.nodes = flow.nodes.filter((n) => n !== box);
        return done();
      }
      const free = boxes.find((b) => !flow.edges.some((e) => e.to === extraEnd(b).id));
      let to = free;
      if (!to) {
        const used = new Set(boxes.map((b) => Number(b.config.line) || 0));
        const line = Array.from({ length: rows }, (_, k) => k).find((k) => !used.has(k));
        if (line === undefined) {
          tick.checked = false;
          return toast(`${p.name} has ${rows} lines, and all are in use.`);
        }
        remember(`show ${nodeTitle(c)} on ${p.name}`);
        const id = newNodeId();
        const below = Math.max(...boxes.map((b) => b.y));
        to = { ...structuredClone(first), id, y: Math.min(750, below + 100), config: { ...structuredClone(first.config), line, text: "{{payload}}" } };
        delete to.name;
        to.name = autoName(to);
        flow.nodes.push(to);
      } else remember(`show ${nodeTitle(c)} on ${p.name}`);
      const at = isPinNode(c) ? pinNodeSignal(c, periBoard()) : null;
      const what = shortName(at?.sig.label || "", at?.part.name || nodeTitle(c));
      if (what && to.config.text === "{{payload}}") to.config.text = `${what}: {{payload}}`;
      flow.edges.push({ from: extraEnd(c).id, to: extraEnd(to).id });
      done();
    };
    label.append(tick, document.createTextNode(` ${nodeTitle(c)}`));
    area.append(label);
    if (!box) continue;
    const row = el("div", "display-line");
    const line = Object.assign(el("input"), { type: "number", min: 1, max: rows, value: (Number(box.config.line) || 0) + 1, title: `Line 1 to ${rows}` });
    line.setAttribute("aria-label", "Line");
    line.onchange = () => {
      const v = Math.round(Number(line.value));
      if (!(v >= 1 && v <= rows)) return (line.value = (Number(box.config.line) || 0) + 1), toast(`Line 1 to ${rows}.`);
      remember("move a line on the display");
      const there = boxes.find((b) => b !== box && Number(b.config.line) === v - 1);
      if (there) there.config.line = box.config.line; // they change places
      box.config.line = v - 1;
      done();
    };
    // What stands before and after the value (a text without a value, or with two: as it is).
    const m = /^([^{]*)\{\{payload\}\}([^{]*)$/.exec(box.config.text || "{{payload}}");
    const put = (value) => {
      remember("change the text on the display");
      box.config.text = value;
      done();
    };
    const field = (value, name, onchange) => {
      const input = Object.assign(el("input"), { value, maxLength: 60, placeholder: name, title: `${name} the value; ${cols} characters fit on a line in all` });
      input.setAttribute("aria-label", `Text ${name} the value`);
      input.onchange = () => onchange(input.value.replace(/[{}]/g, ""));
      return input;
    };
    row.append(el("span", "muted", "Line"), line, el("span", "break"));
    if (m) row.append(field(m[1], "before", (v) => put(`${v}{{payload}}${m[2]}`)), el("span", "muted", "value"), field(m[2], "after", (v) => put(`${m[1]}{{payload}}${v}`)));
    else row.append(el("span", "muted mono", box.config.text));
    area.append(row);
  }
  if (boxes.some((b) => extrasOf(b).length || flow.edges.some((e) => e.to === extraEnd(b).id && !choices.some((c) => extraEnd(c).id === e.from))))
    area.append(el("p", "muted", "The program writes to it as well: see its boxes on the right."));
  // Text size and colour: the same for all its lines.
  const set = (key, title) => {
    const f = catalog["pin-out"].fields.find((x) => x.key === key);
    const label = el("label", "", title);
    const select = el("select");
    for (const [v, t] of Object.entries(f.options)) select.append(new Option(t, v));
    select.value = String(first.config[key] ?? f.default);
    select.onchange = () => {
      const size = key === "color" || key === "ink" ? 0 : Number(select.value);
      const [fit] = size ? displayGridOf(p.type, p.config, size) : [Infinity];
      const last = Math.max(...boxes.map((b) => Number(b.config.line) || 0)) + 1;
      if (last > fit) {
        select.value = String(first.config[key] ?? f.default);
        return toast(`${fit} line${fit === 1 ? "" : "s"} fit at that size, and line ${last} is in use.`);
      }
      remember(`change the ${title.toLowerCase()}`);
      for (const b of boxes) b.config[key] = select.value;
      done();
    };
    label.append(select);
    area.append(label);
  };
  if (p.type === "tftdisplay") set("tftSize", "Text size"), set("color", "Text colour");
  else if (p.type === "epaper") set("tftSize", "Text size"), hasRedInk(p.config) && set("ink", "Ink");
  else if (String(p.config.screen).startsWith("oled")) set("textSize", "Text size");
  return area;
}
