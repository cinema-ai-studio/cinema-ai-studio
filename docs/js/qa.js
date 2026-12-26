// Quality gate before an export. Every check here measures something in the browser: the clips are
// actually loaded and sampled, the audio is actually decoded, the subtitles are actually compared with
// the narration. Two checks are heuristics (scene continuity and visual artifacts) and say so in their
// own words, because a heuristic that calls itself a measurement is a lie with a progress bar.

const SAMPLE_CANVAS = { w: 160, h: 90 };

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}-timeout`)), ms)),
  ]);
}

async function loadVideoMeta(url) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  await withTimeout(new Promise((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('load-error'));
    video.src = url;
  }), 12000, 'meta');
  return video;
}

function seek(video, t) {
  return withTimeout(new Promise((resolve, reject) => {
    const done = () => { video.removeEventListener('seeked', done); resolve(); };
    video.addEventListener('seeked', done);
    video.currentTime = Math.max(0, t);
    setTimeout(() => reject(new Error('seek-timeout')), 6000);
  }), 7000, 'seek');
}

function lumaOf(video) {
  const c = document.createElement('canvas');
  c.width = SAMPLE_CANVAS.w;
  c.height = SAMPLE_CANVAS.h;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(video, 0, 0, c.width, c.height);
  const d = cx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  let sumSq = 0;
  const hist = new Array(8).fill(0);
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    sum += l;
    sumSq += l * l;
    hist[Math.min(7, Math.floor(l / 32))] += 1;
  }
  const n = d.length / 4;
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  return { mean: Math.round(mean * 10) / 10, sd: Math.round(Math.sqrt(variance) * 10) / 10, hist: hist.map((h) => Math.round((h / n) * 1000) / 1000) };
}

async function measureStill(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await withTimeout(new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('image-error'));
    img.src = url;
  }), 12000, 'image');
  const c = document.createElement('canvas');
  c.width = SAMPLE_CANVAS.w;
  c.height = SAMPLE_CANVAS.h;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0, c.width, c.height);
  const d = cx.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return { width: img.naturalWidth, height: img.naturalHeight, mean: Math.round((sum / (d.length / 4)) * 10) / 10 };
}

async function measureAudio(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`audio-${res.status}`);
  const bytes = await res.arrayBuffer();
  const ctx = new OfflineAudioContext(2, 48000, 48000);
  const buf = await ctx.decodeAudioData(bytes.slice(0));
  const ch = buf.getChannelData(0);
  let peak = 0;
  let clipped = 0;
  let sumSq = 0;
  for (let i = 0; i < ch.length; i += 1) {
    const v = Math.abs(ch[i]);
    if (v > peak) peak = v;
    if (v >= 0.99) clipped += 1;
    sumSq += ch[i] * ch[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, ch.length));
  return {
    seconds: Math.round(buf.duration * 100) / 100,
    peakDb: Math.round(20 * Math.log10(peak + 1e-9) * 10) / 10,
    rmsDb: Math.round(20 * Math.log10(rms + 1e-9) * 10) / 10,
    clippedSamples: clipped,
    clippedPct: Math.round((clipped / Math.max(1, ch.length)) * 10000) / 100,
  };
}

function histogramDistance(a, b) {
  if (!a || !b) return 0;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d += Math.abs(a[i] - b[i]);
  return Math.round((d / 2) * 1000) / 1000;
}

/**
 * plan: { width, height, fps, aspect, scenes: [{id, index, videoUrl, imageUrl, duration, voiceUrl, text, subtitle, status}],
 *         textClips, audioTracks }
 * Returns { checks: [{id, label, status: 'pass'|'warn'|'fail'|'skip', measured, issues: [{where, detail, fix}]}],
 *           summary: {pass, warn, fail, skip}, measuredAt }
 */
export async function runQualityChecks(plan, onProgress = () => {}) {
  const scenes = plan.scenes || [];
  const target = { width: plan.width, height: plan.height, fps: plan.fps || 30 };
  const checks = [];
  const add = (check) => { checks.push(check); onProgress(check); };

  // 1. resolution and frame rate — measured from the clips themselves
  {
    const issues = [];
    const measured = [];
    for (const s of scenes) {
      if (s.videoUrl) {
        try {
          const v = await loadVideoMeta(s.videoUrl);
          let fps = null;
          try {
            // A real frame-rate estimate: count presented frames over a short playback window.
            let frames = 0;
            const start = performance.now();
            await v.play();
            await new Promise((resolve) => {
              const tick = () => {
                frames += 1;
                if (performance.now() - start > 600) return resolve();
                if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick);
                else setTimeout(tick, 1000 / 60);
              };
              if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick);
              else setTimeout(tick, 1000 / 60);
            });
            v.pause();
            const secs = (performance.now() - start) / 1000;
            if (frames > 3 && secs > 0.2) fps = Math.round((frames / secs) * 10) / 10;
          } catch { /* fps stays unknown */ }
          const w = v.videoWidth;
          const h = v.videoHeight;
          measured.push({ where: `scene ${s.index + 1}`, width: w, height: h, fps });
          const sourceAspect = w / h;
          const targetAspect = target.width / target.height;
          if (Math.abs(sourceAspect - targetAspect) > 0.08) {
            issues.push({
              where: `scene ${s.index + 1}`,
              detail: `source is ${w}×${h} (${sourceAspect.toFixed(2)}:1) but the export is ${target.width}×${target.height} (${targetAspect.toFixed(2)}:1), so it will be cropped or letterboxed`,
              fix: 'regenerate this shot in the export aspect, or change the project aspect before exporting',
            });
          }
          if (w < target.width) {
            issues.push({
              where: `scene ${s.index + 1}`,
              detail: `source is ${w} px wide and the export is ${target.width} px, so it will be upscaled`,
              fix: `export at ${w}p or lower, or regenerate at the export size`,
            });
          }
        } catch (err) {
          issues.push({ where: `scene ${s.index + 1}`, detail: `the clip did not load (${err.message})`, fix: 'regenerate this shot or replace the file' });
        }
      } else if (s.imageUrl) {
        try {
          const st = await measureStill(s.imageUrl);
          measured.push({ where: `scene ${s.index + 1} (still)`, width: st.width, height: st.height, fps: 0 });
          if (st.width < target.width) {
            issues.push({
              where: `scene ${s.index + 1}`,
              detail: `the still is ${st.width} px wide and the export is ${target.width} px, so it will be upscaled`,
              fix: 'upload a larger product image',
            });
          }
        } catch (err) {
          issues.push({ where: `scene ${s.index + 1}`, detail: `the image did not load (${err.message})`, fix: 're-upload the image' });
        }
      }
    }
    add({
      id: 'resolution', label: 'Resolution and frame rate', status: issues.length ? 'warn' : (measured.length ? 'pass' : 'skip'),
      measured: `${measured.length} clips measured · export target ${target.width}×${target.height} @ ${target.fps}fps`,
      issues,
    });
  }

  // 2. missing scenes — a scene with nothing to draw is a hole in the film
  {
    const issues = [];
    scenes.forEach((s) => {
      if (!s.videoUrl && !s.imageUrl) {
        issues.push({ where: `scene ${s.index + 1}`, detail: 'no video and no image: this scene would export as black time', fix: 'generate this shot, or attach an image' });
      }
      if (s.status === 'failed') {
        issues.push({ where: `scene ${s.index + 1}`, detail: 'the last generation for this scene failed', fix: 'generate it again' });
      }
    });
    add({ id: 'missing', label: 'Missing scenes', status: issues.length ? 'fail' : 'pass', measured: `${scenes.length} scenes checked`, issues });
  }

  // 3. black frames — sampled inside every clip, not assumed
  {
    const issues = [];
    let sampled = 0;
    for (const s of scenes) {
      if (!s.videoUrl) continue;
      try {
        const v = await loadVideoMeta(s.videoUrl);
        const dur = Number(s.duration) || v.duration || 3;
        const points = [0.1, 0.5, 0.9].map((p) => Math.min(Math.max(0.05, dur * p), Math.max(0.05, (v.duration || dur) - 0.1)));
        for (const t of points) {
          await seek(v, t);
          const l = lumaOf(v);
          sampled += 1;
          if (l.mean < 12) {
            issues.push({ where: `scene ${s.index + 1} at ${t.toFixed(2)}s`, detail: `mean luminance ${l.mean} (black is under 12)`, fix: 'replace this shot or trim the black section' });
          }
        }
      } catch (err) {
        issues.push({ where: `scene ${s.index + 1}`, detail: `could not sample frames (${err.message})`, fix: 'regenerate this shot' });
      }
    }
    add({ id: 'black', label: 'Black frames', status: issues.length ? 'fail' : (sampled ? 'pass' : 'skip'), measured: `${sampled} frames sampled across the timeline`, issues });
  }

  // 4. corrupted clips — a clip that cannot seek is a clip that will break the encoder
  {
    const issues = [];
    let ok = 0;
    for (const s of scenes) {
      if (!s.videoUrl) continue;
      try {
        const v = await loadVideoMeta(s.videoUrl);
        await seek(v, Math.max(0.05, (v.duration || 1) / 2));
        if (!v.videoWidth) throw new Error('no video track');
        ok += 1;
      } catch (err) {
        issues.push({ where: `scene ${s.index + 1}`, detail: `the file did not open or seek (${err.message})`, fix: 'replace the clip: it is damaged' });
      }
    }
    add({ id: 'corrupt', label: 'Corrupted clips', status: issues.length ? 'fail' : (ok ? 'pass' : 'skip'), measured: `${ok} clips opened and seeked`, issues });
  }

  // 5. audio clipping — every audio source is decoded and its samples counted
  {
    const issues = [];
    const measured = [];
    const sources = [];
    scenes.forEach((s) => { if (s.voiceUrl) sources.push({ where: `scene ${s.index + 1} voice`, url: s.voiceUrl }); });
    (plan.audioTracks || []).forEach((t, i) => { if (t.url) sources.push({ where: `music track ${i + 1}`, url: t.url }); });
    for (const src of sources) {
      try {
        const a = await measureAudio(src.url);
        measured.push(`${src.where}: peak ${a.peakDb} dB, RMS ${a.rmsDb} dB`);
        if (a.clippedPct > 0.05) {
          issues.push({ where: src.where, detail: `${a.clippedPct}% of samples are at the ceiling (${a.clippedSamples} samples), which is audible distortion`, fix: 'lower this track\'s volume in the mix' });
        }
      } catch (err) {
        issues.push({ where: src.where, detail: `the audio did not decode (${err.message})`, fix: 'replace this audio' });
      }
    }
    add({ id: 'clipping', label: 'Audio clipping', status: issues.length ? 'fail' : (measured.length ? 'pass' : 'skip'), measured: measured.join(' · ') || 'no audio sources', issues });
  }

  // 6. audio sync — voice length against scene length, which is what can actually be measured here
  {
    const issues = [];
    let checked = 0;
    for (const s of scenes) {
      if (!s.voiceUrl) continue;
      try {
        const a = await measureAudio(s.voiceUrl);
        const sceneDur = Number(s.duration) || 3;
        checked += 1;
        if (a.seconds > sceneDur + 0.15) {
          issues.push({
            where: `scene ${s.index + 1}`,
            detail: `the voice is ${a.seconds}s but the shot is ${sceneDur}s, so ${(a.seconds - sceneDur).toFixed(2)}s of the line is cut off`,
            fix: 'extend the shot to the length of the voice',
            action: { kind: 'extend-scene', sceneId: s.id, seconds: Math.ceil(a.seconds * 10) / 10 },
          });
        }
      } catch (err) {
        issues.push({ where: `scene ${s.index + 1}`, detail: `voice did not decode (${err.message})`, fix: 'regenerate the voiceover for this line' });
      }
    }
    add({
      id: 'sync', label: 'Audio synchronisation', status: issues.length ? 'warn' : (checked ? 'pass' : 'skip'),
      measured: checked ? `${checked} voice clips compared with their shot lengths` : 'no voice clips',
      note: 'measured as voice length against shot length; lip sync is not measurable in the browser without a face model',
      issues,
    });
  }

  // 7. subtitle accuracy — the subtitle text against the narration it belongs to
  {
    const issues = [];
    let checked = 0;
    scenes.forEach((s) => {
      if (!s.text) return;
      checked += 1;
      const sub = String(s.subtitle || '').trim();
      if (!sub) {
        issues.push({ where: `scene ${s.index + 1}`, detail: 'the scene has narration but no subtitle line, so nothing is burned on screen', fix: 'copy the narration into the subtitle', action: { kind: 'subtitle-from-text', sceneId: s.id } });
        return;
      }
      const a = sub.replace(/\s+/g, ' ').trim();
      const b = String(s.text).replace(/\s+/g, ' ').trim();
      if (a !== b) {
        const ratio = a.length / Math.max(1, b.length);
        if (ratio < 0.6 || ratio > 1.4) {
          issues.push({ where: `scene ${s.index + 1}`, detail: `the subtitle differs a lot from the narration (${a.length} vs ${b.length} characters)`, fix: 'rebuild the subtitle from the narration', action: { kind: 'subtitle-from-text', sceneId: s.id } });
        }
      }
    });
    add({ id: 'subtitles', label: 'Subtitle accuracy', status: issues.length ? 'warn' : (checked ? 'pass' : 'skip'), measured: `${checked} subtitle lines compared with their narration`, note: 'text comparison only; speech recognition is not available for free', issues });
  }

  // 8. scene continuity — a heuristic: a large jump in brightness or colour between neighbours
  {
    const issues = [];
    const profile = [];
    for (const s of scenes) {
      if (s.videoUrl) {
        try {
          const v = await loadVideoMeta(s.videoUrl);
          await seek(v, Math.max(0.05, (Number(s.duration) || 3) * 0.5));
          const l = lumaOf(v);
          profile.push({ index: s.index, mean: l.mean, hist: l.hist });
        } catch { /* already reported by the corrupt check */ }
      } else if (s.imageUrl) {
        try {
          const st = await measureStill(s.imageUrl);
          profile.push({ index: s.index, mean: st.mean, hist: null });
        } catch { /* reported above */ }
      }
    }
    for (let i = 1; i < profile.length; i += 1) {
      const a = profile[i - 1];
      const b = profile[i];
      const lumaJump = Math.abs(b.mean - a.mean);
      const histJump = a.hist && b.hist ? histogramDistance(a.hist, b.hist) : 0;
      if (lumaJump > 70 || histJump > 0.55) {
        issues.push({
          where: `between scene ${a.index + 1} and ${b.index + 1}`,
          detail: `brightness jumps ${Math.round(lumaJump)} points and colour distribution moves ${histJump}`,
          fix: 'put a transition between these two shots, or match their grade',
        });
      }
    }
    add({
      id: 'continuity', label: 'Scene continuity', status: issues.length ? 'warn' : (profile.length > 1 ? 'pass' : 'skip'),
      measured: `${profile.length} shots profiled (brightness and colour histogram)`,
      note: 'a heuristic on sampled frames, not a model judgement',
      issues,
    });
  }

  // 9. visual artifacts — frozen frames and flat frames, measured on sampled pixels
  {
    const issues = [];
    let sampled = 0;
    for (const s of scenes) {
      if (!s.videoUrl) continue;
      try {
        const v = await loadVideoMeta(s.videoUrl);
        const dur = Number(s.duration) || 3;
        const t1 = Math.min(0.15, dur * 0.1);
        const t2 = Math.min(dur * 0.85, (v.duration || dur) - 0.1);
        await seek(v, t1);
        const a = lumaOf(v);
        await seek(v, t2);
        const b = lumaOf(v);
        sampled += 1;
        const frozen = Math.abs(a.mean - b.mean) < 0.05 && Math.abs(a.sd - b.sd) < 0.05;
        if (frozen) {
          issues.push({ where: `scene ${s.index + 1}`, detail: `two frames ${(t2 - t1).toFixed(1)}s apart are identical in brightness and detail, which reads as a frozen clip`, fix: 'regenerate this shot, or add camera motion' });
        }
        if (b.sd < 3) {
          issues.push({ where: `scene ${s.index + 1}`, detail: `the frame has almost no detail variation (spread ${b.sd}), which looks like a flat or broken frame`, fix: 'check this clip in the preview' });
        }
      } catch { /* reported by the corrupt check */ }
    }
    add({ id: 'artifacts', label: 'Visual artifacts', status: issues.length ? 'warn' : (sampled ? 'pass' : 'skip'), measured: `${sampled} clips sampled for frozen or flat frames`, note: 'heuristic on sampled pixels; a compression-artifact model is not available for free', issues });
  }

  const summary = { pass: 0, warn: 0, fail: 0, skip: 0 };
  checks.forEach((c) => { summary[c.status] += 1; });
  return { checks, summary, measuredAt: new Date().toISOString(), target };
}
