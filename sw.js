// Shows phone alerts. It doesn't cache anything, so updates always reach players right away.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "Football Bingo", { body: d.body || "Something happened on your card.", icon: "icons/192.png", tag: d.game || "bingo", renotify: true, data: { game: d.game || "" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close(); const url = new URL("./#" + (e.notification.data?.game || ""), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window" }).then(async (cs) => { for (const c of cs) { try { await c.navigate(url); return await c.focus(); } catch {} } return self.clients.openWindow(url); }));
});
