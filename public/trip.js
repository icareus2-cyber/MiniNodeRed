// A phone in a road trip (server: lib/trips.js): the map with everybody, pictures, voice
// messages and the live call (tripcall.js).
/* global L, TripCall, TripNotes */
(() => {
  const $ = (id) => document.getElementById(id);
  const TRIP = decodeURIComponent(location.pathname.split("/").pop()), base = "/api/trip/" + encodeURIComponent(TRIP);
  const PAGE = Math.random().toString(36).slice(2);
  const S = { me: 0, tour: false, lead: false, mine: null, people: new Map(), photos: [], picked: 0, sharing: false, cam: null, wanted: false, started: false, over: false };
  const make = (tag, cls, ...inside) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...inside);
    return e;
  };
  // A small thing kept in this browser for this trip.
  const memoryOf = (what) => ({
    get() {
      try {
        return localStorage.getItem(`mf.trip.${TRIP}.${what}`);
      } catch {}
    },
    set(v) {
      try {
        localStorage.setItem(`mf.trip.${TRIP}.${what}`, v);
      } catch {}
    },
  });
  let toastTimer;
  function toast(text, ms = 4500) {
    $("toast").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("toast").hidden = true), ms);
  }
  const line = (text = "") => (($("line").textContent = text), ($("line").hidden = !text));
  async function ask(path, body, { type = "application/json", method } = {}) {
    const res = await fetch(base + path, { method: method || (body === undefined ? "GET" : "POST"), headers: body === undefined ? {} : { "Content-Type": type }, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(Error(data.error || "The server did not answer. 伺服器沒有回應"), { status: res.status });
    return data;
  }
  const tried = (fn) => async (...a) => {
    try {
      await fn(...a);
    } catch (e) {
      toast(e.message || String(e));
    }
  };

  // ── Map ──
  const map = L.map("map", { zoomControl: false }).setView([39, -96], 4);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const marks = new Map(), ways = new Map(), pins = new Map();
  let fitted = false;
  const initial = (name) => [...name][0]?.toUpperCase() || "?";
  // Where this phone is, for its own map, also when it is not shared.
  const placeOf = (p) => p.at || (p.id === S.me ? S.mine : null);
  function mark(p) {
    const place = placeOf(p);
    if (!place) {
      marks.get(p.id)?.remove();
      marks.delete(p.id);
      return;
    }
    const at = [place.lat, place.lon], old = Date.now() - place.time > 120_000 || !p.here, picked = S.picked === p.id, faded = !!S.picked && !picked && p.id !== S.me, look = p.name + p.color + old + picked + faded, flag = S.tour && p.lead;
    let m = marks.get(p.id);
    if (!m) {
      m = L.marker(at, { zIndexOffset: flag ? 2000 : 1000 }).addTo(map).bindTooltip("", { direction: "top", offset: [0, -12] });
      m.on("click", () => pick(p.id));
      marks.set(p.id, m);
    }
    m.setLatLng(at);
    m.setZIndexOffset(picked ? 4000 : flag ? 2000 : 1000);
    if (m.look !== look) {
      const dot = make("div", "dot", flag ? "🚩" : initial(p.name));
      dot.style.setProperty("--c", p.color);
      m.setIcon(L.divIcon({ className: (old ? "old " : "") + (picked ? "picked " : faded ? "faded " : "") + (flag ? "lead" : ""), html: dot, iconSize: [40, 40] }));
      m.setTooltipContent(make("span", "", p.name));
      m.look = look;
    }
  }
  function way(id, points) {
    const p = S.people.get(id);
    if (!ways.has(id)) ways.set(id, L.polyline([], { color: p?.color || "#555", weight: 4, opacity: 0.65 }).addTo(map));
    for (const x of points) ways.get(id).addLatLng(x);
  }
  function fitAll() {
    const all = [...S.people.values()].map(placeOf).filter(Boolean).map((at) => [at.lat, at.lon]);
    const some = all.length ? all : S.photos.filter((p) => p.lat !== null).map((p) => [p.lat, p.lon]);
    if (some.length) map.fitBounds(some, { padding: [55, 55], maxZoom: 15 }), (fitted = true);
  }
  $("fit").onclick = () => (pick(0), fitAll());

  // ── People ──
  const metres = (a, b) => map.distance([a.lat, a.lon], [b.lat, b.lon]);
  const far = (m) => (m < 160 ? Math.round(m * 3.281) + " ft" : (m / 1609.34).toFixed(m < 16000 ? 1 : 0) + " mi");
  const ago = (t) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    return s < 60 ? "now 剛才" : s < 3600 ? Math.floor(s / 60) + " min 分鐘前" : Math.floor(s / 3600) + " h 小時前";
  };
  function about(p) {
    if (p.id === S.me && !p.at && S.mine) return "only on my map 只在我的地圖";
    if (!p.at) return p.here ? "● here 在線" : "not open 未開啟";
    const mine = S.people.get(S.me)?.at || S.mine, text = [];
    if (p.id !== S.me && mine) text.push(far(metres(mine, p.at)));
    if (p.at.speed > 1.5 && Date.now() - p.at.time < 60_000) text.push(Math.round(p.at.speed * 2.237) + " mph");
    text.push(ago(p.at.time));
    return text.join(" · ");
  }
  const callSign = (p) => (!p.call ? "" : p.id === S.me ? " 📞" : call?.on ? { ok: " 📞", looking: " 📞…", failed: " 📞✕" }[call.state(p.id)] || " 📞…" : " 📞");
  function drawPeople() {
    const rows = [...S.people.values()].sort((a, b) => (S.tour && !S.lead ? b.lead - a.lead : 0) || (b.id === S.me) - (a.id === S.me) || a.id - b.id), at = $("people").scrollLeft;
    $("people").replaceChildren(...rows.map((p) => {
      const b = make("button", "who" + (p.here ? "" : " off"), make("i"), make("b", "", (S.tour && p.lead ? "🚩 " : "") + (p.id === S.me ? "Me 我" : p.name) + callSign(p)), make("small", "", about(p)));
      b.type = "button";
      b.style.setProperty("--c", p.color);
      b.setAttribute("aria-pressed", String(S.picked === p.id));
      b.onclick = () => pick(S.picked === p.id ? 0 : p.id);
      return b;
    }));
    $("people").scrollLeft = at;
    rows.forEach(mark);
    // The way of the person chosen lies on top, thicker; the others are pale.
    for (const [id, w] of ways) w.setStyle({ weight: id === S.picked ? 7 : 4, opacity: !S.picked ? 0.65 : id === S.picked ? 1 : 0.25 });
    ways.get(S.picked)?.bringToFront();
    drawCard();
    const calling = rows.filter((p) => p.call);
    $("callText").innerHTML = call?.on ? "Hang up<br>結束通話" : calling.length ? "Join call<br>加入通話" : "Call<br>通話";
    const bad = call?.on ? calling.filter((p) => p.id !== S.me && call.state(p.id) === "failed") : [];
    S.noWay = bad.length ? `No live sound with ${bad.map((p) => p.name).join(", ")}: use Hold to talk. 無法直接通話，請改用「按住說話」。` : "";
    lines();
  }
  // Under the people: only what the buttons below do not have.
  let cardIs = "";
  function drawCard() {
    const p = S.people.get(S.picked), can = !!p && p.id !== S.me && p.cam && p.here, is = can ? p.id + p.name : "";
    $("card").hidden = !can;
    $("nav").classList.toggle("none", !goal()?.at);
    if (is === cardIs) return;
    cardIs = is;
    if (!can) return $("card").replaceChildren();
    const b = make("button", "", `📷 Take a picture there 請 ${p.name} 的手機拍照`);
    b.type = "button";
    b.onclick = tried(async () => (await ask("/snap", { to: p.id }), toast(`Asked ${p.name} for a picture… 正在拍照`)));
    $("card").replaceChildren(b);
  }
  // Where 🧭 goes: the person chosen, else the leader, else the only other one with a place.
  function goal() {
    const others = [...S.people.values()].filter((p) => p.id !== S.me), chosen = others.find((p) => p.id === S.picked);
    if (chosen) return chosen;
    const there = others.filter((p) => p.at);
    return (S.tour && !S.lead && others.find((p) => p.lead)) || (there.length === 1 ? there[0] : null);
  }
  $("nav").onclick = () => {
    const p = goal();
    if (!p) return toast("Choose somebody first: press a name. 請先按一下對方的名字。");
    if (!p.at) return toast(`${p.name} does not share a position now. 對方沒有分享位置。`);
    if (!window.open(to(p.at), "_blank", "noopener")) return;
  };
  const to = (at) => `https://www.google.com/maps/dir/?api=1&destination=${at.lat.toFixed(6)},${at.lon.toFixed(6)}`;
  function pick(id) {
    S.picked = id;
    const p = S.people.get(id);
    if (p?.at) map.setView([p.at.lat, p.at.lon], Math.max(map.getZoom(), 14));
    drawPeople();
  }
  function setPeople(list) {
    const before = new Set([...S.people.values()].filter((p) => p.call).map((p) => p.id));
    S.people = new Map(list.map((p) => [p.id, p]));
    if (!S.people.has(S.picked)) S.picked = 0;
    for (const p of list) if (p.call && !before.has(p.id) && p.id !== S.me && S.started && !call?.on) toast(`📞 ${p.name} is in a call: press Join call. 正在通話，按「加入通話」。`, 9000), ring();
    call?.with(list.filter((p) => p.id !== S.me && p.call).map((p) => ({ id: p.id, call: p.call })));
    drawPeople();
  }
  setInterval(() => S.started && drawPeople(), 15_000);
  // A tour: what this phone is, said in its own words.
  function tour() {
    document.body.classList.add("tour");
    document.body.classList.toggle("lead", S.lead);
    $("role").hidden = false;
    $("role").textContent = S.lead ? "🚩 This is the leader's phone. 這是領隊手機。" : "You follow the leader 🚩. 您正在跟隨領隊。";
    const text = S.lead
      ? ["Send my position to the group", "向全團發送我的位置", "Everybody who follows sees this phone on the map. 所有團友會在地圖上看到這部手機。"]
      : ["Let the leader see where I am", "讓領隊看到我的位置", "Helps the leader to find you. Without it your position stays on this phone. 方便領隊找到您；不勾選時，位置只留在這部手機。"];
    $("shareText").replaceChildren(text[0], make("br"), text[1], make("br"), make("small", "", text[2]));
    $("wantShare").checked = S.lead;
    $("camLabel").hidden = !S.lead;
    $("forWhom").hidden = S.lead;
  }

  // ── The line to the server ──
  let stream, online = false;
  function lines() {
    if (S.over) return;
    line(!S.started ? "" : !online ? "No connection: trying again… 沒有連線，正在重試" : S.gpsSays || S.noWay || (S.queue?.length ? `${S.queue.length} picture(s) wait to be sent… 相片等待傳送` : ""));
  }
  function listen() {
    stream?.close();
    const s = (stream = new EventSource(`${base}/live?page=${PAGE}`));
    s.onopen = tried(async () => {
      online = true;
      lines();
      await ask("/set", { share: S.sharing, cam: !!S.cam, call: call?.on ? call.id : "" });
      fresh();
      flush();
      sendPhotos();
    });
    s.onmessage = (m) => got(JSON.parse(m.data));
    s.onerror = () => {
      online = false;
      lines();
      if (s.readyState !== EventSource.CLOSED || S.over) return;
      setTimeout(async () => {
        try {
          await ask("");
        } catch (e) {
          if (e.status === 403) return over("This phone is no longer in the trip. 這部手機已不在行程中。");
        }
        if (!S.over && stream === s) listen();
      }, 4000);
    };
  }
  function over(text) {
    S.over = true;
    stream?.close();
    share(false);
    camera(false);
    call?.stop();
    line(text);
    remember();
    $("acts").hidden = true;
  }
  function got(e) {
    if (e.kind === "people") setPeople(e.people);
    else if (e.kind === "at") {
      const p = S.people.get(e.id);
      if (!p) return;
      p.at = e.at;
      way(e.id, e.way);
      if (S.tour && !S.lead && p.lead && !S.picked && !fitted) S.picked = p.id;
      if (S.picked === e.id && !fitted) map.setView([e.at.lat, e.at.lon], 14), (fitted = true);
      else if (!fitted) fitAll();
      else if (S.picked === e.id) map.panTo([e.at.lat, e.at.lon]);
      drawPeople();
    } else if (e.kind === "photo") {
      if (S.photos.some((p) => p.id === e.photo.id)) return;
      S.photos.push(e.photo);
      drawPhotos();
      if (e.photo.person !== S.me) toast(`📷 ${e.photo.name}: new picture 新相片`);
    } else if (e.kind === "nophoto") (S.photos = S.photos.filter((p) => p.id !== e.id)), drawPhotos();
    else if (e.kind === "voice") say(e);
    else if (e.kind === "snap") snap();
    else if (e.kind === "signal") call?.heard(e.from, e.call, e.data);
    else if (e.kind === "gone") ways.get(e.id)?.remove(), ways.delete(e.id), marks.get(e.id)?.remove(), marks.delete(e.id);
    else if (e.kind === "note") notes.got(e.note);
    else if (e.kind === "nonote") notes.gone(e.id);
    else if (e.kind === "again") location.reload();
    else if (e.kind === "out") over("This phone is no longer in the trip. 這部手機已不在行程中。");
    else if (e.kind === "other") over("The trip is open on another page of this phone. 行程已在另一個頁面開啟。");
  }
  // What was missed while there was no connection.
  async function fresh() {
    const t = await ask("").catch(() => null);
    if (!t) return;
    S.photos = t.photos;
    drawPhotos();
    for (const [id, points] of Object.entries(t.ways)) way(Number(id), []), ways.get(Number(id)).setLatLngs(points);
    setPeople(t.people);
    notes.set(t.notes);
  }

  // ── My position ──
  let watch = null, unsent = [], sentAt = 0, lastFix = null, sending = false;
  async function share(on) {
    if (watch !== null) navigator.geolocation.clearWatch(watch), (watch = null);
    lastFix = null;
    S.sharing = on;
    S.gpsSays = "";
    drawShare();
    remember();
    if (!on) unsent = [], (S.mine = null);
    if (!S.over && S.started) await ask("/set", { share: on }).catch(() => {});
    lines();
    // Somebody who follows a leader wants to see the way there: known to this phone alone.
    if (!on && (!S.tour || S.lead || S.over || !S.started)) return;
    if (!navigator.geolocation) return void (S.gpsSays = "This phone gives no position. 這部手機沒有定位功能");
    watch = navigator.geolocation.watchPosition(
      ({ coords: c, timestamp }) => {
        S.gpsSays = "";
        S.mine = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, speed: c.speed, time: Date.now() };
        if (!S.sharing) return drawPeople();
        const p = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, speed: c.speed, t: Math.min(Date.now(), timestamp || Date.now()) };
        const moved = !lastFix || map.distance([lastFix.lat, lastFix.lon], [p.lat, p.lon]);
        const due = Date.now() - sentAt;
        if (lastFix && due < 5000) return;
        if (lastFix && moved !== true && moved < 10 && due < 30_000) return;
        const first = !lastFix;
        lastFix = p;
        if (first) drawShare();
        sentAt = Date.now();
        unsent.push(p);
        if (unsent.length > 500) unsent = unsent.filter((_, i) => i % 2 || i === unsent.length - 1);
        flush();
        lines();
      },
      (e) => {
        if (!S.sharing) return; // (not needed to follow)
        S.gpsSays = e.code === 1 ? "Location is blocked for this page: allow it in the browser's settings. 瀏覽器封鎖了定位，請在設定中允許。" : "Looking for the position… 正在定位";
        lines();
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 30_000 },
    );
  }
  async function flush() {
    if (sending || !unsent.length || !S.sharing || !online) return;
    sending = true;
    const list = unsent.slice(0, 500);
    try {
      await ask("/at", { list });
      unsent = unsent.slice(list.length);
    } catch (e) {
      if (e.status === 400) unsent = [];
    }
    sending = false;
  }
  // The button says how it is now: not shared, looking for the position, or shared.
  function drawShare() {
    const wait = S.sharing && !lastFix;
    $("share").classList.toggle("on", S.sharing);
    $("share").classList.toggle("wait", wait);
    $("share").setAttribute("aria-pressed", String(S.sharing));
    $("shareText2").innerHTML = !S.sharing ? "Not shared<br>位置未分享" : wait ? "Locating…<br>正在定位" : "Sharing<br>正在分享位置";
  }
  $("share").onclick = () => share(!S.sharing);

  // ── Pictures ──
  S.queue = [];
  const jpeg = async (source, w, h) => {
    const k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement("canvas");
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(Error("The picture could not be made. 無法處理相片"))), "image/jpeg", 0.8));
  };
  let photosBusy = false;
  async function sendPhotos() {
    if (photosBusy || !online) return;
    photosBusy = true;
    while (S.queue.length && online) {
      const { blob, at, time, open } = S.queue[0];
      try {
        await ask(`/photo?time=${time}${at ? `&lat=${at.lat}&lon=${at.lon}` : ""}${open ? "&open=1" : ""}`, blob, { type: "image/jpeg" });
        S.queue.shift();
      } catch (e) {
        if (!e.status || e.status >= 500) break; // no signal: again later
        S.queue.shift();
        toast(e.message);
      }
      lines();
    }
    photosBusy = false;
    lines();
  }
  setInterval(sendPhotos, 10_000);
  addEventListener("online", () => (sendPhotos(), flush()));
  // old: a picture chosen from the phone: it was not taken here and now.
  function keep(blob, old = 0) {
    // Only a phone that shares its position puts it on a picture.
    S.queue.push({ blob, at: !old && S.sharing && lastFix && Date.now() - lastFix.t < 120_000 ? lastFix : null, time: old || Date.now(), open: !S.tour || S.lead || document.querySelector("[name=whom]:checked").value === "1" });
    lines();
    sendPhotos();
  }
  $("photo").onclick = () => {
    $("album").hidden = false;
    drawPhotos();
    $("albumShut").focus();
  };
  $("albumShut").onclick = () => ($("album").hidden = true);
  const whom = memoryOf("whom");
  for (const r of document.getElementsByName("whom")) {
    if (r.value === whom.get()) r.checked = true;
    r.onchange = () => whom.set(r.value);
  }
  $("take").onclick = () => $("file").click();
  $("pickOne").onclick = () => $("pickFile").click();
  $("pickFile").onchange = tried(async () => {
    const files = [...$("pickFile").files].slice(0, 20);
    $("pickFile").value = "";
    if (files.length) toast(`🖼 ${files.length} photo(s): sending… 正在傳送`);
    for (const f of files) {
      const img = await createImageBitmap(f);
      keep(await jpeg(img, img.width, img.height), Math.min(Date.now(), f.lastModified || Date.now()));
      img.close();
    }
  });
  $("file").onchange = tried(async () => {
    const f = $("file").files[0];
    $("file").value = "";
    if (!f) return;
    const img = await createImageBitmap(f);
    keep(await jpeg(img, img.width, img.height));
    img.close();
    toast("📷 Sending… 正在傳送");
  });
  async function camera(on) {
    S.cam?.getTracks().forEach((t) => t.stop());
    S.cam = null;
    if (on) {
      S.cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1600 }, height: { ideal: 1200 } } });
      $("eye").srcObject = S.cam;
      await $("eye").play();
    }
    if (S.started && !S.over) await ask("/set", { cam: !!S.cam }).catch(() => {});
  }
  const snap = tried(async () => {
    const v = $("eye");
    if (!S.cam || !v.videoWidth) return;
    keep(await jpeg(v, v.videoWidth, v.videoHeight));
    toast("📷 Somebody took a picture with this phone. 有人用這部手機拍了照。");
  });
  const src = (p) => `${base}/photo/${p.id}`;
  const colorOf = (p) => S.people.get(p.person)?.color || "#56636b";
  const mineSeen = memoryOf("seen");
  let seen = Number(mineSeen.get()) || 0;
  function drawPhotos() {
    const strip = $("photos"), had = new Map([...strip.children].map((b) => [Number(b.dataset.id), b]));
    if (!$("album").hidden) mineSeen.set((seen = Math.max(seen, 0, ...S.photos.map((p) => p.id))));
    const fresh = S.photos.filter((p) => p.id > seen && p.person !== S.me).length;
    $("unseen").hidden = !fresh;
    $("unseen").textContent = fresh;
    $("photo").setAttribute("aria-label", `Photos 相片${fresh ? `, ${fresh} new 張新相片` : ""}`);
    $("noPhotos").hidden = !!S.photos.length;
    $("albumName").textContent = `📷 Photos 相片 (${S.photos.length})`;
    strip.replaceChildren(...[...S.photos].reverse().map((p) => {
      if (had.has(p.id)) return had.get(p.id);
      const b = make("button"), i = make("img");
      i.src = src(p);
      i.loading = "lazy";
      i.alt = `Picture of ${p.name}`;
      b.type = "button";
      b.dataset.id = p.id;
      b.style.setProperty("--c", colorOf(p));
      b.append(i, make("span", "", p.person === S.me ? "Me 我" : p.name));
      b.onclick = () => view(p);
      return b;
    }));
    for (const [id, m] of pins) if (!S.photos.some((p) => p.id === id)) m.remove(), pins.delete(id);
    for (const p of S.photos) if (p.lat !== null && !pins.has(p.id)) pins.set(p.id, L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: '<div style="font-size:15px;line-height:30px;text-align:center">📷</div>', iconSize: [30, 30] }) }).addTo(map).on("click", () => view(p)));
  }
  function view(p) {
    $("viewPic").src = src(p);
    $("viewPic").alt = `Picture of ${p.name}`;
    $("viewText").textContent = `${p.name} · ${new Date(p.time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
    $("viewMap").hidden = p.lat === null;
    $("viewMap").onclick = () => (($("view").hidden = $("album").hidden = true), map.setView([p.lat, p.lon], 16));
    const all = [...S.photos].reverse(), here = all.findIndex((x) => x.id === p.id);
    $("viewBack").disabled = here <= 0;
    $("viewNext").disabled = here < 0 || here >= all.length - 1;
    $("viewBack").onclick = () => view(all[here - 1]);
    $("viewNext").onclick = () => view(all[here + 1]);
    $("viewSave").href = src(p);
    $("viewSave").download = `trip-${p.id}.jpg`;
    $("viewDel").hidden = p.person !== S.me;
    $("viewDel").onclick = tried(async () => {
      if (!confirm("Delete this picture for everybody? 為所有人刪除這張相片？")) return;
      await ask("/photo/" + p.id, undefined, { method: "DELETE" });
      $("view").hidden = true;
    });
    $("view").hidden = false;
    $("viewShut").focus();
  }
  $("viewShut").onclick = $("viewPic").onclick = () => ($("view").hidden = true);

  // ── Voice messages ──
  const player = new Audio(), heardList = [];
  let playing = false, recorder = null, holding = false;
  function ring() {
    navigator.vibrate?.([200, 100, 200]);
  }
  async function say(e) {
    if (e) heardList.push(e);
    if (playing || recorder || !heardList.length) return;
    const v = heardList.shift(), who = S.people.get(v.id)?.name || "";
    playing = true;
    toast(`🔊 ${who}`);
    player.src = `${base}/voice/${v.n}`;
    await new Promise((done) => {
      player.onended = player.onerror = done;
      player.play().catch(() => (toast(`🔇 A voice message of ${who} could not be played. 無法播放語音`), done()));
      setTimeout(done, 90_000);
    });
    playing = false;
    say();
  }
  const talk = tried(async () => {
    if (holding) return;
    holding = true;
    const own = call?.on ? call.mic.clone() : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e) => ((holding = false), Promise.reject(Error(e.name === "NotAllowedError" ? "The microphone is blocked for this page. 瀏覽器封鎖了麥克風。" : e.message))));
    const free = () => own.getTracks().forEach((t) => t.stop());
    if (!holding) return free(), toast("Hold the button while you speak. 說話時請按住按鈕。");
    player.pause();
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)), parts = [], from = Date.now();
    const r = (recorder = new MediaRecorder(own, { mimeType: type, audioBitsPerSecond: 24000 }));
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = tried(async () => {
      clearTimeout(end);
      free();
      recorder = null;
      $("talk").classList.remove("on");
      try {
        if (Date.now() - from < 500) return toast("Hold the button while you speak. 說話時請按住按鈕。");
        const { heard } = await ask("/voice", new Blob(parts, { type: r.mimeType }), { type: r.mimeType });
        toast(heard ? `🎙 Sent to ${heard} phone(s) 已傳送` : S.tour && !S.lead ? "The leader is not here now. 領隊現在不在線。" : "Nobody else is here now. 現在沒有其他人在線。");
      } finally {
        playing = false;
        say();
      }
    });
    const end = setTimeout(silent, 60_000);
    r.start();
    $("talk").classList.add("on");
    navigator.vibrate?.(60);
  });
  function silent() {
    holding = false;
    if (recorder?.state === "recording") recorder.stop();
  }
  $("talk").onpointerdown = (e) => (e.preventDefault(), $("talk").setPointerCapture?.(e.pointerId), talk());
  $("talk").onpointerup = $("talk").onpointercancel = silent;
  $("talk").oncontextmenu = (e) => e.preventDefault();
  $("talk").onkeydown = (e) => [" ", "Enter"].includes(e.key) && !e.repeat && (e.preventDefault(), talk());
  $("talk").onkeyup = (e) => [" ", "Enter"].includes(e.key) && silent();

  // ── Live call ──
  let call = null;
  // ── Announcements (tripnotes.js) ──
  let meet = null;
  const notes = TripNotes({ S, ask, toast, make, tried, to, place: () => S.people.get(S.me)?.at || S.mine, show: (at) => {
    meet?.remove();
    meet = L.marker([at.lat, at.lon], { zIndexOffset: 3000, icon: L.divIcon({ className: "", html: '<div style="font-size:26px;line-height:34px;text-align:center">📢</div>', iconSize: [36, 34] }) }).addTo(map).bindTooltip("Meeting place 集合地點", { permanent: true, direction: "top", offset: [0, -12] });
    pick(0);
    map.setView([at.lat, at.lon], 16);
  } });
  $("call").onclick = tried(async () => {
    $("call").disabled = true;
    try {
      if (call.on) call.stop();
      else await call.start().catch((e) => Promise.reject(Error(e.name === "NotAllowedError" ? "The microphone is blocked for this page. 瀏覽器封鎖了麥克風。" : e.message)));
      $("call").classList.toggle("on", call.on);
      $("call").setAttribute("aria-pressed", String(call.on));
      $("toast").hidden = true;
      await ask("/set", { call: call.id });
      if (call.on && ![...S.people.values()].some((p) => p.id !== S.me && p.call)) toast("Waiting for the others to press Join call… 等待其他人加入通話", 7000);
    } finally {
      $("call").disabled = false;
      drawPeople();
    }
  });

  // ── Start ──
  let lock = null;
  async function awake() {
    if (S.started && !S.over && !document.hidden) lock = await navigator.wakeLock?.request("screen").catch(() => null);
  }
  // Back from a phone call or another app: connected again at once, with what was missed.
  let leftAt = 0;
  document.addEventListener("visibilitychange", () => {
    awake();
    if (document.hidden) return void (leftAt = Date.now());
    if (!S.started || S.over || !leftAt) return;
    const away = Date.now() - leftAt;
    if (away < 5000) return;
    listen();
    if (away > 60_000) share(S.sharing); // (Android may have stopped the position meanwhile)
  });
  // Android shuts pages it needs the memory of. Within 12 hours of Start the page then goes on
  // by itself, with the same choice about the position; the camera needs its person again.
  const memory = "mf.trip." + TRIP;
  const remember = () => {
    try {
      if (S.started && !S.over) localStorage.setItem(memory, JSON.stringify({ share: S.sharing, time: Date.now() }));
      else localStorage.removeItem(memory);
    } catch {}
  };
  function before() {
    try {
      const m = JSON.parse(localStorage.getItem(memory));
      return m && Date.now() - m.time < 12 * 3600_000 ? m : null;
    } catch {
      return null;
    }
  }
  const unlock = () => ((player.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="), player.play().catch(() => {}));
  function goOn(m) {
    S.started = true;
    $("start").hidden = true;
    const leader = S.tour && !S.lead && [...S.people.values()].find((p) => p.lead);
    if (leader) S.picked = leader.id;
    awake();
    listen();
    share(m.share);
    notes.draw();
    setTimeout(() => map.invalidateSize(), 50);
    // A browser plays sound only after a touch.
    toast("Back in the trip. Touch the screen once to hear voice messages. 已返回行程，請輕觸螢幕一下以接收語音。", 9000);
    document.addEventListener("pointerdown", () => playing || unlock(), { once: true });
  }
  $("go").onclick = tried(async () => {
    $("start").hidden = true;
    const first = !S.started;
    S.started = true;
    // Pressed by a person: from now on the page may play sound by itself.
    if (first) unlock();
    awake();
    if (first) listen();
    notes.draw();
    if (first || $("wantShare").checked !== S.sharing) share($("wantShare").checked);
    const leader = S.tour && !S.lead && [...S.people.values()].find((p) => p.lead);
    if (first && leader) S.picked = leader.id; // the map goes with the leader
    if ($("wantCam").checked !== !!S.cam) await camera($("wantCam").checked).catch(() => (($("wantCam").checked = false), toast("The camera is blocked for this page. 瀏覽器封鎖了鏡頭。")));
    lines();
    setTimeout(() => map.invalidateSize(), 50);
  });
  $("more").onclick = () => {
    $("wantShare").checked = S.sharing;
    $("wantCam").checked = !!S.cam;
    $("go").textContent = "OK 確定";
    $("start").hidden = false;
  };
  $("leave").onclick = tried(async () => {
    if (!confirm("Leave the trip? Your route is deleted, your pictures stay. 退出行程？您的路線會刪除，相片會保留。")) return;
    await ask("/leave", {});
    $("start").hidden = true;
    over("You left the trip. 您已退出行程。");
  });
  (async () => {
    try {
      const t = await ask("");
      S.me = t.me;
      S.tour = t.kind === "tour";
      S.lead = t.lead;
      S.photos = t.photos;
      document.title = $("title").textContent = $("startName").textContent = (S.tour ? "🚩 " : "🚗 ") + t.name;
      if (S.tour) tour();
      call = TripCall({ me: t.me, ice: t.ice, sounds: $("sounds"), changed: () => drawPeople(), signal: (id, own, data) => ask("/signal", { to: id, call: own, data }).catch(() => {}) });
      S.people = new Map(t.people.map((p) => [p.id, p]));
      for (const [id, points] of Object.entries(t.ways)) way(Number(id), points);
      drawPhotos();
      drawPeople();
      notes.set(t.notes);
      fitAll();
      fitted = [...S.people.values()].some((p) => p.at);
      const m = before();
      if (m) goOn(m);
    } catch (e) {
      $("start").hidden = true;
      $("acts").hidden = true;
      S.over = true;
      line(e.status === 403 ? "This phone is not in the trip: open the invitation first. 這部手機未加入行程，請先開啟邀請。" : e.message);
    }
  })();
})();
