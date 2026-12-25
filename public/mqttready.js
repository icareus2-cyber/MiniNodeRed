// ── Can an MQTT program work here? ──
// It needs a network (WiFi) and an MQTT broker. Asked before an upload and before a test,
// so that nobody looks for a mistake in a flow whose messages had nowhere to go.
const usesMqtt = () => flow.nodes.some((n) => /^mqtt-/.test(n.type) && (n.config?.protocol || "mqtt") === "mqtt");
// What is wrong with the network settings, or "".
function wifiMissing(s = settings()) {
  if (s.usbTest) return "WiFi is off: “USB test” is ticked in the Device panel.";
  if (s.network === false) return "WiFi is off: “WiFi and MQTT” is not ticked in the Device panel.";
  if (s.link === "ethernet") return "";
  return s.ssid ? "" : "No WiFi network is set.";
}
// Both needs of the program on screen: [{ id, ok, text }]. ok null: cannot be told (a guest).
// The broker is tried with a real message from the PC that runs Microflow.
async function mqttNeeds() {
  const s = settings();
  const off = wifiMissing(s);
  const needs = [{ id: "wifi", ok: !off, text: off || (s.link === "ethernet" ? "Ethernet is set." : `WiFi network “${s.ssid}” is set.`) }];
  if (s.mqtt === false) needs.push({ id: "broker", ok: false, text: "MQTT is off: “Use MQTT” is not ticked in the Device panel." });
  else if (!s.host) needs.push({ id: "broker", ok: false, text: "No MQTT broker is chosen." });
  else
    try {
      const r = await api("broker/ready", { host: s.host, port: s.port || 1883, username: s.username, password: s.mqttPassword });
      needs.push({ id: "broker", ok: r.ok, pc: r.lan === s.host, host: s.host, text: r.message });
    } catch (e) {
      needs.push({ id: "broker", ok: e.guest || e.status === 403 ? null : false, host: s.host, text: `${s.host}: ${e.detail || e.message}` });
    }
  return needs;
}
