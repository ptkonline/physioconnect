// Supabase Edge Function "call-push": makes the other person's phone ring, even when the app is closed.
// Also sends short alerts for bookings, payments, bills and messages.
// The signing keys are made here on first use and stay in the database; nobody has to copy any key.
// It checks the caller's login itself, so "Verify JWT" can stay off for this function.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

async function keys() {
  const read = async () => (await db.from('push_keys').select('public_key, private_key').eq('id', 1).maybeSingle()).data;
  let k = await read();
  if (!k) {
    const v = webpush.generateVAPIDKeys();
    await db.from('push_keys').insert({ id: 1, public_key: v.publicKey, private_key: v.privateKey });
    k = await read(); // if two requests raced, both use the row that was saved first
  }
  if (!k) throw new Error('No keys');
  return k;
}

const FRESH = 120000; // an alert can only be sent for something that happened in the last 2 minutes

/** Works out who gets an alert and its text from the database, never from what the app claims. */
async function eventAlert(userId: string, event: string, id: number) {
  const { data: who } = await db.from('profiles').select('name').eq('id', userId).maybeSingle();
  const name = who?.name || 'Someone';
  if (event === 'message') {
    const { data: m } = await db.from('messages').select('id, conversation_id, sender_id, created_at').eq('id', id).maybeSingle();
    if (!m || m.sender_id !== userId || Date.now() - Date.parse(m.created_at) > FRESH) return null;
    const { data: c } = await db.from('conversations').select('patient_id, doctor_id').eq('id', m.conversation_id).maybeSingle();
    if (!c) return null;
    // the message text itself is private, so it is not shown on the lock screen
    return { to: c.patient_id === userId ? c.doctor_id : c.patient_id, title: `💬 ${name}`, body: 'Sent you a message', url: `#/chat/${m.conversation_id}`, tag: `chat-${m.conversation_id}` };
  }
  const { data: a } = await db.from('appointments').select('id, patient_id, doctor_id, date, time, status, pay_status, bill, updated_at').eq('id', id).maybeSingle();
  if (!a || (a.patient_id !== userId && a.doctor_id !== userId) || Date.now() - Date.parse(a.updated_at) > FRESH) return null;
  const doctor = a.doctor_id === userId;
  const [y, mo, d] = a.date.split('-');
  const when = `${d}/${mo}/${y}, ${a.time}`;
  let title = '';
  if (event === 'booked' && !doctor && a.status === 'requested') title = '📅 New booking request';
  else if (event === 'status' && ['confirmed', 'declined', 'completed', 'cancelled'].includes(a.status) && (doctor || a.status === 'cancelled')) {
    title = { confirmed: '✅ Booking confirmed', declined: 'Booking declined', completed: 'Visit completed', cancelled: '❌ Booking cancelled' }[a.status as string]!;
  } else if (event === 'claimed' && !doctor && a.pay_status === 'claimed') title = '₹ Payment sent – please check';
  else if (event === 'paid' && doctor && a.pay_status === 'paid') title = '✅ Payment received';
  else if (event === 'bill' && doctor && a.bill) title = `🧾 Your bill: ₹${a.bill.total}`;
  if (!title) return null;
  return { to: doctor ? a.patient_id : a.doctor_id, title, body: `${name} · ${when}`, url: '#/appointments', tag: `visit-${a.id}` };
}

async function sendTo(userId: string, payload: unknown, k: { public_key: string; private_key: string }, TTL: number, urgency: 'high' | 'normal') {
  const { data: subs } = await db.from('push_subs').select('endpoint, p256dh, auth').eq('user_id', userId);
  let sent = 0;
  await Promise.all((subs || []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
        vapidDetails: { subject: 'https://ptkonline.github.io/physioconnect/', publicKey: k.public_key, privateKey: k.private_key }, TTL, urgency,
      });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subs').delete().eq('endpoint', s.endpoint);
      else console.error('push failed', code);
    }
  }));
  return { sent, devices: (subs || []).length };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: 'Please log in.' }, 401);
    const body = await req.json().catch(() => ({}));
    const k = await keys();
    if (body.action === 'key') return json({ key: k.public_key });

    if (body.action === 'event') {
      const id = Number(body.id);
      if (!Number.isSafeInteger(id)) return json({ error: 'Not valid.' }, 400);
      const n = await eventAlert(user.id, String(body.event || ''), id);
      if (!n) return json({ sent: 0 });
      return json(await sendTo(n.to, { type: 'note', title: n.title, body: n.body, url: n.url, tag: n.tag }, k, 24 * 3600, 'high'));
    }

    // Only a real call made by this user in the last 2 minutes can send an alert.
    const conv = Number(body.conversation_id);
    if (!Number.isSafeInteger(conv)) return json({ error: 'Not valid.' }, 400);
    const { data: rows } = await db.from('call_signals').select('id, sender_id, sender_name, recipient_id, kind, data, created_at')
      .eq('conversation_id', conv).neq('kind', 'ice').order('id', { ascending: false }).limit(10);
    const offer = (rows || []).find((r) => r.kind === 'offer' && r.sender_id === user.id);
    if (!offer || Date.now() - Date.parse(offer.created_at) > FRESH) return json({ sent: 0 });
    const after = (rows || []).filter((r) => r.id > offer.id).map((r) => r.kind);
    if (after.some((x) => x === 'answer' || x === 'decline' || x === 'busy')) return json({ sent: 0 });
    const missed = after.includes('end');

    return json(await sendTo(offer.recipient_id, { type: missed ? 'missed' : 'call', conv, name: offer.sender_name, video: !!offer.data?.video }, k, missed ? 3600 : 30, 'high'));
  } catch (e) {
    console.error(e);
    return json({ error: 'Could not send the alert.' }, 500);
  }
});
