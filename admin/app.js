// Owner (admin) panel: see everything happening in the app and fix problems.
import {
  $, $$, esc, api, toast, localDate, fmtDate, fmtTime, initials, statusBadge, empty, payBadge, rupees,
  startRouter, busy, modal, renderAuth, USE_SUPABASE, mapsLink, icon,
} from '../shared/core.js';
import { SUPABASE_URL } from '../shared/config.js';

const root = document.getElementById('app');
let me = null;
const call = (fn, args = {}) => api('/admin/rpc', { method: 'POST', body: { fn, args } });
const people = { doctors: { q: '', show: 'all' }, patients: { q: '', show: 'all' } }; // search and filter stay after a change
const bookingFilter = { status: '', pay: '', doctor: null, patient: null, label: '', q: '' };

async function boot() {
  if (!USE_SUPABASE) {
    root.innerHTML = `<div class="auth"><div class="box"><div class="card">${empty('🔐', 'The owner panel works with Supabase. Add the Supabase details in web/shared/config.js.')}</div></div></div>`;
    return;
  }
  try { me = await api('/me'); } catch (e) {
    if (e.status !== 401) { root.innerHTML = `<div class="card error" style="margin:1rem">${esc(e.message)}</div>`; return; }
  }
  if (!me) {
    const { exists } = await api('/admin/exists').catch(() => ({ exists: true }));
    renderAuth(root, {
      role: 'admin', title: 'PhysioConnect Owner', tagline: 'See and manage everything in your app',
      allowRegister: !exists, startMode: exists ? 'login' : 'register',
      note: exists ? '' : '<b>First time:</b> create the owner account. Only ONE owner account can ever be made, so keep this mobile number and password safe.',
      onDone: (u) => { me = u; shell(); },
    });
    return;
  }
  shell();
}

function shell() {
  root.innerHTML = `
    <header class="topbar"><span class="logo"><img src="icon.svg" alt="" width="32" height="32">PhysioConnect<small>Owner</small></span><span class="who ellipsis">${esc(me.name)}</span></header>
    <main id="view"></main>
    <nav class="nav" aria-label="Main">
      <a href="#/" data-nav="/">${icon('chart')}Overview</a>
      <a href="#/bookings" data-nav="/bookings">${icon('calendar')}Bookings</a>
      <a href="#/doctors" data-nav="/doctors">${icon('doctor')}Doctors</a>
      <a href="#/patients" data-nav="/patients">${icon('users')}Patients</a>
      <a href="#/settings" data-nav="/settings">${icon('settings')}Settings</a>
    </nav>`;
  const nav = $('.nav');
  startRouter([
    ['/', overview],
    ['/bookings', bookings],
    ['/doctors', doctors],
    ['/patients', patients],
    ['/settings', settings],
  ], $('#view'), (path) => {
    $$('[data-nav]', nav).forEach((a) => a.classList.toggle('active', a.dataset.nav === '/' ? path === '/' : path.startsWith(a.dataset.nav)));
  });
}

function goBookings(f) { Object.assign(bookingFilter, { status: '', pay: '', doctor: null, patient: null, label: '', q: '' }, f); location.hash = '#/bookings'; }

