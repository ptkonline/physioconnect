// Voice & video calls between patient and doctor (WebRTC, peer to peer, free).
// The app's normal live channel only carries the short setup messages ("signals").
import { api, esc, initials, onEvent, toast } from './core.js';

const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const RING_TIMEOUT = 45000;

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

// ---------- ringtone (no audio files needed) ----------
let ringer = null;
function ring(on, outgoing = false) {
  if (ringer) { clearInterval(ringer.timer); ringer.ctx.close().catch(() => {}); ringer = null; }
  if (!on) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = outgoing ? 425 : 660; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (outgoing ? 1 : 0.5));
      o.start(); o.stop(ctx.currentTime + (outgoing ? 1.05 : 0.55));
    };
    beep();
    ringer = { ctx, timer: setInterval(beep, outgoing ? 3000 : 1200) };
  } catch { /* no sound */ }
  if (!outgoing) navigator.vibrate?.([400, 200, 400]);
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
const setStatus = (state, text) => { const s = state.el?.querySelector('[data-status]'); if (s) s.textContent = text; };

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

function startTimer(state) {
  state.startedAt = Date.now();
  state.tick = setInterval(() => {
    const s = Math.floor((Date.now() - state.startedAt) / 1000);
    setStatus(state, `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
  }, 1000);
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
    if (st === 'disconnected') setStatus(state, 'Reconnecting…');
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
  clearTimeout(state.timeout); clearInterval(state.tick);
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
  if (tell) signal(state.conv, 'end').catch(() => {});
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
  setStatus(state, 'Calling…');
  ring(true, true);
  const pc = makePeer(state);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  try {
    await signal(state.conv, 'offer', { sdp: offer.sdp, video: state.video });
  } catch (e) { toast(e.message, true); cleanup(state); return; }
  state.timeout = setTimeout(() => { if (active === state && !state.startedAt) { toast(`${otherName} did not answer`); hangUp(true); } }, RING_TIMEOUT);
}

function incoming(s) {
  if (active) { signal(s.conversation_id, 'busy').catch(() => {}); return; }
  const state = { conv: Number(s.conversation_id), otherName: s.from_name || 'Caller', video: !!s.data?.video, outgoing: false, offer: s.data, facing: 'user', pendingIce: [] };
  active = state;
  const m = document.createElement('div');
  m.className = 'incoming';
  m.innerHTML = `<div class="avatar xl">${esc(initials(state.otherName))}</div>
    <div class="call-name">${esc(state.otherName)}</div>
    <div class="call-status">Incoming ${state.video ? 'video' : 'voice'} call…</div>
    <div class="call-actions"><button class="cbtn end" data-no>📞<span>Decline</span></button>
    <button class="cbtn accept" data-yes>${state.video ? '🎥' : '📞'}<span>Accept</span></button></div>`;
  document.body.append(m);
  state.modal = m;
  ring(true);
  state.timeout = setTimeout(() => { if (active === state && !state.pc) cleanup(state); }, RING_TIMEOUT);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(`${state.otherName} is calling`, { body: 'Open PhysioConnect to answer', tag: 'call' }); } catch { /* ignore */ }
  }
  m.querySelector('[data-no]').onclick = () => { signal(state.conv, 'decline').catch(() => {}); cleanup(state); };
  m.querySelector('[data-yes]').onclick = async () => {
    ring(false); clearTimeout(state.timeout);
    const why = canCall();
    if (why) { toast(why, true); signal(state.conv, 'decline').catch(() => {}); cleanup(state); return; }
    try { state.stream = await getMedia(state.video); } catch (e) { toast(e.message, true); signal(state.conv, 'decline').catch(() => {}); cleanup(state); return; }
    m.remove(); state.modal = null;
    if (active !== state) { state.stream.getTracks().forEach((t) => t.stop()); return; }
    drawScreen(state);
    state.el.querySelector('.local').srcObject = state.stream;
    setStatus(state, 'Connecting…');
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

/** Call once after login: listens for incoming calls and call updates. */
export function initCalls(user) {
  me = user;
  if ('Notification' in window && Notification.permission === 'default' && window.isSecureContext) {
    // ask once, quietly, so incoming calls can alert when the app is in the background
    setTimeout(() => Notification.requestPermission().catch(() => {}), 4000);
  }
  onEvent(async (type, s) => {
    if (type !== 'signal' || !me || s.from === me.id) return;
    if (s.kind === 'offer') return incoming(s);
    const state = active;
    if (!state || state.conv !== Number(s.conversation_id)) return;
    if (s.kind === 'answer' && state.outgoing && state.pc && !state.pc.remoteDescription) {
      setStatus(state, 'Connecting…');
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
