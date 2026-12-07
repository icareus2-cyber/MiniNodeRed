// USB serial as a terminal: the start-up summary in every build, and a few
// commands in release builds (debug builds have the full test terminal).
const test = require("node:test");
const assert = require("node:assert");
const { build } = require("../lib/flow");

const flow = {
  name: "Garden · pump",
  nodes: [
    { id: "i", type: "inject", label: "Tick", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
    { id: "d", type: "debug", label: "Out", x: 200, y: 0, config: {} },
  ],
  edges: [{ from: "i", to: "d" }],
};
const s = { board: "esp32", ssid: "home", password: "pw", host: "broker" };

test("every build says what runs and how to get the commands", () => {
  for (const profile of ["debug", "release"]) {
    const { source } = build(flow, { ...s, profile, ota: false });
    assert.match(source, /Serial\.println\("Board: ESP32 /);
    assert.match(source, /flow \\"Garden \\302\\267 pump\\""\);/);
    assert.match(source, /Type \\"help\\" and Enter for the commands\./);
  }
});

test("release builds answer help, status, wifi and reboot on USB serial", () => {
  const { source } = build(flow, { ...s, profile: "release", ota: false, network: false });
  assert.match(source, /String mfBasicCommand\(String line\)/);
  for (const cmd of ["help", "status", "wifi", "reboot"]) assert.match(source, new RegExp(`cmd == "${cmd}"`));
  assert.match(source, /mfTerminalPoll\(\); \/\/ commands on USB serial/);
  assert.match(source, /return String\("off in this build"\);/);
  assert.match(source, /WiFi: off in this build/);
});

test("release builds keep the flow's Terminal commands", () => {
  const withTerm = structuredClone(flow);
  withTerm.nodes.push({ id: "t", type: "terminal", label: "say", x: 0, y: 100, config: { command: "say" } });
  withTerm.edges.push({ from: "t", to: "d" });
  const { source } = build(withTerm, { ...s, profile: "release", ota: false, network: false });
  assert.match(source, /\{ String r = mfTerminal\(line\); if \(r\.length\(\)\) return r; \}/);
});

test("WiFi events give the reason a connection fails (ESP32)", () => {
  const { source } = build(flow, s);
  assert.match(source, /WiFi\.onEvent\(mfWifiEvent\);/);
  assert.match(source, /case 202: return "login refused: wrong WiFi password/);
  // The watchdog never cuts an attempt in progress.
  assert.match(source, /millis\(\) - wifiSince >= wifiWait && millis\(\) - mfWifiEventAt >= 15000UL/);
  // Less transmit power for the logins only: full power again once connected.
  const handler = source.slice(source.indexOf("void mfWifiEvent("), source.indexOf("ARDUINO_EVENT_WIFI_STA_GOT_IP) {") + 600);
  assert.match(handler, /WIFI_POWER_15dBm : WIFI_POWER_11dBm\);\r?\n\s*lowered = true;/);
  assert.match(handler, /GOT_IP\) \{[\s\S]*if \(lowered\) \{[\s\S]*WiFi\.setTxPower\(WIFI_POWER_19_5dBm\);/);
});
