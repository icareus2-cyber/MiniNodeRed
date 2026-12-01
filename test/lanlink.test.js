// The board over the LAN: GET /mf (status), POST /terminal, GET /mf/trace (node
// reports for PC input emulation) in Debug builds with the board's web server.
const test = require("node:test");
const assert = require("node:assert");
const { build } = require("../lib/flow");

const flow = {
  name: "lan",
  nodes: [
    { id: "btn", type: "gpio-watch", label: "Button", x: 0, y: 0, config: { pin: 14 } },
    { id: "o", type: "web-out", label: "Web: button", x: 200, y: 0, config: { name: "button" } },
  ],
  edges: [{ from: "btn", to: "o" }],
};
const s3 = { board: "freenove-s3cam", ssid: "net", password: "pw", mqtt: false };

test("a Debug build with a web server answers the IDE's status at /mf", () => {
  const { source } = build(flow, s3);
  assert.match(source, /if \(uri == "\/mf" && method == HTTP_GET\) return mfWebSend\(200, "application\/json", mfReportJson\(\)\);/);
  assert.match(source, /String mfReportJson\(\) \{\n {2}return \(String\("\{\\"build\\":\\""\)/);
  assert.match(source, /void mfReport\(\) \{ Serial\.println\(String\("MF:"\) \+ mfReportJson\(\)\); \}/);
  assert.match(source, /if \(uri == "\/terminal" && method == HTTP_POST\)/);
});

test("debug builds keep node reports in a ring for GET /mf/trace", () => {
  const { source } = build(flow, s3);
  assert.match(source, /if \(uri == "\/mf\/trace" && method == HTTP_GET\)/);
  assert.match(source, /String mfTraceJson\(unsigned long after\)/);
  assert.match(source, /mfRingVal\[mfRingSeq % MF_RING\] = v;/);
  // The ring is declared before mfTrace() writes to it.
  assert.ok(source.indexOf("unsigned long mfRingSeq = 0;") < source.indexOf("void mfTrace("));
});

test("release builds have no LAN status", () => {
  const { source } = build(flow, { ...s3, profile: "release" });
  assert.ok(!source.includes('uri == "/mf"'));
});

test("with MQTT the status is the same JSON on serial and on the LAN", () => {
  const { source } = build(flow, { ...s3, mqtt: true, host: "broker.local" });
  assert.match(source, /",\\"mqtt\\":" \+ mqtt\.state\(\)/);
  assert.match(source, /uri == "\/mf"/);
});
