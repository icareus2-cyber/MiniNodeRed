// Colour displays on SPI: the part "tftdisplay" (lib/parts.js). Each Output pin box writes
// its text on its own line, through the node type "tft-write" (lib/nodes.js). Adafruit's
// drivers + GFX, installed on the first build.
// Panels: width × height as they stand (portrait); sizes are those of the usual modules.
const PANELS = {
  st7789_240x240: { label: 'ST7789 240×240 (1.3", 1.54")', w: 240, h: 240, driver: "st7789" },
  st7789_240x320: { label: 'ST7789 240×320 (2.0", 2.4", 2.8")', w: 240, h: 320, driver: "st7789" },
  st7789_170x320: { label: 'ST7789 170×320 (1.9")', w: 170, h: 320, driver: "st7789" },
  st7789_135x240: { label: 'ST7789 135×240 (1.14")', w: 135, h: 240, driver: "st7789" },
  st7735_128x160: { label: 'ST7735 128×160 (1.8")', w: 128, h: 160, driver: "st7735", tab: "INITR_BLACKTAB" },
  st7735_80x160: { label: 'ST7735 80×160 (0.96")', w: 80, h: 160, driver: "st7735", tab: "INITR_MINI160x80" },
  ili9341_240x320: { label: 'ILI9341 240×320 (2.4", 2.8", 3.2")', w: 240, h: 320, driver: "ili9341" },
};
// E-paper displays run through the same boxes, with a class of their own.
const epaper = require("./epaperfw");
const DEFAULT = "st7789_240x240";
const screenfw = require("./screenfw");
const { COLORS } = screenfw;
const LIBS = { epaper: "Adafruit GFX Library", st7789: "Adafruit ST7735 and ST7789 Library", st7735: "Adafruit ST7735 and ST7789 Library", ili9341: "Adafruit ILI9341" };
const HEADERS = { epaper: "Adafruit_GFX.h", st7789: "Adafruit_ST7789.h", st7735: "Adafruit_ST7735.h", ili9341: "Adafruit_ILI9341.h" };
const panelOf = (c) => PANELS[c.panel] || epaper.PAPER[c.panel] || PANELS[DEFAULT];
const turned = (c) => Number(c.rotation) % 2 === 1;
const sizeOf = (c) => {
  const p = panelOf(c);
  return turned(c) ? [p.h, p.w] : [p.w, p.h];
};
const GAP = 2; // px between lines
const lineHeight = (c) => 8 * (Number(c.size) || 2) + GAP;
// Lines and characters per line of the chosen text size.
const gridOf = (c) => {
  const [w, h] = sizeOf(c);
  return [Math.floor(h / lineHeight(c)), Math.floor(w / (6 * (Number(c.size) || 2)))];
};
const usesOf = (nodes) => nodes.filter((n) => n.type === "tft-write");
const libraries = (nodes) => {
  const list = usesOf(nodes).map((n) => LIBS[panelOf(n.config).driver]);
  return [...new Set(list.length ? [...list, "Adafruit GFX Library"] : [])];
};
const includes = (nodes) => {
  const list = usesOf(nodes).map((n) => `#include <${HEADERS[panelOf(n.config).driver]}>`);
  return list.length ? [...new Set(["#include <SPI.h>", "#include <Adafruit_GFX.h>", ...list])] : [];
};
function validate(c) {
  const pins = [c.sclk, c.mosi, c.dc, c.cs, c.rst, c.bl, c.busy ?? -1].filter((p) => p >= 0);
  if (new Set(pins).size !== pins.length) throw Error("Display: each pin may be used once.");
  const [lines] = gridOf(c);
  if (c.line >= lines) throw Error(`Display: Line must be 0 to ${lines - 1} on this display with this text size.`);
}
// Several displays share the SCK and MOSI wires (each has its own CS and DC).
function check(nodes) {
  const list = usesOf(nodes).map((n) => n.config);
  const other = list.find((c) => c.sclk !== list[0].sclk || c.mosi !== list[0].mosi);
  return other ? ["Displays on SPI share the SCK and MOSI wires: give them all the same SCK and MOSI pins, and each its own CS and DC."] : [];
}
// One screen object per display, named by its DC pin.
const nameOf = (c) => `mfTft${c.dc}`;
const str = (s) => JSON.stringify(String(s)).replace(/[^\x20-\x7e]/g, (ch) => [...Buffer.from(ch, "utf8")].map((b) => `\\${b.toString(8).padStart(3, "0")}`).join(""));
// (the class once, before the first e-paper display)
const firstPaper = (n, build) => (build?.screens || []).find((m) => m.type === "tft-write" && panelOf(m.config).driver === "epaper")?.id === n.id || !build?.screens?.length;
function globals(n, i, build) {
  const c = n.config;
  const p = panelOf(c);
  const t = nameOf(c);
  const cls = { st7789: "Adafruit_ST7789", st7735: "Adafruit_ST7735", ili9341: "Adafruit_ILI9341" }[p.driver];
  const hard = p.driver === "ili9341" ? `(&mfTftSpi, ${c.dc}, ${c.cs}, ${c.rst})` : `(&mfTftSpi, ${c.cs}, ${c.dc}, ${c.rst})`;
  const paper = p.driver === "epaper";
  const soft = `(${c.cs}, ${c.dc}, ${c.mosi}, ${c.sclk}, ${c.rst})`;
  // The chip's second SPI, so an SD card or Ethernet keeps the first; the pins by hand
  // (slower) where there is no second one.
  return `${paper && firstPaper(n, build) ? epaper.CLASS + "\n" : ""}#ifndef MF_TFT_${c.dc}
#define MF_TFT_${c.dc}
${
  build?.family === "esp32"
    ? `#if defined(HSPI)
#ifndef MF_TFT_SPI
#define MF_TFT_SPI
SPIClass mfTftSpi(HSPI);
#endif
${paper ? epaper.object(t, c, p, true) : `${cls} ${t}${hard};`} // ${p.w}x${p.h} ${paper ? "SSD1680 e-paper" : p.driver.toUpperCase()}
#else
${paper ? epaper.object(t, c, p, false) : `${cls} ${t}${soft};`}
#endif`
    : `${paper ? epaper.object(t, c, p, false) : `${cls} ${t}${soft};`} // ${p.w}x${p.h} ${p.driver.toUpperCase()}`
}${build?.screens?.length ? "\n" + screenfw.object(`mfScr${c.dc}T`, c, `${t}.setTextSize(size); ${t}.setTextColor(color, 0); ${t}.setCursor(x, y); ${t}.print(t);`, `${t}.fillScreen(0);`) : ""}
#endif`;
}
function setup(n, i, build) {
  const c = n.config;
  const p = panelOf(c);
  const t = nameOf(c);
  const start =
    p.driver === "epaper" ? `${t}.begin();` : p.driver === "st7789" ? `${t}.init(${p.w}, ${p.h}${c.cs < 0 ? ", SPI_MODE3" : ""});` : p.driver === "st7735" ? `${t}.initR(${p.tab});` : `${t}.begin();`;
  // (the same text for every box on one display: setup() keeps one copy)
  return `${build?.family === "esp32" ? `
#if defined(HSPI)
  mfTftSpi.begin(${c.sclk}, -1, ${c.mosi}, -1);
#endif
  ` : ""}${start} ${t}.setRotation(${Number(c.rotation) || 0}); ${t}.setTextWrap(false); ${t}.fillScreen(0);${c.invert === "yes" ? ` ${t}.invertDisplay(true);` : ""}${c.bl >= 0 ? ` pinMode(${c.bl}, OUTPUT); digitalWrite(${c.bl}, HIGH);` : ""}`;
}
// An e-paper display is sent when its texts are complete (lib/epaperfw.js).
const loop = (n) => (panelOf(n.config).driver === "epaper" ? `${nameOf(n.config)}.tick();` : "");
function body(n, i, build) {
  const c = n.config;
  const t = nameOf(c);
  const [, cols] = gridOf(c);
  const size = Number(c.size) || 2;
  const text = String(c.text ?? "{{payload}}");
  return `{ String t(${str(text)});${text.includes("{{payload}}") ? ` t.replace("{{payload}}", value);` : ""}${
    screenfw.scrolls(c)
      ? ` ${screenfw.draw(`mfScr${c.dc}T`, n, build)} }`
      : `
  if (t.indexOf('{') >= 0 || t.indexOf('\\n') >= 0 || t.indexOf("\\\\n") >= 0) { ${screenfw.draw(`mfScr${c.dc}T`, n, build)} } else {
  if (t.length() > ${cols}) t = t.substring(0, ${cols});
  while (t.length() < ${cols}) t += ' '; // over what was there
  ${c.clear === "screen" ? `${t}.fillScreen(0); ` : ""}${t}.setTextSize(${size}); ${t}.setTextColor(${COLORS[c.color] || COLORS.white}, 0); ${t}.setCursor(0, ${c.line * lineHeight(c)}); ${t}.print(t); } }`}`;
}
// PC simulation: the virtual screen (public/panels.js).
function host(v, n, ctx) {
  const c = n.config;
  const [, cols] = gridOf(c);
  const text = String(c.text ?? "{{payload}}").replaceAll("{{payload}}", String(v)).slice(0, cols);
  const target = `tft${c.dc}`;
  if (screenfw.scrolls(c) || screenfw.hasWords(String(c.text ?? "{{payload}}").replaceAll("{{payload}}", String(v)))) return screenfw.host(v, n, ctx, target, "tft"), v;
  ctx.log?.(`${n.label}: display line ${c.line}: ${text}`);
  if (c.clear === "screen") ctx.display?.({ clear: true, target });
  ctx.display?.({ row: `${target}:${c.line}`, target, size: Number(c.size) || 2, color: COLORS[c.color] ? c.color : "white", text, screen: "tft", y: c.line * lineHeight(c) });
  return v;
}
const help =
  "Colour display on SPI: VCC to 3.3 V (many modules also take 5 V: see the module), GND, SCL / SCK / CLK to the SCK pin, SDA / DIN / MOSI to the MOSI pin, DC (or RS), CS, RES / RST and BL (backlight). No CS on the module: −1. RST on the board's EN, or BL on 3.3 V: −1. Choose the panel by the chip and size the seller gives; wrong colours or a shifted picture mean another panel or Inverted colours. Each value gets a line of its own. The touch part of a module is not used.";
module.exports = { PANELS, DEFAULT, COLORS, panelOf, sizeOf, gridOf, lineHeight, libraries, includes, check, validate, globals, setup, loop, body, host, help, nameOf };
