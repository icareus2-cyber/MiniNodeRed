const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { replugWatch, comDoubt } = require("../public/uploadport");
const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8").replace(/\r\n/g, "\n");

test("the board that is unplugged and plugged in again is the one", () => {
  const [a, b, a2] = [{}, {}, {}];
  const look = replugWatch([a, b]);
  assert.equal(look([a, b], 0).state, "wait");
  assert.equal(look([b], 1000).state, "gone");
  assert.equal(look([b], 2000).state, "gone");
  // The browser may give the board a new port object.
  assert.deepEqual(look([b, a2], 3000), { state: "found", port: a2, lost: a });
});
test("a board that was not plugged in before counts too", () => {
  const [a, b] = [{}, {}];
  assert.deepEqual(replugWatch([a])([a, b], 500), { state: "found", port: b, lost: null });
});
test("a chip that restarts on its own USB, or two boards at once, are not taken", () => {
  const [a, b] = [{}, {}];
  const look = replugWatch([a, b]);
  look([b], 1000);
  assert.equal(look([a, b], 1300).state, "wait", "0.3 s: a restart");
  look([], 5000);
  assert.equal(look([a, b], 7000).state, "many");
  look([b], 9000);
  assert.equal(look([a, b], 11000).port, a, "and then one alone");
});
test("every browser upload asks for its board; the script is loaded", () => {
  const flash = read("webflash.js");
  const up = flash.slice(flash.indexOf("async function uploadInBrowser"));
  assert.match(up, /const port = await askUploadPort\(chipId, job\)/);
  assert.ok(up.indexOf("askUploadPort(") < up.indexOf('api("compile"'));
  assert.match(read("index.html"), /<script src="uploadport\.js"><\/script>/);
  assert.match(read("uploadport.js"), /await releaseAllPorts\(\);/);
});
test("a port held by another Microflow tab: that tab is asked to let it go, unless it uploads", () => {
  const js = read("serial.js");
  assert.match(js, /if \(typeof stopJob !== "undefined" && stopJob\) return tabsChannel\.postMessage\(\{ type: "uploading"/);
  assert.match(js, /if \(others === "released"\) error = await port\.open\(options\)/);
  assert.match(read("uploadport.js"), /await askOtherTabs\(\)\) === "uploading"/);
});
test("🧪 Test board always shows its sides: the last projects, else a saved pair", () => {
  const js = read("pairpage.js");
  assert.match(js, /kept = shown\(\)\.length > 0;\n  if \(!kept\) await openLast\(\);\n  await start\(\);/);
  assert.match(js, /localStorage\.setItem\(LAST_PAIR/);
  assert.match(js, /Chrome says: /);
  assert.match(read("pair.html"), /id="example"/);
});
test("a COM number typed otherwise than before is asked about", () => {
  assert.match(comDoubt("COM41", "COM39", ["COM39", "COM40"]), /Last time it was COM39, now you typed COM41/);
  assert.match(comDoubt("COM41", "", ["COM39", "COM40"]), /never used here/);
  assert.equal(comDoubt("COM39", "COM39", ["COM39"]), "");
  assert.equal(comDoubt("COM40", "", ["COM39", "COM40"]), "");
  assert.equal(comDoubt("COM7", "", []), "", "the first one ever");
  assert.equal(comDoubt("", "COM39", ["COM39"]), "");
});
test("a project for one board: the other half of the page is empty, a second board is left alone", () => {
  const js = read("pairpage.js");
  assert.match(js, /by\("blank"\)\.hidden = shown\(\)\.length !== 1;/);
  assert.match(js, /if \(shown\(\)\.length < 2\) spare\.push/);
  assert.match(read("pair.html"), /<section id="blank" aria-label="Another program" hidden>/);
});
test("no COM number, no upload; an example that does not use a phone greys its button", () => {
  const js = read("uploadport.js");
  assert.match(js, /go\.disabled = !com;/);
  assert.match(js, /if \(!com\) return void \(wrong\.textContent = "Not uploaded:/);
  const phone = read("phonecontrol.js");
  const from = phone.indexOf("function phoneOwnWork");
  const ownWork = new Function(phone.slice(from, phone.indexOf("\n}\n", from) + 3) + "return phoneOwnWork;")();
  const led = [{ sig: { gpio: 2 } }];
  const doc = { example: "mqtt-loopback", nodes: [{ id: "led", type: "pin-out", config: { pin: 2 } }], edges: [{ from: "x", to: "led" }] };
  assert.equal(ownWork(doc, led), true);
  assert.equal(ownWork({ ...doc, example: undefined }, led), false, "one's own project");
  assert.equal(ownWork({ ...doc, edges: [] }, led), false, "an output that nothing works yet");
  assert.equal(ownWork({ ...doc, nodes: [...doc.nodes, { id: "p", type: "pwa" }] }, led), false);
  assert.equal(ownWork({ ...doc, example: "products/relay" }, led), false);
});
