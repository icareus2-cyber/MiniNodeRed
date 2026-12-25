// Ready-made functions for C/C++ nodes: every(), timers, ping tests, machines …
//
// A node gets a group of them by using one of its functions: nothing to include. The
// functions are C++ text themselves, put before the node's own variables, so the board
// (lib/nodes.js) and the PC simulator (lib/cppsim.js, which reads plain C++ without
// pointers or classes) run the very same code. Names that the node declares itself win:
// then that group is left out.
//
// names: what a node may use, { name: help }. The help is shown in the C/C++ node's help
// and README. Everything else in the text starts with "mf".
const GROUPS = [
  {
    id: "time",
    title: "Time",
    names: {
      "every(ms)": "true once every so many milliseconds: if (every(1000)) … in loop",
      "startTimer(name, ms)": 'starts (or starts again) a timer with a name of yours: startTimer("lamp", 80)',
      "timerDone(name)": "true once, when that timer is over: ask it in loop",
      "timerOn(name)": "is that timer still running?",
      "stopTimer(name)": "stops it: timerDone will not come",
    },
    // every(ms) keeps the time of each place it is written: prepare() numbers them.
    code: ({ places: count }) => `${count ? `unsigned long mfEveryAt[${count}];
bool mfEvery(int place, unsigned long ms) {
  if (millis() - mfEveryAt[place] < ms) return false;
  mfEveryAt[place] = millis();
  return true;
}
` : ""}String mfTimerName[8];
unsigned long mfTimerFrom[8];
unsigned long mfTimerMs[8];
bool mfTimerRuns[8];
int mfTimer(const String& name) {
  int k = 0;
  while (k < 7 && mfTimerName[k].length() && mfTimerName[k] != name) k++;
  mfTimerName[k] = name;
  return k;
}
void startTimer(const String& name, unsigned long ms) {
  int k = mfTimer(name);
  mfTimerFrom[k] = millis();
  mfTimerMs[k] = ms;
  mfTimerRuns[k] = true;
}
void stopTimer(const String& name) { mfTimerRuns[mfTimer(name)] = false; }
bool timerOn(const String& name) {
  int k = mfTimer(name);
  return mfTimerRuns[k] && millis() - mfTimerFrom[k] < mfTimerMs[k];
}
bool timerDone(const String& name) {
  int k = mfTimer(name);
  if (!mfTimerRuns[k] || millis() - mfTimerFrom[k] < mfTimerMs[k]) return false;
  mfTimerRuns[k] = false;
  return true;
}
`,
  },
  {
    id: "ping",
    title: "Ping (does a message come back, and how fast?)",
    names: {
      "pingNext()": 'the next ping to send, as text: {"seq":1,"t":1234} (its number and this board\'s time)',
      "pingBack(text)": "a text came back: true when it is a ping of this board, not counted before",
      "pingMs()": "how long the last one took, in milliseconds",
      "pingResult()": 'all of it as JSON: {"seq":…,"rtt_ms":…,"received":…,"lost":…}',
      "pingSilent(ms)": "true once, when nothing came back for that long: ask it in loop",
    },
    code: ({ all }) => `const bool mfPingSends = ${/\bpingNext\b/.test(all)}; // does this node send them itself?
unsigned long mfPingSeq = 0; // sent by this node
unsigned long mfPingSentAt = 0;
bool mfPingWaits = false; // sent, and not back yet
unsigned long mfPingLast = 0; // number of the last one that came back
unsigned long mfPingAt = 0; // and when
unsigned long mfPingTook = 0;
unsigned long mfPingGot = 0;
unsigned long mfPingLost = 0;
bool mfPingTold = false; // pingSilent() said so
String pingNext() {
  mfPingSeq++;
  if (!mfPingWaits) mfPingSentAt = millis();
  mfPingWaits = true;
  mfPingTold = false;
  return Json().add("seq", mfPingSeq).add("t", millis()).text();
}
bool pingBack(const String& text) {
  long n = (long)jsonNumber(text, "seq");
  if (n <= 0) return false;
  unsigned long seq = n;
  unsigned long sent = (unsigned long)jsonNumber(text, "t");
  // Twice the same, or from before this board started again.
  if ((seq == mfPingLast && mfPingGot > 0) || sent > millis()) return false;
  if (mfPingLast && seq > mfPingLast + 1) mfPingLost += seq - mfPingLast - 1; // a gap
  mfPingLast = seq;
  mfPingAt = millis();
  mfPingTook = millis() - sent;
  mfPingGot++;
  mfPingWaits = false;
  mfPingTold = false;
  return true;
}
unsigned long pingMs() { return mfPingTook; }
Json pingResult() {
  return Json().add("seq", mfPingLast).add("rtt_ms", mfPingTook).add("received", mfPingGot).add("lost", mfPingLost);
}
bool pingSilent(unsigned long ms) {
  if (mfPingTold) return false;
  if (mfPingSends) {
    if (!mfPingWaits || millis() - mfPingSentAt <= ms) return false;
  } else if (millis() < 5000 || millis() - mfPingAt <= ms) return false;
  mfPingWaits = false;
  mfPingTold = true;
  return true;
}
`,
  },
  {
    id: "text",
    title: "Text",
    names: {
      "checksum(text)": "a number (0 to 65535) made from a text: the same on both sides = it arrived unchanged",
    },
    code: () => `unsigned long checksum(const String& text) {
  unsigned long h = 0;
  for (unsigned int i = 0; i < text.length(); i++) h = (h * 31 + (uint8_t)text[i]) & 0xFFFF;
  return h;
}
`,
  },
  {
    id: "machine",
    title: "Machine (devices with a loopback and a limit input, buttons, lamps, alarm)",
    names: {
      "machineDevice(n, name, seconds, home, loopback, limit)":
        "in setup: device n, the longest time to its limit (0 = any), whether the limit must open again between two moves, and which of its two inputs are wired",
      "machineButton(n, command, hold)": "in setup: button n gives this command (hold: 1 when pressed, 0 when let go)",
      "machineSensor(n)": "in setup: sensor n is wired",
      "machineMessage(from, value)": "in On message: reads the inputs, the buttons and the commands of the control panel",
      "machineRun()": "in loop: works the machine ten times a second; true when it is time to send its state",
      "machineAlarm": 'what is wrong, or "none". Set it to stop everything until the command reset',
      "deviceOn(n, on)": "switches device n on or off",
      "deviceIsOn(n)": "is it switched on?",
      "deviceRuns(n)": "is it on, and does its loopback input say so?",
      "deviceStillOn(n)": "does its loopback input say that it is still on?",
      "deviceAtLimit(n, simulated)": "it runs and has reached its limit. simulated: used when no limit input is wired",
      "deviceLimit(n, simulated)": "its limit input, whether it runs or not",
      "deviceHasLimit(n)": "is its limit input wired?",
      "deviceIsBack(n)": "may it start again (its limit has opened)?",
      "sensorOn(n, simulated)": "sensor n",
      "lampOn(n, on)": "lamp n",
      "deviceNews()": "true when a device changed: time to send deviceList()",
      "deviceList()": "all devices for the control panel's I/O list",
      "deviceChanged(n)": "true when the output pin of device n must change",
      "lampChanged(n)": "the same for a lamp",
      "lampIsOn(n)": "is lamp n on?",
    },
    code: () => `// The node's own code has these four:
void machineStep(float dt); // what the machine does, ten times a second (dt: seconds since the last time)
void machineLamps(); // which lamps are on
void machineStop(); // an alarm: stop
void machineCommand(String what, float num); // a button, or the control panel
struct MfDevice {
  String name;
  float longest; // seconds to its limit at most, 0 = any
  bool home; // the limit must open between two moves
  bool hasLoop;
  bool hasLimit;
  bool on; // switched on by the program
  bool loop; // loopback contact closed: it really is on
  bool limit; // limit contact closed
  bool moved; // the limit has been open since the last move
  bool simulated; // the limit, where there is no input
  float time; // seconds it has been on
  float wrong; // seconds that output and loopback differ
  int shown; // what the output pin shows, + 1
};
struct MfButton {
  String command;
  bool hold;
  bool known; // it has been open: a press counts
};
MfDevice mfDevices[12];
int mfDeviceCount = 0;
MfButton mfButtons[8];
bool mfSensor[8];
bool mfSensorWired[8];
bool mfLamp[8];
int mfLampShown[8];
String machineAlarm = "none";
unsigned long mfMachineAt = 0;
unsigned long mfStateAt = 0;
String mfListSent = "";
unsigned long mfListAt = 0;
void machineDevice(int n, const String& name, float longest, bool home, bool loopback, bool limit) {
  if (n < 0 || n >= 12) return;
  mfDevices[n].name = name;
  mfDevices[n].longest = longest;
  mfDevices[n].home = home;
  mfDevices[n].hasLoop = loopback;
  mfDevices[n].hasLimit = limit;
  mfDevices[n].moved = true;
  if (n >= mfDeviceCount) mfDeviceCount = n + 1;
}
void machineButton(int n, const String& command, bool hold = false) {
  mfButtons[n].command = command;
  mfButtons[n].hold = hold;
}
void machineSensor(int n) { mfSensorWired[n] = true; }
void deviceOn(int n, bool on) { mfDevices[n].on = on; }
bool deviceIsOn(int n) { return mfDevices[n].on; }
bool deviceHasLimit(int n) { return mfDevices[n].hasLimit; }
bool mfRuns(int n) { return mfDevices[n].hasLoop ? mfDevices[n].loop : mfDevices[n].time >= 0.2; }
bool deviceRuns(int n) { return mfDevices[n].on && machineAlarm == "none" && mfRuns(n); }
bool deviceStillOn(int n) { return mfDevices[n].hasLoop && mfDevices[n].loop; }
bool deviceLimit(int n, bool simulated) {
  mfDevices[n].simulated = simulated;
  return mfDevices[n].hasLimit ? mfDevices[n].limit : simulated;
}
bool deviceAtLimit(int n, bool simulated) {
  bool there = deviceLimit(n, simulated);
  if (!deviceRuns(n)) return false;
  return there && (!mfDevices[n].hasLimit || mfDevices[n].moved || !mfDevices[n].home);
}
bool deviceIsBack(int n) { return !mfDevices[n].hasLimit || !mfDevices[n].home || !mfDevices[n].limit; }
bool sensorOn(int n, bool simulated) { return mfSensorWired[n] ? mfSensor[n] : simulated; }
void lampOn(int n, bool on) { mfLamp[n] = on; }
bool lampIsOn(int n) { return mfLamp[n]; }
bool deviceChanged(int n) {
  int now = mfDevices[n].on ? 2 : 1;
  if (mfDevices[n].shown == now) return false;
  mfDevices[n].shown = now;
  return true;
}
bool lampChanged(int n) {
  int now = mfLamp[n] ? 2 : 1;
  if (mfLampShown[n] == now) return false;
  mfLampShown[n] = now;
  return true;
}
// A command: the new state goes out at once. After an alarm only "reset" counts.
void mfCommand(const String& what, float num) {
  mfStateAt = 0;
  if (what == "reset") machineAlarm = "none";
  if (machineAlarm == "none") machineCommand(what, num);
}
void machineMessage(const String& from, const String& value) {
  if (from == "CMD") { // from the control panel, such as "start" or "speed 80"
    String text = value;
    text.trim();
    text.toLowerCase();
    int space = text.indexOf(' ');
    if (space < 0) mfCommand(text, 0);
    else mfCommand(text.substring(0, space), text.substring(space + 1).toFloat());
    return;
  }
  bool closed = value.toInt() == 0; // a contact to GND
  if (from.startsWith("KEY")) {
    int n = from.substring(3).toInt() - 1;
    if (n < 0 || n >= 8) return;
    if (closed && mfButtons[n].known) mfCommand(mfButtons[n].command, mfButtons[n].hold ? 1 : 0);
    else if (!closed && mfButtons[n].hold) mfCommand(mfButtons[n].command, 0);
    mfButtons[n].known = !closed;
  } else if (from.startsWith("SENSOR")) {
    int n = from.substring(6).toInt() - 1;
    if (n >= 0 && n < 8) mfSensor[n] = closed;
  } else if (from.startsWith("D")) { // D1LOOP, D1LIMIT, D2LOOP …
    int n = from.substring(1).toInt() - 1;
    if (n < 0 || n >= 12) return;
    if (from.endsWith("LOOP")) mfDevices[n].loop = closed;
    if (from.endsWith("LIMIT")) mfDevices[n].limit = closed;
  }
}
// Every device: does the loopback agree, and does it reach its limit in time?
void mfCheck(float dt) {
  for (int k = 0; k < mfDeviceCount; k++) {
    if (machineAlarm != "none") mfDevices[k].on = false;
    bool on = mfDevices[k].on;
    if (!mfDevices[k].limit) mfDevices[k].moved = true;
    else if (!on) mfDevices[k].moved = false;
    if (on) mfDevices[k].time += dt;
    else mfDevices[k].time = 0;
    if (mfDevices[k].hasLoop && mfDevices[k].loop != on) mfDevices[k].wrong += dt;
    else mfDevices[k].wrong = 0;
    if (machineAlarm != "none") continue;
    if (mfDevices[k].wrong > 1) machineAlarm = String(on ? "NO LOOPBACK: " : "STILL ON: ") + mfDevices[k].name;
    else if (on && mfDevices[k].hasLimit && mfDevices[k].longest > 0 && mfDevices[k].time > mfDevices[k].longest)
      machineAlarm = String("NOT AT LIMIT: ") + mfDevices[k].name;
  }
  if (machineAlarm == "none") return;
  machineStop();
  for (int k = 0; k < mfDeviceCount; k++) mfDevices[k].on = false;
}
bool machineRun() {
  unsigned long now = millis();
  if (now - mfMachineAt >= 100) {
    float dt = min(0.5f, (now - mfMachineAt) / 1000.0f);
    mfMachineAt = now;
    machineStep(dt);
    mfCheck(dt);
  }
  machineLamps();
  if (now - mfStateAt < 500) return false;
  mfStateAt = now;
  return true;
}
// One digit for each device: on, loopback, limit.
String deviceList() {
  String on = "";
  String loopback = "";
  String limit = "";
  for (int k = 0; k < mfDeviceCount; k++) {
    on += mfDevices[k].on ? "1" : "0";
    loopback += mfRuns(k) ? "1" : "0";
    limit += (mfDevices[k].hasLimit ? mfDevices[k].limit : mfDevices[k].simulated) ? "1" : "0";
  }
  return Json().add("on", on).add("loop", loopback).add("limit", limit).text();
}
bool deviceNews() {
  String list = deviceList();
  if (list == mfListSent && millis() - mfListAt < 5000) return false;
  mfListSent = list;
  mfListAt = millis();
  return true;
}
`,
  },
];
const SECTIONS = ["vars", "setup", "message", "loop", "error"];
const plain = (help) => /^[A-Za-z_]\w*/.exec(help)[0];
// The code without comments and texts, every character in its place.
const bare = (code) =>
  String(code || "").replace(/\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|"(\\.|[^"\\\n])*"?|'(\\.|[^'\\\n])*'?/g, (m) => m.replace(/[^\n]/g, " "));
