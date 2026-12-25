// ── ✎ Edit · 🧪 Test · ◫ Both · ⧉ Own window ──
// The Test board page (pair.html) lives beside the flow in this page: a tab switches, Both
// shows them side by side with a grip between them, and ⧉ lifts it into a window of its own
// for a second monitor. Switching never loads it again, so its boards stay connected and
// their terminals keep their text. Saving the project here changes it there (pairpage.js).
const DOCK_WIDTH = "mf.dockWidth"; // the test side's share of the width, in percent
const dock = { view: "edit", frame: null, win: null, timer: 0 };
const dockChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("microflow-dock") : null;
const dockShare = (percent) => Math.min(75, Math.max(25, Number(percent) || 45));
const dockFloats = () => !!dock.win && !dock.win.closed;
// Called when a project is saved (app.js): the test page shows the new version.
const dockSaved = (id) => !PANE && dockChannel?.postMessage({ saved: id });

if (!PANE) {
  const box = $("testDock");
  const setWidth = (percent) => document.body.style.setProperty("--dock-share", dockShare(percent) + "%");
  let width = 45;
  try {
    width = dockShare(localStorage.getItem(DOCK_WIDTH));
  } catch {}
  setWidth(width);

  const show = (view) => {
    // Side by side there is no room for the Device panel: it folds away («), and opens over
    // the canvas. Afterwards it is as it was.
    const body = document.body.classList;
    if (view === "both" && dock.view !== "both") {
      dock.panel = body.contains("inspector-hidden");
      body.add("inspector-hidden");
    } else if (view !== "both" && dock.view === "both") body.toggle("inspector-hidden", dock.panel);
    dock.view = view;
    document.body.classList.toggle("dock-both", view === "both");
    document.body.classList.toggle("dock-test", view === "test");
    document.body.classList.toggle("test-beside", view === "both" || dockFloats());
    for (const [id, on] of [["tabEdit", view === "edit" && !dockFloats()], ["tabTest", view === "test"], ["tabBoth", view === "both"], ["tabFloat", dockFloats()]])
      $(id).setAttribute("aria-pressed", String(on));
    $("tabFloat").textContent = dockFloats() ? "⧉ Put back" : "⧉ Own window";
    window.dispatchEvent(new Event("resize")); // the canvas draws its links for the new width
    dock.frame?.contentWindow?.pageLayout?.();
  };
  const shows = (w) => {
    try {
      const q = new URLSearchParams(w.location.search);
      return w.location.pathname === "/pair.html" && [q.get("a"), q.get("b")].includes(flow.id);
    } catch {
      return false;
    }
  };
  // This page's own connection goes: one page at a time can use a board's port.
  const letGo = async () => {
    if ($("upload").disabled) throw Error("An upload is running: wait for it to finish.");
    if (emuActive) await stopEmulation().catch(() => {});
    for (const m of [...openMonitors]) await m.disconnect().catch(() => {});
  };
  // The test page's boards too, before it is closed or put elsewhere.
  const freePage = async (w) => {
    try {
      await Promise.race([w?.pageLetGo?.(), new Promise((r) => setTimeout(r, 3000))]);
    } catch {}
  };
  async function putFrame(url) {
    await letGo();
    await freePage(dock.frame?.contentWindow);
    dock.frame?.remove();
    dock.frame = Object.assign(el("iframe"), { title: "Test board", allow: "serial; clipboard-write; autoplay; screen-wake-lock", src: url + "&in=1" });
    box.append(dock.frame);
  }
  // url: which boards and how (pair.js); "" = the project on screen, real boards if possible.
  window.dockOpen = async (view, url = "") => {
    if (dockFloats() && view !== "edit") {
      if (url) dock.win.location.href = url + "&in=2";
      return dock.win.focus();
    }
    if (view !== "edit") {
      const page = dock.frame?.contentWindow;
      if (dock.frame) show(view); // at once: what is there stays there
      const to = url || (await boardsUrl()); // saves the project first
      // Never loaded again by switching. Only when another project was opened in the editor
      // meanwhile (or asked for) does the test page change to that one.
      if (!dock.frame) await putFrame(to);
      else if (url || (dock.project !== flow.id && !shows(page))) {
        await letGo();
        if (page.pageGo) await page.pageGo(to);
        else await putFrame(to);
      }
      dock.project = flow.id;
    }
    show(view);
  };
  // From the test page (docked or in its own window): ✎ Edit of a side.
  window.dockEdit = attempt(async (id) => {
    if (id && id !== flow.id && (await loadFlow(id)) === false) return;
    dock.project = flow.id; // the test page has it already
    if (dock.view === "test") show("edit");
    window.focus();
  });
  window.dockBack = attempt(async () => {
    const url = dockFloats() && dock.win.location.pathname === "/pair.html" ? dock.win.location.pathname + dock.win.location.search : "";
    if (dockFloats()) {
      await freePage(dock.win);
      dock.win.close();
    }
    dock.win = null;
    clearInterval(dock.timer);
    await new Promise((r) => setTimeout(r, 600)); // its ports are let go
    await dockOpen("both", url.replace(/&in=\d/, ""));
  });
  const float = async () => {
    // Opened at once, while the click still counts for the browser; its address follows.
    const w = window.open("about:blank", "microflowTest", "popup=yes,width=1100,height=850");
    if (!w) throw Error("The browser blocked the window: allow pop-ups for this page, and press ⧉ again.");
    try {
      const inside = dock.frame && shows(dock.frame.contentWindow) ? "/pair.html" + dock.frame.contentWindow.location.search : "";
      const url = (inside || (await boardsUrl())).replace(/&in=\d/, "");
      await letGo();
      await freePage(dock.frame?.contentWindow);
      dock.frame?.remove();
      dock.frame = null;
      w.location.href = url + "&in=2";
    } catch (e) {
      w.close();
      throw e;
    }
    dock.win = w;
    show("edit");
    clearInterval(dock.timer);
    dock.timer = setInterval(() => dockFloats() || (clearInterval(dock.timer), (dock.win = null), show(dock.view)), 1000);
    // A second monitor: straight to it, when the browser may know the monitors.
    if (window.screen.isExtended && window.getScreenDetails)
      try {
        const { screens, currentScreen } = await window.getScreenDetails();
        const other = screens.find((s) => s !== currentScreen);
        if (other) {
          w.moveTo(other.availLeft, other.availTop);
          w.resizeTo(other.availWidth, other.availHeight);
        }
      } catch {} // not allowed: drag it there
  };
  $("tabEdit").onclick = attempt(() => dockOpen("edit"));
  $("tabTest").onclick = attempt(() => dockOpen("test"));
  $("tabBoth").onclick = attempt(() => dockOpen("both"));
  $("tabFloat").onclick = attempt(() => (dockFloats() ? dockBack() : float()));

  // The grip: drag it, or ← → when it has the focus; a double click puts it back.
  const grip = $("dockGrip");
  const keep = (percent) => {
    width = dockShare(percent);
    setWidth(width);
    grip.setAttribute("aria-valuenow", String(Math.round(width)));
    window.dispatchEvent(new Event("resize"));
    try {
      localStorage.setItem(DOCK_WIDTH, String(width));
    } catch {}
  };
  grip.onpointerdown = (event) => {
    grip.setPointerCapture(event.pointerId);
    document.body.classList.add("dock-drag"); // the frame would swallow the pointer
    const area = box.parentElement.getBoundingClientRect();
    grip.onpointermove = (e) => setWidth((width = dockShare(((area.right - e.clientX) / area.width) * 100)));
    grip.onpointerup = grip.onpointercancel = () => {
      grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
      document.body.classList.remove("dock-drag");
      keep(width);
    };
  };
  grip.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    keep(width + (e.key === "ArrowLeft" ? 2 : -2));
  };
  grip.ondblclick = () => keep(45);
  show("edit");
}
if (typeof module !== "undefined") module.exports = { dockShare };