// ---------- Overview ----------
async function overview(view) {
  const o = await call('admin_overview');
  const st = o.by_status || {};
  const issues = [
    [o.stale_requests, `booking request${o.stale_requests > 1 ? 's' : ''} waiting more than 1 day for the doctor`, { status: 'requested', label: 'Waiting for doctor' }],
    [o.payments_stuck, 'payment claim(s) not checked by the doctor for 2+ days', { pay: 'claimed', label: 'Payment claimed' }],
    [o.payments_waiting - o.payments_stuck, 'payment claim(s) waiting for the doctor to confirm', { pay: 'claimed', label: 'Payment claimed' }],
    [o.unpaid_completed, `completed visit(s) not paid yet (${rupees(o.unpaid_amount)})`, { status: 'completed', pay: 'unpaid', label: 'Completed, unpaid' }],
    [o.doctors_incomplete, 'doctor(s) without clinic name or map location (patients cannot find them nearby)', 'doctors'],
    [o.doctors_no_upi, 'doctor(s) without UPI ID (patients cannot pay online)', 'doctors'],
  ].filter(([n]) => n > 0);
  const days = o.last_14_days || [];
  const maxB = Math.max(1, ...days.map((d) => d.booked));
  view.innerHTML = `
    <div class="between"><h1>Overview</h1><button class="btn ghost sm" data-refresh>↻ Refresh</button></div>
    <div class="stats">
      <a class="stat" href="#/patients"><b>${o.patients}</b><span>Patients</span><small class="tiny muted">+${o.new_patients_7d} this week</small></a>
      <a class="stat" href="#/doctors"><b>${o.doctors}</b><span>Doctors</span><small class="tiny muted">${o.doctors_online} online</small></a>
      <a class="stat" href="#/bookings" data-go="all"><b>${o.appointments}</b><span>Total bookings</span><small class="tiny muted">${o.booked_today} booked today</small></a>
      <a class="stat" href="#/bookings" data-go="today"><b>${o.today_visits}</b><span>Visits today</span><small class="tiny muted">${o.upcoming} upcoming</small></a>
    </div>
    <div class="earn-hero"><span class="small">Money paid to doctors this month</span><b>${rupees(o.revenue_month)}</b>
      <div class="flex small"><span>Today ${rupees(o.revenue_today)}</span><span>· All time ${rupees(o.revenue_total)}</span></div></div>
    <div class="stats">
      <div class="stat"><b>${rupees(o.commission_due)}</b><span>Commission due to you</span><small class="tiny muted">${rupees(o.commission_per_visit)} per paid visit</small></div>
      <div class="stat"><b>${rupees(o.commission_received)}</b><span>Commission received</span></div>
      <div class="stat"><b>${o.rating_avg ?? '–'}</b><span>Average rating</span><small class="tiny muted">${o.reviews} reviews</small></div>
      <div class="stat"><b>${o.messages_today}</b><span>Chat messages today</span><small class="tiny muted">${o.conversations} chats</small></div>
    </div>
    <div class="section-title">⚠️ Needs attention</div>
    ${issues.length ? `<div class="list">${issues.map(([n, text, go], i) => `<button class="row issue" data-issue="${i}"><b class="issue-n">${n}</b><span class="grow">${esc(text)}</span><span>→</span></button>`).join('')}</div>`
    : '<div class="card small">✅ Everything looks fine. No problems found.</div>'}
    <div class="section-title">Bookings by status</div>
    <div class="card"><div class="status-grid">${['requested', 'confirmed', 'completed', 'cancelled', 'declined'].map((s) => `<button class="status-cell" data-st="${s}">${statusBadge(s)}<b>${st[s] || 0}</b></button>`).join('')}</div></div>
    <div class="section-title">Last 14 days – bookings made</div>
    <div class="card"><div class="bars" role="img" aria-label="Bookings per day for the last 14 days">${days.map((d) => `
      <div class="bar-col" title="${esc(fmtDate(d.date))}: ${d.booked} booked, ${d.completed} completed, ${rupees(d.revenue)} paid">
        <span class="bar-val">${d.booked || ''}</span><div class="bar-fill" style="height:${Math.round((d.booked / maxB) * 100)}%"></div>
        <span class="bar-lbl">${new Date(d.date + 'T00:00:00').getDate()}</span></div>`).join('')}</div>
      <p class="tiny muted">Tap or hover a day to see completed visits and money paid.</p></div>`;
  $('[data-refresh]', view).onclick = () => overview(view);
  $$('[data-issue]', view).forEach((b) => {
    b.onclick = () => { const go = issues[b.dataset.issue][2]; if (go === 'doctors') location.hash = '#/doctors'; else goBookings(go); };
  });
  $$('[data-st]', view).forEach((b) => { b.onclick = () => goBookings({ status: b.dataset.st, label: b.dataset.st }); });
  $('[data-go="all"]', view).onclick = (e) => { e.preventDefault(); goBookings({}); };
  $('[data-go="today"]', view).onclick = (e) => { e.preventDefault(); goBookings({ q: localDate(), label: 'Today' }); };
  const t = setInterval(() => { if (view.isConnected && !document.hidden) overview(view); }, 60000);
  return () => clearInterval(t);
}

