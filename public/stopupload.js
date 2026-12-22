// ── ■ Stop for a running upload or compile ──
// Until the program is being written, it stops at once and the board keeps its program.
// While it is written, the first click asks (the button says what it means) and the second
// stops: the board then has no complete program until the next upload.
const UPLOAD_KEPT = "Stopped. Nothing was written: the board keeps its program.";
const UPLOAD_HALF = "Stopped while the program was being written: the board has no complete program now. Upload again before you use it.";
const uploadStopped = (text = UPLOAD_KEPT) => Object.assign(Error(text), { stopped: true, final: true });
const wasStopped = (e) => !!(e?.stopped || e?.stage === "stopped");
let stopJob = null; // the running one
function newStopJob() {
  const job = {
    id: crypto.randomUUID(),
    ctl: new AbortController(),
    phase: "before", // "write": the chip is being written · "after": done, it only restarts
    server: true, // the server works on it (its compile, or the whole upload)
    // Between two steps: throws once stopped.
    check() {
      if (job.ctl.signal.aborted) throw uploadStopped(job.phase === "write" ? UPLOAD_HALF : UPLOAD_KEPT);
    },
    // p, or an error at once when stopped.
    race(p) {
      p.catch?.(() => {});
      return Promise.race([p, new Promise((_, no) => (job.ctl.signal.aborted ? no(uploadStopped()) : job.ctl.signal.addEventListener("abort", () => no(uploadStopped()), { once: true })))]);
    },
    async stop() {
      if (job.ctl.signal.aborted) return;
      job.ctl.abort();
      if (job.server) job.serverEnded = api("build/stop", { job: job.id }).catch(() => {});
      await job.serverEnded; // the next upload may start then
    },
    set(phase) {
      job.phase = phase;
      job.show?.();
    },
  };
  return (stopJob = job);
}
// The button, beside the one that started it. doc: that button's page (a floated window).
function stopButton(job, doc = document) {
  const b = doc.createElement("button");
  b.type = "button";
  b.className = "stop-upload";
  let sure = null;
  job.show = () => {
    b.disabled = job.ctl.signal.aborted;
    b.hidden = job.phase === "after";
    b.textContent = job.ctl.signal.aborted ? "Stopping…" : sure ? "■ Yes, stop: the board needs a new upload" : "■ Stop";
    b.title = job.phase === "write" ? "The program is being written: stopped now, the board has no complete program until the next upload" : "Stops here: the board keeps the program it has";
  };
  b.onclick = () => {
    if (job.phase === "write" && !sure) {
      sure = setTimeout(() => ((sure = null), job.show()), 5000); // no second click: it goes on
      return job.show();
    }
    clearTimeout(sure);
    sure = null;
    job.stop();
    job.show();
  };
  job.show();
  return b;
}
if (typeof module !== "undefined") module.exports = { newStopJob, stopButton, wasStopped, uploadStopped, UPLOAD_KEPT, UPLOAD_HALF };
