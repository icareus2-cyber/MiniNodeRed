// In the page's head: a window of 🧪 Test (?pane=A, pair.js) has its look before anything is
// drawn, its program and its test side by side from the start (&show=1, pairpage.js).
if (window.parent !== window && /[?&]pane=[AB]\b/.test(location.search)) {
  document.documentElement.classList.add("pane");
  if (/[?&]show=1\b/.test(location.search)) document.documentElement.classList.add("pane-flow");
}
// The test's share of the width, as it was dragged last (pair.js setTest).
try {
  const share = Number(localStorage.getItem("mf.paneTestWide"));
  if (share) document.documentElement.style.setProperty("--pane-side", Math.min(80, Math.max(20, share)) + "vw");
} catch {}
