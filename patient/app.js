import {
  $, $$, esc, api, toast, localDate, addDays, fmtDate, fmtTime, WEEKDAYS, initials, km, statusBadge, empty,
  mapsLink, onEvent, connectEvents, startRouter, formData, busy, getLocation, makeMap, pickLocation, modal,
  renderAuth, renderConversations, renderChat, trackUnread, tracker, payBadge, rupees, stars, ratingLine, showUpiSheet, dueOf,
} from '../shared/core.js';
import { initCalls } from '../shared/call.js';
import { videoTile, wireVideos } from '../shared/video.js';
import { showBill } from '../shared/bill.js';

const root = document.getElementById('app');
let me = null;
let coords = null;
let specialties = [];
const filters = { q: '', specialty: '', radius: '0', view: 'list', home: false };
const known = new Map(); // appointment id -> {status, pay_status} for friendly alerts

const CATEGORIES = [
  ['🦴', 'Back & neck pain', 'Orthopedic Physio'],
  ['🦵', 'Knee & joints', 'Orthopedic Physio'],
  ['⚽', 'Sports injury', 'Sports Physio'],
  ['🧠', 'Stroke & nerves', 'Neuro Physio'],
  ['👶', 'Child care', 'Pediatric Physio'],
  ['👵', 'Elderly care', 'Geriatric Physio'],
  ['🤰', "Women's health", "Women's Health Physio"],
  ['🫁', 'Breathing & heart', 'Cardio-Respiratory Physio'],
];

async function boot() {
  try { me = await api('/me'); } catch (e) {
    if (e.status !== 401) { root.innerHTML = `<div class="card error" style="margin:1rem">${esc(e.message)}</div>`; return; }
  }
  specialties = (await api('/meta').catch(() => ({ specialties: [] }))).specialties;
  if (!me) {
    renderAuth(root, {
      role: 'patient', title: 'PhysioConnect', tagline: 'Expert physiotherapy at clinic or at home', icon: '🩺',
      onDone: (u) => { me = u; shell(); },
    });
    return;
  }
  shell();
}

function shell() {
  coords = me.profile?.lat != null ? { lat: me.profile.lat, lng: me.profile.lng } : null;
  root.innerHTML = `
    <header class="topbar"><span class="logo">🩺 PhysioConnect</span><a class="who ellipsis" href="#/profile">${esc(me.name)}</a></header>
    <main id="view"></main>
    <nav class="nav" aria-label="Main">
      <a href="#/" data-nav="/,/find,/doctor,/booked"><span class="ico">🏠</span>Home</a>
      <a href="#/appointments" data-nav="/appointments"><span class="ico">📅</span>My visits<span class="dot hidden" data-topay></span></a>
      <a href="#/messages" data-nav="/messages,/chat"><span class="ico">💬</span>Chat<span class="dot hidden" data-unread></span></a>
      <a href="#/exercises" data-nav="/exercises"><span class="ico">🏃</span>Exercises</a>
      <a href="#/profile" data-nav="/profile"><span class="ico">👤</span>Profile</a>
    </nav>`;
  const nav = $('.nav');
  connectEvents();
  initCalls(me);
  trackUnread(nav);
  const payDot = $('[data-topay]', nav);
  const refreshVisits = async () => {
    const list = await api('/appointments').catch(() => null);
    if (!list) return;
    for (const a of list) known.set(a.id, { status: a.status, pay_status: a.pay_status, bill: a.bill?.made_at });
    const n = list.filter(needsPay).length;
    payDot.textContent = n; payDot.classList.toggle('hidden', !n);
  };
  refreshVisits();
  onEvent((type, a) => {
    if (type === 'appointment') {
      const old = known.get(a.id);
      if (old && old.status !== a.status && ['confirmed', 'declined', 'completed'].includes(a.status)) {
        const msg = { confirmed: '✅ confirmed your visit', declined: 'could not take your visit', completed: 'marked your visit completed' }[a.status];
        toast(`${a.doctor_name} ${msg} (${fmtDate(a.date)} ${fmtTime(a.time)})`);
      } else if (old && a.bill && old.bill !== a.bill.made_at) {
        toast(`🧾 ${a.doctor_name} sent your bill: ${rupees(a.bill.total)}. See My visits.`);
      } else if (old && old.pay_status !== a.pay_status && a.pay_status === 'paid') {
        toast(`✓ ${a.doctor_name} received your payment of ${rupees(a.paid_amount || a.fee)}`);
      } else if (old && old.pay_status === 'claimed' && a.pay_status === 'unpaid') {
        toast(`${a.doctor_name} could not find your payment. Please check and pay again.`, true);
      }
      known.set(a.id, { status: a.status, pay_status: a.pay_status, bill: a.bill?.made_at });
      refreshVisits();
    }
    if (type === 'exercise' && !a.log && a.patient_id != null) toast('🏃 Your exercise plan was updated');
    if (type === 'reconnect') refreshVisits();
  });
  startRouter([
    ['/', home],
    ['/find', find],
    ['/doctor/:id', doctorPage],
    ['/booked/:id', booked],
    ['/appointments', appointments],
    ['/messages', (v) => renderConversations(v, me)],
    ['/chat/:id', (v, p) => renderChat(v, p.id, me, '#/messages')],
    ['/exercises', exercises],
    ['/profile', profile],
  ], $('#view'), (path) => {
    $$('[data-nav]', nav).forEach((a) => {
      const keys = a.dataset.nav.split(',');
      a.classList.toggle('active', keys.some((k) => (k === '/' ? path === '/' : path.startsWith(k))));
    });
  });
}

