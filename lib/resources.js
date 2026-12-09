// What a build needs from the chip, checked after compiling and before the board is
// flashed: program space (flash), RAM for variables, PSRAM for camera pictures, and
// what keeps the CPU busy. "fail" stops the upload (the board keeps its program);
// "warn" is shown and the upload goes on. The CPU's real load is measured on the
// board after the upload (loop rate and longest pause, lib/verify.js).
const { boards } = require("./boards");
const camerafw = require("./camerafw");

const KB = 1024;
const MB = 1024 * 1024;
const size = (b) => (b >= MB ? `${(b / MB).toFixed(2)} MB` : `${Math.round(b / KB)} KB`);
const pct = (used, max) => Math.round((100 * used) / max);

// The chip of a board, from its FQBN (cores, clock).
function cpuOf(board) {
  const chip = String(board.fqbn).split(":")[2] || "";
  if (board.family === "esp8266") return { name: "ESP8266", cores: 1, mhz: 80 };
  if (/esp32s3/.test(chip)) return { name: "ESP32-S3", cores: 2, mhz: 240 };
  if (/esp32s2/.test(chip)) return { name: "ESP32-S2", cores: 1, mhz: 240 };
  if (/esp32c3/.test(chip)) return { name: "ESP32-C3", cores: 1, mhz: 160 };
  if (/esp32c6/.test(chip)) return { name: "ESP32-C6", cores: 1, mhz: 160 };
  if (/esp32p4/.test(chip)) return { name: "ESP32-P4", cores: 2, mhz: 360 };
  if (board.family === "esp32") return { name: "ESP32", cores: 2, mhz: 240 };
  return null;
}

