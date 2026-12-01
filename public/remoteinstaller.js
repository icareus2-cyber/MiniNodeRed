// Links between Microflow and Remote Installer (C:\Projects\remote-installer), a
// desktop app that looks after Linux boards (Wi-Fi, password, Tailscale, camera).
// - Microflow → Remote Installer: remoteinstaller://ssh?host=…&user=…&tab=microflow
//   opens it on Luckfox > Microflow with the board filled in (it never connects by
//   itself and links carry no password).
// - Remote Installer → Microflow: /?linuxHost=<ip>&linuxUser=<user> fills in the
//   Luckfox upload dialog's board (remembered only, nothing connects or uploads).
const LINUX_HOST = /^[A-Za-z0-9.-]{1,253}$/;
const LINUX_USER = /^[a-z_][a-z0-9_-]{0,31}$/;
function remoteInstallerLink({ host, user }) {
  if (!LINUX_HOST.test(host || "")) return null;
  const q = new URLSearchParams({ host });
  if (user && LINUX_USER.test(user)) q.set("user", user);
  q.set("tab", "microflow");
  return `remoteinstaller://ssh?${q}`;
}
// The board a link names, { host, user } (user may be ""), { error } or null (none).
// rest: the page's query without the link's parameters (to replace the address).
function linuxTargetOf(search) {
  const params = new URLSearchParams(search);
  const host = (params.get("linuxHost") || "").trim();
  const user = (params.get("linuxUser") || "").trim();
  if (!params.has("linuxHost")) return null;
  params.delete("linuxHost");
  params.delete("linuxUser");
  const rest = params.toString();
  if (!LINUX_HOST.test(host) || (user && !LINUX_USER.test(user)))
    return { error: "The link's Luckfox address or user is not valid: nothing was changed.", rest };
  return { host, user, rest };
}
if (typeof module !== "undefined") module.exports = { remoteInstallerLink, linuxTargetOf };
