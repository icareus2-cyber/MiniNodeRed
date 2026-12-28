// Camera node (boards with stillCamera: the Freenove ESP32-S3 WROOM CAM and the
// Waveshare ESP32-S3-ETH, both with 8 MB PSRAM): each rising edge (off → on) on its
// input takes a still picture. The board keeps the latest one in PSRAM and serves it
// as a PNG file at http://<board IP>/camera/<node id>.png; the PNG is encoded while it
// is sent (stored deflate blocks), so it needs no memory beyond the picture itself.
// The node sends {"image": <that URL>, "width", "height", "shot"}; debug builds also
// report it to the IDE, which saves each picture as a PNG file on the PC and shows
// it in a floating window (public/app.js).
const { on } = require("./logic");
const png = require("./png");

const SENSORS = {
  ov2640: "OV2640 (2 MP, up to 1600 × 1200)",
  ov3660: "OV3660 (3 MP, up to 2048 × 1536)",
  ov5640: "OV5640 (5 MP, up to 2560 × 1920)",
};
// Sensor IDs as esp32-camera reports them (sensor->id.PID).
const PID = { ov2640: "0x26", ov3660: "0x3660", ov5640: "0x5640" };
const SIZES = {
  QVGA: [320, 240],
  VGA: [640, 480],
  SVGA: [800, 600],
  XGA: [1024, 768],
  HD: [1280, 720],
  SXGA: [1280, 1024],
  UXGA: [1600, 1200],
  QXGA: [2048, 1536],
  QSXGA: [2560, 1920],
};
// The largest picture each sensor takes.
const SENSOR_MAX = { ov2640: "UXGA", ov3660: "QXGA", ov5640: "QSXGA" };
// PSRAM the picture may use: the Freenove board's 8 MB (N8R8 and N16R8 alike; the
// first number is flash, which does not hold pictures), less what Wi-Fi, the web
// server and MQTT take from it.
const PSRAM = 8 * 1024 * 1024;
const MARGIN = 512 * 1024;
// (A Colour JPEG from the camera: about a quarter byte per pixel, with room to spare.)
const bytes = (size, color) =>
  color === "jpeg"
    ? Math.ceil((SIZES[size][0] * SIZES[size][1]) / 4)
    : SIZES[size][0] * SIZES[size][1] * (color === "gray" ? 1 : 2);
const ORDER = Object.keys(SIZES).reverse(); // largest first
// Auto: the largest picture the sensor takes that fits in memory.
function autoSize(sensor, color, free = PSRAM - MARGIN) {
  const order = ORDER.filter((k) => k !== "HD"); // 4:3 and 5:4 pictures only
  const max = order.indexOf(SENSOR_MAX[sensor] || "UXGA");
  return order.slice(max).find((k) => bytes(k, color) <= free) || "QVGA";
}
const sizeOf = (c) =>
  c.size === "auto" ? autoSize(c.sensor, c.color) : c.size || "VGA";
// Settings that cannot work: a size the sensor does not take, or too large for PSRAM.
function problems(n) {
  const c = n.config || {};
  const label = n.label || "Camera";
  const size = c.size || "auto";
  if (size === "auto" || !SIZES[size]) return [];
  const sensor = c.sensor || "ov2640";
  const out = [];
  if (ORDER.indexOf(size) < ORDER.indexOf(SENSOR_MAX[sensor]))
    out.push(
      `${label}: the ${sensor.toUpperCase()} takes pictures up to ${SENSOR_MAX[sensor]}; choose a smaller resolution or Auto.`,
    );
  else if (bytes(size, c.color) > PSRAM - MARGIN)
    out.push(
      `${label}: a ${size} colour picture needs ${(bytes(size, c.color) / 1048576).toFixed(1)} MB, more than the board's 8 MB PSRAM leaves free; choose Grey, a smaller resolution or Auto.`,
    );
  return out;
}
const level = (key, label) => ({
  key,
  label,
  type: "number",
  default: 0,
  min: -2,
  max: 2,
  integer: true,
});
const fields = [
  {
    key: "sensor",
    label: "Image sensor",
    type: "select",
    default: "ov5640",
    options: SENSORS,
  },
  {
    key: "size",
    label: "Resolution",
    type: "select",
    default: "auto",
    options: {
      auto: "Auto (largest the sensor and memory allow)",
      ...Object.fromEntries(
        Object.entries(SIZES).map(([k, [w, h]]) => [k, `${k} · ${w} × ${h}`]),
      ),
    },
  },
  {
    key: "color",
    label: "Colour",
    type: "select",
    default: "color",
    options: {
      color: "Colour (24-bit RGB)",
      gray: "Grey (8-bit, smaller file)",
      jpeg: "Colour JPEG, made by the camera (fastest for web pages; OV2640 / OV3660 / OV5640)",
    },
  },
  level("brightness", "Brightness (−2 … 2)"),
  level("contrast", "Contrast (−2 … 2)"),
  level("saturation", "Saturation (−2 … 2)"),
  {
    key: "whiteBalance",
    label: "White balance",
    type: "select",
    default: "auto",
    options: {
      auto: "Auto",
      sunny: "Sunny",
      cloudy: "Cloudy",
      office: "Office (fluorescent)",
      home: "Home (incandescent)",
    },
  },
  {
    key: "mirror",
    label: "Mirror (left ↔ right)",
    type: "select",
    default: "no",
    options: { no: "No", yes: "Yes" },
  },
  {
    key: "flip",
    label: "Flip (upside down)",
    type: "select",
    default: "no",
    options: { no: "No", yes: "Yes" },
  },
  {
    key: "live",
    label: "Live video page (for focusing)",
    type: "select",
    default: "VGA",
    options: {
      off: "Off",
      QVGA: "QVGA · 320 × 240 (smoothest)",
      VGA: "VGA · 640 × 480",
      SVGA: "SVGA · 800 × 600 (most detail)",
    },
  },
  {
    key: "every",
    label: "With nothing on its trigger: a picture every … ms (0 = never)",
    type: "number",
    default: 0, // (a new Camera from PARTS gets 250: app.js PALETTE_NEW)
    min: 0,
    max: 3600000,
    integer: true,
  },
];
// Runs by itself: nothing is wired to its trigger, and a time is set.
const MIN_EVERY = 100;
const alone = (n, inputs) => (Number(n.config?.every) > 0 && !inputs.length ? Math.max(MIN_EVERY, Number(n.config.every)) : 0);
const LIVE_MINUTES = 5; // the live video stops by itself after this
const help =
  'Left dot, the trigger: takes a still picture on each rising edge (off → on), e.g. from a push button, a C/C++ or a Timer node. With nothing wired to it, the camera takes pictures by itself (set the time in its Properties; 0 = never). Right dot: after each picture, {"image": its address, "width", "height", "shot"} goes to what is wired there: a Screen shows the picture, Debug the text. The board keeps the latest picture and serves it at http://<board IP>/camera/<node id>.jpg (a JPEG, quick for web pages) and .png. Colour JPEG makes the camera itself compress the picture: the fastest choice for web pages, with no wait for the board to convert it. To see its pictures on the PC over USB, wire a USB to PC node and a Screen after it; or a C/C++ node that fires it can raise a shared variable (shared bool newPicture = false;), and another C/C++ node sends the latest picture to a USB to PC node with a Screen after it (see the example "Freenove S3 camera"). With a debug build (or the PC simulator) Microflow saves each picture as a PNG file in its captures folder; 🖼 on the box opens it in a floating window that stays on top, on any monitor. For focusing, open http://<board IP>/camera/live: live video with a sharpness number (set its size in Live video page; the flow pauses while it is open). Freenove ESP32-S3 WROOM CAM; on the Luckfox Pico Ultra W the pictures are simulated test pictures (no camera driven yet), served at the same /camera/<node id>.jpg address. Sending a large picture takes a few seconds, during which the flow waits.';
