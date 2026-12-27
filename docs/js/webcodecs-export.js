// WebCodecs export: the browser encodes a real MP4 (H.264 + Opus) with the project's sound.
// Same promise as client-export.js (nothing leaves the page, nothing is faked), but this path
// muxes the picture and the voiceover/music into one file instead of handing MediaRecorder a
// canvas stream and hoping it keeps the audio track.
//
// Video: frames are drawn from each scene's clip onto a canvas and handed to VideoEncoder.
// Audio: the voiceover and music are mixed offline (OfflineAudioContext, so no autoplay gesture
// is needed) and handed to AudioEncoder. mp4-muxer writes both tracks into one MP4.
// A scene without a real video URL is skipped; a track that will not load is reported, never
// replaced with silence pretending to be it.

import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.js?v=my5zepfb';

const VIDEO_CODECS = ['avc1.42E01E', 'avc1.4D401F', 'avc1.640028'];
const AUDIO_CODECS = ['opus'];

export function webcodecsSupported() {
  return typeof VideoEncoder !== 'undefined'
    && typeof AudioEncoder !== 'undefined'
    && typeof VideoFrame !== 'undefined'
    && typeof AudioData !== 'undefined'
    && typeof OfflineAudioContext !== 'undefined';
}

async function loadStill(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error(`still-load-failed:${url}`));
    img.src = url;
  });
  return { still: true, el: img, videoWidth: img.naturalWidth || 1080, videoHeight: img.naturalHeight || 1920 };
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

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image-load-failed'));
    img.src = url;
  });
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [0, 255, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Real chroma key: every pixel of the drawn frame is compared with the key colour in RGB space.
// Pixels inside the tolerance become transparent, the softness band fades them out, and everything
// else keeps its alpha. Nothing here guesses at the subject.
function applyChromaKey(ctx, width, height, opts) {
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  const [tr, tg, tb] = hexToRgb(opts.color);
  const maxDist = 441.7;
  const tol = Math.max(0, Number(opts.tolerance) || 0.22) * maxDist;
  const soft = Math.max(1, (Number(opts.softness) || 0.12) * maxDist);
  for (let i = 0; i < d.length; i += 4) {
    const dr = d[i] - tr;
    const dg = d[i + 1] - tg;
    const db = d[i + 2] - tb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist <= tol) d[i + 3] = 0;
    else if (dist < tol + soft) d[i + 3] = Math.round(255 * ((dist - tol) / soft));
  }
  ctx.putImageData(img, 0, 0);
}

function seekTo(video, time) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish);
    video.currentTime = Math.max(0, Math.min(time, (video.duration || time) - 0.001));
    setTimeout(finish, 400); // a seek that never fires must not stall the whole export
  });
}