// ---------- Bookings ----------
async function bookings(view) {
  const f = bookingFilter;
  const list = await call('admin_appointments', {
    p_status: f.status, p_pay: f.pay, p_doctor: f.doctor, p_patient: f.patient, p_limit: 500,
  });
  view.innerHTML = `
    <div class="between"><h1>Bookings</h1><button class="btn ghost sm" data-refresh>↻</button></div>
    ${f.label || f.doctor || f.patient ? `<div class="card tight between small"><span>Filter: <b>${esc(f.label || 'selected')}</b></span><button class="btn ghost sm" data-clear>Show all</button></div>` : ''}
    <input type="search" placeholder="Search patient, doctor, phone or date (YYYY-MM-DD)" data-q value="${esc(f.q)}" aria-label="Search bookings">
    <div class="chips" style="margin-top:.6rem">
      ${[['', 'All'], ['requested', 'Waiting'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['declined', 'Declined']]
    .map(([v, t]) => `<button class="chip ${f.status === v ? 'on' : ''}" data-status="${v}">${t}</button>`).join('')}
      ${[['claimed', '₹ Claimed'], ['unpaid', '₹ Unpaid'], ['paid', '₹ Paid']].map(([v, t]) => `<button class="chip ${f.pay === v ? 'on' : ''}" data-pay="${v}">${t}</button>`).join('')}
    </div>
    <div data-list></div>`;
  const draw = () => {
    const q = f.q.trim().toLowerCase();
    const rows = list.filter((a) => !q || [a.patient_name, a.doctor_name, a.patient_phone, a.doctor_phone, a.date, a.clinic_name, a.city]
      .some((v) => String(v || '').toLowerCase().includes(q)));
    $('[data-list]', view).innerHTML = rows.length ? `<p class="tiny muted">${rows.length} booking${rows.length > 1 ? 's' : ''}${rows.length === 500 ? ' (latest 500)' : ''}</p>
      ${rows.map((a) => `<div class="card visit">
        <div class="between"><b>${esc(fmtDate(a.date))}, ${fmtTime(a.time)}</b><span class="flex">${statusBadge(a.status)}${payBadge(a)}</span></div>
        <div class="grid2 small" style="margin-top:.4rem">
          <div>🧑 <b>${esc(a.patient_name)}</b><br><a href="tel:${esc(a.patient_phone)}">${esc(a.patient_phone)}</a></div>
          <div>🩻 <b>${esc(a.doctor_name)}</b><br><a href="tel:${esc(a.doctor_phone)}">${esc(a.doctor_phone)}</a></div>
        </div>
        <div class="small muted" style="margin-top:.3rem">${a.visit_type === 'home' ? '🏠 Home visit' : '🏥 ' + esc(a.clinic_name || 'Clinic')}${a.city ? ', ' + esc(a.city) : ''} · ${rupees(a.fee)}${a.commission ? ` · commission ${rupees(a.commission)}${a.commission_settled ? ' ✓' : ''}` : ''}${a.rating ? ` · doctor got ★${a.rating}` : ''}${a.patient_rating ? ` · patient got ★${a.patient_rating}` : ''}</div>
        ${a.visit_address ? `<div class="small">📍 ${esc(a.visit_address)}${a.visit_lat != null ? ` · <a target="_blank" rel="noopener" href="${mapsLink(a.visit_lat, a.visit_lng)}">Map</a>` : ''}</div>` : ''}
        ${a.bill ? `<div class="small">🧾 Bill ${esc(a.bill.no)}: ${rupees(a.bill.total)} · paid ${rupees(a.paid_amount)}</div>` : ''}
        ${a.reason ? `<div class="small">Problem: ${esc(a.reason)}</div>` : ''}
        ${a.pay_ref ? `<div class="tiny muted">UPI ref: ${esc(a.pay_ref)}</div>` : ''}
        <div class="tiny muted">Booked ${esc(new Date(a.created_at).toLocaleString('en-IN'))} · #${a.id}</div>
        <details class="admin-actions"><summary class="small">Fix this booking…</summary><div class="flex" style="margin-top:.5rem">
          ${a.pay_status !== 'paid' ? `<button class="btn ok sm" data-fix="pay:paid" data-id="${a.id}">Mark paid</button>` : `<button class="btn ghost sm" data-fix="pay:unpaid" data-id="${a.id}">Mark unpaid</button>`}
          ${a.status !== 'completed' ? `<button class="btn ghost sm" data-fix="st:completed" data-id="${a.id}">Mark completed</button>` : ''}
          ${a.status !== 'cancelled' ? `<button class="btn danger sm" data-fix="st:cancelled" data-id="${a.id}">Cancel booking</button>` : ''}
        </div></details>
      </div>`).join('')}` : `<div class="card">${empty('📅', 'No bookings match.')}</div>`;
    $$('[data-fix]', view).forEach((b) => {
      b.onclick = async () => {
        const [kind, val] = b.dataset.fix.split(':');
        if (!confirm(`Change booking #${b.dataset.id}: ${kind === 'pay' ? 'payment' : 'status'} → ${val}?`)) return;
        try {
          await busy(b, () => (kind === 'pay' ? call('admin_set_payment', { p_id: Number(b.dataset.id), p_status: val })
            : call('admin_set_appointment', { p_id: Number(b.dataset.id), p_status: val })));
          toast('Updated'); bookings(view);
        } catch (e) { toast(e.message, true); }
      };
    });
  };
  draw();
  $('[data-q]', view).oninput = (e) => { f.q = e.target.value; draw(); };
  $('[data-refresh]', view).onclick = () => bookings(view);
  $('[data-clear]', view)?.addEventListener('click', () => goBookings({}));
  $$('[data-status]', view).forEach((b) => { b.onclick = () => { f.status = b.dataset.status; f.label = f.status; bookings(view); }; });
  $$('[data-pay]', view).forEach((b) => { b.onclick = () => { f.pay = f.pay === b.dataset.pay ? '' : b.dataset.pay; bookings(view); }; });
}

