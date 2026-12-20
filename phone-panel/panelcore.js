// Microflow phone panel: the settings, brokers and messages (no page code), so the
// same rules run on the phone and in the tests (node test/phonepanel.test.js).
//
// The panel talks to a Microflow board through an MQTT broker, as the PWA node does:
//   phone → board   microflow/<device>/pwa/<panel>/in    {"key":"S1","n":1,"on":1}
//   board → phone   microflow/<device>/pwa/<panel>/out   {"on":[1,0,…],"text":"…"} (retained)
//   board status    microflow/<device>/status            online / offline (retained)
//   board → phone   microflow/<device>/pwa/<panel>/pic   a JPEG in parts (binary, not retained; pictureParts): the
//                   picture a paired phone asked for with {"key":"?","snap":1,…}; boards
//                   with a camera report "shots" (📷 requests heard) and "nopic" (no picture) in their state
(function (root) {
  const MAX_CONTROLS = 10;
  const STYLES = {
    switch: "Switches",
    toggle: "Toggle buttons",
    push: "Push buttons",
  };
  // Brokers with a free plan. The phone uses WebSocket over TLS (wss://); the board
  // MQTT over TLS on port 8883 (Microflow's Firmware broker host / port).
  // HiveMQ ends its free plan (Cloud Serverless) on 2026-12-31: its entry stays for the
  // panels set up with it and for its paid plans.
  const BROKERS = {
    emqx: {
      label: "EMQX Cloud Serverless (free, with login)",
      needsHost: true,
      ws: (host) => `wss://${host}:8084/mqtt`,
      chip: (host) => ({ host, port: 8883 }),
    },
    hivemq: {
      label: "HiveMQ Cloud (free Serverless ends 31 Dec 2026)",
      needsHost: true,
      ws: (host) => `wss://${host}:8884/mqtt`,
      chip: (host) => ({ host, port: 8883 }),
    },
    "hivemq-public": {
      label: "HiveMQ public (tests only)",
      ws: () => "wss://broker.hivemq.com:8884/mqtt",
      chip: () => ({ host: "broker.hivemq.com", port: 8883 }),
    },
    "emqx-public": {
      label: "EMQX public (tests only)",
      ws: () => "wss://broker.emqx.io:8084/mqtt",
      chip: () => ({ host: "broker.emqx.io", port: 8883 }),
    },
    custom: {
      label: "Other broker (WebSocket URL)",
      custom: true,
    },
  };
  const DEFAULTS = {
    title: "My panel",
    style: "switch",
    count: 2,
    names: [],
    broker: "emqx",
    host: "",
    url: "",
    user: "",
    pass: "",
    device: "",
    panel: "panel",
    key: "", // the board's access key (from Microflow's QR code), sent with every message
  };
  const clampCount = (n) => Math.min(MAX_CONTROLS, Math.max(1, Math.round(Number(n)) || 1));
  const text = (v, max) => String(v ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, max);
  const defaultName = (i) => `Switch ${i + 1}`;

  // The settings, cleaned: unknown style / broker → the default, 1–10 controls,
  // a name for each. Never throws (problems() says what is missing).
  function normalize(raw = {}) {
    const c = { ...DEFAULTS, ...raw };
    const count = clampCount(c.count);
    return {
      title: text(c.title, 40) || DEFAULTS.title,
      style: STYLES[c.style] ? c.style : DEFAULTS.style,
      count,
      names: Array.from({ length: count }, (_, i) => text((c.names || [])[i], 20) || defaultName(i)),
      broker: BROKERS[c.broker] ? c.broker : DEFAULTS.broker,
      host: text(c.host, 120).replace(/^(wss?|mqtts?|https?):\/\//i, "").replace(/[:/].*$/, ""),
      url: text(c.url, 200),
      user: text(c.user, 80),
      pass: String(c.pass ?? "").slice(0, 200),
      device: text(c.device, 40),
      panel: text(c.panel, 40) || DEFAULTS.panel,
      key: String(c.key ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64),
    };
  }
  const ID = /^[A-Za-z0-9_-]{1,40}$/;
  // What is missing or wrong, as sentences (empty: ready to connect).
  function problems(c) {
    const out = [];
    const b = BROKERS[c.broker];
    if (b.needsHost && !/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(c.host))
      out.push("Enter your broker's cluster address, e.g. abc12345.ala.eu-central-1.emqxsl.com (Overview page of the deployment).");
    if (b.custom && !/^wss?:\/\/[^\s]+$/.test(c.url)) out.push("Enter the broker's WebSocket URL, starting with wss://.");
    if (b.needsHost && (!c.user || !c.pass))
      out.push("Enter the username and password you created at the broker (EMQX: Access Control → Authentication).");
    if (!ID.test(c.device))
      out.push("Enter the board's Device ID (Microflow → Device panel; letters, digits, - and _).");
    if (!ID.test(c.panel)) out.push("The panel ID is the PWA node's id: letters, digits, - and _.");
    return out;
  }
  // The broker's WebSocket address for the phone.
  function brokerUrl(c) {
    const b = BROKERS[c.broker];
    return b.custom ? c.url : b.ws(c.host);
  }
  // What to enter in Microflow's Device panel for the board (null: see the broker's own docs).
  function chipBroker(c) {
    const b = BROKERS[c.broker];
    return b.chip ? b.chip(c.host) : null;
  }
  function topics(c) {
    const base = `microflow/${c.device}`;
    return {
      in: `${base}/pwa/${c.panel}/in`,
      out: `${base}/pwa/${c.panel}/out`,
      pic: `${base}/pwa/${c.panel}/pic`,
      status: `${base}/status`,
    };
  }
  // Messages to the board. n counts from 1. k: the phone's access key, when it has
  // one (a board set up by Microflow's 📱 PWA button ignores messages without it);
  // t: this phone's own code, sent with the key (the board pairs the key with the
  // first phone that uses it, so a copy of the QR code elsewhere does nothing).
  const key = (n) => `S${n}`;
  const withKey = (m, k, t) => JSON.stringify(k ? { ...m, k, ...(t ? { t } : {}) } : m);
  const switchMessage = (n, on, k = "", t = "") => withKey({ key: key(n), n, on: on ? 1 : 0 }, k, t);
  const pushMessage = (n, pressed, k = "", t = "") => withKey({ key: key(n), n, press: pressed ? 1 : 0 }, k, t);
  const getMessage = (k = "", t = "") => withKey({ key: "?", get: 1 }, k, t);
  // 📷: the board's camera takes a picture and sends it on the pic topic.
  const snapMessage = (k = "", t = "") => withKey({ key: "?", snap: 1 }, k, t);
  // A picture (the JPEG's bytes) as an address an <img> shows (data:, which the
  // panel's security rules allow); null when it is not a JPEG (a board) or a PNG (the
  // PC simulator or a Linux board, lib/runtime.js cameraPublish).
  function pictureUrl(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const png = b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    if (!png && (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8)) return null;
    let text = "";
    for (let i = 0; i < b.length; i += 0x8000) text += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    const b64 = typeof btoa === "function" ? btoa(text) : Buffer.from(b).toString("base64");
    return (png ? "data:image/png;base64," : "data:image/jpeg;base64,") + b64;
  }
  // The board sends a picture in parts (lib/camerafw.js mfPicPump): each message is
  // "MF", shot (0-255), part and parts (2 bytes each, high first), then that part of
  // the JPEG. A whole JPEG in one message (older boards) also works. pictureParts()
  // returns add(bytes) → { jpg: the whole JPEG once complete, else null, got, parts }.
  function pictureParts() {
    let shot = -1;
    let pieces = [];
    let got = 0;
    return function add(bytes) {
      const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      if (b.length >= 2 && b[0] === 0xff && b[1] === 0xd8) return { jpg: b, got: 1, parts: 1 };
      if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { jpg: b, got: 1, parts: 1 };
      if (b.length < 7 || b[0] !== 0x4d || b[1] !== 0x46) return { jpg: null, got: 0, parts: 0 };
      const part = (b[3] << 8) | b[4];
      const parts = (b[5] << 8) | b[6];
      if (!parts || part >= parts) return { jpg: null, got: 0, parts: 0 };
      if (b[2] !== shot || pieces.length !== parts) {
        shot = b[2]; // a new picture: an unfinished one is dropped
        pieces = new Array(parts).fill(null);
        got = 0;
      }
      if (!pieces[part]) got++;
      pieces[part] = b.subarray(7);
      if (got < parts) return { jpg: null, got, parts };
      const jpg = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of pieces) jpg.set(p, at), (at += p.length);
      shot = -1;
      pieces = [];
      got = 0;
      return { jpg, got: parts, parts };
    };
  }
  // A phone's own code: 16 letters and digits, made up once and kept on the phone.
  const PHONE_CODE = /^[a-z0-9]{16}$/;
  const newPhoneCode = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => "abcdefghijkmnpqrstuvwxyz23456789"[x % 32]).join("");
  // What the board sent: { on: [true, false, …] | null, text: "…" | "", shots: n | null
  // (📷 requests the board heard: a board with a camera; null without one), nopic: n
  // (of those, how many gave no picture to send) }. Plain text (not JSON) is shown as it is.
  function parseState(payload) {
    const t = String(payload ?? "");
    let j = null;
    try {
      j = JSON.parse(t);
    } catch {}
    if (!j || typeof j !== "object" || Array.isArray(j)) return { on: null, text: t.slice(0, 200), shots: null, nopic: 0 };
    const on = Array.isArray(j.on) ? j.on.slice(0, MAX_CONTROLS).map((v) => v === true || Number(v) === 1) : null;
    const shots = Number.isFinite(j.shots) && j.shots >= 0 ? Math.floor(j.shots) : null;
    const nopic = Number.isFinite(j.nopic) && j.nopic >= 0 ? Math.floor(j.nopic) : 0;
    return { on, text: typeof j.text === "string" ? j.text.slice(0, 200) : "", shots, nopic };
  }
  // A link that sets up another phone (#setup=<base64url JSON>): everything but the
  // password and the access key. Only Microflow's QR code (behind its login) carries
  // those, so a link copied from a phone never opens the board by itself.
  function setupLink(c, base) {
    const { pass, key: _key, ...rest } = c;
    const json = JSON.stringify(rest);
    const b64 = (typeof btoa === "function" ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, "utf8").toString("base64"))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `${base.replace(/#.*$/, "")}#setup=${b64}`;
  }
  function parseSetupLink(hash) {
    const m = /#setup=([A-Za-z0-9_-]+)/.exec(hash || "");
    if (!m) return null;
    try {
      const b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      const json = typeof atob === "function" ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, "base64").toString("utf8");
      // Microflow's QR code may carry the password and the access key.
      return normalize(JSON.parse(json));
    } catch {
      return null;
    }
  }
  const api = {
    MAX_CONTROLS,
    STYLES,
    BROKERS,
    DEFAULTS,
    normalize,
    problems,
    brokerUrl,
    chipBroker,
    topics,
    switchMessage,
    pushMessage,
    getMessage,
    snapMessage,
    pictureUrl,
    pictureParts,
    PHONE_CODE,
    newPhoneCode,
    parseState,
    setupLink,
    parseSetupLink,
  };
  if (typeof module !== "undefined") module.exports = api;
  else root.PanelCore = api;
})(typeof self !== "undefined" ? self : this);
