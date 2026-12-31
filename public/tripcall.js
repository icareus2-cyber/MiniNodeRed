// The live call of a road trip (public/trip.js): sound goes from phone to phone (WebRTC), one
// connection for every two phones that are in the call. The server only passes the messages
// with which they find each other. Of two phones, the one with the lower number begins.
window.TripCall = function ({ me, ice, signal, sounds, changed }) {
  const T = { on: false, id: "", mic: null };
  const pairs = new Map(); // person → { pc, call, audio, wait: [], state, timer }
  function shut(id) {
    const p = pairs.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    pairs.delete(id);
    p.pc.onconnectionstatechange = p.pc.ontrack = p.pc.onicecandidate = null;
    p.pc.close();
    p.audio.remove();
  }
  function open(id, call) {
    shut(id);
    const pc = new RTCPeerConnection({ iceServers: ice }), audio = document.createElement("audio");
    audio.autoplay = true;
    sounds.append(audio);
    const p = { pc, call, audio, wait: [], state: "looking", timer: 0 };
    pairs.set(id, p);
    for (const t of T.mic.getTracks()) pc.addTrack(t, T.mic);
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      audio.play().catch(() => {});
    };
    pc.onicecandidate = (e) => e.candidate && signal(id, T.id, { ice: e.candidate });
    const late = () => {
      clearTimeout(p.timer);
      p.timer = setTimeout(() => {
        if (pc.connectionState === "connected") return;
        p.state = "failed";
        changed();
        if (me < id) begin(id, true).catch(() => {}); // (once more: another network, a tunnel passed)
        late();
      }, 15_000);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") (p.state = "ok"), clearTimeout(p.timer);
      else if (["disconnected", "failed"].includes(pc.connectionState)) (p.state = "looking"), late();
      changed();
    };
    late();
    return p;
  }
  async function begin(id, again = false) {
    const p = pairs.get(id);
    if (!p) return;
    await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart: again }));
    signal(id, T.id, { sdp: p.pc.localDescription });
  }
  // Who is in the call now: [{ id, call }]. A page loaded again has another call number.
  T.with = (others) => {
    if (!T.on) return;
    for (const id of [...pairs.keys()]) if (!others.some((o) => o.id === id && o.call === pairs.get(id).call)) shut(id);
    for (const o of others) if (!pairs.has(o.id)) open(o.id, o.call), me < o.id && begin(o.id).catch(() => {});
    changed();
  };
  let turn = Promise.resolve(); // one message after another
  T.heard = (from, call, data) => (turn = turn.then(() => heard(from, call, data)).catch(() => {}));
  async function heard(from, call, data) {
    if (!T.on || !data) return;
    let p = pairs.get(from);
    if (!p || p.call !== call) {
      if (!data.sdp || data.sdp.type !== "offer") return;
      p = open(from, call);
    }
    if (data.sdp) {
      await p.pc.setRemoteDescription(data.sdp);
      for (const c of p.wait.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      if (data.sdp.type === "offer") {
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        signal(from, T.id, { sdp: p.pc.localDescription });
      }
    } else if (data.ice) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice).catch(() => {});
      else p.wait.push(data.ice);
    }
  }
  T.start = async () => {
    T.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    T.on = true;
    T.id = Math.random().toString(36).slice(2, 12);
  };
  T.stop = () => {
    for (const id of [...pairs.keys()]) shut(id);
    T.mic?.getTracks().forEach((t) => t.stop());
    T.on = false;
    T.id = "";
    T.mic = null;
  };
  T.state = (id) => pairs.get(id)?.state || "";
  T.quiet = (on) => pairs.forEach((p) => (p.audio.muted = on));
  return T;
};