const ESP_WB = { auto: 0, sunny: 1, cloudy: 2, office: 3, home: 4 };

// ── Simulator ──
// A test picture: colour bars, a grey ramp and a white block that moves each shot.
function testPicture(c, shot) {
  const [w, h] = SIZES[sizeOf(c)];
  const ch = c.color === "gray" ? 1 : 3;
  const px = Buffer.alloc(w * h * ch);
  const bars = [
    [255, 255, 255],
    [255, 255, 0],
    [0, 255, 255],
    [0, 255, 0],
    [255, 0, 255],
    [255, 0, 0],
    [0, 0, 255],
    [0, 0, 0],
  ];
  const block = Math.floor(h / 6);
  const bx = ((shot * 97) % Math.max(1, w - block)) | 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let rgb;
      if (y >= h - block * 2 && y < h - block && x >= bx && x < bx + block)
        rgb = [255, 255, 255];
      else if (y < (h * 2) / 3) rgb = bars[Math.floor((x * 8) / w)];
      else {
        const g = Math.round((x * 255) / (w - 1));
        rgb = [g, g, g];
      }
      const k = (y * w + x) * ch;
      if (ch === 1)
        px[k] = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
      else [px[k], px[k + 1], px[k + 2]] = rgb;
    }
  return png.encode(w, h, ch, px);
}
function host(v, n, ctx) {
  const st = ctx.state;
  const now = on(v);
  const rise = now && !st.level;
  st.level = now;
  if (!rise) return undefined;
  st.shot = (st.shot || 0) + 1;
  const [width, height] = SIZES[sizeOf(n.config)];
  const url = ctx.still?.(testPicture(n.config, st.shot), st.shot);
  const out = JSON.stringify({ image: url, width, height, shot: st.shot });
  ctx.camera?.(out);
  return out;
}

