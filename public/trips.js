// The owner's page of road trips (server: lib/trips.js): make one, its QR code for
// everybody, who is in it, delete.
/* global api, qrcode */
(() => {
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, ...inside) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...inside);
    return e;
  };
  const wrong = (text = "") => (($("wrong").textContent = text), ($("wrong").hidden = !text));
  async function tried(fn) {
    try {
      await fn();
      wrong();
    } catch (e) {
      wrong(String(e.message || e).replace(/ \((GET|POST|DELETE) \/api[^)]*\)$/, ""));
    }
  }
  const push = (text, cls, fn) => {
    const b = make("button", cls, text);
    b.type = "button";
    b.onclick = () => tried(fn);
    return b;
  };
  function card(t) {
    const tour = t.kind === "tour", box = make("section", "trip", make("h2", "", (tour ? "🚩 " : "🚗 ") + t.name)), right = make("div"), codes = make("div", "codes");
    box.id = t.id;
    // One QR code with its address: whom it is for, and what else can be done.
    const code = (cls, title, note, path, ...more) => {
      const part = make("div", cls, make("b", "", title), make("p", "note", note));
      if (path) {
        const url = location.origin + path, qr = qrcode(0, "M"), pic = make("div", "qr"), line = make("input", "link");
        qr.addData(url);
        qr.make();
        pic.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
        pic.setAttribute("role", "img");
        pic.setAttribute("aria-label", "QR code: " + title);
        line.readOnly = true;
        line.value = url;
        line.setAttribute("aria-label", "Address 網址: " + title);
        line.onfocus = () => line.select();
        const share = push(navigator.share ? "📤 Share 分享" : "📋 Copy 複製", "", async () => {
          if (navigator.share) await navigator.share({ title: t.name, url }).catch(() => {});
          else await navigator.clipboard.writeText(url), (share.textContent = "✓ Copied 已複製");
        });
        part.append(pic, line, make("div", "row", share, ...more));
      } else part.append(make("div", "row", ...more));
      codes.append(part);
    };
    const until = `Valid until 有效至 ${new Date(t.until).toLocaleDateString()}`;
    if (tour) {
      const has = t.people.some((p) => p.lead);
      code("leader", "🚩 1. The leader's phone 領隊手機", t.lead ? "Scan it with the phone that goes ahead. Works once. 請用領隊的手機掃描，只能使用一次。" : has ? "✓ Linked 已連接" : "The invitation is over. 邀請已過期。", t.lead, ...(t.lead ? [] : [push("＋ Another leader's phone 新增領隊手機", "", async () => (await api(`trips/${t.id}/lead`, {}, "POST"), await load()))]));
    }
    code("", tour ? "👥 2. Everybody who follows 所有團友" : "👥 Everybody 所有人", t.invite ? until : "The invitation is over. 邀請已過期。", t.invite, push("↻ New one 更換", "", async () => {
      if (t.invite && !confirm("Make a new invitation? The old QR code stops working; those who joined stay.\n\n更換邀請後，舊的 QR code 會失效；已加入的人不受影響。")) return;
      await api(`trips/${t.id}/invite`, {}, "POST");
      await load();
    }));
    right.append(make("b", "", `People 成員 (${t.people.length}) · 📷 ${t.photos}`));
    for (const p of t.people) {
      const dot = make("i");
      dot.style.background = p.color;
      right.append(make("div", "who", dot, make("span", "", (tour && p.lead ? "🚩 " : "") + p.name + (p.here ? " · ● here now 連線中" : "")), push("✕ Remove 移除", "danger", async () => {
        if (!confirm(`Remove ${p.name} from the trip? Make a new invitation too, or the same QR code lets them in again.\n\n移除後請同時更換邀請，否則對方可以用原來的 QR code 再次加入。`)) return;
        await api(`trips/${t.id}/people/${p.id}`, null, "DELETE");
        await load();
      })));
    }
    if (!t.people.length) right.append(make("p", "note", "Nobody yet: scan the QR code with a phone. 尚未有人加入，請用手機掃描 QR code。"));
    box.append(codes, right, make("div", "row", push("🗑 Delete the trip 刪除行程", "danger", async () => {
      if (!confirm(`Delete “${t.name}” with its ${t.photos} pictures and all routes? This cannot be undone.\n\n刪除行程，包括所有相片和路線？刪除後無法復原。`)) return;
      await api("trips/" + t.id, null, "DELETE");
      await load();
    })));
    return box;
  }
  let last = "";
  async function load() {
    const rows = await api("trips"), text = JSON.stringify(rows);
    if (text === last) return;
    last = text;
    $("trips").replaceChildren(...rows.map(card));
  }
  $("make").onsubmit = (e) => {
    e.preventDefault();
    tried(async () => {
      await api("trips", { name: $("name").value, kind: $("make").elements.kind.value }, "POST");
      $("name").value = "";
      await load();
    });
  };
  if (location.hash === "#friends") $("make").elements.kind.value = "friends"; // (chosen on the Control panel page)
  (async () => {
    const who = await api("auth/me").catch(() => ({}));
    if (who.guest) {
      const a = make("a", "open", "Log in 登入");
      a.href = "/login.html?next=/trips";
      $("make").hidden = true;
      $("trips").append(make("p", "", "Making a trip needs your account. 建立行程需要登入。"), a);
      return;
    }
    await tried(load);
    if (location.hash.length > 1) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView(); // (made on the Control panel page)
    setInterval(() => document.hidden || (document.activeElement?.closest(".trip") && document.activeElement.tagName === "INPUT") || load().catch(() => {}), 5000);
  })();
})();
