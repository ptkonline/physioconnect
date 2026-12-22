import {
  $, $$, esc, api, toast, localDate, fmtDate, fmtTime, WEEKDAYS, initials, statusBadge, empty,
  onEvent, connectEvents, startRouter, formData, busy, makeMap, pickLocation, modal,
  renderAuth, renderConversations, renderChat, trackUnread, tracker, payBadge, rupees, stars, ratingLine, showUpiSheet, dueOf, icon, rateSheet, mapsLink, USE_SUPABASE,
} from '../shared/core.js';
import { initCalls } from '../shared/call.js';
import { cleanLink, prepareVideo, videoTile, wireVideos } from '../shared/video.js';
import { checkLines, editBill, linesEditor, serviceMenu, showBill, wireMenu } from '../shared/bill.js';

const root = document.getElementById('app');
let me = null;
let specialties = [];
const known = new Map();

async function boot() {
  try { me = await api('/me'); } catch (e) {
    if (e.status !== 401) { root.innerHTML = `<div class="card error" style="margin:1rem">${esc(e.message)}</div>`; return; }
  }
  specialties = (await api('/meta').catch(() => ({ specialties: [] }))).specialties;
  if (!me) {
    renderAuth(root, {
      role: 'doctor', title: 'PhysioConnect for Doctors', tagline: 'Get patients near you. Manage bookings, chats and payments.',
      extraRegister: `<label for="a-sp">Specialty</label><select id="a-sp" name="specialty">${specialties.map((s) => `<option>${esc(s)}</option>`).join('')}</select>`,
      onDone: (u) => { me = u; shell(); if (!u.profile?.clinic_name) location.hash = '#/profile'; },
    });
    return;
  }
  shell();
}

function shell() {
  root.innerHTML = `
    <header class="topbar"><span class="logo"><img src="icon.svg" alt="" width="32" height="32">PhysioConnect<small>Doctor</small></span><a class="who ellipsis" href="#/profile">${esc(me.name)}</a></header>
    <main id="view"></main>
    <nav class="nav" aria-label="Main">
      <a href="#/" data-nav="/">${icon('home')}Home</a>
      <a href="#/appointments" data-nav="/appointments">${icon('calendar')}Bookings<span class="dot hidden" data-pending></span></a>
      <a href="#/patients" data-nav="/patients,/patient/">${icon('users')}Patients</a>
      <a href="#/messages" data-nav="/messages,/chat">${icon('chat')}Chat<span class="dot hidden" data-unread></span></a>
      <a href="#/earnings" data-nav="/earnings">${icon('rupee')}Earnings<span class="dot hidden" data-paywait></span></a>
    </nav>`;
  const nav = $('.nav');
  connectEvents();
  initCalls(me);
  trackUnread(nav);
  const pendingDot = $('[data-pending]', nav), payDot = $('[data-paywait]', nav);
  const refresh = () => api('/summary').then((s) => {
    pendingDot.textContent = s.pending; pendingDot.classList.toggle('hidden', !s.pending);
    payDot.textContent = s.payments_waiting || 0; payDot.classList.toggle('hidden', !s.payments_waiting);
  }).catch(() => {});
  refresh();
  api('/appointments').then((l) => l.forEach((a) => known.set(a.id, { status: a.status, pay_status: a.pay_status }))).catch(() => {});
  onEvent((type, a) => {
    if (type === 'appointment') {
      refresh();
      const old = known.get(a.id);
      if (!old && a.status === 'requested') toast(`🔔 New booking: ${a.patient_name}, ${fmtDate(a.date)} ${fmtTime(a.time)}`);
      else if (old && old.status !== a.status && a.status === 'cancelled') toast(`${a.patient_name} cancelled ${fmtDate(a.date)} ${fmtTime(a.time)}`);
      else if (old && old.pay_status !== a.pay_status && a.pay_status === 'claimed') toast(`💰 ${a.patient_name} says they paid ${rupees(dueOf(a))}. Please check your bank app.`);
      known.set(a.id, { status: a.status, pay_status: a.pay_status });
    }
    if (type === 'reconnect') refresh();
  });
  startRouter([
    ['/', dashboard],
    ['/appointments', appointments],
    ['/patients', patients],
    ['/patient/:id', patientPage],
    ['/messages', (v) => renderConversations(v, me)],
    ['/chat/:id', (v, p) => renderChat(v, p.id, me, '#/messages')],
    ['/earnings', earnings],
    ['/profile', profile],
  ], $('#view'), (path) => {
    $$('[data-nav]', nav).forEach((a) => {
      const keys = a.dataset.nav.split(',');
      a.classList.toggle('active', keys.some((k) => (k === '/' ? path === '/' : path.startsWith(k))));
    });
  });
}