// ── Firmware ──
// Pictures over USB serial (debug builds): a USB to PC node (lib/usbfw.js) that is
// sent a Camera picture sends the picture itself to the PC, as a JPEG in base64 text
// lines that the IDE puts together (public/usbpics.js):
//   MFIMG:{"node":"usb","shot":3,"width":640,"height":480,"bytes":24310}
//   MFB:<up to 96 base64 characters>        (as many lines as needed)
//   MFIMG.:<CRC-32 of the JPEG, 8 hex digits>
// At 115200 baud a VGA picture (about 30 KB) takes about 4 s; the flow waits meanwhile.
// mfUsbStill points at the (first) Camera's latest picture.
const USB_JPEG_QUALITY = 60;
const WEB_JPEG_QUALITY = 70; // /camera/<id>.jpg for web pages
// CameraBmp, for C/C++ nodes: the Camera's latest picture as a BMP file in memory
// (24-bit colour, made by esp32-camera's frame2bmp, in PSRAM), to read its pixels or
// use the file's bytes. Freed when the variable goes out of scope.
//   CameraBmp bmp;
//   if (bmp.load()) { uint8_t r, g, b; bmp.pixel(10, 20, r, g, b); bmp.data(); bmp.size(); }
const cameraBmp = (i) => `#ifndef MF_CAMERA_BMP
#define MF_CAMERA_BMP 1
#include "img_converters.h"
camera_fb_t** mfCamStill = &mfStill${i}; // the Camera's latest picture
class CameraBmp {
 public:
  CameraBmp() {}
  ~CameraBmp() { clear(); }
  CameraBmp(const CameraBmp&) = delete; // one owner of the memory
  CameraBmp& operator=(const CameraBmp&) = delete;
  // The latest picture as a BMP file; false with no picture yet, or too little memory.
  bool load() {
    clear();
    camera_fb_t* fb = *mfCamStill;
    if (!fb || !frame2bmp(fb, &buf, &len) || !buf || len < 54) { clear(); return false; }
    off = le32(10);
    w = (int32_t)le32(18);
    int32_t rows = (int32_t)le32(22); // negative: the first row is the top one
    topDown = rows < 0;
    h = topDown ? -rows : rows;
    stride = h > 0 && len > off ? (len - off) / h : 0;
    if (w <= 0 || h <= 0 || stride < (size_t)w * 3) { clear(); return false; }
    return true;
  }
  int width() const { return w; }
  int height() const { return h; }
  const uint8_t* data() const { return buf; } // the whole BMP file
  size_t size() const { return len; }
  // The colour at x, y (0, 0 = top left); false outside the picture.
  bool pixel(int x, int y, uint8_t& r, uint8_t& g, uint8_t& b) const {
    if (!buf || x < 0 || y < 0 || x >= w || y >= h) return false;
    const uint8_t* p = buf + off + (size_t)(topDown ? y : h - 1 - y) * stride + (size_t)x * 3;
    b = p[0]; g = p[1]; r = p[2];
    return true;
  }
  // Brightness 0-255 at x, y (-1 outside the picture).
  int gray(int x, int y) const {
    uint8_t r, g, b;
    return pixel(x, y, r, g, b) ? (r * 77 + g * 150 + b * 29) >> 8 : -1;
  }
  void clear() { if (buf) free(buf); buf = NULL; len = 0; w = h = 0; }
 private:
  uint32_t le32(size_t k) const { return buf[k] | buf[k + 1] << 8 | buf[k + 2] << 16 | (uint32_t)buf[k + 3] << 24; }
  uint8_t* buf = NULL;
  size_t len = 0, stride = 0;
  uint32_t off = 0;
  int w = 0, h = 0;
  bool topDown = false;
};
#endif`;
// cameraPublish(topic), for C/C++ nodes in flows with MQTT: the Camera's latest picture
// as a JPEG (binary, not retained) on the board's own topic microflow/<device>/<topic>,
// e.g. cameraPublish("pwa/<panel>/pic") for the phone panel. It goes in the background,
// in parts of MF_PIC_PART bytes, one per pass of loop() (mfPicPump), each its own MQTT
// message: 7 bytes "MF", shot (0-255), part and parts (2 bytes each, high first), then
// that part of the JPEG (phone-panel/panelcore.js picturePart puts them together).
// The board keeps running and stays connected while a picture is on its way; a newer
// picture replaces one still being sent. False with no picture yet, MQTT not
// connected, or too little memory for the JPEG.
const MQTT_JPEG_QUALITY = 60;
const MQTT_PIC_PART = 4096;
const cameraPublish = (i) => `#ifndef MF_CAMERA_MQTT
#define MF_CAMERA_MQTT 1
camera_fb_t** mfMqttStill = &mfStill${i}; // the Camera's latest picture
const size_t MF_PIC_PART = ${MQTT_PIC_PART};
uint8_t* mfPicJpg = NULL; // the picture on its way (its own copy)
size_t mfPicLen = 0, mfPicAt = 0;
uint8_t mfPicShot = 0;
unsigned long mfPicStart = 0;
String mfPicTopic;
void mfPicDrop() {
  if (mfPicJpg) free(mfPicJpg);
  mfPicJpg = NULL;
  mfPicLen = mfPicAt = 0;
}
bool cameraPublish(const String& topic) {
  camera_fb_t* fb = *mfMqttStill;
  if (!fb || !mqtt.connected()) return false;
  uint8_t* jpg = NULL;
  size_t len = 0;
  if (fb->format == PIXFORMAT_JPEG) { // copied: the camera may replace it meanwhile
    jpg = (uint8_t*)heap_caps_malloc(fb->len, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!jpg) jpg = (uint8_t*)malloc(fb->len);
    if (!jpg) return false;
    memcpy(jpg, fb->buf, fb->len);
    len = fb->len;
  } else if (!frame2jpg(fb, ${MQTT_JPEG_QUALITY}, &jpg, &len) || !jpg) return false;
  mfPicDrop();
  mfPicJpg = jpg;
  mfPicLen = len;
  mfPicShot++;
  mfPicStart = millis();
  mfPicTopic = mfBase + "/" + topic;
  return true;
}
// One part per pass of loop(), after mqtt.loop().
void mfPicPump() {
  if (!mfPicJpg) return;
  if (!mqtt.connected()) { Serial.println("cameraPublish: MQTT lost, the picture is dropped"); mfPicDrop(); return; }
  uint16_t parts = (mfPicLen + MF_PIC_PART - 1) / MF_PIC_PART, p = mfPicAt / MF_PIC_PART;
  size_t n = mfPicLen - mfPicAt < MF_PIC_PART ? mfPicLen - mfPicAt : MF_PIC_PART;
  uint8_t head[7] = {'M', 'F', mfPicShot, (uint8_t)(p >> 8), (uint8_t)p, (uint8_t)(parts >> 8), (uint8_t)parts};
  unsigned long t = millis();
  bool ok = mqtt.beginPublish(mfPicTopic.c_str(), n + 7, false) && mqtt.write(head, 7) == 7 && mqtt.write(mfPicJpg + mfPicAt, n) == n;
  ok = mqtt.endPublish() && ok;
  if (!ok) {
    Serial.printf("cameraPublish: part %u of %u not sent (%lu ms): the picture is dropped\\n", p + 1, parts, millis() - t);
    mfPicDrop();
    return;
  }
  if (millis() - t > 1000) Serial.printf("cameraPublish: part %u of %u took %lu ms\\n", p + 1, parts, millis() - t);
  mfPicAt += n;
  if (mfPicAt < mfPicLen) return;
  Serial.printf("cameraPublish: %u B in %u parts, %lu ms\\n", (unsigned)mfPicLen, parts, millis() - mfPicStart);
  mfPicDrop();
}
#endif`;
// "camtest [pictures]" on USB serial (and the debug terminal): how long each step of a
// picture takes, to find which one is slow when pictures reach the phone slowly:
//  1. the camera: time to take one, its size in bytes (and the JPEG conversion, if any);
//  2. WiFi: signal, transmit power, and round trips to the router (a TCP connect to its
//     port 80, 8 times): loss or long trips here mean the board's own WiFi link;
//  3. the upload: the picture sent over MQTT in the phone's part size, to the board's
//     own topic .../speedtest (no phone listens there), timed part by part.
// Then a verdict: the slowest step. It blocks the flow while it runs (up to ~60 s).
const SPEED_HELP = " | camtest [pictures]";
// WiFi builds only (Ethernet has no signal to show; a hotspot-only board no router).
const hasSpeedTest = (build) => !!build?.online && !build?.eth && build?.family === "esp32";
const speedTest = (i, build) => `#ifndef MF_CAM_SPEED
#define MF_CAM_SPEED 1
#include "img_converters.h"
void node${i}(String value);
String mfCamSpeed(const String& arg) {
  int n = arg.toInt();
  if (n < 1) n = 3;
  if (n > 10) n = 10;
  String s = String("picture speed test (") + n + " pictures)";
  // 1. The camera
  unsigned long shotMin = 0xFFFFFFFFUL, shotMax = 0, shotSum = 0;
  for (int k = 0; k < n; k++) {
    uint32_t before = mfStillShot${i};
    unsigned long t = millis();
    node${i}(String("0")); node${i}(String("1")); node${i}(String("0"));
    unsigned long d = millis() - t;
    if (mfStillShot${i} == before || !mfStill${i}) return s + "\\ncamera: no picture (see the Camera line above); nothing else tested";
    shotSum += d; if (d < shotMin) shotMin = d; if (d > shotMax) shotMax = d;
  }
  camera_fb_t* fb = mfStill${i};
  unsigned long shotAvg = shotSum / n;
  size_t picBytes = fb->len;
  unsigned long jpegMs = 0;
  if (fb->format != PIXFORMAT_JPEG) { // raw pixels: the board makes the JPEG for the phone
    uint8_t* jpg = NULL; size_t len = 0;
    unsigned long t = millis();
    if (frame2jpg(fb, ${MQTT_JPEG_QUALITY}, &jpg, &len) && jpg) { picBytes = len; free(jpg); }
    jpegMs = millis() - t;
  }
  s += String("\\ncamera: ") + fb->width + "x" + fb->height + " " + (fb->format == PIXFORMAT_JPEG ? "JPEG from the camera" : "raw, made into JPEG") +
       ", " + String(picBytes / 1024.0, 1) + " KB; a picture takes " + shotAvg + " ms (" + shotMin + "-" + shotMax + ")" +
       (jpegMs ? String(", JPEG ") + jpegMs + " ms" : String(""));
  // 2. WiFi and the router
  bool up = WiFi.status() == WL_CONNECTED;
  int lost = 0;
  unsigned long rttMin = 0xFFFFFFFFUL, rttMax = 0, rttSum = 0;
  if (!up) s += "\\nwifi: not connected";
  else {
    s += String("\\nwifi: ") + WiFi.RSSI() + " dBm signal, channel " + WiFi.channel() + ", sending at " + String((int)WiFi.getTxPower() / 4.0, 1) + " dBm";
    IPAddress gw = WiFi.gatewayIP();
    for (int k = 0; k < 8; k++) {
      WiFiClient probe;
      unsigned long t = millis();
      probe.connect(gw, 80, 2000); // answered (open or refused) unless it times out
      unsigned long d = millis() - t;
      probe.stop();
      if (d >= 1950) { lost++; continue; }
      rttSum += d; if (d < rttMin) rttMin = d; if (d > rttMax) rttMax = d;
      delay(50);
    }
    int got = 8 - lost;
    s += String("\\nrouter ") + gw.toString() + ": " + got + " of 8 answered" +
         (got ? String(", ") + (rttSum / got) + " ms (" + rttMin + "-" + rttMax + ")" : String(""));
  }
  // 3. The upload to the broker
  long kbs = -1;
${
  build?.net
    ? `  if (!mqtt.connected()) s += "\\nupload: MQTT not connected (state " + String(mqtt.state()) + ")";
  else if (mfPicJpg) s += "\\nupload: skipped, a picture for the phone is on its way";
  else {
    uint8_t* jpg = NULL; size_t len = 0;
    if (fb->format == PIXFORMAT_JPEG) { jpg = fb->buf; len = fb->len; }
    else if (!frame2jpg(fb, ${MQTT_JPEG_QUALITY}, &jpg, &len)) jpg = NULL;
    if (!jpg) s += "\\nupload: no memory for the JPEG";
    else {
      String topic = mfBase + "/speedtest";
      uint16_t parts = (len + MF_PIC_PART - 1) / MF_PIC_PART, p = 0;
      unsigned long start = millis(), slow = 0;
      bool ok = true;
      for (size_t at = 0; at < len && ok; at += MF_PIC_PART, p++) {
        size_t m = len - at < MF_PIC_PART ? len - at : MF_PIC_PART;
        unsigned long t = millis();
        ok = mqtt.beginPublish(topic.c_str(), m, false) && mqtt.write(jpg + at, m) == m;
        ok = mqtt.endPublish() && ok;
        if (millis() - t > slow) slow = millis() - t;
        mqtt.loop();
        if (millis() - start > 60000UL) break;
      }
      unsigned long ms = millis() - start;
      if (fb->format != PIXFORMAT_JPEG) free(jpg);
      if (!ok) s += String("\\nupload: part ") + p + " of " + parts + " failed after " + ms + " ms (MQTT state " + mqtt.state() + ")";
      else if (p < parts) s += String("\\nupload: stopped after 60 s, ") + p + " of " + parts + " parts sent";
      else {
        kbs = ms ? (long)(len * 1000UL / 1024 / ms) : 9999;
        s += String("\\nupload to the broker: ") + String(len / 1024.0, 1) + " KB in " + parts + " parts, " + ms + " ms (" + kbs + " KB/s; slowest part " + slow + " ms)";
      }
    }
  }