const needsPay = (a) => ['confirmed', 'completed'].includes(a.status) && a.pay_status === 'unpaid' && a.upi_id;

async function saveCoords(p) {
  me = await api('/me', { method: 'PUT', body: { lat: p.lat, lng: p.lng } });
  coords = { lat: p.lat, lng: p.lng };
}
async function askLocation(after) {
  const { el, close } = modal(`
    <h2>Where do you need physiotherapy?</h2>
    <p class="muted small">We show the nearest doctors first.</p>
    <button class="option" data-gps><span class="big">📍</span><span><b>Use my current location</b><br><span class="small muted">Uses your phone's GPS</span></span></button>
    <button class="option" data-map><span class="big">🗺️</span><span><b>Choose on map</b><br><span class="small muted">Tap your area on the map</span></span></button>
    <div class="form-error" data-err></div>
    <button class="btn ghost block" data-x>Not now</button>`);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-gps]').onclick = async () => {
    try { await saveCoords(await getLocation()); close(); toast('Location saved'); after?.(); } catch (e) { el.querySelector('[data-err]').textContent = e.message; }
  };
  el.querySelector('[data-map]').onclick = async () => {
    close();
    const p = await pickLocation(coords, 'Your location');
    if (p) { await saveCoords(p); toast('Location saved'); after?.(); }
  };
}

