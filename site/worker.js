// Cloudflare Worker in front of the MiniNodeRed server.
// micrologiclink.com: "/" (and /welcome) shows the introduction page to everyone, every
// time: the slide show of how to use it and the news of public/news.txt. One click on
// Start (or Enter) opens the program, at /?guest or /?app: a refresh there stays in the
// program (public/splash.js sends a saved address of the program here first, once per
// tab). Everything else goes to the server through the tunnel. When the server or this PC is off, pages show "under maintenance" and the
// API answers 503 JSON, instead of Cloudflare's error 502 / 530.
// *.workers.dev: redirects to micrologiclink.com when the app answers, otherwise the
// same maintenance page (it reloads itself and moves on once the app is back).
const APP = "https://micrologiclink.com";
// What Cloudflare answers when the tunnel or the server behind it is down.
const DOWN = new Set([502, 504, 521, 522, 523, 524, 530]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname.endsWith(".workers.dev"))
      return (await appUp())
        ? Response.redirect(APP + url.pathname + url.search, 302)
        : maintenance(url);
    const cookies = request.headers.get("Cookie") || "";
    const loggedIn = /(?:^|;\s*)mf_session=/.test(cookies);
    if (url.pathname === "/welcome" || (url.pathname === "/" && !url.search))
      return html(intro(await appUp(), loggedIn));
    try {
      const res = await fetch(request);
      if (!DOWN.has(res.status)) return res;
      // 524: the server is up but took more than 100 s to start its answer (Cloudflare's
      // limit). It may still be working (an upload goes on): not "under maintenance".
      if (res.status === 524 && url.pathname.startsWith("/api/"))
        return new Response(
          JSON.stringify({
            error:
              "The server took longer than 100 seconds to answer (Cloudflare's limit), so this page stopped waiting. The job may still be running on the server: watch the console, and check the board before trying again.",
            stage: "timeout",
          }),
          { status: 504, headers: { "Content-Type": "application/json" } },
        );
    } catch {}
    return maintenance(url);
  },
};

