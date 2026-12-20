// Board drawing and pin map (Device tab): the card under Board shows a small drawing
// of the selected board; clicking or right-clicking the card or the Board box opens a
// large one with every pin labelled and the pins the flow uses highlighted. Board
// looks come from lib/boards.js (LOOKS).
const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
const selectedBoard = () => boards.find((b) => b.id === $("board").value);
// A header entry: "D1:5" → { label: "D1", gpio: 5 }; 5 → { label: "GPIO 5", gpio: 5 };
// "GND" → { label: "GND", gpio: null }.
function headerPin(entry) {
  if (typeof entry === "number") return { label: String(entry), gpio: entry };
  const [label, gpio] = String(entry).split(":");
  return { label, gpio: gpio === undefined ? null : Number(gpio) };
}
// Which pins the board itself uses (camera, display), as gpio → what.
function boardReserved(b) {
  const out = new Map();
  for (const [pin, what] of Object.entries(b.reserved || {}))
    out.set(Number(pin), what);
  // Camera pins that are free without a camera (Waveshare ESP32-S3-ETH): the
  // camera's only when the flow has one.
  const camera =
    !b.cameraShared ||
    chipFlow().nodes.some((n) => n.type === "camera" || (n.type === "input-device" && n.config?.device === "camera"));
  if (camera)
    for (const [role, pin] of Object.entries(b.camera || {}))
      if (pin >= 0) out.set(pin, `camera ${role.toUpperCase()}`);
  return out;
}
// The flow's pins: gpio → [{ role: "input" | "output", who }].
function flowPinUse() {
  const use = new Map();
  const add = (pin, role, who) => {
    const list = use.get(pin) || [];
    // A part and the program node on its pin are one use (e.g. LED part + GPIO output).
    if (!list.some((u) => u.role === role && u.who === who)) list.push({ role, who });
    use.set(pin, list);
  };
  for (const n of chipFlow().nodes)
    for (const p of nodePins(n)) add(p.pin, pinRole(p.use), n.name || n.label);
  // Peripheral parts (peripherals.js).
  if (typeof chipParts === "function")
    for (const part of chipParts())
      for (const p of partPins(part)) add(p.pin, pinRole(p.use), part.name);
  return use;
}
// How a pin is drawn: its class and a sentence for its tooltip.
function pinState(b, gpio, use, reserved) {
  if (gpio === null) return { cls: "power", text: "" };
  const users = use.get(gpio) || [];
  const facts = [];
  if (b.adc.includes(gpio)) facts.push("analog input (ADC)");
  if (b.inputOnly?.includes(gpio)) facts.push("input only");
  if (b.strapping?.[gpio]) facts.push(`boot pin: ${b.strapping[gpio]}`);
  if (b.notes?.[gpio]) facts.push(b.notes[gpio]);
  if (b.i2c?.sda === gpio) facts.push("usual I2C SDA");
  if (b.i2c?.scl === gpio) facts.push("usual I2C SCL");
  const roles = new Set(users.map((u) => u.role));
  const cls = reserved.has(gpio)
    ? "reserved"
    : roles.size > 1 || users.filter((u) => u.role === "output").length > 1
      ? "clash"
      : roles.has("input")
        ? "in"
        : roles.has("output")
          ? "out"
          : b.gpio.includes(gpio) || b.adc.includes(gpio)
            ? "free"
            : "power";
  const who = users.map((u) => `${u.role} for ${u.who}`).join("; ");
  const text = [
    reserved.has(gpio) ? `used by the board (${reserved.get(gpio)})` : who,
    ...facts,
  ]
    .filter(Boolean)
    .join(" · ");
  return { cls, text, users, strap: !!b.strapping?.[gpio] };
}
// Short function tags for a GPIO: PWM output, analog input, the usual I2C pins.
function pinTags(b, gpio) {
  if (gpio === null || gpio === undefined) return [];
  const tags = [];
  if (b.pwm?.includes(gpio)) tags.push("PWM");
  if (b.adc?.includes(gpio)) tags.push("ADC");
  if (b.i2c?.sda === gpio) tags.push("SDA");
  if (b.i2c?.scl === gpio) tags.push("SCL");
  for (const [role, pin] of Object.entries(b.spi || {}))
    if (pin === gpio) tags.push(role.toUpperCase());
  return tags;
}
// Names beside a pin are cut to fit the drawing (the tooltip has them all).
const short = (text, max = 12) =>
  text.length > max ? text.slice(0, max - 1) + "…" : text;