// ---------- shared appointment card ----------
function apptCard(a, { showPatient = true } = {}) {
  return `<div class="card visit" data-appt="${a.id}">
    <div class="between"><b>${esc(fmtDate(a.date))}, ${fmtTime(a.time)}</b>${statusBadge(a.status)}</div>
    ${showPatient ? `<div class="flex" style="margin-top:.5rem;flex-wrap:nowrap"><div class="avatar">${esc(initials(a.patient_name))}</div>
      <div class="grow"><a href="#/patient/${a.patient_id}" class="row-title">${esc(a.patient_name)}</a> ${a.patient_stars?.reviews ? ratingLine(a.patient_stars) : ''}
        <div class="small"><a href="tel:${esc(a.patient_phone)}">📞 ${esc(a.patient_phone)}</a></div></div>
      <div class="right"><b>${rupees(a.fee)}</b>${payBadge(a)}</div></div>`
    : `<div class="between" style="margin-top:.3rem"><span></span><span class="flex"><b>${rupees(a.fee)}</b>${payBadge(a)}</span></div>`}
    <div class="small muted" style="margin-top:.3rem">${a.visit_type === 'home' ? '🏠 Home visit – go to patient' : '🏥 At clinic'}</div>
    ${a.visit_type === 'home' && !['declined', 'cancelled'].includes(a.status) ? `<div class="addr"><b>📍 Patient's address</b><p>${esc(a.visit_address || 'Not given. Please ask in chat.')}</p>
      ${a.visit_lat != null ? `<a class="btn sm" target="_blank" rel="noopener" href="${mapsLink(a.visit_lat, a.visit_lng)}">🧭 Open in Google Maps</a>` : ''}</div>` : ''}
    ${a.reason ? `<div class="small" style="margin-top:.3rem">Problem: ${esc(a.reason)}</div>` : ''}
    ${a.doctor_note ? `<div class="small muted" style="margin-top:.3rem">Your note: ${esc(a.doctor_note)}</div>` : ''}
    ${a.review ? `<div class="small" style="margin-top:.3rem">Patient rating: ${stars(a.review.rating)} ${a.review.comment ? '“' + esc(a.review.comment) + '”' : ''}</div>` : ''}
    ${a.patient_review ? `<div class="small" style="margin-top:.3rem">You gave the patient: ${stars(a.patient_review.rating)} ${a.patient_review.comment ? '“' + esc(a.patient_review.comment) + '”' : ''}</div>` : ''}
    ${a.pay_status === 'claimed' ? `<div class="card notice tight small" style="margin:.6rem 0 0">💰 Patient says they paid ${rupees(dueOf(a))} by UPI${a.pay_ref ? ` (ref ${esc(a.pay_ref)})` : ''}. Check your bank/UPI app.
      <div class="flex" style="margin-top:.5rem"><button class="btn ok sm" data-pay="received">✓ Money received</button><button class="btn danger sm" data-pay="missing">Not received</button></div></div>` : ''}
    <div class="flex" style="margin-top:.7rem">
      ${a.status === 'requested' ? `<button class="btn ok" data-act="confirmed">✓ Accept</button><button class="btn danger" data-act="declined">Decline</button>` : ''}
      ${a.status === 'confirmed' ? `<button class="btn sm" data-act="completed">✓ Visit done</button><button class="btn danger sm" data-act="cancelled">Cancel</button>` : ''}
      ${['confirmed', 'completed'].includes(a.status) && a.pay_status === 'unpaid' ? `<button class="btn ghost sm" data-pay="cash">💵 Got cash ${rupees(dueOf(a))}</button>` : ''}
      ${['confirmed', 'completed'].includes(a.status) && a.pay_status !== 'claimed' ? `<button class="btn ghost sm" data-editbill>🧾 ${a.bill ? 'Change bill' : 'Make bill'}</button>` : ''}
      ${a.status === 'completed' && !a.patient_review ? '<button class="btn ok sm" data-ratep>★ Rate patient</button>' : ''}
      ${a.bill ? '<button class="btn ghost sm" data-showbill>See / print bill</button>' : ''}
      <button class="btn ghost sm" data-chat="${a.patient_id}">💬 Chat</button>
    </div></div>`;
}
function wireAppts(view, reload, list) {
  $$('[data-appt]', view).forEach((card) => {
    const id = card.dataset.appt;
    $('[data-ratep]', card)?.addEventListener('click', () => {
      const a = list.find((x) => String(x.id) === id);
      rateSheet({
        title: 'Rate this patient', sub: `${a.patient_name || 'Patient'} · ${fmtDate(a.date)}`, hint: 'Private note (optional). Only you and the app owner can read it.',
        send: (body) => api(`/appointments/${id}/review`, { method: 'POST', body }), done: reload,
      });
    });
    $$('[data-act]', card).forEach((b) => {
      b.onclick = async () => {
        const status = b.dataset.act;
        let note;
        if (status === 'completed') { note = prompt('Add a note for the patient (optional), e.g. advice or next visit:', ''); if (note === null) return; }
        if (status === 'declined' || status === 'cancelled') {
          note = prompt('Reason to tell the patient (optional):', ''); if (note === null) return;
        }
        try {
          await busy(b, () => api(`/appointments/${id}/status`, { method: 'POST', body: { status, ...(note ? { note } : {}) } }));
          toast({ confirmed: 'Booking accepted', declined: 'Booking declined', completed: 'Visit marked done', cancelled: 'Visit cancelled' }[status] || 'Saved');
          reload();
        } catch (e) { toast(e.message, true); }
      };
    });
    $$('[data-pay]', card).forEach((b) => {
      b.onclick = async () => {
        const kind = b.dataset.pay;
        if (kind === 'missing' && !confirm('Tell the patient the payment was not received?')) return;
        try {
          await busy(b, () => api(`/appointments/${id}/payment`, { method: 'POST', body: kind === 'missing' ? { received: false } : { received: true, method: kind === 'cash' ? 'cash' : 'upi' } }));
          toast(kind === 'missing' ? 'Patient informed' : 'Payment saved ✓'); reload();
        } catch (e) { toast(e.message, true); }
      };
    });
    const appt = list.find((x) => String(x.id) === id);
    const eb = $('[data-editbill]', card), sb = $('[data-showbill]', card);
    if (eb) eb.onclick = () => editBill(appt, me.profile.services || [], reload, (m) => { me = m; });
    if (sb) sb.onclick = () => showBill(appt);
    const c = $('[data-chat]', card);
    if (c) c.onclick = () => openChat(c.dataset.chat);
  });
}
async function openChat(patientId) {
  try { const c = await api('/conversations', { method: 'POST', body: { patient_id: patientId } }); location.hash = `#/chat/${c.id}`; } catch (e) { toast(e.message, true); }
}
const paidOn = (a, day) => a.paid_amount > 0 && a.paid_at && localDate(new Date(a.paid_at)) === day;

