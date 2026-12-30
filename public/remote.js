// One page for every remote: Robot, Garage door, Phones and the control panels
// (public/robot.html). “Use on a phone” shows a QR code; the phone then opens the same
// screen as a remote control: large buttons, nothing to set up (&remote=1).
// Loaded before garage.js and robot.js: it says which screen this is.
/* global qrcode, api */
const SCREEN = (() => {
  const q = new URLSearchParams(location.search);
  const page = ["garage", "direct", "phones", "more"].includes(q.get("page")) ? q.get("page") : "robot";
  const remote = q.get("remote") === "1";
  const way = ["ble", "mqtt"].includes(q.get("way")) ? q.get("way") : "";
  // The key of the garage door comes behind the #: a browser never sends that part on.
  const key = new URLSearchParams(location.hash.slice(1)).get("k");
  if (key) {
    try {
      localStorage.setItem("mf.garage.key", key);
    } catch {}
    history.replaceState(null, "", location.pathname + location.search);
  }
  return { page, remote, way };
})();
(() => {
  const $ = (id) => document.getElementById(id);
  const TITLES = { robot: "Robot", garage: "Garage door", direct: "Direct", phones: "Phones", more: "More screens" };
  const { page, remote, way } = SCREEN;
  document.body.classList.add(page + "Page");
  // Garage and More are without the driving, as Phones is.
  if (page !== "robot") document.body.classList.add("noDrive");
  document.body.classList.toggle("remote", remote);
  document.body.classList.toggle("noPhone", remote && way === "mqtt"); // the board is reached without one
  document.title = `${TITLES[page]} · Microflow`;
  $("pageName").textContent = TITLES[page];
  $({ robot: "toRobot", garage: "toGarage", direct: "toDirect", phones: "toPhones", more: "toMore" }[page]).setAttribute("aria-current", "page");
  $("help").dataset.part = page; // (the help itself begins at its start)
  if (page === "phones") $("connect").textContent = "Connect this phone";
  // For “Add to Home screen”: the icon opens this screen again.
  if (remote && !["direct", "more"].includes(page)) {
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = `/remotes/${page === "robot" ? "robot-" + (way || "mqtt") : page}.webmanifest`;
    document.head.append(link);
  }
  // ── The QR code ──
  const local = /^(localhost|127\.|\[::1\])/.test(location.host);
  const LOGIN = "Scan this with the phone that is to be the remote control. Android and iPhone, with any browser. The first time, log in with your account; then the buttons are there.";
  function show(url, name, note, how = LOGIN) {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    $("rName").textContent = name;
    $("rCode").innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    $("rLink").href = url;
    $("rLink").textContent = url.replace(/#.*/, "");
    $("rNote").textContent = note;
    $("rHow").textContent = how;
    $("rLocal").hidden = !local || !url.startsWith(location.origin);
    $("remoteBox").showModal();
  }
  $("useOnPhone").onclick = () => {
    const q = new URLSearchParams({ ...(page === "robot" ? {} : { page }), remote: "1", ...(page === "garage" ? { way: $("gWayBle").getAttribute("aria-pressed") === "true" ? "ble" : "mqtt" } : page === "robot" ? { way: $("wayMqtt").getAttribute("aria-pressed") === "true" ? "mqtt" : "ble" } : {}) });
    const key = page === "garage" ? $("gKey").value.trim() : "";
    show(`${location.origin}/robot.html?${q}${key ? "#k=" + encodeURIComponent(key) : ""}`, TITLES[page], key ? "This square holds the key of the door: show it only to those who may open it." : "");
  };
  $("rClose").onclick = () => $("remoteBox").close();
  // ── Direct: the web page that the board itself serves on this WiFi ──
  const AT = "mf.direct.at";
  // "192.168.1.50", "robot.local", also with http:// or a port. "" when it is none.
  const boardUrl = (text) => {
    const at = text.trim().replace(/^http:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
    const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(:\d{1,5})?$/.exec(at);
    if (ip) return ip.slice(1, 5).every((n) => Number(n) < 256) ? `http://${at}/` : "";
    return /^[a-z0-9-]+\.local(:\d{1,5})?$/.test(at) ? `http://${at}/` : "";
  };
  const directUrl = () => {
    const url = boardUrl($("directAt").value);
    $("directSay").hidden = !!url;
    $("directSay").textContent = "Type the address as the board's screen shows it, such as 192.168.1.50.";
    try {
      if (url) localStorage.setItem(AT, $("directAt").value.trim());
    } catch {}
    return url;
  };
  try {
    $("directAt").value = localStorage.getItem(AT) || "";
  } catch {}
  $("directForm").onsubmit = (e) => {
    e.preventDefault();
    const url = directUrl();
    if (url) show(url, "This board", "", "Scan this with a phone on the same WiFi as the board. No login: the buttons are there at once.");
  };
  $("directOpen").onclick = () => {
    const url = directUrl();
    if (url) open(url, "_blank", "noopener");
  };
  // ── More screens: the control panels of the account ──
  const HIDDEN = /^(Phone robot|Robot over MQTT|Garage door$)/; // they have a screen of their own here
  async function more() {
    const box = $("moreList");
    try {
      const mine = (await api("control-panels")).filter((p) => !HIDDEN.test(p.name));
      const made = await api("control-panels/templates");
      box.replaceChildren();
      const card = (name, about, actions) => {
        const c = document.createElement("div");
        c.className = "screen";
        const b = document.createElement("b"), small = document.createElement("small"), row = document.createElement("div");
        b.textContent = name;
        small.textContent = about;
        row.className = "bar";
        for (const [text, act] of actions) {
          const x = document.createElement("button");
          x.type = "button";
          x.textContent = text;
          x.onclick = act;
          row.append(x);
        }
        c.append(b, small, row);
        box.append(c);
      };
      const at = (p) => `/controlpanel?panel=${encodeURIComponent(p.id)}&run=1`;
      for (const p of mine) card(p.name, p.device ? "Board: " + p.device : "Yours", [["Open", () => open(at(p), "_blank")], ["📱 Use on a phone", () => show(location.origin + at(p), p.name, "This screen was drawn for a wide display: turn the phone on its side.")]]);
      for (const t of made.filter((t) => !["phone-robot", "robot-mqtt", "garage-door"].includes(t.name) && !mine.some((p) => p.name === t.panel.name)))
        card(t.title, t.description, [["＋ Add to mine", async () => {
          try {
            await api("control-panels", t.panel);
            await more();
          } catch (e) {
            $("wrong").textContent = String(e.message || e);
            $("wrong").hidden = false;
          }
        }]]);
    } catch (e) {
      box.textContent = e.status === 403 ? "Log in first: the screens of your account then show here." : String(e.message || e);
    }
  }
  if (page === "more") more();
})();
