// Announcements of a road trip or tour (public/trip.js): the leader speaks or types, reads it
// over and sends it; every phone shows it as large text until its person presses OK.
window.TripNotes = function ({ S, ask, toast, make, tried, place, to, show }) {
  const $ = (id) => document.getElementById(id);
  const N = { all: [] };
  const may = () => !S.tour || S.lead;
  const clock = (t) => new Date(t).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  const push = (text, cls, fn) => {
    const b = make("button", cls, text);
    b.type = "button";
    b.onclick = fn;
    return b;
  };
  const way = (n) => {
    if (n.lat === null) return [];
    const a = make("a", "go", "🧭 Go to the meeting place 導航到集合地點");
    a.href = to(n);
    a.target = "_blank";
    a.rel = "noopener";
    return [a, push("🗺 On the map 在地圖顯示", "", () => (($("notes").hidden = $("news").hidden = true), show(n)))];
  };
  // ── What came in ──
  let shown = 0;
  function draw() {
    const last = N.all.at(-1), next = N.all.find((n) => !n.ok);
    $("pinned").hidden = !last || Date.now() - last.time > 24 * 3600_000;
    if (last) $("pinnedText").textContent = `📢 ${last.text.replace(/\n+/g, " · ")}`;
    // One after another, large, until OK.
    if (S.started && next && next.id !== shown) {
      shown = next.id;
      const ok = push("✓ OK, read 知道了", "big", tried(async () => {
        await ask(`/note/${next.id}/ok`, {}).catch((e) => e.status !== 404 && Promise.reject(e));
        next.ok = true;
        shown = 0;
        $("news").hidden = true;
        draw();
      }));
      $("newsBox").replaceChildren(make("p", "from", `📢 ${next.name} · ${clock(next.time)}`), make("p", "text", next.text), ...way(next), ok);
      $("news").hidden = false;
      ok.focus();
    } else if (!next) (shown = 0), ($("news").hidden = true);
    if (!$("notes").hidden) list();
  }
  function list() {
    $("compose").hidden = !may();
    $("noNotes").hidden = !!N.all.length;
    const others = [...S.people.values()].filter((p) => p.id !== S.me && !p.lead);
    $("noteList").replaceChildren(...[...N.all].reverse().map((n) => {
      const box = make("article", "", make("p", "from", `${n.mine ? "Me 我" : n.name} · ${clock(n.time)}`), make("p", "text", n.text), ...way(n));
      if (n.read) {
        const missing = others.filter((p) => p.id !== n.person && !n.read.includes(p.id));
        box.append(make("p", "read", `✓ Read by 已讀 ${others.length - missing.length} / ${others.length}` + (missing.length ? ` · not yet 未讀: ${missing.map((p) => p.name).join(", ")}` : "")));
      }
      if (n.mine || S.lead) box.append(push("🗑 Take back 收回", "", tried(async () => {
        if (!confirm("Take this announcement back from every phone? 從所有手機收回這則公告？")) return;
        await ask("/note/" + n.id, undefined, { method: "DELETE" });
      })));
      return box;
    }));
  }
  let audio;
  function chime() {
    navigator.vibrate?.([300, 120, 300, 120, 500]);
    try {
      audio = audio || new AudioContext();
      audio.resume();
      [660, 880, 660].forEach((hz, i) => {
        const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.25;
        o.frequency.value = hz;
        g.gain.setValueAtTime(0.25, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        o.connect(g).connect(audio.destination);
        o.start(t);
        o.stop(t + 0.25);
      });
    } catch {}
  }
  N.set = (notes) => {
    N.all = notes || []; // (a server from before announcements sends none)
    draw();
  };
  N.got = (note) => {
    const i = N.all.findIndex((n) => n.id === note.id);
    if (i >= 0) N.all[i] = { ...note, ok: note.ok || N.all[i].ok };
    else N.all.push(note), !note.mine && chime();
    draw();
  };
  N.gone = (id) => {
    N.all = N.all.filter((n) => n.id !== id);
    if (shown === id) (shown = 0), ($("news").hidden = true);
    draw();
  };
  N.draw = draw;
  N.open = () => {
    $("notes").hidden = false;
    list();
  };
  // ── Making one ──
  const Heard = window.SpeechRecognition || window.webkitSpeechRecognition;
  let ear = null;
  $("speak").hidden = $("tongue").hidden = !Heard;
  $("noEar").hidden = !!Heard;
  try {
    $("tongue").value = localStorage.getItem("mf.trip.tongue") || (/^en/.test(navigator.language) ? "en-US" : /TW|CN|Hans/.test(navigator.language) ? "cmn-Hant-TW" : "yue-Hant-HK");
  } catch {}
  $("tongue").onchange = () => {
    try {
      localStorage.setItem("mf.trip.tongue", $("tongue").value);
    } catch {}
  };
  const idle = () => {
    ear = null;
    $("speak").classList.remove("on");
    $("speak").textContent = "🎤 Speak 說話";
  };
  $("speak").onclick = () => {
    if (ear) return ear.stop();
    const box = $("noteText"), before = box.value.trim(), r = (ear = new Heard());
    r.lang = $("tongue").value;
    r.interimResults = true;
    r.onresult = (e) => {
      const said = [...e.results].map((x) => x[0].transcript).join("").trim();
      box.value = (before ? before + (/[\u3400-\u9fff]$/.test(before) ? "，" : " ") : "") + said;
    };
    r.onerror = (e) => toast(e.error === "not-allowed" ? "The microphone is blocked for this page. 瀏覽器封鎖了麥克風。" : e.error === "no-speech" ? "Nothing was heard. 沒有聽到聲音。" : "Speech is not recognised now: type it. 目前無法辨識語音，請輸入文字。");
    r.onend = idle;
    try {
      r.start();
      $("speak").classList.add("on");
      $("speak").textContent = "■ Listening… press when done 正在聆聽";
    } catch {
      idle();
    }
  };
  $("noteSend").onclick = tried(async () => {
    ear?.stop();
    const text = $("noteText").value.trim(), at = $("noteHere").checked ? place() : null;
    if (!text) return toast("Say or type something first. 請先說話或輸入文字。");
    if ($("noteHere").checked && !at) return toast("Your position is not known yet: share it first, or untick the place. 尚未取得您的位置，請先分享位置或取消勾選。", 7000);
    $("noteSend").disabled = true;
    try {
      await ask("/note", { text, ...(at ? { lat: at.lat, lon: at.lon } : {}) });
      $("noteText").value = "";
      $("noteHere").checked = false;
      toast("📢 Sent to everybody 已發送給所有人");
    } finally {
      $("noteSend").disabled = false;
    }
  });
  $("announce").onclick = $("bell").onclick = $("pinned").onclick = N.open;
  $("notesShut").onclick = () => (ear?.stop(), ($("notes").hidden = true));
  return N;
};