// Does the code declare this name itself: a function, a variable or a macro?
const KEYWORD = "(?!(?:return|else|case|new|delete|goto|throw|if|while|for|do)\\b)";
const TYPE = `(?:^|[;{}])\\s*${KEYWORD}[A-Za-z_][\\w:]*(?:<[^;{}()]*>)?(?:[\\s&*]+${KEYWORD}[A-Za-z_]\\w*)*[\\s&*]+`;
const declares = (code, name) =>
  new RegExp(`#\\s*define\\s+${name}\\b|${TYPE}${name}\\s*[=;,\\[({]|${TYPE}\\w+[^;{}()]*,\\s*${name}\\s*[=;,\\[]`).test(code);

// A node's code ready to run: { vars, setup, message, loop, error (as written, except
// every() → its number), library: the C++ text that goes before the variables, groups }.
function prepare(config) {
  const out = Object.fromEntries(SECTIONS.map((k) => [k, String(config?.[k] || "")]));
  const code = Object.fromEntries(SECTIONS.map((k) => [k, bare(out[k])]));
  const all = SECTIONS.map((k) => code[k]).join("\n");
  const groups = GROUPS.filter((g) => {
    const names = Object.keys(g.names).map(plain);
    return names.some((n) => new RegExp(`\\b${n}\\b`).test(all)) && !names.some((n) => declares(code.vars, n));
  });
  let places = 0;
  if (groups.some((g) => g.id === "time"))
    for (const k of SECTIONS) {
      let text = "", at = 0;
      for (const m of code[k].matchAll(/\bevery(\s*)\(/g)) {
        text += out[k].slice(at, m.index) + `mfEvery(${places++}, `;
        at = m.index + m[0].length;
      }
      out[k] = text + out[k].slice(at);
    }
  return { ...out, library: groups.map((g) => g.code({ places, all })).join(""), groups: groups.map((g) => g.id) };
}
module.exports = { GROUPS, prepare };
