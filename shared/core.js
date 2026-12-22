// Shared helpers for the Patient and Doctor apps.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/** true when config.js has Supabase details; otherwise the built-in local server is used. */
export const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
let sbModule = null;
const supabaseBackend = () => (sbModule ??= import('./supabase-backend.js'));

export const $= (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export async function api(path, { method = 'GET', body } = {}) {
  if (USE_SUPABASE) {
    let mod;
    try { mod = await supabaseBackend(); } catch {
      throw Object.assign(new Error('Could not load Supabase (needs internet).'), { status: 0 });
    }
    return mod.sbApi(path, { method, body: body ?? {} });
  }
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw Object.assign(new Error('Cannot reach the server. Check your internet / Wi-Fi.'), { status: 0 });
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

let toastTimer;
export function toast(msg, bad = false) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3200);
}

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, '0');
export function localDate(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function addDays(date, n) { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + n); return localDate(d); }
export function fmtDate(date, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const t = localDate();
  if (date === t) return 'Today';
  if (date === addDays(t, 1)) return 'Tomorrow';
  if (date === addDays(t, -1)) return 'Yesterday';
  return new Date(date + 'T00:00:00').toLocaleDateString('en-IN', opts);
}
export function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}
export function clock(iso) { return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); }
export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function initials(name) {
  return String(name || '?').replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}
