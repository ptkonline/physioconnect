// Turns on call alerts for this phone/browser.
import { api, toast, USE_SUPABASE } from './core.js';

const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window;
const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const SNOOZE = 'physio-alerts-later';

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function subscribe() {
  if (!USE_SUPABASE) return;
  const reg = await navigator.serviceWorker.ready;
  if (!reg.pushManager) return;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { key } = await api('/push/key');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  }
  const j = sub.toJSON();
  await api('/push/save', { method: 'POST', body: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth } });
}

function banner(html, onYes) {
  document.querySelector('.alert-bar')?.remove();
  const el = document.createElement('div');
  el.className = 'alert-bar';
  el.innerHTML = `<div class="grow small">${html}</div>${onYes ? '<button class="btn sm" data-yes>Turn on</button>' : ''}<button class="btn ghost sm" data-later>${onYes ? 'Later' : 'OK'}</button>`;
  document.querySelector('.topbar')?.after(el);
  el.querySelector('[data-later]').onclick = () => { localStorage.setItem(SNOOZE, String(Date.now())); el.remove(); };
  if (onYes) el.querySelector('[data-yes]').onclick = async () => { el.remove(); await onYes(); };
}

/** Call once after login. onCheckCall runs when the person taps a call alert. */
export async function initPush(onCheckCall) {
  const snoozed = Date.now() - Number(localStorage.getItem(SNOOZE) || 0) < 24 * 3600e3;
  if (isIOS() && !installed()) {
    if (!snoozed) banner('🔔 <b>Get calls and alerts on iPhone:</b> tap Share → "Add to Home Screen", then open the app from there.');
    return;
  }
  if (!supported()) return;
  if (Notification.permission === 'denied') {
    if (!snoozed) banner('🔕 <b>Alerts are blocked.</b> Allow Notifications for this site in your browser settings, or you will miss calls.');
    return;
  }
  try { await navigator.serviceWorker.register('sw.js'); } catch { return; }
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'check-call') onCheckCall(); else if (e.data?.type === 'open') location.hash = e.data.url; });
  if (Notification.permission === 'granted') { subscribe().catch((e) => console.warn('Call alerts:', e.message)); return; }
  if (snoozed) return;
  banner('🔔 <b>Turn on alerts.</b> Get calls, bookings and messages even when the app is closed.', async () => {
    if (await Notification.requestPermission() !== 'granted') { toast('Alerts are off. You can allow them in browser settings.', true); return; }
    try { await subscribe(); toast('Alerts are on ✓'); } catch (e) { toast('Could not turn on alerts: ' + e.message, true); }
  });
}

/** Shows an alert from the open page (when it is in the background). */
export async function showCallAlert(conv, name, video) {
  if (!supported() || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.getRegistration();
  await reg?.showNotification(`📞 ${name} is calling`, {
    body: `Incoming ${video ? 'video' : 'voice'} call. Tap to answer.`, tag: `call-${conv}`, icon: 'icon-192.png',
    data: { conv }, requireInteraction: true, vibrate: [600, 300, 600],
  });
}
export async function clearCallAlert(conv) {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  (await reg?.getNotifications({ tag: `call-${conv}` }) || []).forEach((n) => n.close());
}
