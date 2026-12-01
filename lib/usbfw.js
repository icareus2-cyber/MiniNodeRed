// Serial port node: the board's USB link to the PC. In debug builds it sends what it
// receives to the IDE once the IDE has checked the connection (handshake "mf?", then
// "pics on"; public/usbpics.js):
//   a Camera picture ({"image": …}) → the picture itself, as JPEG lines (lib/camerafw.js)
//   any other value                → MFV:{"node":"<id>","v":"<value>"}
// The IDE shows them on the Screen nodes wired after it. Release builds have no
// handshake, so the node sends nothing there.
const help =
  'The board\'s USB serial link to this PC. Wire it after the node whose values or pictures you want to see, and a Screen node after it: on the real board (Debug build), each Camera picture it receives is sent to the PC over USB as a JPEG and shown on that Screen (and saved in captures/); other values are shown as text. The PC starts it after checking the connection (▶ Start, or the button after an upload): serial port open, 115200 baud, the board answering the "mf?" handshake. A VGA picture takes about 4 s at 115200 baud, and the board\'s flow waits meanwhile. In the PC simulation it passes values straight on.';

function globals(n, i, build) {
  if (!build?.debug) return "";
  return `#ifndef MF_USB_OUT
#define MF_USB_OUT 1
// Serial port node: off until the IDE has checked the connection and sent "pics on".
bool mfUsbPics = false;
#endif`;
}
function body(n, i, build) {
  if (!build?.debug) return "";
  const id = JSON.stringify(n.id);
  return `if (mfUsbPics) { // to the PC over USB serial (the IDE's Screen)
#ifdef MF_USB_PICS
    if (mfJson::jsonHas(value, "image") && *mfUsbStill) mfUsbPicture(${id}, (uint32_t)mfJson::jsonNumber(value, "shot", 0), *mfUsbStill);
    else
#endif
    Serial.println(String("MFV:") + mfJson::Json().add("node", ${id}).add("v", value).text());
  }`;
}
module.exports = { help, globals, body };