// The board's USB sockets, left to right: [{ label, via, use, kind, rec }]. Boards
// with one socket use it for everything (through a USB-to-UART bridge or the chip's
// own USB). rec marks the socket to program through: the one that also carries the
// serial monitor, since Microflow uploads and debugs over the same port.
function usbPorts(look) {
  const ports = look.ports
    ? look.ports.map((p) => ({
        ...p,
        kind: p.kind || (p.label === "UART" ? "uart" : "otg"),
      }))
    : look.usb
      ? [
          {
            label: look.usb,
            use: "upload · serial monitor · Web Serial",
            kind: "uart",
          },
        ]
      : [];
  const rec =
    ports.find((p) => p.use.includes("serial monitor")) ||
    ports.find((p) => p.kind === "uart") ||
    ports[0];
  if (rec) rec.rec = true;
  return ports;
}
// The pins down each side: the real header, or the board's GPIOs in two columns.
function boardColumns(b) {
  const look = b.look || {};
  if ((look.layout === "physical" || look.layout === "square") && look.left)
    return [look.left.map(headerPin), look.right.map(headerPin)];
  const pins = [...new Set([...b.gpio, ...b.adc])]
    .sort((x, y) => x - y)
    .map((g) => ({ label: `GPIO ${g}`, gpio: g }));
  const half = Math.ceil(pins.length / 2);
  return [pins.slice(0, half), pins.slice(half)];
}
// One header pin: pad, hole, and (large drawing) its label with tags and users.
// side "left": the label ends at tx (right-aligned); "right": it starts at tx.
// inside: the label sits on the board (light text on the green).
function drawPin(svg, b, p, x, y, tx, side, use, reserved, mini, inside = false) {
  const st = pinState(b, p.gpio, use, reserved);
  const pin = svg.appendChild(svgEl("g", { class: `pin ${st.cls}${st.strap ? " strap" : ""}` }));
  pin.append(
    svgEl("rect", { x: x - 6, y: y - 6, width: 12, height: 12, rx: 2, class: "pad" }),
    svgEl("circle", { cx: x, cy: y, r: 3.2, class: "hole" }),
  );
  if (mini) return;
  const name =
    p.gpio === null || String(p.gpio) === p.label || p.label === `GPIO ${p.gpio}`
      ? p.label
      : `${p.label} · ${p.gpio}`;
  const role = reserved.get(p.gpio);
  const who = role ? role : st.users?.length ? short(st.users.map((u) => u.who).join(", ")) : "";
  const text = svgEl("text", { x: tx, y: y + 4, class: `pin-text ${side}${inside ? " inside" : ""}` });
  const tags = role || st.cls === "power" ? [] : pinTags(b, p.gpio);
  const add = (t, cls) => text.append(svgEl("tspan", cls ? { class: cls } : {}, t));
  if (side === "right") {
    add(name);
    for (const t of tags) add(" " + t, `tag ${t.toLowerCase()}`);
    if (who) add(role ? ` · ${who}` : ` ← ${who}`, role ? "" : "who");
  } else {
    if (who) add(role ? `${who} · ` : `${who} → `, role ? "" : "who");
    for (const t of tags) add(t + " ", `tag ${t.toLowerCase()}`);
    add(name);
  }
  pin.append(
    text,
    svgEl("title", {}, [p.gpio === null ? p.label : `GPIO ${p.gpio} (${p.label})`, st.text].filter(Boolean).join(": ")),
  );
}
// A square board with a 2-row header on each side (Luckfox Pico Ultra W): look.left
// and look.right list each header's pins in order (1, 2, 3 …: pin 1 top, odd pins on
// the outer row, even pins on the inner row). Outer labels go outside the board,
// inner ones inside it, as on the maker's pinout diagram. USB-C and buttons along the
// top edge, look.bottomParts (Ethernet, USB-A …) along the bottom.
function squareBoardSvg(b, { mini = false } = {}) {
  const look = b.look;
  const [h1, h2] = boardColumns(b);
  const rows = Math.ceil(Math.max(h1.length, h2.length) / 2);
  const pitch = 21,
    top = 92,
    bottom = 86,
    rowGap = 20; // between a header's two rows
  const bodyH = top + rows * pitch + bottom;
  const bodyW = Math.max(bodyH, 470); // square (wide enough for the inner labels)
  const labelW = mini ? 0 : 205;
  const x0 = labelW;
  const W = bodyW + labelW * 2;
  const svg = svgEl("svg", {
    viewBox: mini ? `${x0 - 6} 0 ${bodyW + 12} ${bodyH + 6}` : `0 0 ${W} ${bodyH + 12}`,
    class: mini ? "board-svg mini" : "board-svg",
    role: "img",
    preserveAspectRatio: "xMidYMin meet",
    "aria-label": `Drawing of the ${look.name || b.label}`,
  });
  svg.append(svgEl("rect", { x: x0, y: 3, width: bodyW, height: bodyH, rx: 14, class: "pcb" }));
  const cx = x0 + bodyW / 2;
  // Chip in the middle.
  svg.append(svgEl("rect", { x: cx - 36, y: top + (rows * pitch) / 2 - 36, width: 72, height: 72, rx: 4, class: "module" }));
  if (!mini)
    svg.append(
      svgEl("text", { x: cx, y: top + (rows * pitch) / 2 + 2, class: "chip-text" }, look.chip || ""),
      svgEl("text", { x: cx, y: top + (rows * pitch) / 2 + 16, class: "chip-sub" }, look.module ? "WiFi 6 · BT" : ""),
    );
  // USB-C (the programming / power socket) at the top, buttons beside it.
  const ux = x0 + bodyW * 0.36;
  svg.append(
    svgEl("rect", { x: ux - 26, y: -1, width: 52, height: 28, rx: 6, class: "usb-rec" }),
    svgEl("rect", { x: ux - 22, y: 3, width: 44, height: 20, rx: 4, class: "usb uart" }),
  );
  if (!mini)
    svg.append(
      svgEl("text", { x: ux, y: 17, class: "usb-rec-tag" }, "USB-C"),
      svgEl("text", { x: ux, y: 40, class: "part-text usb-name" }, "power · SSH over USB"),
    );
  (look.buttons || []).forEach((name, k) => {
    const bx = x0 + bodyW * 0.56 + k * 40;
    svg.append(
      svgEl("rect", { x: bx, y: 14, width: 26, height: 16, rx: 3, class: "button" }),
      svgEl("circle", { cx: bx + 13, cy: 22, r: 5, class: "button-in" }),
    );
    if (!mini) svg.append(svgEl("text", { x: bx + 13, y: 46, class: "part-text" }, name));
  });
  // Sockets along the bottom edge (Ethernet, USB-A, camera …).
  (look.bottomParts || []).forEach(([name, at, width], k) => {
    const w = width || 60;
    const px = x0 + bodyW * at - w / 2;
    svg.append(svgEl("rect", { x: px, y: bodyH - 52, width: w, height: 50, rx: 4, class: "cam-box" }));
    if (!mini) svg.append(svgEl("text", { x: px + w / 2, y: bodyH - 22, class: "part-text" }, name));
  });
  // The two headers: outer row (odd pins) and inner row (even pins).
  const use = flowPinUse();
  const reserved = boardReserved(b);
  const header = (pins, edge) =>
    pins.forEach((p, k) => {
      // Left header: odd pins on the outer row; right header: even pins on the
      // outer row (pin 1 inner), as on the board.
      const row = Math.floor(k / 2),
        outer = edge === "left" ? k % 2 === 0 : k % 2 === 1;
      const y = top + row * pitch + pitch / 2;
      const xOuter = edge === "left" ? x0 + 14 : x0 + bodyW - 14;
      const x = outer ? xOuter : edge === "left" ? xOuter + rowGap : xOuter - rowGap;
      // Labels: outer row outside the board, inner row inside it.
      const side = (edge === "left") === outer ? "left" : "right";
      const tx = outer ? (edge === "left" ? x0 - 8 : x0 + bodyW + 8) : edge === "left" ? x + 12 : x - 12;
      drawPin(svg, b, p, x, y, tx, side, use, reserved, mini, !outer);
    });
  // A frame round each header, pin 1 marked.
  for (const edge of ["left", "right"]) {
    const xo = edge === "left" ? x0 + 14 : x0 + bodyW - 14;
    const xl = Math.min(xo, edge === "left" ? xo + rowGap : xo - rowGap) - 9;
    svg.append(svgEl("rect", { x: xl, y: top - 2, width: rowGap + 18, height: rows * pitch + 4, rx: 3, class: "header-frame" }));
    // Pin 1: the outer row on the left header, the inner row on the right one.
    const one = edge === "left" ? xo : xo - rowGap;
    if (!mini) svg.append(svgEl("text", { x: one, y: top - 6, class: "part-text" }, "1"));
  }
  header(h1, "left");
  header(h2, "right");
  return svg;
}
// The drawing. mini: the small one on the card (no labels).
function boardSvg(b, { mini = false } = {}) {
  const look = b.look || { size: [26, 50] };
  if (look.layout === "square") return squareBoardSvg(b, { mini });
  const [left, right] = boardColumns(b);
  const rows = Math.max(left.length, right.length, 6);
  const pitch = 20,
    usbTop = look.usbAt === "top", // e.g. SuperMini boards: USB-C at the top
    // Dev boards whose headers run the whole length: the module and the USB socket
    // sit between the two pin rows, and the board keeps its real proportions.
    full = !!look.fullLength,
    top = full
      ? 18
      : look.lcd
        ? 70
        : usbTop
          ? look.buttons?.length
            ? 100
            : 64
          : 96,
    bottom = full ? 18 : look.backView ? 24 : 70;
  const bodyH = top + rows * pitch + bottom;
  const [sw, sh] = look.size || [26, 50];
  const bodyW = full ? Math.max(170, Math.round((bodyH * sw) / sh)) : 170;
  const labelW = 215;
  const W = bodyW + labelW * 2,
    x0 = labelW;
  const svg = svgEl("svg", {
    viewBox: mini
      ? `${x0 - 6} 0 ${bodyW + 12} ${bodyH + 6}`
      : `0 0 ${W} ${bodyH + (look.pads ? 40 : usbPorts(look).length && !usbTop ? 32 : 10)}`,
    class: mini ? "board-svg mini" : "board-svg",
    role: "img",
    preserveAspectRatio: "xMidYMin meet",
    "aria-label": `Drawing of the ${look.name || b.label}`,
  });
  const g = (attrs) => svg.appendChild(svgEl("g", attrs));
  // Circuit board
  svg.append(
    svgEl("rect", {
      x: x0,
      y: 3,
      width: bodyW,
      height: bodyH,
      rx: 10,
      class: "pcb",
    }),
  );
  // Module with its antenna at the top (between the pin rows on full-length boards).
  const mw = full ? Math.round(bodyW * 0.62) : bodyW - 56,
    mx = x0 + (bodyW - mw) / 2,
    my = full ? 8 : 12,
    mh = full ? Math.round(bodyH * (look.moduleHeight || 0.36)) : 74,
    ant = full ? Math.round(mh * 0.24) : 24;
  const shieldY = my + ant + 4,
    shieldH = mh - ant - 10;
  const mod = svgEl("g");
  const zig = Math.max(4, Math.floor((mw - 24) / 12 / 2) * 2);
  mod.append(
    svgEl("rect", {
      x: mx,
      y: my,
      width: mw,
      height: mh,
      rx: 3,
      class: "module",
    }),
    svgEl("path", {
      d:
        `M${mx + 10} ${my + ant - 6}` +
        " h12 v-8 h12 v8".repeat(zig / 2) +
        " h12",
      class: "antenna",
    }),
    svgEl("rect", {
      x: mx + 10,
      y: shieldY,
      width: mw - 20,
      height: shieldH,
      rx: 2,
      class: "shield",
    }),
  );
  if (!mini)
    mod.append(
      svgEl(
        "text",
        {
          x: x0 + bodyW / 2,
          y: shieldY + shieldH / 2 + (look.module ? -2 : 5),
          class: "chip-text",
        },
        look.chip || b.family.toUpperCase(),
      ),
      svgEl(
        "text",
        {
          x: x0 + bodyW / 2,
          y: shieldY + shieldH / 2 + 13,
          class: "chip-sub",
          ...((look.module || "").length * 5.2 > mw - 30
            ? { textLength: mw - 30, lengthAdjust: "spacingAndGlyphs" }
            : {}),
        },
        look.module || "",
      ),
    );
  if (look.lcd) {
    // Display boards: the screen is on the front, the module behind it.
    if (!mini)
      svg.append(
        svgEl(
          "text",
          { x: x0 + bodyW / 2, y: 44, class: "brand-text" },
          look.brand || "",
        ),
      );
  } else if (look.backView) {
    // Drawn from the back: the board's printed name instead of the chip.
    if (!mini)
      svg.append(
        svgEl(
          "text",
          {
            x: x0 + bodyW / 2,
            y: top + (rows * pitch) / 2 + 6,
            class: "back-text",
          },
          look.backView,
        ),
      );
  } else if (usbTop) {
    // The chip sits below the pins; the USB socket and buttons are at the top.
    const cy = top + rows * pitch + 4;
    svg.append(
      svgEl("rect", {
        x: x0 + bodyW / 2 - 20,
        y: cy,
        width: 40,
        height: 34,
        rx: 3,
        class: "module",
      }),
    );
    if (!mini)
      svg.append(
        svgEl(
          "text",
          { x: x0 + bodyW / 2, y: cy + 21, class: "part-text" },
          look.chip || "",
        ),
      );
  } else svg.append(mod);
  // Camera lens or LCD
  if (look.camera) {
    const cy = full
      ? Math.round((my + mh + (bodyH - 60)) / 2)
      : top + (rows * pitch) / 2 - 10;
    svg.append(
      svgEl("rect", {
        x: x0 + bodyW / 2 - 30,
        y: cy - 30,
        width: 60,
        height: 60,
        rx: 6,
        class: "cam-box",
      }),
      svgEl("circle", { cx: x0 + bodyW / 2, cy, r: 20, class: "lens" }),
      svgEl("circle", { cx: x0 + bodyW / 2, cy, r: 9, class: "lens-in" }),
    );
    if (!mini)
      svg.append(
        svgEl(
          "text",
          { x: x0 + bodyW / 2, y: cy + 44, class: "part-text" },
          "camera",
        ),
      );
  }
  if (look.lcd) {
    // The screen fills the middle, between the two pin rows.
    const ly = top - 6,
      lh = rows * pitch + 12;
    svg.append(
      svgEl("rect", {
        x: x0 + 26,
        y: ly,
        width: bodyW - 52,
        height: lh,
        rx: 4,
        class: "lcd-frame",
      }),
      svgEl("rect", {
        x: x0 + 34,
        y: ly + 10,
        width: bodyW - 68,
        height: lh - 20,
        rx: 2,
        class: "lcd",
      }),
    );
    if (!mini)
      svg.append(
        svgEl(
          "text",
          { x: x0 + bodyW / 2, y: ly + lh / 2 + 4, class: "lcd-text" },
          look.lcd,
        ),
      );
  }
  if (look.flash && !mini) {
    svg.append(
      svgEl("circle", { cx: x0 + bodyW - 34, cy: top + 8, r: 7, class: "led" }),
      svgEl(
        "text",
        { x: x0 + bodyW - 34, y: top + 26, class: "part-text" },
        "flash LED",
      ),
    );
  }
  // USB sockets at the bottom: one, or two side by side (UART bridge and native USB).
  const ports = usbPorts(look);
  ports.forEach((port, k) => {
    const cx = x0 + (bodyW * (k + 1)) / (ports.length + 1);
    const sy = usbTop ? 3 : bodyH - 14;
    // The recommended socket gets a green ring and a "PROGRAM" tag.
    if (port.rec)
      svg.append(
        svgEl("rect", {
          x: cx - 26,
          y: sy - 4,
          width: 52,
          height: 28,
          rx: 6,
          class: "usb-rec",
        }),
      );
    svg.append(
      svgEl("rect", {
        x: cx - 22,
        y: sy,
        width: 44,
        height: 20,
        rx: 4,
        class: `usb ${port.kind}`,
      }),
    );
    if (mini) return;
    if (port.rec) {
      svg.append(
        svgEl(
          "text",
          { x: cx, y: sy + 14, class: "usb-rec-tag" },
          "PROGRAM",
        ),
      );
      svg.lastChild.append(
        svgEl("title", {}, "Recommended: connect this socket to upload and debug"),
      );
    }
    svg.append(
      svgEl(
        "text",
        { x: cx, y: usbTop ? 36 : bodyH - 22, class: "part-text usb-name" },
        port.label,
      ),
    );
    const two = ports.length > 1;
    svg.append(
      svgEl(
        "text",
        {
          x: two ? cx + (k ? -20 : 20) : cx,
          y: usbTop ? 49 : bodyH + 22,
          class: `usb-use ${two ? (k ? "start" : "end") : ""}${usbTop ? " inside" : ""}`,
        },
        port.short || port.use,
      ),
    );
    svg.lastChild.append(
      svgEl(
        "title",
        {},
        `${port.label}: ${port.via || ""} · ${port.use}${port.rec ? " (recommended for programming)" : ""}`,
      ),
    );
  });
  // A button on the board's side edge (e.g. RST on the TTGO T-Display).
  if (look.edgeButton) {
    const [label, at] = look.edgeButton.split("@");
    const ey = top + rows * pitch + 4;
    const ex = at === "left" ? x0 - 6 : x0 + bodyW - 4;
    svg.append(
      svgEl("rect", {
        x: ex,
        y: ey,
        width: 10,
        height: 22,
        rx: 2,
        class: "button",
      }),
    );
    if (!mini)
      svg.append(
        svgEl(
          "text",
          {
            x: at === "left" ? ex - 4 : ex + 14,
            y: ey + 15,
            class: `part-text edge ${at || "right"}`,
          },
          label,
        ),
      );
  }
  (look.buttons || []).forEach((name, k, all) => {
    const inner = full ? 34 : 22; // full-length boards: between the pin rows
    const bx =
      x0 +
      inner +
      k * ((bodyW - 2 * inner - 26) / Math.max(1, all.length - 1 || 1));
    const by = usbTop ? 70 : bodyH - 50;
    svg.append(
      svgEl("rect", {
        x: bx,
        y: by,
        width: 26,
        height: 16,
        rx: 3,
        class: "button",
      }),
      svgEl("circle", { cx: bx + 13, cy: by + 8, r: 5, class: "button-in" }),
    );
    if (!mini) {
      const [label, gpio] = name.split(":");
      svg.append(
        svgEl(
          "text",
          { x: bx + 13, y: by - 4, class: "part-text" },
          gpio ? `${label} (${gpio})` : label,
        ),
      );
    }
  });
  // Header pins
  const use = flowPinUse();
  const reserved = boardReserved(b);
  const column = (pins, side) =>
    pins.forEach((p, k) => {
      const y = top + k * pitch + pitch / 2;
      const x = side === "left" ? x0 + 9 : x0 + bodyW - 9;
      const st = pinState(b, p.gpio, use, reserved);
      const pin = g({ class: `pin ${st.cls}${st.strap ? " strap" : ""}` });
      pin.append(
        svgEl("rect", {
          x: x - 6,
          y: y - 6,
          width: 12,
          height: 12,
          rx: 2,
          class: "pad",
        }),
      );
      pin.append(svgEl("circle", { cx: x, cy: y, r: 3.2, class: "hole" }));
      if (mini) return;
      const name =
        p.gpio === null ||
        String(p.gpio) === p.label ||
        p.label === `GPIO ${p.gpio}`
          ? p.label
          : `${p.label} · ${p.gpio === 17 && b.family === "esp8266" ? "ADC" : p.gpio}`;
      const role = reserved.get(p.gpio);
      const who = role
        ? role
        : st.users?.length
          ? short(st.users.map((u) => u.who).join(", "))
          : "";
      const tx = side === "left" ? x0 - 8 : x0 + bodyW + 8;
      const text = svgEl("text", {
        x: tx,
        y: y + 4,
        class: `pin-text ${side}`,
      });
      // Functions the pin offers (free GPIOs only): PWM, ADC, default I2C.
      const tags = role || st.cls === "power" ? [] : pinTags(b, p.gpio);
      const add = (t, cls) =>
        text.append(svgEl("tspan", cls ? { class: cls } : {}, t));
      if (side === "right") {
        add(name);
        for (const t of tags) add(" " + t, `tag ${t.toLowerCase()}`);
        if (who) add(role ? ` · ${who}` : ` ← ${who}`, role ? "" : "who");
      } else {
        if (who) add(role ? `${who} · ` : `${who} → `, role ? "" : "who");
        for (const t of tags) add(t + " ", `tag ${t.toLowerCase()}`);
        add(name);
      }
      pin.append(text);
      const tip = svgEl(
        "title",
        {},
        [p.gpio === null ? p.label : `GPIO ${p.gpio} (${p.label})`, st.text]
          .filter(Boolean)
          .join(": "),
      );
      pin.append(tip);
    });
  column(left, "left");
  column(right, "right");
  // Pads along the bottom edge (e.g. the SuperMini's extra GPIOs underneath).
  (look.pads || []).map(headerPin).forEach((p, k, all) => {
    const x = x0 + (bodyW * (k + 1)) / (all.length + 1);
    const y = bodyH - 8;
    const st = pinState(b, p.gpio, use, reserved);
    const pad = g({ class: `pin ${st.cls}${st.strap ? " strap" : ""}` });
    pad.append(
      svgEl("rect", {
        x: x - 6,
        y: y - 6,
        width: 12,
        height: 12,
        rx: 2,
        class: "pad",
      }),
      svgEl("circle", { cx: x, cy: y, r: 3.2, class: "hole" }),
    );
    if (mini) return;
    const who = st.users?.length
      ? short(st.users.map((u) => u.who).join(", "), 8)
      : "";
    pad.append(
      svgEl("text", { x, y: y + 22, class: "pin-text pad-text" }, p.label),
      svgEl(
        "title",
        {},
        [`GPIO ${p.gpio} (pad)`, st.text].filter(Boolean).join(": "),
      ),
    );
    if (who)
      pad.append(
        svgEl("text", { x, y: y + 34, class: "pin-text pad-text" }, who),
      );
  });
  return svg;
}
// The card under Board: small drawing, board name, chip and memory.
function showBoardCard() {
  const b = selectedBoard();
  if (!b) return;
  const look = b.look || {};
  const card = document.querySelector(".chip-card");
  card.querySelector(".chip").replaceChildren(boardSvg(b, { mini: true }));
  $("chipName").textContent = look.name || b.label.replace(/^[^·]*·\s*/, "");
  $("chipFqbn").textContent = [look.chip || b.family.toUpperCase(), look.memory]
    .filter(Boolean)
    .join(" · ");
  $("chipSpec").textContent = "Pins ▸";
  card.title = `${b.fqbn}\nClick or right-click for the board drawing and pin map.`;
}
// The large drawing with the legend and the flow's pins, in its own floating
// window: it does not block the page, so it stays open while you assign pins
// (in Properties, the pin guide or the Peripheral pane) and redraws with every
// change (refreshBoardView, called from render() in app.js). Drag it by its title
// bar; ✕ or Esc closes it.
let boardDialog = null;
function boardWindow() {
  if (boardDialog) return boardDialog;
  const dialog = el("dialog", "board-dialog");
  dialog.setAttribute("aria-labelledby", "boardDialogTitle");
  const head = el("div", "modal-head");
  const title = el("strong", "", "Board");
  title.id = "boardDialogTitle";
  const close = el("button", "", "✕");
  close.title = "Close (Esc)";
  close.setAttribute("aria-label", "Close the board drawing");
  close.onclick = () => dialog.close();
  head.append(title, close);
  const content = el("div", "board-dialog-content");
  dialog.append(head, content);
  // Drag by the title bar; the window keeps its place while the page is open.
  head.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) return;
    const box = dialog.getBoundingClientRect();
    const dx = event.clientX - box.left,
      dy = event.clientY - box.top;
    head.setPointerCapture(event.pointerId);
    head.onpointermove = (e) => placeBoardWindow(e.clientX - dx, e.clientY - dy);
    head.onpointerup = head.onpointercancel = () => (head.onpointermove = null);
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") dialog.close();
  });
  document.body.append(dialog);
  boardDialog = dialog;
  return dialog;
}
function placeBoardWindow(x, y) {
  const dialog = boardWindow(),
    box = dialog.getBoundingClientRect();
  dialog.style.left =
    Math.min(Math.max(0, x), window.innerWidth - Math.min(box.width, 120)) + "px";
  dialog.style.top = Math.min(Math.max(0, y), window.innerHeight - 48) + "px";
}
function openBoardView() {
  const b = selectedBoard();
  if (!b) return;
  const dialog = boardWindow();
  fillBoardWindow(b);
  if (!dialog.open) {
    dialog.show();
    if (!dialog.style.left) {
      // First time: centred over the page.
      const box = dialog.getBoundingClientRect();
      placeBoardWindow(
        (window.innerWidth - box.width) / 2,
        Math.max(40, (window.innerHeight - box.height) / 2),
      );
    }
  }
  dialog.focus();
}
// Redraws the open board window (pins assigned, board or chip changed).
function refreshBoardView() {
  if (!boardDialog?.open) return;
  const b = selectedBoard();
  if (!b) return boardDialog.close();
  fillBoardWindow(b);
}
function fillBoardWindow(b) {
  const dialog = boardWindow();
  const content = dialog.querySelector(".board-dialog-content");
  const scroll = content.scrollTop;
  dialog.querySelector("#boardDialogTitle").textContent =
    `Board · ${b.look?.name || b.label}`;
  content.replaceChildren(boardViewContent(b));
  content.scrollTop = scroll;
}
function boardViewContent(b) {
  const look = b.look || {};
  const box = el("div", "board-view");
  const facts = [
    look.chip || b.family.toUpperCase(),
    look.module,
    look.memory,
    look.ports?.length > 1 ? `${look.ports.length} USB ports` : look.usb,
    ...(b.features || []).map(
      (f) =>
        ({
          wifi: "Wi-Fi",
          bluetooth: "Bluetooth",
          display: "LCD",
          stillcam: "camera",
          espnow: "ESP-NOW",
          localbroker: "own MQTT broker",
          webserver: "web server",
          i2sout: "I2S audio out",
          speech: "speech recognition",
        })[f] || f,
    ),
  ].filter(Boolean);
  box.append(el("p", "board-facts", [...new Set(facts)].join(" · ")));
  box.append(el("p", "muted", b.fqbn));
  const drawing = el("div", "board-drawing");
  drawing.append(boardSvg(b));
  box.append(drawing);
  const legend = el("div", "board-legend");
  for (const [cls, text] of [
    ["in", "input in this flow"],
    ["out", "output in this flow"],
    ["clash", "input and output (clash)"],
    ["free", "free GPIO"],
    ["reserved", "used by the board"],
    ["power", "power / not offered"],
    ["free strap", "boot pin (careful)"],
  ]) {
    const item = el("span", `legend-item ${cls}`);
    item.append(el("i"), document.createTextNode(text));
    legend.append(item);
  }
  box.append(legend);
  const tagLegend = el("div", "board-legend tags");
  for (const [t, text] of [
    ["PWM", "PWM output (analogWrite / ledc)"],
    ["ADC", "analog input"],
    ["SDA", "default I2C data"],
    ["SCL", "default I2C clock"],
    ["SCK", "default SPI (SCK / MISO / MOSI / SS)"],
  ]) {
    const item = el("span", "legend-item");
    item.append(
      el("b", `tag-chip ${t.toLowerCase()}`, t),
      document.createTextNode(" " + text),
    );
    tagLegend.append(item);
  }
  box.append(tagLegend);
  // Which USB socket is for what (boards with two: the UART one uploads).
  const ports = usbPorts(look);
  if (ports.length > 1) {
    const list = el("div", "usb-ports");
    list.append(el("b", "", "USB ports (left to right, USB at the bottom):"));
    for (const port of ports) {
      const row = el("div", `usb-port ${port.kind}`);
      row.append(
        el("strong", "", port.label),
        document.createTextNode(` · ${port.use} — ${port.via}`),
      );
      if (port.rec) row.append(el("span", "usb-rec-badge", "★ program here"));
      list.append(row);
    }
    list.append(
      el(
        "p",
        "muted",
        "Microflow uploads and reads the serial monitor through the UART port (its COM port, or Web Serial). The firmware prints to that port, so the native USB port shows no serial output. Check the labels printed beside the sockets on your board.",
      ),
    );
    box.append(list);
  }
  box.append(
    el(
      "p",
      "muted",
      look.layout === "square"
        ? `Drawn as the board is: USB-C at the top. ${look.note || ""} Hover a pin for details.`
        : look.layout === "physical"
        ? `Pins in header order, USB socket at the ${look.usbAt === "top" ? "top" : "bottom"}. ${look.note || ""} Hover a pin for details.`
        : "Schematic: the board's GPIOs in number order, not their places on the headers. Check the labels printed on your board. Hover a pin for details.",
    ),
  );
  const reserved = boardReserved(b);
  if (reserved.size)
    box.append(
      el(
        "p",
        "muted",
        `Used by the board (not offered): ${[...reserved]
          .sort((x, y) => x[0] - y[0])
          .map(([pin, what]) => `GPIO ${pin} ${what}`)
          .join(", ")}.`,
      ),
    );
  const used = [...flowPinUse()].sort((x, y) => x[0] - y[0]);
  box.append(
    el(
      "p",
      "",
      used.length
        ? `This flow uses: ${used
            .map(
              ([pin, list]) =>
                `GPIO ${pin} (${list.map((u) => `${u.role} for ${u.who}`).join("; ")})`,
            )
            .join(", ")}.`
        : "This flow uses no GPIO pins yet.",
    ),
  );
  // 🔍 Test this board: reads the chip on the USB port (type, flash, PSRAM, MAC …)
  // through its boot ROM, with no program on it, and says whether it is this board
  // (chipinfo.js: the same as 🔍 Detect chip in the Device panel).
  if ((b.family === "esp32" || b.family === "esp8266") && typeof chipInfoClick === "function") {
    const test = el("div", "board-test");
    const go = el("button", "primary", "🔍 Test this board (no program needed)");
    go.title = "Plug the board into USB and choose its port: reads the chip type, flash and PSRAM size and MAC, and checks that they match this board";
    go.onclick = attempt(chipInfoClick);
    test.append(
      go,
      el(
        "p",
        "muted",
        "Plug the board in by USB and choose its port in the Device panel (or pick it in the browser). Reads the chip itself: the model (e.g. ESP32-S3), its flash and PSRAM sizes and MAC, and whether it matches this board. Nothing is written to the board.",
      ),
    );
    box.append(test);
  }
  return box;
}
for (const target of [document.querySelector(".chip-card"), $("board")]) {
  target.addEventListener("contextmenu", (event) => {
    if (event.shiftKey) return; // Shift: the browser's own menu
    event.preventDefault();
    openBoardView();
  });
}
document.querySelector(".chip-card").addEventListener("click", openBoardView);
if (boards.length) showBoardCard(); // app.js calls it on each board change
