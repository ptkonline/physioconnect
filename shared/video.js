// Exercise videos: short clips from the phone (made smaller before upload) and YouTube links.
import { api, esc, modal, toast } from './core.js';

export const MAX_SECONDS = 90;
const MAX_UPLOAD = 45 * 1024 * 1024;

export function youTubeId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    let id = '';
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/) || [])[1] || '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  } catch { return ''; }
}
/** Tidies a pasted link. Returns '' when empty; throws when it is not a link. */
export function cleanLink(v) {
  let s = String(v || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  s = s.replace(/^http:\/\//i, 'https://');
  try { if (!new URL(s).hostname.includes('.')) throw new Error(); } catch { throw new Error('Video link is not valid. Copy it from YouTube → Share → Copy link.'); }
  return s;
}

function meta(video) {
  return new Promise((resolve, reject) => {
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) { resolve(video.duration); return; }
      video.ondurationchange = () => { if (Number.isFinite(video.duration)) { video.ondurationchange = null; video.currentTime = 0; resolve(video.duration); } };
      video.currentTime = 1e7; // some phones only know the length after a jump to the end
    };
    video.onerror = () => reject(new Error('This video cannot be opened. Please try another one.'));
  });
}

/** Checks the length and makes the file smaller so it uploads and plays quickly. */
export async function prepareVideo(file, onProgress = () => {}) {
  const video = document.createElement('video');
  video.playsInline = true; video.preload = 'auto';
  const src = URL.createObjectURL(file);
  let ctx = null;
  try {
    video.src = src;
    const secs = await meta(video);
    if (secs > MAX_SECONDS + 3) throw Object.assign(new Error('This video is longer than 1.5 minutes. Please cut it, or upload it to YouTube and paste the link.'), { stop: true });
    if (file.type === 'video/mp4' && file.size < 12 * 1024 * 1024) return file;
    const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported(t));
    if (!type || !HTMLCanvasElement.prototype.captureStream) throw new Error('no recorder');
    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((video.videoWidth * scale) / 2) * 2; canvas.height = Math.round((video.videoHeight * scale) / 2) * 2;
    const g = canvas.getContext('2d');
    const stream = canvas.captureStream(25);
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const dest = ctx.createMediaStreamDestination();
      ctx.createMediaElementSource(video).connect(dest); // recorded, not played out loud
      await ctx.resume();
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch { video.muted = true; }
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1300000, audioBitsPerSecond: 64000 });
    const parts = [];
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    await video.play();
    rec.start(1000);
    await new Promise((resolve, reject) => {
      let last = -1, still = 0;
      const draw = setInterval(() => {
        g.drawImage(video, 0, 0, canvas.width, canvas.height);
        onProgress(Math.min(99, Math.round((video.currentTime / secs) * 100)));
        still = video.currentTime === last ? still + 1 : 0; last = video.currentTime;
        if (video.ended) { clearInterval(draw); resolve(); } else if (still > 250) { clearInterval(draw); reject(new Error('stuck')); }
      }, 40);
    });
    rec.stop(); await stopped;
    const out = new Blob(parts, { type: type.split(';')[0] });
    if (out.size < 1000) throw new Error('empty');
    return out;
  } catch (e) {
    if (e.stop) throw e;
    if (file.size <= MAX_UPLOAD && /^video\/(mp4|webm|quicktime)$/.test(file.type)) return file;
    throw new Error(/cannot be opened/.test(e.message) ? e.message : 'This video is too big. Please record a shorter one, or upload it to YouTube and paste the link.');
  } finally {
    video.pause(); ctx?.close().catch(() => {}); URL.revokeObjectURL(src);
  }
}

/** The picture/button that opens an exercise video. */
export function videoTile(e) {
  if (!e.video_path && !e.video_url) return '';
  const yt = youTubeId(e.video_url);
  return `<div class="vid-row">
    ${e.video_path ? `<button type="button" class="vid-tile clip" data-vid="${esc(e.id)}"><span>▶</span><small>Watch exercise</small></button>` : ''}
    ${yt ? `<button type="button" class="vid-tile" data-yt="${esc(e.id)}" style="background-image:url(https://i.ytimg.com/vi/${yt}/hqdefault.jpg)"><span>▶</span><small>YouTube video</small></button>`
    : e.video_url ? `<a class="btn ghost sm" target="_blank" rel="noopener noreferrer" href="${esc(e.video_url)}">🔗 Open video link</a>` : ''}</div>`;
}
export function wireVideos(view, list) {
  const find = (id) => list.find((e) => String(e.id) === id);
  const open = (e, inner) => {
    const { el, close } = modal(`<div class="between"><h2>${esc(e.title)}</h2><button class="btn ghost sm" data-x>Close</button></div>
      <div class="vid-box">${inner}</div>
      ${e.sets_reps ? `<p><b>${esc(e.sets_reps)}</b></p>` : ''}${e.instructions ? `<p class="small muted" style="white-space:pre-wrap">${esc(e.instructions)}</p>` : ''}`);
    el.querySelector('[data-x]').onclick = close;
  };
  view.querySelectorAll('[data-vid]').forEach((b) => {
    b.onclick = async () => {
      const e = find(b.dataset.vid);
      try { const { url } = await api('/exercise-video?path=' + encodeURIComponent(e.video_path)); open(e, `<video src="${esc(url)}" controls autoplay playsinline loop></video>`); } catch (ex) { toast(ex.message, true); }
    };
  });
  view.querySelectorAll('[data-yt]').forEach((b) => {
    b.onclick = () => {
      const e = find(b.dataset.yt);
      open(e, `<iframe src="https://www.youtube-nocookie.com/embed/${youTubeId(e.video_url)}?autoplay=1&playsinline=1&rel=0" title="Exercise video" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
        <a class="small" target="_blank" rel="noopener noreferrer" href="${esc(e.video_url)}">Open in YouTube ↗</a>`);
    };
  });
}
