// The phones linked to the user's control panels (server: lib/panelphones.js): each pair, who
// is here now, the data each used, and delete.
/* global api */
(() => {
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, ...inside) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(...inside);
    return e;
  };
  const WHO = { away: "🎮 Active phone 主動手機", home: "📡 Passive phone 被動手機" };
  const size = (n) => (n < 1000 ? n + " B" : n < 1e6 ? (n / 1e3).toFixed(n < 1e5 ? 1 : 0) + " KB" : n < 1e9 ? (n / 1e6).toFixed(n < 1e8 ? 1 : 0) + " MB" : (n / 1e9).toFixed(2) + " GB");
  const both = (u) => u.up + u.down;
  const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–");
  function wrong(text = "") {
    $("wrong").textContent = text;
    $("wrong").hidden = !text;
  }
  const pushButton = (text, cls, fn) => {
    const b = make("button", cls, text);
    b.type = "button";
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
        wrong();
      } catch (e) {
        wrong(String(e.message || e).replace(/ \((GET|DELETE) \/api[^)]*\)$/, ""));
      }
      b.disabled = false;
    };
    return b;
  };
  async function remove(ref, question, pair) {
    if (!confirm(question)) return;
    await api(`panel-phones/${encodeURIComponent(ref)}${pair ? "?both=1" : ""}`, null, "DELETE");
    await load();
  }
  function phone(place, r) {
    const box = make("section", "phone");
    if (!r) {
      box.append(make("h3", "", WHO[place]), make("p", "", "Not linked. Open the panel and press Save to see its QR code. 尚未連接，請在控制畫面按 Save 顯示 QR code。"));
      return box;
    }
    const cell = (name, u) => make("div", "", make("small", "", name), make("b", "", size(both(u))));
    const t = r.use.total;
    box.append(
      make("h3", "", WHO[place], make("span", "pill" + (r.here ? " ok" : ""), r.here ? "● Here now 連線中" : "Not open 未開啟")),
      make("span", "ref", "№ " + r.ref),
      make("p", "", "Linked 連接日期: " + when(r.joined)),
      make("p", "", "Last used 最後使用: " + (r.here ? "now" : when(r.seen))),
      make("div", "use", cell("Today 今天", r.use.today), cell("30 days 30 天", r.use.month), cell("Total 總計", t)),
      make("p", "", `↑ sent ${size(t.up)} · ↓ received ${size(t.down)}${t.cam ? ` · 📷 camera ${size(t.cam)}` : ""}`),
      pushButton("🗑 Delete this phone 刪除", "danger", () => remove(r.ref, `Delete the phone № ${r.ref} from “${r.name}”?\nIt loses the panel at once. To use it again it needs a new QR code.\n\n刪除後，這部手機會立即失去連接，需要新的 QR code 才能再用。`)),
    );
    return box;
  }
  function draw(rows) {
    const pairs = new Map();
    for (const r of rows) {
      if (!pairs.has(r.panel)) pairs.set(r.panel, { name: r.name });
      pairs.get(r.panel)[r.place] = r;
    }
    const all = [...pairs.values()], live = (p) => !!p.home?.here && !!p.away?.here;
    const sum = (k) => rows.reduce((n, r) => n + both(r.use[k]), 0);
    $("sum").replaceChildren(...[
      ["Pairs connected now 已接通", `${all.filter(live).length} / ${all.length}`],
      ["Phones 手機", String(rows.length)],
      ["Data today 今天用量", size(sum("today"))],
      ["Data, 30 days 用量", size(sum("month"))],
    ].map(([a, b]) => make("div", "", make("small", "", a), make("b", "", b))));
    if (!all.length) return $("pairs").replaceChildren(make("div", "empty", make("h2", "", "No phones are linked yet 尚未連接手機"), make("p", "", "Open a control panel and press Save: it shows a QR code for each of two phones.")));
    $("pairs").replaceChildren(...all.map((p) => {
      const one = p.away || p.home, box = make("article", "pair"), link = make("a", "", p.name);
      link.href = "/controlpanel?panel=" + encodeURIComponent(one.panel);
      const n = both((p.away || { use: { total: { up: 0, down: 0 } } }).use.total) + both((p.home || { use: { total: { up: 0, down: 0 } } }).use.total);
      const del = pushButton("🗑 Delete the pair 刪除整對", "danger end", () => remove(one.ref, `Delete both phones of “${p.name}”? The panel itself stays.\n\n刪除這對手機的連接？控制畫面會保留。`, true));
      box.append(make("div", "top", make("h2", "", link), make("span", "pill" + (live(p) ? " ok" : ""), live(p) ? "✓ Connected 已接通" : "Not connected 未接通"), make("span", "pill", "Data " + size(n)), del), make("div", "two", phone("away", p.away), phone("home", p.home)));
      return box;
    }));
  }
  let last = "";
  async function load() {
    const rows = await api("panel-phones"), now = JSON.stringify(rows);
    if (now === last) return;
    last = now;
    draw(rows);
  }
  const quiet = () => load().then(() => wrong(), (e) => {
    if (e.status !== 403) return wrong("The server does not answer: trying again. 伺服器沒有回應，正在重試。");
    const a = make("a", "", "Log in 登入");
    a.href = "/login.html?next=/phonelinks";
    $("sum").replaceChildren();
    $("pairs").replaceChildren(make("div", "empty", make("p", "", "Log in to see the phones linked to your panels."), a));
    clearInterval(timer);
  });
  $("again").onclick = quiet;
  const timer = setInterval(() => document.hidden || quiet(), 5000);
  quiet();
})();
