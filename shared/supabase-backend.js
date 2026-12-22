// Supabase version of the app's API. Same paths as the local server, so the screens don't change.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const ROLE = document.body.classList.contains('admin-app') ? 'admin'
  : document.body.classList.contains('doctor-app') ? 'doctor' : 'patient';
const SPECIALTIES = [
  'Physiotherapist', 'Orthopedic Physio', 'Sports Physio', 'Neuro Physio',
  'Pediatric Physio', 'Cardio-Respiratory Physio', 'Geriatric Physio', "Women's Health Physio",
];
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: `physioconnect-${ROLE}` },
});

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function fromSupabase(e) {
  const code = e?.code || '';
  let status = 400;
  if (/^PT\d{3}$/.test(code)) status = Number(code.slice(2));
  else if (code === 'PGRST301' || code === 'PGRST303' || /jwt/i.test(e?.message || '')) status = 401;
  else if (code === 'PGRST202') return fail('Database is not set up yet. Run supabase/schema.sql in the Supabase SQL Editor.', 500);
  return fail(e?.message || 'Request failed', status);
}
async function rpc(fn, args = {}) {
  let res;
  try { res = await sb.rpc(fn, args); } catch { throw fail('Cannot reach Supabase. Check your internet.', 0); }
  if (res.error) {
    const e = fromSupabase(res.error);
    if (e.status === 423) { // the owner made this account inactive
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      if (document.querySelector('.nav')) { sessionStorage.setItem('pc-note', e.message); location.reload(); }
    }
    throw e;
  }
  return res.data;
}
function phone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (!/^\d{10}$/.test(d)) throw fail('Enter a valid 10-digit mobile number.');
  return d;
}
// Supabase needs an email to log in. We make one from the mobile number (no email is ever sent to it).
const loginEmail = (ph) => `${ROLE}.${ph}@physioconnect.app`;
const num = (v) => (v === '' || v == null ? null : Number(v));

async function signedIn() {
  const { data } = await sb.auth.getSession();
  if (!data.session) throw fail('Please log in.', 401);
  return data.session;
}

/** Tells the other person's phone about it (even when their app is closed). Never blocks or fails the action itself. */
const alertOther = (event) => (row) => {
  if (row?.id) sb.functions.invoke('call-push', { body: { action: 'event', event, id: Number(row.id) } }).catch(() => {});
  return row;
};