// The login page is public, so it answers whenever the server runs.
async function appUp() {
  try {
    const res = await fetch(APP + "/login.html", {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    return !DOWN.has(res.status) && res.status < 500;
  } catch {
    return false;
  }
}

const html = (body, status = 200, headers = {}) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

function maintenance(url) {
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/sim/"))
    return new Response(
      JSON.stringify({ error: "Microflow is under maintenance. Please try again in a few minutes." }),
      { status: 503, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
    );
  return html(
    page(
      "Under maintenance",
      `<meta http-equiv="refresh" content="30" />`,
      `<main class="card center">
        <svg class="logo" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#1f6b52"/><path d="M128 0V512M0 128H512M256 0V512M0 256H512M384 0V512M0 384H512" stroke="#d4f5df" stroke-opacity="0.35" stroke-width="5"/><path d="M46.5 362.0A35 35 0 0 0 80.1 336.9L127.9 175.1A35 35 0 0 1 195.1 175.1L242.9 336.9A35 35 0 0 0 310.1 336.9L357.9 175.1A35 35 0 0 1 391.5 150.0h6a68 68 0 0 1 0 136H325.1" fill="none" stroke="#fff" stroke-width="42" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <h1>Under maintenance</h1>
        <p class="lead">Microflow is offline for a short while. This page checks again every 30 seconds and opens the app as soon as it is back.</p>
        <p class="status down"><span></span>Offline</p>
        <p><a class="button ghost" href="${APP}/welcome">About Microflow</a> <a class="button ghost" href="${APP}/manual/">Operation manual</a> <a class="button ghost" href="${APP}/video/microflow-how-to.mp4">How-to video</a></p>
      </main>`,
    ),
    503,
    { "Retry-After": "30" },
  );
}

// The how-to video (site/assets/video/, served by Cloudflare even while this PC is off).
// Closed by default: nothing is downloaded until the visitor opens it and presses play.
const HOWTO = `<p class="howto"><button type="button" class="howto-open" onclick="mfVideo(true)">&#9654; Watch how to use it <span>(3 min, English captions)</span></button> <a class="howto-open" href="/manual/">&#128214; User manual</a></p>
      <div class="howto-box" id="howto" hidden onclick="if (event.target === this) mfVideo(false)">
        <button type="button" class="howto-close" onclick="mfVideo(false)" aria-label="Close">&times;</button>
        <video id="howto-video" controls preload="none" playsinline poster="/video/poster.jpg" src="/video/microflow-how-to.mp4">
          <a href="/video/microflow-how-to.mp4">Download the video</a>
        </video>
      </div>
      <script>
        function mfVideo(open) {
          const box = document.getElementById("howto"), v = document.getElementById("howto-video");
          box.hidden = !open;
          document.body.style.overflow = open ? "hidden" : "";
          if (open) v.play().catch(() => {}); else v.pause();
        }
        addEventListener("keydown", (e) => { if (e.key === "Escape") mfVideo(false); });
      </script>`;

// The news above Start: public/news.txt on the server, so a change shows at once, without
// publishing this site again. Lines with # are notes; the first other line is the title.
// Nothing written, or the server off: no news box.
const NEWS = `<section class="news" id="news" aria-label="News" hidden></section>
      <script>
        fetch("/news.txt", { cache: "no-store" }).then((r) => (r.ok && /^text\\/plain/.test(r.headers.get("Content-Type")) ? r.text() : "")).then((t) => {
          const lines = t.replace(/^\\uFEFF/, "").split(/\\r?\\n/).map((l) => l.trim()).filter((l) => l && l[0] !== "#");
          if (!lines.length) return;
          const box = document.getElementById("news");
          lines.forEach((l, i) => {
            const p = document.createElement(i ? "p" : "h2");
            for (const part of l.split(/(https?:\\/\\/[^\\s]+)/)) {
              if (!/^https?:/.test(part)) { p.append(part); continue; }
              const a = document.createElement("a");
              a.href = a.textContent = part;
              a.target = "_blank";
              a.rel = "noopener";
              p.append(a);
            }
            box.append(p);
          });
          box.hidden = false;
        }).catch(() => {});
      </script>`;

// How to use it, a picture for each step (site/assets/guide/, screenshots of the program).
const GUIDE = [
  "Choose your board",
  "Click the parts you need",
  "The wiring and the program make themselves",
  "Choose what controls what",
  "Simulate: press the button, the LED comes on",
  "Tick what the chip should do: screen, MQTT, Bluetooth",
  "Plug in your board and press Upload",
  "Try it: press here, see it there",
  "Auto test checks it for you",
  "Save it in your browser, or export a file",
];
const GUIDE_MS = 2000; // each picture
const guideSrc = (i) => `/guide/${String(i + 1).padStart(2, "0")}.webp`;

// The slide show: it runs by itself, stops while the mouse is on it or once someone takes
// over, and fetches a picture only when it is next.
const guide = () => `<section class="guide" id="guide" aria-roledescription="carousel" aria-label="How to use Microflow">
      <div class="guide-frame"><img id="guide-img" src="${guideSrc(0)}" width="1280" height="720" alt="${GUIDE[0]}" /></div>
      <p class="guide-says"><b id="guide-n">1</b><span id="guide-text">${GUIDE[0]}</span></p>
      <div class="guide-bar">
        <button type="button" id="guide-back" aria-label="Previous">‹</button>
        <span class="guide-dots">${GUIDE.map((t, i) => `<button type="button" data-i="${i}" aria-label="Step ${i + 1}: ${t}"${i ? "" : ' aria-current="true"'}></button>`).join("")}</span>
        <button type="button" id="guide-next" aria-label="Next">›</button>
        <button type="button" id="guide-play" aria-label="Pause">⏸</button>
      </div>
    </section>
    <script>
      (() => {
        const says = ${JSON.stringify(GUIDE)}, $ = (id) => document.getElementById(id);
        const src = (i) => "/guide/" + String(i + 1).padStart(2, "0") + ".webp";
        const pics = [], dots = [...document.querySelectorAll(".guide-dots button")];
        const pic = (i) => (pics[i] ||= Object.assign(new Image(), { src: src(i) }));
        let at = 0, run = !matchMedia("(prefers-reduced-motion: reduce)").matches, held = false, since = Date.now();
        const show = (i) => {
          at = (i + says.length) % says.length;
          since = Date.now();
          $("guide-img").src = pic(at).src;
          $("guide-img").alt = $("guide-text").textContent = says[at];
          $("guide-n").textContent = at + 1;
          dots.forEach((d, k) => (k === at ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")));
          pic((at + 1) % says.length);
        };
        const play = (on) => {
          run = on;
          since = Date.now();
          $("guide-play").textContent = on ? "⏸" : "▶";
          $("guide-play").setAttribute("aria-label", on ? "Pause" : "Play");
        };
        const by = (i) => (play(false), show(i));
        $("guide-back").onclick = () => by(at - 1);
        $("guide-next").onclick = () => by(at + 1);
        $("guide-play").onclick = () => play(!run);
        dots.forEach((d, i) => (d.onclick = () => by(i)));
        const frame = document.querySelector(".guide-frame");
        frame.onpointerenter = (e) => (held = e.pointerType === "mouse");
        frame.onpointerleave = () => ((held = false), (since = Date.now()));
        let x = null; // a finger moves it
        frame.ontouchstart = (e) => (x = e.touches[0].clientX);
        frame.ontouchend = (e) => {
          const d = e.changedTouches[0].clientX - x;
          if (Math.abs(d) > 40) by(at + (d < 0 ? 1 : -1));
        };
        // This tab has seen the introduction: the program opens at once, without its own
        // opening screen (public/splash.js).
        try { sessionStorage.setItem("mf.intro", "1"); } catch {}
        // An Android phone goes to the page made for it: choose a program and upload it.
        addEventListener("DOMContentLoaded", () => {
          const ua = navigator.userAgent, note = document.querySelector(".note");
          if (/Android/.test(ua) && $("start")) {
            $("start").href = "/mobile.html";
            note.textContent = "No login. On this phone you choose a program and upload it to the board by USB, in Chrome. To make your own program, use a computer.";
          } else if (/iPhone|iPad|iPod/.test(ua)) note.textContent = "No login. An iPhone or iPad cannot upload to a board: use an Android phone, or Chrome or Edge on a computer.";
        });
        // Enter starts too (on another button or link it does what that one does).
        document.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.target.closest("a, button, video") && $("howto").hidden) $("start")?.click();
        });
        play(run);
        pic(1);
        setInterval(() => run && !held && !document.hidden && Date.now() - since >= ${GUIDE_MS} && pic((at + 1) % says.length).complete && show(at + 1), 100);
      })();
    </script>`;

function intro(up, loggedIn = false) {
  return page(
    "Microflow",
    `<meta name="description" content="Design ESP32 and ESP8266 programs as a picture, simulate them, and upload them from your browser. No login." />`,
    `<main class="hero">
      <div class="brand"><svg class="logo" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#1f6b52"/><path d="M128 0V512M0 128H512M256 0V512M0 256H512M384 0V512M0 384H512" stroke="#d4f5df" stroke-opacity="0.35" stroke-width="5"/><path d="M46.5 362.0A35 35 0 0 0 80.1 336.9L127.9 175.1A35 35 0 0 1 195.1 175.1L242.9 336.9A35 35 0 0 0 310.1 336.9L357.9 175.1A35 35 0 0 1 391.5 150.0h6a68 68 0 0 1 0 136H325.1" fill="none" stroke="#fff" stroke-width="42" stroke-linecap="round" stroke-linejoin="round"/></svg><h1>Microflow</h1></div>
      <p class="lead">Make a program for your ESP32 or ESP8266 board without typing code.</p>
      ${NEWS}
      <p class="actions">${
        up
          ? `<a class="button big" id="start" href="${loggedIn ? "/?app" : "/?guest"}">Start ▸</a>`
          : `<span class="button big off">Back soon: under maintenance</span>`
      }</p>
      ${guide()}
      <p class="note">No login. Your programs stay in your own browser. To upload to a board, use Chrome or Edge on a computer.</p>
      ${HOWTO}
    </main>
    <footer><a href="/manual/">Manual</a> · <a href="/pwa/">Phone panel</a> · <a href="/login.html?next=%2F%3Fapp">Log in</a><br />Microflow v2.1.0 · updated 22 December 2026 · © 2026 Maxtron USA. All rights reserved.</footer>`,
  );
}

function page(title, head, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
${head}
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Crect width='512' height='512' rx='112' fill='%231f6b52'/%3E%3Cpath d='M128 0V512M0 128H512M256 0V512M0 256H512M384 0V512M0 384H512' stroke='%23d4f5df' stroke-opacity='0.35' stroke-width='5'/%3E%3Cpath d='M46.5 362.0A35 35 0 0 0 80.1 336.9L127.9 175.1A35 35 0 0 1 195.1 175.1L242.9 336.9A35 35 0 0 0 310.1 336.9L357.9 175.1A35 35 0 0 1 391.5 150.0h6a68 68 0 0 1 0 136H325.1' fill='none' stroke='%23fff' stroke-width='42' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E" />
<style>
:root {
  --bg: #f4f7f2; --card: #ffffff; --ink: #172f27; --muted: #52665b;
  --accent: #236c55; --hero: #193d32; --hero-ink: #eaf5e3; --lime: #c3e7aa;
  --line: #d5e0d7; --up: #2f9e5b; --down: #c77a1c;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0f1d18; --card: #16271f; --ink: #e3eee6; --muted: #9db3a6; --line: #26392f; --accent: #7cc69d; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 "DM Sans", system-ui, sans-serif; }
h1, h2 { font-family: "Space Grotesk", system-ui, sans-serif; line-height: 1.2; }
.hero { background: radial-gradient(circle at 50% 30%, #24584a, var(--hero) 70%); color: var(--hero-ink); text-align: center; padding: 20px 16px 40px; }
.hero h1 { font-size: clamp(36px, 7vw, 56px); margin: 0; }
.lead { max-width: 620px; margin: 14px auto 0; font-size: 18px; color: inherit; opacity: 0.9; }
.logo { width: 84px; height: 84px; margin: 0 auto 18px; display: block; filter: drop-shadow(0 6px 14px #0005); }
.status { display: inline-flex; align-items: center; gap: 8px; margin: 22px 0 0; padding: 4px 14px; border-radius: 99px; background: #ffffff1a; font-size: 14px; font-weight: 500; }
.status span { width: 9px; height: 9px; border-radius: 50%; background: var(--up); box-shadow: 0 0 0 3px #2f9e5b40; }
.status.down span { background: var(--down); box-shadow: 0 0 0 3px #c77a1c40; }
.actions { margin: 16px 0 0; }
.button { display: inline-block; padding: 12px 26px; border-radius: 10px; background: var(--lime); color: #12301f; font-weight: 700; text-decoration: none; }
.button:hover { filter: brightness(1.06); }
.button.off { opacity: 0.45; cursor: not-allowed; }
.button.ghost { background: transparent; color: var(--accent); border: 1px solid var(--line); }
.button.ghost.light { color: var(--hero-ink); border-color: #ffffff55; margin-left: 8px; }
.note { max-width: 520px; margin: 16px auto 0; font-size: 14px; opacity: 0.75; }
.hero .note a { color: var(--lime); }
.brand { display: flex; align-items: center; justify-content: center; gap: 14px; }
.brand .logo { width: 52px; height: 52px; margin: 0; }
.brand h1 { font-size: clamp(28px, 5vw, 40px); }
.guide { max-width: 860px; margin: 22px auto 0; }
.guide-frame { width: min(100%, calc(46vh * 16 / 9)); margin: 0 auto; border-radius: 14px; overflow: hidden; background: #0d211b; box-shadow: 0 12px 40px #0007; }
.guide-frame img { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; }
.guide-says { display: flex; align-items: center; justify-content: center; gap: 12px; min-height: 2.6em; margin: 14px 0 0; font-size: clamp(17px, 2.6vw, 22px); font-weight: 700; line-height: 1.3; }
.guide-says b { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--lime); color: #12301f; font-size: 16px; }
.guide-bar { display: flex; align-items: center; justify-content: center; gap: 10px; }
.guide-bar > button { width: 40px; height: 40px; border: 0; border-radius: 50%; background: #ffffff1a; color: inherit; font-size: 20px; line-height: 1; cursor: pointer; }
.guide-bar > button:hover { background: #ffffff33; }
.guide-dots { display: flex; }
.guide-dots button { width: 22px; height: 28px; padding: 0; border: 0; background: none; cursor: pointer; }
.guide-dots button::before { content: ""; display: block; width: 10px; height: 10px; margin: auto; border-radius: 50%; background: #ffffff55; }
.guide-dots button[aria-current]::before { background: var(--lime); }
.button.big { padding: 12px 54px; font-size: 21px; }
.news { max-width: 620px; margin: 14px auto 0; padding: 14px 20px; border-radius: 12px; background: #ffffff14; border: 1px solid #ffffff33; overflow-wrap: anywhere; }
.news[hidden] { display: none; }
.news h2 { margin: 0; font-size: 19px; color: var(--lime); }
.news p { margin: 6px 0 0; }
.news a { color: var(--lime); }
footer a { color: var(--accent); }
.howto { margin: 22px 0 0; }
.howto-open { display: inline-block; margin: 4px; text-decoration: none; cursor: pointer; padding: 10px 22px; border-radius: 10px; border: 1px solid #ffffff55; background: transparent; color: var(--hero-ink); font: 700 16px "DM Sans", system-ui, sans-serif; }
.howto-open span { font-weight: 400; opacity: 0.75; }
.howto-open:hover { background: #ffffff14; }
/* The video opens over the page, as large as the window allows (16:9). */
.howto-box { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; background: #000000e0; padding: 2vh 2vw; }
.howto-box[hidden] { display: none; }
.howto-box video { width: min(96vw, calc(92vh * 16 / 9)); aspect-ratio: 16 / 9; background: #000; border-radius: 10px; box-shadow: 0 10px 40px #000a; }
.howto-close { position: absolute; top: 12px; right: 16px; width: 44px; height: 44px; border: 0; border-radius: 50%; background: #ffffff22; color: #fff; font-size: 30px; line-height: 1; cursor: pointer; }
.howto-close:hover { background: #ffffff44; }
footer { text-align: center; color: var(--muted); font-size: 13px; padding: 40px 16px; }
.center { max-width: 520px; margin: 12vh auto; text-align: center; }
.card .lead { color: var(--muted); font-size: 16px; }
.card .status { background: var(--bg); }
</style>
</head>
<body>
${body}
</body>
</html>`;
}
