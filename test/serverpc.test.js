// Whose COM ports (public/serverpc.js): opened as a web site from another computer, an
// upload goes to that computer's USB, not to a port of the server PC.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { firstUploadMethod } = require("../public/serverpc");
const all = ["web", "usb", "mqtt", "lan"];

test("away from the server the upload uses this computer's USB, whatever was saved", () => {
  assert.equal(firstUploadMethod("usb", all, true), "web", "saved before: the server PC's cable");
  assert.equal(firstUploadMethod(null, all, true), "web");
  assert.equal(firstUploadMethod("mqtt", all, true), "mqtt", "a remote update stays chosen");
  assert.equal(firstUploadMethod(null, ["usb"], true), "usb", "a browser without Web Serial");
});
test("on the server PC nothing changes", () => {
  assert.equal(firstUploadMethod(null, all, false), "usb");
  assert.equal(firstUploadMethod("usb", all, false), "usb");
  assert.equal(firstUploadMethod("web", all, false), "web");
  assert.equal(firstUploadMethod("mqtt", ["usb"], false), "usb");
});