export function km(d) { return d == null ? '' : d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`; }
export const STATUS = { requested: 'Waiting for doctor', confirmed: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled', completed: 'Completed' };
export const statusBadge = (s) => `<span class="badge st-${esc(s)}">${esc(STATUS[s] || s)}</span>`;
export const PAY = { unpaid: 'Not paid', claimed: 'Payment sent – checking', paid: 'Paid' };
export const payBadge = (a) => (a.status === 'declined' || (a.status === 'cancelled' && a.pay_status === 'unpaid') ? ''
  : `<span class="badge pay-${esc(a.pay_status)}">${a.pay_status === 'paid' ? '✓ ' : '₹ '}${a.pay_status === 'unpaid' && a.paid_amount ? `${rupees(dueOf(a))} left to pay` : esc(PAY[a.pay_status] || a.pay_status)}</span>`);
/** What is still to be paid (a bill can add to an amount that was already paid). */
export const dueOf = (a) => Math.max(0, a.fee - (a.paid_amount || 0));
// ---------- icons (drawn here, so they look the same on every phone) ----------
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="m9 15.5 2 2 4-4"/>',
  chat: '<path d="M21 12a8 8 0 0 1-8 8H4l1.6-3.2A8 8 0 1 1 21 12z"/><path d="M9 12h.01M13 12h.01M17 12h.01"/>',
  move: '<circle cx="14.5" cy="4.5" r="2"/><path d="M5 9.5c2.5-2 5-1.500 6.500 0S15.500 12 19 10M11.500 9.500 10 15l4 2.500V22M9.800 14.500C9 17.500 7 18.500 4 18.500"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.600-6.500 8-6.500s8 2.500 8 6.500"/>',
  users: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-3.500 2.900-5.500 6.500-5.500s6.500 2 6.500 5.500M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.900c2.200.7 3.500 2.500 3.500 5.100"/>',
  rupee: '<rect x="2.500" y="5" width="19" height="14" rx="3"/><path d="M9 9h6M9 12h6M9.500 9c4 0 4 4.500 0 4.500l3.500 2.500"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  doctor: '<path d="M6 3v5a5 5 0 0 0 10 0V3M4 3h3M15 3h3M11 13v2.500a5 5 0 0 0 10 0V14"/><circle cx="21" cy="12" r="1.500"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
export const icon = (name) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
export const rupees = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

/** Requested → Confirmed → Completed progress line (like a delivery tracker). */
export function tracker(status) {
  if (status === 'declined' || status === 'cancelled') return '';
  const steps = [['requested', 'Requested'], ['confirmed', 'Confirmed'], ['completed', 'Completed']];
  const at = steps.findIndex(([k]) => k === status);
  return `<ol class="tracker">${steps.map(([, label], i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><span></span>${label}</li>`).join('')}</ol>`;
}
export function stars(r, size = '') {
  if (r == null) return '';
  const full = Math.round(r);
  return `<span class="stars ${size}" aria-label="${r} out of 5">${'★'.repeat(full)}<span class="off">${'★'.repeat(5 - full)}</span></span>`;
}
/** Star picker used by patients (for a doctor) and doctors (for a patient). */
export function rateSheet({ title, sub, hint, send, done }) {
  let rating = 0;
  const { el, close } = modal(`
    <div class="between"><h2>${esc(title)}</h2><button class="btn ghost sm" data-x>Close</button></div>
    <p class="muted small">${esc(sub)}</p>
    <div class="star-pick" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${n} star">★</button>`).join('')}</div>
    <textarea data-comment maxlength="500" placeholder="${esc(hint)}"></textarea>
    <div class="form-error"></div>
    <button class="btn block big" data-send disabled>Submit rating</button>`);
  el.querySelector('[data-x]').onclick = close;
  $$('[data-star]', el).forEach((b) => {
    b.onclick = () => {
      rating = Number(b.dataset.star);
      $$('[data-star]', el).forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= rating));
      el.querySelector('[data-send]').disabled = false;
    };
  });
  el.querySelector('[data-send]').onclick = async (e) => {
    try {
      await busy(e.target, () => send({ rating, comment: el.querySelector('[data-comment]').value }));
      close(); toast('Thanks for your rating! ⭐'); done();
    } catch (ex) { el.querySelector('.form-error').textContent = ex.message; }
  };
}
export function ratingLine(d) {
  return d.reviews ? `<span class="rating">★ ${Number(d.rating).toFixed(1)} <span class="muted">(${d.reviews})</span></span>` : '<span class="tiny muted">New</span>';
}

// ---------- UPI payments ----------
/** Standard UPI payment link. Opens GPay / PhonePe / Paytm / BHIM on phones. */
export function upiLink({ pa, pn, am, tn }) {
  const qs = new URLSearchParams({ pa, pn: pn || 'Doctor', cu: 'INR' });
  if (am) qs.set('am', Number(am).toFixed(2));
  if (tn) qs.set('tn', tn.slice(0, 60));
  return 'upi://pay?' + qs.toString().replace(/\+/g, '%20');
}
const scripts = new Map();
export function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve;
      s.onerror = () => { scripts.delete(src); reject(new Error('Could not load (needs internet).')); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}
/** Returns an <svg> QR code for the text (needs internet the first time). */
export async function qrSvg(text) {
  await loadScript('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js');
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
export const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Payment sheet: QR + "Pay with UPI app" + optional "I have paid". */
export async function showUpiSheet({ title, upi_id, upi_name, amount, note, onPaid, sub = '' }) {
  const link = upiLink({ pa: upi_id, pn: upi_name, am: amount, tn: note });
  const { el, close } = modal(`
    <div class="between"><h2>${esc(title)}</h2><button class="btn ghost sm" data-x>Close</button></div>
    ${amount ? `<div class="pay-amount">${rupees(amount)}</div>` : ''}
    ${sub ? `<p class="muted small center">${esc(sub)}</p>` : ''}
    <div class="qr-box" data-qr><div class="loading">Making QR…</div></div>
    <p class="center small">Scan with any UPI app<br><span class="upi-apps">GPay · PhonePe · Paytm · BHIM</span></p>
    <div class="upi-id"><span class="muted small">UPI ID</span><b>${esc(upi_id)}</b>${upi_name ? `<span class="small muted">${esc(upi_name)}</span>` : ''}
      <button class="btn ghost sm" data-copy>Copy</button></div>
    ${isPhone() ? `<a class="btn block big" href="${esc(link)}">Pay with UPI app</a>` : ''}
    ${onPaid ? `<form data-paid class="paid-form">
      <label for="utr">After paying, enter UPI transaction ID (optional)</label>
      <input id="utr" name="ref" maxlength="40" placeholder="12-digit UTR / reference number" inputmode="numeric">
      <div class="form-error"></div>
      <button class="btn ok block" type="submit">✓ I have paid</button>
      <p class="tiny muted center">The doctor will check the payment in their bank app and mark it received.</p></form>` : ''}`);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(upi_id).then(() => toast('UPI ID copied'), () => {});
  qrSvg(link).then((svg) => { el.querySelector('[data-qr]').innerHTML = svg; })
    .catch(() => { el.querySelector('[data-qr]').innerHTML = '<div class="map-fallback">QR needs internet. Use the UPI ID above.</div>'; });
  const f = el.querySelector('[data-paid]');
  if (f) {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy(f.querySelector('button'), () => onPaid(f.ref.value.trim())); close(); } catch (ex) { f.querySelector('.form-error').textContent = ex.message; }
    };
  }
  return close;
}
export function empty(icon, msg, extra = '') { return `<div class="empty"><span class="big">${icon}</span>${esc(msg)}${extra}</div>`; }
export function mapsLink(lat, lng) { return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`; }

// ---------- live events ----------
const listeners = new Set();
export function onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function connectEvents() {
  if (USE_SUPABASE) {
    supabaseBackend().then((m) => m.sbConnectEvents((t, d) => listeners.forEach((fn) => fn(t, d)))).catch(() => {});
    return null;
  }
  const es = new EventSource('/api/events');
  let hadError = false;
  for (const type of ['message', 'read', 'appointment', 'exercise', 'signal']) {
    es.addEventListener(type, (e) => {
      let data; try { data = JSON.parse(e.data); } catch { return; }
      listeners.forEach((fn) => fn(type, data));
    });
  }
  es.onopen = () => { if (hadError) { hadError = false; listeners.forEach((fn) => fn('reconnect', {})); } };
  es.onerror = () => { hadError = true; };
  return es;
}

// ---------- router ----------
export function startRouter(routes, root, onChange) {
  let cleanup = null;
  async function go() {
    const hash = location.hash.slice(1) || '/';
    const [pathPart, qs] = hash.split('?');
    for (const [pattern, fn] of routes) {
      const keys = [];
      const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
      const m = pathPart.match(re);
      if (!m) continue;
      if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
      const params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const view = document.createElement('div');
      view.innerHTML = '<div class="loading">Loading…</div>';
      root.replaceChildren(view);
      window.scrollTo(0, 0);
      onChange?.(pathPart);
      try {
        const c = await fn(view, params, new URLSearchParams(qs || ''));
        if (view.isConnected) cleanup = typeof c === 'function' ? c : null; else if (typeof c === 'function') c();
      } catch (e) {
        if (e.status === 401) { location.reload(); return; }
        view.innerHTML = `<div class="card error">${esc(e.message)}</div>`;
      }
      return;
    }
    location.hash = '#/';
  }
  addEventListener('hashchange', go);
  go();
}

// ---------- forms ----------
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  return out;
}
export async function busy(btn, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'Please wait…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}

export function modal(html) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.append(bg);
  return { el: bg.firstElementChild, close };
}

// ---------- location & maps ----------
export function getLocation() {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext) {
      return reject(new Error('Phone GPS works only on a secure (https) link or on this computer. Please pick your location on the map instead.'));
    }
    if (!navigator.geolocation) return reject(new Error('This browser cannot share location. Pick it on the map instead.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }),
      (e) => reject(new Error(e.code === 1 ? 'Location permission was denied. Allow it in browser settings or pick on the map.' : 'Could not get your location. Try again or pick on the map.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

let leafletPromise = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.append(css);
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.onload = () => resolve(window.L || null);
      s.onerror = () => { leafletPromise = null; resolve(null); };
      document.head.append(s);
    });
  }
  return leafletPromise;
}
export async function makeMap(el, center, zoom = 13) {
  const L = await loadLeaflet();
  if (!L || !el.isConnected) {
    el.innerHTML = '<div class="map-fallback">Map could not load (needs internet).</div>';
    return null;
  }
  const map = L.map(el, { zoomControl: true }).setView([center.lat, center.lng], zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  setTimeout(() => map.invalidateSize(), 50);
  return { L, map };
}
const INDIA = { lat: 22.5, lng: 79 };

/** Opens a map so the user can tap their location. Resolves {lat,lng} or null. */
export function pickLocation(initial, title = 'Choose location') {
  return new Promise((resolve) => {
    const { el, close } = modal(`
      <div class="between"><h2>${esc(title)}</h2><button class="btn ghost sm" data-x>Close</button></div>
      <p class="muted small">Tap on the map to place the pin, or use GPS.</p>
      <div class="map" id="pick-map"></div>
      <div class="flex"><button class="btn ghost" data-gps>📍 Use my GPS</button>
      <button class="btn grow" data-save disabled>Save location</button></div>
      <div class="form-error" data-err></div>`);
    let chosen = initial && initial.lat != null ? { lat: initial.lat, lng: initial.lng } : null;
    let marker = null, m = null;
    const save = el.querySelector('[data-save]'), err = el.querySelector('[data-err]');
    const done = (v) => { close(); resolve(v); };
    const place = (p) => {
      chosen = { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) };
      save.disabled = false;
      if (m) {
        if (marker) marker.setLatLng([chosen.lat, chosen.lng]); else marker = m.L.marker([chosen.lat, chosen.lng]).addTo(m.map);
      }
    };
    el.querySelector('[data-x]').onclick = () => done(null);
    save.onclick = () => done(chosen);
    el.querySelector('[data-gps]').onclick = async () => {
      err.textContent = '';
      try { const p = await getLocation(); place(p); m?.map.setView([p.lat, p.lng], 15); } catch (e) { err.textContent = e.message; }
    };
    makeMap(el.querySelector('#pick-map'), chosen || INDIA, chosen ? 15 : 5).then((mm) => {
      m = mm;
      if (!m) { err.textContent = 'Map needs internet. You can still use GPS.'; return; }
      if (chosen) place(chosen);
      m.map.on('click', (e) => place(e.latlng));
    });
  });
}

// ---------- login / register ----------
export function renderAuth(root, { role, title, tagline, extraRegister = '', onDone, allowRegister = true, startMode = 'login', note = '' }) {
  const why = sessionStorage.getItem('pc-note');
  if (why) { sessionStorage.removeItem('pc-note'); note = esc(why); }
  let mode = allowRegister ? startMode : 'login';
  function draw() {
    root.innerHTML = `
    <div class="auth"><div class="box">
      <div class="brand"><img class="mark" src="icon.svg" alt="" width="84" height="84"><h1>${esc(title)}</h1><p>${esc(tagline)}</p></div>
      <div class="card">
        ${note ? `<div class="card notice tight small">${note}</div>` : ''}
        ${allowRegister ? `<div class="tabs"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Log in</button>
        <button data-m="register" class="${mode === 'register' ? 'on' : ''}">Create account</button></div>` : ''}
        <form novalidate>
          ${mode === 'register' ? `<label for="a-name">Full name</label><input id="a-name" name="name" autocomplete="name" required minlength="2" maxlength="80">` : ''}
          <label for="a-phone">Mobile number</label>
          <input id="a-phone" name="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="10-digit mobile" required>
          <label for="a-pass">Password</label>
          <input id="a-pass" name="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="6" placeholder="${mode === 'register' ? 'At least 6 characters' : ''}">
          <label class="check small show-pass"><input type="checkbox" data-show> Show password</label>
          ${mode === 'register' ? extraRegister : ''}
          <div class="form-error" role="alert"></div>
          <button class="btn block" type="submit">${mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
        <p class="muted small center" style="margin-top:.9rem">No OTP needed. ${mode !== 'login' ? '' : role === 'admin' ? 'Forgot password? Reset it in Supabase → Authentication → Users.' : 'Forgot password? Ask the app owner to reset it.'}</p>
      </div>
    </div></div>`;
    root.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { mode = b.dataset.m; draw(); }; });
    const form = root.querySelector('form');
    form.querySelector('[data-show]').onchange = (e) => { form.password.type = e.target.checked ? 'text' : 'password'; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      err.textContent = '';
      const data = formData(form);
      if (mode === 'register' && (data.name || '').trim().length < 2) { err.textContent = 'Please enter your name.'; return; }
      if ((data.password || '').length < 6) { err.textContent = 'Password must be at least 6 characters.'; return; }
      try {
        const me = await busy(form.querySelector('button[type=submit]'), () => api(`/auth/${mode}`, { method: 'POST', body: data }));
        onDone(me);
      } catch (ex) { err.textContent = ex.message; }
    };
  }
  draw();
}

