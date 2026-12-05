// Web page node (own HTML served by the board) and Ethernet (W5500) as the LAN.
const test = require("node:test");
const assert = require("node:assert");
const { build, analyze } = require("../lib/flow");
const webfw = require("../lib/webfw");
const ethfw = require("../lib/ethfw");

const PINS = { cs: 1, irq: -1, rst: -1, sck: 47, miso: 21, mosi: 14 };
const page = (config = {}) => ({
  id: "page",
  type: "web-page",
  label: "My page",
  x: 0,
  y: 0,
  config: { path: "/", html: webfw.DEFAULT_PAGE, ...config },
});
const flowOf = (...nodes) => ({
  name: "web page test",
  nodes: [
    ...nodes,
    { id: "w", type: "web-in", label: "Web: led", x: 0, y: 100, config: { name: "led" } },
    { id: "o", type: "web-out", label: "Web: led", x: 200, y: 100, config: { name: "led" } },
  ],
  edges: [{ from: "w", to: "o" }],
});
const s3 = { board: "freenove-s3cam", ssid: "net", password: "pw", mqtt: false };

test("a Web page node is served at its address; the built-in page moves to /microflow", () => {
  const { source } = build(flowOf(page()), s3);
  assert.match(source, /static const char MF_USER_PAGE0\[\] PROGMEM =\n {2}"<!doctype html>\\n"/);
  assert.match(source, /mfWeb\.on\("\/", HTTP_GET, \[\]\(\) \{ mfWeb\.sendHeader\("Cache-Control", "no-store"\); mfWeb\.send_P\(200, "text\/html; charset=utf-8", MF_USER_PAGE0\)/);
  assert.match(source, /mfWeb\.on\("\/microflow", HTTP_GET, \[\]\(\) \{ mfWeb\.send_P\(200, "text\/html", MF_PAGE\)/);
  assert.match(source, /"My page: http:\/\/"\) \+ WiFi\.localIP\(\)\.toString\(\) \+ "\/"/);
  // No raw string: the Arduino builder would declare the page's JS functions.
  assert.ok(!source.includes('R"MFP('));
});

test("a Web page at another address leaves the built-in page at /", () => {
  const { source } = build(flowOf(page({ path: "/panel" })), s3);
  assert.match(source, /mfWeb\.on\("\/panel", HTTP_GET/);
  assert.match(source, /mfWeb\.on\("\/", HTTP_GET, \[\]\(\) \{ mfWeb\.send_P\(200, "text\/html", MF_PAGE\)/);
});

test("ESP32 web server drops silent (pre-opened) connections after 400 ms", () => {
  const { source } = build(flowOf(page()), s3);
  assert.match(source, /class MfWebServer : public WebServer \{/);
  assert.match(source, /_currentStatus == HC_WAIT_READ && !_currentClient\.available\(\) && millis\(\) - _statusChange > 400UL/);
  assert.match(source, /MfWebServer mfWeb\(80\);/);
  const esp8266 = build(flowOf(page()), { ...s3, board: "esp8266" }).source;
  assert.match(esp8266, /^ESP8266WebServer mfWeb\(80\);/m);
});

test("ESP32 web pages also answer by name: http://<device id>.local/", () => {
  const { source } = build(flowOf(page()), { ...s3, ota: false });
  assert.match(source, /#include <ESPmDNS\.h>/);
  assert.match(source, /MDNS\.begin\(mfId\.c_str\(\)\)\) \{ MDNS\.addService\("http", "tcp", 80\);/);
  // With remote update over WiFi, ArduinoOTA starts mDNS itself.
  const lan = build(flowOf(page()), { ...s3, mqtt: true, ota: true, otaVia: "lan", host: "b" }).source;
  assert.match(lan, /ArduinoOTA\.setHostname\(mfId\.c_str\(\)\)/);
  assert.ok(!lan.includes("ESPmDNS.h>\n#include"), "no second mDNS start");
  assert.ok(!/MDNS\.begin\(mfId/.test(lan));
  // Over MQTT there is no ArduinoOTA: the page starts the name itself.
  const mqtt = build(flowOf(page()), { ...s3, mqtt: true, ota: true, otaVia: "mqtt", host: "b" }).source;
  assert.ok(!/ArduinoOTA/.test(mqtt));
  assert.match(mqtt, /MDNS\.begin\(mfId\.c_str\(\)\)\) \{ MDNS\.addService\("http", "tcp", 80\);/);
});

test("the page's HTML becomes escaped C string lines", () => {
  const html = 'a "quote" \\ back\ttab ??= end\nline 2 é';
  const { source } = build(flowOf(page({ html })), s3);
  assert.ok(source.includes('  "a \\"quote\\" \\\\ back\\ttab ?""?= end\\n"\n  "line 2 é";'));
});

test("Web page addresses the board uses itself are refused", () => {
  for (const path of ["/api", "/api/x", "/terminal", "/camera/live", "/microflow", "panel", "/a//b", "/../x", "/a b"])
    assert.throws(() => webfw.checkPage({ path, html: "<p>x</p>" }), /Web page/, path);
  assert.throws(() => webfw.checkPage({ path: "/", html: "  " }), /write the page's HTML/);
  assert.throws(() => webfw.checkPage({ path: "/", html: "x".repeat(60001) }), /60 kB/);
  webfw.checkPage({ path: "/panel/v2.html", html: "<p>ok</p>" });
});

test("a Web page node needs no wires and a board with a web server", () => {
  const ok = analyze(flowOf(page()), "freenove-s3cam");
  assert.deepStrictEqual(ok.errors, []);
  assert.ok(!ok.warnings.some((w) => /My page/.test(w)), ok.warnings.join(" "));
  const pico = analyze({ name: "x", nodes: [page()], edges: [] }, "pico");
  assert.ok(pico.errors.some((e) => /web/i.test(e)), pico.errors.join(" "));
});

test("Ethernet build: W5500 on SPI, no WiFi credentials, WiFi calls mapped to Ethernet", () => {
  const fw = build(flowOf(page()), { ...s3, link: "ethernet", eth: PINS });
  const src = fw.source;
  assert.ok(fw.features.eth);
  assert.match(src, /#include <ETH\.h>\n#include <SPI\.h>/);
  assert.match(src, /const int MF_ETH_CS = 1, MF_ETH_INT = -1, MF_ETH_RST = -1;/);
  assert.match(src, /SPI\.begin\(MF_ETH_SCK, MF_ETH_MISO, MF_ETH_MOSI\);/);
  assert.match(src, /mfEthFound = ETH\.begin\(ETH_PHY_W5500, 1, MF_ETH_CS, MF_ETH_INT, MF_ETH_RST, SPI\);/);
  assert.match(src, /WiFi\.mode\(WIFI_OFF\); \/\/ the LAN is Ethernet/);
  assert.ok(!/MF_SSID|WiFi\.begin|WiFi\.status\(\)|WiFi\.localIP\(\)/.test(src));
  assert.match(src, /"My page: http:\/\/"\) \+ ETH\.localIP\(\)/);
  assert.match(src, /,\\"eth\\":1/); // mf? report
  assert.ok(!fw.warnings.some((w) => /SSID/.test(w)), fw.warnings.join(" "));
});

test("Ethernet: the link is read every 250 ms and a change is told once it has lasted 2 s", () => {
  const { source } = build(flowOf(page()), { ...s3, link: "ethernet", eth: PINS });
  assert.match(source, /if \(!at \|\| millis\(\) - at >= 250UL\) \{ at = millis\(\) \| 1; up = mfEthFound && ETH\.linkUp\(\) && ETH\.hasIP\(\); \}/);
  assert.match(source, /if \(up != mfEthWas && millis\(\) - mfEthSince >= 2000UL && \(up \|\| millis\(\) > 8000UL\)\)/);
  assert.equal(source.match(/Serial\.println\(String\("Ethernet connected: "\)/g).length, 1);
});

test("Ethernet with MQTT: the client connects once the Ethernet link has an address", () => {
  const { source } = build(flowOf(page()), { ...s3, mqtt: true, host: "broker.local", link: "ethernet", eth: PINS });
  assert.match(source, /if \(mfNetUp\(\) && !mqtt\.connected\(\)/);
  assert.match(source, /PubSubClient mqtt\(network\);/);
});

test("Ethernet pins are checked against the board and the flow", () => {
  assert.throws(() => build(flowOf(page()), { ...s3, link: "ethernet", eth: { ...PINS, cs: 4 } }), /GPIO 4 \(CS\) is not a free pin/);
  assert.throws(() => build(flowOf(page()), { ...s3, link: "ethernet", eth: { ...PINS, cs: 47 } }), /CS and SCK are both on GPIO 47/);
  assert.throws(() => build(flowOf(page()), { ...s3, link: "ethernet", eth: { ...PINS, mosi: "" } }), /set the MOSI pin/);
  const btn = { id: "btn", type: "gpio-watch", label: "Button", x: 0, y: 0, config: { pin: 14 } };
  const flow = flowOf(page(), btn);
  flow.edges.push({ from: "btn", to: "o" });
  assert.throws(() => build(flow, { ...s3, link: "ethernet", eth: PINS }), /GPIO 14 is the Ethernet MOSI pin/);
  assert.throws(() => build(flowOf(page()), { board: "esp8266", link: "ethernet", eth: PINS }), /Ethernet \(W5500\) is available on ESP32 boards/);
});

test("Waveshare ESP32-S3-ETH: its onboard W5500 pins are the defaults and pass the check", () => {
  const { boards, publicBoards } = require("../lib/boards");
  const b = boards["esp32s3-eth"];
  const eth = ethfw.defaults(b, {});
  assert.deepStrictEqual(eth, { cs: 14, irq: 10, rst: 9, sck: 13, miso: 12, mosi: 11 });
  assert.deepStrictEqual(publicBoards().find((x) => x.id === "esp32s3-eth").eth, eth);
  const fw = build(flowOf(page()), { board: "esp32s3-eth", mqtt: false, link: "ethernet", eth });
  assert.ok(fw.features.eth);
  assert.match(fw.source, /const int MF_ETH_CS = 14, MF_ETH_INT = 10, MF_ETH_RST = 9;/);
  assert.match(fw.source, /const int MF_ETH_SCK = 13, MF_ETH_MISO = 12, MF_ETH_MOSI = 11;/);
  // The W5500's pins are not offered to nodes, and not as other Ethernet roles either.
  // Nor the TF card (4–7), octal PSRAM (33–37) or USB (19, 20), as Waveshare's wiki.
  for (const p of [4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 19, 20, 33, 34, 35, 36, 37]) assert.ok(!b.gpio.includes(p), `GPIO ${p}`);
  assert.deepStrictEqual(b.gpio, [0, 1, 2, 3, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48]);
  assert.deepStrictEqual(require("../lib/boards").i2cPins("esp32s3-eth"), { sda: 48, scl: 47 });
  // The drawing: two 20-pin headers as printed; every offered pin is on them, and each
  // header GPIO that is not offered says why.
  const look = publicBoards().find((x) => x.id === "esp32s3-eth").look;
  assert.equal(look.left.length, 20);
  assert.equal(look.right.length, 20);
  const onHeaders = [...look.left, ...look.right].map((e) => String(e).split(":")[1]).filter(Boolean).map(Number);
  for (const p of b.gpio) assert.ok(onHeaders.includes(p), `GPIO ${p} is on a header`);
  for (const p of onHeaders) assert.ok(b.gpio.includes(p) || /not offered/.test(b.notes[p]), `GPIO ${p}`);
  // Seen from the top (component side): left and right swapped from Waveshare's
  // bottom-view drawing.
  assert.equal(look.backView, undefined);
  assert.deepStrictEqual(look.right.slice(-2), ["IO19:19", "IO20:20"]);
  assert.deepStrictEqual(look.left.slice(0, 2), ["IO43:43", "IO44:44"]);
  assert.deepStrictEqual(look.left.slice(-2), ["VSYS", "VBUS"]);
  assert.throws(() => build(flowOf(page()), { board: "esp32s3-eth", link: "ethernet", eth: { ...eth, cs: 13, sck: 14 } }), /GPIO 13 \(CS\) is not a free pin/);
  // WiFi works too.
  const wifi = build(flowOf(page()), { board: "esp32s3-eth", ssid: "net", password: "pw", mqtt: false });
  assert.ok(!wifi.features.eth);
});

test("Ethernet stays off when the build has no network", () => {
  const flow = {
    name: "offline",
    nodes: [
      { id: "i", type: "inject", label: "Tick", x: 0, y: 0, config: { payload: "1", interval: 1000 } },
      { id: "d", type: "debug", label: "Out", x: 200, y: 0, config: {} },
    ],
    edges: [{ from: "i", to: "d" }],
  };
  const fw = build(flow, { ...s3, network: false, link: "ethernet", eth: PINS, mqtt: true });
  assert.ok(!fw.features.eth);
  assert.ok(!fw.source.includes("ETH.begin"));
});

test("Ethernet defaults: the board's SPI pins, else the Freenove's free pins", () => {
  assert.deepStrictEqual(ethfw.defaults({}, { sck: 18, miso: 19, mosi: 23, ss: 5 }), { cs: 5, irq: -1, rst: -1, sck: 18, miso: 19, mosi: 23 });
  assert.deepStrictEqual(ethfw.defaults({}, {}), PINS);
});

test("the ESP32-S3 web page example builds for WiFi and Ethernet", () => {
  const ex = require("../examples/esp32s3-web-page.json");
  assert.deepStrictEqual(analyze(ex.flow, "freenove-s3cam").errors, []);
  for (const extra of [{}, { link: "ethernet", eth: PINS }]) {
    const { source } = build(structuredClone(ex.flow), { ...s3, ...extra });
    assert.match(source, /MF_USER_PAGE0/);
    assert.match(source, /camera\/cam\.png/);
  }
});

// The 📱 PWA button's local mode: an ESP8266 serves the phone panel on the home WiFi,
// also by name (http://<device id>.local/), without MQTT.
test("ESP8266 web pages answer by name too: mDNS, kept alive from loop()", () => {
  const { source } = build(flowOf(page()), { board: "esp8266", ssid: "net", password: "pw", deviceId: "relay-ab12", mqtt: false });
  assert.match(source, /#include <ESP8266mDNS\.h>/);
  assert.ok(!source.includes("ESPmDNS.h"));
  assert.match(source, /MDNS\.update\(\);/);
  assert.match(source, /MDNS\.begin\(mfId\.c_str\(\)\)/);
  assert.ok(!source.includes("PubSubClient"), "no broker needed");
  const esp32 = build(flowOf(page()), s3).source;
  assert.match(esp32, /#include <ESPmDNS\.h>/);
  assert.ok(!esp32.includes("MDNS.update()"));
});