// ---------- Dashboard ----------
async function dashboard(view) {
  const [s, list, fresh] = await Promise.all([api('/summary'), api('/appointments'), api('/me')]);
  me = fresh;
  const today = localDate();
  const pending = list.filter((a) => a.status === 'requested' && a.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const todays = list.filter((a) => a.date === today && a.status === 'confirmed').sort((a, b) => a.time.localeCompare(b.time));
  const claimed = list.filter((a) => a.pay_status === 'claimed');
  const earnedToday = list.filter((a) => paidOn(a, today)).reduce((n, a) => n + a.paid_amount, 0);
  const p = me.profile;
  const missing = [!p.clinic_name && 'clinic name', p.lat == null && 'clinic location', !p.upi_id && 'UPI ID (to get paid online)'].filter(Boolean);
  const hour = new Date().getHours();
  view.innerHTML = `
    <div class="online ${p.accepting ? 'on' : ''}">
      <div><b>${p.accepting ? 'You are online' : 'You are offline'}</b><div class="small">${p.accepting ? 'Patients can find and book you' : 'Hidden from patients – no new bookings'}</div></div>
      <label class="switch"><input type="checkbox" data-online ${p.accepting ? 'checked' : ''} aria-label="Accept bookings"><span></span></label>
    </div>
    <h1>${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${esc(me.name.split(' ').slice(0, 2).join(' '))}</h1>
    ${missing.length ? `<a class="card notice tap" href="#/profile">⚠️ Complete your profile: add your <b>${missing.join(', ')}</b> →</a>` : ''}
    <div class="stats">
      <a class="stat" href="#/appointments"><b>${s.today}</b><span>Today's visits</span></a>
      <a class="stat" href="#/appointments"><b>${s.pending}</b><span>New requests</span></a>
      <a class="stat" href="#/earnings"><b>${rupees(earnedToday)}</b><span>Earned today</span></a>
      <a class="stat" href="#/messages"><b>${s.unread}</b><span>Unread chats</span></a>
    </div>
    <div class="flex quick">
      <button class="btn ghost grow" data-myqr>📱 Show my payment QR</button>
      <a class="btn ghost grow" href="#/patients">👥 My patients (${s.patients})</a>
    </div>
    ${claimed.length ? `<div class="section-title">Payments to check (${claimed.length})</div>${claimed.map((a) => apptCard(a)).join('')}` : ''}
    <div class="section-title">New booking requests</div>
    ${pending.length ? pending.map((a) => apptCard(a)).join('') : `<div class="card muted small">No new requests. Keep "online" on so patients can book you.</div>`}
    <div class="section-title">Today's schedule</div>
    ${todays.length ? todays.map((a) => apptCard(a)).join('') : `<div class="card muted small">No confirmed visits today.</div>`}`;
  $('[data-online]', view).onchange = async (e) => {
    try { me = await api('/me', { method: 'PUT', body: { accepting: e.target.checked } }); toast(e.target.checked ? 'You are online' : 'You are offline'); dashboard(view); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message, true); }
  };
  $('[data-myqr]', view).onclick = () => myQr();
  wireAppts(view, () => dashboard(view), list);
  return onEvent((t) => { if ((t === 'appointment' || t === 'message' || t === 'read') && view.isConnected) dashboard(view); });
}