// ---------- Doctors ----------
async function doctors(view) {
  const list = await call('admin_doctors');
  view.innerHTML = `<h1>Doctors (${list.length})</h1>
    ${peopleTools('doctors', list, 'Search name, phone, city, specialty')}
    <div data-list style="margin-top:.8rem"></div>`;
  const draw = () => {
    const rows = list.filter((d) => inFilter('doctors', d, [d.name, d.phone, d.city, d.specialty, d.clinic_name]));
    $('[data-list]', view).innerHTML = rows.length ? rows.map((d) => `<div class="card">
      <div class="flex" style="flex-wrap:nowrap"><div class="avatar">${esc(initials(d.name))}</div>
        <div class="grow"><div class="row-title">${esc(d.name)} ${d.active === false ? '<span class="badge st-off">Inactive</span>' : d.accepting ? '<span class="badge st-confirmed">Online</span>' : '<span class="badge st-cancelled">Hidden/offline</span>'}</div>
          <div class="small muted">${esc(d.specialty)} · ${esc(d.clinic_name || 'no clinic name')}${d.city ? ', ' + esc(d.city) : ''} · <a href="tel:${esc(d.phone)}">${esc(d.phone)}</a></div>
          <div class="tiny muted">Joined ${esc(fmtDate(localDate(new Date(d.created_at))))} · fee ${rupees(d.fee)}${d.home_visit ? ' · home visits' : ''}
            ${!d.has_location ? ' · <b class="warn-text">no map location</b>' : ''}${!d.has_upi ? ' · <b class="warn-text">no UPI</b>' : ''}</div></div></div>
      <div class="mini-stats">
        <div><b>${d.patients}</b><span>Patients</span></div><div><b>${d.bookings}</b><span>Bookings</span></div>
        <div><b>${d.completed}</b><span>Done</span></div><div><b>${d.waiting}</b><span>Waiting</span></div>
        <div><b>${rupees(d.revenue)}</b><span>Earned</span></div><div><b>${d.rating ?? '–'}</b><span>★ (${d.reviews})</span></div>
      </div>
      <div class="flex" style="margin-top:.6rem">
        <button class="btn ghost sm" data-bk="${d.id}" data-name="${esc(d.name)}">See bookings</button>
        ${d.active === false ? '' : `<button class="btn ghost sm" data-toggle="${d.id}" data-on="${d.accepting ? 0 : 1}">${d.accepting ? 'Hide from patients' : 'Show to patients'}</button>`}
        ${activeButton(d)}
        ${d.commission_due ? `<button class="btn sm" data-settle="${d.id}" data-amt="${d.commission_due}">Commission received ${rupees(d.commission_due)}</button>` : ''}
      </div></div>`).join('') : `<div class="card">${empty('🩻', 'No doctors match.')}</div>`;
    $$('[data-bk]', view).forEach((b) => { b.onclick = () => goBookings({ doctor: b.dataset.bk, label: 'Doctor: ' + b.dataset.name }); });
    $$('[data-toggle]', view).forEach((b) => {
      b.onclick = async () => {
        const on = b.dataset.on === '1';
        if (!on && !confirm('Hide this doctor? Patients will not see or book them until shown again.')) return;
        try { await busy(b, () => call('admin_set_doctor', { p_id: b.dataset.toggle, p_accepting: on })); toast(on ? 'Doctor visible' : 'Doctor hidden'); doctors(view); } catch (e) { toast(e.message, true); }
      };
    });
    wireActive(view, list, 'doctors', doctors);
    $$('[data-settle]', view).forEach((b) => {
      b.onclick = async () => {
        if (!confirm(`Did you receive ${rupees(b.dataset.amt)} commission from this doctor?`)) return;
        try { await busy(b, () => call('admin_settle_commission', { p_doctor: b.dataset.settle })); toast('Commission marked received'); doctors(view); } catch (e) { toast(e.message, true); }
      };
    });
  };
  draw();
  wirePeople(view, 'doctors', draw);
}

