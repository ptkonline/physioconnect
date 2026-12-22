// Runs in the background on the phone, even when the app is closed: shows call, booking and message alerts.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* ignore */ }
  if (d.type === 'note') { // booking, payment, bill or message; not needed while the app is open on the screen
    e.waitUntil(self.clients.matchAll({ type: 'window' }).then((wins) => (wins.some((w) => w.visibilityState === 'visible' && w.url.startsWith(self.registration.scope)) ? null
      : self.registration.showNotification(d.title, { body: d.body, tag: d.tag, renotify: true, icon: new URL('icon-192.png', self.registration.scope).href, badge: new URL('../shared/badge.png', self.registration.scope).href, data: { url: d.url } }))));
    return;
  }
  const what = d.video ? 'video call' : 'voice call';
  const base = { tag: `call-${d.conv}`, icon: new URL('icon-192.png', self.registration.scope).href, badge: new URL('../shared/badge.png', self.registration.scope).href, data: { conv: d.conv } };
  e.waitUntil(d.type === 'missed'
    ? self.registration.showNotification(`Missed ${what}`, { ...base, body: `${d.name || 'Someone'} called you` })
    : self.registration.showNotification(`📞 ${d.name || 'Someone'} is calling`, {
      ...base, body: `Incoming ${what}. Tap to answer.`, renotify: true, requireInteraction: true,
      vibrate: [600, 300, 600, 300, 600], actions: [{ action: 'open', title: 'Answer' }],
    }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url, conv } = e.notification.data || {};
  const go = /^#\/[a-z]+(\/\d+)?$/.test(url || '') ? url : null;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (mine) { await mine.focus(); mine.postMessage(go ? { type: 'open', url: go } : { type: 'check-call' }); return; }
    await self.clients.openWindow(`${self.registration.scope}${go || `#/chat/${Number(conv) || ''}`}`);
  })());
});