function myQr() {
  const p = me.profile;
  if (!p.upi_id) { toast('Add your UPI ID in Profile first', true); location.hash = '#/profile'; return; }
  const { el, close } = modal(`<div class="between"><h2>Collect payment</h2><button class="btn ghost sm" data-x>Close</button></div>
    <label>Amount (optional)</label><input type="number" min="1" max="100000" data-amt value="${p.fee}">
    <button class="btn block big" data-go>Show QR</button>`);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-go]').onclick = () => {
    const amt = Number(el.querySelector('[data-amt]').value) || 0;
    close();
    showUpiSheet({ title: 'Scan to pay', upi_id: p.upi_id, upi_name: p.upi_name || me.name, amount: amt > 0 ? amt : null, note: `Physio visit – ${me.name}`, sub: `Pay ${me.name}` });
  };
}

// ---------- Appointments ----------
let tab = 'requests';
async function appointments(view) {
  const list = await api('/appointments');
  const today = localDate();
  const sortAsc = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
  const groups = {
    requests: list.filter((a) => a.status === 'requested' && a.date >= today).sort(sortAsc),
    upcoming: list.filter((a) => a.status === 'confirmed' && a.date >= today).sort(sortAsc),
    past: list.filter((a) => !((a.status === 'requested' || a.status === 'confirmed') && a.date >= today)),
  };
  const labels = { requests: 'Requests', upcoming: 'Upcoming', past: 'History' };
  view.innerHTML = `<h1>Bookings</h1>
    <div class="tabs">${Object.keys(groups).map((k) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${labels[k]} (${groups[k].length})</button>`).join('')}</div>
    ${groups[tab].length ? groups[tab].map((a) => apptCard(a)).join('') : `<div class="card">${empty('📅', 'Nothing here.')}</div>`}`;
  $$('[data-t]', view).forEach((b) => { b.onclick = () => { tab = b.dataset.t; appointments(view); }; });
  wireAppts(view, () => appointments(view), list);
  return onEvent((t) => { if (t === 'appointment' && view.isConnected) appointments(view); });
}

// ---------- Earnings ----------
async function earnings(view) {
  const [list, s] = await Promise.all([api('/appointments'), api('/summary')]);
  const today = localDate(), month = today.slice(0, 7);
  const paid = list.filter((a) => a.paid_amount > 0).sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
  const sum = (arr) => arr.reduce((n, a) => n + a.paid_amount, 0);
  const left = (arr) => arr.reduce((n, a) => n + dueOf(a), 0);
  const todayAmt = sum(paid.filter((a) => paidOn(a, today)));
  const monthAmt = sum(paid.filter((a) => a.paid_at && localDate(new Date(a.paid_at)).slice(0, 7) === month));
  const claimed = list.filter((a) => a.pay_status === 'claimed');
  const due = list.filter((a) => a.status === 'completed' && a.pay_status === 'unpaid');
  const upi = paid.filter((a) => a.pay_method === 'upi').length, cash = paid.length - upi;
  view.innerHTML = `<h1>Earnings</h1>
    <div class="earn-hero"><span class="small">This month</span><b>${rupees(monthAmt)}</b>
      <div class="flex small"><span>Today ${rupees(todayAmt)}</span><span>· All time ${rupees(sum(paid))}</span></div></div>
    ${s.commission_due ? `<div class="card notice small">Platform fee due: <b>${rupees(s.commission_due)}</b> (${rupees(s.commission_per_visit || 0)} per paid visit). Please pay the app owner.</div>` : ''}
    <div class="flex quick"><button class="btn grow" data-myqr>📱 Show my payment QR</button></div>
    ${claimed.length ? `<div class="section-title">Check these payments (${claimed.length})</div>${claimed.map((a) => apptCard(a)).join('')}` : ''}
    ${due.length ? `<div class="section-title">Not paid yet (${due.length}) · ${rupees(left(due))}</div>${due.map((a) => apptCard(a)).join('')}` : ''}
    <div class="section-title">Received (${paid.length}) · UPI ${upi} · Cash ${cash}</div>
    ${paid.length ? `<div class="list">${paid.slice(0, 100).map((a) => `<div class="row"><div class="avatar">${esc(initials(a.patient_name))}</div>
      <div class="grow"><div class="row-title ellipsis">${esc(a.patient_name)}</div><div class="tiny muted">Visit ${esc(fmtDate(a.date))} · ${a.pay_method === 'cash' ? '💵 Cash' : '📱 UPI'}${a.pay_ref ? ' · ref ' + esc(a.pay_ref) : ''}</div></div>
      <b class="money">+${rupees(a.paid_amount)}</b></div>`).join('')}</div>` : `<div class="card">${empty('💰', 'No payments yet. Add your UPI ID in Profile so patients can pay you online.')}</div>`}`;
  $('[data-myqr]', view).onclick = () => myQr();
  wireAppts(view, () => earnings(view), list);
  return onEvent((t) => { if (t === 'appointment' && view.isConnected) earnings(view); });
}

// ---------- Patients ----------
async function patients(view) {
  const list = await api('/patients');
  view.innerHTML = `<h1>My patients</h1>
    ${list.length ? `<input type="search" placeholder="Search by name or phone" data-q aria-label="Search patients" style="margin-bottom:.8rem">
    <div class="list" data-list></div>` : `<div class="card">${empty('👥', 'Patients appear here when they book or message you.')}</div>`}`;
  const draw = (term) => {
    const t = term.toLowerCase();
    const rows = list.filter((p) => !t || p.name.toLowerCase().includes(t) || p.phone.includes(t));
    $('[data-list]', view).innerHTML = rows.map((p) => `
      <a class="row" href="#/patient/${p.id}"><div class="avatar">${esc(initials(p.name))}</div>
        <div class="grow"><div class="row-title ellipsis">${esc(p.name)}</div>
          <div class="small muted ellipsis">${[p.age && `${p.age} yrs`, p.gender, p.problem].filter(Boolean).map(esc).join(' · ') || esc(p.phone)}</div></div>
        <div class="right tiny muted">${p.last_visit ? 'Last: ' + esc(fmtDate(p.last_visit)) : ''}<span>${p.visits} visits</span></div></a>`).join('')
      || '<div class="empty">No match.</div>';
  };
  if (list.length) { draw(''); $('[data-q]', view).oninput = (e) => draw(e.target.value); }
}

const TEMPLATES = [
  ['Glute bridge', '3 sets x 10 reps', 'Lie on your back, knees bent. Lift hips, hold 3 seconds, lower slowly.'],
  ['Straight leg raise', '3 sets x 10 reps each leg', 'Lie on back, one knee bent. Tighten thigh and lift straight leg to knee height.'],
  ['Cat-cow stretch', '2 sets x 10 reps', 'On hands and knees, slowly arch and round your back with breathing.'],
  ['Wall squat', '3 sets x 30 seconds', 'Back against wall, slide down to comfortable bend, hold.'],
  ['Neck isometrics', '5 reps x 5 seconds each side', 'Press hand against head without moving the neck. Front, back, sides.'],
  ['Shoulder pendulum', '2 minutes, 2 times a day', 'Lean forward with support, let arm hang and swing in small circles.'],
  ['Heel raises', '3 sets x 15 reps', 'Hold a support, rise up on toes slowly and lower.'],
  ['Quad sets', '3 sets x 10 reps', 'Sit with leg straight. Tighten the thigh, press knee down, hold 5 seconds.'],
  ['Chin tucks', '2 sets x 10 reps', 'Sit tall. Gently pull chin straight back, hold 3 seconds.'],
];

async function patientPage(view, params) {
  const pid = params.id;
  const [p, appts, exs] = await Promise.all([api(`/patients/${pid}`), api(`/appointments?patient_id=${pid}`), api(`/exercises?patient_id=${pid}`)]);
  view.innerHTML = `
    <a href="#/patients" class="small">← All patients</a>
    <div class="card" style="margin-top:.5rem">
      <div class="flex" style="flex-wrap:nowrap"><div class="avatar lg">${esc(initials(p.name))}</div>
        <div class="grow"><h1 style="margin:0">${esc(p.name)}</h1>
          ${p.reviews ? `<div>${ratingLine(p)}</div>` : ''}<div class="muted small">${[p.age && `${p.age} yrs`, p.gender, p.city].filter(Boolean).map(esc).join(' · ')}</div></div></div>
      ${p.problem ? `<p style="margin-top:.7rem"><b>Problem:</b> ${esc(p.problem)}</p>` : ''}
      <div class="flex" style="margin-top:.7rem"><button class="btn" data-chat>💬 Chat</button>
        <a class="btn ghost" href="tel:${esc(p.phone)}">📞 ${esc(p.phone)}</a></div>
    </div>
    <div class="section-title">Exercise plan</div>
    <div class="list">${exs.length ? exs.map((e) => `<div class="row"><div class="grow"><div class="row-title">${esc(e.title)} ${e.done_today ? '<span class="badge st-confirmed">Done today</span>' : ''}</div>
        <div class="small">${esc(e.sets_reps)}</div>${e.instructions ? `<div class="small muted">${esc(e.instructions)}</div>` : ''}
        ${videoTile(e)}<div class="tiny muted">Done ${e.done_last7}/7 days</div></div>
        <button class="btn danger sm" data-del="${e.id}" aria-label="Remove">Remove</button></div>`).join('') : '<div class="row muted small">No exercises yet.</div>'}</div>
    <form class="card" data-add><h2>Add exercise</h2>
      <p class="tiny muted">Tap a ready exercise to fill the form, then change anything.</p>
      <div class="chips">${TEMPLATES.map((t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t[0])}</button>`).join('')}</div>
      <label>Exercise name</label><input name="title" required maxlength="120">
      <label>Sets / reps</label><input name="sets_reps" maxlength="120" placeholder="e.g. 3 sets x 10 reps">
      <label>Instructions</label><textarea name="instructions" maxlength="1000"></textarea>
      ${USE_SUPABASE ? `<label>🎬 Short exercise video (up to 1.5 minutes)</label>
      <div class="vid-pick"><label class="btn ghost sm">🎥 Record now<input type="file" accept="video/*" capture="environment" data-vfile></label>
        <label class="btn ghost sm">📁 Choose from phone<input type="file" accept="video/*" data-vfile></label></div>
      <div class="small" data-vstate style="margin-top:.4rem"></div>` : ''}
      <label>▶️ Or a YouTube link (for longer videos)</label><input name="video_url" inputmode="url" maxlength="300" placeholder="https://youtu.be/…">
      <div class="form-error"></div><button class="btn block">Add to plan</button></form>
    <div class="section-title">Visits</div>
    ${appts.length ? appts.map((a) => apptCard(a, { showPatient: false })).join('') : '<div class="card muted small">No visits yet.</div>'}`;

  $('[data-chat]', view).onclick = () => openChat(pid);
  wireVideos(view, exs);
  const form = $('[data-add]', view);
  let videoPath = '', working = false;
  const vstate = $('[data-vstate]', form);
  $$('[data-vfile]', form).forEach((inp) => {
    inp.onchange = async () => {
      const file = inp.files[0]; inp.value = '';
      if (!file || working) return;
      working = true;
      const submit = $('button:not([type])', form); submit.disabled = true;
      try {
        vstate.textContent = 'Preparing video… keep this screen open.';
        const blob = await prepareVideo(file, (p) => { vstate.textContent = `Making the video smaller… ${p}%. Keep this screen open.`; });
        vstate.textContent = `Uploading… (${(blob.size / 1048576).toFixed(1)} MB)`;
        const { path } = await api('/exercise-video', { method: 'POST', body: { blob } });
        if (videoPath) api('/exercise-video', { method: 'DELETE', body: { path: videoPath } }).catch(() => {});
        videoPath = path;
        vstate.innerHTML = '✅ <b>Video added.</b> Now tap "Add to plan".';
      } catch (ex) { vstate.innerHTML = `<span class="warn-text">${esc(ex.message)}</span>`; }
      working = false; submit.disabled = false;
    };
  });
  // live updates must not wipe a half-filled form
  const editing = () => working || videoPath || form.title.value || form.instructions.value || form.video_url.value;
  $$('[data-tpl]', view).forEach((b) => {
    b.onclick = () => { const t = TEMPLATES[b.dataset.tpl]; form.title.value = t[0]; form.sets_reps.value = t[1]; form.instructions.value = t[2]; };
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const body = { patient_id: pid, ...formData(form), video_url: cleanLink(form.video_url.value), video_path: videoPath };
      await busy($('button:not([type])', form), () => api('/exercises', { method: 'POST', body })); toast('Exercise added'); patientPage(view, params); } catch (ex) { $('.form-error', form).textContent = ex.message; }
  };
  $$('[data-del]', view).forEach((b) => {
    b.onclick = async () => { if (!confirm('Remove this exercise from the plan?')) return; await api(`/exercises/${b.dataset.del}`, { method: 'DELETE' }); patientPage(view, params); };
  });
  wireAppts(view, () => patientPage(view, params), appts);
  return onEvent((t, d) => { if (view.isConnected && !editing() && (t === 'appointment' || (t === 'exercise' && (d.patient_id == null || String(d.patient_id) === String(pid))))) patientPage(view, params); });
}

