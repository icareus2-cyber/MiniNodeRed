// Linux boards (Luckfox): what the board's Microflow runtime (linux/agent.js) runs.
// It is the PC simulator's flow engine with real GPIO, PWM and ADC, plus the web
// API, Web page nodes, the terminal and MQTT. Nodes that need the ESP32's own
// hardware or C/C++ firmware do not run there: the flow is stopped before upload.
const UNSUPPORTED = {
  arduino: "C/C++ code runs only in ESP32 / Arduino firmware",
  "ble-in": "Bluetooth nodes use the ESP32's BLE",
  "ble-out": "Bluetooth nodes use the ESP32's BLE",
  "ble-phone": "Bluetooth nodes use the ESP32's BLE",
  display: "the Display node drives ESP32 TFT / OLED screens",
  "voice-in": "voice nodes need an ESP32 I2S microphone",
  speak: "voice nodes need an ESP32 I2S speaker",
  "uart-in": "UART nodes are not supported on the Linux runtime yet",
  "tft-write": "Colour displays are not supported on the Linux runtime yet",
  "uart-out": "UART nodes are not supported on the Linux runtime yet",
  peripheral: "peripheral drivers (servo, I2C parts) are ESP32 firmware",
  "input-device": "sensor drivers are ESP32 firmware (on the Linux runtime they would only give made-up values)",
  "output-device": "motor / output drivers are ESP32 firmware",
  "usb-out": "USB serial pictures are ESP32 firmware",
};
// flow: expanded (analyze() in lib/flow.js passes it so).
function check(flow, board) {
  if (board?.family !== "linux") return [];
  const errors = [];
  for (const n of flow.nodes) {
    const why = UNSUPPORTED[n.type];
    if (why) errors.push(`${n.label}: not on ${board.label}: ${why}.`);
    const proto = n.config?.protocol;
    if ((n.type === "mqtt-in" || n.type === "mqtt-out") && proto && proto !== "mqtt" && proto !== "local")
      errors.push(`${n.label}: not on ${board.label}: the ${proto === "espnow" ? "ESP-NOW" : "I2C"} radio is ESP32 hardware (use MQTT).`);
  }
  return [...new Set(errors)];
}
module.exports = { check, UNSUPPORTED };
