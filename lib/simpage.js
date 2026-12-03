// The simulator's web pages (/sim): the HTML of a flow's Web page nodes. A flow can come
// from someone else, so its pages must not reach the IDE's own API (saved WiFi password,
// uploads). They run in a sandbox: an origin of their own, without cookies.
//
// The sandbox makes their requests come from origin "null". To let them reach the
// simulated board (/sim/api, /sim/terminal, /sim/camera) and nothing else, the pages are
// shown under a secret address, /sim/~<token>/…: their relative URLs (api/…) keep it.
const { randomBytes } = require("node:crypto");
const TOKEN = randomBytes(18).toString("base64url"); // new at each start
const PREFIX = `/sim/~${TOKEN}`;

// Before the origin check and the login: the secret address stands for /sim here.
function open(req, res, next) {
  if (!req.url.startsWith(PREFIX + "/")) return next();
  req.simPage = true;
  req.url = "/sim" + req.url.slice(PREFIX.length);
  // (only the sandboxed page knows the address; its origin is always "null")
  res.set("Access-Control-Allow-Origin", "null");
  if (req.method === "OPTIONS")
    return res.set({ "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type" }).status(204).end();
  next();
}
const address = (path) => PREFIX + path;
const isolate = (res) =>
  res.set({
    "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads",
    "Referrer-Policy": "no-referrer", // the address stays secret
  });
module.exports = { open, address, isolate };