// ---------- Profile & schedule ----------
async function profile(view) {
  const [fresh, sched] = await Promise.all([api('/me'), api('/schedule')]);
  me = fresh;
  const p = me.profile;
  const hours = Object.fromEntries(sched.hours.map((h) => [h.weekday, h]));
  view.innerHTML = `
    <div class="profile-head"><div class="avatar xl">${esc(initials(me.name))}</div><div><h1 style="margin:0">${esc(me.name)}</h1>
      <div class="muted small">📱 ${esc(me.phone)} · ${ratingLine(p)}</div></div></div>
    <form class="card" data-profile>
      <h2>About you</h2>
      <label>Full name</label><input name="name" value="${esc(me.name)}" required>
      <label>Specialty</label><select name="specialty">${specialties.map((s) => `<option ${p.specialty === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <div class="grid2">
        <div><label>Qualification</label><input name="qualification" value="${esc(p.qualification)}" placeholder="BPT, MPT"></div>
        <div><label>Experience (years)</label><input name="experience_years" type="number" min="0" max="70" value="${p.experience_years}"></div>
      </div>
      <div class="grid2">
        <div><label>🏥 Clinic visit fee (₹)</label><input name="fee" type="number" min="0" max="100000" value="${p.fee}"></div>
        <div><label>🏠 Home visit fee (₹)</label><input name="home_fee" type="number" min="0" max="100000" value="${p.home_fee || p.fee}"></div>
      </div>
      <label>About / services</label><textarea name="bio" maxlength="1000" placeholder="What you treat, languages you speak…">${esc(p.bio)}</textarea>
      <h2 style="margin-top:1.2rem">Clinic</h2>
      <label>Clinic name</label><input name="clinic_name" value="${esc(p.clinic_name)}">
      <label>Address</label><input name="address" value="${esc(p.address)}">
      <label>City</label><input name="city" value="${esc(p.city)}">
      <label class="check"><input type="checkbox" name="home_visit" ${p.home_visit ? 'checked' : ''}> I also do home visits</label>
      <h2 style="margin-top:1.2rem">Get paid online (UPI)</h2>
      <p class="tiny muted">Patients pay straight into your bank account through this UPI ID. Find it in GPay / PhonePe / Paytm → your profile.</p>
      <label>UPI ID</label><input name="upi_id" value="${esc(p.upi_id)}" placeholder="e.g. 9876543210@ybl" autocapitalize="off" spellcheck="false">
      <label>Name on bank account</label><input name="upi_name" value="${esc(p.upi_name)}" placeholder="As shown in your UPI app">
      <div class="form-error"></div><button class="btn block">Save profile</button>
    </form>
    <div class="card"><h2>🧾 Services & prices</h2>
      <p class="small muted">Your rate list, like a lab test menu. Tap a service, write your price and save. Then add services to any bill with one tap. Patients also see this list on your page.</p>
      <div data-lines></div><button type="button" class="btn ghost sm" data-addline>+ Write my own service</button>
      <details class="menu" ${p.services?.length ? '' : 'open'}><summary>Choose from physiotherapy services</summary>${serviceMenu(p.services || [])}</details>
      <div class="form-error" data-lineerr></div><button type="button" class="btn block" data-savelines>Save services</button></div>
    <div class="card"><div class="between"><div><h2 style="margin:0">📍 Clinic location</h2>
      <div class="small muted">${p.lat != null ? 'Patients nearby can find you.' : 'Not set – patients cannot find you by distance.'}</div></div>
      <button class="btn sm" data-loc>${p.lat != null ? 'Change' : 'Set on map'}</button></div>
      ${p.lat != null ? '<div class="map sm" style="margin:.8rem 0 0" data-map></div>' : ''}</div>
    <form class="card" data-sched><h2>🕘 Working hours</h2>
      <label>Appointment length</label><select name="slot">${[15, 20, 30, 45, 60].map((m) => `<option value="${m}" ${sched.slot_minutes === m ? 'selected' : ''}>${m} minutes</option>`).join('')}</select>
      ${[1, 2, 3, 4, 5, 6, 0].map((w) => `<div class="flex" style="margin-top:.55rem;flex-wrap:nowrap">
        <label class="check" style="width:80px;margin:0"><input type="checkbox" data-open="${w}" ${hours[w] ? 'checked' : ''}> ${WEEKDAYS[w]}</label>
        <input type="time" data-start="${w}" value="${hours[w]?.start_time || '10:00'}" aria-label="${WEEKDAYS[w]} start">
        <span>–</span><input type="time" data-end="${w}" value="${hours[w]?.end_time || '18:00'}" aria-label="${WEEKDAYS[w]} end"></div>`).join('')}
      <div class="form-error"></div><button class="btn block">Save working hours</button></form>
    <details class="card"><summary><b>🔒 Change password</b></summary><form data-pass>
      <label>Current password</label><input name="current" type="password" autocomplete="current-password" required>
      <label>New password</label><input name="next" type="password" autocomplete="new-password" minlength="6" required>
      <div class="form-error"></div><button class="btn ghost block">Change password</button></form></details>
    <button class="btn danger block" data-logout>Log out</button>`;

  let map = null;
  if (p.lat != null) makeMap($('[data-map]', view), { lat: p.lat, lng: p.lng }, 15).then((m) => { if (m) { map = m.map; m.L.marker([p.lat, p.lng]).addTo(m.map); } });

  $('[data-profile]', view).onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.form-error', e.target); err.textContent = '';
    try { me = await busy($('button', e.target), () => api('/me', { method: 'PUT', body: formData(e.target) })); $('.who').textContent = me.name; toast('Profile saved'); } catch (ex) { err.textContent = ex.message; }
  };
  const ed = linesEditor($('[data-lines]', view), p.services || []);
  wireMenu(view, ed);
  $('[data-addline]', view).onclick = () => ed.add().querySelector('input').focus();
  $('[data-savelines]', view).onclick = async (e) => {
    const err = $('[data-lineerr]', view); err.textContent = '';
    try { const services = checkLines(ed.items()); me = await busy(e.target, () => api('/me', { method: 'PUT', body: { services } })); toast('Services saved'); } catch (ex) { err.textContent = ex.message; }
  };
  $('[data-loc]', view).onclick = async () => {
    const pt = await pickLocation(p.lat != null ? p : null, 'Clinic location');
    if (!pt) return;
    try { await api('/me', { method: 'PUT', body: pt }); toast('Clinic location saved'); profile(view); } catch (e) { toast(e.message, true); }
  };
  $('[data-sched]', view).onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.form-error', e.target); err.textContent = '';
    const body = {
      slot_minutes: Number(e.target.slot.value),
      hours: [0, 1, 2, 3, 4, 5, 6].filter((w) => $(`[data-open="${w}"]`, view).checked)
        .map((w) => ({ weekday: w, start_time: $(`[data-start="${w}"]`, view).value, end_time: $(`[data-end="${w}"]`, view).value })),
    };
    try { await busy($('button', e.target), () => api('/schedule', { method: 'PUT', body })); toast('Working hours saved'); } catch (ex) { err.textContent = ex.message; }
  };
  $('[data-pass]', view).onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($('button', e.target), () => api('/me/password', { method: 'PUT', body: formData(e.target) })); e.target.reset(); toast('Password changed'); } catch (ex) { $('.form-error', e.target).textContent = ex.message; }
  };
  $('[data-logout]', view).onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); location.hash = ''; location.reload(); };
  return () => map?.remove();
}

boot();
