// Voice & video calls between patient and doctor (WebRTC, peer to peer, free).
// The app's normal live channel only carries the short setup messages ("signals").
import { api, esc, initials, onEvent, toast, USE_SUPABASE } from './core.js';
import { initPush, showCallAlert, clearCallAlert } from './push.js';

const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const RING_TIMEOUT = 55000;

let me = null;
let active = null; // current call state

const signal = (conv, kind, data = null) => api(`/conversations/${conv}/signal`, { method: 'POST', body: { kind, data } });

function canCall() {
  if (!window.isSecureContext) {
    return 'Calls need a secure (https) link. Open the app from its https address (or on this computer) to call.';
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return 'This browser cannot make calls. Please use Chrome.';
  return '';
}

async function getMedia(video) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false });
  } catch (e) {
    if (video) {
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); toast('Camera not available – using voice only'); return s; } catch { /* fall through */ }
    }
    throw new Error(e?.name === 'NotAllowedError' ? 'Please allow microphone/camera for this site, then try again.' : 'Could not start microphone/camera.');
  }
}

// Phones only allow sound after the first tap on the page, so the sound is unlocked on any tap.
let audio = null;
function sound() {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state !== 'running') audio.resume().catch(() => {});
  return audio;
}
document.addEventListener('pointerdown', () => { try { sound(); } catch { /* no sound */ } }, { passive: true });

// ---------- ringtone (no audio files needed) ----------
let ringer = null;
function tone(ctx, freq, at, len, vol) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
  o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.start(t); o.stop(t + len + 0.05);
}
function ring(on, outgoing = false) {
  clearInterval(ringer); ringer = null;
  if (!on) { navigator.vibrate?.(0); return; }
  const once = () => {
    if (!outgoing) navigator.vibrate?.([600, 250, 600]);
    try {
      const ctx = sound();
      if (ctx.state !== 'running') return;
      if (outgoing) tone(ctx, 425, 0, 1, 0.15);
      else for (const at of [0, 0.2, 0.4, 0.6, 1, 1.2, 1.4, 1.6]) tone(ctx, at % 0.4 < 0.1 || at === 1 || at === 1.4 ? 880 : 660, at, 0.22, 0.5); // telephone bell
    } catch { /* no sound */ }
  };
  once();
  ringer = setInterval(once, outgoing ? 3000 : 2600);
}

// ---------- call screen ----------
function drawScreen(state) {
  const el = document.createElement('div');
  el.className = 'call-screen' + (state.video ? ' video' : '');
  el.innerHTML = `
    <video class="remote" autoplay playsinline></video>
    <div class="call-info"><div class="avatar xl">${esc(initials(state.otherName))}</div>
      <div class="call-name">${esc(state.otherName)}</div><div class="call-status" data-status></div></div>
    <video class="local" autoplay playsinline muted></video>
    <div class="call-actions">
      <button class="cbtn" data-mute aria-label="Mute">🎙️<span>Mute</span></button>
      ${state.video ? '<button class="cbtn" data-cam aria-label="Camera">📷<span>Camera</span></button><button class="cbtn" data-flip aria-label="Switch camera">🔄<span>Flip</span></button>' : '<button class="cbtn" data-speaker aria-label="Speaker">🔊<span>Speaker</span></button>'}
      <button class="cbtn end" data-end aria-label="End call">📞<span>End</span></button>
    </div>`;
  document.body.append(el);
  state.el = el;
  el.querySelector('[data-end]').onclick = () => hangUp(true);
  el.querySelector('[data-mute]').onclick = (e) => {
    const t = state.stream?.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; e.currentTarget.classList.toggle('off', !t.enabled);
  };
  const cam = el.querySelector('[data-cam]');
  if (cam) {
    cam.onclick = (e) => {
      const t = state.stream?.getVideoTracks()[0]; if (!t) return;
      t.enabled = !t.enabled; e.currentTarget.classList.toggle('off', !t.enabled);
    };
  }
  const flip = el.querySelector('[data-flip]');
  if (flip) flip.onclick = () => flipCamera(state);
  const spk = el.querySelector('[data-speaker]');
  if (spk) spk.onclick = (e) => { const v = el.querySelector('.remote'); v.muted = !v.muted; e.currentTarget.classList.toggle('off', v.muted); };
  return el;
}

async function flipCamera(state) {
  const old = state.stream?.getVideoTracks()[0];
  if (!old) return;
  state.facing = state.facing === 'environment' ? 'user' : 'environment';
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: state.facing } });
    const track = s.getVideoTracks()[0];
    const sender = state.pc.getSenders().find((x) => x.track?.kind === 'video');
    await sender?.replaceTrack(track);
    state.stream.removeTrack(old); old.stop(); state.stream.addTrack(track);
    state.el.querySelector('.local').srcObject = state.stream;
  } catch { toast('Could not switch camera', true); }
}

