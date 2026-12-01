// Waveshare ESP32-S3-ETH camera: pins as Waveshare's demos, the camera's power on
// GPIO 8 (LOW = on), and the camera pins free only while the flow has no camera.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { build, analyze, validate } = require("../lib/flow");
const { boards, publicBoards } = require("../lib/boards");

const b = boards["esp32s3-eth"];
const example = require("../examples/esp32s3-eth-camera.json");

test("the camera pins are Waveshare's (13_ETH_Web_CAM) and its power pin is GPIO 8", () => {
  assert.deepEqual(b.camera, {
    pwdn: -1, reset: -1, xclk: 3, sda: 48, scl: 47,
    d7: 18, d6: 15, d5: 38, d4: 40, d3: 42, d2: 46, d1: 45, d0: 41,
    vsync: 1, href: 2, pclk: 39,
  });
  assert.deepEqual(b.cameraPower, { pin: 8, on: "LOW" });
  assert.ok(b.stillCamera);
  assert.ok(!b.gpio.includes(8), "the power pin is not offered");
  const pub = publicBoards().find((x) => x.id === "esp32s3-eth");
  assert.equal(pub.cameraShared, true);
  assert.ok(pub.features.includes("stillcam"));
  assert.ok(pub.features.includes("camera"));
});

test("the camera example builds over Ethernet and switches the camera on first", () => {
  const fw = build(validate(structuredClone(example.flow)), { board: "esp32s3-eth", mqtt: false, link: "ethernet", eth: b.eth });
  assert.match(fw.source, /bool mfStillBegin\d+\(\) \{\n  pinMode\(8, OUTPUT\); digitalWrite\(8, LOW\); delay\(10\); \/\/ camera power on\n  camera_config_t c;/);
  assert.match(fw.source, /c\.pin_xclk = 3;[\s\S]*c\.pin_sccb_sda = 48;[\s\S]*c\.pin_d0 = 41;[\s\S]*c\.pin_pclk = 39;/);
  // OV5640: mounted the other way up (as Waveshare's demo flips it).
  assert.match(fw.source, /s->set_vflip\(s, 1\);/);
  assert.ok(fw.source.includes("Adafruit_NeoPixel"), "the onboard RGB LED");
  // Other camera boards are unchanged: no power pin.
  const freenove = build(validate(structuredClone(require("../examples/freenove-s3-camera.json").flow)), { board: "freenove-s3cam", ssid: "n", mqtt: false });
  assert.ok(!/camera power on/.test(freenove.source));
});

test("hello: the start-up lines again, with the address, web page and picture (example #16)", () => {
  const aoi = require("../examples/esp32s3-eth-aoi-camera.json");
  for (const profile of ["debug", "release"]) {
    const fw = build(validate(structuredClone(aoi.flow)), { board: "esp32s3-eth", profile, mqtt: false, link: "ethernet", eth: b.eth });
    assert.match(fw.source, /String mfHello\(\) \{/, profile);
    assert.ok(fw.source.includes('if (cmd == "hello") return mfHello();'), profile);
    assert.match(fw.source, /bool up = mfNetUp\(\);\n  String ip = ETH\.localIP\(\)\.toString\(\);/, "Ethernet calls");
    assert.match(fw.source, /Camera picture: http:\/\/"\) \+ ip \+ "\/camera\/cam\.png \(type camera for a new one\)/);
  }
  // The camera command names the PNG too.
  const dbg = build(validate(structuredClone(aoi.flow)), { board: "esp32s3-eth", profile: "debug", mqtt: false, link: "ethernet", eth: b.eth });
  assert.match(dbg.source, /\.png \(PNG\) or " \+ at \+ "\.jpg \(JPEG\)"/);
  // Microflow's terminal says hello once each time it connects.
  const app = require("node:fs").readFileSync(require("node:path").join(__dirname, "../public/app.js"), "utf8");
  assert.match(app, /if \(connected && !serialWasConnected && !browserSerial\.peeking\)\s*\n\s*\/\/[^\n]*\n[^\n]*\n\s*setTimeout\(\(\) => serialConnected\(\) && chipSend\("hello\\n"\)/);
});

test("a Colour JPEG camera's picture is recognised (saved as .jpg on the PC)", () => {
  const { jpegInfo, info, encode } = require("../lib/png");
  // SOI, an APP0 segment, then SOF0 with 480 × 640, 3 components.
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(jpegInfo(jpg), { width: 640, height: 480, channels: 3 });
  assert.equal(info(jpg), null, "not a PNG");
  assert.equal(jpegInfo(Buffer.from("not a picture at all")), null);
  const pngFile = encode(2, 2, 3, Buffer.alloc(12));
  assert.equal(jpegInfo(pngFile), null);
});

test("with a camera, its pins are the camera's; without one, they are free", () => {
  const withPin = (pin, camera) => {
    const f = structuredClone(example.flow);
    f.nodes.push({ id: "btn", type: "pin-in", label: "Button", x: 0, y: 600, name: `BTN${pin}`, config: { kind: "button", signal: "level", pin } });
    f.edges.push({ from: "btn", to: "ledState" });
    f.parts.push({ id: "pb", type: "button", name: "Button", pins: { pin }, config: {} });
    if (!camera) {
      f.nodes = f.nodes.filter((n) => n.type !== "camera");
      f.edges = f.edges.filter((e) => e.to !== "cam" && e.from !== "cam");
    }
    return analyze(validate(f), "esp32s3-eth").errors;
  };
  assert.ok(withPin(40, true).some((e) => /GPIO 40 is the camera's D4 pin/.test(e)), "D4 taken by the camera");
  assert.deepEqual(withPin(40, false).filter((e) => /camera/.test(e)), [], "free without a camera");
  assert.deepEqual(withPin(16, true).filter((e) => /camera/.test(e)), [], "GPIO 16 is not a camera pin");
});
