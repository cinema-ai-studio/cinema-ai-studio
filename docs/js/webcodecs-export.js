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

import { Muxer, ArrayBufferTarget } from './vendor/mp4-muxer.js?v=my1v0joo';

const VIDEO_CODECS = ['avc1.42E01E', 'avc1.4D401F', 'avc1.640028'];
const AUDIO_CODECS = ['opus'];

export function webcodecsSupported() {
  return typeof VideoEncoder !== 'undefined'
    && typeof AudioEncoder !== 'undefined'
    && typeof VideoFrame !== 'undefined'
    && typeof AudioData !== 'undefined'
    && typeof OfflineAudioContext !== 'undefined';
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
export async function exportProjectMp4(scenes, opts = {}) {
  const width = opts.width || 1280;
  const height = opts.height || 720;
  const fps = opts.fps || 30;
  const onProgress = opts.onProgress || (() => {});
  if (!webcodecsSupported()) throw new Error('webcodecs-unsupported');

  const usable = (scenes || []).filter((s) => s && s.videoUrl);
  if (!usable.length) throw new Error('no-ready-scenes');

  const videoConfig = await pickVideoCodec(width, height, fps, 6_000_000);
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

  for (let i = 0; i < usable.length; i += 1) {
    const scene = usable[i];
    let video;
    try {
      video = await loadVideo(scene.videoUrl);
    } catch {
      onProgress({ phase: 'skipped', index: i, total: usable.length });
      continue;
    }
    const clipDur = Math.min(
      Number(scene.duration) || video.duration || 4,
      video.duration || Number(scene.duration) || 4,
    );
    const frames = Math.max(1, Math.round(clipDur * fps));
    for (let f = 0; f < frames; f += 1) {
      await seekTo(video, f / fps);
      const vw = video.videoWidth || width;
      const vh = video.videoHeight || height;
      const scale = Math.max(width / vw, height / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx2d.fillStyle = '#05050a';
      ctx2d.fillRect(0, 0, width, height);
      try {
        ctx2d.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh);
      } catch {
        /* a frame the browser refuses to paint; keep the timeline moving */
      }
      const frame = new VideoFrame(canvas, { timestamp: cursorUs, duration: frameDur });
      videoEncoder.encode(frame, { keyFrame: frameIndex % (fps * 2) === 0 });
      frame.close();
      frameIndex += 1;
      cursorUs += frameDur;
      onProgress({
        phase: 'video',
        index: i,
        total: usable.length,
        percent: Math.min(80, Math.round((frameIndex / (usable.reduce((acc, sc) => acc + Math.max(1, Math.round((Number(sc.duration) || 4) * fps)), 0))) * 80)),
      });
    }
    renderedScenes += 1;
    video.removeAttribute('src');
    video.load();
  }

  if (!frameIndex) throw new Error('no-frames-encoded');
  await videoEncoder.flush();
  videoEncoder.close();

  const totalSeconds = frameIndex / fps;

  // ---- sound --------------------------------------------------------------
  const audioReport = { voices: 0, music: false, failed: [] };
  const voiceScenes = usable.filter((s) => s.voiceUrl);
  const wantsMusic = !!(opts.audio && opts.audio.musicUrl);
  let audioChunks = [];

  if (voiceScenes.length || wantsMusic) {
    const offline = new OfflineAudioContext(channels, Math.max(1, Math.ceil(totalSeconds * sampleRate)), sampleRate);
    let sceneStart = 0;
    for (const scene of usable) {
      const clipDur = Math.min(Number(scene.duration) || 4, Number(scene.duration) || 4);
      if (scene.voiceUrl) {
        try {
          const buffer = await fetchAudioBuffer(offline, scene.voiceUrl);
          const src = offline.createBufferSource();
          src.buffer = buffer;
          src.connect(offline.destination);
          src.start(Math.min(sceneStart, totalSeconds));
          audioReport.voices += 1;
        } catch {
          audioReport.failed.push(scene.voiceUrl);
        }
      }
      sceneStart += clipDur;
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
        gain.connect(offline.destination);
        src.start(0);
        audioReport.music = true;
      } catch {
        audioReport.failed.push(opts.audio.musicUrl);
      }
    }

    const mixed = await offline.startRendering();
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