/** All / Active / Inactive buttons and the search box, shared by the Doctors and Patients pages. */
function peopleTools(kind, list, hint) {
  const f = people[kind], off = list.filter((x) => x.active === false).length;
  return `<input type="search" placeholder="${hint}" data-q aria-label="Search ${kind}" value="${esc(f.q)}">
    <div class="chips" style="margin-top:.7rem">${[['all', `All (${list.length})`], ['on', `Active (${list.length - off})`], ['off', `Inactive (${off})`]].map(([k, l]) => `<button class="chip ${f.show === k ? 'on' : ''}" data-show="${k}">${l}</button>`).join('')}</div>`;
}
function wirePeople(view, kind, draw) {
  const f = people[kind];
  $('[data-q]', view).oninput = (e) => { f.q = e.target.value; draw(); };
  $$('[data-show]', view).forEach((b) => { b.onclick = () => { f.show = b.dataset.show; $$('[data-show]', view).forEach((x) => x.classList.toggle('on', x === b)); draw(); }; });
}
const inFilter = (kind, x, fields) => {
  const f = people[kind], t = f.q.trim().toLowerCase();
  return (f.show === 'all' || (f.show === 'on') === (x.active !== false)) && (!t || fields.some((v) => String(v || '').toLowerCase().includes(t)));
};
const activeButton = (x) => (x.active === false ? `<button class="btn ok sm" data-active="${x.id}">Make active</button>` : `<button class="btn danger sm" data-active="${x.id}">Make inactive</button>`);
function wireActive(view, list, kind, reload) {
  $$('[data-active]', view).forEach((b) => {
    b.onclick = async () => {
      const x = list.find((y) => y.id === b.dataset.active), on = x.active === false;
      if (!on && !confirm(`Make ${x.name} inactive?\n\nThey cannot log in or use the app${kind === 'doctors' ? ', and patients cannot find or book them' : ''}. Nothing is deleted. You can make them active again any time.${x.upcoming ? `\n\nThey have ${x.upcoming} upcoming booking(s). These are NOT cancelled: open "See bookings" to cancel them.` : ''}`)) return;
      try { await busy(b, () => call('admin_set_active', { p_id: x.id, p_active: on })); toast(`${x.name} is now ${on ? 'active' : 'inactive'}`); reload(view); } catch (e) { toast(e.message, true); }
    };
  });
}

