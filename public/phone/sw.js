// The phone app's service worker: it makes the app installable (Add to Home screen).
// Everything comes from the network (the app needs Microflow anyway); the event stream
// and the API are left alone.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(fetch(e.request));
});
