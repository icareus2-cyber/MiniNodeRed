// What the board found on its I2C wires at start-up (lib/i2ccheckfw.js), in words.
// parts: the flow's; state: "0,5,4:63" → [{ ok, text }], one for each part looked at.
const I2C_TYPES = ["i2cdisplay", "mpu6050"];
function i2cSays(parts, state) {
  if (typeof state !== "string" || !state) return [];
  const list = (parts || []).filter((p) => I2C_TYPES.includes(p.type) && Number.isInteger(p.pins?.sda) && Number.isInteger(p.pins?.scl));
  return state.split(",").slice(0, list.length).flatMap((code, k) => {
    if (code === "-") return []; // the board's own screen
    const { name, pins } = list[k];
    const [kind, at] = code.split(":");
    const low = (wire, pin) => `the ${wire} wire (GPIO ${pin}) is held low. The part has no power, a wire is on the wrong pin, or two wires touch.`;
    const text = {
      0: "answers.",
      1: low("SDA", pins.sda),
      2: low("SCL", pins.scl),
      3: `SDA and SCL are swapped. Change the two wires over: SDA to GPIO ${pins.sda}, SCL to GPIO ${pins.scl}.`,
      4: `the wires are right, but the address is another one: 0x${Number(at).toString(16).toUpperCase().padStart(2, "0")} answers. Choose that address for it in ✎ Edit.`,
      5: `nothing answers on SDA GPIO ${pins.sda} / SCL GPIO ${pins.scl}. Check the four wires (3.3 V, GND, SDA, SCL). If they are right, the part is broken.`,
    }[kind];
    return { ok: kind === "0", text: `${name}: ${text || "not known."}` };
  });
}
if (typeof module !== "undefined") module.exports = { i2cSays };
