// The Garage door screen of the Robot page: the board of example #81, over WiFi and MQTT (the
// ready-made panel "garage-door"). The order goes from this page to the server, from there
// through the broker to the board. No phone is in between, so the door also works when the
// old phone, which only shows the picture, is off.
//
// Or by Bluetooth (example #85): the old phone passes the orders on to the board beside it,
// for a place without WiFi. The order then goes over the panel of that phone.
//
// The board gives a new number every 2 s; an order carries the code made from it and the
// key. The key stays in this browser and in the board.
/* global api, Widgets */
(() => {
  const $ = (id) => document.getElementById(id);
  const PANEL = "garage-door", KEY = "mf.garage.key", LOG = "mf.garage.log", CAM = "mf.garage.cam", WAY = "mf.garage.way";
  const GONE = 3500, WARN = 5; // ms without a state: not connected; s the buzzer sounds first
  const g = { panel: null, source: null, state: {}, heard: 0, armed: 0, asked: null, phones: [], order: null, way: "mqtt" };
  const stored = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k) || "";
      localStorage.setItem(k, v);
    } catch {}
    return "";
  };
  const message = (e) => String(e?.message || e).replace(/ \((GET|POST|DELETE) \/api\/[^)]*\)$/, "");
  // ── The code: HalfSipHash-2-4 of the number, the same as codeFor() in example #81 ──
  function codeFor(m, key) {
    const part = (h) => {
      for (const b of new TextEncoder().encode(key)) h = Math.imul(h ^ b, 16777619) >>> 0;
      return h;
    };
    const rol = (x, b) => ((x << b) | (x >>> (32 - b))) >>> 0;
    const k0 = part(2166136261), k1 = part(2538058380), last = 0x04000000;
    let v0 = k0, v1 = k1, v2 = (0x6c796765 ^ k0) >>> 0, v3 = (0x74656462 ^ k1) >>> 0;
    for (let r = 0; r < 8; r++) {
      if (r === 0) v3 ^= m;
      if (r === 2) (v0 ^= m), (v3 ^= last);
      if (r === 4) (v0 ^= last), (v2 ^= 0xff);
      v0 = (v0 + v1) >>> 0; v1 = rol(v1, 5) ^ v0; v0 = rol(v0, 16);
      v2 = (v2 + v3) >>> 0; v3 = rol(v3, 8) ^ v2;
      v0 = (v0 + v3) >>> 0; v3 = rol(v3, 7) ^ v0;
      v2 = (v2 + v1) >>> 0; v1 = rol(v1, 13) ^ v2; v2 = rol(v2, 16);
    }
    return ((v1 ^ v3) >>> 0) % 1000000000;
  }
  if (typeof module !== "undefined") return void (module.exports = { codeFor });
  // ── What happened, kept in this browser ──
  let past = [];
  try {
    past = JSON.parse(stored(LOG) || "[]");
  } catch {}
  function note(text) {
    past.unshift({ t: Date.now(), text });
    past = past.slice(0, 200);
    stored(LOG, JSON.stringify(past));
    list();
  }
  function list() {
    $("gLog").replaceChildren(
      ...past.map((p) => {
        const li = document.createElement("li"), at = document.createElement("time");
        at.textContent = new Date(p.t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
        li.append(at, p.text);
        return li;
      }),
    );
  }
  let sayTimer;
  function say(text, bad = false) {
    clearTimeout(sayTimer);
    $("gSay").textContent = text;
    $("gSay").className = bad ? "bad" : "";
    $("gSay").hidden = !text;
    if (text) sayTimer = setTimeout(() => ($("gSay").hidden = true), 15000);
  }
  // ── The panel ──
  async function find(make) {
    const p = (await api("control-panels")).find((x) => x.name === "Garage door");
    if (p) return api("control-panels/" + encodeURIComponent(p.id));
    if (!make) return null;
    const ready = (await api("control-panels/templates")).find((t) => t.name === PANEL);
    if (!ready) throw Error("The ready-made panel garage-door is missing on the server.");
    return api("control-panels", ready.panel);
  }
  const byPhone = () => g.way === "ble";
  // The board's orders: over its own panel (MQTT), or over the panel of the phone beside it.
  const send = (widget, input) => {
    if (!byPhone()) return api(`control-panels/${encodeURIComponent(g.panel.id)}/send`, { widget, input });
    const p = camera();
    return p ? g.order(p, "door_" + widget, input) : Promise.reject(Error("There is no phone yet: add one on the Phones page."));
  };
  function lineOf(text) {
    let s;
    try {
      s = JSON.parse(text);
    } catch {
      return;
    }
    if (Number.isFinite(s?.n) && "closed" in s) heard(s);
  }
  document.addEventListener("mf-ble", (e) => {
    if (byPhone() && e.detail.phone === camera() && e.detail.phone.state.ble === 1) lineOf(e.detail.line);
  });
  function watch() {
    g.source?.close();
    g.source = null;
    if (byPhone()) return; // (robot.js listens to the phones)
    const es = (g.source = new EventSource(`/api/control-panels/${encodeURIComponent(g.panel.id)}/live`));
    es.onmessage = (e) => {
      if (g.source !== es) return;
      const ev = JSON.parse(e.data);
      if (ev.kind === "reload") return void setTimeout(() => g.source === es && watch(), 300);
      if (ev.kind !== "value" || ev.topic !== `microflow/${g.panel.device}/door/state`) return;
      lineOf(ev.payload);
    };
    es.onerror = () => {
      if (g.source === es && es.readyState === EventSource.CLOSED) setTimeout(() => g.source === es && watch(), 3000);
    };
  }
  const linked = () => Date.now() - g.heard < GONE && (!byPhone() || (camera()?.online && camera().state.ble === 1));
  const isClosed = () => Widgets.isOn(g.state.closed);
  function heard(s) {
    const was = g.state, first = !g.heard || !linked();
    g.state = s;
    g.heard = Date.now();
    if (first) {
      if (was.closed === undefined || was.closed !== s.closed) note(`Connected. The door is ${isClosed() ? "closed" : "not closed"}`);
    } else {
      if (was.closed !== s.closed) note(isClosed() ? "Closed" : "Opened (no longer closed)");
      if (s.presses > was.presses) note("The relay moved the opener");
      if (s.refused > was.refused) note("An order was refused: wrong key");
    }
    const a = g.asked;
    if (a) {
      if (s.refused > a.refused) {
        g.asked = null;
        say("Refused by the board: the key here is not the KEY in its program.", true);
      } else if (s.presses > a.presses && a.closed && !isClosed()) {
        g.asked = null;
        say("The door is opening.");
      } else if (!a.closed && isClosed()) {
        g.asked = null;
        say("The door is closed.");
      }
    }
    show();
  }
  // Why there is no board.
  function missing() {
    if (!byPhone()) return "Is example #81 on the board, and the broker running?";
    const p = camera();
    if (!p) return "Add the phone in the garage on the Phones page first.";
    if (/^Camera only/.test(p.panel.description || "")) return `“${p.name}” is set to camera only. On the Phones page: Connect this phone → tick “connects to an ESP32 by Bluetooth”.`;
    if (!p.online) return `“${p.name}” is not connected. On that phone, open its page and tap ▶ Start.`;
    if (p.state.ble !== 1) return `The ESP32 is not connected to “${p.name}”. On that phone tap ᛒ Connect… and choose MF door.`;
    return "Is example #85 on the board?";
  }
  function setWay(way) {
    g.way = way === "ble" ? "ble" : "mqtt";
    stored(WAY, g.way);
    Object.assign(g, { state: {}, heard: 0, armed: 0, asked: null });
    $("gWayMqtt").setAttribute("aria-pressed", String(!byPhone()));
    $("gWayBle").setAttribute("aria-pressed", String(byPhone()));
    $("gNumber").textContent = byPhone() ? "#85" : "#81";
    $("gFrom").textContent = byPhone() ? "Phone in the garage (picture and Bluetooth)" : "Picture from";
    say("");
    open();
  }
  function ago(s) {
    return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  }
  function show() {
    if (!g.panel && !byPhone()) return;
    const on = linked(), s = g.state, closed = isClosed(), warning = on && s.phase === 1;
    const long = on && !closed && s.since > 600;
    $("gState").className = !on ? "off" : closed ? "closed" : "open";
    $("gState").textContent = !on ? "Not connected" : closed ? "CLOSED" : "NOT CLOSED";
    $("gSince").textContent = !on ? missing() : `for ${ago(s.since || 0)}${long ? " · still open!" : ""}`;
    $("gSince").classList.toggle("long", long);
    $("gCancel").hidden = !warning;
    const armed = g.armed > Date.now();
    if (!armed) g.armed = 0;
    $("gPress").disabled = !on || warning || s.phase === 2;
    $("gPress").classList.toggle("armed", armed);
    $("gPress").textContent = warning ? "The buzzer sounds…" : armed ? (closed ? "Press again: OPEN" : "Press again: MOVE") : closed || !on ? "Open the door" : "Close the door";
    $("gTest").hidden = !(on && s.test);
    $("gLocked").hidden = !(on && s.locked);
    const a = g.asked;
    if (a && Date.now() - a.at > (a.closed ? 6000 : (WARN + 30) * 1000)) {
      g.asked = null;
      const text = a.closed ? "The door did not leave its sensor." : "The door is still not closed. Look at it before you try again.";
      say(text, true);
      note(text);
    }
  }
  setInterval(show, 500);
  // ── The picture beside it ──
  const camera = () => g.phones.find((p) => p.panel.id === stored(CAM)) || g.phones.find((p) => /garage/i.test(p.name)) || g.phones[0];
  function picture() {
    const p = camera();
    $("gPic").hidden = !p?.url;
    if (p?.url && $("gPic").src !== p.url) $("gPic").src = p.url;
    $("gNoPic").hidden = !!p?.url;
    $("gNoPic").textContent = p?.online ? "No picture yet" : `“${p?.name || "phone"}” is not connected`;
  }
  document.addEventListener("mf-phones", (e) => {
    g.phones = e.detail.phones;
    g.order = e.detail.order;
    const now = camera();
    $("gCam").replaceChildren(...g.phones.map((p) => new Option(p.name, p.panel.id, false, p === now)));
    picture();
  });
  document.addEventListener("mf-phone", picture);
  $("gCam").onchange = () => {
    stored(CAM, $("gCam").value);
    if (byPhone()) Object.assign(g, { state: {}, heard: 0, armed: 0, asked: null }); // another board
    picture();
    show();
  };
  $("gWayMqtt").onclick = () => setWay("mqtt");
  $("gWayBle").onclick = () => setWay("ble");
  // ── The buttons ──
  $("gKey").value = stored(KEY);
  $("gKey").onchange = () => {
    stored(KEY, $("gKey").value.trim());
    say("The key is kept in this browser.");
  };
  $("gPress").onclick = async () => {
    if (!$("gKey").value.trim()) {
      say(`Type the key of the door first (KEY in example ${byPhone() ? "#85" : "#81"}; as it comes: test-key).`, true);
      return $("gKey").focus();
    }
    const s = g.state;
    if (!g.armed) {
      // First press: a new picture to look at. The second one within 8 s moves the door.
      g.armed = Date.now() + 8000;
      const p = camera();
      if (p?.online && !Widgets.isOn(p.state.live)) g.order(p, "cam", {}).catch(() => {});
      say(isClosed() ? "Look at the picture, then press again within 8 s." : `Is the way clear? Look at the picture. Press again within 8 s: the buzzer sounds for ${WARN} s, then the door moves.`);
      return show();
    }
    g.armed = 0;
    if (!linked()) return show();
    g.asked = { at: Date.now(), closed: isClosed(), presses: s.presses, refused: s.refused };
    note(isClosed() ? "Asked from here: open" : "Asked from here: close");
    say(isClosed() ? "Sent. Waiting for the door…" : `Sent. The buzzer sounds for ${WARN} s first. You can still cancel.`);
    try {
      await send("press", { value: codeFor(s.n, $("gKey").value.trim()) });
    } catch (e) {
      g.asked = null;
      say("Not sent: " + message(e), true);
    }
    show();
  };
  $("gCancel").onclick = () => {
    g.asked = null;
    note("Cancelled from here");
    send("cancel", { down: true }).then(() => say("Cancelled. The door was not moved."), (e) => say("Not cancelled: " + message(e), true));
  };
  $("gClear").onclick = () => ((past = []), stored(LOG, "[]"), list());
  async function broker() {
    const pc = await api("broker/pc").catch(() => null);
    $("gBroker").hidden = byPhone() || !(pc && !pc.running && pc.may && /127\.0\.0\.1|localhost/.test(g.panel?.broker?.url || ""));
  }
  $("gBroker").onclick = async () => {
    await api("broker/pc", { on: true }).catch((e) => say(message(e), true));
    broker();
  };
  function open() {
    $("garage").hidden = !g.panel;
    if (!g.panel) return; // (not logged in: robot.js says so)
    list();
    picture();
    show();
    watch();
    broker();
  }
  if (SCREEN.page === "garage")
    find(true).then((p) => ((g.panel = p), setWay(SCREEN.way || stored(WAY))), () => {});
})();
