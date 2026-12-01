// Links between Microflow and Remote Installer (public/remoteinstaller.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { remoteInstallerLink, linuxTargetOf } = require("../public/remoteinstaller");

test("Microflow opens Remote Installer on Luckfox > Microflow with the board filled in", () => {
  assert.equal(
    remoteInstallerLink({ host: "192.168.1.188", user: "pico" }),
    "remoteinstaller://ssh?host=192.168.1.188&user=pico&tab=microflow",
  );
  // A user name that is not one is left out; no address, no link.
  assert.equal(remoteInstallerLink({ host: "luckfox.local", user: "Bad User" }), "remoteinstaller://ssh?host=luckfox.local&tab=microflow");
  assert.equal(remoteInstallerLink({ host: "", user: "pico" }), null);
  assert.equal(remoteInstallerLink({ host: "a b&c", user: "pico" }), null);
});

test("Remote Installer's link fills in the Luckfox board and keeps other parameters", () => {
  assert.deepEqual(linuxTargetOf("?linuxHost=192.168.1.188&linuxUser=pico"), { host: "192.168.1.188", user: "pico", rest: "" });
  assert.deepEqual(linuxTargetOf("?flow=abc&linuxHost=luckfox.local"), { host: "luckfox.local", user: "", rest: "flow=abc" });
  assert.equal(linuxTargetOf("?flow=abc"), null);
});

test("a link with a bad address or user changes nothing", () => {
  for (const q of ["?linuxHost=", "?linuxHost=evil.com/x", "?linuxHost=1.2.3.4&linuxUser=root;rm"]) {
    const r = linuxTargetOf(q);
    assert.match(r.error, /not valid: nothing was changed/, q);
    assert.equal(r.host, undefined, q);
  }
});
