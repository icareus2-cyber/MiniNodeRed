// The simulator in the browser does what the server's does (lib/simbundle.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { bundle } = require("../lib/simbundle");
const { SimGroup } = require("../lib/simgroup");

const world = { setTimeout, clearTimeout, setInterval, clearInterval, TextDecoder, TextEncoder, console, URL, structuredClone, atob, btoa, performance };
world.globalThis = world;
vm.createContext(world);
vm.runInContext(bundle() + ";globalThis.Sim = MicroflowSim", world);

const dir = path.join(__dirname, "../examples");
const none = { chip: "none", name: "none", deviceId: "mf-none", flow: { name: "none", nodes: [], edges: [] } };
function starts(Group, flow) {
  const said = [];
  const g = new Group((kind, message) => kind !== "trace" && said.push(`${kind}: ${message}`), {});
  let status;
  try {
    status = JSON.stringify(g.start({ mode: "host", chips: [{ chip: "A", name: "Board A", deviceId: "mf-a", flow: structuredClone(flow) }, none] }));
  } catch (e) {
    status = "error: " + e.message;
  }
  g.stop();
  return { status, said };
}
test("every example starts in the browser's simulator as it does in the server's", () => {
  let n = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    const flow = doc.flow || doc;
    if (!flow.nodes) continue;
    assert.deepEqual(JSON.parse(JSON.stringify(starts(world.Sim.SimGroup, flow))), starts(SimGroup, flow), f);
    n++;
  }
  assert.ok(n > 40);
});
test("a guest's page asks its own simulator; nothing of it is asked of the server", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");
  assert.match(read("guest.js"), /if \(url\.startsWith\("runtime\/"\)\) return guestSimApi\(url, body, verb\);/);
  for (const f of ["index.html", "pair.html"]) assert.match(read(f), /<script src="guest\.js"><\/script>\s+<script src="guestsim\.js"><\/script>/);
  for (const f of ["autorun.js", "iopanel.js", "pair.js"]) assert.doesNotMatch(read(f), /fetch\("\/sim\/terminal/);
});
