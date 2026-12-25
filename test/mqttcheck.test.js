// Test board: an MQTT program needs WiFi and a broker; the empty side offers a program.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");

const ready = (s, answer, nodes = []) =>
  new Function("flow", "settings", "api", read("mqttready.js") + "return { usesMqtt, wifiMissing, mqttNeeds };")({ nodes }, () => s, async (...a) => answer(...a));
test("which programs need a broker", () => {
  const uses = (n) => ready({}, () => ({}), [n]).usesMqtt();
  assert.equal(uses({ type: "mqtt-out", config: {} }), true);
  assert.equal(uses({ type: "mqtt-in", config: { protocol: "mqtt" } }), true);
  assert.equal(uses({ type: "mqtt-in", config: { protocol: "espnow" } }), false);
  assert.equal(uses({ type: "inject", config: {} }), false);
});
test("WiFi and the broker are each named when missing", async () => {
  const none = await ready({ ssid: "", host: "" }, () => assert.fail("nothing to ask")).mqttNeeds();
  assert.deepEqual(none.map((n) => [n.id, n.ok]), [["wifi", false], ["broker", false]]);
  let asked;
  const good = await ready({ ssid: "home", host: "10.0.0.5", port: 1883, username: "u", mqttPassword: "p" }, (url, body) => ((asked = [url, body]), { ok: true, lan: "10.0.0.5", message: "works" })).mqttNeeds();
  assert.deepEqual(asked, ["broker/ready", { host: "10.0.0.5", port: 1883, username: "u", password: "p" }]);
  assert.deepEqual(good.map((n) => n.ok), [true, true]);
  assert.equal(good[1].pc, true);
  const { wifiMissing } = ready({}, () => ({}));
  assert.equal(wifiMissing({ link: "ethernet" }), "");
  assert.match(wifiMissing({ usbTest: true, ssid: "home" }), /USB test/);
  assert.match(wifiMissing({ network: false, ssid: "home" }), /not ticked/);
  // A guest may not ask the server: not known, so nothing is blocked.
  const guest = await ready({ ssid: "home", host: "b" }, () => { throw Object.assign(Error("no"), { status: 403 }); }).mqttNeeds();
  assert.equal(guest[1].ok, null);
});
test("the header says what is missing in a few words", () => {
  const js = read("mqttcheck.js");
  const words = new Function(js.slice(js.indexOf("function mqttWords"), js.indexOf('let mqttDrawn = "";')) + "return mqttWords;")();
  assert.match(words([{ id: "wifi", ok: false }, { id: "broker", ok: false }]).text, /No WiFi/);
  assert.match(words([{ id: "wifi", ok: true }, { id: "broker", ok: false }]).text, /No MQTT broker/);
  assert.equal(words([{ id: "wifi", ok: true }, { id: "broker", ok: true, host: "x" }]).kind, "good");
});
test("a test of real boards and an upload look for WiFi and the broker first", () => {
  assert.match(read("pairpage.js"), /if \(pairMode === "real"\) await mqttProof\(on, view\)/);
  assert.match(read("panels.js"), /wifiMissing\(\)/);
  assert.match(read("pair.html"), /mqttcheck\.js[\s\S]*sidebox\.js/);
});
test("Test all: an MQTT program without a broker is not tested, not failed", () => {
  const js = read("testall.js");
  const { allRow } = new Function("TWO_BOARDS", js.slice(0, js.indexOf("// The boards to use:")) + "return { allRow };")({});
  const row = allRow({ number: 76, title: "MQTT chat" }, { error: "it uses MQTT. No MQTT broker is chosen.", skipped: true });
  assert.equal(row.ok, null);
  assert.match(row.detail, /^Not tested: it uses MQTT/);
});
test("a board that runs an example for one board: opened as a project", async () => {
  const { projectOf } = new Function("splitChips", "api", read("findboard.js").replace(/if \(typeof module[\s\S]*$/, "") + "return { projectOf };")(require("../public/onechip").splitChips, null);
  const saved = [];
  const ask = async (url, body) => {
    if (url === "examples") return [{ number: 1, name: "learn-01" }];
    if (url === "examples/learn-01") return { id: "tmp", name: "Lesson 1", nodes: [], edges: [] };
    if (url === "analyze") return { prog: { hash: "h1" } };
    if (url === "flows" && body) return saved.push(body);
    return url === "flows" ? [] : {};
  };
  const p = await projectOf({ prog: "h1", ex: "1", flow: "Lesson 1", board: "esp32" }, [], ask);
  assert.equal(p.state, "same");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].board, "esp32");
});