`
    : `  s += "\\nupload: no MQTT in this build (the phone loads the picture from the board over WiFi)";
`
}  // Verdict: the slowest step
  String why = "";
  if (up && (lost >= 2 || (lost < 8 && rttSum / (8 - lost) > 150)))
    why += "\\n- the board's WiFi link is poor (lost or slow round trips to the router): move it nearer the router or give it a better antenna position, use a good 5 V 2 A supply, or change the router's 2.4 GHz channel";
  if (up && WiFi.RSSI() < -70) why += "\\n- the WiFi signal is weak";
  if (shotAvg > 1500) why += "\\n- the camera is slow: choose a smaller resolution";
  if (picBytes > 150000) why += "\\n- the pictures are large: choose VGA or smaller";
  if (kbs >= 0 && kbs < 20) why += "\\n- the upload to the broker is slow (under 20 KB/s)";
  s += why.length() ? String("\\nslow:") + why : String("\\nall steps are quick: a slow picture on the phone comes from after the broker (the phone's own connection)");
  return s;
}
#endif`;
const usbPictures = (i) => `#ifndef MF_USB_PICS
#define MF_USB_PICS 1
#include "img_converters.h"
camera_fb_t** mfUsbStill = &mfStill${i}; // the latest picture, for a USB to PC node
uint32_t mfUsbCrc(const uint8_t* p, size_t n) {
  uint32_t c = 0xFFFFFFFFUL;
  for (size_t k = 0; k < n; k++) { c ^= p[k]; for (int j = 0; j < 8; j++) c = c & 1 ? 0xEDB88320UL ^ (c >> 1) : c >> 1; }
  return c ^ 0xFFFFFFFFUL;
}
void mfUsbPicture(const char* node, uint32_t shot, camera_fb_t* fb) {
  uint8_t* jpg = NULL;
  size_t len = 0;
  bool own = fb->format != PIXFORMAT_JPEG; // a JPEG from the camera goes as it is
  if (!own) { jpg = fb->buf; len = fb->len; }
  else if (!frame2jpg(fb, ${USB_JPEG_QUALITY}, &jpg, &len) || !jpg) { Serial.println("MFIMG!:the picture could not be made into a JPEG (out of memory?)"); return; }
  Serial.printf("\\nMFIMG:{\\"node\\":\\"%s\\",\\"shot\\":%lu,\\"width\\":%u,\\"height\\":%u,\\"bytes\\":%u}\\n", node, (unsigned long)shot, (unsigned)fb->width, (unsigned)fb->height, (unsigned)len);
  static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  char line[4 + 96 + 1];
  size_t k = 0;
  while (k < len) {
    int o = 4;
    memcpy(line, "MFB:", 4);
    for (int g = 0; g < 24 && k < len; g++, k += 3) { // 24 groups of 3 bytes: 96 characters
      uint32_t v = (uint32_t)jpg[k] << 16 | (k + 1 < len ? (uint32_t)jpg[k + 1] << 8 : 0) | (k + 2 < len ? jpg[k + 2] : 0);
      line[o++] = B64[(v >> 18) & 63];
      line[o++] = B64[(v >> 12) & 63];
      line[o++] = k + 1 < len ? B64[(v >> 6) & 63] : '=';
      line[o++] = k + 2 < len ? B64[v & 63] : '=';
    }
    line[o++] = '\\n';
    Serial.write((const uint8_t*)line, o);
  }
  Serial.printf("MFIMG.:%08lx\\n", (unsigned long)mfUsbCrc(jpg, len));
  if (own) free(jpg);
}
#endif
`;
// The camera's clock (XCLK): 10 MHz when the board's LAN is WiFi, else 20 MHz. At
// 20 MHz the camera disturbed WiFi on a Freenove ESP32-S3 WROOM CAM (OV5640, VGA
// JPEG, 4 pictures a second): pings up to 2 s and pictures taking 1-22 s; at 10 MHz
// pings 12-23 ms and pictures 0.05-0.5 s, with the same picture quality. The camera
// then makes fewer pictures a second, which still pictures do not need. Ethernet
// (W5500) and USB builds keep 20 MHz.
const cameraClock = (build) => (build?.online && !build?.eth ? 10000000 : 20000000);
const clockLine = (build) =>
  `  c.xclk_freq_hz = ${cameraClock(build)};${cameraClock(build) === 10000000 ? " // 10 MHz: the camera at 20 MHz disturbs WiFi" : ""}`;
