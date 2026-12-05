// Copies the phone panel (phone-panel/) into the Worker's static files (site/assets/),
// so micrologiclink.com/pwa/ is served by Cloudflare itself and keeps working while this
// PC is off. Run before deploying:  node site/copy-panel.js  then  cd site && npx wrangler@4.40.0 deploy
// Its security headers apply to /pwa/ only (the rest of the site is the app's).
const fs = require("fs");
const path = require("path");

const PREFIX = "/pwa";
function copyPanel(target = path.join(__dirname, "assets")) {
  const from = path.join(__dirname, "..", "phone-panel");
  const to = path.join(target, PREFIX.slice(1));
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const files = [];
  const walk = (dir, rel = "") => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = path.posix.join(rel, e.name);
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (!["README.md", "_headers"].includes(r)) {
        fs.mkdirSync(path.join(to, path.dirname(r)), { recursive: true });
        fs.copyFileSync(path.join(dir, e.name), path.join(to, r));
        files.push(r);
      }
    }
  };
  walk(from);
  // phone-panel/_headers is written for the site's root: move its paths under /pwa.
  const headers = fs
    .readFileSync(path.join(from, "_headers"), "utf8")
    .split(/\r?\n/)
    .map((line) => (/^\//.test(line) ? PREFIX + line : line))
    .join("\n");
  fs.writeFileSync(path.join(target, "_headers"), headers);
  return files;
}
module.exports = { copyPanel, PREFIX };
if (require.main === module) {
  const files = copyPanel();
  console.log(`Copied ${files.length} files to site/assets${PREFIX}/ and wrote site/assets/_headers.`);
}
