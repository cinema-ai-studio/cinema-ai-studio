// Client-side export: the browser renders the timeline and encodes the film itself.
// No server, no ffmpeg binary, no upload of the user's clips. The bytes never leave the page.
//
// How it works: each ready scene's video is played into a canvas at the chosen resolution,
// the canvas is captured as a MediaStream, the voiceover and music are mixed into the same
// stream through WebAudio, and MediaRecorder encodes the result into a real video file the
// user downloads. Chrome encodes H.264 + AAC in MP4 when it can, otherwise VP9/Opus in WebM.
// Nothing here invents frames or sound: a scene without a real video URL is skipped, and an
// audio track that fails to load is reported, never replaced with silence pretending to be it.

// Audio-capable types first: a recorder built on a video-only type silently drops the mix.
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
];

export function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* keep trying */
    }
  }
  return null;
}

export function extensionFor(mime) {
  return mime && mime.startsWith('video/mp4') ? 'mp4' : 'webm';
}

export function exportSupported() {
  return typeof MediaRecorder !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && !!HTMLCanvasElement.prototype.captureStream
    && !!pickMime();
}

function loadVideo(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error('video-load-failed'));
  });
}

function loadAudio(url, { loop = false, volume = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.loop = loop;
    audio.volume = Math.max(0, Math.min(1, volume));
    audio.src = url;
    audio.oncanplaythrough = () => resolve(audio);
    audio.onerror = () => reject(new Error('audio-load-failed'));
    // Some browsers never fire canplaythrough for very short clips; give them a nudge.
    setTimeout(() => resolve(audio), 4000);
  });
}