async function pickVideoCodec(width, height, fps, bitrate) {
  for (const codec of VIDEO_CODECS) {
    const config = { codec, width, height, bitrate, framerate: fps };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

async function pickAudioCodec(sampleRate, channels) {
  for (const codec of AUDIO_CODECS) {
    const config = { codec, sampleRate, numberOfChannels: channels, bitrate: 128000 };
    try {
      const support = await AudioEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

async function fetchAudioBuffer(ctx, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`audio-fetch-failed:${res.status}`);
  const bytes = await res.arrayBuffer();
  return ctx.decodeAudioData(bytes);
}

/**
 * Export the timeline to a real MP4 with sound.
 * scenes: [{ id, videoUrl, duration, voiceUrl }] in timeline order.
 * opts.audio: { musicUrl, musicVolume }.
 * Returns { blob, mime, extension, seconds, bytes, audio: { voices, music, failed } }.
 * Throws when WebCodecs cannot do the job, so the caller can fall back honestly.
 */
// Subtitles are burned into the picture here, in the same pass that encodes it: Arabic is drawn
// right-to-left with its own font stack, wrapped to the safe width, on a soft plate so it stays
// readable over bright frames. A scene with no subtitle text simply draws nothing.
function drawSubtitle(ctx2d, text, width, height) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const rtl = /[\u0600-\u06FF]/.test(clean);
  const fontSize = Math.round(height * 0.045);
  const maxWidth = width * 0.86;
  ctx2d.save();
  ctx2d.font = `700 ${fontSize}px "Noto Naskh Arabic", "Segoe UI", Tahoma, Arial, sans-serif`;
  ctx2d.textAlign = 'center';
  ctx2d.textBaseline = 'middle';
  ctx2d.direction = rtl ? 'rtl' : 'ltr';
  const words = clean.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx2d.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const shown = lines.slice(-3);
  const lineHeight = fontSize * 1.35;
  const bottom = height - Math.round(height * 0.06);
  shown.forEach((ln, idx) => {
    const y = bottom - (shown.length - 1 - idx) * lineHeight;
    const w = ctx2d.measureText(ln).width;
    ctx2d.fillStyle = 'rgba(0,0,0,0.55)';
    const padX = fontSize * 0.45;
    const padY = fontSize * 0.28;
    const x = (width - w) / 2 - padX;
    ctx2d.fillRect(x, y - lineHeight / 2 + (lineHeight - fontSize) / 2 - padY / 2, w + padX * 2, fontSize + padY);
    ctx2d.fillStyle = '#ffffff';
    ctx2d.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx2d.lineWidth = Math.max(2, fontSize * 0.08);
    ctx2d.strokeText(ln, width / 2, y);
    ctx2d.fillText(ln, width / 2, y);
  });
  ctx2d.restore();
}

export async function exportProjectMp4(scenes, opts = {}) {
  const width = opts.width || 1280;
  const height = opts.height || 720;
  const fps = opts.fps || 30;
  const onProgress = opts.onProgress || (() => {});
  if (!webcodecsSupported()) throw new Error('webcodecs-unsupported');

  // A gap is empty time on the timeline: it must stay empty in the file, not be skipped.
  const usable = (scenes || []).filter((s) => s && (s.videoUrl || s.imageUrl || s.gap));
  if (!usable.length) throw new Error('no-ready-scenes');

  const videoConfig = await pickVideoCodec(width, height, fps, Number(opts.bitrate) || 6_000_000);
  if (!videoConfig) throw new Error('video-encoder-unsupported');

  const sampleRate = 48000;
  const channels = 2;
  const audioConfig = await pickAudioCodec(sampleRate, channels);
  if (!audioConfig) throw new Error('audio-encoder-unsupported');

  const started = performance.now();

  // ---- picture ------------------------------------------------------------
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext('2d', { alpha: false });
  ctx2d.fillStyle = '#05050a';
  ctx2d.fillRect(0, 0, width, height);

  const videoChunks = [];
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => videoChunks.push({ chunk, meta }),
    error: (e) => { throw e; },
  });
  videoEncoder.configure(videoConfig);

  const frameDur = Math.round(1_000_000 / fps);
  let frameIndex = 0;
  let cursorUs = 0;
  let renderedScenes = 0;

  // Every clip is opened once, up front, so a crossfade can show two shots in the same frame.
  const clips = [];
  for (let i = 0; i < usable.length; i += 1) {
    if (usable[i].gap) {
      clips[i] = null;
      continue;
    }
    if (!usable[i].videoUrl && usable[i].imageUrl) {
      // A still is a real shot: the product photo gets motion in the encoder (see paint), so an ad
      // built from photos is a moving film, not a slideshow of frozen frames.
      try {
        clips[i] = await loadStill(usable[i].imageUrl);
      } catch {
        clips[i] = null;
        onProgress({ phase: 'skipped', index: i, total: usable.length });
      }
      continue;
    }
    try {
      clips[i] = await loadVideo(usable[i].videoUrl);
    } catch {
      clips[i] = null;
      onProgress({ phase: 'skipped', index: i, total: usable.length });
    }
  }

  // Real frame effects, applied to the pixels that get encoded: a camera shake moves the draw,
  // a vignette darkens the edges, and film grain adds noise. Nothing here is a label on a button.
  const fx = (opts && opts.effects) || {};
  const shakeAmount = Math.max(0, Math.min(1, Number(fx.shake) || 0));
  const grainAmount = Math.max(0, Math.min(1, Number(fx.grain) || 0));
  const vignette = !!fx.vignette;
  // Motion blur: every encoded frame is blended with the previous one, so a moving subject
  // leaves a real trail. This is temporal accumulation on the pixels, not a CSS filter.
  const motionBlur = !!fx.blur;
  let prevFrameCanvas = null;
  let prevFrameCtx = null;
  if (motionBlur) {
    prevFrameCanvas = document.createElement('canvas');
    prevFrameCanvas.width = width;
    prevFrameCanvas.height = height;
    prevFrameCtx = prevFrameCanvas.getContext('2d', { alpha: false });
  }
  let noiseTiles = null;
  if (grainAmount > 0) {
    // Three tiles, re-offset every frame: real grain changes from frame to frame. A single
    // frozen pattern looks like a dirty window and the encoder simply averages it away.
    noiseTiles = [];
    for (let t = 0; t < 3; t += 1) {
      const nc = document.createElement('canvas');
      nc.width = 256;
      nc.height = 256;
      const nctx = nc.getContext('2d');
      const img = nctx.createImageData(256, 256);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 128 + (Math.random() * 255 - 127);
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      nctx.putImageData(img, 0, 0);
      noiseTiles.push(nc);
    }
  }
  // Chroma key + background replacement: the keyed subject is drawn over the replacement image.
  const chroma = fx.chroma && fx.chroma.color
    ? {
      color: fx.chroma.color,
      tolerance: Number(fx.chroma.tolerance) || 0.22,
      softness: Number(fx.chroma.softness) || 0.12,
    }
    : null;
  const backgroundUrl = fx.backgroundUrl || null;
  let keyCanvas = null;
  let keyCtx = null;
  let backgroundEl = null;
  if (chroma) {
    keyCanvas = document.createElement('canvas');
    keyCanvas.width = width;
    keyCanvas.height = height;
    keyCtx = keyCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (backgroundUrl) {
    try {
      const looksLikeVideo = /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(backgroundUrl);
      backgroundEl = looksLikeVideo ? await loadVideo(backgroundUrl) : await loadImage(backgroundUrl);
    } catch {
      backgroundEl = null;
      onProgress({ phase: 'background-failed' });
    }
  }
  const drawBackgroundCover = () => {
    if (!backgroundEl) return;
    const bw = backgroundEl.videoWidth || backgroundEl.naturalWidth || width;
    const bh = backgroundEl.videoHeight || backgroundEl.naturalHeight || height;
    const scale = Math.max(width / bw, height / bh);
    const dw = bw * scale;
    const dh = bh * scale;
    ctx2d.drawImage(backgroundEl, (width - dw) / 2, (height - dh) / 2, dw, dh);
  };

  // Lens flare: the frame itself is sampled to find the real light source, and the flare is drawn
  // where that light is. No light in frame means no flare, so it never sits pasted in a corner.
  const flareAmount = Math.max(0, Math.min(1, Number(fx.flare) || 0));
  let flareSample = null;
  let flareCtx = null;
  if (flareAmount) {
    flareSample = document.createElement('canvas');
    flareSample.width = 64;
    flareSample.height = 88;
    flareCtx = flareSample.getContext('2d', { willReadFrequently: true });
  }
  const drawFlare = () => {
    if (!flareAmount || !flareCtx) return;
    flareCtx.drawImage(canvas, 0, 0, flareSample.width, flareSample.height);
    const data = flareCtx.getImageData(0, 0, flareSample.width, flareSample.height).data;
    let best = -1;
    let bx = 0;
    let by = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (l > best) { best = l; bx = p % flareSample.width; by = Math.floor(p / flareSample.width); }
    }
    if (best < 200) return; // nothing bright enough to be a light source
    const strength = Math.min(1, (best - 200) / 55) * flareAmount;
    if (strength <= 0.01) return;
    const cx = (bx / flareSample.width) * width;
    const cy = (by / flareSample.height) * height;
    const r = Math.max(width, height) * 0.22;
    ctx2d.save();
    ctx2d.globalCompositeOperation = 'screen';
    const halo = ctx2d.createRadialGradient(cx, cy, 0, cx, cy, r);
    halo.addColorStop(0, `rgba(255,248,220,${0.75 * strength})`);
    halo.addColorStop(0.25, `rgba(255,214,140,${0.35 * strength})`);
    halo.addColorStop(1, 'rgba(255,180,80,0)');
    ctx2d.fillStyle = halo;
    ctx2d.beginPath();
    ctx2d.arc(cx, cy, r, 0, Math.PI * 2);
    ctx2d.fill();
    // ghosts along the axis from the light through the centre of the frame
    const gx = (width / 2 - cx) * 2;
    const gy = (height / 2 - cy) * 2;
    for (const k of [0.6, 1.4, 2.2]) {
      const gpx = cx + gx * k;
      const gpy = cy + gy * k;
      const rr = Math.min(width, height) * (0.05 + 0.03 * k);
      const ghost = ctx2d.createRadialGradient(gpx, gpy, 0, gpx, gpy, rr);
      ghost.addColorStop(0, `rgba(140,200,255,${0.22 * strength})`);
      ghost.addColorStop(1, 'rgba(140,200,255,0)');
      ctx2d.fillStyle = ghost;
      ctx2d.beginPath();
      ctx2d.arc(gpx, gpy, rr, 0, Math.PI * 2);
      ctx2d.fill();
    }
    const streak = ctx2d.createLinearGradient(cx - width * 0.45, cy, cx + width * 0.45, cy);
    streak.addColorStop(0, 'rgba(255,220,160,0)');
    streak.addColorStop(0.5, `rgba(255,235,200,${0.3 * strength})`);
    streak.addColorStop(1, 'rgba(255,220,160,0)');
    ctx2d.fillStyle = streak;
    ctx2d.fillRect(cx - width * 0.45, cy - height * 0.004, width * 0.9, height * 0.008);
    ctx2d.restore();
  };

  // Overlay video track (the second video lane in the timeline): drawn over the main picture with
  // its own start time, length and opacity. Loaded once, seeked per frame like the main clips.
  const overlayCfg = opts.overlay && (opts.overlay.url || opts.overlay.imageUrl) ? opts.overlay : null;
  let overlayVideo = null;
  if (overlayCfg) {
    try {
      // A logo is a still, a second video lane is a clip: both land on the frame the same way.
      overlayVideo = overlayCfg.imageUrl ? await loadStill(overlayCfg.imageUrl) : await loadVideo(overlayCfg.url);
    } catch {
      overlayVideo = null;
      onProgress({ phase: 'overlay-failed' });
    }
  }

  // Text lane: each clip has a start, a duration and its words. Drawn into the frame that is
  // encoded, so the words are in the file and not only on the timeline.
  const textClips = Array.isArray(opts.textClips) ? opts.textClips.filter((c) => c && c.text) : [];
  // Instrumentation: a plain counter of what the renderer actually did, readable from the page after
  // an export. A missing lane then shows up as a number instead of a guess.
  const dbg = { textClips: textClips.length, textFrames: 0, overlayFrames: 0, frames: 0, firstTextAt: null };
  try { window.__fxDebug = dbg; } catch { /* no window */ }
  const drawTextClips = (timeSeconds) => {
    for (const clip of textClips) {
      const start = Number(clip.start) || 0;
      const dur = Math.max(0.2, Number(clip.duration) || 2);
      if (timeSeconds < start || timeSeconds >= start + dur) continue;
      dbg.textFrames += 1;
      if (dbg.firstTextAt === null) dbg.firstTextAt = Math.round(timeSeconds * 100) / 100;
      const size = Math.max(14, Math.round(Number(clip.size) || width * 0.045));
      ctx2d.save();
      ctx2d.font = `700 ${size}px "Cairo", "Segoe UI", sans-serif`;
      ctx2d.textAlign = 'center';
      ctx2d.textBaseline = 'middle';
      const maxWidth = width * 0.86;
      const words = String(clip.text).split(/\s+/);
      const lines = [];
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (ctx2d.measureText(candidate).width > maxWidth && line) {
          lines.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) lines.push(line);
      const lineHeight = size * 1.25;
      const blockHeight = lines.length * lineHeight;
      const cy = clip.position === 'top'
        ? height * 0.12 + blockHeight / 2
        : clip.position === 'middle'
          ? height * 0.5
          : height * 0.88 - blockHeight / 2;
      // a dark plate behind the words so they stay readable over any picture
      ctx2d.fillStyle = 'rgba(0,0,0,0.45)';
      const padX = size * 0.6;
      const widest = Math.min(maxWidth, Math.max(...lines.map((l) => ctx2d.measureText(l).width)) + padX * 2);
      ctx2d.fillRect((width - widest) / 2, cy - blockHeight / 2 - size * 0.35, widest, blockHeight + size * 0.7);
      ctx2d.fillStyle = clip.color || '#ffffff';
      lines.forEach((l, i) => {
        ctx2d.fillText(l, width / 2, cy - blockHeight / 2 + lineHeight * (i + 0.5));
      });
      ctx2d.restore();
    }
  };

  const drawOverlay = async (timeSeconds) => {
    if (!overlayVideo) return;
    const start = Number(overlayCfg.start) || 0;
    const dur = Math.max(0.2, Number(overlayCfg.duration) || 3);
    if (timeSeconds < start || timeSeconds >= start + dur) return;
    dbg.overlayFrames += 1;
    if (!overlayVideo.still) await seekTo(overlayVideo, Math.max(0, timeSeconds - start));
    const vw = overlayVideo.videoWidth || width;
    const vh = overlayVideo.videoHeight || height;
    const scale = Math.max(0.15, Math.min(1, Number(overlayCfg.scale) || 0.32));
    const ow = width * scale;
    const oh = ow * (vh / vw);
    const margin = Math.round(width * 0.03);
    const where = overlayCfg.position || 'tr';
    const dx = where === 'tl' ? margin : where === 'center' ? (width - ow) / 2 : width - ow - margin;
    const dy = where === 'tl' || where === 'tr' ? margin : where === 'center' ? (height - oh) / 2 : height - oh - margin;
    ctx2d.save();
    ctx2d.globalAlpha = Math.max(0, Math.min(1, Number(overlayCfg.opacity) || 1));
    ctx2d.drawImage(overlayVideo.still ? overlayVideo.el : overlayVideo, dx, dy, ow, oh);
    ctx2d.restore();
  };

  const shakeAt = (frameNo) => {
    if (!shakeAmount) return { x: 0, y: 0 };
    const t = frameNo / 3;
    return {
      x: Math.sin(t * 1.7) * shakeAmount * width * 0.006,
      y: Math.cos(t * 2.3) * shakeAmount * height * 0.006,
    };
  };
  const finishFrame = (frameNo) => {
    drawFlare();
    if (vignette) {
      const g = ctx2d.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.25, width / 2, height / 2, Math.max(width, height) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${0.35 + shakeAmount * 0.1})`);
      ctx2d.save();
      ctx2d.fillStyle = g;
      ctx2d.fillRect(0, 0, width, height);
      ctx2d.restore();
    }
    if (noiseTiles && grainAmount > 0) {
      const tile = noiseTiles[frameNo % noiseTiles.length];
      ctx2d.save();
      ctx2d.globalAlpha = Math.min(0.75, grainAmount * 0.55);
      ctx2d.globalCompositeOperation = 'overlay';
      ctx2d.fillStyle = ctx2d.createPattern(tile, 'repeat');
      ctx2d.translate(-Math.floor(Math.random() * 256), -Math.floor(Math.random() * 256));
      ctx2d.fillRect(0, 0, width + 256, height + 256);
      ctx2d.restore();
    }
  };

  const paint = (video, scene, alpha = 1, frameNo = 0, progress = 0) => {
    const vw = video.videoWidth || width;
    const vh = video.videoHeight || height;
    const scale = Math.max(width / vw, height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const off = shakeAt(frameNo);
    if (chroma && keyCtx) {
      // Key the drawn frame on its own canvas, then composite it over the replacement background.
      keyCtx.clearRect(0, 0, width, height);
      keyCtx.filter = scene.gradeFilter && scene.gradeFilter !== 'none' ? scene.gradeFilter : 'none';
      keyCtx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
      keyCtx.filter = 'none';
      applyChromaKey(keyCtx, width, height, chroma);
      drawBackgroundCover();
      ctx2d.save();
      ctx2d.globalAlpha = alpha;
      ctx2d.translate(off.x, off.y);
      ctx2d.drawImage(keyCanvas, 0, 0);
      ctx2d.restore();
      return;
    }
    ctx2d.save();
    ctx2d.globalAlpha = alpha;
    ctx2d.translate(off.x, off.y);
    const filter = scene.gradeFilter && scene.gradeFilter !== 'none' ? scene.gradeFilter : 'none';
    ctx2d.filter = filter; // real pixel work: the grade is baked into every encoded frame
    if (video.still) {
      // Ken Burns: a slow push-in with a gentle drift across the photo, computed per frame.
      const p = Math.max(0, Math.min(1, progress));
      const zoom = 1.06 + 0.10 * p;
      const driftX = (p - 0.5) * width * 0.03;
      const dwz = dw * zoom;
      const dhz = dh * zoom;
      ctx2d.drawImage(video.el, (width - dwz) / 2 + driftX, (height - dhz) / 2, dwz, dhz);
    } else {
      ctx2d.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
    }
    ctx2d.restore();
  };

  const totalFrames = usable.reduce((acc, sc) => {
    const speed = Number(sc.speed) || 1;
    const dur = Number(sc.duration) || 4;
    return acc + Math.max(1, Math.round((dur / speed) * fps));
  }, 0);

  for (let i = 0; i < usable.length; i += 1) {
    const scene = usable[i];
    const video = clips[i];
    if (!video && !scene.gap) continue;
    const speed = Math.max(0.25, Math.min(4, Number(scene.speed) || 1));
    const sourceDur = scene.gap
      ? (Number(scene.duration) || 1)
      : video.still
        ? (Number(scene.duration) || 4)
        : Math.min(Number(scene.duration) || video.duration || 4, video.duration || Number(scene.duration) || 4);
    const outFrames = Math.max(1, Math.round((sourceDur / speed) * fps));
    const fadeFrames = scene.transition === 'fade' && i > 0 && clips[i - 1] ? Math.min(12, Math.floor(outFrames / 3)) : 0;
    const prevVideo = fadeFrames ? clips[i - 1] : null;

    for (let f = 0; f < outFrames; f += 1) {
      // Speed is a real timeline operation: slow motion samples the source slower than real time,
      // time-lapse skips ahead, and the output length changes with it.
      // sourceStart lets a short be cut from the middle of a long file instead of its beginning.
      if (!scene.gap && !video.still) await seekTo(video, (Number(scene.sourceStart) || 0) + (f / fps) * speed);
      ctx2d.fillStyle = '#05050a';
      ctx2d.fillRect(0, 0, width, height);
      if (scene.gap) {
        // nothing to paint: the frame stays black, and the effects and text still apply to it
      } else if (prevVideo && f < fadeFrames) {
        const alpha = (f + 1) / (fadeFrames + 1);
        if (!prevVideo.still) {
          try {
            await seekTo(prevVideo, Math.max(0, (prevVideo.duration || 1) - 0.05));
          } catch {
            /* the previous shot keeps its last painted frame */
          }
        }
        paint(prevVideo, usable[i - 1], 1, f, 1);
        paint(video, scene, alpha, f, f / Math.max(1, outFrames - 1));
      } else {
        paint(video, scene, 1, f, f / Math.max(1, outFrames - 1));
      }
      const timeSeconds = frameIndex / fps;
      dbg.frames += 1;
      await drawOverlay(timeSeconds);
      drawTextClips(timeSeconds);
      if (opts.burnSubtitles) drawSubtitle(ctx2d, scene.subtitle, width, height);
      finishFrame(f);
      if (motionBlur && prevFrameCtx) {
        ctx2d.save();
        ctx2d.globalAlpha = 0.45;
        ctx2d.drawImage(prevFrameCanvas, 0, 0);
        ctx2d.restore();
      }
      const frame = new VideoFrame(canvas, { timestamp: cursorUs, duration: frameDur });
      videoEncoder.encode(frame, { keyFrame: frameIndex % (fps * 2) === 0 });
      frame.close();
      if (motionBlur && prevFrameCtx) {
        prevFrameCtx.globalAlpha = 1;
        prevFrameCtx.drawImage(canvas, 0, 0);
      }
      frameIndex += 1;
      cursorUs += frameDur;
      onProgress({
        phase: 'video',
        index: i,
        total: usable.length,
        percent: Math.min(80, Math.round((frameIndex / Math.max(1, totalFrames)) * 80)),
      });
    }
    renderedScenes += 1;
  }

  if (overlayVideo && !overlayVideo.still) {
    try {
      overlayVideo.removeAttribute('src');
      overlayVideo.load();
    } catch {
      /* already torn down */
    }
  }
  for (const clip of clips) {
    if (!clip) continue;
    try {
      clip.removeAttribute('src');
      clip.load();
    } catch {
      /* already torn down */
    }
  }

  if (!frameIndex) throw new Error('no-frames-encoded');
  await videoEncoder.flush();
  videoEncoder.close();

  const totalSeconds = frameIndex / fps;

  // ---- sound --------------------------------------------------------------
  const audioReport = { voices: 0, music: false, tracks: 0, failed: [] };
  const voiceScenes = usable.filter((s) => s.voiceUrl);
  // Multitrack: an explicit list of audio clips with their own start time and volume. The single
  // musicUrl stays supported so older projects keep exporting.
  const extraTracks = Array.isArray(opts.audio && opts.audio.tracks) ? opts.audio.tracks.filter((t) => t && t.url) : [];
  const wantsMusic = !!(opts.audio && opts.audio.musicUrl);
  // A cut taken out of a long file keeps that file's own sound, started at the same offset.
  const sourceAudio = opts.audio && opts.audio.sourceAudio && opts.audio.sourceAudio.url ? opts.audio.sourceAudio : null;
  let audioChunks = [];

  if (voiceScenes.length || wantsMusic || extraTracks.length || sourceAudio) {
    const offline = new OfflineAudioContext(channels, Math.max(1, Math.ceil(totalSeconds * sampleRate)), sampleRate);
    // Master chain: a real compressor and a makeup gain, so the mix leaves at a sane level instead
    // of clipping. This is the "mastering" pass, done on the actual samples.
    const master = offline.createDynamicsCompressor();
    master.threshold.value = -18;
    master.knee.value = 12;
    master.ratio.value = 3;
    master.attack.value = 0.004;
    master.release.value = 0.2;
    const makeup = offline.createGain();
    makeup.gain.value = Number(opts.audio && opts.audio.makeupGain) || 1.0;
    master.connect(makeup);
    makeup.connect(offline.destination);
    let sceneStart = 0;
    const voiceWindows = [];
    for (const scene of usable) {
      const speed = Math.max(0.25, Math.min(4, Number(scene.speed) || 1));
      const clipDur = (Number(scene.duration) || 4) / speed;
      if (scene.voiceUrl) {
        try {
          const buffer = await fetchAudioBuffer(offline, scene.voiceUrl);
          const src = offline.createBufferSource();
          src.buffer = buffer;
          // Speech arrives at full scale; a per-voice trim keeps the mix under the compressor's ceiling
          // instead of squashing it into a wall.
          const voiceGain = offline.createGain();
          voiceGain.gain.value = Number(opts.audio && opts.audio.voiceGain) || 0.8;
          src.connect(voiceGain);
          voiceGain.connect(master);
          const at = Math.min(sceneStart, totalSeconds);
          src.start(at);
          voiceWindows.push({ start: at, end: Math.min(totalSeconds, at + (buffer.duration || clipDur)) });
          audioReport.voices += 1;
        } catch {
          audioReport.failed.push(scene.voiceUrl);
        }
      }
      sceneStart += clipDur;
    }
    for (const track of extraTracks) {
      try {
        const buffer = await fetchAudioBuffer(offline, track.url);
        const src = offline.createBufferSource();
        src.buffer = buffer;
        src.loop = track.loop !== false;
        const gain = offline.createGain();
        const baseVolume = Number.isFinite(track.volume) ? track.volume : 0.18;
        const trackStart = Math.max(0, Number(track.start) || 0);
        const fadeIn = Math.max(0, Number(track.fadeIn) || 0);
        const fadeOut = Math.max(0, Number(track.fadeOut) || 0);
        // Fades and ducking are real gain automation on the sample timeline.
        gain.gain.setValueAtTime(fadeIn > 0 ? 0.0001 : baseVolume, trackStart);
        if (fadeIn > 0) gain.gain.linearRampToValueAtTime(baseVolume, trackStart + fadeIn);
        if (fadeOut > 0) {
          const end = Math.max(trackStart + fadeIn, totalSeconds);
          gain.gain.setValueAtTime(baseVolume, Math.max(trackStart, end - fadeOut));
          gain.gain.linearRampToValueAtTime(0.0001, end);
        }
        if (track.duck !== false && voiceWindows.length) {
          const dip = baseVolume * 0.35;
          for (const win of voiceWindows) {
            if (win.end <= trackStart) continue;
            const dipStart = Math.max(trackStart, win.start - 0.12);
            const dipEnd = Math.min(totalSeconds, win.end + 0.18);
            gain.gain.setValueAtTime(baseVolume, Math.max(trackStart, dipStart - 0.001));
            gain.gain.linearRampToValueAtTime(dip, dipStart + 0.12);
            gain.gain.setValueAtTime(dip, Math.max(dipStart + 0.12, dipEnd - 0.12));
            gain.gain.linearRampToValueAtTime(baseVolume, dipEnd);
          }
          audioReport.ducked = true;
        }
        src.connect(gain);
        gain.connect(master);
        src.start(trackStart);
        audioReport.tracks += 1;
      } catch {
        audioReport.failed.push(track.url);
      }
    }
    if (sourceAudio) {
      try {
        const buffer = await fetchAudioBuffer(offline, sourceAudio.url);
        const src = offline.createBufferSource();
        src.buffer = buffer;
        const gain = offline.createGain();
        gain.gain.value = Number.isFinite(sourceAudio.volume) ? sourceAudio.volume : 1;
        src.connect(gain);
        gain.connect(master);
        src.start(0, Math.max(0, Number(sourceAudio.offset) || 0), Math.min(totalSeconds, buffer.duration));
        audioReport.sourceAudio = true;
      } catch {
        audioReport.failed.push(sourceAudio.url);
      }
    }
    if (wantsMusic) {
      try {
        const buffer = await fetchAudioBuffer(offline, opts.audio.musicUrl);
        const src = offline.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        const gain = offline.createGain();
        gain.gain.value = opts.audio.musicVolume ?? 0.18;
        src.connect(gain);
        gain.connect(master);
        src.start(0);
        audioReport.music = true;
      } catch {
        audioReport.failed.push(opts.audio.musicUrl);
      }
    }

    const mixed = await offline.startRendering();
    // Measure the mix that goes into the file, window by window. "A track is in the file" is not a
    // level; these are the actual samples the encoder is handed.
    const mixedLeft = mixed.getChannelData(0);
    const levelBetween = (fromSec, toSec) => {
      const a = Math.max(0, Math.floor(fromSec * sampleRate));
      const b = Math.min(mixedLeft.length, Math.ceil(toSec * sampleRate));
      if (b <= a) return null;
      let sum = 0;
      let peak = 0;
      for (let i = a; i < b; i += 1) {
        const v = mixedLeft[i];
        sum += v * v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      const rms = Math.sqrt(sum / (b - a));
      const toDb = (x) => (x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : null);
      return { from: Math.round(fromSec * 10) / 10, to: Math.round(toSec * 10) / 10, rmsDb: toDb(rms), peakDb: toDb(peak) };
    };
    audioReport.overall = levelBetween(0, totalSeconds);
    audioReport.voiceLevels = voiceWindows.map((win) => levelBetween(win.start, win.end)).filter(Boolean);
    const musicOnly = [];
    let cursorSec = 0;
    for (const win of voiceWindows) {
      if (win.start > cursorSec) musicOnly.push(levelBetween(cursorSec, win.start));
      cursorSec = Math.max(cursorSec, win.end);
    }
    if (cursorSec < totalSeconds) musicOnly.push(levelBetween(cursorSec, totalSeconds));
    const valid = musicOnly.filter(Boolean);
    audioReport.musicOnlyLevels = valid;
    audioReport.musicOnlyRmsDb = valid.length ? Math.round((valid.reduce((acc, w) => acc + (w.rmsDb || -99), 0) / valid.length) * 10) / 10 : null;
    onProgress({ phase: 'audio', percent: 85 });

    const audioEncoder = new AudioEncoder({
      output: (chunk, meta) => audioChunks.push({ chunk, meta }),
      error: (e) => { throw e; },
    });
    audioEncoder.configure(audioConfig);

    const block = Math.round(sampleRate * 0.02); // 20 ms
    const left = mixed.getChannelData(0);
    const right = mixed.numberOfChannels > 1 ? mixed.getChannelData(1) : left;
    for (let offset = 0; offset < mixed.length; offset += block) {
      const size = Math.min(block, mixed.length - offset);
      const planar = new Float32Array(size * 2);
      planar.set(left.subarray(offset, offset + size), 0);
      planar.set(right.subarray(offset, offset + size), size);
      const data = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: size,
        numberOfChannels: 2,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(data);
      data.close();
    }
    await audioEncoder.flush();
    audioEncoder.close();
  }

  if (!audioChunks.length) {
    // No sound was available at all: say so instead of shipping a film that pretends.
    audioReport.dropped = true;
  }

  // ---- mux ----------------------------------------------------------------
  const target = new ArrayBufferTarget();
  const muxerOptions = {
    target,
    fastStart: 'in-memory',
    video: { codec: 'avc', width, height, frameRate: fps },
  };
  if (audioChunks.length) {
    muxerOptions.audio = { codec: 'opus', sampleRate, numberOfChannels: 2 };
  }
  const muxer = new Muxer(muxerOptions);

  for (const { chunk, meta } of videoChunks) muxer.addVideoChunk(chunk, meta);
  for (const { chunk, meta } of audioChunks) muxer.addAudioChunk(chunk, meta);
  muxer.finalize();

  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  onProgress({ phase: 'done', percent: 100 });
  return {
    blob,
    mime: 'video/mp4',
    extension: 'mp4',
    bytes: blob.size,
    seconds: Math.round((performance.now() - started) / 100) / 10,
    durationSeconds: Math.round(totalSeconds * 10) / 10,
    scenes: renderedScenes,
    audio: audioReport,
  };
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
