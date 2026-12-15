/* caMpus dAy service worker: shows push notifications and opens the right page when one is tapped. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: 'caMpus dAy', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'caMpus dAy', {
    body: d.body || '', tag: d.tag, icon: '/api/app-icon/192', badge: '/api/app-icon/96', data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : '/', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (w.url === url && 'focus' in w) return w.focus(); }
    for (const w of wins) { if ('navigate' in w) { await w.navigate(url); return w.focus(); } }
    return self.clients.openWindow(url);
  })());
});
