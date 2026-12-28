// Cloudflare Worker in front of the MiniNodeRed server.
// micrologiclink.com: "/" shows the introduction page to visitors who are not logged
// in (and /welcome to everyone); everything else goes to the server through the
// tunnel. When the server or this PC is off, pages show "under maintenance" and the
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
    const loggedIn = /(?:^|;\s*)mf_session=/.test(request.headers.get("Cookie") || "");
    if (url.pathname === "/welcome" || (url.pathname === "/" && !url.search && !loggedIn))
      return html(intro(await appUp()));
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

function intro(up) {
  return page(
    "Microflow",
    "",
    `<header class="hero">
      <svg class="logo" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#1f6b52"/><path d="M128 0V512M0 128H512M256 0V512M0 256H512M384 0V512M0 384H512" stroke="#d4f5df" stroke-opacity="0.35" stroke-width="5"/><path d="M46.5 362.0A35 35 0 0 0 80.1 336.9L127.9 175.1A35 35 0 0 1 195.1 175.1L242.9 336.9A35 35 0 0 0 310.1 336.9L357.9 175.1A35 35 0 0 1 391.5 150.0h6a68 68 0 0 1 0 136H325.1" fill="none" stroke="#fff" stroke-width="42" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <h1>Microflow</h1>
      <p class="lead">Design ESP8266 and ESP32 programs as a visual flow. Microflow turns them into native Arduino C++, uploads them, and helps you debug them live.</p>
      <p class="status ${up ? "up" : "down"}"><span></span>${up ? "Online" : "Under maintenance: back soon"}</p>
      <p class="actions">
        ${
          up
            ? `<a class="button" href="/?guest">Try it as a guest</a> <a class="button ghost light" href="/login.html?next=%2F">Log in</a>`
            : `<span class="button off">Try it as a guest</span>`
        }
      </p>
      <p class="note">No account needed: guests design, compile and download firmware, and keep their flows in their own browser. Log in to save on the server and upload to the boards here.</p>
      <p class="note"><a href="/manual/">Operation manual</a> · <a href="/pwa/">Phone panel</a></p>
      ${HOWTO}
    </header>
    <section class="steps">
      <article><b>1</b><h2>Design</h2><p>Drag nodes for pins, timers, logic, displays, sensors and MQTT, and wire them into a flow.</p></article>
      <article><b>2</b><h2>Compile &amp; upload</h2><p>The flow becomes a lean Arduino sketch, uploaded over USB, Web Serial or remote update.</p></article>
      <article><b>3</b><h2>Debug</h2><p>Watch values live over MQTT, drive inputs from the PC, or simulate the whole board on screen.</p></article>
    </section>
    <section class="boards">
      <h2>Boards</h2>
      <p>ESP8266 (NodeMCU) · ESP32, S3, C3, C6 · Freenove S3 CAM · TTGO T-Display · Heltec</p>
      <p class="muted">Each board comes with ready-made input, output and analog tests in the Examples tab.</p>
    </section>
    <footer>Microflow v2.1.0 · updated 22 December 2026 · Small chip. Big ideas.<br />© 2026 Maxtron USA. All rights reserved.</footer>`,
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
.hero { background: radial-gradient(circle at 50% 30%, #24584a, var(--hero) 70%); color: var(--hero-ink); text-align: center; padding: 72px 16px 64px; }
.hero h1 { font-size: clamp(36px, 7vw, 56px); margin: 0; }
.lead { max-width: 620px; margin: 14px auto 0; font-size: 18px; color: inherit; opacity: 0.9; }
.logo { width: 84px; height: 84px; margin: 0 auto 18px; display: block; filter: drop-shadow(0 6px 14px #0005); }
.status { display: inline-flex; align-items: center; gap: 8px; margin: 22px 0 0; padding: 4px 14px; border-radius: 99px; background: #ffffff1a; font-size: 14px; font-weight: 500; }
.status span { width: 9px; height: 9px; border-radius: 50%; background: var(--up); box-shadow: 0 0 0 3px #2f9e5b40; }
.status.down span { background: var(--down); box-shadow: 0 0 0 3px #c77a1c40; }
.actions { margin: 26px 0 0; }
.button { display: inline-block; padding: 12px 26px; border-radius: 10px; background: var(--lime); color: #12301f; font-weight: 700; text-decoration: none; }
.button:hover { filter: brightness(1.06); }
.button.off { opacity: 0.45; cursor: not-allowed; }
.button.ghost { background: transparent; color: var(--accent); border: 1px solid var(--line); }
.button.ghost.light { color: var(--hero-ink); border-color: #ffffff55; margin-left: 8px; }
.note { max-width: 520px; margin: 16px auto 0; font-size: 14px; opacity: 0.75; }
.hero .note a { color: var(--lime); }
.steps { max-width: 1000px; margin: -32px auto 0; padding: 0 16px; display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.steps article, .boards, .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 22px; }
.steps b { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--accent); color: var(--card); font-size: 14px; }
.steps h2 { margin: 12px 0 6px; font-size: 20px; }
.steps p, .boards p { margin: 0; color: var(--muted); }
.boards { max-width: 1000px; margin: 16px auto 0; }
.boards h2 { margin: 0 0 8px; font-size: 20px; }
.boards .muted { margin-top: 8px; font-size: 14px; }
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
@media (max-width: 640px) { .boards { margin: 16px 16px 0; } }
</style>
</head>
<body>
${body}
</body>
</html>`;
}