export async function sbApi(path, { method = 'GET', body = {} } = {}) {
  const [p, qs] = path.split('?');
  const q = new URLSearchParams(qs || '');
  const M = method.toUpperCase();
  const is = (m, re) => M === m && re.test(p);
  const id = () => p.split('/')[2];

  if (p === '/meta') return { specialties: SPECIALTIES };
  if (p === '/admin/exists') return { exists: await rpc('admin_exists') };

  if (is('POST', /^\/auth\/register$/)) {
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 80) throw fail('Please enter your name (2-80 letters).');
    const ph = phone(body.phone);
    const password = String(body.password || '');
    if (password.length < 6) throw fail('Password must be at least 6 characters.');
    const { data, error } = await sb.auth.signUp({
      email: loginEmail(ph), password,
      options: { data: { role: ROLE, name, phone: ph, specialty: body.specialty || '' } },
    });
    if (error) {
      if (ROLE === 'admin' && /database error/i.test(error.message)) throw fail('The owner account already exists. Please log in.', 409);
      if (/already|registered|exists/i.test(error.message)) throw fail('This mobile number is already registered. Please log in.', 409);
      if (/database error/i.test(error.message)) throw fail('Could not create account. Is supabase/schema.sql run in Supabase?', 500);
      throw fail(error.message);
    }
    if (!data.session) {
      throw fail('Account created, but "Confirm email" is ON in Supabase. Turn it OFF (Authentication → Sign In / Providers → Email), then log in.', 400);
    }
    return rpc('get_me');
  }
  if (is('POST', /^\/auth\/login$/)) {
    const ph = phone(body.phone);
    const { error } = await sb.auth.signInWithPassword({ email: loginEmail(ph), password: String(body.password || '') });
    if (error) {
      if (/confirm/i.test(error.message)) throw fail('Email confirmation is ON in Supabase. Turn it OFF, then try again.', 401);
      throw fail('Wrong mobile number or password. (Doctors and patients use their own app.)', 401);
    }
    return rpc('get_me');
  }
  if (is('POST', /^\/auth\/logout$/)) {
    try { // this phone must not ring for this account any more
      const reg = await navigator.serviceWorker?.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) { await sb.rpc('delete_push', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
    } catch { /* log out anyway */ }
    await sb.auth.signOut();
    return { ok: true };
  }

  await signedIn();

  if (is('GET', /^\/me$/)) {
    const me = await rpc('get_me').catch((e) => {
      if (e.status !== 423) throw e;
      sessionStorage.setItem('pc-note', e.message); // shown on the login screen
      throw fail('Please log in.', 401);
    });
    if (me.role !== ROLE) { await sb.auth.signOut(); throw fail('Please log in.', 401); }
    return me;
  }
  if (is('PUT', /^\/me$/)) return rpc('update_me', { p: body });
  if (is('PUT', /^\/me\/password$/)) {
    const me = await rpc('get_me');
    const check = await sb.auth.signInWithPassword({ email: loginEmail(me.phone), password: String(body.current || '') });
    if (check.error) throw fail('Current password is wrong.');
    const next = String(body.next || '');
    if (next.length < 6) throw fail('New password must be at least 6 characters.');
    const { error } = await sb.auth.updateUser({ password: next });
    if (error) throw fail(error.message);
    return { ok: true };
  }
  if (p === '/summary') return rpc('summary');
  if (is('POST', /^\/admin\/rpc$/)) {
    if (!/^admin_[a-z_]+$/.test(String(body.fn || ''))) throw fail('Not found.', 404);
    return rpc(body.fn, body.args || {});
  }

  // doctors
  if (is('GET', /^\/doctors$/)) {
    return rpc('list_doctors', {
      p_lat: num(q.get('lat')), p_lng: num(q.get('lng')), p_radius: num(q.get('radius')) || 0,
      p_q: q.get('q') || '', p_specialty: q.get('specialty') || '',
    });
  }
  if (is('GET', /^\/doctors\/[^/]+\/slots$/)) return rpc('doctor_slots', { p_doctor: id(), p_date: q.get('date') });
  if (is('GET', /^\/doctors\/[^/]+$/)) return rpc('get_doctor', { p_id: id(), p_lat: num(q.get('lat')), p_lng: num(q.get('lng')) });

  // schedule
  if (is('GET', /^\/schedule$/)) return rpc('get_schedule');
  if (is('PUT', /^\/schedule$/)) return rpc('set_schedule', { p_slot: Number(body.slot_minutes), p_hours: body.hours });

  // appointments
  if (is('GET', /^\/appointments$/)) return rpc('list_appointments', { p_patient: q.get('patient_id') || null });
  if (is('POST', /^\/appointments$/)) {
    return rpc('book_appointment', {
      p_doctor: String(body.doctor_id), p_date: body.date, p_time: body.time,
      p_visit_type: body.visit_type || 'clinic', p_reason: body.reason || '',
      p_address: body.address || '', p_lat: num(body.lat), p_lng: num(body.lng),
    }).then(alertOther('booked'));
  }
  if (is('POST', /^\/appointments\/\d+\/status$/)) {
    return rpc('set_appointment_status', { p_id: Number(id()), p_status: body.status, p_note: body.note ?? null }).then(alertOther('status'));
  }
  if (is('POST', /^\/appointments\/\d+\/pay$/)) return rpc('claim_payment', { p_id: Number(id()), p_ref: body.ref || '' }).then(alertOther('claimed'));
  if (is('POST', /^\/appointments\/\d+\/payment$/)) {
    return rpc('confirm_payment', { p_id: Number(id()), p_received: !!body.received, p_method: body.method || null }).then(body.received ? alertOther('paid') : (r) => r);
  }
  if (is('POST', /^\/appointments\/\d+\/bill$/)) return rpc('save_bill', { p_id: Number(id()), p_items: body.items }).then(alertOther('bill'));
  if (is('POST', /^\/appointments\/\d+\/review$/)) {
    return rpc(ROLE === 'doctor' ? 'rate_patient' : 'rate_appointment', { p_id: Number(id()), p_rating: Number(body.rating), p_comment: body.comment || '' });
  }
  if (is('POST', /^\/conversations\/\d+\/signal$/)) {
    return rpc('send_signal', { p_conv: Number(id()), p_kind: body.kind, p_data: body.data ?? null });
  }

  if (p === '/calls/pending') return rpc('pending_call');
  if (p === '/push/save') return rpc('save_push', { p_endpoint: body.endpoint, p_p256dh: body.p256dh, p_auth: body.auth });
  if (p === '/push/key' || p === '/push/ring') {
    const { data, error } = await sb.functions.invoke('call-push', { body: p === '/push/key' ? { action: 'key' } : { conversation_id: Number(body.conversation_id) } });
    if (error) throw fail('Alert service is not available.', 503);
    return data;
  }

  // messaging
  if (is('GET', /^\/conversations$/)) return rpc('my_conversations');
  if (is('POST', /^\/conversations$/)) {
    return { id: await rpc('open_conversation', { p_other: String(body.doctor_id || body.patient_id) }) };
  }
  if (is('GET', /^\/conversations\/\d+\/messages$/)) {
    return rpc('conversation_messages', { p_conv: Number(id()), p_after: Number(q.get('after')) || 0 });
  }
  if (is('POST', /^\/conversations\/\d+\/messages$/)) return rpc('send_message', { p_conv: Number(id()), p_body: body.body }).then(alertOther('message'));
  if (is('POST', /^\/conversations\/\d+\/read$/)) return rpc('mark_read', { p_conv: Number(id()) });

  // patients (doctor)
  if (is('GET', /^\/patients$/)) return rpc('my_patients');
  if (is('GET', /^\/patients\/[^/]+$/)) return rpc('patient_detail', { p_id: id() });

  // exercises
  if (is('GET', /^\/exercises$/)) return rpc('list_exercises', { p_patient: q.get('patient_id') || null });
  if (is('POST', /^\/exercises$/)) {
    return rpc('add_exercise', {
      p_patient: String(body.patient_id), p_title: body.title || '',
      p_instructions: body.instructions || '', p_sets_reps: body.sets_reps || '',
      p_video_path: body.video_path || '', p_video_url: body.video_url || '',
    });
  }
  if (is('DELETE', /^\/exercises\/\d+$/)) {
    const r = await rpc('remove_exercise', { p_id: Number(id()) });
    if (r.video_path) await sb.storage.from('exercise-videos').remove([r.video_path]).catch(() => {});
    return r;
  }
  if (is('POST', /^\/exercise-video$/)) {
    const { user } = await signedIn();
    const type = body.blob.type.split(';')[0];
    const path = `${user.id}/${crypto.randomUUID()}.${{ 'video/webm': 'webm', 'video/quicktime': 'mov' }[type] || 'mp4'}`;
    const { error } = await sb.storage.from('exercise-videos').upload(path, body.blob, { contentType: type, cacheControl: '31536000' });
    if (error) throw fail('Video could not be uploaded: ' + error.message);
    return { path };
  }
  if (is('DELETE', /^\/exercise-video$/)) { await sb.storage.from('exercise-videos').remove([body.path]); return { ok: true }; }
  if (is('GET', /^\/exercise-video$/)) {
    const { data, error } = await sb.storage.from('exercise-videos').createSignedUrl(q.get('path'), 3600);
    if (error) throw fail('Video is not available.');
    return { url: data.signedUrl };
  }
  if (is('POST', /^\/exercises\/\d+\/done$/)) return rpc('set_exercise_done', { p_id: Number(id()), p_done: !!body.done });

  throw fail('Not found.', 404);
}

