// Camera pictures over USB serial: the IDE's parser (public/usbpics.js) against lines
// made the way the firmware makes them (lib/camerafw.js), and the firmware's parts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { UsbPictureParser, mfCrc32 } = require("../public/usbpics");
const { build } = require("../lib/flow");

// The firmware's output for one picture: header, 96-character base64 lines, CRC.
function frames(jpeg, head = {}) {
  const b64 = Buffer.from(jpeg).toString("base64");
  const lines = [`MFIMG:${JSON.stringify({ node: "cam", shot: 3, width: 640, height: 480, bytes: jpeg.length, ...head })}`];
  for (let i = 0; i < b64.length; i += 96) lines.push("MFB:" + b64.slice(i, i + 96));
  lines.push("MFIMG.:" + mfCrc32(jpeg).toString(16).padStart(8, "0"));
  return "\r\n" + lines.join("\r\n") + "\r\n";
}
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("x".repeat(1000)), Buffer.from([0xff, 0xd9])]);
const parse = (text, chunk = 37) => {
  const got = { pictures: [], problems: [], shown: "" };
  const p = new UsbPictureParser({ onPicture: (x) => got.pictures.push(x), onProblem: (t) => got.problems.push(t) });
  for (let i = 0; i < text.length; i += chunk) got.shown += p.feed(text.slice(i, i + chunk));
  return got;
};

test("CRC-32 matches zlib's", () => {
  assert.equal(mfCrc32(jpeg), zlib.crc32(jpeg));
});
test("a picture in pieces, between console lines, comes out whole", () => {
  const text = "Camera: {\"image\":\"http://0.0.0.0/camera/cam.png\"}\n" + frames(jpeg) + "Picture info: ok\nMF:{\"build\":\"x\"}\n";
  for (const chunk of [1, 7, 37, 4096]) {
    const got = parse(text, chunk);
    assert.equal(got.problems.length, 0, got.problems.join("; "));
    assert.equal(got.pictures.length, 1);
    assert.deepEqual(Buffer.from(got.pictures[0].jpeg), jpeg);
    assert.equal(got.pictures[0].width, 640);
    assert.equal(got.pictures[0].shot, 3);
    // The console keeps everything else (status lines are the chip parser's job).
    assert.doesNotMatch(got.shown, /MFIMG|MFB:/);
    assert.match(got.shown, /Camera: \{"image"/);
    assert.match(got.shown, /Picture info: ok\nMF:\{"build":"x"\}\n$/);
  }
});
test("lost or damaged data is reported, not shown as a picture", () => {
  const lines = frames(jpeg).split("\r\n");
  // A base64 line lost (a loose cable or a full buffer).
  const lost = parse(lines.filter((l, i) => i !== 3).join("\r\n"));
  assert.equal(lost.pictures.length, 0);
  assert.match(lost.problems[0], /of 1006 bytes arrived; serial data was lost/);
  // One character changed: the CRC catches it.
  const bad = lines.map((l, i) => (i === 3 ? l.slice(0, 10) + (l[10] === "A" ? "B" : "A") + l.slice(11) : l));
  const damaged = parse(bad.join("\r\n"));
  assert.equal(damaged.pictures.length, 0);
  assert.match(damaged.problems[0], /damaged \(CRC check failed\)/);
  // A new picture before the end of the last one.
  const cut = parse(lines.slice(0, 4).join("\r\n") + frames(jpeg, { shot: 4 }));
  assert.equal(cut.pictures.length, 1);
  assert.equal(cut.pictures[0].shot, 4);
  assert.match(cut.problems[0], /picture 3 was cut off/);
  // The board could not make the JPEG.
  assert.match(parse("MFIMG!:out of memory\n").problems[0], /out of memory/);
});
test("text that only starts like a picture line is not held back", () => {
  assert.equal(parse("MFX hello\n", 2).shown, "MFX hello\n");
  const p = new UsbPictureParser();
  assert.equal(p.feed("MFI"), ""); // could still become MFIMG:
  assert.equal(p.feed("X\n"), "MFIX\n");
});

test("values from a Serial port node come out as values", () => {
  const values = [];
  const p = new UsbPictureParser({ onValue: (x) => values.push(x) });
  assert.equal(p.feed('hello\nMFV:{"node":"usb","v":"21.5"}\nbye\n'), "hello\nbye\n");
  assert.deepEqual(values, [{ node: "usb", v: "21.5" }]);
});

// Two paths: Push button → Camera, and a timer → Serial port → Screen.
const cameraFlow = (withPort = true) => ({
  name: "Cam",
  nodes: [
    { id: "go", type: "test-button", config: {} },
    { id: "cam", type: "camera", config: { sensor: "ov5640", size: "VGA" } },
    { id: "tick", type: "inject", config: { payload: "x", interval: 1000 } },
    ...(withPort ? [{ id: "usb", type: "usb-out", config: {} }] : []),
    { id: "scr", type: "test-screen", config: {} },
  ],
  edges: [
    { from: "go", to: "cam" },
    ...(withPort
      ? [
          { from: "tick", to: "usb" },
          { from: "usb", to: "scr" },
        ]
      : [{ from: "tick", to: "scr" }]),
  ],
});
test("Serial port node: sends Camera pictures and values to the PC in debug builds", () => {
  const fw = build(cameraFlow(), { board: "freenove-s3cam", ssid: "n", mqtt: false, profile: "debug" });
  const debug = fw.source;
  assert.match(debug, /void mfUsbPicture\(/);
  assert.match(debug, /frame2jpg\(fb, 60, &jpg, &len\)/);
  assert.match(debug, /camera_fb_t\*\* mfUsbStill = &mfStill1;/);
  assert.match(debug, /if \(mfUsbPics\) \{/);
  assert.match(debug, /mfUsbPicture\("usb", \(uint32_t\)mfJson::jsonNumber\(value, "shot", 0\), \*mfUsbStill\)/);
  assert.match(debug, /String\("MFV:"\)/);
  assert.match(debug, /cmd == "pics"/, "pics on | off in the test terminal (the IDE's handshake)");
  assert.match(debug, /\\"pics\\":1/, "mf? tells the IDE");
  // The Screen after it shows the board's data on the PC: no "simulation only" warning.
  assert.ok(!fw.warnings.some((w) => /Screen.*simulation only/.test(w)), fw.warnings.join("\n"));
  // Release: no handshake, so nothing is sent (and the build says so).
  const release = build(cameraFlow(), { board: "freenove-s3cam", ssid: "n", mqtt: false, profile: "release" });
  assert.doesNotMatch(release.source, /mfUsbPicture|mfUsbPics|\\"pics\\"/);
  assert.ok(release.warnings.some((w) => /Serial port: a release build/.test(w)));
  // Without a Serial port node: nothing over USB, and the Screen is simulation only.
  const none = build(cameraFlow(false), { board: "freenove-s3cam", ssid: "n", mqtt: false, profile: "debug" });
  assert.doesNotMatch(none.source, /mfUsbPicture|\\"pics\\"|cmd == "pics"/);
  assert.ok(none.warnings.some((w) => /simulation only/.test(w)));
});
