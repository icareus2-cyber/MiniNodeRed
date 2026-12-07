// 🔍 Chip info (Device panel, beside the serial port): what is on a USB port. The
// chip's type, package and revision, CPU cores and clock, radio, flash (size, maker),
// PSRAM in the package, crystal, USB mode and MAC, and which Microflow boards fit it.
// ESP8266 / ESP32 chips are read with esptool, which resets the board into its boot
// ROM and back: on the server (lib/chipcheck.js, POST /api/chip/info, Local serial) or
// in the browser with esptool-js (Web Serial, guests). Other boards (Pico) show only
// what their USB tells.
// The parser below reads both esptool 5 ("Chip type:", "Crystal frequency:") and
// esptool 4 / esptool-js ("Chip is", "Crystal is") output; Node loads it too.

// USB vendor IDs: the chip's own USB or the board's USB-serial bridge.
const CHIP_USB_VENDORS = {
  0x303a: "Espressif: the chip's own USB",
  0x1a86: "WCH CH34x USB-serial bridge",
  0x10c4: "Silicon Labs CP210x USB-serial bridge",
  0x0403: "FTDI USB-serial bridge",
  0x067b: "Prolific PL2303 USB-serial bridge",
  0x2e8a: "Raspberry Pi (Pico, RP2040 / RP2350)",
};
// Flash makers by JEDEC manufacturer ID (the first byte of the flash ID).
const FLASH_MAKERS = {
  0xc8: "GigaDevice",
  0xef: "Winbond",
  0x20: "XMC",
  0x68: "Boya",
  0x5e: "Zbit",
  0x0b: "XTX",
  0x1c: "EON",
  0xc2: "Macronix",
  0x85: "Puya",
  0x9d: "ISSI",
  0xa1: "Fudan",
};
// Internal SRAM by chip type (datasheets; ESP8266: instruction + data RAM).
const CHIP_SRAM_KB = {
  ESP8266: 160,
  ESP32: 520,
  "ESP32-S2": 320,
  "ESP32-S3": 512,
  "ESP32-C2": 272,
  "ESP32-C3": 400,
  "ESP32-C5": 384,
  "ESP32-C6": 512,
  "ESP32-H2": 320,
  "ESP32-P4": 768,
};
// Chips that can have PSRAM (in the package or as a chip beside it).
const CHIP_PSRAM = new Set(["ESP32", "ESP32-S2", "ESP32-S3", "ESP32-C5", "ESP32-P4"]);

// The family from esptool's chip name: "ESP32-C3 (QFN32)" → ESP32-C3,
// "ESP32-D0WD-V3" → ESP32, "ESP8266EX" → ESP8266.
function chipFamilyOf(name) {
  const chip = String(name).toUpperCase().replace(/^ESP32(?=[A-Z])/, "ESP32-");
  if (/^ESP8266/.test(chip)) return "ESP8266";
  const family = /^ESP32-(S2|S3|C2|C3|C5|C61|C6|H2|P4)(?![0-9])/.exec(chip);
  if (family) return `ESP32-${family[1]}`;
  return /^ESP32/.test(chip) ? "ESP32" : null;
}

