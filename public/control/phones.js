// 🔗 Two phones for a panel (lib/panelphones.js): the passive phone, beside the board, which
// reaches it by Bluetooth, and the active phone. This file is the page of the owner (an
// address and a QR code for each phone) and the panel on a linked phone:
// /controlpanel?phone=<panel>&as=home|away. Loaded before control.js, whose helpers it uses.
/* global $, W, fit, connect, refresh, state, el, api, dialog, attempt, toast, save, dirty, render, setMode, show, setScreen, PanelBoard, BoardLink, qrcode */
const TwoPhones = (() => {
  const q = new URLSearchParams(location.search);
  const me = q.get("phone") && ["home", "away"].includes(q.get("as")) ? { id: q.get("phone"), as: q.get("as") } : null;
  if (me) document.documentElement.classList.add("linkedPhone");
  const from = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const T = { me, here: { home: false, away: false, board: false }, asked: new Set() };
  const holding = new Map(); // widget → timer: a button held on another phone goes on being held
  let seq = 0, offset = Infinity, values = {}, soon = null, lock = null;
  // The address of the panel in the API: the owner's, or the linked phone's.
  T.base = () => (me ? `panel-phone/${encodeURIComponent(me.id)}/${me.as}` : "control-panels/" + encodeURIComponent(state.panel.id));

  // ── What the server tells (control.js connect()) ──
  T.event = (ev) => {
    if (ev.kind === "phones") {
      // Linked, and both here: say it once, at once.
      const other = me?.as === "home" ? ev.away : ev.home, was = me?.as === "home" ? T.here.away : T.here.home;
      if (me && other && !was) toast("✓ The two phones are connected");
      T.here = { home: ev.home, away: ev.away, board: ev.board, pair: ev.pair || "" };
      if (!ev.board && !PanelBoard.link) PanelBoard.put("board/status", "offline");
      if (ev.board && !PanelBoard.link) PanelBoard.put("board/status", "online");
      T.show();
      if (me) draw();
      T.onHere?.();
    } else if (ev.kind === "board") {
      if (ev.id === "gyro") G.back(ev.value);
      else if (!PanelBoard.link?.ok) PanelBoard.put("board/" + ev.id, ev.value);
    } else if (ev.kind === "panel") {
      if (me) T.reload();
    } else if (ev.kind === "clock") offset = Math.min(offset, Date.now() - ev.t);
    else if (ev.kind === "order") order(ev);
    else if (ev.kind === "test") tested(ev);
    else if (ev.kind === "pair") pair(ev.n);
    else if (ev.kind === "gyro") G.pass(ev);
    else if (ev.kind === "gyroAsk") G.asked(ev.on);
    else if (ev.kind === "me") (T.ref = ev.ref), number();
    else if (live(ev)) return true;
    else if (ev.kind === "out") {
      state.source?.close();
      PanelBoard.close();
      out();
    } else return false;
    return true;
  };
  // ── The passive phone: orders to the board, the board's values to the server ──
  const relay = (body) => api(T.base() + "/relay", body).catch(() => {});
  function order(o) {
    const link = PanelBoard.link;
    // An order that was long on its way (the phone slept, no network) is not carried out.
    const late = Number.isFinite(offset) && Date.now() - o.t - offset > 4000;
    const good = !late && !!link?.ok;
    clearTimeout(holding.get(o.id));
    holding.delete(o.id);
    if (good) {
      link.send(o.id, o.value);
      // Held on the other phone: it says so twice a second; silence lets it go.
      if (o.hold) holding.set(o.id, setTimeout(() => (holding.delete(o.id), link.ok && link.send(o.id, "0")), 1600));
    }
    relay({ ack: o.n, ok: good });
    if (!good) return;
    const w = state.panel.widgets.find((x) => x.id === o.id);
    S.done = { pin: pinText(w, o.value), what: w?.label || o.id, time: new Date().toLocaleTimeString() };
    draw();
  }
  // A press on the other phone, on the way without an ESP32: a number here.
  const say = (v) => (v === "1" ? "ON" : v === "0" ? "OFF" : v);
  // The pin of a widget and what it became: GPIO 13 ON, GPIO 25 PWM 58%.
  function pinText(w, v) {
    if (!w || !PanelBoard.onPin(w)) return "";
    if (w.pin.kind === "alloff") return "All GPIO OFF";
    const { min, max } = BoardLink.range(w), part = (n) => Math.round(((Number(v) - min) * n) / (max - min));
    return `GPIO ${w.pin.gpio} ` + (w.pin.kind === "pwm" ? `PWM ${part(100)}%` : w.pin.kind === "servo" ? `SERVO ${part(180)}°` : say(v));
  }
  function tested(ev) {
    relay({ ack: ev.n, ok: true });
    S.test = { count: ev.count, pin: pinText(state.panel.widgets.find((x) => x.id === ev.id), ev.value), what: ev.label ? `${ev.label} → ${say(ev.value)}` : "", time: new Date().toLocaleTimeString() };
    try {
      navigator.vibrate?.(80);
    } catch {}
    draw();
  }
  T.boardSays = (id, value) => {
    if (me?.as !== "home") return;
    if (id === "gyro") G.write(`✓ ESP32: ${deg(String(value).split(" "))}`);
    values[id] = value;
    soon ||= setTimeout(() => {
      relay({ values, board: true });
      values = {};
      soon = null;
    }, 120);
  };
  // How far this phone is with the ESP32: "confirm", "looking", "tap" or "".
  T.pairing = (how) => {
    if (me?.as !== "home" || S.pair === how) return;
    S.pair = how;
    relay({ pair: how });
    draw();
  };
  // The active phone asks to connect, or allows this phone. Chrome shows its list of boards
  // only after a press on this phone itself: then a big button asks for it.
  async function pair(n) {
    const answer = (say) => relay({ ack: n, ok: true, say });
    const link = PanelBoard.link;
    if (link?.ok) return answer("connected");
    if (link?.confirming) return link.write("allow"), answer("allowed");
    if (link?.wanted) return answer("looking");
    if (PanelBoard.used() && (await PanelBoard.comeBack())) return answer("looking");
    T.pairing("tap");
    answer("tap");
    try {
      navigator.vibrate?.([200, 100, 200, 100, 400]);
    } catch {}
  }
  T.boardIs = (on) => {
    if (me?.as !== "home") return;
    if (!on) {
      for (const t of holding.values()) clearTimeout(t);
      holding.clear();
    }
    relay({ board: on });
    awake(on);
  };
  // The screen stays on while the passive phone works the board.
  async function awake(on = !!PanelBoard.link?.ok) {
    try {
      if (!on) return void (await lock?.release(), (lock = null));
      if (!lock || lock.released) lock = await navigator.wakeLock.request("screen");
    } catch {} // (no wake lock here: the phone's own setting decides)
  }
  document.addEventListener("visibilitychange", () => !document.hidden && me?.as === "home" && awake());
  // The connection to the server came back: say again what the board is.
  T.again = () => {
    offset = Infinity;
    if (me) again2();
    if (me?.as === "home") relay({ board: !!PanelBoard.link?.ok, values: Object.fromEntries([...state.live].filter(([k]) => k.startsWith("board/") && k !== "board/status").map(([k, v]) => [k.slice(6), v.payload])) });
  };
  // ── Orders through the server (no Bluetooth to the board from here) ──
  // Without an ESP32 a press is only shown on the passive phone (a test of the way).
  T.canReach = () => T.here.home && (T.here.board || me?.as === "away");
  T.tests = (w) => me?.as === "away" && !state.panel.demo && !state.panel.device && !state.panel.broker?.url && !w.write?.device;
  T.latches = (w) => !!me && !state.panel.broker?.url && !w.write?.device && !PanelBoard.source(w) && ["toggle", "value"].includes(W.TYPES[w.type].write);
  T.tested = (r) => {
    S.back = { count: r.count, ms: r.ms };
    toast(`✓ The passive phone shows ${r.count} (no ESP32 yet)`);
    draw();
  };
  T.why = () =>
    me?.as === "home" ? "Press 🔵 Connect the board first."
      : !T.here.home ? "The passive phone is not open: open its page there" + (me ? "." : ", or press 🔵 Connect the board here.")
        : "The passive phone has not connected the board: press 🔵 Connect the board on it.";
  const again = new Map();
  T.send = (w, input) => {
    const post = () => api(T.base() + "/send", { widget: w.id, input, from, seq: ++seq });
    clearInterval(again.get(w.id));
    again.delete(w.id);
    if (w.pin.kind === "hold" && input.down) again.set(w.id, setInterval(() => post().catch(() => {}), 500));
    return post().then((r) => {
      // The ESP32 has it (else r.test: only shown on the passive phone).
      if (!r?.test) (S.back = { pin: pinText(w, input.down !== undefined ? (input.down ? "1" : "0") : input.on !== undefined ? (input.on ? "1" : "0") : String(input.value)) }), draw();
      return r;
    }, (e) => {
      clearInterval(again.get(w.id));
      again.delete(w.id);
      throw e;
    });
  };
  // ── The reference number of this phone's connection ──
  let shown = false;
  function number() {
    const b = $("phonesRef");
    if (!b) return;
    b.hidden = !me || !T.ref;
    b.textContent = shown ? "№ " + T.ref : "№";
    b.setAttribute("aria-pressed", String(shown));
    b.onclick = () => ((shown = !shown), number());
  }
  // ── The line at the top ──
  // Is the design "Follow the leader" on the screen? (also after changes: by its widgets)
  T.tour = () => !me && !!state.panel?.widgets.some((w) => /^tour\d+$/.test(w.id));
  T.show = () => {
    if ($("tourGo")) ($("tourGo").hidden = !T.tour()), ($("tourGo").onclick = attempt(() => T.dialog()));
    const b = $("phonesBtn"), h = T.here, chip = $("phonesHere");
    if (!b) return;
    b.hidden = !!me || !state.panel?.id;
    chip.hidden = !me;
    if (!me) {
      b.textContent = T.tour() ? "🚩 QR codes 跟隨領隊" : `🔗 Two phones${h.home || h.away ? ` ${h.home ? "📡" : ""}${h.away ? "🎮" : ""}` : ""}`;
      return;
    }
    const ok = me.as === "home" ? h.away : h.home && (h.board || !PanelBoard.used());
    chip.className = "link-state " + (ok ? "ok" : "bad");
    chip.textContent = me.as === "home" ? (h.away ? "🎮 Active phone ✓" : "🎮 Active phone not here") : !h.home ? "📡 Passive phone not here" : !PanelBoard.used() ? "📡 Passive phone ✓" : h.board ? "📡 Passive ✓ · Board ✓" : "📡 Passive ✓ · Board not connected";
    chip.title = chip.textContent;
  };
  // ── 🌀 The angles of a phone on the ESP32 ──
  // Active phone: its own ("mine") through the server, or asks the passive one for its own
  // ("other"). Passive phone: gives them to the board by Bluetooth, five times a second.
  const G = { on: "", v: null, card: null, line: null, busy: false, sent: 0, text: "" };
  const deg = (v) => `X ${v[0]}°  Y ${v[1]}°  Z ${v[2]}°`;
  G.turn = (e) => {
    if (e.beta === null) return;
    G.v = [Math.round(e.beta), Math.round(e.gamma), Math.round(e.alpha ?? 0)];
  };
  // Reads the sensor of this phone; give(v) at most 5 times a second.
  G.read = async (give) => {
    G.stop();
    if (typeof DeviceOrientationEvent === "undefined") throw Error("This browser gives no gyroscope to a page.");
    // An iPhone, and new Chromes, ask their person first, after a press on this phone; without
    // an answer the sensor may still speak: below it has 3 s to do so.
    await DeviceOrientationEvent.requestPermission?.().catch(() => {});
    G.v = null;
    addEventListener("deviceorientation", G.turn);
    const start = Date.now();
    let last = "", at = 0;
    G.timer = setInterval(async () => {
      if (!G.v) {
        if (Date.now() - start > 3000) G.end("No gyroscope answers on this phone: allow “Motion sensors” for this site in the browser.");
        return;
      }
      const now = G.v.join(" ");
      if (G.busy || document.hidden || (now === last && Date.now() - at < 1000)) return;
      last = now;
      at = Date.now();
      G.busy = true;
      try {
        await give(G.v);
      } catch (e) {
        G.end(e.message);
      }
      G.busy = false;
    }, 200);
  };
  G.stop = () => {
    clearInterval(G.timer);
    removeEventListener("deviceorientation", G.turn);
  };
  G.end = (why) => {
    G.stop();
    G.on = "";
    if (me.as === "home") G.need = !!why;
    if (why) toast(String(why).replace(/ \((GET|POST) \/api\/[^)]*\)$/, ""), true);
    draw();
  };
  G.write = (text) => {
    G.text = text;
    for (const e of [G.card, G.line]) if (e) e.textContent = text;
  };
  // The active phone: a press starts, another stops.
  G.press = async (which) => {
    const was = G.on;
    if (was === "other") api(T.base() + "/share", { gyroAsk: false }).catch(() => {});
    clearInterval(G.keep);
    G.stop();
    G.on = "";
    G.write("");
    if (was === which) return draw();
    if (which === "mine") {
      await G.read(async (v) => {
        await api(T.base() + "/share", { gyro: v });
        if (!T.here.board) G.write(`${deg(v)} → passive phone (no ESP32 yet)`);
      });
    } else {
      await api(T.base() + "/share", { gyroAsk: true });
      G.keep = setInterval(() => api(T.base() + "/share", { gyroAsk: true }).catch((e) => (clearInterval(G.keep), G.end(e.message))), 5000);
    }
    G.on = which;
    if (which === "other") G.write("Waiting for the passive phone 等待被動手機");
    draw();
  };
  // The passive phone: to the board, and on its own page.
  G.give = async (v) => {
    if (!G.on) (G.on = "in"), draw();
    G.write(deg(v));
    clearTimeout(G.quiet);
    G.quiet = setTimeout(() => ((G.on = ""), draw()), 4000);
    if (PanelBoard.link?.ok) await PanelBoard.link.write("gyro " + v.join(" "));
    else relay({ values: { gyro: v.join(" ") } });
  };
  G.pass = (ev) => {
    if (G.passing || (Number.isFinite(offset) && Date.now() - ev.t - offset > 2000)) return; // (only fresh ones)
    G.passing = true;
    G.give(ev.v).finally(() => (G.passing = false));
  };
  G.asked = (on) => {
    G.need = false;
    if (!on) return G.stop(), draw();
    G.read(G.give).catch((e) => toast(e.message, true));
  };
  // The board says what it shows.
  G.back = (value) => {
    if (me?.as === "away" && G.on) G.write(`✓ ${T.here.board ? "ESP32" : "Passive phone"}: ${deg(String(value).split(" "))}`);
  };
  // ── What the phones share (lib/panelphones.js) ──
  // The passive phone: its camera, on only while the other phone looks. Each phone: where it
  // is, when its person allowed that here. A linked phone shows it on a strip under the
  // top line; both stop with the page.
  const KEY = me && `mf.phones.share.${me.id}.${me.as}`;
  let share = null; // { cam, gps } as chosen on this phone, null: not asked yet
  try {
    share = KEY && JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {}
  const S = { cam: false, looked: false, facing: "environment", stream: null, busy: false, at: null, mine: null, url: "", open: "", watch: null, sent: 0, note: "" };
  const post = (body) => api(T.base() + "/share", body).catch(() => {});
  const strip = me && el2("section", "phoneStrip");
  function el2(tag, cls, text) {
    const e = document.createElement(tag); // (el() of control.js is not there yet)
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const push = (text, fn, on) => {
    const b = el2("button", on === undefined ? "" : on ? "on" : "off", text);
    b.type = "button";
    if (on !== undefined) b.setAttribute("aria-pressed", String(!!on));
    b.onclick = attempt(fn);
    return b;
  };
  function keep(next) {
    share = { cam: false, gps: false, ...share, ...next };
    try {
      localStorage.setItem(KEY, JSON.stringify(share));
    } catch {}
  }
  // Permission is asked by the browser, on this phone, the first time.
  async function shareCam(on) {
    if (on) {
      if (!navigator.mediaDevices?.getUserMedia) throw Error("This browser gives no camera to a page.");
      try {
        (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop());
      } catch {
        throw Error("The camera is not allowed: allow it for this site in the browser, then try again.");
      }
    } else closeCam();
    keep({ cam: on });
    post({ cam: on });
    if (on && S.looked) openCam();
    draw();
  }
  function shareGps(on) {
    if (S.watch !== null) navigator.geolocation.clearWatch(S.watch);
    S.watch = null;
    S.mine = null;
    keep({ gps: on });
    if (!on) post({ gps: null });
    else {
      if (!navigator.geolocation) throw Error("This browser gives no position to a page.");
      S.watch = navigator.geolocation.watchPosition(
        (p) => {
          S.mine = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
          if (Date.now() - S.sent < 3000) return;
          S.sent = Date.now();
          post({ gps: S.mine });
          draw();
        },
        (e) => {
          if (e.code !== 1) return; // (no signal now: it goes on trying)
          shareGps(false);
          toast("The location is not allowed: allow it for this site in the browser, then try again.", true);
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 },
      );
    }
    draw();
  }
  function closeCam() {
    S.stream?.getTracks().forEach((t) => t.stop());
    S.stream = null;
  }
  const video = me?.as === "home" && Object.assign(document.createElement("video"), { muted: true, playsInline: true });
  async function openCam() {
    if (!share?.cam || S.opening) return;
    S.opening = true;
    closeCam();
    try {
      const facing = S.facing;
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = S.stream;
      await video.play().catch(() => {});
      S.opening = false;
      if (!S.looked || !share.cam) return closeCam();
      if (facing !== S.facing) return openCam();
      frame();
    } catch (e) {
      S.opening = false;
      toast("The camera did not open: " + e.message, true);
      post({ cam: false });
    }
  }
  // One picture after the other: the next when the last has arrived, at most 5 a second.
  async function frame() {
    const stream = S.stream;
    if (!stream || !S.looked || S.busy) return;
    S.busy = true;
    const start = Date.now();
    try {
      if (video.videoWidth) {
        const k = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight)), c = document.createElement("canvas");
        c.width = Math.round(video.videoWidth * k);
        c.height = Math.round(video.videoHeight * k);
        c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
        const jpeg = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.6));
        await fetch(`/api/${T.base()}/picture`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
      }
    } catch {}
    S.busy = false;
    setTimeout(frame, Math.max(20, 200 - (Date.now() - start)));
  }
  // ── The phone that looks ──
  let fetching = false, wanted = 0;
  async function eye(n) {
    wanted = n;
    if (fetching) return;
    fetching = true;
    try {
      const res = await fetch(`/api/${T.base()}/picture?n=${n}`, { cache: "no-store" });
      if (res.ok) {
        const old = S.url, url = URL.createObjectURL(await res.blob());
        S.url = url;
        S.at = Date.now();
        state.pics.set("phone/cam", { url, time: S.at });
        refresh("phone/cam");
        const img = strip.querySelector("img");
        if (img) img.src = url;
        else if (S.open === "cam") draw();
        if (old) setTimeout(() => URL.revokeObjectURL(old), 3000);
      }
    } catch {}
    fetching = false;
    if (wanted !== n) eye(wanted);
  }
  const wants = () => me?.as === "away" && !document.hidden && S.cam && (S.open === "cam" || !!state.panel?.widgets.some((w) => w.type === "camera" && PanelBoard.topic(w) === "phone/cam"));
  let looking = false;
  function look() {
    const on = wants();
    if (on || looking) post({ look: on, facing: S.facing });
    looking = on;
  }
  if (me?.as === "away") setInterval(look, 5000);
  T.lookNow = () => {
    if (me.as === "home") throw Error("The picture is on the other phone.");
    if (!T.here.home) throw Error("The passive phone is not open: open its page there.");
    if (!S.cam) throw Error("The camera is not shared: press 📷 on the passive phone.");
    look();
  };
  const other = () => (me.as === "home" ? "away" : "home");
  function live(ev) {
    if (!me) return false;
    if (ev.kind === "cam") {
      S.cam = ev.on;
      if (!ev.on) S.at = null;
      if (me.as === "away" && ev.on && S.open === "" && !S.closed && !state.panel?.widgets.some((w) => w.type === "camera")) S.open = "cam";
      look();
    } else if (ev.kind === "eye") return eye(ev.n), true;
    else if (ev.kind === "look") {
      S.looked = ev.on;
      S.facing = ev.facing;
      if (ev.on) openCam();
      else closeCam();
    } else if (ev.kind === "gps") {
      S.gps = ev.at;
      S.gpsAt = new Date().toLocaleTimeString();
      if (ev.at) PanelBoard.put("phone/gps", JSON.stringify(ev.at));
    } else return false;
    draw();
    return true;
  }
  // The connection is new: say again what this phone shares.
  function again2() {
    S.gps = null;
    if (me.as === "home") post({ cam: !!share?.cam }), relay({ pair: S.pair || "" });
    if (share?.gps) S.mine ? post({ gps: S.mine }) : S.watch === null && shareGps(true);
    looking = false;
    draw();
  }
  function draw() {
    if (!strip || !state.panel) return;
    if (!strip.isConnected) document.querySelector("main").before(strip);
    const row = el2("div", "row");
    if (me.as === "home" && !share) {
      row.append(el2("p", "", "Let the active phone see this phone's camera and where it is? 讓主動手機看到這部手機的鏡頭和位置？"));
      const both = el2("div", "row");
      both.append(
        push("📷 📍 Yes, both 是", async () => {
          try {
            await shareCam(true);
          } finally {
            shareGps(true);
          }
        }),
        push("📷 Camera only 只有鏡頭", () => shareCam(true)),
        push("No 否", () => (keep({}), draw())),
      );
      both.firstChild.className = "on";
      document.documentElement.classList.toggle("receives", !S.panel);
      return strip.replaceChildren(receiver(), row, both);
    }
    if (me.as === "home") row.append(push(share.cam ? "📷 Camera shared" : "📷 Share the camera", () => shareCam(!share.cam), share.cam));
    else row.append(push("📷 Camera", () => ((S.open = S.open === "cam" ? "" : "cam"), (S.closed = !S.open), look(), draw()), S.open === "cam"));
    row.append(push(me.as === "home" ? "🗺 Active phone" : "🗺 Passive phone", () => ((S.open = S.open === "map" ? "" : "map"), (S.closed = !S.open), look(), draw()), S.open === "map"));
    row.append(push(share?.gps ? "📍 My place shared" : "📍 Share my place", () => shareGps(!share?.gps), !!share?.gps));
    const parts = [row];
    if (me.as === "home" && S.looked && share.cam) parts.push(el2("p", "watching", "● The active phone is looking through this camera"));
    if (S.open === "cam") {
      const box = el2("div", "view");
      if (S.at && S.url) {
        const img = el2("img");
        img.src = S.url;
        img.alt = "The camera of the passive phone";
        box.append(img, push("🔄", () => ((S.facing = S.facing === "user" ? "environment" : "user"), look())));
      } else box.append(el2("p", "", !T.here.home ? "The passive phone is not open." : S.cam ? "The picture is coming…" : "The passive phone does not share its camera: press 📷 on it."));
      parts.push(box);
    }
    if (S.open === "map") {
      const box = el2("div", "view map");
      if (S.gps) {
        box.innerHTML = W.draw({ id: "place", type: "map", label: "", props: {} }, { value: S.gps });
        const age = el2("p", "age", S.gpsAt + (S.gps.acc ? ` · ± ${S.gps.acc} m` : ""));
        box.append(age);
      } else box.append(el2("p", "", !T.here[other()] ? "The other phone is not open." : "The other phone does not share its place: press 📍 on it."));
      parts.push(box);
    }
    if (me.as === "home") {
      document.documentElement.classList.toggle("receives", !S.panel);
      parts.push(S.panel ? push("Hide the panel 隱藏控制畫面", () => ((S.panel = false), draw())) : receiver());
    } else {
      const test = push("🔔 Test 測試", async () => {
        const start = performance.now(), r = await api(T.base() + "/send", { test: true });
        S.back = { count: r.count, ms: Math.round(performance.now() - start) };
        draw();
      });
      test.className = "test";
      const line = el2("div", "row testrow");
      line.append(test, el2("p", "", S.back?.pin ? `✓ ESP32: ${S.back.pin}` : S.back ? `✓ The passive phone shows ${S.back.count} · ${S.back.ms} ms` : "Press: the passive phone shows a number 被動手機會顯示數字"));
      // Not connected with the ESP32 yet: from here too.
      if (PanelBoard.used() && T.here.home && !T.here.board) {
        const how = T.here.pair, row = el2("div", "row testrow");
        const b = push(how === "confirm" ? "✅ Allow the passive phone 允許" : "🔵 Connect the ESP32 連接", async () => {
          const r = await api(T.base() + "/pair", {});
          S.pairSay = { allowed: "Allowed ✓ 已允許", looking: "The passive phone looks for the ESP32… 正在搜尋", tap: "", connected: "Connected ✓ 已連接" }[r.say] || "";
          draw();
        });
        b.className = "test";
        row.append(b, el2("p", "", how === "confirm" ? "The passive phone found the ESP32 and waits. 被動手機已找到 ESP32，等待允許" : how === "tap" ? "Someone has to press the big yellow button on the passive phone. 請在被動手機按黃色大按鈕" : how === "looking" ? "The passive phone looks for the ESP32… 正在搜尋" : S.pairSay || "The ESP32 is not connected. 尚未連接 ESP32"));
        parts.splice(1, 0, row);
        S.under = 2;
      } else (S.pairSay = ""), (S.under = 1);
      G.line = el2("p", "", G.text || "Gyroscope to the ESP32 傳送陀螺儀數值到 ESP32");
      const gyro = el2("div", "row testrow");
      gyro.append(push("🌀 Gyro 這部手機", () => G.press("mine"), G.on === "mine"), push("🌀 Gyro 被動手機", () => G.press("other"), G.on === "other"), G.line);
      parts.splice(S.under, 0, line, gyro);
    }
    strip.replaceChildren(...parts);
    fit();
  }
  // The two phones are not the same: the one at home receives. Its page is what arrives and
  // the way to the ESP32; the panel itself is behind a button.
  function receiver() {
    const h = T.here, used = PanelBoard.used(), box = el2("div", "receiver"), t = S.test;
    const line = (ok, text) => el2("p", ok ? "step ok" : "step", (ok ? "✓ " : "○ ") + text);
    box.append(
      line(h.away, h.away ? "The active phone is connected 主動手機已連接" : "Waiting for the active phone 等待主動手機"),
      line(h.board, h.board ? "The ESP32 is connected 已連接 ESP32" : used ? "ESP32: press 🔵 Connect the board, above 請按上方的連接按鈕" : "ESP32: next step, no pin is chosen yet 下一步，尚未選擇腳位"),
    );
    const big = el2("div", "count");
    if (h.board && S.done) big.append(el2("b", "pin", S.done.pin), el2("span", "", S.done.what), el2("small", "", S.done.time));
    else big.append(el2("b", "", String(t?.count ?? 0)), ...(t?.pin ? [el2("b", "pin", t.pin)] : []), el2("span", "", t ? t.what || "Test from the active phone 來自主動手機的測試" : "Press a button on the active phone: the number goes up. 在主動手機按任何按鈕，數字便會增加。"), el2("small", "", t?.time || ""));
    const now = big.textContent;
    if (S.big !== undefined && S.big !== now) big.classList.add("new");
    S.big = now;
    if (S.pair === "tap" && !h.board) {
      const go = push("👆 Press here to connect the ESP32 按這裡連接 ESP32", async () => {
        T.pairing("");
        await PanelBoard.connect();
      });
      go.className = "press tap";
      box.append(go);
    }
    if (S.pair === "confirm") box.append(el2("p", "press", "👆 Press Button 1 on the TTGO to allow this phone, or allow it on the active phone 請按 TTGO 的按鈕 1，或在主動手機按「允許」"));
    if (G.need) box.append(push("🌀 Allow the gyroscope 允許陀螺儀", () => G.asked(true), true));
    if (G.on) {
      G.card = el2("b", "gyro", G.text);
      box.append(el2("p", "step ok", "🌀 Gyroscope 陀螺儀"), G.card);
    }
    box.append(big, push("Show the panel here too 在這裡也顯示控制畫面", () => ((S.panel = true), draw())));
    return box;
  }
  T.draw = draw;
  // Back from the background: the stream may be dead without a word.
  let hidden = 0;
  document.addEventListener("visibilitychange", () => {
    if (!me) return;
    if (document.hidden) hidden = Date.now();
    else if (state.panel && (state.source?.readyState === 2 || Date.now() - hidden > 15000)) connect();
    if (me.as === "away") look();
  });
  // ── The panel on a linked phone ──
  function out(text = "This phone is not linked to the panel any more. Ask for a new address: 🔗 Two phones, on the page of the panel.") {
    const c = el("div", "card");
    c.append(el("h2", "", "Not linked"), el("p", "", text));
    $("stage").hidden = true;
    $("empty").hidden = false;
    $("empty").replaceChildren(c);
  }
  T.start = async () => {
    try {
      const p = await api(T.base());
      show(p);
      setMode("run");
      if (me.as === "home") PanelBoard.comeBack();
      document.title = (me.as === "home" ? "📡 " : "🎮 ") + p.name;
    } catch (e) {
      if (e.status === 403) return out();
      toast(e.message, true);
      setTimeout(T.start, 5000);
    }
  };
  // The owner saved the panel: draw it again; the Bluetooth link stays.
  T.reload = async () => {
    try {
      const p = await api(T.base());
      if (p.chip?.key !== state.panel.chip?.key) PanelBoard.close();
      state.panel = p;
      state.saved = JSON.stringify(p);
      render();
      return true;
    } catch (e) {
      if (e.status !== 403) return true;
      out();
      return false;
    }
  };
  // ── The owner: an address for each phone ──
  const WHO = {
    home: ["📡 Passive phone 被動手機", "Receives: stays beside the board and works it by Bluetooth. Android, with Chrome."],
    away: ["🎮 Active phone 主動手機", "Controls: works the panel from anywhere. Android or iPhone, any browser."],
  };
  const local = /^(localhost|127\.|\[::1\])/.test(location.host);
  const origin = local ? "https://micrologiclink.com" : location.origin;
  T.dialog = async () => {
    if (!state.panel?.id) return;
    if (dirty()) await save(false);
    if (T.tour()) {
      // This one is for a group: its leader and all who follow, on the page of the tours.
      const name = state.panel.name === "New panel" ? "Tour" : state.panel.name.slice(0, 60).trim();
      const has = (await api("trips")).find((t) => t.kind === "tour" && t.name === name) || (await api("trips", { name, kind: "tour" }));
      location.href = "/trips#" + has.id;
      return;
    }
    const id = state.panel.id, ask = (renew) => api(`control-panels/${encodeURIComponent(id)}/phones`, renew ? { renew } : {});
    let all = (await ask()).phones;
    await dialog("Two phones for " + state.panel.name, (form, done) => {
      const box = el("div", "phonecards"), close = el("button", "", "Close");
      close.type = "button";
      close.onclick = () => done(null);
      const button = (text, fn, cls = "") => {
        const b = el("button", cls, text);
        b.type = "button";
        b.onclick = attempt(fn);
        return b;
      };
      const table = el("div", "reflist"), manage = el("a", "button", "🔗 Manage all phones 管理"), list = button("№ All connections", async () => {
        if (table.childElementCount) return table.replaceChildren();
        const rows = await api("panel-phones");
        table.replaceChildren(...(rows.length ? rows.map((r) => {
          const line = el("p", r.here ? "here" : "");
          line.append(el("b", "", r.ref), el("span", "", `${r.name} · ${WHO[r.place][0]}`), el("small", "", (r.here ? "here now" : "not open") + " · since " + new Date(r.joined).toLocaleString()));
          return line;
        }) : [el("p", "", "No phone is linked yet.")]));
      });
      const draw = () => box.replaceChildren(...all.map((x) => {
        const card = el("section", "phonecard"), here = T.here[x.place];
        card.append(el("h3", "", WHO[x.place][0]), el("p", "ref", "№ " + x.ref), el("p", "help", WHO[x.place][1]));
        // Not linked yet: the address that links a phone, once. Linked: its page, which only
        // that phone can open (its cookie).
        const url = origin + (x.path || `/controlpanel?phone=${encodeURIComponent(id)}&as=${x.place}&remote=1`);
        const qr = qrcode(0, "M"), pic = el("div", "qr"), line = el("input");
        qr.addData(url);
        qr.make();
        pic.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        line.readOnly = true;
        line.value = url;
        line.setAttribute("aria-label", "Address for the " + (x.place === "home" ? "passive phone" : "active phone"));
        line.onfocus = () => line.select();
        if (!x.path) card.append(el("p", "joined", here ? "✓ Linked, and here now" : "✓ Linked, not open now"));
        card.append(pic, line, button("Copy the address", async () => (await navigator.clipboard.writeText(url), toast("Copied"))));
        if (x.path) card.append(el("p", "help", "Links a phone. Works once, within 24 hours."));
        else
          card.append(
            el("p", "help", "This code opens the panel again on the phone that is linked. For another phone:"),
            button("New code for another phone", async () => {
              if (!confirm("The phone linked now loses the panel at once. Make a new code?")) return;
              all = (await ask(x.place)).phones;
              draw();
            }),
          );
        return card;
      }));
      draw();
      T.onHere = async () => {
        draw();
        all = (await ask()).phones;
        draw();
      };
      const notes = [], extra = [];
      if (local) notes.push("You opened Microflow on this PC itself. The addresses are those of micrologiclink.com, which phones can reach.");
      if (state.panel.size.w > state.panel.size.h) notes.push("⚠ This panel is drawn for a computer and is very small on a phone. Make it for a phone first: the button below.");
      if (!PanelBoard.used()) notes.push("Next step: no widget is connected to a pin yet. Choose the pins under Board and pins, make the program and upload it to the ESP32.");
      if (state.panel.size.w > state.panel.size.h) extra.push(button("📱 Make it for a phone", () => (done(null), setTimeout(attempt(async () => {
        await setScreen("phone");
        await save(); // (the phones get what is saved)
        await T.dialog();
      }), 50)), "primary"));
      form.append(el("p", "", "Open each address on its own phone, or scan the code with its camera. A new phone asks once: press Yes."), ...notes.map((t) => el("p", "help note", t)), ...extra, box, list, " ", manage, table, close);
      manage.href = "/phonelinks";
      manage.target = "microflow-phones";
    });
    T.onHere = null;
  };
  // Save shows the two codes, every time.
  T.saved = () => (state.panel.demo ? toast("Saved") : T.dialog());
  return T;
})();