// A camera whose power a pin switches (board.cameraPower, e.g. the Waveshare
// ESP32-S3-ETH's CAM_ENABLE on GPIO 8, LOW = on): on before the camera starts.
const powerOn = (build) => {
  const p = build?.cameraPower;
  return p
    ? `  pinMode(${p.pin}, OUTPUT); digitalWrite(${p.pin}, ${p.on === "HIGH" ? "HIGH" : "LOW"}); delay(10); // camera power on\n`
    : "";
};
function globals(n, i, build) {
  const c = n.config;
  const auto = c.size === "auto";
  const pins = build?.camera || {};
  const label = (n.label || "Camera")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/["\\]/g, "'");
  const report =
    build?.debug && build?.net
      ? `\n  if (mfTelemetry && mqtt.connected()) mqtt.publish((mfBase + "/debug/${n.id}").c_str(), what.c_str());`
      : "";
  const gray = c.color === "gray";
  const jpeg = c.color === "jpeg"; // compressed by the camera itself
  const config = `${powerOn(build)}  camera_config_t c;
  memset(&c, 0, sizeof(c));
  c.ledc_channel = LEDC_CHANNEL_7;
  c.ledc_timer = LEDC_TIMER_3;
${Object.entries(pins)
  .map(
    ([k, p]) =>
      `  c.pin_${{ sda: "sccb_sda", scl: "sccb_scl" }[k] || k} = ${p};`,
  )
  .join("\n")}
${clockLine(build)}
  c.pixel_format = ${gray ? "PIXFORMAT_GRAYSCALE" : jpeg ? "PIXFORMAT_JPEG" : "PIXFORMAT_RGB565"};
  c.frame_size = ${auto ? `mfStillSize${i}[k]` : `FRAMESIZE_${c.size}`};
  c.jpeg_quality = 12;
  c.fb_count = 1;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;`;
  const settings = `  s->set_brightness(s, ${c.brightness});
  s->set_contrast(s, ${c.contrast});
  s->set_saturation(s, ${c.saturation});
  s->set_whitebal(s, 1);
  s->set_awb_gain(s, ${c.whiteBalance === "auto" ? 1 : 0});
  s->set_wb_mode(s, ${ESP_WB[c.whiteBalance]});
  // OV3660 and OV5640 modules are mounted the other way up.
  s->set_vflip(s, ${auto ? `(s->id.PID != 0x26) != ${c.flip === "yes"}` : (c.flip === "yes") !== (c.sensor !== "ov2640") ? 1 : 0});
  s->set_hmirror(s, ${c.mirror === "yes" ? 1 : 0});`;
  const mismatch = `if (s->id.PID != ${PID[c.sensor]}) mfHw |= 1, mfHwCam = s->id.PID, mfStillSay${i}(String("the image sensor is not the ${c.sensor.toUpperCase()} set in the Camera node (sensor id 0x") + String((unsigned long)s->id.PID, HEX) + ")");`;
  const head = `// Camera "${label}": ${SENSORS[c.sensor]}, ${auto ? "Auto resolution" : c.size}, ${gray ? "grey" : "colour"}; the latest picture stays in PSRAM.
camera_fb_t* mfStill${i} = NULL;
bool mfStillOk${i} = false, mfStillLevel${i} = false;
uint32_t mfStillShot${i} = 0;
${cameraBmp(i)}${build?.debug && build?.usbOut ? "\n" + usbPictures(i) : ""}${build?.net ? "\n" + cameraPublish(i) : ""}
void mfStillSay${i}(const String& what) {
  Serial.print("${label}: "); Serial.println(what);${report}
}${hasSpeedTest(build) ? "\n" + speedTest(i, build) : ""}`;
  // Live video (focusing): JPEG frames at a low resolution, two buffers so the next
  // frame is taken while one is sent. Opened by the live page, closed after it.
  const live =
    c.live && c.live !== "off"
      ? `
bool mfLiveBegin${i}() {
${config
  .replace(/c\.pixel_format = .*;/, "c.pixel_format = PIXFORMAT_JPEG;")
  .replace(/c\.frame_size = .*;/, `c.frame_size = FRAMESIZE_${c.live};`)
  .replace("c.fb_count = 1;", "c.fb_count = 2;")
  .replace("CAMERA_GRAB_WHEN_EMPTY", "CAMERA_GRAB_LATEST")}
  if (esp_camera_init(&c) != ESP_OK) return false;
  sensor_t* s = esp_camera_sensor_get();
  if (!s) return false;
${settings}
  return true;
}`
      : "";
  if (!auto)
    return `${head}${live}
bool mfStillBegin${i}() {
${config}
  if (esp_camera_init(&c) != ESP_OK) { mfHw |= 2; mfStillSay${i}("the camera does not start; check the ribbon cable"); return false; }
  sensor_t* s = esp_camera_sensor_get();
  if (!s) return false;
  ${mismatch}
${settings}
  return true;
}`;
  // Auto: at power-up the board measures its PSRAM and asks the sensor what it is,
  // then takes the largest picture that both allow; a size that does not start (or
  // later gives no picture) steps down to the next one.
  const list = ORDER.filter((k) => k !== "HD"); // 4:3 / 5:4 sizes only
  const max = (s) => list.indexOf(SENSOR_MAX[s]);
  return `${head}${live}
const framesize_t mfStillSize${i}[] = {${list.map((k) => `FRAMESIZE_${k}`).join(", ")}};
const uint16_t mfStillW${i}[] = {${list.map((k) => SIZES[k][0]).join(", ")}};
const uint16_t mfStillH${i}[] = {${list.map((k) => SIZES[k][1]).join(", ")}};
const char* const mfStillName${i}[] = {${list.map((k) => `"${k}"`).join(", ")}};
const int mfStillCount${i} = ${list.length};
int mfStillPick${i} = -1; // the size in use (index in the lists above)
String mfStillInfo${i}; // what Auto chose, and why
int mfStillShown${i} = -1; // the size last reported
int mfStillMax${i}(uint16_t pid) { return pid == 0x5640 ? ${max("ov5640")} : pid == 0x3660 ? ${max("ov3660")} : ${max("ov2640")}; }
String mfStillMB${i}(uint32_t b) { return String(b / 1048576.0, 1) + " MB"; }
bool mfStillTry${i}(int k) {
${config}
  return esp_camera_init(&c) == ESP_OK;
}
bool mfStillBegin${i}(int from = 0) {
  uint32_t psram = ESP.getPsramSize(), free = ESP.getFreePsram();
  uint32_t flash = ESP.getFlashChipSize();
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  { uint32_t real = 0; if (esp_flash_get_physical_size(NULL, &real) == ESP_OK && real) flash = real; }
#endif
  uint32_t room = free > ${MARGIN} ? free - ${MARGIN} : 0; // keep some PSRAM for Wi-Fi and the web server
  for (int k = from; k < mfStillCount${i}; k++) {
    if ((uint32_t)mfStillW${i}[k] * mfStillH${i}[k] ${jpeg ? "/ 4" : `* ${gray ? 1 : 2}`} > room) continue;
    if (!mfStillTry${i}(k)) { esp_camera_deinit(); continue; }
    sensor_t* s = esp_camera_sensor_get();
    if (!s) { esp_camera_deinit(); return false; }
    int top = mfStillMax${i}(s->id.PID);
    if (k < top) { esp_camera_deinit(); k = top - 1; continue; } // larger than this sensor takes
    ${mismatch}
${settings.replace(/^/gm, "  ")}
    mfStillPick${i} = k;
    mfStillInfo${i} = String("auto: ") + mfStillName${i}[k] + " " + String(mfStillW${i}[k]) + " x " + String(mfStillH${i}[k]) + "${gray ? " grey" : " colour"} · module N" + String(flash / 1048576) + "R" + String(psram / 1048576) + " · PSRAM " + mfStillMB${i}(psram) + " (" + mfStillMB${i}(free) + " free) · sensor 0x" + String((unsigned long)s->id.PID, HEX);
    mfStillSay${i}(mfStillInfo${i}); // on the serial monitor now; to the IDE with the first picture
    return true;
  }
  mfStillSay${i}(psram ? "the camera does not start: unplug the USB cable for a few seconds (a restart or upload does not reset the camera's power), and check the ribbon cable; next try in 30 s" : "no PSRAM found: choose the board's OPI PSRAM setting");
  return false;
}`;
}
const setup = (n, i) => `mfStillOk${i} = mfStillBegin${i}();`;
function body(n, i, build) {
  return `bool level = mfJson::asBool(value);
  bool rise = level && !mfStillLevel${i};
  if (level && mfStillLevel${i}) Serial.println("${(n.label || "Camera").replace(/[^\x20-\x7e]/g, "?").replace(/["\\]/g, "'")}: input still on: a picture needs off (0) then on (1); or type camera");
  mfStillLevel${i} = level;
  if (!rise) return;
  if (!mfStillOk${i}) { // not started: try again, at most every 30 s (a failed start takes time)
    static unsigned long tried = 0;
    if (tried && millis() - tried < 30000UL) return;
    tried = millis();
    mfStillOk${i} = mfStillBegin${i}();
  }
  if (mfStill${i}) { esp_camera_fb_return(mfStill${i}); mfStill${i} = NULL; } // the camera takes a new picture
  camera_fb_t* fb = mfStillOk${i} ? esp_camera_fb_get() : NULL;
  // That frame may have been taken before the request (one buffer, filled as soon as it
  // was free): dropped, and the next one is the picture of now.
  if (fb) { esp_camera_fb_return(fb); fb = esp_camera_fb_get(); }${
    n.config.size === "auto"
      ? `
  while (!fb && mfStillOk${i} && mfStillPick${i} + 1 < mfStillCount${i}) { // too large to take: one size smaller
    mfStillSay${i}(String("no picture at ") + mfStillName${i}[mfStillPick${i}] + "; trying a smaller size");
    esp_camera_deinit();
    mfStillOk${i} = mfStillBegin${i}(mfStillPick${i} + 1);
    fb = mfStillOk${i} ? esp_camera_fb_get() : NULL;
  }`
      : ""
  }
  if (!fb) { mfStillSay${i}("no picture (camera not ready)"); return; }
  mfStill${i} = fb;
  mfStillShot${i}++;${
    n.config.size === "auto"
      ? `
  // Tell the IDE which size Auto chose (again after stepping down).
  if (mfStillPick${i} != mfStillShown${i}) { mfStillSay${i}(mfStillInfo${i}); mfStillShown${i} = mfStillPick${i}; }`
      : ""
  }
  value = String("{\\"image\\":\\"http://") + ${build?.hotspot ? "(WiFi.status() == WL_CONNECTED ? WiFi.localIP() : WiFi.softAPIP()).toString()" : build?.online ? "WiFi.localIP().toString()" : 'String("0.0.0.0")'} + "/camera/${n.id}.png\\",\\"width\\":" + String((int)fb->width) + ",\\"height\\":" + String((int)fb->height) + ",\\"shot\\":" + String((unsigned long)mfStillShot${i}) + "}";
  mfStillSay${i}(value);`;
}
// In loop(): pictures by itself, the next one counted from when the last was ready.
function loop(n, i, build, wire) {
  const every = alone(n, wire?.inputs || []);
  return every
    ? `{ static unsigned long mfStillNext = 1000; // no trigger: a picture every ${every} ms
    if ((long)(millis() - mfStillNext) >= 0) { node${i}(String("0")); node${i}(String("1")); mfStillNext = millis() + ${every}UL; } }`
    : "";
}
// The live video page: the picture, and a sharpness number to turn the lens by (the
// variation between neighbouring pixels in the middle of the picture: highest when
// the picture is in focus).
const LIVE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Camera live view</title>
<style>body{margin:0;background:#101511;color:#e8efe9;font:14px system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px}
img{max-width:100%;background:#000;border:1px solid #2f4a37}#bar{width:min(640px,100%);height:14px;background:#1d2a21;border-radius:7px;overflow:hidden}
#fill{height:100%;width:0;background:#6fbf73}#best{color:#a9bcae}p{color:#a9bcae;max-width:640px;text-align:center;margin:0}button{font:inherit;padding:4px 12px}</style></head>
<body><b>Camera live view · focusing</b><img id="v" alt="Live video from the camera"><div id="bar"><div id="fill"></div></div>
<div>Sharpness <b id="now">-</b> <span id="best"></span> <button id="reset">Reset best</button></div>
<p>Turn the lens slowly until sharpness is highest (point the camera at something with fine detail, e.g. printed text). The board's flow pauses while this page is open; the video stops after ${LIVE_MINUTES} minutes or when you close the page, and the camera goes back to still pictures.</p>
<p id="state"></p><script>
const v=document.getElementById("v"),now=document.getElementById("now"),best=document.getElementById("best"),fill=document.getElementById("fill"),state=document.getElementById("state");
let peak=0;document.getElementById("reset").onclick=()=>{peak=0};
function start(){state.textContent="";v.src="/camera/live.mjpg?"+Date.now()}
v.onerror=()=>{state.innerHTML='The video stopped. <button onclick="start()">Start again</button>'};
const c=document.createElement("canvas"),g=c.getContext("2d",{willReadFrequently:true});
setInterval(()=>{if(!v.naturalWidth)return;const w=Math.floor(v.naturalWidth/3),h=Math.floor(v.naturalHeight/3);c.width=w;c.height=h;
try{g.drawImage(v,w,h,w,h,0,0,w,h)}catch(e){return}const d=g.getImageData(0,0,w,h).data;let sum=0,n=0;
for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const k=(y*w+x)*4,l=d[k]+d[k+1]+d[k+2];const lx=d[k+4]+d[k+5]+d[k+6]-(d[k-4]+d[k-3]+d[k-2]),ly=d[k+w*4]+d[k+w*4+1]+d[k+w*4+2]-(d[k-w*4]+d[k-w*4+1]+d[k-w*4+2]);sum+=lx*lx+ly*ly;n++}
const s=Math.round(Math.sqrt(sum/n));peak=Math.max(peak,s);now.textContent=s;best.textContent="(best "+peak+")";fill.style.width=(peak?100*s/peak:0)+"%"},300);
start();</script></body></html>`;
function liveWeb(n, i) {
  const page = LIVE_PAGE.replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
  return `// Live video for focusing: /camera/live (page) and /camera/live.mjpg (MJPEG).
const char MF_LIVE_PAGE[] PROGMEM = "${page}";
void mfLiveSend${i}() {
  if (mfStill${i}) { esp_camera_fb_return(mfStill${i}); mfStill${i} = NULL; } // the last still picture is dropped
  esp_camera_deinit();
  if (!mfLiveBegin${i}()) {
    esp_camera_deinit();
    mfStillOk${i} = mfStillBegin${i}();
    mfWebSend(503, "text/plain", "the camera did not start live video");
    return;
  }
  mfStillSay${i}("live video on: the flow pauses until the page is closed");
  WiFiClient client = mfWeb.client();
  client.print("HTTP/1.1 200 OK\\r\\nContent-Type: multipart/x-mixed-replace; boundary=mfframe\\r\\nCache-Control: no-store\\r\\nAccess-Control-Allow-Origin: *\\r\\nConnection: close\\r\\n\\r\\n");
  unsigned long start = millis();
  uint32_t frames = 0;
  while (client.connected() && millis() - start < ${LIVE_MINUTES * 60000}UL) {
    camera_fb_t* fb = esp_camera_fb_get();
    if (!fb) { delay(5); continue; }
    char head[96];
    snprintf(head, sizeof head, "--mfframe\\r\\nContent-Type: image/jpeg\\r\\nContent-Length: %u\\r\\n\\r\\n", (unsigned)fb->len);
    bool sent = client.print(head) > 0 && client.write(fb->buf, fb->len) == fb->len && client.print("\\r\\n") > 0;
    esp_camera_fb_return(fb);
    if (!sent) break;
    frames++;
#ifdef MF_MQTT
    if (mqtt.connected()) mqtt.loop(); // stay connected to the broker
#endif
    delay(1);
  }
  client.stop();
  esp_camera_deinit();
  mfStillOk${i} = mfStillBegin${i}();
  mfStillSay${i}(String("live video off after ") + String((unsigned long)frames) + " frames (" + String((millis() - start) / 1000) + " s); back to still pictures");
}`;
}
// The web server's PNG streaming and its /camera/<id>.png routes (lib/webfw.js).
function webGlobals(nodes, index) {
  const cams = nodes.filter((n) => n.type === "camera");
  if (!cams.length) return "";
  return `// Camera pictures as PNG files, encoded while they are sent: 8-bit grey or RGB,
// rows in stored (uncompressed) deflate blocks, so the size is known up front.
uint32_t mfCrcTable[256];
uint32_t mfCrc(uint32_t c, const uint8_t* p, size_t n) {
  if (!mfCrcTable[1]) for (uint32_t k = 0; k < 256; k++) { uint32_t x = k; for (int j = 0; j < 8; j++) x = x & 1 ? 0xEDB88320UL ^ (x >> 1) : x >> 1; mfCrcTable[k] = x; }
  for (size_t k = 0; k < n; k++) c = mfCrcTable[(c ^ p[k]) & 0xFF] ^ (c >> 8);
  return c;
}
static void mfBe32(uint8_t* p, uint32_t v) { p[0] = v >> 24; p[1] = v >> 16; p[2] = v >> 8; p[3] = v; }
void mfJpgSend(camera_fb_t* fb);
void mfPngSend(camera_fb_t* fb) {
  // A camera set to Colour JPEG has no raw pixels to put in a PNG: its JPEG goes
  // instead (browsers show it at the .png address too).
  if (fb->format == PIXFORMAT_JPEG) return mfJpgSend(fb);
  bool grey = fb->format == PIXFORMAT_GRAYSCALE;
  uint32_t w = fb->width, h = fb->height, row = 1 + w * (grey ? 1 : 3);
  uint32_t idat = 2 + h * (5 + row) + 4;
  uint8_t* line = (uint8_t*)malloc(row + 5);
  if (!line) return mfWebSend(500, "text/plain", "out of memory");
  mfWeb.sendHeader("Access-Control-Allow-Origin", "*");
  mfWeb.sendHeader("Cache-Control", "no-store");
  mfWeb.setContentLength(8 + 25 + 12 + idat + 12);
  mfWeb.send(200, "image/png", "");
  uint8_t head[8 + 25 + 8 + 2] = {137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R'};
  mfBe32(head + 16, w); mfBe32(head + 20, h);
  head[24] = 8; head[25] = grey ? 0 : 2; head[26] = head[27] = head[28] = 0;
  mfBe32(head + 29, mfCrc(0xFFFFFFFFUL, head + 12, 17) ^ 0xFFFFFFFFUL);
  mfBe32(head + 33, idat); memcpy(head + 37, "IDAT", 4);
  head[41] = 0x78; head[42] = 0x01; // zlib header
  uint32_t crc = mfCrc(0xFFFFFFFFUL, head + 37, 6), a = 1, b = 0;
  mfWeb.sendContent((const char*)head, sizeof head);
  const uint8_t* px = fb->buf;
  for (uint32_t y = 0; y < h; y++) {
    line[0] = y == h - 1; // last block
    line[1] = row & 0xFF; line[2] = row >> 8; line[3] = ~row & 0xFF; line[4] = (~row >> 8) & 0xFF;
    uint8_t* o = line + 5;
    *o++ = 0; // filter: none
    if (grey) { memcpy(o, px, w); px += w; }
    else for (uint32_t x = 0; x < w; x++, px += 2) { // RGB565, high byte first
      uint8_t hb = px[0], lb = px[1];
      *o++ = (hb & 0xF8) | (hb >> 5);
      *o++ = ((hb & 0x07) << 5) | ((lb & 0xE0) >> 3) | ((hb & 0x07) >> 1);
      *o++ = ((lb & 0x1F) << 3) | ((lb & 0x1F) >> 2);
    }
    for (uint32_t k = 5; k < row + 5; k++) { a += line[k]; b += a; }
    a %= 65521; b %= 65521;
    crc = mfCrc(crc, line, row + 5);
    mfWeb.sendContent((const char*)line, row + 5);
    if ((y & 15) == 15) delay(0); // let WiFi run
  }
  free(line);
  uint8_t tail[4 + 4 + 12] = {0};
  mfBe32(tail, (b << 16) | a);
  crc = mfCrc(crc, tail, 4);
  mfBe32(tail + 4, crc ^ 0xFFFFFFFFUL);
  memcpy(tail + 8, "\\0\\0\\0\\0IEND\\xAE\\x42\\x60\\x82", 12);
  mfWeb.sendContent((const char*)tail, sizeof tail);
}
// The same picture as a JPEG (/camera/<id>.jpg): about 20 times smaller than the
// PNG, so web pages get it in a fraction of a second and the server stays free for
// their other requests (the web server answers one request at a time).
#include "img_converters.h"
// The JPEG is made once per picture (the first request after a shot) and kept, so
// every later request for the same picture is sent at once: page polls do not make
// the board convert the same picture again and again.
void mfJpgSend(camera_fb_t* fb) {
  static uint8_t* kept = NULL;
  static size_t keptLen = 0;
  static const camera_fb_t* keptFb = NULL;
  static struct timeval keptAt = {0, 0};
  const uint8_t* jpg = fb->buf;
  size_t len = fb->len;
  if (fb->format != PIXFORMAT_JPEG) { // raw pixels: convert (once per picture)
    bool same = kept && keptFb == fb && keptAt.tv_sec == fb->timestamp.tv_sec && keptAt.tv_usec == fb->timestamp.tv_usec;
    if (!same) {
      if (kept) { free(kept); kept = NULL; keptLen = 0; }
      if (!frame2jpg(fb, ${WEB_JPEG_QUALITY}, &kept, &keptLen) || !kept) { kept = NULL; return mfWebSend(500, "text/plain", "JPEG conversion failed (out of memory?)"); }
      keptFb = fb;
      keptAt = fb->timestamp;
    }
    jpg = kept;
    len = keptLen;
  }
  mfWeb.sendHeader("Access-Control-Allow-Origin", "*");
  mfWeb.sendHeader("Cache-Control", "no-store");
  mfWeb.setContentLength(len);
  mfWeb.send(200, "image/jpeg", "");
  mfWeb.sendContent((const char*)jpg, len);
}
${cams
  .filter((n) => n.config.live && n.config.live !== "off")
  .map((n) => liveWeb(n, index.get(n.id)))
  .join("\n")}
bool mfCameraRoute(const String& uri) {
${cams
  .filter((n) => n.config.live && n.config.live !== "off")
  .map(
    (
      n,
    ) => `  if (uri == "/camera/live") { mfWebSend(200, "text/html", MF_LIVE_PAGE); return true; }
  if (uri == "/camera/live.mjpg") { mfLiveSend${index.get(n.id)}(); return true; }`,
  )
  .join("\n")}
${cams
  .map(
    (n) => `  if (uri == "/camera/${n.id}.png" || uri == "/camera/${n.id}.jpg") {
    if (!mfStill${index.get(n.id)}) mfWebSend(404, "text/plain", "no picture yet: trigger the camera first");
    else if (uri.endsWith(".jpg")) mfJpgSend(mfStill${index.get(n.id)});
    else mfPngSend(mfStill${index.get(n.id)});
    return true;
  }`,
  )
  .join("\n")}
  return false;
}`;
}
module.exports = {
  SPEED_HELP,
  hasSpeedTest,
  cameraClock,
  clockLine,
  USB_JPEG_QUALITY,
  SENSORS,
  SIZES,
  PSRAM,
  MARGIN,
  bytes,
  sizeOf,
  SENSOR_MAX,
  autoSize,
  problems,
  fields,
  help,
  host,
  globals,
  setup,
  loop,
  alone,
  body,
  webGlobals,
  testPicture,
  powerOn,
};
