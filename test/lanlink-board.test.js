// The Device panel's LAN connection after the board changes (public/app.js boardLan)
// and after a flow opens (openedFlow): Ethernet from a board with it built in
// (Waveshare ESP32-S3-ETH) must not stay on for a board without it, or that board
// waits for a W5500 module and never joins WiFi (#55 on the Freenove after #17).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8").replace(/\r\n/g, "\n");

function harness() {
  const code = /let lanBoard = null;[^\n]*\nfunction boardLan\(\) \{[\s\S]*?\n\}\n/.exec(app)[0];
  const els = { board: { value: "" }, lanLink: { value: "wifi" } };
  const boards = [{ id: "esp32s3-eth", eth: true }, { id: "freenove-s3cam-n16r8" }, { id: "esp32s3" }];
  const run = new Function("boards", "$", "fillEthPins", "lanLinkState", `${code}; return boardLan;`)(
    boards,
    (id) => els[id],
    () => {},
    () => {},
  );
  return { els, to: (id) => ((els.board.value = id), run()) };
}

test("leaving a board with built-in Ethernet goes back to WiFi; Ethernet chosen by hand is kept", () => {
  const h = harness();
  h.to("esp32s3-eth"); // #17
  assert.equal(h.els.lanLink.value, "ethernet");
  h.to("freenove-s3cam-n16r8"); // #55
  assert.equal(h.els.lanLink.value, "wifi");
  // Ethernet chosen by hand (a W5500 module) on a board without it: board changes keep it.
  h.els.lanLink.value = "ethernet";
  h.to("esp32s3");
  assert.equal(h.els.lanLink.value, "ethernet");
  h.to("freenove-s3cam-n16r8");
  assert.equal(h.els.lanLink.value, "ethernet");
});

test("opening a flow saved for a board without Ethernet sets the LAN to WiFi, and says so", () => {
  const fn = /async function openedFlow\([^)]*\) \{[\s\S]*?\n\}\n/.exec(app)[0];
  assert.match(fn, /if \(want && !b\?\.eth && \$\("lanLink"\)\.value === "ethernet"\) \{\n\s+\$\("lanLink"\)\.value = "wifi";/);
  assert.match(fn, /LAN connection set to WiFi: \$\{shortBoard\(b\?\.id\) \|\| "this board"\} has no Ethernet\. For a W5500 module wired on, choose Ethernet again/);
  assert.match(fn, /lanBoard = \$\("board"\)\.value;/);
});