// ---------------- Home ----------------
async function home(view) {
  const [list, appts] = await Promise.all([
    api('/doctors?' + new URLSearchParams(coords ? { lat: coords.lat, lng: coords.lng } : {})),
    api('/appointments'),
  ]);
  const today = localDate();
  const next = appts.filter((a) => ['requested', 'confirmed'].includes(a.status) && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const toPay = appts.filter(needsPay);
  const first = me.name.split(' ')[0];
  view.innerHTML = `
    <div class="hello"><div><div class="muted small">Namaste 🙏</div><h1>Hi ${esc(first)}</h1></div>
      <button class="loc-pill" data-loc>📍 <span class="ellipsis">${coords ? esc(me.profile.city || 'Near me') : 'Set location'}</span> ▾</button></div>
    <a class="search-fake" href="#/find">🔍 <span>Search doctor, clinic or problem</span></a>
    ${toPay.length ? `<a class="card notice tap" href="#/appointments">💳 <b>${toPay.length} visit${toPay.length > 1 ? 's' : ''} to pay</b> · ${rupees(toPay.reduce((s, a) => s + dueOf(a), 0))}. Tap to pay by UPI →</a>` : ''}
    ${next ? `<div class="section-title">Your next visit</div>
      <a class="card next-visit tap" href="#/appointments">
        <div class="between"><b>${esc(fmtDate(next.date))}, ${fmtTime(next.time)}</b>${statusBadge(next.status)}</div>
        <div class="flex" style="margin-top:.5rem;flex-wrap:nowrap"><div class="avatar">${esc(initials(next.doctor_name))}</div>
          <div class="grow"><div class="row-title ellipsis">${esc(next.doctor_name)}</div>
          <div class="small muted ellipsis">${next.visit_type === 'home' ? '🏠 Home visit' : '🏥 ' + esc(next.clinic_name || 'Clinic')}</div></div></div>
        ${tracker(next.status)}</a>` : ''}
    <div class="section-title">What do you need help with?</div>
    <div class="cat-grid">${CATEGORIES.map(([ico, label, sp], i) => `<button class="cat" data-cat="${i}"><span class="ico">${ico}</span>${esc(label)}</button>`).join('')}</div>
    <button class="promo" data-home><span><b>Physio at home</b><br><span class="small">Doctor visits you. No travel, no waiting.</span></span><span class="big">🏠</span></button>
    <div class="between section-title"><span>${coords ? 'Top physios near you' : 'Physiotherapists'}</span><a href="#/find" class="small">See all →</a></div>
    ${!coords ? `<button class="card notice tap block-btn" data-loc2>📍 <b>Set your location</b> to see the nearest doctors first</button>` : ''}
    <div class="doc-list">${list.slice(0, 6).map(doctorCard).join('') || `<div class="card">${empty('🔎', 'No doctors yet in the app.')}</div>`}</div>`;
  $('[data-loc]', view).onclick = () => askLocation(() => home(view));
  $('[data-loc2]', view)?.addEventListener('click', () => askLocation(() => home(view)));
  $$('[data-cat]', view).forEach((b) => {
    b.onclick = () => { const c = CATEGORIES[b.dataset.cat]; Object.assign(filters, { specialty: c[2], q: '', home: false }); location.hash = '#/find'; };
  });
  $('[data-home]', view).onclick = () => { Object.assign(filters, { home: true, specialty: '', q: '' }); location.hash = '#/find'; };
  return onEvent((t) => { if (t === 'appointment' && view.isConnected) home(view); });
}

function doctorCard(d) {
  return `<a class="doc-card" href="#/doctor/${d.id}">
    <div class="avatar lg">${esc(initials(d.name))}</div>
    <div class="grow">
      <div class="between"><div class="row-title ellipsis">${esc(d.name)}</div><b class="fee">${rupees(d.fee)}</b></div>
      <div class="small muted ellipsis">${esc(d.specialty)}${d.experience_years ? ` · ${d.experience_years} yrs exp` : ''}</div>
      <div class="small ellipsis">${esc(d.clinic_name || 'Clinic')}${d.city ? ', ' + esc(d.city) : ''}</div>
      <div class="flex tags">${ratingLine(d)}${d.distance_km != null ? `<span class="tag">📍 ${km(d.distance_km)}</span>` : ''}${d.home_visit ? `<span class="tag">🏠 Home ${rupees(d.home_fee || d.fee)}</span>` : ''}</div>
    </div>
  </a>`;
}

// ---------------- Find doctors ----------------
async function find(view) {
  view.innerHTML = `
    <div class="between"><h1>Find a physiotherapist</h1><button class="btn ghost sm" data-loc>📍 ${coords ? 'Change' : 'Location'}</button></div>
    <input type="search" placeholder="Search doctor, clinic or city" value="${esc(filters.q)}" aria-label="Search" data-q>
    <div class="chips" style="margin-top:.6rem">
      <button class="chip ${filters.home ? 'on' : ''}" data-home>🏠 Home visit</button>
      <button class="chip ${filters.specialty ? '' : 'on'}" data-sp="">All</button>
      ${specialties.map((s) => `<button class="chip ${filters.specialty === s ? 'on' : ''}" data-sp="${esc(s)}">${esc(s)}</button>`).join('')}
    </div>
    <div class="between" style="margin-bottom:.7rem">
      <select data-radius style="width:auto" aria-label="Distance" ${coords ? '' : 'disabled'}>
        ${[['0', 'Any distance'], ['2', 'Within 2 km'], ['5', 'Within 5 km'], ['10', 'Within 10 km'], ['25', 'Within 25 km'], ['50', 'Within 50 km']]
    .map(([v, t]) => `<option value="${v}" ${filters.radius === v ? 'selected' : ''}>${t}</option>`).join('')}
      </select>
      <div class="tabs" style="margin:0;width:160px"><button data-v="list" class="${filters.view === 'list' ? 'on' : ''}">List</button><button data-v="map" class="${filters.view === 'map' ? 'on' : ''}">Map</button></div>
    </div>
    <div data-results><div class="loading">Searching…</div></div>`;

  const results = $('[data-results]', view);
  let seq = 0, mapState = null;
  async function load() {
    const my = ++seq;
    const qs = new URLSearchParams({ q: filters.q, specialty: filters.specialty, radius: coords ? filters.radius : '0' });
    if (coords) { qs.set('lat', coords.lat); qs.set('lng', coords.lng); }
    let list;
    try { list = await api('/doctors?' + qs); } catch (e) { results.innerHTML = `<div class="card error">${esc(e.message)}</div>`; return; }
    if (my !== seq || !view.isConnected) return;
    if (filters.home) list = list.filter((d) => d.home_visit);
    if (filters.view === 'map') return drawMap(list);
    mapState?.map.remove(); mapState = null;
    results.innerHTML = list.length ? `<p class="muted small">${list.length} physiotherapist${list.length > 1 ? 's' : ''} found</p><div class="doc-list">${list.map(doctorCard).join('')}</div>`
      : `<div class="card">${empty('🔎', 'No doctors found. Try another search or a bigger distance.')}</div>`;
  }
  async function drawMap(list) {
    mapState?.map.remove(); mapState = null;
    results.innerHTML = '<div class="map" style="height:60vh" data-map></div><p class="muted small">Tap a pin to see the doctor.</p>';
    const located = list.filter((d) => d.lat != null);
    const center = coords || located[0] || { lat: 22.5, lng: 79 };
    const m = await makeMap($('[data-map]', results), center, coords || located.length ? 12 : 5);
    if (!m) return;
    mapState = m;
    const pts = [];
    if (coords) {
      m.L.circleMarker([coords.lat, coords.lng], { radius: 9, color: '#1d4ed8', fillColor: '#3b82f6', fillOpacity: 0.9 }).addTo(m.map).bindPopup('You are here');
      pts.push([coords.lat, coords.lng]);
    }
    for (const d of located) {
      const div = document.createElement('div');
      div.innerHTML = `<b>${esc(d.name)}</b><br>${esc(d.specialty)}<br>${esc(d.clinic_name)}${d.distance_km != null ? ' · ' + km(d.distance_km) : ''}<br>${rupees(d.fee)}<br><a href="#/doctor/${d.id}">View & book →</a>`;
      m.L.marker([d.lat, d.lng]).addTo(m.map).bindPopup(div);
      pts.push([d.lat, d.lng]);
    }
    if (pts.length > 1) m.map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 });
  }

  let t;
  $('[data-q]', view).oninput = (e) => { filters.q = e.target.value; clearTimeout(t); t = setTimeout(load, 250); };
  $$('[data-sp]', view).forEach((b) => { b.onclick = () => { filters.specialty = b.dataset.sp; $$('[data-sp]', view).forEach((x) => x.classList.toggle('on', x === b)); load(); }; });
  $('[data-home]', view).onclick = (e) => { filters.home = !filters.home; e.currentTarget.classList.toggle('on', filters.home); load(); };
  $('[data-radius]', view).onchange = (e) => { filters.radius = e.target.value; load(); };
  $$('[data-v]', view).forEach((b) => { b.onclick = () => { filters.view = b.dataset.v; $$('[data-v]', view).forEach((x) => x.classList.toggle('on', x === b)); load(); }; });
  $('[data-loc]', view).onclick = () => askLocation(() => find(view));
  load();
  return () => { mapState?.map.remove(); };
}