const mmss = (from) => { const s = Math.max(0, Math.floor((Date.now() - from) / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
/** Shows "Ringing… 00:07" while waiting and "00:07" once talking. */
function runClock(state, text) {
  state.label = text;
  state.clockFrom ??= Date.now();
  const show = () => {
    const s = (state.el || state.modal)?.querySelector('[data-status]');
    if (s) s.textContent = `${state.label ? state.label + ' ' : ''}${mmss(state.clockFrom)}`;
  };
  clearInterval(state.tick);
  state.tick = setInterval(show, 500);
  show();
}
function startTimer(state) {
  state.startedAt = state.clockFrom = Date.now();
  runClock(state, '');
}

/** Makes the other phone ring through a notification, again and again until they answer. */
function ringOtherPhone(state) {
  if (!USE_SUPABASE) return;
  const push = async () => {
    if (active !== state || state.answered) { clearInterval(state.pushing); return; }
    try {
      const r = await api('/push/ring', { method: 'POST', body: { conversation_id: state.conv } });
      if (r?.sent && active === state && !state.answered) state.label = 'Ringing…';
    } catch { /* they may still see it in the open app */ }
  };
  push();
  state.pushing = setInterval(push, 8000);
}

function makePeer(state) {
  const pc = new RTCPeerConnection({ iceServers: ICE });
  state.pc = pc;
  state.pendingIce = [];
  state.stream.getTracks().forEach((t) => pc.addTrack(t, state.stream));
  pc.onicecandidate = (e) => { if (e.candidate) signal(state.conv, 'ice', e.candidate.toJSON()).catch(() => {}); };
  pc.ontrack = (e) => {
    const v = state.el.querySelector('.remote');
    if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0];
    state.el.classList.add('connected');
  };
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === 'connected' && !state.startedAt) { ring(false); clearTimeout(state.timeout); startTimer(state); }
    if (st === 'connected' && state.startedAt) state.label = '';
    if (st === 'disconnected') state.label = 'Reconnecting…';
    if (st === 'failed') { toast('Call could not connect. The network may be blocking calls – try Wi-Fi.', true); hangUp(true); }
  };
  return pc;
}

async function addIce(state, cand) {
  if (!state.pc?.remoteDescription) { state.pendingIce.push(cand); return; }
  try { await state.pc.addIceCandidate(cand); } catch { /* ignore */ }
}
async function flushIce(state) {
  for (const c of state.pendingIce.splice(0)) { try { await state.pc.addIceCandidate(c); } catch { /* ignore */ } }
}

function cleanup(state) {
  ring(false);
  clearTimeout(state.timeout); clearInterval(state.tick); clearInterval(state.pushing);
  clearCallAlert(state.conv).catch(() => {});
  state.stream?.getTracks().forEach((t) => t.stop());
  try { state.pc?.close(); } catch { /* ignore */ }
  state.el?.remove();
  state.modal?.remove();
  if (active === state) active = null;
}

/** Ends the current call. tell=true also tells the other person. */
export function hangUp(tell = true) {
  const state = active;
  if (!state) return;
  if (tell) {
    const missed = state.outgoing && !state.answered && USE_SUPABASE;
    signal(state.conv, 'end') // then turn the ringing alert into "Missed call"
      .then(() => (missed ? api('/push/ring', { method: 'POST', body: { conversation_id: state.conv } }) : null)).catch(() => {});
  }
  const secs = state.startedAt ? Math.round((Date.now() - state.startedAt) / 1000) : 0;
  cleanup(state);
  if (state.outgoing) {
    const what = state.video ? 'Video call' : 'Voice call';
    const text = secs ? `📞 ${what} · ${secs >= 60 ? Math.round(secs / 60) + ' min' : secs + ' sec'}` : `📞 Missed ${what.toLowerCase()}`;
    api(`/conversations/${state.conv}/messages`, { method: 'POST', body: { body: text } }).catch(() => {});
  }
}

/** Starts a call in a conversation. kind = 'video' | 'voice'. */
export async function startCall(conv, otherName, kind = 'video') {
  const why = canCall();
  if (why) { toast(why, true); return; }
  if (active) { toast('You are already on a call.', true); return; }
  const state = { conv: Number(conv), otherName, video: kind === 'video', outgoing: true, facing: 'user' };
  active = state;
  try { state.stream = await getMedia(state.video); } catch (e) { active = null; toast(e.message, true); return; }
  if (active !== state) { state.stream.getTracks().forEach((t) => t.stop()); return; }
  drawScreen(state);
  state.el.querySelector('.local').srcObject = state.stream;
  runClock(state, 'Calling…');
  ring(true, true);
  const pc = makePeer(state);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  try {
    await signal(state.conv, 'offer', { sdp: offer.sdp, video: state.video });
  } catch (e) { toast(e.message, true); cleanup(state); return; }
  ringOtherPhone(state);
  state.timeout = setTimeout(() => { if (active === state && !state.startedAt) { toast(`${otherName} did not answer`); hangUp(true); } }, RING_TIMEOUT);
}

