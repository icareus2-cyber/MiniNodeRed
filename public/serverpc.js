// ── Whose COM ports? ──
// The server lists and opens the ports of the PC that runs Microflow. The page is often
// open somewhere else, as a web site (micrologiclink.com): the board is then on that
// computer, and COM29 of the server is not its COM4. Everything that chooses a USB port
// asks awayFromServer() and then uses the browser's own ports (Web Serial) first.
const onServerPc = (host) => /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i.test(host);
const awayFromServer = () => typeof location !== "undefined" && !onServerPc(location.hostname);
// The USB section and uploads use this computer's ports, not the server's.
const usbIsHere = () => awayFromServer() && document.getElementById("serialTransport")?.value === "browser";
// The first upload method: the one used last, but away from the server never the server
// PC's cable by itself (methods: the ones offered).
function firstUploadMethod(saved, methods, away) {
  if (away && methods.includes("web") && (!saved || saved === "usb")) return "web";
  return methods.includes(saved) ? saved : methods.includes("usb") && !away ? "usb" : methods[0];
}
if (typeof module !== "undefined") module.exports = { onServerPc, awayFromServer, firstUploadMethod };