// ---------------- Doctor profile + booking ----------------
function partOfDay(t) { const h = Number(t.slice(0, 2)); return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening'; }

async function doctorPage(view, params) {
  const qs = coords ? `?lat=${coords.lat}&lng=${coords.lng}` : '';
  const d = await api(`/doctors/${encodeURIComponent(params.id)}${qs}`);
  const hours = Object.fromEntries(d.hours.map((h) => [h.weekday, h]));
  const reviews = d.reviews_list || [];
  // the address of the last home visit is filled in again to save typing
  const lastHome = d.home_visit ? (await api('/appointments').catch(() => [])).filter((a) => a.visit_address).sort((a, b) => b.id - a.id)[0] : null;
  view.innerHTML = `
    <a href="#/" class="small">← Back</a>
    <div class="card doc-hero" style="margin-top:.5rem">
      <div class="flex" style="flex-wrap:nowrap"><div class="avatar xl">${esc(initials(d.name))}</div>
        <div class="grow"><h1 style="margin:0">${esc(d.name)}</h1>
          <div class="muted">${esc(d.specialty)}${d.qualification ? ' · ' + esc(d.qualification) : ''}</div>
          <div style="margin-top:.25rem">${ratingLine(d)}</div></div></div>
      <div class="facts">
        <div><b>${d.experience_years || '–'}</b><span>Years exp.</span></div>
        <div><b>${rupees(d.fee)}</b><span>At clinic</span></div>
        <div><b>${d.distance_km != null ? km(d.distance_km) : '–'}</b><span>Away</span></div>
        <div><b>${d.home_visit ? rupees(d.home_fee || d.fee) : 'No'}</b><span>Home visit</span></div>
      </div>
      <div class="flex" style="margin-top:.9rem">
        <button class="btn ghost grow" data-msg>💬 Chat</button>
        ${d.lat != null ? `<a class="btn ghost grow" target="_blank" rel="noopener" href="${mapsLink(d.lat, d.lng)}">🧭 Directions</a>` : ''}
      </div>
    </div>
    ${!d.accepting ? '<div class="card notice">This doctor is not taking new bookings right now. You can still send a message.</div>' : ''}
    <div class="card" id="book"><h2>Book a visit</h2>
      <div class="step-label">1. Choose day</div>
      <div class="dates" data-dates></div>
      <div class="step-label">2. Choose time</div>
      <div data-slots></div>
      <form data-form class="hidden">
        <div class="step-label">3. Where?</div>
        <div class="choice-row">
          <label class="choice"><input type="radio" name="visit_type" value="clinic" checked><span>🏥<b>At clinic · ${rupees(d.fee)}</b><small>${esc(d.clinic_name || 'Clinic')}</small></span></label>
          ${d.home_visit ? `<label class="choice"><input type="radio" name="visit_type" value="home"><span>🏠<b>At my home · ${rupees(d.home_fee || d.fee)}</b><small>Doctor comes to you</small></span></label>` : ''}
        </div>
        <div class="home-box hidden" data-homebox>
          <label>📍 Your home location</label>
          <div class="small" data-locstate></div>
          <div class="flex" style="margin-top:.5rem"><button type="button" class="btn sm" data-hgps>📍 Use my current location</button><button type="button" class="btn ghost sm" data-hmap>🗺️ Choose on map</button></div>
          <label for="haddr">Full address (house no, street, area, landmark)</label>
          <textarea id="haddr" name="address" maxlength="400" placeholder="e.g. H-42, 2nd floor, Sector 18, near metro station, Noida">${esc(lastHome?.visit_address || '')}</textarea>
          <p class="tiny muted" style="margin:.3rem 0 0">Only this doctor sees your address.</p>
        </div>
        <label for="reason">Tell the doctor your problem (optional)</label>
        <textarea id="reason" name="reason" maxlength="500" placeholder="e.g. Lower back pain for 2 weeks">${esc(me.profile?.problem || '')}</textarea>
        <div class="summary" data-summary></div>
        <div class="form-error"></div>
        <button class="btn block big" type="submit">Confirm booking</button>
        <p class="tiny muted center">Pay after the doctor confirms · UPI or cash · Free cancellation</p>
      </form>
    </div>
    ${d.bio ? `<div class="card"><h2>About</h2><p style="white-space:pre-wrap">${esc(d.bio)}</p></div>` : ''}
    ${d.services?.length ? `<div class="card"><h2>Services & prices</h2>${d.services.map((s) => `<div class="between small" style="padding:.3rem 0"><span>${esc(s.name)}</span><b>${rupees(s.price)}</b></div>`).join('')}</div>` : ''}
    <div class="card"><h2>Clinic</h2>
      <p><b>${esc(d.clinic_name || 'Not added yet')}</b><br><span class="muted">${esc([d.address, d.city].filter(Boolean).join(', '))}</span></p>
      ${d.lat != null ? '<div class="map sm" data-map></div>' : ''}
      <dl class="kv">${[1, 2, 3, 4, 5, 6, 0].map((w) => `<dt>${WEEKDAYS[w]}</dt><dd>${hours[w] ? `${fmtTime(hours[w].start_time)} – ${fmtTime(hours[w].end_time)}` : '<span class="muted">Closed</span>'}</dd>`).join('')}</dl>
    </div>
    <div class="card"><h2>Patient reviews ${d.reviews ? `<span class="rating">★ ${Number(d.rating).toFixed(1)}</span>` : ''}</h2>
      ${reviews.length ? reviews.map((r) => `<div class="review">${stars(r.rating)} <b class="small">${esc(r.patient_name)}</b> <span class="tiny muted">${esc(fmtDate(localDate(new Date(r.created_at))))}</span>
        ${r.comment ? `<div class="small">${esc(r.comment)}</div>` : ''}</div>`).join('') : '<p class="muted small">No reviews yet.</p>'}
    </div>`;

  let map = null;
  if (d.lat != null) {
    makeMap($('[data-map]', view), { lat: d.lat, lng: d.lng }, 15).then((m) => {
      if (!m) return;
      map = m.map;
      m.L.marker([d.lat, d.lng]).addTo(m.map).bindPopup(esc(d.clinic_name || d.name));
      if (coords) m.L.circleMarker([coords.lat, coords.lng], { radius: 8, color: '#1d4ed8', fillOpacity: 0.8 }).addTo(m.map);
    });
  }
  $('[data-msg]', view).onclick = async (e) => {
    try { const c = await busy(e.target, () => api('/conversations', { method: 'POST', body: { doctor_id: d.id } })); location.hash = `#/chat/${c.id}`; } catch (ex) { toast(ex.message, true); }
  };

  const datesEl = $('[data-dates]', view), slotsEl = $('[data-slots]', view), form = $('[data-form]', view);
  let date = localDate(), time = null;
  const days = Array.from({ length: 14 }, (_, i) => addDays(localDate(), i));
  datesEl.innerHTML = days.map((x) => {
    const dt = new Date(x + 'T00:00:00');
    const open = !!hours[dt.getDay()];
    return `<button type="button" class="date-btn ${open ? '' : 'closed'}" data-date="${x}"><small>${x === localDate() ? 'Today' : WEEKDAYS[dt.getDay()]}</small><b>${dt.getDate()}</b><small>${open ? dt.toLocaleDateString('en-IN', { month: 'short' }) : 'Closed'}</small></button>`;
  }).join('');
  const summary = () => {
    const vt = form.querySelector('input[name=visit_type]:checked')?.value || 'clinic';
    $('[data-summary]', form).innerHTML = `<div class="between"><span>📅 ${esc(fmtDate(date))}, ${time ? fmtTime(time) : ''}</span><span>${vt === 'home' ? '🏠 Home' : '🏥 Clinic'}</span></div>
      <div class="between"><span>Visit fee</span><b>${rupees(vt === 'home' ? d.home_fee || d.fee : d.fee)}</b></div>`;
    $('[data-homebox]', form).classList.toggle('hidden', vt !== 'home');
  };
  async function loadSlots() {
    $$('[data-date]', datesEl).forEach((b) => b.classList.toggle('on', b.dataset.date === date));
    time = null; form.classList.add('hidden');
    slotsEl.innerHTML = '<span class="muted small">Loading times…</span>';
    const slots = await api(`/doctors/${d.id}/slots?date=${date}`);
    if (!slots.length) { slotsEl.innerHTML = '<p class="muted small">Doctor is not available on this day. Pick another day.</p>'; return; }
    if (!slots.some((s) => s.available)) { slotsEl.innerHTML = `<p class="muted small">${date === localDate() ? 'No more free times today.' : 'All times are booked on this day.'} Pick another day.</p>`; return; }
    const groups = {};
    for (const s of slots) (groups[partOfDay(s.time)] ||= []).push(s);
    slotsEl.innerHTML = Object.entries(groups).map(([g, list]) => `<div class="tiny muted slot-group">${g}</div>
      <div class="slots">${list.map((s) => `<button type="button" class="slot" data-time="${s.time}" ${s.available ? '' : 'disabled'}>${fmtTime(s.time)}</button>`).join('')}</div>`).join('');
  }
  datesEl.onclick = (e) => { const b = e.target.closest('[data-date]'); if (b) { date = b.dataset.date; loadSlots(); } };
  slotsEl.onclick = (e) => {
    const b = e.target.closest('[data-time]'); if (!b || b.disabled) return;
    time = b.dataset.time;
    $$('[data-time]', slotsEl).forEach((x) => x.classList.toggle('on', x === b));
    form.classList.remove('hidden');
    summary();
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  // Home visit: ask for the location straight away, with the full address
  let homeAt = null, asked = false;
  const showHome = (msg = '', bad = false) => {
    $('[data-locstate]', form).innerHTML = homeAt ? `✅ <b>Location added</b> · <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${homeAt.lat},${homeAt.lng}">see on map</a>`
      : `<span class="${bad ? 'warn-text' : ''}">${esc(msg || 'Add your location so the doctor can find you.')}</span>`;
  };
  const useGps = async () => {
    if (!homeAt) showHome('Getting your location… please allow it if your phone asks.');
    try { homeAt = await getLocation(); showHome(); } catch (e) { showHome(e.message, true); }
  };
  showHome();
  $('[data-hgps]', form).onclick = (e) => busy(e.currentTarget, useGps);
  $('[data-hmap]', form).onclick = async () => { const p = await pickLocation(homeAt || coords, 'Your home location'); if (p) { homeAt = p; showHome(); } };
  form.onchange = (e) => {
    summary();
    if (e.target.name === 'visit_type' && e.target.value === 'home' && !homeAt && !asked) { asked = true; useGps(); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.form-error', form); err.textContent = '';
    if (!time) { err.textContent = 'Please choose a time.'; return; }
    const home = form.querySelector('input[name=visit_type]:checked')?.value === 'home';
    if (home && !homeAt) { err.textContent = 'Please add your home location first.'; $('[data-homebox]', form).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (home && form.address.value.trim().length < 8) { err.textContent = 'Please write your full home address.'; form.address.focus(); return; }
    try {
      const a = await busy($('button[type=submit]', form), () => api('/appointments', { method: 'POST', body: { doctor_id: d.id, date, time, ...formData(form), ...(home ? homeAt : { address: '' }) } }));
      known.set(a.id, { status: a.status, pay_status: a.pay_status, bill: a.bill?.made_at });
      location.hash = `#/booked/${a.id}`;
    } catch (ex) { err.textContent = ex.message; if (ex.status === 409) loadSlots(); }
  };
  await loadSlots();
  return () => map?.remove();
}

async function booked(view, params) {
  const a = (await api('/appointments')).find((x) => String(x.id) === String(params.id));
  if (!a) { location.hash = '#/appointments'; return; }
  view.innerHTML = `<div class="success">
    <div class="tick">✓</div>
    <h1>Booking requested!</h1>
    <p class="muted">${esc(a.doctor_name)} will confirm soon. We'll tell you here.</p>
    <div class="card left">
      <div class="between"><b>${esc(fmtDate(a.date))}, ${fmtTime(a.time)}</b>${statusBadge(a.status)}</div>
      <div class="small muted" style="margin-top:.3rem">${a.visit_type === 'home' ? '🏠 Home visit' : '🏥 ' + esc(a.clinic_name || 'Clinic')} · ${rupees(a.fee)}</div>
      ${a.visit_address ? `<div class="small" style="margin-top:.3rem">📍 ${esc(a.visit_address)}</div>` : ''}
      ${tracker(a.status)}
    </div>
    <a class="btn block big" href="#/appointments">See my visits</a>
    <a class="btn ghost block" href="#/">Back to home</a></div>`;
}

// ---------------- Appointments ----------------
let apptTab = 'upcoming';
async function appointments(view) {
  const list = await api('/appointments');
  const today = localDate();
  const upcoming = list.filter((a) => ['requested', 'confirmed'].includes(a.status) && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const past = list.filter((a) => !upcoming.includes(a));
  const shown = apptTab === 'upcoming' ? upcoming : past;
  const toPay = past.filter(needsPay).length;
  view.innerHTML = `<h1>My visits</h1>
    <div class="tabs"><button data-t="upcoming" class="${apptTab === 'upcoming' ? 'on' : ''}">Upcoming (${upcoming.length})</button>
    <button data-t="past" class="${apptTab === 'past' ? 'on' : ''}">Past (${past.length})${toPay ? ' 💳' : ''}</button></div>
    ${shown.length ? shown.map(visitCard).join('')
    : `<div class="card">${empty('📅', apptTab === 'upcoming' ? 'No upcoming visits.' : 'No past visits.', '<br><a class="btn" style="margin-top:1rem" href="#/">Book a physiotherapist</a>')}</div>`}`;
  $$('[data-t]', view).forEach((b) => { b.onclick = () => { apptTab = b.dataset.t; appointments(view); }; });
  const byId = Object.fromEntries(list.map((a) => [a.id, a]));
  $$('[data-cancel]', view).forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Cancel this visit?')) return;
      try { await api(`/appointments/${b.dataset.cancel}/status`, { method: 'POST', body: { status: 'cancelled' } }); toast('Visit cancelled'); appointments(view); } catch (e) { toast(e.message, true); }
    };
  });
  $$('[data-chat]', view).forEach((b) => {
    b.onclick = async () => { const c = await api('/conversations', { method: 'POST', body: { doctor_id: b.dataset.chat } }); location.hash = `#/chat/${c.id}`; };
  });
  $$('[data-pay]', view).forEach((b) => {
    b.onclick = () => {
      const a = byId[b.dataset.pay];
      showUpiSheet({
        title: `Pay ${a.doctor_name}`, upi_id: a.upi_id, upi_name: a.upi_name || a.doctor_name, amount: dueOf(a),
        note: `PhysioConnect visit ${a.id}`, sub: `${fmtDate(a.date)}, ${fmtTime(a.time)} · money goes directly to the doctor`,
        onPaid: async (ref) => {
          await api(`/appointments/${a.id}/pay`, { method: 'POST', body: { ref } });
          known.set(a.id, { status: a.status, pay_status: 'claimed', bill: a.bill?.made_at });
          toast('Thank you! The doctor will confirm the payment.');
          appointments(view);
        },
      });
    };
  });
  $$('[data-bill]', view).forEach((b) => { b.onclick = () => showBill(byId[b.dataset.bill]); });
  $$('[data-rate]', view).forEach((b) => { b.onclick = () => rateVisit(byId[b.dataset.rate], () => appointments(view)); });
  return onEvent((t) => { if (t === 'appointment' && view.isConnected) appointments(view); });
}

function visitCard(a) {
  const canPay = needsPay(a);
  return `<div class="card visit">
    <div class="between"><b>${esc(fmtDate(a.date))}, ${fmtTime(a.time)}</b>${statusBadge(a.status)}</div>
    <div class="flex" style="margin-top:.55rem;flex-wrap:nowrap"><div class="avatar">${esc(initials(a.doctor_name))}</div>
      <div class="grow"><a href="#/doctor/${a.doctor_id}" class="row-title">${esc(a.doctor_name)}</a>
        <div class="small muted ellipsis">${a.visit_type === 'home' ? '🏠 Home visit' : '🏥 ' + esc(a.clinic_name || 'Clinic')}${a.address && a.visit_type === 'clinic' ? ', ' + esc(a.address) : ''}</div></div>
      <div class="right"><b>${rupees(a.fee)}</b>${payBadge(a)}</div></div>
    ${tracker(a.status)}
    ${a.visit_address ? `<div class="small muted">📍 ${esc(a.visit_address)}</div>` : ''}
    ${a.reason ? `<div class="small muted">Problem: ${esc(a.reason)}</div>` : ''}
    ${a.doctor_note ? `<div class="small card notice tight" style="margin:.5rem 0 0">📝 Doctor's note: ${esc(a.doctor_note)}</div>` : ''}
    ${a.review ? `<div class="small" style="margin-top:.4rem">Your rating: ${stars(a.review.rating)}</div>` : ''}
    <div class="flex" style="margin-top:.7rem">
      ${canPay ? `<button class="btn sm" data-pay="${a.id}">💳 Pay ${rupees(dueOf(a))}</button>` : ''}
      ${a.bill ? `<button class="btn ghost sm" data-bill="${a.id}">🧾 See bill</button>` : ''}
      ${a.status === 'completed' && !a.review ? `<button class="btn sm ok" data-rate="${a.id}">★ Rate visit</button>` : ''}
      <button class="btn ghost sm" data-chat="${a.doctor_id}">💬 Chat</button>
      ${a.lat != null && a.visit_type === 'clinic' && a.status === 'confirmed' ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="${mapsLink(a.lat, a.lng)}">🧭 Directions</a>` : ''}
      ${['requested', 'confirmed'].includes(a.status) ? `<button class="btn danger sm" data-cancel="${a.id}">Cancel</button>` : ''}
    </div>
    ${['confirmed', 'completed'].includes(a.status) && a.pay_status === 'unpaid' && !a.upi_id ? '<div class="tiny muted" style="margin-top:.4rem">Pay the doctor at the visit (cash / their UPI).</div>' : ''}
  </div>`;
}

function rateVisit(a, done) {
  let rating = 0;
  const { el, close } = modal(`
    <div class="between"><h2>How was your visit?</h2><button class="btn ghost sm" data-x>Close</button></div>
    <p class="muted small">${esc(a.doctor_name)} · ${esc(fmtDate(a.date))}</p>
    <div class="star-pick" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${n} star">★</button>`).join('')}</div>
    <textarea data-comment maxlength="500" placeholder="Tell others about your experience (optional)"></textarea>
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
      await busy(e.target, () => api(`/appointments/${a.id}/review`, { method: 'POST', body: { rating, comment: el.querySelector('[data-comment]').value } }));
      close(); toast('Thanks for your rating! ⭐'); done();
    } catch (ex) { el.querySelector('.form-error').textContent = ex.message; }
  };
}