function waitFor(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Render the timeline into a downloadable video file.
 * scenes: [{ id, videoUrl, duration, voiceUrl }] in timeline order.
 * opts.audio: { musicUrl, musicVolume } mixed under the whole film.
 * Returns { blob, mime, extension, seconds, scenes, audio: { music, voices } }.
 */
export async function exportProject(scenes, opts = {}) {
  const width = opts.width || 1280;
  const height = opts.height || 720;
  const fps = opts.fps || 30;
  const onProgress = opts.onProgress || (() => {});
  const mime = pickMime();
  if (!mime) throw new Error('client-export-unsupported');

  const usable = (scenes || []).filter((s) => s && s.videoUrl);
  if (!usable.length) throw new Error('no-ready-scenes');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });

  const stream = canvas.captureStream(fps);

  // ---- audio graph: everything audible also flows into the recorded stream
  const wantsAudio = !!(opts.audio && (opts.audio.musicUrl || usable.some((sc) => sc.voiceUrl)));
  const AudioCtx = wantsAudio ? (window.AudioContext || window.webkitAudioContext) : null;
  const audioCtx = AudioCtx ? new AudioCtx() : null;
  let audioDest = null;
  const audioNodes = [];
  const audioReport = { music: false, voices: 0, failed: [] };

  if (audioCtx) {
    if (audioCtx.state === 'suspended') {
      // Never let a stubborn audio context hold up the picture: give it a moment, then carry on.
      try {
        await Promise.race([audioCtx.resume(), waitFor(800)]);
      } catch { /* the click that started us usually covers this */ }
    }
    if (audioCtx.state === 'running') {
      audioDest = audioCtx.createMediaStreamDestination();
      audioDest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    }
  }

  const hookAudio = async (url, { loop = false, volume = 1 } = {}) => {
    if (!audioCtx || !audioDest || !url) return null;
    try {
      const el = await loadAudio(url, { loop, volume });
      const src = audioCtx.createMediaElementSource(el);
      const gain = audioCtx.createGain();
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(audioDest); // recorded
      src.connect(audioCtx.destination); // audible while rendering
      audioNodes.push({ el, src, gain });
      return el;
    } catch {
      audioReport.failed.push(url);
      return null;
    }
  };

  // Chrome advertises some types in isTypeSupported that the native recorder then refuses to
  // build (MP4 with AAC is the usual one). Try each candidate for real, keep the first that lives.
  let recorder = null;
  let chosenMime = mime;
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (!MediaRecorder.isTypeSupported(candidate)) continue;
    } catch {
      continue;
    }
    try {
      recorder = new MediaRecorder(stream, { mimeType: candidate, videoBitsPerSecond: 6_000_000 });
      chosenMime = candidate;
      break;
    } catch {
      recorder = null;
    }
  }
  if (!recorder) throw new Error('client-export-unsupported');
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };

  // Paint the first frame before recording starts so the file never opens on a black frame.
  ctx.fillStyle = '#05050a';
  ctx.fillRect(0, 0, width, height);

  const stopped = new Promise((resolve) => {
    recorder.onstop = resolve;
  });

  // Music starts with the film and loops under every scene.
  const musicEl = opts.audio?.musicUrl
    ? await hookAudio(opts.audio.musicUrl, { loop: true, volume: opts.audio.musicVolume ?? 0.18 })
    : null;
  if (musicEl) audioReport.music = true;

  recorder.start(1000);
  if (musicEl) {
    try { await musicEl.play(); } catch { /* keep recording video even if autoplay is refused */ }
  }

  let drawn = 0;
  const started = performance.now();

  for (let i = 0; i < usable.length; i += 1) {
    const scene = usable[i];
    let video;
    try {
      video = await loadVideo(scene.videoUrl);
    } catch {
      onProgress({ phase: 'skipped', index: i, total: usable.length });
      continue;
    }
    const seconds = Math.max(0.5, Math.min(Number(scene.duration) || video.duration || 4, video.duration || 8));

    // The scene's own voiceover starts exactly when its picture does.
    const voiceEl = scene.voiceUrl ? await hookAudio(scene.voiceUrl, { volume: 1 }) : null;
    if (voiceEl) {
      try { await voiceEl.play(); audioReport.voices += 1; } catch { audioReport.failed.push(scene.voiceUrl); }
    }

    try {
      await Promise.race([video.play(), waitFor(5000)]);
    } catch {
      if (voiceEl) voiceEl.pause();
      onProgress({ phase: 'skipped', index: i, total: usable.length });
      continue;
    }
    const sceneStart = performance.now();
    // Draw until the scene's time is up (or the clip ends, whichever comes first).
    while (performance.now() - sceneStart < seconds * 1000) {
      const vw = video.videoWidth || width;
      const vh = video.videoHeight || height;
      const scale = Math.max(width / vw, height / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.fillStyle = '#05050a';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
      drawn += 1;
      onProgress({
        phase: 'recording',
        index: i,
        total: usable.length,
        percent: Math.min(99, Math.round(((i + Math.min(1, (performance.now() - sceneStart) / (seconds * 1000))) / usable.length) * 100)),
      });
      await waitFor(1000 / fps);
    }
    if (voiceEl) voiceEl.pause();
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  if (musicEl) musicEl.pause();
  await waitFor(250);
  recorder.stop();
  await stopped;
  stream.getTracks().forEach((track) => track.stop());
  audioNodes.forEach(({ el, src, gain }) => {
    try { el.pause(); src.disconnect(); gain.disconnect(); } catch { /* already torn down */ }
  });
  if (audioCtx) {
    try { await audioCtx.close(); } catch { /* ignore */ }
  }

  if (!drawn) throw new Error('no-frames-recorded');
  if (!chunks.length) {
    // Chrome can build an audio-capable recorder and then emit no data at all once an audio
    // track from WebAudio is attached to a canvas stream. A film without sound beats no film,
    // so retry once video-only and say plainly that the sound was left out.
    if (opts.audio && !opts._retryWithoutAudio) {
      const retry = await exportProject(scenes, { ...opts, audio: null, _retryWithoutAudio: true });
      retry.audio = { ...retry.audio, dropped: true, failed: audioReport.failed };
      return retry;
    }
    throw new Error('empty-recording');
  }

  const blob = new Blob(chunks, { type: chosenMime });
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  onProgress({ phase: 'done', percent: 100 });
  return { blob, mime: chosenMime, extension: extensionFor(chosenMime), seconds, scenes: usable.length, bytes: blob.size, audio: audioReport };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