// ---------- Patients ----------
async function patients(view) {
  const list = await call('admin_patients');
  view.innerHTML = `<h1>Patients (${list.length})</h1>
    ${peopleTools('patients', list, 'Search name, phone, city, problem')}
    <div data-list style="margin-top:.8rem"></div>`;
  const draw = () => {
    const rows = list.filter((p) => inFilter('patients', p, [p.name, p.phone, p.city, p.problem]));
    $('[data-list]', view).innerHTML = rows.length ? rows.map((p) => `<div class="card">
      <div class="flex" style="flex-wrap:nowrap"><div class="avatar">${esc(initials(p.name))}</div>
        <div class="grow"><div class="row-title">${esc(p.name)} ${p.active === false ? '<span class="badge st-off">Inactive</span>' : ''}</div>
          <div class="small muted"><a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>${[p.age && `${p.age} yrs`, p.gender, p.city, p.problem].filter(Boolean).map((v) => ' · ' + esc(v)).join('')}</div>
          <div class="tiny muted">Joined ${esc(fmtDate(localDate(new Date(p.created_at))))}${p.last_visit ? ' · last visit ' + esc(fmtDate(p.last_visit)) : ''}</div></div></div>
      <div class="mini-stats four">
        <div><b>${p.bookings}</b><span>Bookings</span></div><div><b>${p.completed}</b><span>Done</span></div>
        <div><b>${rupees(p.paid)}</b><span>Paid</span></div><div><b>${p.rating ?? '–'}</b><span>★ (${p.reviews ?? 0})</span></div>
      </div>
      <div class="flex" style="margin-top:.6rem"><button class="btn ghost sm" data-p="${p.id}" data-name="${esc(p.name)}">See bookings</button>${activeButton(p)}</div></div>`).join('')
      : `<div class="card">${empty('👥', 'No patients match.')}</div>`;
    $$('[data-p]', view).forEach((b) => { b.onclick = () => goBookings({ patient: b.dataset.p, label: 'Patient: ' + b.dataset.name }); });
    wireActive(view, list, 'patients', patients);
  };
  draw();
  wirePeople(view, 'patients', draw);
}

// ---------- Settings ----------
async function settings(view) {
  const o = await call('admin_overview');
  const project = (SUPABASE_URL.match(/https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1];
  view.innerHTML = `<h1>Settings</h1>
    <form class="card" data-com><h2>💸 Platform commission</h2>
      <p class="small muted">Amount you take for every visit that gets paid. It is counted for new bookings from now on. Doctors see what they owe you on their Earnings page.</p>
      <label>Commission per visit (₹)</label>
      <div class="chips">${[0, 10, 20, 50, 100].map((n) => `<button type="button" class="chip ${o.commission_per_visit === n ? 'on' : ''}" data-amt="${n}">₹${n}</button>`).join('')}</div>
      <input name="amount" type="number" min="0" max="100000" value="${o.commission_per_visit}">
      <div class="form-error"></div><button class="btn block">Save commission</button>
      <p class="tiny muted">Now: patients pay doctors directly by UPI, so the app keeps a record of commission and you collect it from doctors (tap "Commission received" on the Doctors page). Automatic cutting needs a payment gateway like Razorpay (has fees + KYC).</p>
    </form>
    <div class="card"><h2>🗄️ Database (Supabase)</h2>
      <p class="small">See every table and row directly in Supabase. Only you can open it (your Supabase login).</p>
      ${project ? `<div class="flex"><a class="btn ghost sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${project}/editor">Table editor</a>
      <a class="btn ghost sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${project}/auth/users">User accounts</a>
      <a class="btn ghost sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${project}/sql/new">SQL editor</a>
      <a class="btn ghost sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${project}/logs/explorer">Logs</a></div>` : ''}
    </div>
    <div class="card"><h2>🔗 App links</h2>
      <p class="small">Patient app: <a href="../patient/" target="_blank">open</a> · Doctor app: <a href="../doctor/" target="_blank">open</a></p></div>
    <button class="btn danger block" data-logout>Log out</button>`;
  const form = $('[data-com]', view);
  $$('[data-amt]', view).forEach((b) => { b.onclick = () => { form.amount.value = b.dataset.amt; $$('[data-amt]', view).forEach((x) => x.classList.toggle('on', x === b)); }; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($('button:not([type])', form), () => call('admin_set_commission', { p_amount: Number(form.amount.value) })); toast('Commission saved'); } catch (ex) { $('.form-error', form).textContent = ex.message; }
  };
  $('[data-logout]', view).onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); location.hash = ''; location.reload(); };
}

boot();