// ---------------- Exercises ----------------
async function exercises(view) {
  const list = await api('/exercises');
  const left = list.filter((e) => !e.done_today).length;
  const pct = list.length ? Math.round(((list.length - left) / list.length) * 100) : 0;
  view.innerHTML = `<h1>My exercises</h1>
    ${list.length ? `<div class="card progress-card"><div class="between"><b>${left ? `${left} left for today` : 'All done for today! 🎉'}</b><span>${pct}%</span></div>
      <div class="bar"><span style="width:${pct}%"></span></div><div class="tiny muted">Tick each exercise after you do it. Your doctor sees your progress.</div></div>
    <div class="list">${list.map((e) => `<div class="ex-item">
      <label class="row ${e.done_today ? 'ex-done' : ''}" style="margin:0;font-weight:400;cursor:pointer">
        <input type="checkbox" class="checkbox-big" data-ex="${e.id}" ${e.done_today ? 'checked' : ''} aria-label="Done today">
        <div class="grow"><div class="row-title">${esc(e.title)}</div>
          ${e.sets_reps ? `<div class="small"><b>${esc(e.sets_reps)}</b></div>` : ''}
          ${e.instructions ? `<div class="small muted" style="white-space:pre-wrap">${esc(e.instructions)}</div>` : ''}
          <div class="tiny muted">By ${esc(e.doctor_name)} · done ${e.done_last7}/7 days</div></div>
      </label>${videoTile(e)}</div>`).join('')}</div>`
    : `<div class="card">${empty('🏃', 'No exercises yet. Your doctor will add them after your visit.')}</div>`}`;
  wireVideos(view, list);
  $$('[data-ex]', view).forEach((cb) => {
    cb.onchange = async () => {
      try { await api(`/exercises/${cb.dataset.ex}/done`, { method: 'POST', body: { done: cb.checked } }); exercises(view); } catch (e) { cb.checked = !cb.checked; toast(e.message, true); }
    };
  });
  return onEvent((t) => { if (t === 'exercise' && view.isConnected) exercises(view); });
}

