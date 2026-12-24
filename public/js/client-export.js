// Client-side export: the browser renders the timeline and encodes the film itself.
// No server, no ffmpeg binary, no upload of the user's clips. The bytes never leave the page.
//
// How it works: each ready scene's video is played into a canvas at the chosen resolution,
// the canvas is captured as a MediaStream, and MediaRecorder encodes that stream into a real
// video file the user downloads. Chrome encodes H.264 in MP4 when it can, otherwise VP9/WebM.
// Nothing here invents frames: a scene without a real video URL is skipped, never faked.

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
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

function waitFor(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Render the timeline into a downloadable video file.
 * scenes: [{ id, videoUrl, duration }] in timeline order.
 * Returns { blob, mime, extension, seconds, scenes }.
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
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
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
  recorder.start(1000);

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
    try {
      await video.play();
    } catch {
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
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  await waitFor(250);
  recorder.stop();
  await stopped;
  stream.getTracks().forEach((track) => track.stop());

  if (!drawn) throw new Error('no-frames-recorded');

  const blob = new Blob(chunks, { type: mime });
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  onProgress({ phase: 'done', percent: 100 });
  return { blob, mime, extension: extensionFor(mime), seconds, scenes: usable.length, bytes: blob.size };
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
