// C/C++ templates and ready-made function nodes, in plain Arduino C++.
//
// Each template fills a C/C++ node's sections (vars, setup, message, loop, error). The
// names of the nodes wired to it are filled in, and follow the wires until the code
// is edited (followTemplate):
//   {IN} {IN2}    the 1st / 2nd connected input as a number (text is converted);
//                 without inputs, the incoming value; without a 2nd input, 0
//   {RAW}         the 1st connected input as it is (text stays text)
//   {OUT} = x;    writes the 1st connected output (FLAP = x;); without outputs it
//                 becomes send(x); ({OUT2} = the 2nd output, a comment without one)
//   {ADDINS}      .add("NAME", NAME) for every connected input (JSON reports)
// The node's inputs and outputs are declared for you (see the comment at the top
// of each template), and the pins are set up by the parts they belong to, so
// there is no pinMode() and no Wire / MQTT client code: MQTT and I2C go through
// Radio in / Radio out nodes, which do the transport.
const CODE_TEMPLATES = [
  // ── Math ──
  {
    key: "times2",
    group: "MATH",
    label: "Multiply by 2",
    short: "× 2",
    help: "Sends the input times 2 (change the factor in the code).",
    message: "{OUT} = {IN} * 2;",
  },
  {
    key: "gain",
    group: "MATH",
    label: "Gain and offset (y = a·x + b)",
    short: "a·x + b",
    help: "Calibrates a reading: y = gain × x + offset.",
    vars: "float gain = 1.0;   // a\nfloat offset = 0.0; // b",
    message: "{OUT} = {IN} * gain + offset;",
  },
  {
    key: "map",
    group: "MATH",
    label: "Map and limit a range (0–4095 → 0–180)",
    short: "Map range",
    help: "Arduino map() with the input kept inside its range, e.g. a potentiometer to a servo angle.",
    vars: "const long IN_MIN = 0, IN_MAX = 4095;\nconst long OUT_MIN = 0, OUT_MAX = 180;",
    message: "long x = constrain((long){IN}, IN_MIN, IN_MAX);\n{OUT} = map(x, IN_MIN, IN_MAX, OUT_MIN, OUT_MAX);",
  },
  {
    key: "ctof",
    group: "MATH",
    label: "°C → °F",
    short: "°C → °F",
    help: "Converts a temperature from Celsius to Fahrenheit.",
    message: "{OUT} = {IN} * 9.0 / 5.0 + 32.0;",
  },
  {
    key: "diff",
    group: "MATH",
    label: "Difference of two inputs",
    short: "A − B",
    help: "Sends input 1 minus input 2 each time either changes (wire two inputs).",
    message: "{OUT} = {IN} - {IN2};",
  },
  // ── Signals ──
  {
    key: "average",
    group: "SIGNALS",
    label: "Moving average (last 10 values)",
    short: "Average",
    help: "Smooths a noisy reading: the average of the last N values.",
    vars: "const int N = 10;\nfloat samples[N];\nint next = 0, filled = 0;\nfloat total = 0;",
    message:
      "float x = {IN};\nif (filled == N) total -= samples[next]; else filled++;\nsamples[next] = x;\ntotal += x;\nnext = (next + 1) % N;\n{OUT} = total / filled;",
  },
  {
    key: "hysteresis",
    group: "SIGNALS",
    label: "On / off with hysteresis (thermostat)",
    short: "Hysteresis",
    help: "Switches on above one level and off below a lower one, so it does not chatter around a single threshold.",
    vars: "float onAbove = 30.0;  // switch on above this\nfloat offBelow = 28.0; // switch off below this\nbool on = false;",
    message:
      "float x = {IN};\nif (!on && x > onAbove) on = true;\nelse if (on && x < offBelow) on = false;\n{OUT} = on;",
  },
  {
    key: "deadband",
    group: "SIGNALS",
    label: "Send only on change (deadband)",
    short: "On change",
    help: "Passes a value on only when it moved at least the deadband since the last one sent.",
    vars: "float last = NAN;\nfloat deadband = 0.5; // smallest change worth sending",
    message: "float x = {IN};\nif (isnan(last) || fabs(x - last) >= deadband) {\n  last = x;\n  {OUT} = x;\n}",
  },
  {
    key: "minmax",
    group: "SIGNALS",
    label: "Minimum / maximum since start",
    short: "Min / max",
    help: 'Sends {"min":…,"max":…,"now":…} for every value.',
    vars: "float lo = NAN, hi = NAN;",
    message:
      'float x = {IN};\nif (isnan(lo) || x < lo) lo = x;\nif (isnan(hi) || x > hi) hi = x;\n{OUT} = Json().add("min", lo).add("max", hi).add("now", x);',
  },
  {
    key: "edges",
    group: "SIGNALS",
    label: "Count rising edges (presses, pulses)",
    short: "Count edges",
    help: "Counts each change from 0 to 1 (a button press, a pulse) and sends the count.",
    vars: "bool was = false;\nunsigned long count = 0;",
    message: "bool now = {IN};\nif (now && !was) {\n  count++;\n  {OUT} = count;\n}\nwas = now;",
  },
  {
    key: "signalLost",
    group: "SIGNALS",
    label: "Signal lost (onError, report to the terminal)",
    short: "Signal lost",
    help: "Passes the value on; when an input sends nothing for 5 s, prints NoSignalDetected in the terminal and sends 0. For inputs that send regularly (a button sends only when pressed).",
    vars: "unsigned long signalTimeout = 5000; // ms without a value = NoSignalDetected",
    message: "{OUT} = {IN};",
    error: 'message(errorText + " " + from); // to the terminal\nif (errorText == "NoSignalDetected") {OUT} = 0;',
  },
  // ── Logic (instead of the Threshold, Compare and Logic nodes) ──
  {
    key: "threshold",
    group: "LOGIC",
    label: "Threshold (1 from a level, else 0)",
    short: "Threshold",
    help: "Sends 1 when the input is at or above the level, else 0, for every value.",
    vars: "float level = 25.0; // on from this value",
    message: "{OUT} = {IN} >= level;\n// To pass the value itself on instead:  if ({IN} >= level) send({IN});",
  },
  {
    key: "compare",
    group: "LOGIC",
    label: "Compare text (pass on when equal)",
    short: "Compare",
    help: "Passes the incoming text on only when it equals the wanted text, e.g. on. For numbers: if (value.toFloat() > 30)",
    vars: "String wanted = \"on\";",
    message: "if (value == wanted) {\n  {OUT} = value;\n}",
  },
  {
    key: "gate",
    group: "LOGIC",
    label: "AND / OR / XOR of two inputs",
    short: "AND / OR / XOR",
    help: "Combines two on / off inputs (wire two). AND as it is; the other gates are in the comment.",
    message: "bool a = {IN};\nbool b = {IN2};\n// OR: a || b   XOR: a != b   NAND: !(a && b)   NOR: !(a || b)   NOT: !a\n{OUT} = a && b;",
  },
  {
    key: "latch",
    group: "LOGIC",
    label: "SR latch (input 1 sets, input 2 resets)",
    short: "SR latch",
    help: "Input 1 switches it on, input 2 off; it holds in between. With both on, reset wins (wire two inputs).",
    vars: "bool on = false;",
    message: "bool setIn = {IN};\nbool resetIn = {IN2};\nif (resetIn) on = false;\nelse if (setIn) on = true;\n{OUT} = on;",
  },
  {
    key: "toggle",
    group: "LOGIC",
    label: "Toggle (each press switches on / off)",
    short: "Toggle",
    help: "Each change of the input from 0 to 1 flips the output.",
    vars: "bool was = false;\nbool on = false;",
    message: "bool now = {IN};\nif (now && !was) {\n  on = !on;\n  {OUT} = on;\n}\nwas = now;",
  },
  {
    key: "onDelay",
    group: "LOGIC",
    label: "On-delay timer (TON)",
    short: "On-delay",
    help: "Sends 1 once the input has been on for the time, and 0 as soon as it goes off.",
    vars: "bool was = false, on = false;",
    message: "bool now = {IN};\nif (now && !was) startTimer(\"delay\", 1000); // ms\nif (!now) {\n  stopTimer(\"delay\");\n  if (on) {OUT} = 0;\n  on = false;\n}\nwas = now;",
    loop: "if (timerDone(\"delay\")) {\n  on = true;\n  {OUT} = 1;\n}",
  },
  {
    key: "offDelay",
    group: "LOGIC",
    label: "Off-delay timer (TOF)",
    short: "Off-delay",
    help: "Sends 1 as soon as the input is on, and 0 the time after it went off.",
    vars: "bool was = false, on = false;",
    message: "bool now = {IN};\nif (!now && was) startTimer(\"delay\", 1000); // ms\nif (now) {\n  stopTimer(\"delay\");\n  if (!on) {OUT} = 1;\n  on = true;\n}\nwas = now;",
    loop: "if (timerDone(\"delay\")) {\n  on = false;\n  {OUT} = 0;\n}",
  },
  {
    key: "pulse",
    group: "LOGIC",
    label: "Pulse timer (TP)",
    short: "Pulse",
    help: "Each change of the input from 0 to 1 gives a 1 for the time, then 0. Inputs during the pulse change nothing.",
    vars: "bool was = false;",
    message: "bool now = {IN};\nif (now && !was && !timerOn(\"pulse\")) {\n  {OUT} = 1;\n  startTimer(\"pulse\", 500); // ms\n}\nwas = now;",
    loop: "if (timerDone(\"pulse\")) {OUT} = 0;",
  },
  // ── Timing ──
  {
    key: "every",
    group: "TIMING",
    label: "Send every second",
    short: "Every 1 s",
    help: "Counts up once a second from loop(), with every(1000) instead of delay(), so the board keeps running.",
    vars: "unsigned long ticks = 0;",
    loop: "if (every(1000)) { // ms\n  ticks++;\n  {OUT} = ticks;\n}",
  },
  {
    key: "jsonEvery",
    group: "TIMING",
    label: "JSON message every second (text, numbers, arrays)",
    short: "JSON every 1 s",
    help: "Once a second sends one JSON message with text, numbers, true / false, an int array, a text array and the latest value of every connected input. With every(1000) instead of delay(), so the board keeps running.",
    vars:
      'String device = "board1";           // text\nint count = 0;                      // whole number\nfloat level = 21.5;                 // decimal number\nbool active = true;                 // true / false\nint readings[] = {10, 20, 30};      // int array\nString tags[] = {"lab", "floor 1"}; // text array\nJson json;                          // the JSON variable',
    loop:
      'if (every(1000)) { // ms between messages\n  count++;\n  json = Json(); // empty it: add() only adds\n  json.add("device", device);\n  json.add("count", count);\n  json.add("level", level, 1); // 1 decimal place\n  json.add("active", active);\n  json.add("readings", readings);\n  json.add("tags", tags);\n  json{ADDINS}; // the connected inputs\n  {OUT} = json;\n}',
  },
  {
    key: "blink",
    group: "TIMING",
    label: "Blink / two-state machine",
    short: "Blink",
    help: "Sends 1 and 0 in turn: on for half a second, off for one and a half. A starting point for a state machine.",
    vars: "bool on = false;",
    setup: "startTimer(\"next\", 1500);",
    loop: "if (timerDone(\"next\")) {\n  on = !on;\n  {OUT} = on;\n  startTimer(\"next\", on ? 500 : 1500); // ms on : ms off\n}",
  },
  // ── JSON ──
  {
    key: "jsonValue",
    group: "JSON",
    label: "JSON → value (pick out one field)",
    short: "JSON → value",
    help: 'Takes one field out of a JSON message and sends only its value: {"sum":true} → true, {"temp":21.5} → 21.5. Set the field name in the code. Wire it between JSON (MQTT, a C/C++ node) and an LED, relay or number input.',
    vars: 'const char* field = "sum"; // the field to send; inside another: "sensor.temp", in a list: "list[0]"',
    message: "if (jsonHas(value, field)) { // without the field: nothing is sent\n  {OUT} = jsonText(value, field);\n}\n// As 1 / 0: jsonBool(value, field)   as a number: jsonNumber(value, field)",
  },
  // ── MQTT (through Radio in / Radio out nodes) ──
  {
    key: "mqttJson",
    group: "MQTT",
    label: "MQTT: publish a JSON message",
    short: "MQTT JSON",
    help: 'Wire the output to a Radio out (MQTT) node: its topic decides where {"value":…,"uptime":…} goes.',
    message: '{OUT} = Json().add("value", {RAW}).add("uptime", (long)(millis() / 1000));',
  },
  {
    key: "mqttReport",
    group: "MQTT",
    label: "MQTT: report all inputs every 10 s",
    short: "MQTT report",
    help: "Every 10 seconds sends one JSON message with the latest value of every connected input. Wire the output to a Radio out (MQTT) node.",
    loop: "if (every(10000)) {OUT} = Json(){ADDINS}; // ms",
  },
  {
    key: "mqttCommand",
    group: "MQTT",
    label: "MQTT: commands in (on / off / set)",
    short: "MQTT command",
    help: 'Wire a Radio in (MQTT) node into it. Understands on, off, or JSON such as {"cmd":"set","level":42}.',
    message:
      '// value is the MQTT payload: on, off, or {"cmd":"set","level":42}.\nString cmd = jsonHas(value, "cmd") ? jsonText(value, "cmd") : value;\ncmd.trim();\ncmd.toLowerCase();\nif (cmd == "on") {OUT} = 1;\nelse if (cmd == "off") {OUT} = 0;\nelse if (cmd == "set") {OUT} = jsonNumber(value, "level");',
  },
  // ── I2C between chips (through Radio in / Radio out nodes, protocol I2C) ──
  // (listed: false = not in FUNCTIONS: it is chosen at the part itself, extras.js. A box
  // of an older flow keeps its code, and the code editor still offers it.)
  {
    key: "allOn",
    listed: false,
    group: "LOGIC",
    label: "All of them on",
    short: "All on",
    help: "Sends 1 while every one of its inputs is on, else 0 (AND).",
    vars: "const int inputs = 2;\nString names[8]; // where each value came from\nbool on[8];      // its latest value\nint count = 0;",
    message:
      "int at = 0;\nwhile (at < count && names[at] != from) at++;\nif (at < 8) {\n  if (at == count) count++;\n  names[at] = from;\n  on[at] = {IN} != 0;\n  int lit = 0;\n  for (int i = 0; i < count; i++) if (on[i]) lit++;\n  {OUT} = lit >= inputs;\n}",
  },
  {
    key: "anyOn",
    listed: false,
    group: "LOGIC",
    label: "Any one of them on",
    short: "Any on",
    help: "Sends 1 while at least one of its inputs is on, else 0 (OR).",
    vars: "String names[8]; // where each value came from\nbool on[8];      // its latest value\nint count = 0;",
    message:
      "int at = 0;\nwhile (at < count && names[at] != from) at++;\nif (at < 8) {\n  if (at == count) count++;\n  names[at] = from;\n  on[at] = {IN} != 0;\n  int lit = 0;\n  for (int i = 0; i < count; i++) if (on[i]) lit++;\n  {OUT} = lit >= 1;\n}",
  },
  {
    key: "blinkOn",
    listed: false,
    group: "TIMING",
    label: "Blink while on",
    short: "Blink while on",
    help: "While the input is on it sends 1 and 0 in turn, every half second. Off: 0.",
    vars: "bool lit = false;",
    message: "bool now = {IN};\nif (now && !timerOn(\"blink\")) {\n  lit = true;\n  {OUT} = 1;\n  startTimer(\"blink\", 500); // ms\n}\nif (!now) {\n  stopTimer(\"blink\");\n  lit = false;\n  {OUT} = 0;\n}",
    loop: "if (timerDone(\"blink\")) {\n  lit = !lit;\n  {OUT} = lit;\n  startTimer(\"blink\", 500); // ms\n}",
  },
  {
    key: "stamp",
    listed: false,
    group: "FILES",
    label: "Time and name in front",
    short: "Time in front",
    help: "Seconds since start, the name of the box it came from and the value, with commas: 12.5,TEMP,21.5. A spreadsheet opens such lines.",
    message: '{OUT} = String(millis() / 1000.0, 1) + "," + from + "," + value;',
  },
  {
    // (a sentence, nextstep.js: the sign and the number are filled in there)
    key: "when",
    listed: false,
    group: "LOGIC",
    label: "When it is more or less than a number",
    short: "When",
    help: "Compares each number with the level: 1 when it is so, 0 when not.",
    vars: "float level = 30.0; // the number to compare with",
    message: "bool yes = {IN} > level;\n{OUT} = yes;",
  },
  {
    // (a sentence, nextstep.js: the colours and the question are filled in there)
    key: "colour",
    listed: false,
    group: "LOGIC",
    label: "A colour for the RGB LED",
    short: "Colour",
    help: "Sends one of two colours to the RGB LED.",
    vars: 'String yes = "green"; // the colour when it is so\nString no = "off";    // and when it is not',
    message: "bool now = true;\nsend(now ? yes : no);",
  },
  {
    key: "invert",
    listed: false,
    group: "LOGIC",
    label: "Turn it round",
    short: "Turned round",
    help: "0 becomes 1 and 1 becomes 0. A button to GND gives 0 while it is pressed: after this, pressed = 1.",
    message: "{OUT} = {IN} == 0;",
  },
  {
    key: "packAll",
    listed: false,
    group: "JSON",
    label: "Several values in one message",
    short: "All in one message",
    help: 'Remembers the latest value of every box wired into it and sends them together, each by the name of its box: {"TEMP":"21.5","HUM":"48"}. The other side takes one out by that name. At most 8 values; over I2C at most 120 characters.',
    vars: "String names[8];  // the box each value came from\nString values[8]; // its latest value\nint count = 0;",
    message:
      "int at = 0;\nwhile (at < count && names[at] != from) at++;\nif (at < 8) {\n  if (at == count) count++;\n  names[at] = from;\n  values[at] = value;\n  Json all;\n  for (int i = 0; i < count; i++) all.add(names[i].c_str(), values[i]);\n  {OUT} = all;\n}",
  },
  {
    key: "listValue",
    listed: false,
    group: "JSON",
    label: "One value out of a list with commas",
    short: "One of a list",
    help: 'From a text such as "21.50,48.00" it sends only one value: the first, the second … Without that many values nothing is sent.',
    vars: "const int which = 1; // Which value, 1 = the first",
    message:
      "String rest = value;\nint skip = which - 1;\nwhile (skip > 0 && rest.indexOf(',') >= 0) {\n  rest = rest.substring(rest.indexOf(',') + 1);\n  skip--;\n}\nif (skip == 0) {\n  if (rest.indexOf(',') >= 0) rest = rest.substring(0, rest.indexOf(','));\n  rest.trim();\n  {OUT} = rest;\n}",
  },
  {
    key: "i2cSend",
    listed: false,
    group: "I2C",
    label: "I2C: send two values to another chip",
    short: "I2C send",
    help: 'Packs the inputs as text "21.50,48.00". Wire the output to a Radio out node with protocol I2C; the other chip reads it with a Radio in (I2C) and "I2C: read the packet".',
    message: '{OUT} = String((float){IN}, 2) + "," + String((float){IN2}, 2);',
  },
  {
    key: "i2cParse",
    listed: false,
    group: "I2C",
    label: "I2C: read a packet from another chip",
    short: "I2C read",
    help: 'Wire a Radio in (I2C) node into it: splits "21.50,48.00" and writes the first value to output 1 and the second to output 2.',
    message:
      '// value is the text a Radio in (I2C) node received, e.g. "21.50,48.00".\nint comma = value.indexOf(\',\');\nfloat first = value.substring(0, comma).toFloat();\nfloat second = comma < 0 ? 0 : value.substring(comma + 1).toFloat();\n{OUT} = first;\n{OUT2} = second;',
  },
  // ── Files on an SD card (the SD card part; lib/sdfw.js) ──
  {
    key: "fileLog",
    group: "FILES",
    label: "Log each value to a CSV file (time, value)",
    short: "SD: log to CSV",
    help: "Adds one line per value to /log.csv on the SD card: seconds since start, a comma, the value. Needs an SD card part (＋ Add part → PORTS). Open the file on a PC in a spreadsheet.",
    vars: 'const char* LOG_FILE = "/log.csv";',
    message:
      'String line = String(millis() / 1000.0, 1) + "," + value +"\\n";\nif (!fileAppend(LOG_FILE, line)) message("not written: is the SD card in?");',
  },
  {
    key: "fileLogAll",
    group: "FILES",
    label: "Log all inputs every 10 s (JSON lines)",
    short: "SD: log inputs",
    help: 'Every 10 seconds adds one line to /data.jsonl: {"t":seconds, and the latest value of every connected input}. Needs an SD card part.',
    vars: 'const char* LOG_FILE = "/data.jsonl";',
    loop: 'if (every(10000)) { // ms\n  Json row = Json().add("t", (long)(millis() / 1000)){ADDINS};\n  fileAppend(LOG_FILE, row.text() + "\\n");\n}',
  },
  {
    key: "fileLogLimit",
    group: "FILES",
    label: "Log with a size limit (a new file above 1 MB)",
    short: "SD: log, limited",
    help: "As Log to CSV, but when /log.csv grows over MAX_BYTES it is renamed to /log-old.csv (replacing the older one) and a new file starts, so the card never fills up. Needs an SD card part.",
    vars: 'const char* LOG_FILE = "/log.csv";\nconst char* OLD_FILE = "/log-old.csv";\nconst long MAX_BYTES = 1000000;',
    message:
      'if (fileSize(LOG_FILE) > MAX_BYTES) {\n  fileRemove(OLD_FILE);\n  fileRename(LOG_FILE, OLD_FILE); // the full log keeps its lines under the old name\n}\nfileAppend(LOG_FILE, String(millis() / 1000.0, 1) + "," + value +"\\n");',
  },
  {
    key: "fileRemember",
    group: "FILES",
    label: "Remember a value across restarts",
    short: "SD: remember value",
    help: "Saves each value it gets to /saved.txt and sends it on; after a restart it sends the saved value once, so a set point or a mode survives a power cut. Needs an SD card part.",
    vars: 'const char* SAVED = "/saved.txt";',
    setup: "String saved = fileRead(SAVED);\nif (saved.length()) {OUT} = saved; // the value from before the restart",
    message: "fileWrite(SAVED, value);\n{OUT} = value;",
  },
  {
    key: "fileBoots",
    group: "FILES",
    label: "Count restarts (a number in a file)",
    short: "SD: count restarts",
    help: "At every start reads /boots.txt, adds 1, writes it back and sends the count. Needs an SD card part.",
    vars: 'const char* COUNT_FILE = "/boots.txt";\nlong boots = 0;',
    setup: "boots = fileRead(COUNT_FILE).toInt() + 1;\nfileWrite(COUNT_FILE, boots);\n{OUT} = boots;",
    message: "{OUT} = boots; // any message: the count again",
  },
  {
    key: "fileSettings",
    group: "FILES",
    label: "Settings from a JSON file on the card",
    short: "SD: JSON settings",
    help: 'Reads /config.json at start, e.g. {"threshold": 30}, so the setting changes without a new upload: edit the file on a PC. Sends 1 while the input is above the threshold, else 0. Needs an SD card part.',
    vars: 'const char* CONFIG = "/config.json";\nfloat threshold = 30; // when the file has none',
    setup:
      'String cfg = fileRead(CONFIG);\nif (jsonHas(cfg, "threshold")) threshold = jsonNumber(cfg, "threshold");\nelse if (!fileExists(CONFIG)) fileWrite(CONFIG, Json().add("threshold", threshold)); // an example to edit\nmessage(String("threshold ") + threshold);',
    message: "{OUT} = {IN} > threshold;",
  },
  {
    key: "fileLines",
    group: "FILES",
    label: "Read a file line by line (one line per message)",
    short: "SD: read lines",
    help: "Each message it gets sends the next line of /lines.txt (from the first again after the last), e.g. a list of commands or set points. Needs an SD card part.",
    vars: 'const char* LINES = "/lines.txt";\nlong next = 0;',
    message: "if (next >= fileLines(LINES)) next = 0;\nString line = fileReadLine(LINES, next++);\nif (line.length()) {OUT} = line;",
  },
  {
    key: "fileList",
    group: "FILES",
    label: "List the files, read one",
    short: "SD: list files",
    help: 'A message "list" (or nothing) sends the names on the card, comma separated; a message with a file name, e.g. /log.csv, sends that file\'s text (at most 16 KB). Needs an SD card part.',
    message: 'if (!sdReady()) { {OUT} = "no SD card"; return; }\nif (value == "" || value == "list") {OUT} = fileList("/");\nelse if (fileExists(value)) {OUT} = fileRead(value);\nelse {OUT} = String("no file ") + value;',
  },
];
const TEMPLATE_GROUPS = { MATH: "Math", SIGNALS: "Signals", LOGIC: "Logic", TIMING: "Timing", JSON: "JSON", MQTT: "MQTT", I2C: "I2C (chip to chip)", FILES: "Files (SD card)" };

