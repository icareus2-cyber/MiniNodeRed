// The Device panel's serial buttons: a pair, Connect (greyed while connected, naming
// the port) and Disconnect (only while connected), for Local serial and Web Serial.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Connect serial and Disconnect are a pair of buttons that follow the connection", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  assert.match(html, /<div class="two serial-buttons">\s*<button id="serialConnect">Connect serial<\/button\s*><button id="serialDisconnect" disabled/);
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8").replace(/\r\n/g, "\n");
  const ui = /function updateSerialUI\(connected, message\) \{[\s\S]*?\n\}\n/.exec(app)[0];
  assert.match(ui, /\$\("serialConnect"\)\.textContent = connected \? `Connected\$\{where \? " " \+ where : ""\}` : "Connect serial";/);
  assert.match(ui, /\$\("serialConnect"\)\.disabled = connected \|\| serialBusy;/);
  assert.match(ui, /\$\("serialDisconnect"\)\.disabled = !connected \|\| serialBusy;/);
  // Disconnect uses the same handler, only when a port is open.
  assert.match(app, /\$\("serialDisconnect"\)\.onclick = \(\) => \{\n  if \(serialConnected\(\) && !serialBusy\) \$\("serialConnect"\)\.onclick\(\);\n\};/);
  assert.doesNotMatch(app, /"Disconnect serial"/);
});
