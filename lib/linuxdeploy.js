// Linux boards (Luckfox Pico Ultra W): one-time setup and flow deployment over SSH.
//
// Setup (password login, once): makes an SSH key for Microflow on this PC, installs
// its public half on the board, installs Node.js (nodejs.org, checked against its
// SHA-256 list), copies the runtime (linux/agent.js + lib/) to ~/microflow and adds
// the "microflow" systemd service. After that, deploying needs no password: the
// flow goes to ~/microflow/deploy.json over SSH with the key, and the runtime
// restarts the flow by itself.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.join(__dirname, "..");
const KEY = path.join(os.homedir(), ".ssh", "microflow_ed25519");
const NODE_DIR = "/opt/microflow-node";
const APP = "microflow"; // ~/microflow on the board, and the service name
const PORT = 1880;

function checkTarget({ host, user }) {
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host || ""))
    throw Error("Enter the board's IP address or host name (e.g. 192.168.1.188).");
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(user || ""))
    throw Error("Enter the board's user name (pico on the Luckfox Ubuntu image).");
}
// ssh runs this to read the password (MF_SSH_PASS in its environment).
function askpassProgram() {
  const js = path.join(ROOT, "linux", "askpass.js");
  const file = path.join(os.tmpdir(), process.platform === "win32" ? "microflow-askpass.cmd" : "microflow-askpass.sh");
  const text =
    process.platform === "win32"
      ? `@"${process.execPath}" "${js}"\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${js}"\n`;
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text, { mode: 0o700 });
  return file;
}
// Runs a command on the board. password: log in with it (setup); otherwise the key.
// input: bytes for the command's stdin. onLine: each output line as it comes.
function ssh({ host, user, password }, command, { input, onLine, timeout = 120000 } = {}) {
  checkTarget({ host, user });
  const args = [
    "-o", "ConnectTimeout=8",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "ServerAliveInterval=15",
  ];
  const env = { ...process.env };
  if (password) {
    args.push("-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "NumberOfPasswordPrompts=1", "-o", "PubkeyAuthentication=no");
    Object.assign(env, { SSH_ASKPASS: askpassProgram(), SSH_ASKPASS_REQUIRE: "force", DISPLAY: env.DISPLAY || "microflow", MF_SSH_PASS: password });
  } else {
    if (!fs.existsSync(KEY)) throw Error("This PC has no Microflow key for the board yet: run the board setup first.");
    args.push("-i", KEY, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes");
  }
  args.push(`${user}@${host}`, command);
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", args, { env, windowsHide: true });
    let out = "",
      err = "",
      partial = "";
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on("data", (d) => {
      out += d;
      if (!onLine) return;
      partial += d;
      const lines = partial.split(/\r?\n/);
      partial = lines.pop();
      lines.forEach(onLine);
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) =>
      reject(Error(e.code === "ENOENT" ? "ssh is not installed on this PC (Windows: Settings → Optional features → OpenSSH Client)." : e.message)),
    );
    child.on("close", (code) => {
      clearTimeout(timer);
      if (partial && onLine) onLine(partial);
      if (code === 0) return resolve(out);
      reject(Object.assign(Error(sshProblem(err, { host, user, password }) || `ssh exited with ${code}: ${err.trim() || out.trim().split("\n").pop()}`), { code, stderr: err }));
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}
function sshProblem(err, { host, user, password }) {
  if (/Permission denied/i.test(err))
    return password
      ? `${host} refused the login for ${user}: check the user name and password.`
      : `${host} refused Microflow's key: run the board setup again (it reinstalls the key).`;
  if (/timed out|No route|unreachable|Could not resolve/i.test(err))
    return `Cannot reach ${host} on SSH (port 22): is the board on and on this network?`;
  if (/Connection refused/i.test(err)) return `${host} does not accept SSH (port 22 refused).`;
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(err))
    return `${host}'s SSH key changed (a newly flashed board?). If you trust it, remove the old entry: ssh-keygen -R ${host}`;
  return "";
}
// The runtime's files: linux/agent.js + package.json at the top, lib/*.js in lib/.
function bundleFiles() {
  const files = [
    ["agent.js", path.join(ROOT, "linux", "agent.js")],
    ["package.json", path.join(ROOT, "linux", "package.json")],
  ];
  for (const f of fs.readdirSync(path.join(ROOT, "lib")).filter((f) => f.endsWith(".js")).sort())
    files.push([`lib/${f}`, path.join(ROOT, "lib", f)]);
  return files;
}
function bundleVersion(files = bundleFiles()) {
  const h = crypto.createHash("sha256");
  for (const [name, file] of files) h.update(name).update(fs.readFileSync(file));
  return h.digest("hex").slice(0, 12);
}
// One shell script that writes every file (base64), run by bash on the board: needs
// nothing on the PC but ssh, and nothing on the board but coreutils.
function bundleScript(files = bundleFiles(), version = bundleVersion(files)) {
  const lines = ["set -e", `D="$HOME/${APP}"`, 'mkdir -p "$D/lib"'];
  for (const [name, file] of files) {
    lines.push(`base64 -d > "$D/${name}.new" <<'MF_EOF'`);
    lines.push(...fs.readFileSync(file).toString("base64").match(/.{1,76}/g));
    lines.push("MF_EOF", `mv "$D/${name}.new" "$D/${name}"`);
  }
  lines.push(`echo ${version} > "$D/VERSION"`);
  return lines.join("\n") + "\n";
}
const SERVICE = (user) => `[Unit]
Description=Microflow flow runtime
After=network-online.target
Wants=network-online.target

[Service]
# root: only root may use the GPIO, PWM and ADC files on the Luckfox image.
ExecStart=${NODE_DIR}/bin/node /home/${user}/${APP}/agent.js
WorkingDirectory=/home/${user}/${APP}
Restart=always
RestartSec=2
Environment=MF_PORT=${PORT}

[Install]
WantedBy=multi-user.target
`;
// Installs Node.js from nodejs.org: the newest 22 LTS (or 24) for 32-bit ARM.
const NODE_SCRIPT = `set -e
N=${NODE_DIR}
if [ -x $N/bin/node ]; then echo "Node.js $($N/bin/node -v) already installed"; exit 0; fi
case "$(uname -m)" in armv7l) A=linux-armv7l;; aarch64) A=linux-arm64;; x86_64) A=linux-x64;; *) echo "unsupported CPU $(uname -m)"; exit 3;; esac
command -v curl >/dev/null || { echo "curl is missing: sudo apt install curl"; exit 4; }
for v in 22 24; do
  U=https://nodejs.org/dist/latest-v$v.x
  SUMS=$(curl -fsSL $U/SHASUMS256.txt) || continue
  F=$(printf '%s\\n' "$SUMS" | awk -v a="$A.tar.xz" '$2 ~ a"$" {print $2; exit}')
  [ -n "$F" ] && break
done
[ -n "$F" ] || { echo "no Node.js build for $A on nodejs.org"; exit 5; }
echo "Downloading $F…"
curl -fsSL $U/$F -o /tmp/mf-node.tar.xz
echo "$(printf '%s\\n' "$SUMS" | awk -v f="$F" '$2==f {print $1}')  /tmp/mf-node.tar.xz" | sha256sum -c -
mkdir -p $N
tar -xJf /tmp/mf-node.tar.xz -C $N --strip-components=1
rm -f /tmp/mf-node.tar.xz
echo "Installed Node.js $($N/bin/node -v)"
`;
// as root: sudo -S reads the password from the first line of stdin, bash the rest.
function sudoInput(password, script) {
  return `${password}\n${script}`;
}
function makeKey() {
  if (fs.existsSync(KEY)) return false;
  fs.mkdirSync(path.dirname(KEY), { recursive: true });
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "microflow", "-f", KEY], { windowsHide: true });
  return true;
}
async function setup({ host, user = "pico", password }, log = () => {}) {
  checkTarget({ host, user });
  if (!password) throw Error("Enter the board's password (luckfox on the Luckfox Ubuntu image).");
  const target = { host, user, password };
  log(`Connecting to ${user}@${host}…`);
  const info = await ssh(target, "uname -m; . /etc/os-release; echo $PRETTY_NAME; cat /proc/device-tree/model 2>/dev/null | tr -d '\\0'; echo");
  log(`  ${info.trim().split("\n").join(" · ")}`);
  if (makeKey()) log(`Made the SSH key ${KEY}`);
  const pub = fs.readFileSync(KEY + ".pub", "utf8").trim();
  await ssh(target, `umask 077; mkdir -p ~/.ssh; touch ~/.ssh/authorized_keys; grep -qxF '${pub}' ~/.ssh/authorized_keys || echo '${pub}' >> ~/.ssh/authorized_keys`);
  log("Installed this PC's key on the board (no password needed from now on)");
  const keyed = { host, user };
  log("Checking Node.js (first time: downloads about 25 MB, a few minutes)…");
  await ssh(target, "sudo -S -p '' bash -s", { input: sudoInput(password, NODE_SCRIPT), onLine: (l) => l && log("  " + l), timeout: 900000 });
  log("Copying the Microflow runtime…");
  const files = bundleFiles();
  const version = bundleVersion(files);
  await ssh(keyed, "bash -s", { input: bundleScript(files, version), timeout: 300000 });
  log(`  runtime ${version} (${files.length} files) in ~/${APP}`);
  log("Installing the MQTT library (npm)…");
  await ssh(keyed, `cd ~/${APP} && PATH=${NODE_DIR}/bin:$PATH npm install --omit=dev --no-audit --no-fund --loglevel=error`, {
    onLine: (l) => l && log("  " + l),
    timeout: 900000,
  });
  log("Adding the microflow service…");
  const unit = SERVICE(user).replace(/'/g, "");
  await ssh(target, "sudo -S -p '' bash -s", {
    input: sudoInput(password, `set -e\ncat > /etc/systemd/system/${APP}.service <<'MF_EOF'\n${unit}MF_EOF\nsystemctl daemon-reload\nsystemctl enable ${APP} >/dev/null 2>&1\nsystemctl restart ${APP}\nsleep 3\nsystemctl is-active ${APP}\n`),
    onLine: (l) => l && log("  service: " + l),
  });
  const s = await status(host).catch((e) => ({ error: e.message }));
  if (s.error) log(`  The runtime does not answer on port ${PORT} yet (${s.error}); see: sudo journalctl -u ${APP}`);
  else log(`Ready: Microflow runtime on http://${host}:${PORT}/mf (Node.js ${s.node})`);
  log(`Tip: change the board's password (passwd) — Microflow uses its key from now on.`);
  return { ok: !s.error, version, status: s.error ? null : s };
}
// Sends a flow to a set-up board. Updates the runtime first when this PC's is newer.
async function deploy({ host, user = "pico", flow, broker, deviceId, name }, log = () => {}) {
  const target = { host, user };
  const files = bundleFiles();
  const version = bundleVersion(files);
  let theirs = "";
  try {
    theirs = (await ssh(target, `cat ~/${APP}/VERSION 2>/dev/null || true`)).trim();
  } catch (e) {
    if (/no Microflow key/.test(e.message)) throw e;
    throw Object.assign(Error(e.message), { stage: "upload" });
  }
  if (!theirs) throw Error(`The Microflow runtime is not installed on ${host}: run the board setup first.`);
  if (theirs !== version) {
    log(`Updating the runtime on the board (${theirs} → ${version})…`);
    await ssh(target, "bash -s", { input: bundleScript(files, version), timeout: 300000 });
    await new Promise((r) => setTimeout(r, 4000)); // the service restarts with it
  }
  const at = new Date().toISOString();
  const body = JSON.stringify({ name, at, deviceId, broker: broker?.url ? broker : undefined, flow });
  await ssh(target, `cat > ~/${APP}/deploy.json.new && mv ~/${APP}/deploy.json.new ~/${APP}/deploy.json`, { input: body });
  log(`Flow sent to ${host}; waiting for the runtime…`);
  // The runtime checks deploy.json twice a second.
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const s = await status(host).catch(() => null);
    if (s?.flow?.at === at) {
      if (s.problem) throw Object.assign(Error(`The board did not start the flow: ${s.problem}`), { stage: "upload" });
      return { ok: true, version, status: s };
    }
  }
  throw Object.assign(Error(`The flow was copied, but the runtime on ${host}:${PORT} did not report it running (see: sudo journalctl -u ${APP}).`), { stage: "upload" });
}
async function status(host) {
  const res = await fetch(`http://${host}:${PORT}/mf`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw Error(`HTTP ${res.status}`);
  return res.json();
}
module.exports = { setup, deploy, status, ssh, bundleFiles, bundleVersion, bundleScript, checkTarget, KEY, PORT, SERVICE };