// ---------------- Profile ----------------
async function profile(view) {
  me = await api('/me');
  const p = me.profile || {};
  view.innerHTML = `
    <div class="profile-head"><div class="avatar xl">${esc(initials(me.name))}</div><div><h1 style="margin:0">${esc(me.name)}</h1><div class="muted small">📱 ${esc(me.phone)}</div></div></div>
    <form class="card" data-profile><h2>My details</h2>
      <label>Full name</label><input name="name" value="${esc(me.name)}" required>
      <label>Email (optional)</label><input name="email" type="email" value="${esc(me.email)}">
      <div class="grid2">
        <div><label>Age</label><input name="age" type="number" min="0" max="120" value="${p.age ?? ''}"></div>
        <div><label>Gender</label><select name="gender">${[['', '—'], ['male', 'Male'], ['female', 'Female'], ['other', 'Other']].map(([v, t]) => `<option value="${v}" ${p.gender === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      </div>
      <label>My problem</label><textarea name="problem" maxlength="300" placeholder="e.g. Knee pain after running">${esc(p.problem)}</textarea>
      <label>City</label><input name="city" value="${esc(p.city)}">
      <div class="form-error"></div>
      <button class="btn block">Save</button>
    </form>
    <div class="card between"><div><b>📍 My location</b><div class="small muted">${coords ? 'Saved – nearest doctors are shown first' : 'Not set'}</div></div>
      <button class="btn ghost sm" data-loc>${coords ? 'Change' : 'Set location'}</button></div>
    <details class="card"><summary><b>🔒 Change password</b></summary>
      <form data-pass>
      <label>Current password</label><input name="current" type="password" autocomplete="current-password" required>
      <label>New password</label><input name="next" type="password" autocomplete="new-password" minlength="6" required>
      <div class="form-error"></div><button class="btn ghost block">Change password</button></form></details>
    <details class="card"><summary><b>❓ Help</b></summary>
      <p class="small"><b>How do I book?</b> Home → pick a problem or doctor → choose day and time → Confirm.</p>
      <p class="small"><b>How do I pay?</b> After the doctor confirms, open My visits → Pay. Scan the QR or tap "Pay with UPI app". Money goes straight to the doctor.</p>
      <p class="small"><b>Bill?</b> When the doctor sends a bill, open My visits → See bill → Print / Save as PDF.</p>
      <p class="small"><b>Video call?</b> Open Chat with your doctor and tap 🎥 (or 📞 for voice).</p>
    </details>
    <button class="btn danger block" data-logout>Log out</button>`;
  $('[data-profile]', view).onsubmit = async (e) => {
    e.preventDefault();
    try { me = await busy($('button', e.target), () => api('/me', { method: 'PUT', body: formData(e.target) })); $('.who').textContent = me.name; toast('Saved'); } catch (ex) { $('.form-error', e.target).textContent = ex.message; }
  };
  $('[data-loc]', view).onclick = () => askLocation(() => profile(view));
  $('[data-pass]', view).onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($('button', e.target), () => api('/me/password', { method: 'PUT', body: formData(e.target) })); e.target.reset(); toast('Password changed'); } catch (ex) { $('.form-error', e.target).textContent = ex.message; }
  };
  $('[data-logout]', view).onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); location.hash = ''; location.reload(); };
}

boot();
