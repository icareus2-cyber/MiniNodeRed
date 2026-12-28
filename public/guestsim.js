// ── A visitor simulates on their own computer ──
// Without an account nothing runs on the server for you (lib/auth.js), so the PC simulator
// comes to the browser (lib/simbundle.js, the same files as on the server) with the first
// ▶ Simulate. It lives in the outermost Microflow window; the panes of Upload & Test are
// frames in it, use the same one, and hear what it says like the server's own messages.
function guestSimWindow() {
  let w = window;
  try {
    while (w.parent !== w && typeof w.parent.guestSim === "object") w = w.parent;
  } catch {} // a page of someone else around it
  return w;
}
window.guestSim = { ears: new Set(), sim: null, coming: null };

// The simulator, fetched once.
function guestSimLoad() {
  const own = window.guestSim;
  own.coming ||= new Promise((done, fail) => {
    const s = document.createElement("script");
    s.src = "/simbundle.js";
    s.onload = () => {
      const { SimGroup, connect } = window.MicroflowSim;
      // connect: MQTT stays in this window (a page cannot reach an mqtt:// broker).
      own.sim = new SimGroup((kind, message, extra = {}) => {
        const data = JSON.stringify({ kind, message, time: new Date().toISOString(), ...extra });
        for (const ear of own.ears) ear(data);
      }, { connect });
      done(own.sim);
    };
    s.onerror = () => {
      own.coming = null;
      fail(Error("The simulator could not be loaded: is this computer online?"));
    };
    document.head.append(s);
  });
  return own.coming;
}
window.guestSimLoad = guestSimLoad;

// app.js: this window hears the simulator (data: as the server's event stream sends it).
function guestSimHear(ear) {
  const { ears } = guestSimWindow().guestSim;
  ears.add(ear);
  addEventListener("pagehide", () => ears.delete(ear));
}

const guestSimCopy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// guest.js: what api("runtime/…") asks the server for. undefined: not about the simulator.
async function guestSimApi(url, body, verb) {
  const [, what, query] = /^runtime\/(\w+)(\?.*)?$/.exec(url) || [];
  if (!what) return undefined;
  const top = guestSimWindow();
  const chip = body?.chip || new URLSearchParams(query || "").get("chip") || undefined;
  if (what === "status") return top.guestSim.sim ? guestSimCopy(top.guestSim.sim.status(chip)) : { running: false };
  if (what === "stop") {
    top.guestSim.sim?.stop();
    return { ok: true };
  }
  if (verb !== "POST") return undefined;
  if (what === "start" && body.mode && body.mode !== "host")
    throw Error("A page in the browser cannot watch a board over MQTT. Use its USB cable: 🧪 Upload & Test.");
  const sim = await top.guestSimLoad();
  if (what === "start") return guestSimCopy(sim.start(guestSimCopy(body)));
  if (what === "restart") return guestSimCopy(sim.restart(chip));
  if (what === "inject") {
    sim.inject(body.id, body.payload, chip);
    return { ok: true };
  }
  if (what === "pin") {
    sim.setPin(body.pin, body.value, chip);
    return guestSimCopy(sim.status(chip));
  }
  return undefined;
}

// A command to the simulated board's terminal: the server's answer, or this window's.
async function simTerminal(chip, text) {
  if (!(await isGuest())) return fetch("/sim/terminal?chip=" + chip, { method: "POST", body: text });
  const sim = guestSimWindow().guestSim.sim;
  try {
    if (!sim?.flow) throw Error("Start the runtime first.");
    return new Response(sim.command(text, chip));
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 400 });
  }
}