// PSRAM the Camera nodes need: each picture, its JPEG copy for web pages (a colour or
// grey camera with a web server), CameraBmp's copy, and the live video's two frames.
// sizes: { node id: resolution } to try other sizes (the fit suggestion).
function psramNeed(nodes, fw, sizes = {}) {
  let need = 0;
  const parts = [];
  const byCamera = {};
  const bmp = nodes.some((n) => n.type === "arduino" && /\bCameraBmp\b/.test(Object.values(n.config || {}).join("\n")));
  for (const n of nodes.filter((m) => m.type === "camera")) {
    const c = n.config;
    const key = sizes[n.id] || camerafw.sizeOf(c);
    const [w, h] = camerafw.SIZES[key];
    let mine = camerafw.bytes(key, c.color);
    parts.push(`picture ${size(mine)} (${key}${c.size === "auto" && !sizes[n.id] ? ", Auto" : ""})`);
    if (c.color !== "jpeg" && fw.features?.web) {
      mine += Math.ceil((w * h) / 6);
      parts.push(`its JPEG for web pages ~${size(Math.ceil((w * h) / 6))}`);
    }
    if (bmp) {
      mine += w * h * 3 + 54;
      parts.push(`CameraBmp ${size(w * h * 3 + 54)}`);
    }
    if (c.live && c.live !== "off") {
      const [lw, lh] = camerafw.SIZES[c.live] || [640, 480];
      mine += 2 * Math.ceil((lw * lh) / 4);
      parts.push(`live video ${size(2 * Math.ceil((lw * lh) / 4))}`);
    }
    byCamera[n.id] = mine;
    need += mine;
  }
  return { need, parts, byCamera };
}
// fw: build() + compile result ({ size: { flash, ram } }); flow: the flow built.
// chip: what esptool found on the board before a USB upload ({ psramMB }), if anything.
function checkResources(fw, flow, settings, chip = {}) {
  const board = boards[settings.board];
  const items = [];
  const add = (name, level, text) => items.push({ name, level, text });
  const nodes = flow.nodes || [];
  // ── Program (flash) ──
  const flash = fw.size?.flash;
  if (flash?.max) {
    const p = pct(flash.used, flash.max);
    const bigger =
      board?.variantOf === undefined && boards[`${settings.board}-n16r8`]
        ? " If your module is an N16R8 (16 MB flash), choose the N16R8 board: 3 MB for programs."
        : "";
    add(
      "Program (flash)",
      flash.used > flash.max ? "fail" : p >= 90 ? "warn" : "ok",
      `${size(flash.used)} of ${size(flash.max)} (${p} %)${p >= 90 ? `: nearly full.${bigger}` : ""}`,
    );
  }
  // ── RAM for variables (the rest is the running program's heap) ──
  const ram = fw.size?.ram;
  if (ram?.max) {
    const p = pct(ram.used, ram.max);
    add(
      "RAM (variables)",
      p >= 95 ? "fail" : p >= 75 ? "warn" : "ok",
      `${size(ram.used)} of ${size(ram.max)} (${p} %), about ${size(ram.max - ram.used)} left for the running program${p >= 75 ? ": little room for WiFi and the web server" : ""}`,
    );
  }
  // ── PSRAM: camera pictures (and their copies) ──
  // The room: the module's PSRAM as esptool measured it before a USB upload
  // (chip.psramMB), else the board's (boards.js psramMB), less what WiFi, the web
  // server and MQTT take from it.
  const cams = nodes.filter((n) => n.type === "camera");
  let psram = null;
  if (cams.length && board?.stillCamera) {
    const measured = Number(chip.psramMB) > 0 ? Number(chip.psramMB) : null;
    const totalMB = measured ?? board.psramMB ?? camerafw.PSRAM / MB;
    const room = totalMB * MB - camerafw.MARGIN;
    const { need, parts } = psramNeed(nodes, fw);
    const p = pct(need, room);
    // Too big: the largest resolution of the (first) camera that fits.
    let fits = "";
    if (need > room) {
      const c = cams[0].config;
      const other = need - psramNeed(nodes, fw, { [cams[0].id]: camerafw.sizeOf(c) }).byCamera[cams[0].id];
      const sensorMax = camerafw.SENSOR_MAX[c.sensor || "ov2640"] || "UXGA";
      const order = Object.keys(camerafw.SIZES).reverse();
      const key = order.slice(order.indexOf(sensorMax)).find((k) => other + psramNeed(nodes, fw, { [cams[0].id]: k }).byCamera[cams[0].id] <= room);
      fits = key
        ? ` The largest that fits: ${key} (${camerafw.SIZES[key].join(" × ")})${c.color !== "gray" ? ", or Grey / Colour JPEG for more" : ""}.`
        : " Choose Grey or Colour JPEG, or a smaller resolution.";
    }
    const where = measured ? `the module's ${totalMB} MB PSRAM (measured)` : `the board's ${totalMB} MB PSRAM`;
    add(
      "PSRAM (camera)",
      need > room ? "fail" : p >= 80 ? "warn" : "ok",
      `${size(need)} of ${size(room)} free in ${where} (${p} %): ${parts.join(" + ")}${need > room ? `. Too big: the camera would not start.${fits}` : ""}`,
    );
    psram = { need, room, totalMB, measured: !!measured };
  }
  // ── CPU: what keeps it busy (measured on the board after the upload) ──
  const cpu = board && cpuOf(board);
  if (cpu) {
    const busy = [];
    let level = "ok";
    for (const n of cams)
      if (n.config.color !== "jpeg" && fw.features?.web) {
        busy.push(`${n.label || "Camera"}: each new picture is converted to JPEG by the CPU (about 1–2 s at VGA); "Colour JPEG, made by the camera" avoids it`);
        level = "warn";
      }
    const fast = nodes.filter(
      (n) =>
        (n.type === "inject" && Number(n.config?.interval) > 0 && Number(n.config.interval) < 20) ||
        (n.type === "pulse-train" && Number(n.config?.high) + Number(n.config?.low) < 20),
    );
    if (fast.length) {
      busy.push(`${fast.map((n) => n.label || n.type).join(", ")}: faster than every 20 ms`);
      level = "warn";
    }
    if (nodes.some((n) => ["ble-in", "ble-out", "ble-phone"].includes(n.type)) && fw.features?.online)
      busy.push("Bluetooth and WiFi share the radio");
    if (nodes.some((n) => n.type === "voice-in")) busy.push("speech recognition uses most of one core");
    if (fw.features?.web) busy.push("the web server answers one request at a time");
    add(
      "CPU",
      level,
      `${cpu.name}, ${cpu.cores} core${cpu.cores > 1 ? "s" : ""} at ${cpu.mhz} MHz${busy.length ? ` · ${busy.join(" · ")}` : ""}. The real load is measured on the board after the upload.`,
    );
  }
  const ok = !items.some((i) => i.level === "fail");
  // psram: { need, room, … } for the browser upload's own check of the module (webflash.js).
  return { ok, items, psram };
}
// One line per item for the build log.
const resourceLines = (r) =>
  r.items.map((i) => `${i.level === "ok" ? "✓" : i.level === "warn" ? "⚠" : "✗"} ${i.name}: ${i.text}`);

module.exports = { checkResources, resourceLines, cpuOf, psramNeed };
