// ── Radio boxes by their name: MQTT in, ESP-NOW in, I2C in, Local MQTT in (and out) ──
// In a saved flow they are one type (mqtt-in / mqtt-out) with a protocol setting. On screen
// each way of sending has its own name, colour and entry in the NODES list, as Bluetooth
// always had, so that a flow shows at a glance how its boards talk.
const RADIO_KINDS = {
  mqtt: {
    name: "MQTT",
    in: "⇥",
    out: "⇤",
    color: "#8a5fa8",
    tint: "#f2eaf7",
    needs: null,
    variable: "MQTT",
    how: "Over WiFi, through an MQTT broker: reaches boards, phones and PCs anywhere the broker is reached.",
  },
  espnow: {
    name: "ESP-NOW",
    in: "⇥",
    out: "⇤",
    color: "#c9731a",
    tint: "#fcefdf",
    needs: "espnow",
    variable: "ESPNOW",
    how: "Straight from one ESP32 board to the others nearby: no WiFi router, no broker. Both boards need the same topic and channel.",
  },
  i2c: {
    name: "I2C",
    in: "⇥",
    out: "⇤",
    color: "#5d7681",
    tint: "#e9eff2",
    needs: null,
    variable: "I2CMSG",
    how: "Over two wires (SDA, SCL) and GND between boards that are close together.",
  },
  local: {
    name: "Local MQTT",
    in: "⇥",
    out: "⇤",
    color: "#2f8580",
    tint: "#e2f2f1",
    needs: "localbroker",
    variable: "LMQTT",
    how: "This board runs its own MQTT broker on the LAN (ESP32 boards): others connect to it, and no other broker is needed.",
  },
};
const isRadioType = (type) => type === "mqtt-in" || type === "mqtt-out";
const radioDir = (type) => (type === "mqtt-in" ? "in" : "out");
const radioKind = (n) => RADIO_KINDS[n.config?.protocol || "mqtt"] || RADIO_KINDS.mqtt;
const radioTitle = (n) => `${radioKind(n).name} ${radioDir(n.type)}`;
const radioHelp = (type, k) =>
  `${type === "mqtt-in" ? "Receives values from other boards" : "Sends each value it gets to other boards"} by ${k.name}. ${k.how}${type === "mqtt-in" && k.name !== "I2C" ? " The topic may hold + (one level) and # (all below)." : ""} Another way of sending: change Protocol in its Properties.`;
// A box's look: its catalog entry, for a Radio box with its protocol's name and colour.
function nodeLook(n, entry = catalog[n.type]) {
  if (!isRadioType(n.type)) return entry;
  const k = radioKind(n);
  return { ...entry, label: radioTitle(n), color: k.color, tint: k.tint, help: radioHelp(n.type, k) };
}
// The names Microflow gave such boxes (also before, "Radio in"): they follow the protocol.
const RADIO_TITLE = new RegExp(`^(Radio|${Object.values(RADIO_KINDS).map((k) => k.name).join("|")}) (in|out)$`);
const nodeTitle = (n) => (isRadioType(n.type) && RADIO_TITLE.test(n.label || "") ? radioTitle(n) : n.label);
// Variable names: MQTT1, ESPNOWOUT1 … (RADIO1, RADIOOUT1 in flows from before).
const radioVariable = (n) => (isRadioType(n.type) ? radioKind(n).variable + (n.type === "mqtt-out" ? "OUT" : "") : "");
const RADIO_VARIABLE = new RegExp(`^(RADIO|${Object.values(RADIO_KINDS).map((k) => k.variable).join("|")})(OUT)?\\d+$`);
// The entries in the NODES list.
function radioEntries(type, entry) {
  const dir = radioDir(type);
  return Object.entries(RADIO_KINDS).map(([protocol, k]) => [
    type,
    {
      ...entry,
      label: `${k.name} ${dir}`,
      color: k.color,
      tint: k.tint,
      needs: k.needs,
      help: radioHelp(type, k),
    },
    { protocol },
  ]);
}
if (typeof module !== "undefined") module.exports = { RADIO_KINDS, radioTitle, nodeTitle, radioVariable, radioEntries, RADIO_TITLE, RADIO_VARIABLE };
