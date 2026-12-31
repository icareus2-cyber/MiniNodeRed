// Ready-made designs for a phone (400 × 720, upright) and for a computer (1280 × 720):
// ◀ ▶ under the panel in Design go through them (control.js), and the design is then changed
// like any panel. Made of the ordinary widgets; their look is in control.css (.stage.cards).
// A box that shows and switches reads <topic> and writes <topic>/set.
(function (root) {
  const M = 20, FULL = 360, HALF = 175, THIRD = 113, B = 205; // margins, widths, the second column
  const box = (type, x, y, w, h, label = "", props = {}, more = {}) => ({ type, x, y, w, h, label, props, ...more });
  const read = (topic, field = "") => ({ read: { device: "", topic, field } });
  const title = (text, sub, color, soft) => [
    box("text", M, 18, 230, 40, "", { text, size: 28, color, bold: true, align: "left" }),
    box("text", M, 58, 230, 24, "", { text: sub, size: 14, color: soft, bold: false, align: "left" }),
    box("status", 260, 26, 120, 36, "Board", {}, read("")),
  ];
  const head = (y, text, color) => box("text", M, y, FULL, 24, "", { text, size: 15, color, bold: true, align: "left" });
  const sw = (x, y, w, h, label, topic, onColor) =>
    box("switch", x, y, w, h, label, { onColor, offColor: "#a9b4bd" }, { ...read(topic), write: { device: "", topic: topic + "/set", on: "1", off: "0" } });
  const push = (x, y, w, h, label, topic, color, press = "1", release = "") => box("button", x, y, w, h, label, { color }, { write: { device: "", topic: topic + "/set", press, release } });
  const val = (x, y, w, h, label, topic, unit, color, decimals = 1, more = {}) => box("value", x, y, w, h, label, { unit, decimals, color, ...more }, read(topic));
  const slide = (y, label, topic, min, max, unit, step = 1, x = M, w = FULL) =>
    box("slider", x, y, w, 76, label, { min, max, unit, decimals: step < 1 ? 1 : 0, step }, { ...read(topic), write: { device: "", topic: topic + "/set", payload: "{value}" } });
  const lamp = (x, y, w, h, label, topic, onColor, onText, offText) => box("lamp", x, y, w, h, label, { onColor, offColor: "#a9b4bd", onText, offText }, read(topic));
  const chart = (y, h, label, topic, unit, color, x = M, w = FULL) => box("chart", x, y, w, h, label, { span: 600, min: null, max: null, unit, color }, read(topic));
  const cam = (y, h, label, buttonText, x = M, w = FULL, topic = "cam") => box("camera", x, y, w, h, label, { buttonText }, { ...read(topic), write: { device: "", topic: topic + "/set", payload: "snap" } });
  const level = (y, label, topic, color) => box("bar", M, y, FULL, 52, label, { min: 0, max: 100, unit: "%", decimals: 0, color, orient: "h" }, read(topic));

  const DARK = "#eef3f8", SOFT = "#93a4b5", INK = "#16212c", GREY = "#64727f";
  const DESIGNS = [
    { id: "home", name: "Smart home", color: "#eef2f7", widgets: [
      ...title("My home", "Lights and climate", INK, GREY),
      val(M, 100, HALF, 90, "🌡 Inside", "temp", "°C", "#e0662f"), val(B, 100, HALF, 90, "💧 Humidity", "humidity", "%", "#2878c8", 0),
      head(208, "Rooms", INK),
      sw(M, 240, HALF, 130, "🛋 Living room", "light1", "#f0a020"), sw(B, 240, HALF, 130, "🍳 Kitchen", "light2", "#f0a020"),
      sw(M, 380, HALF, 130, "🛏 Bedroom", "light3", "#f0a020"), sw(B, 380, HALF, 130, "🚿 Bathroom", "light4", "#f0a020"),
      slide(524, "🔆 Brightness", "dim", 0, 100, "%"),
      push(M, 620, HALF, 60, "🌙 All off", "all", "#33475b", "0"), push(B, 620, HALF, 60, "☀ All on", "all", "#e08a00", "1"),
    ] },
    { id: "door", name: "Garage door", color: "#101820", widgets: [
      ...title("Garage", "Door control", DARK, SOFT),
      lamp(M, 100, FULL, 84, "🚪 Door", "door", "#ff9f43", "Open", "Closed"),
      push(100, 214, 200, 200, "OPEN / CLOSE", "door", "#1f9d61", "press"),
      push(M, 440, FULL, 60, "✋ Stop", "stop", "#c8372d"),
      val(M, 516, HALF, 84, "⏱ Open for", "door/seconds", "s", "#5ab0ff", 0), val(B, 516, HALF, 84, "🔢 Moved", "door/count", "×", "#5ab0ff", 0),
      sw(M, 612, FULL, 76, "💡 Garage light", "light", "#f0a020"),
    ] },
    { id: "camera", name: "Camera", color: "#0d1117", widgets: [
      ...title("Camera", "Front door", DARK, SOFT),
      cam(100, 330, "", "📷 Take a picture"),
      lamp(M, 446, FULL, 72, "🏃 Movement", "motion", "#ff5d5d", "Someone is there", "Nobody"),
      sw(M, 530, HALF, 120, "🔦 Light", "light", "#f0a020"), sw(B, 530, HALF, 120, "🌙 Night view", "ir", "#7a5af5"),
      box("text", M, 666, FULL, 24, "", { text: "The picture is taken when you press the button", size: 13, color: SOFT, bold: false, align: "center" }),
    ] },
    { id: "robot", name: "Robot remote", color: "#111827", widgets: [
      ...title("Robot", "Hold a button to drive", DARK, SOFT),
      cam(96, 210, "", ""),
      push(155, 322, 90, 90, "▲", "drive", "#2563eb", "F", "S"),
      push(55, 422, 90, 90, "◀", "drive", "#2563eb", "L", "S"), push(155, 422, 90, 90, "STOP", "drive", "#dc2626", "S"), push(255, 422, 90, 90, "▶", "drive", "#2563eb", "R", "S"),
      push(155, 522, 90, 90, "▼", "drive", "#2563eb", "B", "S"),
      sw(M, 530, 125, 76, "💡", "light", "#f0a020"), val(255, 530, 125, 76, "🔋 Battery", "battery", "%", "#4ade80", 0, { low: 20, high: null }),
      slide(626, "🏎 Speed", "speed", 0, 100, "%"),
    ] },
    { id: "climate", name: "Thermostat", color: "#fbf3ec", widgets: [
      ...title("Heating", "Living room", INK, GREY),
      box("gauge", 60, 96, 280, 280, "Now", { min: 5, max: 35, unit: "°C", decimals: 1, color: "#e8692c", warn: null, alarm: null }, read("temp")),
      slide(392, "🎯 Wanted temperature", "target", 10, 30, "°C", 0.5),
      sw(M, 480, HALF, 120, "🔥 Heating", "heat", "#e8692c"), sw(B, 480, HALF, 120, "❄ Cooling", "cool", "#2878c8"),
      val(M, 612, HALF, 84, "💧 Humidity", "humidity", "%", "#2878c8", 0), val(B, 612, HALF, 84, "🏠 Outside", "outside", "°C", "#16212c"),
    ] },
    { id: "energy", name: "Energy", color: "#0f1b2d", widgets: [
      ...title("Energy", "Use of electricity", DARK, SOFT),
      box("gauge", 90, 92, 220, 220, "Power now", { min: 0, max: 3000, unit: "W", decimals: 0, color: "#22c58b", warn: 2000, alarm: 2700 }, read("power")),
      val(M, 326, THIRD, 80, "Voltage", "volt", "V", "#7cc4ff", 0), val(143, 326, THIRD, 80, "Current", "amp", "A", "#7cc4ff"), val(266, 326, THIRD, 80, "Today", "kwh", "kWh", "#7cc4ff"),
      chart(420, 170, "Last 10 minutes", "power", "W", "#22c58b"),
      sw(M, 604, FULL, 80, "🔌 Main outlet", "outlet", "#22c58b"),
    ] },
    { id: "water", name: "Water tank", color: "#eaf4fb", widgets: [
      ...title("Water tank", "Level and pump", INK, GREY),
      box("tank", M, 96, 200, 270, "", { min: 0, max: 100, unit: "%", decimals: 0, color: "#2b8fd9", low: 15, high: 95 }, read("level")),
      val(230, 106, 150, 80, "💧 Flow", "flow", "L/min", "#2b8fd9"), val(230, 196, 150, 80, "🛢 Volume", "litres", "L", "#2b8fd9", 0),
      lamp(230, 286, 150, 80, "Leak", "leak", "#dc3b30", "Water!", "Dry"),
      sw(M, 380, HALF, 120, "⚙ Pump", "pump", "#1f9d61"), sw(B, 380, HALF, 120, "🤖 Automatic", "auto", "#2b8fd9"),
      chart(514, 174, "Level", "level", "%", "#2b8fd9"),
    ] },
    { id: "machine", name: "Machine", color: "#edf0f2", widgets: [
      ...title("Machine 1", "Production", INK, GREY),
      lamp(M, 100, FULL, 80, "⚙ State", "run", "#1f9d61", "Running", "Stopped"),
      push(M, 194, HALF, 100, "▶ START", "start", "#1f9d61"), push(B, 194, HALF, 100, "■ STOP", "stop", "#c8372d"),
      val(M, 308, THIRD, 84, "Good", "good", "", "#1f9d61", 0), val(143, 308, THIRD, 84, "Rejected", "bad", "", "#c8372d", 0), val(266, 308, THIRD, 84, "Cycle", "cycle", "s", "#16212c"),
      slide(406, "🏎 Speed", "speed", 0, 100, "%"),
      chart(496, 126, "Pieces per minute", "rate", "", "#2f6db5"),
      push(M, 636, FULL, 56, "↺ Reset the alarm", "reset", "#5b6b78"),
    ] },
    { id: "garden", name: "Garden", color: "#edf6ea", widgets: [
      ...title("Garden", "Watering", INK, GREY),
      head(98, "Moisture of the soil", INK),
      level(126, "🍅 Bed 1", "soil1", "#3f9d4c"), level(186, "🌿 Bed 2", "soil2", "#3f9d4c"), level(246, "🌹 Bed 3", "soil3", "#3f9d4c"),
      head(314, "Valves", INK),
      sw(M, 344, THIRD, 124, "🍅 Bed 1", "valve1", "#2b8fd9"), sw(143, 344, THIRD, 124, "🌿 Bed 2", "valve2", "#2b8fd9"), sw(266, 344, THIRD, 124, "🌹 Bed 3", "valve3", "#2b8fd9"),
      slide(482, "⏱ Water for", "minutes", 1, 60, "min"),
      sw(M, 570, FULL, 72, "🤖 Automatic", "auto", "#3f9d4c"),
      push(M, 654, FULL, 50, "✋ Stop all", "stop", "#c8372d"),
    ] },
    { id: "sensors", name: "Sensors", color: "#f3f1fa", widgets: [
      ...title("Sensors", "Air in the room", INK, GREY),
      val(M, 100, FULL, 110, "🌡 Temperature", "temp", "°C", "#6a4be0"),
      val(M, 222, HALF, 90, "💧 Humidity", "humidity", "%", "#2878c8", 0), val(B, 222, HALF, 90, "🌫 CO₂", "co2", "ppm", "#1f9d61", 0, { low: null, high: 1200 }),
      val(M, 322, HALF, 90, "🧭 Pressure", "pressure", "hPa", "#b0588a", 0), val(B, 322, HALF, 90, "🔆 Light", "lux", "lx", "#c07a00", 0),
      chart(426, 180, "Temperature", "temp", "°C", "#6a4be0"),
      lamp(M, 620, FULL, 72, "🔔 Alarm", "alarm", "#dc3b30", "Look now", "All is well"),
    ] },
    // Not for a board: Save makes the tour (lib/trips.js) and its two QR codes. What is drawn
    // here shows what the people who follow will have.
    { id: "tour", name: "🚩 Follow the leader 跟隨領隊", color: "#e2ebe4", widgets: [
      box("text", M, 18, FULL, 40, "", { text: "🚩 Follow the leader", size: 28, color: INK, bold: true, align: "left" }),
      box("text", M, 58, FULL, 24, "", { text: "旅行團：所有團友在地圖上跟隨領隊", size: 16, color: GREY, bold: false, align: "left" }),
      box("map", M, 96, FULL, 300, "🚩 Where the leader is 領隊的位置", {}, read("gps")),
      val(M, 408, HALF, 84, "📏 Distance 距離", "distance", "mi", "#d9480f"), lamp(B, 408, HALF, 84, "🚩 Leader 領隊", "leader", "#1f9d61", "Here 在線", "Not here 離線"),
      push(M, 506, FULL, 90, "🎙 Hold: talk to the leader 按住說話", "talk", "#1f6b52", "1", "0"),
      box("text", M, 610, FULL, 90, "", { text: "Press Save: you get two QR codes, for the leader and for everybody who follows. 按 Save 取得兩個 QR code：領隊和團友。", size: 16, color: INK, bold: true, align: "center" }),
    ] },
  ];
  const wideTitle = (text, sub, color, soft) => [
    box("text", 30, 14, 700, 40, "", { text, size: 30, color, bold: true, align: "left" }),
    box("text", 30, 56, 700, 26, "", { text: sub, size: 15, color: soft, bold: false, align: "left" }),
    box("status", 1100, 26, 150, 38, "Board", {}, read("")),
  ];
  const gauge = (x, y, w, h, label, topic, min, max, unit, color, warn = null, alarm = null) => box("gauge", x, y, w, h, label, { min, max, unit, decimals: 0, color, warn, alarm }, read(topic));
  const WIDE = [
    { id: "home", name: "Smart home", color: "#eef2f7", widgets: [
      ...wideTitle("My home", "Front door, rooms and energy", INK, GREY),
      cam(96, 400, "🔔 Front door", "📷 Look now", 30, 500, "door/cam"),
      lamp(30, 511, 500, 90, "🔔 Doorbell", "door/bell", "#ff5d3d", "Somebody is at the door", "Nobody at the door"),
      push(30, 616, 242, 74, "🔓 Open the door", "door/lock", "#1f9d61"), sw(288, 616, 242, 74, "💡 Porch light", "door/light", "#f0a020"),
      val(550, 96, 177, 95, "🌡 Inside", "temp", "°C", "#e0662f"), val(743, 96, 177, 95, "💧 Humidity", "humidity", "%", "#2878c8", 0),
      sw(550, 206, 177, 120, "🛋 Living room", "light1", "#f0a020"), sw(743, 206, 177, 120, "🍳 Kitchen", "light2", "#f0a020"),
      sw(550, 341, 177, 120, "🛏 Bedroom", "light3", "#f0a020"), sw(743, 341, 177, 120, "🚿 Bathroom", "light4", "#f0a020"),
      sw(550, 476, 177, 120, "🔥 Heating", "heat", "#e8692c"), sw(743, 476, 177, 120, "🚗 Garage", "garage", "#2878c8"),
      slide(612, "🔆 Brightness", "dim", 0, 100, "%", 1, 550, 370),
      gauge(940, 96, 310, 265, "Power now", "power", 0, 3000, "W", "#1f9d61", 2000, 2700),
      chart(376, 160, "Last 10 minutes", "power", "W", "#1f9d61", 940, 310),
      lamp(940, 551, 310, 62, "🪟 Windows", "windows", "#ff9f43", "One is open", "All closed"),
      push(940, 628, 310, 62, "🌙 Good night: all off", "all", "#33475b", "0"),
    ] },
    { id: "bell", name: "Doorbell", color: "#101820", widgets: [
      ...wideTitle("Front door", "Who is there?", DARK, SOFT),
      cam(96, 594, "", "📷 Look now", 30, 800, "door/cam"),
      lamp(850, 96, 400, 110, "🔔 Doorbell", "door/bell", "#ff5d3d", "Somebody is at the door", "Nobody at the door"),
      push(960, 221, 180, 180, "OPEN", "door/lock", "#1f9d61"),
      sw(850, 416, 193, 110, "💡 Porch light", "door/light", "#f0a020"), sw(1057, 416, 193, 110, "🚧 Gate", "gate", "#2b8fd9"),
      val(850, 538, 193, 66, "Rings today", "door/count", "", "#5ab0ff", 0), val(1057, 538, 193, 66, "Last ring, ago", "door/ago", "min", "#5ab0ff", 0),
      slide(614, "🔊 Loudness of the bell", "door/volume", 0, 100, "%", 1, 850, 400),
    ] },
    { id: "guard", name: "Cameras and alarm", color: "#0d1117", widgets: [
      ...wideTitle("Security", "Four cameras and the alarm", DARK, SOFT),
      cam(96, 290, "1 · Front door", "📷 Look now", 30, 435, "cam1"), cam(96, 290, "2 · Garage", "📷 Look now", 480, 435, "cam2"),
      cam(400, 290, "3 · Garden", "📷 Look now", 30, 435, "cam3"), cam(400, 290, "4 · Back door", "📷 Look now", 480, 435, "cam4"),
      ...["Front door", "Garage", "Garden", "Back door"].map((name, i) => lamp(935, 96 + 73 * i, 315, 62, "🏃 " + name, "motion" + (i + 1), "#ff5d5d", "Movement", "Quiet")),
      sw(935, 390, 315, 90, "🛡 Alarm on guard", "armed", "#1f9d61"), sw(935, 492, 315, 90, "🔦 All lights", "lights", "#f0a020"),
      push(935, 594, 315, 96, "🚨 SIREN (hold)", "siren", "#c8372d", "1", "0"),
    ] },
    { id: "energy", name: "Energy", color: "#0f1b2d", widgets: [
      ...wideTitle("Energy", "Sun, house and battery", DARK, SOFT),
      val(30, 96, 293, 100, "☀ From the sun", "solar", "W", "#ffc043", 0), val(339, 96, 293, 100, "🏠 Used in the house", "power", "W", "#7cc4ff", 0),
      val(648, 96, 293, 100, "🔋 Battery", "battery", "%", "#22c58b", 0, { low: 15, high: null }), val(957, 96, 293, 100, "⚡ To the grid", "grid", "W", "#c9a6ff", 0),
      chart(211, 300, "From the sun, last 10 minutes", "solar", "W", "#ffc043", 30, 602),
      gauge(648, 211, 293, 300, "House", "power", 0, 6000, "W", "#7cc4ff", 4000, 5200),
      sw(957, 211, 293, 90, "🚗 Car charger", "car", "#22c58b"), sw(957, 316, 293, 90, "🚿 Water heater", "boiler", "#22c58b"), sw(957, 421, 293, 90, "❄ Air conditioner", "aircon", "#22c58b"),
      chart(526, 164, "Used in the house", "power", "W", "#7cc4ff", 30, 911),
      val(957, 526, 293, 75, "Made today", "solar/kwh", "kWh", "#ffc043"), val(957, 615, 293, 75, "Used today", "kwh", "kWh", "#7cc4ff"),
    ] },
    { id: "machine", name: "Machine", color: "#edf0f2", widgets: [
      ...wideTitle("Machine 1", "Production", INK, GREY),
      lamp(30, 96, 300, 90, "⚙ State", "run", "#1f9d61", "Running", "Stopped"),
      push(30, 201, 300, 110, "▶ START", "start", "#1f9d61"), push(30, 326, 300, 110, "■ STOP", "stop", "#c8372d"),
      push(30, 451, 300, 70, "↺ Reset the alarm", "reset", "#5b6b78"),
      slide(536, "🏎 Speed", "speed", 0, 100, "%", 1, 30, 300), sw(30, 627, 300, 63, "🤖 Automatic", "auto", "#2b8fd9"),
      val(350, 96, 131, 90, "Good", "good", "", "#1f9d61", 0), val(493, 96, 131, 90, "Rejected", "bad", "", "#c8372d", 0),
      val(636, 96, 131, 90, "Cycle", "cycle", "s", "#16212c"), val(779, 96, 131, 90, "Target", "target", "%", "#2f6db5", 0),
      chart(201, 235, "Pieces per minute", "rate", "", "#2f6db5", 350, 560), chart(451, 239, "Temperature of the motor", "motor", "°C", "#e0662f", 350, 560),
      gauge(930, 96, 320, 270, "Motor", "motor", 0, 120, "°C", "#1f9d61", 80, 100),
      lamp(930, 381, 320, 64, "🚧 Guard", "guard", "#ff9f43", "Open", "Closed"), lamp(930, 457, 320, 64, "📦 Material", "material", "#1f9d61", "There", "Missing"),
      lamp(930, 533, 320, 64, "🛑 Emergency stop", "estop", "#dc3b30", "Pressed", "Free"),
      val(930, 612, 320, 78, "⏱ Hours of work", "hours", "h", "#16212c", 0),
    ] },
  ];
  // The widgets of a design, with ids of their own.
  const widgetsOf = (design) => design.widgets.map((w, i) => ({ id: `${design.id}${i + 1}`, ...structuredClone(w) }));
  const api = { DESIGNS, WIDE, widgetsOf };
  if (typeof module !== "undefined") module.exports = api;
  else root.PhoneDesigns = api;
})(typeof window !== "undefined" ? window : globalThis);