function incoming(s, age = 0) {
  if (active && !active.outgoing && active.conv === Number(s.conversation_id)) return; // already ringing here
  if (active) { signal(s.conversation_id, 'busy').catch(() => {}); return; }
  const state = { conv: Number(s.conversation_id), otherName: s.from_name || 'Caller', video: !!s.data?.video, outgoing: false, offer: s.data, facing: 'user', pendingIce: s.ice || [], clockFrom: Date.now() - age * 1000 };
  active = state;
  const m = document.createElement('div');
  m.className = 'incoming';
  m.innerHTML = `<div class="avatar xl">${esc(initials(state.otherName))}</div>
    <div class="call-name">${esc(state.otherName)}</div>
    <div class="call-status" data-status></div>
    <div class="call-actions"><button class="cbtn end" data-no>📞<span>Decline</span></button>
    <button class="cbtn accept" data-yes>${state.video ? '🎥' : '📞'}<span>Accept</span></button></div>`;
  document.body.append(m);
  state.modal = m;
  runClock(state, `Incoming ${state.video ? 'video' : 'voice'} call…`);
  ring(true);
  state.timeout = setTimeout(() => { if (active === state && !state.pc) { toast(`Missed call from ${state.otherName}`); cleanup(state); } }, Math.max(5000, RING_TIMEOUT - age * 1000));
  if (document.hidden) showCallAlert(state.conv, state.otherName, state.video).catch(() => {});
  m.querySelector('[data-no]').onclick = () => { signal(state.conv, 'decline').catch(() => {}); cleanup(state); };
  m.querySelector('[data-yes]').onclick = async () => {
    ring(false); clearTimeout(state.timeout); clearCallAlert(state.conv).catch(() => {});
    const why = canCall();
    if (why) { toast(why, true); signal(state.conv, 'decline').catch(() => {}); cleanup(state); return; }
    try { state.stream = await getMedia(state.video); } catch (e) { toast(e.message, true); signal(state.conv, 'decline').catch(() => {}); cleanup(state); return; }
    m.remove(); state.modal = null;
    if (active !== state) { state.stream.getTracks().forEach((t) => t.stop()); return; }
    drawScreen(state);
    state.el.querySelector('.local').srcObject = state.stream;
    runClock(state, 'Connecting…');
    const pending = state.pendingIce;
    const pc = makePeer(state);
    state.pendingIce = pending;
    await pc.setRemoteDescription({ type: 'offer', sdp: state.offer.sdp });
    await flushIce(state);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    signal(state.conv, 'answer', { sdp: answer.sdp }).catch(() => {});
    state.timeout = setTimeout(() => { if (active === state && !state.startedAt) { toast('Call could not connect.', true); hangUp(true); } }, 30000);
  };
}

/** Is someone calling right now? Used when the app is opened from an alert or comes back to the screen. */
async function checkPending() {
  if (!USE_SUPABASE || active) return;
  const c = await api('/calls/pending').catch(() => null);
  if (c && !active) incoming(c, c.age || 0);
}

/** Call once after login: listens for incoming calls and call updates. */
export function initCalls(user) {
  me = user;
  initPush(checkPending).catch(() => {});
  checkPending();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkPending(); });
  onEvent(async (type, s) => {
    if (type === 'reconnect') { checkPending(); return; }
    if (type !== 'signal' || !me || s.from === me.id) return;
    if (s.kind === 'offer') return incoming(s);
    const state = active;
    if (!state || state.conv !== Number(s.conversation_id)) return;
    if (s.kind === 'answer' && state.outgoing && state.pc && !state.pc.remoteDescription) {
      state.answered = true; clearInterval(state.pushing); ring(false);
      state.label = 'Connecting…';
      await state.pc.setRemoteDescription({ type: 'answer', sdp: s.data.sdp });
      await flushIce(state);
    } else if (s.kind === 'ice' && s.data) {
      if (state.pc) addIce(state, s.data); else state.pendingIce.push(s.data);
    } else if (s.kind === 'decline') {
      toast(`${state.otherName} is busy right now`); hangUp(false);
    } else if (s.kind === 'busy') {
      toast(`${state.otherName} is on another call`); hangUp(false);
    } else if (s.kind === 'end') {
      if (state.startedAt) toast('Call ended');
      else if (!state.outgoing) toast(`Missed call from ${state.otherName}`);
      hangUp(false);
    }
  });
}