// The nodes wired to n, as the code sees them: { ins: [{ type, name, label }], outs }.
// One wired both in and out is an input (codeWires in app.js; send() still reaches it).
const templateNote = (s) => String(s ?? "").replace(/[\r\n\\]+/g, " ").replace(/\?\?/g, "?"); // (a \ would join the next line)
function templateWires(n) {
  if (!n) return { ins: [], outs: [] };
  const { ins, outs } = codeWires(n);
  const of = (m) => ({ type: varTypeOf(m), name: m.name, label: templateNote(m.label) });
  return { ins: ins.map(of), outs: outs.map(of) };
}
// The template's code for node n, with the names of the nodes wired to it.
const fillCodeTemplate = (t, n) => fillTemplateWires(t, templateWires(n));
function fillTemplateWires(t, { ins, outs }) {
  // An input as a number: its variable (converted when it is text), or the incoming value.
  const number = (m) => (m.type === "String" ? `${m.name}.toFloat()` : m.name);
  const in1 = ins[0] ? number(ins[0]) : "value.toFloat()";
  const in2 = ins[1] ? number(ins[1]) : "0 /* wire a second input */";
  const fill = (code) =>
    String(code || "")
      .replaceAll("{IN2}", in2)
      .replaceAll("{IN}", in1)
      .replaceAll("{RAW}", ins[0]?.name || "value.toFloat()")
      .replaceAll(
        "{ADDINS}",
        ins.length
          ? ins.map((m) => `.add("${m.name}", ${m.name})`).join("")
          : '.add("uptime", (long)(millis() / 1000))',
      )
      .replace(/\{OUT(2?)\} = ([^;]+);/g, (_, two, expr) => {
        const o = outs[two ? 1 : 0];
        if (o) return `${o.name} = ${expr};`;
        return two ? `(void)${expr}; // wire a second output: it gets ${expr}` : `send(${expr});`;
      });
  // What is wired, at the top of the variables (types and names declared for you).
  const head = [
    `// ${t.label}. ${t.help}`,
    ...ins.map((m) => `// in:  ${m.type} ${m.name}  ← ${m.label}`),
    ...outs.map((m) => `// out: ${m.name}  → ${m.label}`),
  ].join("\n");
  return {
    vars: head + (t.vars ? "\n" + fill(t.vars) : ""),
    setup: fill(t.setup),
    message: fill(t.message),
    loop: fill(t.loop),
    error: fill(t.error),
  };
}
// The template node n was filled with, while its code is still exactly that: the
// comment at the top names the template and the wires it was filled in for.
function templateOf(n) {
  const lines = String(n.config.vars || "").split("\n");
  const t = CODE_TEMPLATES.find((x) => lines[0] === `// ${x.label}. ${x.help}`);
  if (!t) return null;
  const wires = { ins: [], outs: [] };
  for (const line of lines.slice(1)) {
    const i = /^\/\/ in:  (\w+) (\w+)  ← (.*)$/.exec(line);
    const o = /^\/\/ out: (\w+)  → (.*)$/.exec(line);
    if (i) wires.ins.push({ type: i[1], name: i[2], label: i[3] });
    else if (o) wires.outs.push({ name: o[1], label: o[2] });
    else break;
  }
  const was = fillTemplateWires(t, wires);
  const same = (key) => String(n.config[key] ?? "").trimEnd() === was[key].trimEnd();
  return Object.keys(was).every(same) ? t : null;
}
// After a wire changed: the template's code for the wires as they are now.
function followTemplate(n) {
  const t = templateOf(n);
  if (t) Object.assign(n.config, fillCodeTemplate(t, n));
  return !!t;
}
// The template chooser in a C/C++ node's Properties and code editor.
function codeTemplatePicker(n, after) {
  const label = el("label", "", "Template");
  const select = el("select");
  const first = el("option", "", "Choose a template to fill in the code…");
  first.value = "";
  select.append(first);
  const wires = el("option", "", "From the wires (inputs → outputs)");
  wires.value = "wires";
  select.append(wires);
  for (const [group, title] of Object.entries(TEMPLATE_GROUPS)) {
    const g = el("optgroup");
    g.label = title;
    for (const t of CODE_TEMPLATES.filter((t) => t.group === group)) {
      const o = el("option", "", t.label);
      o.value = t.key;
      o.title = t.help;
      g.append(o);
    }
    select.append(g);
  }
  select.onchange = () => {
    const key = select.value;
    select.value = "";
    if (!key) return;
    if (!codeUntouched(n) && !templateOf(n) && !confirm("Replace this node's code with the template?")) return;
    remember("C/C++ template");
    const t = CODE_TEMPLATES.find((x) => x.key === key);
    Object.assign(n.config, t ? { trigger: "message", ...fillCodeTemplate(t, n) } : codeTemplate(n));
    if (t && n.label === catalog.arduino.label) n.label = t.short;
    changed();
    render();
    after();
  };
  label.append(select);
  return label;
}
// Under a C/C++ node's code: the ready-made functions, and the few words of C++ that the
// templates and examples use, for whoever has not programmed before.
const CODE_WORDS = [
  ["Variable", "A box with a name that keeps a value: int count = 0; makes one, count = 5; puts 5 in it, count++; adds 1. The nodes wired into this one are variables already.", ""],
  ["Kinds of values", "bool: on or off (true / false). int: a whole number. float: a number with decimals. String: text, written in quotes.", 'bool lampOn = false;\nfloat temp = 21.5;\nString name = "Pump 1";'],
  ["if … else", "Does something only when it is true. == means “is equal to”, && “and”, || “or”, ! “not”.", 'if (TEMP > 30 && !DOOR) FAN = 1;\nelse FAN = 0;'],
  ["Sending", "Write the name of a node wired after this one, = and the value. send(x) goes to all of them.", 'LED = 1;\nsend("hello");'],
  ["When it runs", "“onChange()” runs when a value coming in is a new one, “onMessage()” each time one comes in, also the same again (use one of the two), “setup()” once at the start, and “loop()” all the time, many times a second. So nothing there may wait: use every() or a timer.", "if (every(1000)) send(++count);"],
  ["Function", "A piece of code with a name, to use again and again. The ready-made ones above are functions; you can write your own in the variables.", "float half(float x) { return x / 2; }"],
  ["JSON", "Text that holds several values, each with a name: {\"temp\": 21.5, \"on\": true}. One message can so carry everything at once.", 'float t = jsonNumber(value, "temp"); // read\nsend(Json().add("temp", t).add("on", true)); // write'],
  ["C++", "The language of these lines. Every line ends with ; and { } keep lines together. What follows // is a note for people: the board skips it.", ""],
];
function codeGuide() {
  const row = (name, what, code) => {
    const p = el("p", "code-word");
    p.append(el("b", "", name), document.createTextNode(" " + what));
    if (code) p.append(el("pre", "", code));
    return p;
  };
  const made = el("details", "code-guide");
  made.append(el("summary", "", "Ready-made functions (nothing to include)"));
  for (const g of catalog.arduino.functions || []) {
    made.append(el("p", "code-group", g.title));
    for (const [name, what] of Object.entries(g.names)) {
      const p = el("p", "code-word");
      p.append(el("code", "", name), document.createTextNode(" " + what));
      made.append(p);
    }
  }
  const words = el("details", "code-guide");
  words.append(el("summary", "", "New to code? Variable, if, JSON, C++ in a few words"));
  for (const w of CODE_WORDS) words.append(row(...w));
  return [made, words];
}
// FUNCTIONS in the node library: C/C++ nodes with a template already filled in.
function functionPalette() {
  const box = $("palette");
  const c = catalog.arduino;
  if (!c) return; // the catalog is not loaded yet (buildPalette runs again then)
  box.append(el("div", "group-label", "FUNCTIONS (C/C++)"));
  for (const t of CODE_TEMPLATES) {
    if (t.listed === false) continue;
    const b = el("button", "palette-node function-node");
    b.dataset.type = "arduino";
    b.style.cssText = `--color:${c.color};--tint:${c.tint}`;
    b.title = b.dataset.help = `${t.label}: ${t.help}`; // (updatePalette keeps it)
    b.append(el("span", "node-icon", c.icon), el("b", "", t.short), el("span", "", "+"));
    b.onclick = () => {
      remember(`add ${t.short}`);
      const n = {
        id: newNodeId(),
        ...(flow.tabs ? { tab: currentTab } : {}),
        type: "arduino",
        label: t.short,
        ...freeSpot(),
        config: {},
      };
      Object.assign(n.config, fillCodeTemplate(t, null));
      n.name = autoName(n);
      flow.nodes.push(n);
      selected = n.id;
      selectedLink = null;
      changed();
      render();
      clearOfOthers(n);
      showNodesInView([n]);
      showNode();
    };
    box.append(b);
  }
}
