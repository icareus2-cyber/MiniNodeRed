// Microflow phone panel: switches, toggle buttons or push buttons (1–10) that control a
// Microflow board over an MQTT broker (rules and messages in panelcore.js).
(() => {
  const P = window.PanelCore;
  const $ = (id) => document.getElementById(id);
  const CONFIG = "mfPanel.config";
  const PIN = "mfPanel.pin"; // SHA-256 of the setup PIN, hex
  const ANSWER_MS = 4000; // a switch waits this long for the board to confirm

  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(CONFIG) || "null");
    } catch {
      return null;
    }
  };
  let cfg = P.normalize(load() || {});
  // This phone's own code (not in the settings or any link): the board pairs the
  // access key with it the first time, and then answers only this phone.
  const CODE = (() => {
    let c = localStorage.getItem("mfPhoneCode") || "";
    if (!P.PHONE_CODE.test(c)) localStorage.setItem("mfPhoneCode", (c = P.newPhoneCode()));
    return c;
  })();
  let client = null;
  let brokerUp = false;
  let boardOnline = null; // true / false / null (not known)
  let confirmed = []; // the board's state, as it reported it
  let wanted = []; // what the phone asked for, until the board answers
  let waits = []; // timers per control

  function toast(text, ms = 3500) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (t.hidden = true), ms);
  }
  async function sha256(text) {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // ── Status line ──
  function showStatus(text) {
    $("brokerDot").className = "dot" + (brokerUp ? " on" : text ? " bad" : "");
    // One line: "● Broker · ● board-1 online" (the whole text on tap-and-hold).
    $("brokerText").textContent = brokerUp ? "Broker" : text || "Not connected";
    $("chipDot").className = "dot" + (boardOnline ? " on" : boardOnline === false ? " bad" : "");
    $("chipText").textContent =
      boardOnline === null ? `${cfg.device || "Board"}: waiting` : `${cfg.device} ${boardOnline ? "online" : "offline"}`;
    $("status").title = `${brokerUp ? "Broker connected" : text || "Broker not connected"} · Board ${cfg.device || "?"}: ${
      boardOnline === null ? "not heard yet" : boardOnline ? "online" : "offline"
    }`;
  }

  // ── Controls ──
  function render() {
    document.title = $("title").textContent = cfg.title;
    const box = $("controls");
    box.className = "controls " + cfg.style;
    box.replaceChildren();
    cfg.names.forEach((name, i) => {
      const n = i + 1;
      if (cfg.style === "switch") {
        const row = el("div", "row");
        const s = el("button", "slider");
        s.setAttribute("role", "switch");
        s.setAttribute("aria-label", name);
        s.onclick = () => flip(i);
        row.append(el("span", "", name), s);
        box.append(row);
      } else {
        const b = el("button", "tile");
        b.append(el("span", "", name), el("span", "state", ""));
        if (cfg.style === "toggle") b.onclick = () => flip(i);
        else {
          // Push: pressed while held (1), released when let go (0).
          const down = (e) => {
            e.preventDefault();
            if (b.classList.contains("held")) return;
            b.classList.add("held");
            press(i, true);
          };
          const up = () => {
            if (!b.classList.contains("held")) return;
            b.classList.remove("held");
            press(i, false);
          };
          b.addEventListener("pointerdown", down);
          for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, up);
          b.addEventListener("contextmenu", (e) => e.preventDefault());
        }
        box.append(b);
      }
    });
    paint();
  }
  // Shows each control: what the phone asked for while waiting, else the board's state.
  function paint() {
    [...$("controls").children].forEach((c, i) => {
      const waiting = wanted[i] !== undefined;
      const on = waiting ? wanted[i] : !!confirmed[i];
      const known = waiting || confirmed[i] !== undefined;
      if (cfg.style === "switch") {
        const s = c.querySelector(".slider");
        s.setAttribute("aria-checked", String(on));
        s.classList.toggle("pending", waiting);
      } else {
        c.classList.toggle("on", on);
        c.classList.toggle("pending", waiting);
        c.querySelector(".state").textContent = !known ? "–" : waiting ? "…" : on ? "ON" : "OFF";
      }
    });
  }
  function send(json) {
    if (!client || !brokerUp) {
      toast("Not connected to the broker.");
      return false;
    }
    client.publish(P.topics(cfg).in, json);
    return true;
  }
  function waitFor(i) {
    clearTimeout(waits[i]);
    waits[i] = setTimeout(() => {
      if (wanted[i] === undefined) return;
      wanted[i] = undefined;
      paint();
      toast(
        boardOnline === false
          ? `Board ${cfg.device} is offline.`
          : `Board ${cfg.device} did not answer.${cfg.key ? " Its QR code may be paired with another phone, or removed: ask the owner (phone unpair N in Microflow's terminal, or a new QR code)." : " This phone has no access key: scan the board's QR code in Microflow."}`,
      );
    }, ANSWER_MS);
  }
  function flip(i) {
    const on = !(wanted[i] !== undefined ? wanted[i] : confirmed[i]);
    if (!send(P.switchMessage(i + 1, on, cfg.key, CODE))) return;
    wanted[i] = on;
    paint();
    waitFor(i);
  }
  function press(i, pressed) {
    if (!send(P.pushMessage(i + 1, pressed, cfg.key, CODE))) return;
    wanted[i] = pressed;
    paint();
    waitFor(i);
  }
  // The board's report: its state (clears what it confirms) and an optional text.
  function fromBoard(payload) {
    const s = P.parseState(payload);
    if (s.on) {
      confirmed = s.on;
      s.on.forEach((on, i) => {
        if (wanted[i] === on) {
          wanted[i] = undefined;
          clearTimeout(waits[i]);
        }
      });
      paint();
    }
    $("boardText").hidden = !s.text;
    $("boardText").textContent = s.text;
    // A board with a camera reports the 📷 requests it heard: 📷 shows. The text says
    // only what this phone received ("Picture of …"), never a count of pictures.
    if (s.shots !== null) {
      $("camera").hidden = false;
      // A higher count after 📷: the board got the request.
      if (snapAsked !== null && s.shots > snapAsked) snapHeard();
      shotsNow = s.shots;
      // More "no picture" during a 📷: the camera gave none (or no memory to send it).
      if (snapping && noPicsNow !== null && s.nopic > noPicsNow) {
        snapDone("No picture: the board's camera did not take one. Tap 📷 again.");
        toast(`Board ${cfg.device}: the camera did not take a picture.`);
      }
      noPicsNow = s.nopic;
      if (!snapping && !$("shots").textContent) $("shots").textContent = "Tap 📷 to take a picture";
    }
  }

  // ── 📷 Camera ──
  // The board takes the picture and sends it as a JPEG on the pic topic (not kept by
  // the broker). No picture within SNAP_MS: refused (the key is paired with another
  // phone) or the board is busy or offline.
  // 📷 stays off from the tap until the picture has arrived (or failed): while its parts
  // come in (also a picture another phone asked for), each part gives PART_MS more.
  // The board confirms a 📷 within a second (its state, with one more picture): without
  // that within ASK_MS, the request was lost (a phone's connection can die unnoticed
  // while the app was in the background), so the app reconnects at once.
  const SNAP_MS = 20000;
  const PART_MS = 10000;
  const ASK_MS = 6000;
  let snapping = null; // the timer while a picture is on its way
  let snapAsked = null; // the picture count when 📷 was tapped, until the board confirms
  let shotsNow = null; // the board's latest count of 📷 requests heard
  let noPicsNow = null; // of those, how many gave no picture (the board's count)
  let askTimer = null;
  function snapHeard() {
    snapAsked = null;
    clearTimeout(askTimer);
  }
  function snapDone(text) {
    clearTimeout(snapping);
    snapping = null;
    snapHeard();
    $("snap").disabled = false;
    if (text) $("shots").textContent = text;
  }
  function snapWait(ms, onTimeout) {
    clearTimeout(snapping);
    $("snap").disabled = true;
    snapping = setTimeout(onTimeout, ms);
  }
  $("snap").onclick = () => {
    if (snapping || !send(P.snapMessage(cfg.key, CODE))) return;
    $("shots").textContent = "Taking a picture…";
    if (shotsNow !== null) {
      snapAsked = shotsNow;
      askTimer = setTimeout(() => {
        if (snapAsked === null) return;
        snapDone("No answer from the board: reconnecting, then tap 📷 again");
        toast(`Board ${cfg.device} did not answer the 📷: the app reconnects. Tap 📷 again in a moment.`);
        connect(true);
      }, ASK_MS);
    }
    snapWait(SNAP_MS, () => {
      snapDone("No picture");
      toast(
        boardOnline === false
          ? `Board ${cfg.device} is offline.`
          : `No picture from board ${cfg.device}.${cfg.key ? " Its QR code may be paired with another phone: ask the owner (phone unpair N in Microflow's terminal)." : " This phone has no access key: scan the board's QR code in Microflow."}`,
      );
    });
  };
  const picture = P.pictureParts();
  function fromCamera(payload) {
    const { jpg, got, parts } = picture(payload);
    if (!jpg) {
      if (parts > 1) {
        $("shots").textContent = `Receiving the picture… ${Math.round((100 * got) / parts)}%`;
        snapWait(PART_MS, () => {
          snapDone("The picture did not arrive completely");
          toast(`The picture from board ${cfg.device} stopped arriving: take it again.`);
        });
      }
      return;
    }
    const url = P.pictureUrl(jpg);
    if (!url) return;
    $("pic").src = url;
    $("pic").hidden = false;
    $("camera").hidden = false;
    snapDone(`Picture of ${new Date().toLocaleTimeString()}`);
  }

  // ── Broker ──
  // again: the same board once more (a lost connection): the picture stays on screen.
  function connect(again = false) {
    if (client) client.end(true);
    client = null;
    brokerUp = false;
    boardOnline = null;
    snapDone(); // a picture on its way from the last connection does not come
    if (!again) {
      $("camera").hidden = true; // until this board says it has one
      $("pic").hidden = true;
      $("shots").textContent = "";
      shotsNow = null;
      noPicsNow = null;
    }
    const missing = P.problems(cfg);
    if (missing.length) {
      showStatus("Setup needed");
      return;
    }
    if (location.protocol === "https:" && P.brokerUrl(cfg).startsWith("ws:")) {
      showStatus("This https page needs a wss:// broker URL");
      return;
    }
    showStatus("Connecting…");
    const t = P.topics(cfg);
    client = mqtt.connect(P.brokerUrl(cfg), {
      username: cfg.user || undefined,
      password: cfg.pass || undefined,
      clientId: "mfpanel-" + Math.random().toString(16).slice(2, 10),
      reconnectPeriod: 3000,
      connectTimeout: 10000,
      keepalive: 20, // a dead connection shows within about 30 s (default 60 s)
      clean: true,
    });
    client.on("connect", () => {
      brokerUp = true;
      showStatus();
      client.subscribe([t.out, t.status, t.pic]);
      client.publish(t.in, P.getMessage(cfg.key, CODE)); // the board answers with its state
    });
    client.on("reconnect", () => showStatus("Reconnecting…"));
    client.on("offline", () => {
      brokerUp = false;
      showStatus("Offline");
    });
    client.on("error", (e) => {
      brokerUp = false;
      showStatus(/not authori[sz]ed|bad user/i.test(e.message) ? "The broker refused the username or password" : e.message);
    });
    client.on("message", (topic, payload) => {
      if (topic === t.status) {
        boardOnline = String(payload) === "online";
        showStatus();
        if (boardOnline) client.publish(t.in, P.getMessage(cfg.key, CODE));
      } else if (topic === t.out) fromBoard(payload);
      else if (topic === t.pic) fromCamera(payload);
    });
  }

  // Back on screen after HIDDEN_MS or more: a fresh connection, as the phone may have
  // closed the old one while the app was in the background (without telling it).
  const HIDDEN_MS = 10000;
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (client && hiddenAt && Date.now() - hiddenAt >= HIDDEN_MS) connect(true);
  });

  // ── Setup ──
  let draft = null; // the settings being edited
  function miniPreview(style) {
    const m = el("span", "mini " + style);
    for (let i = 0; i < (style === "switch" ? 2 : 4); i++) m.append(el("i", i % 3 === 0 ? "on" : ""));
    return m;
  }
  function fillSetup() {
    const c = draft;
    $("fTitle").value = c.title;
    $("fStyles").replaceChildren(
      ...Object.entries(P.STYLES).map(([id, label]) => {
        const b = el("button");
        b.type = "button";
        b.setAttribute("aria-pressed", String(c.style === id));
        b.append(miniPreview(id), el("span", "", label));
        b.onclick = () => {
          readSetup();
          draft.style = id;
          fillSetup();
        };
        return b;
      }),
    );
    $("fCount").value = c.count;
    $("fNames").replaceChildren(
      ...c.names.map((name, i) => {
        const l = el("label", "", `${i + 1}`);
        const input = el("input");
        input.value = name;
        input.maxLength = 20;
        input.dataset.i = i;
        l.append(input);
        return l;
      }),
    );
    $("fBroker").replaceChildren(
      ...Object.entries(P.BROKERS).map(([id, b]) => {
        const o = el("option", "", b.label);
        o.value = id;
        return o;
      }),
    );
    $("fBroker").value = c.broker;
    $("fHost").value = c.host;
    $("fUrl").value = c.url;
    $("fUser").value = c.user;
    $("fPass").value = c.pass;
    $("fKey").value = c.key;
    $("fDevice").value = c.device;
    $("fPanel").value = c.panel;
    brokerFields();
  }
  function readSetup() {
    const names = [...$("fNames").querySelectorAll("input")].map((i) => i.value);
    draft = P.normalize({
      ...draft,
      title: $("fTitle").value,
      count: $("fCount").value,
      names,
      broker: $("fBroker").value,
      host: $("fHost").value,
      url: $("fUrl").value,
      user: $("fUser").value,
      pass: $("fPass").value,
      key: $("fKey").value,
      device: $("fDevice").value,
      panel: $("fPanel").value,
    });
    return draft;
  }
  function brokerFields() {
    const b = P.BROKERS[$("fBroker").value];
    $("hostRow").hidden = !b.needsHost;
    $("urlRow").hidden = !b.custom;
    const hive = $("fBroker").value === "hivemq";
    $("hostQ").hidden = hive; // (its help is EMQX's)
    if (hive) $("hostHelp").hidden = true;
    $("brokerHint").textContent = hive
      ? "HiveMQ ends its free Serverless plan on 31 December 2026: move to EMQX Cloud Serverless. The board needs the new broker too (upload it again from Microflow)."
      : b.needsHost
        ? "Create a free Serverless deployment at cloud.emqx.com, then a username and password under Access Control → Authentication."
        : b.custom
          ? "The phone needs the broker's WebSocket address (wss://…)."
          : "A public broker: anyone who knows the Device ID can switch your board. Use it for tests.";
    const c = readSetupQuiet();
    const chip = P.chipBroker(c);
    const box = $("chipBox");
    box.replaceChildren();
    const line = (label, value) => {
      const p = el("div");
      p.append(`${label}: `, el("code", "", value));
      box.append(p);
    };
    box.append(el("div", "", "In Microflow (Device panel) for the board:"));
    if (chip) {
      line("Firmware broker host", chip.host || "(cluster address)");
      line("Firmware broker port", String(chip.port));
    } else box.append(el("div", "", "Firmware broker host / port: the broker's MQTT address (port 8883 for TLS)."));
    if (b.needsHost) line("Username / Password", "the same as here");
    line("Device ID", c.device || "(as above)");
    line("PWA node id", c.panel);
  }
  // The settings as typed, without moving the draft (for hints while typing).
  function readSetupQuiet() {
    const keep = draft;
    const c = readSetup();
    draft = keep;
    return c;
  }
  function openSetup() {
    draft = P.normalize(cfg);
    fillSetup();
    $("fPin").value = "";
    $("fPinOff").checked = !localStorage.getItem(PIN);
    $("problems").hidden = true;
    $("panel").hidden = true;
    $("status").hidden = true;
    $("setup").hidden = false;
    window.scrollTo(0, 0);
  }
  function closeSetup() {
    $("setup").hidden = true;
    $("panel").hidden = false;
    $("status").hidden = false;
  }
  async function askPin() {
    const hash = localStorage.getItem(PIN);
    if (!hash) return true;
    const d = $("pinDialog");
    $("pinInput").value = "";
    $("pinWrong").hidden = true;
    d.showModal();
    for (;;) {
      const answer = await new Promise((ok) => d.addEventListener("close", () => ok(d.returnValue), { once: true }));
      if (answer !== "ok") return false;
      if ((await sha256($("pinInput").value)) === hash) return true;
      $("pinWrong").hidden = false;
      $("pinInput").value = "";
      d.showModal();
    }
  }
  $("openSetup").onclick = async () => {
    if (await askPin()) openSetup();
  };
  $("cancelSetup").onclick = () => {
    if (P.problems(cfg).length) return toast("The panel needs these settings before it can connect.");
    closeSetup();
  };
  $("countMinus").onclick = () => {
    readSetup();
    draft = P.normalize({ ...draft, count: draft.count - 1 });
    fillSetup();
  };
  $("countPlus").onclick = () => {
    readSetup();
    draft = P.normalize({ ...draft, count: draft.count + 1 });
    fillSetup();
  };
  $("fCount").onchange = () => {
    readSetup();
    fillSetup();
  };
  // ? after Cluster address: where to find it (the label would focus the field instead).
  const flipHelp = (e) => {
    e.preventDefault();
    $("hostHelp").hidden = !$("hostHelp").hidden;
    $("hostQ").setAttribute("aria-expanded", String(!$("hostHelp").hidden));
  };
  $("hostQ").onclick = flipHelp;
  $("hostQ").onkeydown = (e) => (e.key === "Enter" || e.key === " ") && flipHelp(e);
  $("fBroker").onchange = brokerFields;
  for (const id of ["fHost", "fDevice", "fPanel"]) $(id).oninput = brokerFields;
  $("setupForm").onsubmit = async (e) => {
    e.preventDefault();
    const c = readSetup();
    const missing = P.problems(c);
    $("problems").hidden = !missing.length;
    $("problems").textContent = missing.join(" ");
    if (missing.length) return;
    if ($("fPinOff").checked) localStorage.removeItem(PIN);
    else if ($("fPin").value) localStorage.setItem(PIN, await sha256($("fPin").value));
    localStorage.setItem(CONFIG, JSON.stringify(c));
    cfg = c;
    confirmed = [];
    wanted = [];
    closeSetup();
    render();
    connect();
    toast("Saved on this phone.");
  };
  $("copyLink").onclick = async () => {
    const link = P.setupLink(readSetup(), location.href);
    try {
      await navigator.clipboard.writeText(link);
      toast("Setup link copied: it opens this panel on another phone, without the password and the access key (scan the QR code in Microflow for those).");
    } catch {
      prompt("Copy this link:", link);
    }
  };

  // ── Start ──
  const fromLink = P.parseSetupLink(location.hash);
  if (fromLink) {
    history.replaceState(null, "", location.pathname + location.search);
    // Microflow's QR code brings the password and the access key; a link copied
    // from a phone keeps the ones this phone has.
    cfg = P.normalize({ ...fromLink, pass: fromLink.pass || cfg.pass, key: fromLink.key || cfg.key });
    localStorage.setItem(CONFIG, JSON.stringify(cfg));
  }
  render();
  showStatus();
  if (P.problems(cfg).length) openSetup();
  else connect();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
