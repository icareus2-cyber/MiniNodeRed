// Board Doctor's Two boards tab: two boards joined by wires, checked by the server
// (POST /api/doctor/pair, lib/pairtest.js), which opens both USB ports itself.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) k in e ? (e[k] = v) : e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  const KEY = "mf.doctor.pair";
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {};
    } catch {
      return {};
    }
  })();
  const remember = () => localStorage.setItem(KEY, JSON.stringify({ a: $("pairA").value, b: $("pairB").value, expect: $("pairExpect").value, min: $("pairMin").value, speed: $("pairSpeed").checked }));
  $("pairExpect").value = saved.expect || "";
  $("pairMin").value = saved.min || "";
  $("pairSpeed").checked = saved.speed !== false;
  const RESULT = { pass: "PASS", warn: "WARNING", fail: "FAIL" };
  const hz = (f) => (f >= 1e6 ? `${+(f / 1e6).toFixed(2)} MHz` : f >= 1e3 ? `${+(f / 1e3).toFixed(1)} kHz` : `${f} Hz`);
  let running = false;
  let last = null;

  async function loadPorts() {
    const ports = await api("serial/ports");
    const options = () => (ports.length ? ports.map((p) => el("option", { value: p.path, textContent: p.path + (p.manufacturer ? ` · ${p.manufacturer}` : "") })) : [el("option", { value: "", textContent: "no port found" })]);
    for (const [id, want, k] of [["pairA", saved.a, 0], ["pairB", saved.b, 1]]) {
      const was = $(id).value || want;
      $(id).replaceChildren(...options());
      $(id).value = ports.some((p) => p.path === was) ? was : ports[Math.min(k, ports.length - 1)]?.path || "";
    }
    if ($("pairA").value === $("pairB").value) $("pairB").value = ports.find((p) => p.path !== $("pairA").value)?.path || "";
  }
  const tell = (e) => {
    $("pairNow").textContent = e.detail || e.message;
  };
  $("pairPorts").onclick = () => loadPorts().catch(tell);
  document.querySelector('[data-tab="pair"]').addEventListener("click", () => loadPorts().catch(tell));
  for (const id of ["pairA", "pairB", "pairExpect", "pairMin", "pairSpeed"]) $(id).addEventListener("change", remember);

  // Progress from the server while the check runs.
  DoctorLinks.events();
  const before = DoctorLinks.state.onEvent;
  DoctorLinks.state.onEvent = (e) => {
    before(e);
    if (e.kind !== "pair" || !running) return;
    $("pairNow").textContent = e.message;
    if (Number.isFinite(e.done)) $("pairBar").firstElementChild.style.width = Math.round(e.done * 100) + "%";
  };

  function speedCell(w, dir) {
    if (!w.hz) return el("td", { className: "n", textContent: "–" });
    const f = w.hz[dir];
    const more = w.atLeast?.[dir];
    const first = w.first?.[dir];
    return el(
      "td",
      { className: "n", title: first ? `At ${hz(first.hz)}: ${first.got} edges counted, ${first.want} expected` : more ? "The fastest speed tried passed" : "" },
      f ? (more ? "≥ " : "") + hz(f) : "fails",
      more ? el("small", { textContent: " (fastest tried)" }) : "",
    );
  }
  function draw(r) {
    last = r;
    $("pairVerdict").hidden = false;
    $("pairVerdict").dataset.state = r.state;
    $("pairText").textContent = r.text;
    const board = (s) => {
      const b = r[s];
      return `Board ${s.toUpperCase()}: ${b.port}${b.chip ? ` · ${b.chip}` : ""}${b.usbMs ? ` · answers over USB in ${b.usbMs.avg} ms` : ""}`;
    };
    $("pairMore").textContent = r.a ? `${board("a")}  ·  ${board("b")}  ·  took ${r.seconds} s` : "";
    $("pairProblems").hidden = !r.problems?.length;
    $("pairProblems").replaceChildren(...(r.problems || []).map((p) => el("li", {}, el("span", { className: `r ${p.r}`, textContent: RESULT[p.r] }), el("span", { className: "d", textContent: p.d }))));
    $("pairTable").hidden = !r.wires?.length;
    $("pairWires").replaceChildren(
      ...(r.wires || []).map((w, i) =>
        el(
          "tr",
          {},
          el("td", { textContent: String(i + 1) }),
          el("td", { textContent: `GPIO ${w.a}` }),
          el("td", { textContent: `GPIO ${w.b}` }),
          el("td", { className: `r ${w.r}` }, RESULT[w.r], el("small", { textContent: w.d })),
          speedCell(w, "ab"),
          speedCell(w, "ba"),
        ),
      ),
    );
    $("pairJson").textContent = JSON.stringify(r, null, 2);
    $("pairCopy").disabled = $("pairSave").disabled = false;
  }
  $("pairGo").onclick = async () => {
    const a = $("pairA").value;
    const b = $("pairB").value;
    if (!a || !b || a === b) return tell(Error("Choose a different USB port for each board."));
    remember();
    // This page's own USB link would lose its port to the check.
    if (DoctorLinks.state.link?.kind === "usb") await DoctorLinks.close();
    running = true;
    $("pairGo").disabled = true;
    $("pairStop").hidden = false;
    $("pairBar").hidden = false;
    $("pairBar").firstElementChild.style.width = "0";
    $("pairNow").textContent = "Starting…";
    try {
      const r = await api("doctor/pair", { a, b, speed: $("pairSpeed").checked, expect: $("pairExpect").value.trim() || null, minHz: Number($("pairMin").value) || null });
      draw(r);
      $("pairNow").textContent = "";
    } catch (e) {
      draw({ state: "fail", text: e.detail || e.message, problems: [], wires: [] });
      $("pairNow").textContent = "";
    } finally {
      running = false;
      $("pairGo").disabled = false;
      $("pairStop").hidden = true;
      $("pairBar").hidden = true;
    }
  };
  $("pairStop").onclick = () => api("doctor/pair/stop", {}).catch(tell);
  $("pairCopy").onclick = () => navigator.clipboard.writeText(JSON.stringify(last, null, 2)).then(() => ($("pairNow").textContent = "Copied."), tell);
  $("pairSave").onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(last, null, 2)], { type: "application/json" }));
    el("a", { href: url, download: `two-boards-${(last.at || new Date().toISOString()).slice(0, 19).replace(/:/g, "-")}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  // A check still running (the page was reloaded), or the last result.
  api("doctor/pair")
    .then((x) => x.last && draw(x.last))
    .catch(() => {});
})();