/** Live updates through Supabase Realtime. Calls emit(type, data) like the local server's events. */
export async function sbConnectEvents(emit) {
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session) return;
  const uid = session.user.id;
  sb.realtime.setAuth(session.access_token);
  sb.auth.onAuthStateChange((_e, s) => { if (s) sb.realtime.setAuth(s.access_token); });
  let wasDown = false;
  const change = (table, event, fn) => ({ table, event, fn });
  const handlers = [
    change('messages', 'INSERT', ({ new: m }) => emit('message', m)),
    change('messages', 'UPDATE', ({ new: m }) => {
      if (m?.read_at) emit('read', { conversation_id: m.conversation_id, read_at: m.read_at, self: m.sender_id !== uid });
    }),
    change('appointments', '*', async ({ new: a }) => {
      if (!a?.id) return;
      try { emit('appointment', await rpc('get_appointment', { p_id: a.id })); } catch { /* not mine */ }
    }),
    change('exercises', '*', ({ new: e }) => { if (e?.id) emit('exercise', { id: e.id, patient_id: e.patient_id }); }),
    change('exercise_logs', '*', (pl) => emit('exercise', { id: pl.new?.exercise_id ?? pl.old?.exercise_id, log: true })),
  ];
  let ch = sb.channel(`live-${uid}`);
  for (const h of handlers) ch = ch.on('postgres_changes', { event: h.event, schema: 'public', table: h.table }, h.fn);
  ch = ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals', filter: `recipient_id=eq.${uid}` },
    ({ new: s }) => {
      if (!s?.id) return; // only new rows arrive here, so no clock check (phone clocks can be wrong)
      emit('signal', { conversation_id: s.conversation_id, from: s.sender_id, from_name: s.sender_name, kind: s.kind, data: s.data });
    });
  ch.subscribe((status) => {
    if (status === 'SUBSCRIBED' && wasDown) { wasDown = false; emit('reconnect', {}); }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') wasDown = true;
  });
}