// esptool's output → { chip, name, revision, features, cores, lpCore, mhz, wifi, bt,
// flashMB, flashEmbedded, flashMaker, flashId, flashType, flashVoltage, psramMB,
// psramType, crystal, usbMode, mac, sramKB }. null: no chip type in it.
function parseChipInfo(output) {
  const text = String(output).replace(/\x1b\[[0-9;]*m/g, "");
  const get = (re, s = text) => re.exec(s)?.[1]?.trim() || null;
  const desc = get(/Chip type:\s+([^\r\n]+)/) || get(/Chip is ([^\r\n]+)/);
  if (!desc) return null;
  const name = desc.replace(/\s*\(revision [^)]*\)/i, "").trim();
  const chip = chipFamilyOf(name);
  if (!chip) return null;
  const featureText = get(/Features:\s+([^\r\n]+)/) || "";
  const features = featureText.split(/\s*,\s*/).filter(Boolean);
  const embeddedFlash = /Embedded Flash (\d+)\s*MB(?:\s*\(([^)]+)\))?/i.exec(featureText);
  const embeddedPsram = /Embedded PSRAM (\d+)\s*MB(?:\s*\(([^)]+)\))?/i.exec(featureText);
  const maker = get(/Manufacturer:\s*([0-9a-f]+)/i);
  const device = get(/Device:\s*([0-9a-f]+)/i);
  const detected = get(/Detected flash size:\s*(\d+)\s*MB/i);
  const mhz = get(/(\d+)\s*MHz/i, featureText);
  return {
    chip,
    name,
    revision: get(/revision\s+(v?[\d.]+)/i, desc) || get(/Chip Revision:\s*(\S+)/i),
    features,
    cores: /dual core/i.test(featureText) ? 2 : /single core/i.test(featureText) ? 1 : null,
    lpCore: /LP Core/i.test(featureText),
    mhz: mhz ? Number(mhz) : null,
    wifi: /Wi-?Fi/i.test(featureText) || chip === "ESP8266",
    bt: features.find((f) => /^(BT|BLE|Bluetooth)/i.test(f)) || null,
    radio154: /802\.15\.4/i.test(featureText),
    flashMB: detected ? Number(detected) : embeddedFlash ? Number(embeddedFlash[1]) : null,
    flashEmbedded: !!embeddedFlash,
    flashMaker: maker
      ? FLASH_MAKERS[parseInt(maker, 16)] || (embeddedFlash?.[2] ?? null)
      : (embeddedFlash?.[2] ?? null),
    flashId: maker && device ? `${maker.padStart(2, "0")}${device}`.toLowerCase() : null,
    flashType: get(/Flash type set in eFuse:\s*([^\r\n]+)/i),
    flashVoltage: get(/Flash voltage set by eFuse:\s*([^\r\n]+)/i),
    psramMB: embeddedPsram ? Number(embeddedPsram[1]) : null,
    psramType: embeddedPsram?.[2] || null,
    crystal: get(/Crystal frequency:\s*(\S+)/i) || get(/Crystal is (\S+)/i),
    usbMode: get(/USB mode:\s*([^\r\n]+)/i),
    mac: get(/MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i),
    sramKB: CHIP_SRAM_KB[chip] || null,
  };
}

// The chip a board's firmware is built for (as lib/chipcheck.js expectedChip).
function boardChipOf(board) {
  if (board?.family === "esp8266") return "ESP8266";
  if (board?.family !== "esp32") return null;
  const m = /^esp32(s2|s3|c2|c3|c5|c6|h2|p4)/.exec(String(board.fqbn || "").split(":")[2] || "");
  return m ? `ESP32-${m[1].toUpperCase()}` : "ESP32";
}
// Microflow boards ([{ id, label, fqbn, family, flashMB, psramMB }]) that fit the chip:
// the same chip type, and the flash and PSRAM their build expects.
// Boards made for exactly this memory come first (a Freenove N16R8 for a 16 MB
// module), the generic Dev Module after them: it fits every chip of its type, so it
// is the last thing to suggest.
function matchBoards(info, list) {
  const exact = (b) => (b.flashMB && b.flashMB === info.flashMB ? 2 : 0) + (b.psramMB && b.psramMB === info.psramMB ? 1 : 0);
  return (list || [])
    .filter(
      (b) =>
        boardChipOf(b) === info.chip &&
        !(b.flashMB && info.flashMB && b.flashMB !== info.flashMB) &&
        !(b.psramMB && info.psramMB != null && info.psramMB < b.psramMB),
    )
    .map((b, i) => [b, i])
    .sort(([a, i], [b, j]) => exact(b) - exact(a) || i - j)
    .map(([b]) => b);
}

// What a USB port is, from its vendor ID (hex text or a number).
function usbDescription(vendorId) {
  const vid = typeof vendorId === "number" ? vendorId : parseInt(vendorId, 16);
  return CHIP_USB_VENDORS[vid] || null;
}

