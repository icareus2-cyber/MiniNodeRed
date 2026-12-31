// The top line of every page: ☰ with the same menu, and Microflow, in the same place and of
// the same height (30 px) as in the editor (public/index.html, moremenu.js). The page's own
// buttons stand on the line under it.
// Not there: in a frame (the floating help), on a phone that is a remote control
// (&remote=1), and in the Windows program of a panel (it has no server to go to).
(() => {
  if (window !== window.top || new URLSearchParams(location.search).get("remote") === "1") return;
  const openWindow = window.open.bind(window); // (control.js has an open() of its own)
  // [sign, text, page, its window] opens a page; [sign, text, id] is a tool of the editor.
  const ITEMS = [
    ["✎", "Editor", "", "microflow-editor"],
    ["⌁", "Devices", "devices"],
    ["⧗", "Build and upload history", "deployments"],
    ["⇄", "MQTT broker board", "brokerBoard"],
    ["🎛", "Control panels", "/controlpanel", "microflow-control"],
    ["🎮", "Remote control", "/robot.html", "microflow-robot"],
    ["🔗", "Phone links", "/phonelinks", "microflow-phones"],
    ["🚩", "Tours and road trips", "/trips", "microflow-trips"],
    ["🩺", "Board Doctor", "/diagnostic", "microflow-doctor"],
    ["🧰", "Remote Installer", "remoteInstaller"],
    ["⚙", "Settings", "settings"],
  ];
  const here = { "/controlpanel": /^\/controlpanel/, "/robot.html": /^\/robot\.html/, "/phonelinks": /^\/phonelinks/, "/trips": /^\/trips/, "/diagnostic": /^\/(diagnostic|doctor)/ };
  const mine = ITEMS.find((i) => here[i[2]]?.test(location.pathname));
  if (mine) window.name = mine[3]; // chosen again anywhere: this window, not another one
  const style = document.createElement("style");
  style.textContent = `
.mfTop { justify-content: flex-start; gap: 0; position: sticky; top: 0; z-index: 60; display: flex; flex: none; align-items: center; box-sizing: border-box; width: 100%; height: 30px; padding: 0 14px; border-bottom: 1px solid #d8dfd8; background: #fff; color: #17302a; font: 14px/1 "DM Sans", system-ui, sans-serif; }
.mfTop button { flex: none; width: auto; min-width: 0; min-height: 0; height: 28px; margin: 0 8px 0 0; padding: 3px 9px; border: 0; border-radius: 6px; background: transparent; color: #17302a; font: 19px/1 system-ui, sans-serif; cursor: pointer; }
.mfTop button:hover { background: #e2f0e4; }
.mfTop a { flex: none; width: auto; margin: 0; padding: 0; display: inline-flex; align-items: center; min-height: 0; gap: 0; color: #17302a; text-decoration: none; font: 700 17px/1 "Space Grotesk", "DM Sans", system-ui, sans-serif; letter-spacing: -1px; }
.mfTop img { width: 24px; height: 24px; margin-right: 8px; border-radius: 0; }
.mfTop a i { color: #77ad52; font-style: normal; }
.mfTop :focus-visible, .mfMenu :focus-visible { outline: 2px solid #459577; outline-offset: -2px; }
.mfMenu { position: fixed; z-index: 3000; display: grid; min-width: 230px; max-height: calc(100vh - 44px); padding: 6px; overflow-y: auto; border: 1px solid #d8dfd8; border-radius: 10px; background: #fff; box-shadow: 0 10px 30px rgb(0 0 0 / 20%); }
.mfMenu[hidden] { display: none; }
.mfMenu button { width: auto; justify-content: flex-start; display: flex; align-items: center; gap: 12px; min-height: 0; margin: 0; padding: 9px 12px; border: 0; border-radius: 8px; background: transparent; color: #17302a; font: 14px/1.4 "DM Sans", system-ui, sans-serif; text-align: left; cursor: pointer; }
.mfMenu button:hover, .mfMenu button:focus-visible { background: #e2f0e4; }
.mfMenu button[aria-current] { background: #edf4ea; font-weight: 700; }
.mfMenu span { width: 22px; font-size: 17px; text-align: center; }
/* The logo is on the top line now; the second line has one height on all pages. */
.mfTop ~ header .brand-logo, .mfTop ~ header .brand > b, .mfTop ~ header > a > img { display: none; }
.mfTop ~ header, #top > header.bar { box-sizing: border-box; min-height: 52px; padding-top: 5px; padding-bottom: 5px; }
body.full .mfTop { display: none; }
@media print { .mfTop { display: none; } }`;
  document.head.append(style);
  document.documentElement.classList.add("hasTop");
  const bar = document.createElement("div"), open = document.createElement("button"), home = document.createElement("a"), menu = document.createElement("div");
  bar.className = "mfTop";
  open.type = "button";
  open.textContent = "☰";
  open.title = "Menu: the editor and every other page of Microflow";
  open.setAttribute("aria-label", "Menu");
  open.setAttribute("aria-haspopup", "menu");
  open.setAttribute("aria-expanded", "false");
  home.href = "/?app";
  home.title = "To the editor";
  home.innerHTML = '<img src="/favicon.svg?v=51" alt="">microflow<i>.</i>';
  bar.append(open, home);
  menu.className = "mfMenu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  // The window of that name when it is open (it is not loaded again: nothing typed is lost).
  function go(url, name, act) {
    if (name === window.name && !act) return;
    const w = openWindow("", name);
    if (!w) return void (location.href = url);
    let blank = true;
    try {
      blank = w.location.href === "about:blank";
      if (!blank && act && w.document.getElementById(act)) w.document.getElementById(act).click();
      else if (!blank && act) blank = true;
    } catch {}
    if (blank) w.location.href = url;
    w.focus();
  }
  for (const item of ITEMS) {
    const [sign, text, what, name] = item, b = document.createElement("button"), s = document.createElement("span");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    s.textContent = sign;
    s.setAttribute("aria-hidden", "true");
    b.append(s, text);
    if (item === mine) b.setAttribute("aria-current", "page");
    b.onclick = () => (what.startsWith("/") ? go(what, name) : go("/?app" + (what ? "&do=" + what : ""), "microflow-editor", what));
    menu.append(b);
  }
  home.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go("/?app", "microflow-editor");
  };
  const show = (on) => {
    menu.hidden = !on;
    open.setAttribute("aria-expanded", String(on));
    if (!on) return;
    const at = open.getBoundingClientRect();
    menu.style.left = at.left + "px";
    menu.style.top = at.bottom + 4 + "px";
    menu.querySelector("button").focus();
  };
  open.onclick = () => show(menu.hidden);
  menu.addEventListener("click", () => show(false));
  document.addEventListener("pointerdown", (e) => menu.hidden || menu.contains(e.target) || open.contains(e.target) || show(false));
  addEventListener("blur", () => show(false));
  document.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    const all = [...menu.children], step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      e.stopImmediatePropagation(); // (on the Robot page the arrows drive)
      all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
    } else if (e.key === "Escape") {
      e.stopImmediatePropagation();
      show(false);
      open.focus();
    }
  }, true);
  (document.getElementById("top") || document.body).prepend(bar); // (Board Doctor keeps its top in view itself)
  document.body.append(menu);
})();
