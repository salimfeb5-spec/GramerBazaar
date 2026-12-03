/**
 * Service worker (served at /sw.js, scope "/"): browser push notifications and an offline page.
 * Only page navigations are intercepted (network first, offline page when the network fails);
 * nothing else is cached, so prices, stock and checkout are always live.
 */
const offlinePage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>You are offline | GramerBazaar</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f9fc;color:#071b36;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;padding:24px}main{max-width:420px}h1{font-size:24px;margin:0 0 8px}button{margin-top:16px;min-height:44px;padding:0 22px;border:0;border-radius:10px;background:#0077cc;color:#fff;font:inherit;font-weight:600}</style></head><body><main><h1>You are offline</h1><p>Check your internet connection. Your bag is saved on this device.</p><button type="button" onclick="location.reload()">Try again</button></main></body></html>`;

const script = `
const OFFLINE_CACHE = "mub-offline-v1";
const OFFLINE_URL = "/__offline";
const OFFLINE_PAGE = ${JSON.stringify(offlinePage)};
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(OFFLINE_CACHE)
    .then((cache) => cache.put(OFFLINE_URL, new Response(OFFLINE_PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } })))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => event.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((key) => key.startsWith("mub-offline-") && key !== OFFLINE_CACHE).map((key) => caches.delete(key))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_URL)));
});
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (error) { data = { title: "GramerBazaar", body: event.data ? event.data.text() : "" }; }
  const title = data.title || "GramerBazaar";
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    tag: data.tag || undefined,
    image: data.image || undefined,
    data: { url: data.url || "/" }
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) { client.navigate(target); return client.focus(); }
    }
    return self.clients.openWindow(target);
  }));
});
`;

export function GET() {
  return new Response(script, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Service-Worker-Allowed": "/",
      "Cache-Control": "no-cache, no-store, must-revalidate"
    }
  });
}
