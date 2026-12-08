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
  // Less transmit power when the logins time out, and it stays so once connected: back
  // at full power such a board was unreachable (no ping, no pictures).
  const handler = source.slice(source.indexOf("void mfWifiEvent("), source.indexOf("ARDUINO_EVENT_WIFI_STA_GOT_IP) {") + 600);
  assert.match(handler, /WIFI_POWER_15dBm : WIFI_POWER_11dBm\);\r?\n\s*lowered = true;/);
  assert.match(handler, /GOT_IP\) \{[\s\S]*if \(lowered\) \{[\s\S]*kept so/);
  assert.doesNotMatch(source, /WIFI_POWER_19_5dBm/, "never back to full power");
});
test("the board reports hardware that does not match the flow (camera chip, power, PSRAM)", () => {
  const { build, validate } = require("../lib/flow");
  const p = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../examples/products/freenove-s3cam-4in-4out.json"), "utf8"));
  const flow = validate({ ...p.flow, board: "freenove-s3cam-n16r8" });
  const { source } = build(flow, { board: "freenove-s3cam-n16r8", ssid: "x", password: "yyyyyyyy", profile: "debug", online: true, deviceId: "t67" });
  assert.match(source, /uint8_t mfHw = 0;/);
  assert.match(source, /if \(s->id\.PID != 0x26\) mfHw \|= 1, mfHwCam = s->id\.PID, /, "another camera chip");
  assert.match(source, /mfHw \|= 2; mfStillSay\d+\("the camera does not start/);
  assert.match(source, /lowered = true;\r?\n\s*mfHw \|= 4;/, "WiFi only with less power");
  assert.match(source, /\\"hw\\":" \+ String\(mfHw \| \(esp_reset_reason\(\) == ESP_RST_BROWNOUT \? 8 : 0\) \| \(ESP\.getPsramSize\(\) == 0 \? 16 : 0\)\)/);
});
test("camtest: the picture speed test (camera, WiFi round trips, upload) on USB serial", () => {
  const { build, validate } = require("../lib/flow");
  const p = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../examples/products/freenove-s3cam-4in-4out.json"), "utf8"));
  const flow = validate({ ...p.flow, board: "freenove-s3cam-n16r8" });
  const base = { board: "freenove-s3cam-n16r8", ssid: "x", password: "yyyyyyyy", host: "b", online: true, deviceId: "t67" };
  for (const profile of ["debug", "release"]) {
    const { source } = build(flow, { ...base, profile });
    assert.match(source, /String mfCamSpeed\(const String& arg\) \{/, profile);
    assert.match(source, /if \(cmd == "camtest"\) \{ int sp = line\.indexOf\(' '\); return mfCamSpeed\(/, profile);
    assert.match(source, /\| camtest \[pictures\]/, profile + " help");
    assert.match(source, /probe\.connect\(gw, 80, 2000\)/, "round trips to the router");
    assert.match(source, /WiFi\.getTxPower\(\) \/ 4\.0/, "the transmit power");
    // The upload goes to a topic no phone listens on, in the phone's part size.
    assert.match(source, /String topic = mfBase \+ "\/speedtest";/);
    assert.match(source, /len - at < MF_PIC_PART/);
  }
  // Release builds put "» " on each line of a reply (the test has several).
  assert.match(build(flow, { ...base, profile: "release" }).source, /out\.replace\("\\n", "\\n» "\);/);
  // Without MQTT the phone loads the picture over WiFi: no upload step.
  const local = build(flow, { ...base, profile: "release", mqtt: false }).source;
  assert.match(local, /upload: no MQTT in this build/);
  assert.doesNotMatch(local, /speedtest/);
  // Flows without a Camera have no camtest.
  const noCamera = { name: "x", nodes: [{ id: "i", type: "inject", label: "T", x: 0, y: 0, config: { payload: "1", interval: 1000 } }], edges: [] };
  assert.doesNotMatch(build(noCamera, { ...s, profile: "debug" }).source, /camtest/);
});