// The rows shown: [[label, value], …].
function chipRows(info, usb) {
  const rows = [];
  rows.push(["Chip", `${info.name}${info.revision ? ` · revision ${info.revision}` : ""}`]);
  const cpu = [
    info.cores ? `${info.cores} core${info.cores > 1 ? "s" : ""}${info.lpCore ? " + low-power core" : ""}` : "",
    info.mhz ? `${info.mhz} MHz` : "",
  ].filter(Boolean);
  if (cpu.length) rows.push(["CPU", cpu.join(" · ")]);
  const radio = [info.wifi ? "WiFi" : "", info.bt || "", info.radio154 ? "802.15.4 (Zigbee / Thread)" : ""].filter(Boolean);
  rows.push(["Radio", radio.join(" · ") || "none"]);
  if (info.sramKB) rows.push(["SRAM", `${info.sramKB} KB (inside every ${info.chip})`]);
  rows.push([
    "Flash",
    info.flashMB
      ? [
          `${info.flashMB} MB`,
          info.flashEmbedded ? "in the chip package" : "",
          info.flashMaker ? info.flashMaker : "",
          info.flashId ? `ID ${info.flashId}` : "",
          info.flashType || "",
          info.flashVoltage || "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "not read",
  ]);
  rows.push([
    "PSRAM",
    info.psramMB
      ? `${info.psramMB} MB in the chip package${info.psramType ? ` (${info.psramType})` : ""}`
      : CHIP_PSRAM.has(info.chip)
        ? "none in the chip package (a PSRAM chip beside it, as on WROVER modules, is not visible here)"
        : `none (the ${info.chip} has no PSRAM)`,
  ]);
  if (info.crystal) rows.push(["Crystal", info.crystal.replace(/(\d)MHz/i, "$1 MHz")]);
  const usbText = [usb, info.usbMode && !/^none/i.test(info.usbMode) ? `USB mode ${info.usbMode}` : ""].filter(Boolean);
  if (usbText.length) rows.push(["USB", usbText.join(" · ")]);
  if (info.mac) rows.push(["MAC", info.mac]);
  return rows;
}

// The pins an I2C bus can use on a board (publicBoards: i2cPins, i2c, strapping,
// i2cBuses). ESP32 chips route I2C to any GPIO that can drive (the GPIO matrix); the
// ESP8266 does I2C in software on any pin but GPIO16. Strapping pins are read at
// power-up: an I2C pull-up holds them HIGH, which suits most (BOOT, boot mode) but
// stops the board starting where the pin must be LOW (flash voltage, ESP8266 GPIO15).
// null: not known for this board.
function i2cPinInfo(board) {
  if (!board?.i2cPins?.length) return null;
  const strap = board.strapping || {};
  const bad = (p) => /must be LOW|flash voltage/i.test(strap[p] || "");
  return {
    board: board.label,
    sda: board.i2c?.sda ?? null,
    scl: board.i2c?.scl ?? null,
    buses: board.i2cBuses || 1,
    software: board.family === "esp8266",
    free: board.i2cPins.filter((p) => !(p in strap)),
    care: board.i2cPins.filter((p) => p in strap && !bad(p)).map((p) => [p, strap[p]]),
    avoid: board.i2cPins.filter(bad).map((p) => [p, strap[p]]),
  };
}
// The rows for i2cPinInfo.
function i2cRows(i) {
  const rows = [];
  rows.push([
    "Default",
    i.sda != null ? `SDA ${i.sda} · SCL ${i.scl}${i.buses > 1 ? " (a second bus, Wire1, on any other pair)" : ""}` : "none",
  ]);
  rows.push([
    "Any pair of",
    `${i.free.join(", ")}${i.software ? " (software I2C)" : " (the chip routes I2C to any of them)"}`,
  ]);
  if (i.care.length)
    rows.push([
      "Also, with care",
      `${i.care.map(([p, why]) => `${p} (${why})`).join(", ")}: read at power-up to choose how the board starts; they usually work, but check that the board still starts and uploads with the device and its pull-ups connected`,
    ]);
  if (i.avoid.length)
    rows.push(["Not for I2C", `${i.avoid.map(([p, why]) => `${p} (${why})`).join(", ")}: a pull-up stops the board starting`]);
  return rows;
}

// ── The page (app.js, webflash.js globals) ─────────────────────────────
// esptool-js on a Web Serial port: its report lines (as parseChipInfo reads them).
async function readChipInBrowser(port) {
  const { ESPLoader, Transport } = await import(ESPTOOL_URL);
  let text = "";
  const line = (t) => (text += String(t) + "\n");
  const transport = new Transport(port, false);
  const loader = new ESPLoader({ transport, baudrate: 115200, terminal: { clean() {}, writeLine: line, write: line }, debugLogging: false });
  try {
    await withinTime(loader.main(), CONNECT_MS, () => Error(`no answer in ${CONNECT_MS / 1000} s`));
    try {
      await loader.flashId(); // maker, device, size
    } catch {}
    await restartChip(transport); // back to its program
  } catch (e) {
    throw Error(
      /open/i.test(e.message)
        ? `The port could not be opened (${e.message}). Close other programs using it (Arduino Serial Monitor, PuTTY, another tab), or unplug the board and plug it in again.`
        : `The chip did not answer (${e.message}). Hold BOOT (FLASH, PRG), press and release RESET (EN, RST), release BOOT and try again.`,
    );
  } finally {
    await releasePort(transport, port);
  }
  return text;
}
// The I2C pins of the board (i2cPinInfo), and the way to find a device's pins.
function showI2cPins(area, board) {
  const info = i2cPinInfo(board);
  if (!info) return;
  area.append(el("h4", "chip-info-head", `I2C pins · ${info.board}`));
  const table = el("table", "chip-info-table");
  for (const [k, v] of i2cRows(info)) {
    const tr = el("tr");
    tr.append(el("th", "", k), el("td", "", v));
    table.append(tr);
  }
  area.append(
    table,
    el(
      "p",
      "muted",
      "Which pins a device is wired to: upload a Debug build (Device panel → Build: Debug), then send i2c scan in the 🧪 Test window's terminal. It tries every pair above and names what answers.",
    ),
  );
}
function showChipInfo(area, r) {
  const table = el("table", "chip-info-table");
  for (const [k, v] of r.rows || []) {
    const tr = el("tr");
    tr.append(el("th", "", k), el("td", "", v));
    table.append(tr);
  }
  area.append(table);
  if (r.note) area.append(el("p", "muted", r.note));
  if (!r.chip) return;
  const current = boards.find((b) => b.id === $("board").value);
  // The same board with another memory module (Freenove N8R8 / N16R8) comes first.
  const family = (b) => b && (b.variantOf || b.id);
  const sibling = (b) => current && family(boards.find((x) => x.id === b.id)) === family(current);
  const fits = [...(r.boards || [])].sort((a, b) => sibling(b) - sibling(a));
  const fitsHere = current && fits.some((b) => b.id === current.id);
  showI2cPins(area, fitsHere ? current : boards.find((b) => b.id === fits[0]?.id));
  const memory = r.flashMB ? ` with ${r.flashMB} MB flash` : "";
  // Boards with this chip whose memory differs from what was read: still offered (the
  // reading can be off, e.g. PSRAM beside the chip is not seen), after the ones that fit.
  const others = boards.filter((b) => boardChipOf(b) === r.chip && !fits.some((f) => f.id === b.id));
  const needs = (b) =>
    [b.flashMB && `${b.flashMB} MB flash`, b.psramMB && `${b.psramMB} MB PSRAM`].filter(Boolean).join(", ");
  if (fitsHere && fits.length === 1 && !others.length) {
    area.append(el("p", "result-head pass", `✓ The Device panel's board, ${current.label}, fits this chip.`));
    return;
  }
  if (!fits.length && !others.length) {
    area.append(el("p", "result-head fail", `Microflow has no board for the ${r.chip}${memory} yet.`));
    return;
  }
  if (!fits.length) {
    area.append(
      el(
        "p",
        "result-head fail",
        `No ${r.chip} board in Microflow matches the memory read${memory}${r.psramMB ? ` and ${r.psramMB} MB PSRAM` : ""}. If you know your board, pick it: the memory reading can be wrong (PSRAM beside the chip is not seen).`,
      ),
    );
    fits.push(...others.splice(0));
  }
  // Several boards carry this chip (an ESP32-S3 Dev Module and a Freenove ESP32-S3
  // WROOM CAM read the same): the chip can't say which board it sits on, so the
  // person picks. The Device panel's board stays chosen when it fits.
  else area.append(
    el(
      "p",
      fitsHere ? "result-head pass" : "result-head fail",
      fitsHere
        ? `✓ The Device panel's board, ${current.label}, fits this chip. ${fits.length + others.length - 1} other board${fits.length + others.length > 2 ? "s use" : " uses"} the ${r.chip} too, and the chip can't tell which board it is on: if yours is another, pick it.`
        : sibling(fits[0])
          ? `This is the same board with another memory module (${r.chip}${memory}): the Device panel is set to ${current.label}. Pick ${fits[0].label} (Upload also switches to it by itself).`
          : `The Device panel is set to ${current?.label || "no board"}, which is not built for this ${r.chip}${memory}. The chip can't tell which board it is on: pick yours.`,
    ),
  );
  const pick = el("select", "board-pick");
  const group = (label, list, note) => {
    if (!list.length) return;
    const g = document.createElement("optgroup");
    g.label = label;
    for (const b of list) {
      const o = el("option", "", note && needs(b) ? `${b.label} — built for ${needs(b)}` : b.label);
      o.value = b.id;
      g.append(o);
    }
    pick.append(g);
  };
  group(others.length ? "Fit this chip" : `Boards with the ${r.chip}`, fits, !fitsHere && !r.boards?.length);
  group(`Same ${r.chip}, other memory`, others, true);
  pick.value = fitsHere ? current.id : fits[0].id;
  const use = el("button", "primary", "Use this board");
  const sync = () => (use.disabled = pick.value === current?.id);
  pick.onchange = sync;
  sync();
  use.onclick = async () => {
    const b = [...fits, ...others].find((x) => x.id === pick.value);
    $("board").value = b.id;
    await $("board").onchange?.();
    if ($("board").value !== b.id) return; // switching was cancelled
    toast(`Board set to ${b.label}.`);
    $("modal").close();
  };
  const row = el("div", "step-row");
  row.append(el("label", "", "Your board "), pick, use);
  area.append(row);
}
// The button: Local serial asks the server (its esptool); Web Serial and guests read
// the chip in the browser. Either way the board restarts.
async function chipInfoClick() {
  const area = el("div", "chip-info");
  const status = el("p", "muted", "Reading the chip… the board restarts into its boot ROM and back (a few seconds).");
  area.append(status);
  let r;
  try {
    const web = $("serialTransport").value === "browser" || (await isGuest());
    if (web) {
      const port = await pickFlashPort(); // first: the browser's list needs the click
      modal("🔍 Chip info", area);
      const info = parseChipInfo(await readChipInBrowser(port));
      if (!info) throw Error("esptool-js gave no chip type: is this an ESP8266 / ESP32 board?");
      const usb = usbDescription(port.getInfo?.().usbVendorId);
      r = { ...info, rows: chipRows(info, usb), boards: matchBoards(info, boards) };
    } else {
      const path = $("serialPort").value.trim();
      if (!path) throw Error("Choose the board's serial port first (↻), or enter one such as COM3.");
      // The serial monitor holds the port: closed for esptool, opened again after.
      const reopen = localSerialConnected && localSerialPath === path;
      if (reopen) await $("serialConnect").onclick();
      modal(`🔍 Chip info · ${path}`, area);
      try {
        r = await api("chip/info", { path });
      } finally {
        if (reopen && !serialConnected()) $("serialConnect").onclick();
      }
    }
  } catch (e) {
    status.className = "result-head fail";
    status.textContent = "✗ " + e.message;
    if (!$("modal").open) throw e;
    return;
  }
  status.remove();
  showChipInfo(area, r);
}
if (typeof document !== "undefined" && document.getElementById("chipInfo"))
  document.getElementById("chipInfo").onclick = attempt(chipInfoClick);

if (typeof module !== "undefined")
  module.exports = { parseChipInfo, matchBoards, chipRows, usbDescription, i2cPinInfo, i2cRows, boardChipOf, chipFamilyOf, FLASH_MAKERS };
