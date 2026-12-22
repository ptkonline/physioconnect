// Runs in the background on the phone, even when the app is closed: shows the incoming call alert.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* ignore */ }
  const what = d.video ? 'video call' : 'voice call';
  const base = { tag: `call-${d.conv}`, icon: new URL('icon.svg', self.registration.scope).href, data: { conv: d.conv } };
  e.waitUntil(d.type === 'missed'
    ? self.registration.showNotification(`Missed ${what}`, { ...base, body: `${d.name || 'Someone'} called you` })
    : self.registration.showNotification(`📞 ${d.name || 'Someone'} is calling`, {
      ...base, body: `Incoming ${what}. Tap to answer.`, renotify: true, requireInteraction: true,
      vibrate: [600, 300, 600, 300, 600], actions: [{ action: 'open', title: 'Answer' }],
    }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (mine) { await mine.focus(); mine.postMessage({ type: 'check-call' }); return; }
    await self.clients.openWindow(`${self.registration.scope}#/chat/${Number(e.notification.data?.conv) || ''}`);
  })());
});