// ---------- messaging ----------
export async function renderConversations(view, me) {
  const list = await api('/conversations');
  view.innerHTML = `<h1>Messages</h1>` + (list.length
    ? `<div class="list">${list.map((c) => `
      <a class="row" href="#/chat/${c.id}">
        <div class="avatar">${esc(initials(c.other_name))}</div>
        <div class="grow"><div class="row-title ellipsis">${esc(c.other_name)}</div>
          <div class="muted small ellipsis">${c.last_body ? (c.last_sender === me.id ? 'You: ' : '') + esc(c.last_body) : 'No messages yet'}</div></div>
        <div class="right"><span class="tiny muted">${esc(timeAgo(c.last_at))}</span>${c.unread ? `<span class="badge count">${c.unread}</span>` : ''}</div>
      </a>`).join('')}</div>`
    : `<div class="card">${empty('💬', me.role === 'patient' ? 'No chats yet. Open a doctor\'s profile and tap "Message".' : 'No chats yet. Patients can message you from their app.')}</div>`);
  return onEvent((type) => { if ((type === 'message' || type === 'read') && view.isConnected) renderConversations(view, me); });
}

export async function renderChat(view, convId, me, backHref) {
  const id = Number(convId);
  const first = await api(`/conversations/${id}/messages`);
  const other = first.conversation;
  view.innerHTML = `
    <div class="chat">
      <div class="chat-head"><a href="${esc(backHref)}" class="btn ghost sm" aria-label="Back">←</a>
        <div class="avatar">${esc(initials(other.other_name))}</div>
        <div class="grow"><div class="row-title ellipsis">${esc(other.other_name)}</div><div class="tiny muted" data-status></div></div>
        <button class="icon-btn" data-call="voice" aria-label="Voice call" title="Voice call">📞</button>
        <button class="icon-btn" data-call="video" aria-label="Video call" title="Video call">🎥</button></div>
      <div class="chat-body" aria-live="polite"></div>
      <form class="chat-form"><textarea name="body" rows="1" placeholder="Type a message" maxlength="2000" aria-label="Message"></textarea>
        <button class="btn" type="submit">Send</button></form>
    </div>`;
  view.querySelectorAll('[data-call]').forEach((b) => {
    b.onclick = () => import('./call.js').then((c) => c.startCall(id, other.other_name, b.dataset.call));
  });
  const body = view.querySelector('.chat-body');
  const form = view.querySelector('form');
  const box = form.querySelector('textarea');
  const msgs = new Map();
  let lastDay = '';
  function add(m) {
    if (msgs.has(m.id)) return;
    msgs.set(m.id, m);
    const day = localDate(new Date(m.created_at));
    if (day !== lastDay) { lastDay = day; body.insertAdjacentHTML('beforeend', `<div class="day-sep">${esc(fmtDate(day))}</div>`); }
    const mine = m.sender_id === me.id;
    body.insertAdjacentHTML('beforeend', `<div class="bubble ${mine ? 'me' : 'them'}" data-id="${m.id}">${esc(m.body)}<span class="meta">${esc(clock(m.created_at))}${mine ? ` <span data-tick>${m.read_at ? '✓✓' : '✓'}</span>` : ''}</span></div>`);
  }
  const scroll = () => { body.scrollTop = body.scrollHeight; };
  first.messages.forEach(add);
  if (!first.messages.length) body.innerHTML = `<div class="empty" data-empty>Say hello 👋</div>`;
  scroll();
  const markRead = () => api(`/conversations/${id}/read`, { method: 'POST' }).catch(() => {});
  markRead();
  const lastId = () => Math.max(0, ...msgs.keys());

  async function sendNow() {
    const text = box.value.trim();
    if (!text) return;
    box.value = '';
    try {
      const m = await api(`/conversations/${id}/messages`, { method: 'POST', body: { body: text } });
      body.querySelector('[data-empty]')?.remove();
      add(m); scroll();
    } catch (e) { box.value = text; toast(e.message, true); }
  }
  form.onsubmit = (e) => { e.preventDefault(); sendNow(); };
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); sendNow(); } });

  return onEvent(async (type, data) => {
    if (!view.isConnected) return;
    if (type === 'message' && data.conversation_id === id) {
      body.querySelector('[data-empty]')?.remove();
      add(data); scroll();
      if (data.sender_id !== me.id) markRead();
    } else if (type === 'read' && data.conversation_id === id && !data.self) {
      view.querySelectorAll('[data-tick]').forEach((t) => { t.textContent = '✓✓'; });
    } else if (type === 'reconnect') {
      const more = await api(`/conversations/${id}/messages?after=${lastId()}`).catch(() => null);
      if (more) { more.messages.forEach(add); scroll(); markRead(); }
    }
  });
}

/** Keeps the unread-messages dot on the bottom nav up to date. */
export function trackUnread(navEl) {
  const dot = navEl.querySelector('[data-unread]');
  const refresh = () => api('/summary').then((s) => {
    dot.textContent = s.unread > 99 ? '99+' : s.unread;
    dot.classList.toggle('hidden', !s.unread);
  }).catch(() => {});
  refresh();
  onEvent((t) => { if (t === 'message' || t === 'read' || t === 'reconnect') refresh(); });
}
