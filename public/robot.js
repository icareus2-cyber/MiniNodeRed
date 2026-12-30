// The Robot page (public/robot.html): drives an Android phone and the ESP32 it is
// connected to over Bluetooth, from any computer. It uses one control panel of the
// account, made from the ready-made panel "phone-robot" (examples/panels/): the phone
// app (/phone/) chooses the same panel, the server passes everything between the two,
// without MQTT. The board runs example #79.
// Set to WiFi · MQTT, the board is reached without the phone: example #80, through the
// broker of a second panel, "robot-mqtt". The phone then only gives camera and position.
//
// Several phones: each has a panel of its own, "Phone robot · <name>", with its own Device
// ID. The page watches them all; one is on the large picture and gets the orders.
//
// Driving: while a button or key is held, the order goes out again and again. The board
// stops by itself when none comes for half a second, whatever is broken on the way.
/* global api, qrcode, Widgets */
(() => {
  const $ = (id) => document.getElementById(id);
  // Which screen this is: public/remote.js. All but Robot are without the driving.
  const PHONES = SCREEN.page !== "robot", REMOTE = SCREEN.remote;
  const AGAIN = 180; // ms between two orders while a button is held
  const LIVE_AGAIN = 10000; // the phone ends the moving pictures 30 s after the last "live on"
  const DIRECTIONS = { f: "Forward", b: "Back", l: "Left", r: "Right", fl: "Forward left", fr: "Forward right", bl: "Back left", br: "Back right", stop: "Stopped" };
  const WAY = "mf.robot.way"; // "ble" or "mqtt", as last chosen
  const wayWas = () => {
    try {
      return localStorage.getItem(WAY) === "mqtt" ? "mqtt" : "ble";
    } catch {
      return "ble";
    }
  };
  const said = (text) => ($("picTime").textContent = text);
  const now = { pictures: 0, taking: false, way: PHONES ? "ble" : SCREEN.way || wayWas(), mqtt: null, mqttSource: null, brokerOn: false, heard: 0, phones: [], phone: null, panel: null, source: null, online: false, linked: false, state: {}, board: {}, boardTime: 0, asked: null, opened: false };
  const message = (e) => String(e?.message || e).replace(/ \((GET|POST) \/api\/[^)]*\)$/, "");
  let wrongTimer;
  function wrong(text, stay = false) {
    clearTimeout(wrongTimer);
    $("wrong").textContent = text || "";
    $("wrong").hidden = !text;
    if (text && !stay) wrongTimer = setTimeout(() => wrong(""), 6000);
  }
  function chip(id, ok, text) {
    $(id).className = "state " + (ok === null ? "" : ok ? "ok" : "bad");
    $(id).textContent = text;
    $(id).hidden = !text;
  }
  // ── The panel both sides use ──
  const readyPanel = async (name) => {
    const ready = (await api("control-panels/templates")).find((t) => t.name === name)?.panel;
    if (!ready) throw Error(`The ready-made panel ${name} is missing on the server.`);
    return ready;
  };
  // Made by an older version of this page: it gets the new widgets.
  function upToDate(mine, ready) {
    const has = new Set(mine.widgets.map((w) => w.id));
    if (ready.widgets.every((w) => has.has(w.id)) && mine.device) return mine;
    return api("control-panels", { ...mine, device: mine.device || ready.device, widgets: [...mine.widgets, ...ready.widgets.filter((w) => !has.has(w.id))] });
  }
  async function findPanel(name) {
    const ready = await readyPanel(name);
    for (const p of await api("control-panels")) {
      if (p.name !== ready.name) continue;
      const mine = await api("control-panels/" + encodeURIComponent(p.id));
      if (!mine.widgets.some((w) => w.id === "go_f")) continue;
      return upToDate(mine, ready);
    }
    return api("control-panels", ready);
  }
  // ── The phones ──
  const CAMERA_ONLY = "Camera only: no ESP32 by Bluetooth."; // (the phone's page reads it too)
  const PHONE = "mf.robot.phone"; // the one on the large picture, as last chosen
  const camOnly = (panel) => (panel?.description || "").startsWith("Camera only");
  const phoneOf = (panel) => ({ panel, name: panel.name.split(" · ").slice(1).join(" · ") || "Phone 1", online: false, state: {}, url: "", live: false, source: null });
  async function findPhones() {
    const first = await findPanel("phone-robot");
    const more = [], ready = await readyPanel("phone-robot");
    for (const p of await api("control-panels")) {
      if (!p.name.startsWith(first.name + " · ")) continue;
      const mine = await api("control-panels/" + encodeURIComponent(p.id));
      more.push(mine.device && mine.widgets.some((w) => w.id === "go_f") ? await upToDate(mine, ready) : mine);
    }
    more.sort((a, b) => a.name.localeCompare(b.name));
    now.phones = [first, ...more.filter((p) => p.device && p.widgets.some((w) => w.id === "go_f"))].map(phoneOf);
  }
  // One event of a phone, whichever it is: its card.
  function heard(ph, ev) {
    const topic = `microflow/${ph.panel.device}/`;
    if (ev.kind === "picture" && ev.topic === topic + "cam") ph.url = ev.url;
    else if (ev.kind === "value" && ev.topic === topic + "status") {
      ph.online = ev.payload === "online";
      if (!ph.online) ph.live = false;
      // A first picture by itself, once its camera has started.
      if (ph.online && !ph.greeted) setTimeout(() => ph.online && !ph.url && order(ph, "cam", {}).catch(() => {}), 3000);
      ph.greeted = ph.online;
    } else if (ev.kind === "value" && ev.topic === topic + "state") {
      const was = ph.state.live;
      ph.state = parse(ev.payload);
      // Ended by another computer or phone with this page: it is not started again here.
      if (Widgets.isOn(was) && !Widgets.isOn(ph.state.live)) ph.live = false;
    } else if (ev.kind === "value" && ev.topic === topic + "ble") {
      // A line of the board behind this phone: the Garage door page reads it too.
      return void document.dispatchEvent(new CustomEvent("mf-ble", { detail: { phone: ph, line: ev.payload } }));
    } else return;
    card(ph);
    document.dispatchEvent(new CustomEvent("mf-phone"));
    if (ph !== now.phone) show(); // (the ESP32 may have come to it, or left)
  }
  const order = (ph, widget, input) => api(`control-panels/${encodeURIComponent(ph.panel.id)}/send`, { widget, input });
  // The phones that are not on the large picture are watched here, the one that is in watch().
  function watchOther(ph) {
    ph.source?.close();
    ph.source = null;
    if (ph === now.phone || !now.phones.includes(ph)) return;
    const es = (ph.source = new EventSource(`/api/control-panels/${encodeURIComponent(ph.panel.id)}/live`));
    es.onmessage = (e) => {
      if (ph.source !== es) return;
      const ev = JSON.parse(e.data);
      if (ev.kind === "reload") setTimeout(() => ph.source === es && watchOther(ph), 300);
      else heard(ph, ev);
    };
    es.onerror = () => {
      if (ph.source !== es) return;
      ph.online = ph.greeted = false;
      card(ph);
      if (es.readyState === EventSource.CLOSED) setTimeout(() => ph.source === es && watchOther(ph), 3000);
    };
  }
  function card(ph) {
    if (!ph.box) {
      const b = (ph.box = document.createElement("button"));
      b.type = "button";
      b.className = "phone";
      b.innerHTML = '<span class="thumb"><img alt="" hidden /><i>No picture yet</i></span><b></b><small></small>';
      b.querySelector("b").textContent = ph.name;
      b.onclick = () => choose(ph);
    }
    const s = ph.state, img = ph.box.querySelector("img");
    ph.box.classList.toggle("there", ph.online);
    ph.box.setAttribute("aria-pressed", String(ph === now.phone));
    if (ph.url && img.src !== ph.url) img.src = ph.url;
    img.hidden = !ph.url;
    ph.box.querySelector("i").hidden = !!ph.url;
    ph.box.querySelector("small").textContent = !ph.online
      ? "Not connected"
      : ["● Connected", Number.isFinite(s.battery) && `${s.battery} %`, s.ble === 1 && "ESP32 ✓"].filter(Boolean).join(" · ");
  }
  function cards() {
    for (const ph of now.phones) card(ph);
    $("cards").replaceChildren(...now.phones.map((ph) => ph.box));
    $("phones").hidden = false;
    document.dispatchEvent(new CustomEvent("mf-phones", { detail: { phones: now.phones, order } }));
  }
  // Another phone on the large picture. What was driven stops first.
  function choose(ph) {
    if (ph === now.phone) return;
    if (now.taking) return;
    release();
    if (now.panel) stop();
    const before = now.phone;
    now.phone = ph;
    now.panel = ph.panel;
    try {
      localStorage.setItem(PHONE, ph.panel.id);
    } catch {}
    Object.assign(now, { online: ph.online, state: ph.state, asked: null });
    if (now.way === "ble") Object.assign(now, { board: {}, linked: false, wasLinked: undefined });
    document.body.classList.toggle("camOnly", camOnly(ph.panel) && now.way === "ble");
    $("forPhone").textContent = ph.name;
    $("remove").hidden = ph === now.phones[0];
    $("setBle").checked = !camOnly(ph.panel);
    $("pic").hidden = !ph.url;
    $("noPic").hidden = !!ph.url;
    if (ph.url) $("pic").src = ph.url;
    said("");
    position("");
    phoneLink();
    ph.source?.close();
    ph.source = null;
    watch();
    if (before) watchOther(before);
    cards();
    show();
  }
  $("addForm").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("addName").value.replace(/·/g, "-").trim();
    if (!name) return $("addName").focus();
    if (now.phones.some((p) => p.name.toLowerCase() === name.toLowerCase())) return wrong(`There is a phone “${name}” already.`);
    if (now.phones.length >= 6) return wrong("At most 6 phones on this page.");
    try {
      const ready = (await api("control-panels/templates")).find((t) => t.name === "phone-robot").panel;
      // Its Device ID: letters and digits of the name, and not one that is used already.
      const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "phone";
      const used = new Set(now.phones.map((p) => p.panel.device));
      let device = base;
      for (let k = 2; used.has(device); k++) device = `${base}-${k}`;
      const panel = await api("control-panels", { ...ready, name: `${ready.name} · ${name}`, device, description: $("addBle").checked ? "" : CAMERA_ONLY });
      const ph = phoneOf(panel);
      now.phones.push(ph);
      $("addName").value = "";
      $("addBle").checked = false;
      choose(ph);
      setup(true, "auto");
      $("setup").scrollIntoView({ block: "start" });
    } catch (err) {
      wrong(message(err));
    }
  };
  // With or without Bluetooth, for a phone that is there already.
  $("setBle").onchange = async () => {
    const ph = now.phone;
    try {
      const mine = await api("control-panels/" + encodeURIComponent(ph.panel.id));
      ph.panel = now.panel = await api("control-panels", { ...mine, description: $("setBle").checked ? "" : CAMERA_ONLY });
      document.body.classList.toggle("camOnly", camOnly(ph.panel) && now.way === "ble");
      release();
      phoneLink();
      show();
      wrong(`Saved. Now open the page on “${ph.name}” again (scan its new square).`);
    } catch (e) {
      $("setBle").checked = !camOnly(ph.panel);
      wrong(message(e));
    }
  };
  $("remove").onclick = async () => {
    const ph = now.phone;
    if (ph === now.phones[0] || !confirm(`Remove “${ph.name}” from this page? The phone itself keeps everything else.`)) return;
    now.phones = now.phones.filter((p) => p !== ph);
    choose(now.phones[0]);
    ph.source?.close();
    ph.source = null;
    setup(false);
    await api("control-panels/" + encodeURIComponent(ph.panel.id), undefined, "DELETE").catch((e) => wrong(message(e)));
  };
  // What the board gets goes by the way chosen; the rest is for the phone.
  const forBoard = (widget) => /^(go_|speed$|out)/.test(widget);
  const panelOf = (widget) => (now.way === "mqtt" && forBoard(widget) ? now.mqtt : now.panel);
  const post = (widget, input) => {
    const p = panelOf(widget);
    if (!p) return Promise.reject(Error("One moment: the page is still connecting."));
    return api(`control-panels/${encodeURIComponent(p.id)}/send`, { widget, input });
  };
  const send = (widget, input) =>
    post(widget, input).catch((e) => {
      wrong(/^No phone/.test(message(e)) ? "The phone is not connected. On the phone, open its page again and tap its one button (▶ Start)." : message(e));
      throw e;
    });
  const use = (widget, input) => send(widget, input).catch(() => {});
  // ── What comes back ──
  function watch() {
    now.source?.close();
    const es = (now.source = new EventSource(`/api/control-panels/${encodeURIComponent(now.panel.id)}/live`));
    const ph = now.phone;
    const topic = (t) => `microflow/${ph.panel.device}/${t}`;
    es.onmessage = (e) => {
      if (now.source !== es) return;
      const ev = JSON.parse(e.data);
      heard(ph, ev);
      if (ev.kind === "picture" && ev.topic === topic("cam")) {
        $("pic").src = ev.url;
        $("pic").hidden = false;
        $("noPic").hidden = true;
        now.pictures++;
        if (!now.taking) said(`${Widgets.isOn(now.state.live) ? "● Moving" : "📷 Picture of"} ${new Date(ev.time).toLocaleTimeString()}`);
      } else if (ev.kind === "value") {
        if (ev.topic === topic("status")) now.online = ev.payload === "online";
        else if (ev.topic === topic("state")) {
          const was = now.state.live;
          now.state = parse(ev.payload);
          if (Widgets.isOn(was) && !Widgets.isOn(now.state.live) && !now.taking) said("Moving pictures stopped");
        }
        else if (ev.topic === topic("ble")) now.way === "ble" && board(parse(ev.payload), ev.time);
        else if (ev.topic === topic("gps")) position(ev.payload);
        else return;
        show();
      } else if (ev.kind === "reload") setTimeout(watch, 300);
      else if (ev.kind === "deleted") {
        es.close();
        now.online = false;
        show();
        wrong(`“${ph.name}” was removed. Reload this page.`, true);
      }
    };
    es.onerror = () => {
      if (now.source !== es) return;
      now.online = ph.online = ph.greeted = false;
      card(ph);
      show();
      // Closed for good (an error page while Microflow restarts): tried again.
      if (es.readyState === EventSource.CLOSED) setTimeout(() => now.source === es && watch(), 3000);
    };
  }
  // The board over MQTT: it tells its state every second, and is gone when that stops.
  function watchMqtt() {
    now.mqttSource?.close();
    now.mqttSource = null;
    if (now.way !== "mqtt" || !now.mqtt) return;
    const es = (now.mqttSource = new EventSource(`/api/control-panels/${encodeURIComponent(now.mqtt.id)}/live`));
    es.onmessage = (e) => {
      if (now.mqttSource !== es) return;
      const ev = JSON.parse(e.data);
      if (ev.kind === "broker") now.brokerOn = ev.connected;
      else if (ev.kind === "value" && ev.topic === `microflow/${now.mqtt.device}/robot/state`) {
        // Linked (again): it gets the speed set here, and its screen then says Linked.
        if (Date.now() - now.heard > GONE) use("speed", { value: Number($("speed").value) });
        now.heard = Date.now();
        board(parse(ev.payload), ev.time);
      } else if (ev.kind === "reload") return void setTimeout(watchMqtt, 300);
      show();
    };
    es.onerror = () => {
      if (now.mqttSource !== es) return;
      now.brokerOn = false;
      show();
      if (es.readyState === EventSource.CLOSED) setTimeout(() => now.mqttSource === es && watchMqtt(), 3000);
    };
  }
  const GONE = 3500; // ms without a state: not connected
  setInterval(() => now.way === "mqtt" && show(), 1000);
  async function brokerSays() {
    if (now.way !== "mqtt") return;
    const pc = await api("broker/pc").catch(() => null);
    const here = /127\.0\.0\.1|localhost/.test(now.mqtt?.broker?.url || "");
    $("startBroker").hidden = !(here && pc && !pc.running && pc.may);
    $("brokerSays").textContent = !here
      ? `Broker: ${now.mqtt?.broker?.url || "none"} (Control panels → Robot over MQTT → Panel settings).`
      : !pc
        ? ""
        : pc.running
          ? `✓ The broker on this PC is running${pc.lan ? ` (${pc.lan})` : ""}.`
          : "✗ The broker on this PC is not running.";
  }
  async function setWay(way) {
    release();
    now.way = way;
    try {
      if (!PHONES && !SCREEN.way) localStorage.setItem(WAY, way);
    } catch {}
    now.board = {};
    now.heard = 0;
    now.asked = null;
    document.body.classList.toggle("mqtt", way === "mqtt");
    document.body.classList.toggle("camOnly", way === "ble" && camOnly(now.panel));
    $("wayBle").setAttribute("aria-pressed", String(way === "ble"));
    $("wayMqtt").setAttribute("aria-pressed", String(way === "mqtt"));
    chip("sDelay", null, "");
    phoneLink();
    show();
    if (way === "mqtt" && now.panel) {
      now.mqtt ||= await findPanel("robot-mqtt");
      if (now.way !== "mqtt") return;
      brokerSays();
    }
    watchMqtt();
  }
  function parse(text) {
    try {
      const v = JSON.parse(text);
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }
  // The pins of the two outputs and inputs: those of #79 and #80, or as the board tells (#85).
  const gpios = (b) => (Array.isArray(b.io) && b.io.length === 4 ? b.io : [13, 17, 0, 35]);
  function board(v, time) {
    if (!("go" in v) && !Array.isArray(v.out)) return;
    compare(now.board, v, time);
    now.board = v;
    now.boardTime = time;
    // How long an order takes: from the key to the board's answer.
    if (now.asked && v.go === now.asked.go) {
      chip("sDelay", null, `${Math.round(performance.now() - now.asked.at)} ms`);
      now.asked = null;
    }
  }
  // The four motor pins, in %, from the direction and speed the board reports: the same
  // sums as motors() and drive() in examples #79 and #80. In the order of the page.
  const PINS = ["Left forward (GPIO 25)", "Right forward (GPIO 27)", "Left back (GPIO 26)", "Right back (GPIO 33)"];
  function motorPins(b) {
    const v = b.speed || 0, half = Math.trunc(v / 2);
    const [left, right] = { f: [v, v], b: [-v, -v], l: [-v, v], r: [v, -v], fl: [half, v], fr: [v, half], bl: [-half, -v], br: [-v, -half] }[b.go] || [0, 0];
    return [left, right, -left, -right].map((x) => Math.max(0, x));
  }
  // The list of changes, newest first.
  const PAST = 300;
  function past(text, time = Date.now()) {
    const li = document.createElement("li"), at = document.createElement("time");
    at.textContent = new Date(time).toLocaleTimeString();
    li.append(at, text);
    const list = $("pastList");
    list.querySelector(".none")?.remove();
    const y = list.scrollTop;
    list.prepend(li);
    if (y > 0) list.scrollTop = y + li.offsetHeight; // looking back: what you read stays put
    while (list.children.length > PAST) list.lastChild.remove();
  }
  $("clearPast").onclick = () => $("pastList").replaceChildren();
  function compare(a, b, time) {
    const [o1, o2, i1, i2] = gpios(b);
    const names = [["out", [`Output 1 (GPIO ${o1})`, `Output 2 (GPIO ${o2})`]], ["in", [`${b.io ? "Input" : "Button"} 1 (GPIO ${i1})`, `${b.io ? "Input" : "Button"} 2 (GPIO ${i2})`]]];
    for (const [k, list] of names)
      list.forEach((name, i) => {
        if (b[k]?.[i] !== undefined && a[k]?.[i] !== b[k][i] && (a[k] || Widgets.isOn(b[k][i]))) past(`${name}: ${onOff(b[k][i])}`, time);
      });
    if (b.go && (a.go || b.go !== "stop") && (a.go !== b.go || a.speed !== b.speed)) {
      const on = motorPins(b).map((x, i) => x && `${PINS[i]} ${x} %`).filter(Boolean);
      past(b.go === "stop" ? "Stopped: all four motor pins off" + (b.stops > a.stops ? ", by itself (no order for half a second)" : "") : `${DIRECTIONS[b.go]}: ${on.join(", ")}`, time);
    }
  }
  function position(payload) {
    const w = now.panel.widgets.find((x) => x.type === "map");
    $("map").innerHTML = Widgets.draw(PHONES ? { ...w, label: "Where this phone is" } : w, { value: payload });
  }
  const onOff = (v) => (v === undefined ? "–" : Widgets.isOn(v) ? "ON" : "OFF");
  function show() {
    const s = now.state, b = now.board;
    now.linked = now.way === "mqtt" ? now.brokerOn && Date.now() - now.heard < GONE : now.online && s.ble === 1;
    $("noPic").textContent = now.online ? "Press “Moving pictures” to see what the phone sees" : "No picture yet: the phone is not connected";
    chip("sPhone", now.online, now.online ? "Phone connected" : "Phone not connected");
    chip("sBoard", now.linked, now.linked ? "ESP32 connected" : elsewhere() ? `ESP32 is on “${elsewhere().name}”` : "ESP32 not connected");
    chip("sBattery", null, now.online && Number.isFinite(s.battery) ? `Battery ${s.battery} %` : "");
    if (!now.linked) chip("sDelay", null, "");
    for (const [id, on] of [["torch", s.torch], ["front", s.front], ["live", s.live]]) $(id).setAttribute("aria-pressed", String(now.online && Widgets.isOn(on)));
    const pace = now.way === "mqtt" ? (now.linked ? b.set : undefined) : s.speed;
    $("live").textContent = now.online && Widgets.isOn(s.live) ? "■ Stop moving pictures" : "Moving pictures";
    if (Number.isFinite(pace) && document.activeElement !== $("speed")) speedShown(pace);
    ["out1", "out2", "in1", "in2"].forEach((id, i) => ($(id).querySelector("small").textContent = `GPIO ${gpios(b)[i]}`));
    for (const i of [1, 2]) $("in" + i).querySelector("span").firstChild.data = `${b.io ? "Input" : "Button"} ${i} `;
    for (const i of [1, 2]) {
      const out = now.linked ? b.out?.[i - 1] : undefined, input = now.linked ? b.in?.[i - 1] : undefined;
      $("out" + i).setAttribute("aria-pressed", String(Widgets.isOn(out)));
      $("out" + i).lastElementChild.textContent = onOff(out);
      $("in" + i).classList.toggle("on", Widgets.isOn(input));
      $("in" + i).lastElementChild.textContent = onOff(input);
    }
    $("volts").lastElementChild.textContent = now.linked && Number.isFinite(b.volts) ? `about ${b.volts.toFixed(1)} V` : "–";
    $("stops").lastElementChild.textContent = now.linked && Number.isFinite(b.stops) ? `${b.stops} ×` : "–";
    motorPins(b).forEach((x, i) => {
      const box = $("motors").children[i];
      box.classList.toggle("on", now.linked && x > 0);
      box.lastElementChild.textContent = !now.linked ? "–" : x ? `${x} %, ${((x / 100) * 3.3).toFixed(1)} V` : "OFF";
    });
    if (now.wasLinked !== undefined && now.wasLinked !== now.linked) past(now.linked ? "ESP32 connected" : "ESP32 lost");
    now.wasLinked = now.linked;
    $("doing").textContent = !now.linked ? "–" : (DIRECTIONS[b.go] || "–") + (b.go && b.go !== "stop" ? ` ${b.speed} %` : "");
    $("step2").classList.toggle("done", now.online);
    $("step3").classList.toggle("done", now.linked);
    $("step1").classList.toggle("done", now.linked);
    if (now.opened === "auto" && (now.linked || (now.online && document.body.classList.contains("camOnly")) || (PHONES && now.online))) setup(false);
  }
  // ── Driving ──
  let held = null; // the direction now
  let turning = false; // the loop below runs
  // Why nothing can be driven now, or "".
  const elsewhere = () => now.way === "ble" && now.phones.find((p) => p !== now.phone && p.online && p.state.ble === 1);
  const NO_BOARD = () =>
    now.linked
      ? ""
      : elsewhere()
        ? `Not sent: the ESP32 is connected to “${elsewhere().name}”. It takes one phone at a time: on that phone tap Disconnect, then on this one ᛒ Connect…. Or choose the card “${elsewhere().name}”.`
      : now.way === "mqtt"
        ? "Not sent: the ESP32 is not connected by WiFi · MQTT. It needs example #80; for #79 choose Bluetooth, by the phone."
        : !now.online
          ? "Not sent: the phone is not connected. On the phone, open its page and tap its one button (▶ Start)."
          : "Not sent: the ESP32 is not connected. On the phone, tap ᛒ Connect… and choose MF robot (or MF door).";
  // Under the buttons, where you look while driving.
  let tellTimer;
  function tell(text, bad = false) {
    clearTimeout(tellTimer);
    $("tell").textContent = text;
    $("tell").className = bad ? "bad" : "";
    $("tell").hidden = !text;
    if (text) tellTimer = setTimeout(() => ($("tell").hidden = true), 7000);
  }
  function refuse(where, why) {
    tell(why, true);
    const b = $("pad").querySelector(`[data-go="${where}"]`);
    b.classList.add("no");
    setTimeout(() => b.classList.remove("no"), 700);
  }
  let since = 0; // when the first direction was pressed
  async function go(where) {
    if (PHONES || where === held || document.body.classList.contains("camOnly")) return;
    if (where && !now.linked) {
      release();
      return refuse(where, NO_BOARD());
    }
    if (!held) since = performance.now();
    tell("");
    held = where;
    for (const b of $("pad").children) b.classList.toggle("on", b.dataset.go === where);
    if (where) now.asked = { go: where, at: performance.now() };
    if (turning) return wake(); // (the loop goes on with the new one)
    turning = true;
    // One order at a time; after the last, "stop", twice (a lost one costs nothing: the
    // board stops by itself).
    while (held) {
      // Kept going without a hand on it: a lost link ends it, so it never starts by itself
      // when the link comes back.
      if ($("keep").checked && !now.linked) {
        tell(NO_BOARD(), true);
        break;
      }
      const from = performance.now(), what = held;
      try {
        await post("go_" + what, { down: true });
      } catch (e) {
        refuse(what, "Not sent: " + message(e));
        break;
      }
      const rest = AGAIN - (performance.now() - from);
      if (held === what && rest > 0) await new Promise((r) => (setTimeout(r, rest), (wake = r)));
    }
    if (held) { // it failed: nothing is held any more
      held = null;
      for (const b of $("pad").children) b.classList.remove("on");
    }
    turning = false;
    stop();
  }
  let wake = () => {};
  const stop = () => post("go_stop", { down: true }).catch(() => {});
  // STOP pressed (or space): it lights up, and says so when the order could not go out.
  let lit;
  function stopNow() {
    release();
    const b = $("pad").querySelector(".stop");
    b.classList.add("on");
    clearTimeout(lit);
    lit = setTimeout(() => b.classList.remove("on"), 400);
    post("go_stop", { down: true }).catch((e) => tell(NO_BOARD() || "STOP was not sent: " + message(e), true));
  }
  function release() {
    keys.length = 0;
    if (!held) return;
    if ($("keep").checked) tell("");
    else if (performance.now() - since < 350) tell("Keep the button held down: it drives for as long as you hold it.");
    held = null;
    now.asked = null;
    for (const b of $("pad").children) b.classList.remove("on");
    wake();
  }
  for (const b of $("pad").children) {
    const where = b.dataset.go;
    b.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      if (where === "stop") return stopNow();
      if ($("keep").checked) {
        if (held === where) return release();
        go(where);
        if (held) tell("Keeps going. Press it again, or STOP.");
        return;
      }
      b.setPointerCapture(e.pointerId);
      go(where);
    };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = () => where !== "stop" && !$("keep").checked && release();
    b.oncontextmenu = (e) => e.preventDefault();
  }
  // The arrow keys (or W A S D), two together for a curve; space: stop.
  const KEYS = { ArrowUp: "f", KeyW: "f", ArrowDown: "b", KeyS: "b", ArrowLeft: "l", KeyA: "l", ArrowRight: "r", KeyD: "r" };
  const keys = [];
  const wanted = () => {
    const ahead = keys.findLast((k) => k === "f" || k === "b") || "", side = keys.findLast((k) => k === "l" || k === "r") || "";
    return ahead + side;
  };
  addEventListener("keydown", (e) => {
    if (PHONES || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    // Typing a phone's name: letters, arrows and space belong to the text.
    if (e.target.matches?.("textarea, select, input:not([type=range], [type=checkbox])")) return;
    if (e.code === "Space") {
      if (!held && e.target.closest?.("button, a, input[type=checkbox]")) return; // (space presses that button)
      e.preventDefault();
      return e.repeat ? undefined : stopNow();
    }
    const k = KEYS[e.code];
    if (!k || (e.target === $("speed") && e.code.startsWith("Arrow"))) return;
    e.preventDefault();
    if (e.repeat || keys.includes(k)) return;
    keys.push(k);
    go(wanted());
  });
  addEventListener("keyup", (e) => {
    const i = keys.indexOf(KEYS[e.code]);
    if (i < 0) return;
    keys.splice(i, 1);
    if (keys.length) go(wanted());
    else release();
  });
  $("keep").checked = false; // off each time the page opens
  $("keep").onchange = () => ($("keep").blur(), release());
  addEventListener("blur", release);
  document.addEventListener("visibilitychange", () => document.hidden && release());
  // ── The other buttons ──
  const speedShown = (v) => (($("speed").value = v), ($("pct").textContent = `${$("speed").value} %`));
  $("speed").oninput = () => ($("pct").textContent = `${$("speed").value} %`);
  $("speed").onchange = () => {
    use("speed", { value: Number($("speed").value) });
    $("speed").blur(); // the arrow keys drive again
  };
  // A single picture ends the moving ones, and stays on the screen. It is asked again until
  // it is here: the phone may still be sending the last moving one.
  const NO_PHONE = "The phone is not connected. On the phone, open its page again and tap its one button (▶ Start).";
  const moving = () => now.online && Widgets.isOn(now.state.live);
  $("snap").onclick = async () => {
    if (now.taking) return;
    if (!now.online) return wrong(NO_PHONE);
    now.taking = true;
    now.phone.live = false;
    said("Taking a picture…");
    try {
      if (moving()) await send("live", { on: false });
      for (let k = 0; k < 5 && now.online; k++) {
        for (let i = 0; i < 20 && moving(); i++) await new Promise((r) => setTimeout(r, 100));
        const had = now.pictures;
        await send("cam", {});
        for (let i = 0; i < 30 && now.pictures === had; i++) await new Promise((r) => setTimeout(r, 100));
        if (now.pictures > had && !moving()) return said(`📷 Picture of ${new Date().toLocaleTimeString()}`);
      }
      said("");
      wrong(NO_PHONE);
    } catch {
      said("");
    } finally {
      now.taking = false;
    }
  };
  $("torch").onclick = () => use("torch", { on: !Widgets.isOn(now.state.torch) });
  $("front").onclick = () => use(Widgets.isOn(now.state.front) ? "cam_back" : "cam_front", { down: true });
  $("live").onclick = () => {
    if (now.taking) return;
    if (!now.online) return wrong(NO_PHONE);
    now.phone.live = !moving();
    use("live", { on: now.phone.live });
  };
  // Also of the phones that are small now: their moving pictures go on in their cards.
  setInterval(() => {
    if (!document.hidden) for (const ph of now.phones) if (ph.live && ph.online) order(ph, "live", { on: true }).catch(() => {});
  }, LIVE_AGAIN);
  for (const i of [1, 2]) $("out" + i).onclick = () => (now.linked ? use("out" + i, { on: !Widgets.isOn(now.board.out?.[i - 1]) }) : wrong(NO_BOARD()));
  $("buzz").onclick = () => use("buzz", { down: true });
  $("hello").onclick = () => use("hello", { down: true });
  // ── The steps ──
  function setup(open, how = "button") {
    // (A remote, and the screens without a phone to connect, have no steps to show.)
    if (how === "auto" && (REMOTE || ["garage", "direct", "more"].includes(SCREEN.page))) return;
    $("setup").hidden = !open;
    now.opened = open && how;
  }
  // (Always opens: the steps may be open already, above what is on the screen.)
  $("connect").onclick = () => {
    setup(true);
    $("setup").scrollIntoView({ block: "start" });
  };
  $("wayBle").onclick = () => setWay("ble");
  $("wayMqtt").onclick = () => setWay("mqtt").then(() => now.linked || setup(true, "auto"), (e) => wrong(message(e)));
  $("startBroker").onclick = async () => {
    try {
      await api("broker/pc", { on: true });
    } catch (e) {
      wrong(message(e));
    }
    brokerSays();
  };
  $("close").onclick = () => setup(false);
  // The link for the phone, and its QR code. Over WiFi · MQTT the phone leaves Bluetooth out.
  function phoneLink() {
    if (!now.panel) return;
    const link = `${location.origin}/phone/?panel=${encodeURIComponent(now.panel.id)}${now.way === "mqtt" || camOnly(now.panel) ? "&ble=0" : ""}`;
    $("phoneLink").href = $("phoneLink").textContent = link;
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    $("qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  async function start() {
    for (const h of document.querySelectorAll(".host")) h.textContent = location.host;
    setWay(now.way);
    try {
      await findPhones();
    } catch (e) {
      if (e.status === 403) {
        $("wrong").innerHTML = `This page needs your account, once on each phone or PC. <a href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">Log in</a>`;
        $("wrong").hidden = false;
        $("qr").innerHTML = `<a href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">Log in</a> first: the square for the phone then shows here.`;
      } else {
        wrong(message(e), true);
        $("qr").textContent = "No square for the phone yet: " + message(e);
      }
      if (!REMOTE && !["garage", "direct", "more"].includes(SCREEN.page)) setup(true);
      return;
    }
    let last = "";
    try {
      last = localStorage.getItem(PHONE) || "";
    } catch {}
    choose(now.phones.find((p) => p.panel.id === last) || now.phones[0]);
    for (const ph of now.phones) watchOther(ph);
    // The phone's camera and Bluetooth work on https only.
    if (location.protocol !== "https:" && !REMOTE && !["direct", "more"].includes(SCREEN.page)) wrong("The phone needs this page's https address: open this page at your web address (https://…), then scan the square there.", true);
    if (now.way === "mqtt") await setWay("mqtt").catch((e) => wrong(message(e)));
    setTimeout(() => now.linked || (PHONES && now.online) || (now.online && document.body.classList.contains("camOnly")) || setup(true, "auto"), 1500);
  }
  if (SCREEN.page !== "direct") start(); // (Direct needs no account and no server)
})();
