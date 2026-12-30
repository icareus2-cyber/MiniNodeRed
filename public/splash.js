// Introduction page: shown for 5 s when the app opens, then fades out to the
// editor (which loads behind it meanwhile). Skip, Esc, Enter or a click on the
// background closes it early.
(() => {
  const splash = document.getElementById("splash");
  if (!splash) return;
  // Once per tab, and never on the way to a project (◀ Back to editing, ✎ Edit, a link):
  // then the editor is wanted at once.
  const asked = [...new URLSearchParams(location.search).keys()];
  let seen = asked.includes("flow") || asked.includes("do"); // (do: a tool from ☰ of another page)
  try {
    seen ||= sessionStorage.getItem("mf.intro") === "1";
    // On the website, a saved address of the program (/?guest, /?app) opened in a new tab
    // shows the introduction page with the news first (site/worker.js); its Start comes
    // back here. A refresh stays, and so does a link with more in it (?flow=, ?brokerBoard=).
    if (!seen && location.hostname === "micrologiclink.com" && asked.length && asked.every((k) => k === "guest" || k === "app"))
      return location.replace("/");
    sessionStorage.setItem("mf.intro", "1");
  } catch {}
  if (seen) return splash.remove();
  const close = () => {
    if (splash.classList.contains("leaving")) return;
    clearTimeout(timer);
    document.removeEventListener("keydown", onKey);
    splash.classList.add("leaving");
    setTimeout(() => splash.remove(), 500);
  };
  const onKey = (e) => {
    if (e.key === "Escape" || e.key === "Enter") close();
  };
  const timer = setTimeout(close, 5000);
  document.getElementById("splashSkip").onclick = close;
  splash.onclick = (e) => e.target === splash && close();
  document.addEventListener("keydown", onKey);
  document.getElementById("splashSkip").focus();
})();
