// Supabase Edge Function "call-push": makes the other person's phone ring, even when the app is closed.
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: 'Please log in.' }, 401);
    const body = await req.json().catch(() => ({}));
    const k = await keys();
    if (body.action === 'key') return json({ key: k.public_key });

    // Only a real call made by this user in the last 2 minutes can send an alert.
    const conv = Number(body.conversation_id);
    if (!Number.isSafeInteger(conv)) return json({ error: 'Not valid.' }, 400);
    const { data: rows } = await db.from('call_signals').select('id, sender_id, sender_name, recipient_id, kind, data, created_at')
      .eq('conversation_id', conv).neq('kind', 'ice').order('id', { ascending: false }).limit(10);
    const offer = (rows || []).find((r) => r.kind === 'offer' && r.sender_id === user.id);
    if (!offer || Date.now() - Date.parse(offer.created_at) > 120000) return json({ sent: 0 });
    const after = (rows || []).filter((r) => r.id > offer.id).map((r) => r.kind);
    if (after.some((x) => x === 'answer' || x === 'decline' || x === 'busy')) return json({ sent: 0 });
    const missed = after.includes('end');

    const { data: subs } = await db.from('push_subs').select('endpoint, p256dh, auth').eq('user_id', offer.recipient_id);
    const payload = JSON.stringify({ type: missed ? 'missed' : 'call', conv, name: offer.sender_name, video: !!offer.data?.video });
    let sent = 0;
    await Promise.all((subs || []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          vapidDetails: { subject: 'https://ptkonline.github.io/physioconnect/', publicKey: k.public_key, privateKey: k.private_key },
          TTL: missed ? 3600 : 30, urgency: 'high',
        });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from('push_subs').delete().eq('endpoint', s.endpoint);
        else console.error('push failed', code);
      }
    }));
    return json({ sent, devices: (subs || []).length });
  } catch (e) {
    console.error(e);
    return json({ error: 'Could not send the alert.' }, 500);
  }
});
