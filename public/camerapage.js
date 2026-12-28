// ── A camera and a web page belong together ─────────────────────────────────
// A Web page box that still has its first page shows the camera as soon as the board has
// one: the page then loads the newest picture again and again. A page you changed stays yours.
const CAMERA_PAGE_ID = /src = "camera\/([A-Za-z0-9_-]+)\.jpg\?/;
const cameraPage = (id) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Camera</title>
<style>
  body { font: 16px system-ui, sans-serif; margin: 0; background: #14201a; color: #e8efe9; text-align: center; }
  h1 { font-size: 18px; margin: 12px; }
  #view img { width: 100%; max-width: 960px; display: block; margin: 0 auto; }
  #state { color: #a9bcae; margin: 10px; }
</style>
</head>
<body>
<h1>Camera</h1>
<div id="view"></div>
<p id="state">Waiting for the first picture…</p>
<script>
// Loads the newest picture; when it is there, shows it and asks for the next one.
function next() {
  const img = new Image();
  img.alt = "Newest picture from the camera";
  img.onload = () => {
    document.getElementById("view").replaceChildren(img);
    document.getElementById("state").textContent = img.naturalWidth + " × " + img.naturalHeight + " · " + new Date().toLocaleTimeString();
    setTimeout(next, 100);
  };
  img.onerror = () => {
    document.getElementById("state").textContent = "No picture yet, or the board does not answer. Trying again…";
    setTimeout(next, 1000);
  };
  img.src = "camera/${id}.jpg?t=" + Date.now(); // on the board: /camera/${id}.jpg
}
next();
</script>
</body>
</html>`;
// Is it a page nobody changed: the first page, or one made here?
function pageUntouched(html, first) {
  const id = CAMERA_PAGE_ID.exec(html || "")?.[1];
  return html === first || (!!id && html === cameraPage(id));
}
// The Web pages follow the camera. first: the page a new Web page box has. → changed?
function syncCameraPages(nodes, first) {
  const cam = nodes.find((n) => n.type === "camera");
  let any = false;
  for (const n of nodes) {
    if (n.type !== "web-page" || !pageUntouched(n.config.html, first)) continue;
    const want = cam ? cameraPage(cam.id) : first;
    if (n.config.html !== want) (n.config.html = want), (any = true);
  }
  return any;
}
if (typeof module !== "undefined") module.exports = { cameraPage, pageUntouched, syncCameraPages };
