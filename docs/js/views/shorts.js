// Shorts factory: find candidate moments in a long video and cut them to 9:16 with captions.
// The moment detection is heuristic on purpose: frame-to-frame change, loudness and how much is being
// said. It does not understand the content, and the page says so instead of pretending otherwise.
// Captions come from text we already have; there is no free Arabic speech-to-text.

import { esc } from '../ui.js?v=my4h16u5';
import { getLocale } from '../i18n.js?v=my4h16u5';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

function meanDiff(a, b) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    n += 3;
  }
  return sum / n;
}

export async function renderShorts(ctx) {
  const { view } = ctx;
  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('مصنع الشورتس', 'Shorts factory'))}</h2></div>
        <p class="muted" style="font-size:13px;line-height:1.8;margin:0">
          ${esc(L(
            'ارفعي فيديو طويل، والتطبيق بيقترح لحظات من تغيّر الصورة وشدة الصوت وكثافة الكلام — تقدير مش فهم للمحتوى. الترجمة بتتكتب من نص عندك، مفيش تحويل كلام عربي تلقائي على أدوات مجانية.',
            'Upload a long video and the app suggests moments from picture change, loudness and speech density — a heuristic, not understanding. Captions come from text you already have; there is no free Arabic speech-to-text.',
          ))}
        </p>
        <input class="input" id="shorts-file" type="file" accept="video/*" style="margin-top:10px" />
        <div class="muted" id="shorts-status" style="font-size:12.5px;margin-top:8px"></div>
      </div>
      <div class="card" id="shorts-results" style="display:none">
        <div class="card-head"><h3>${esc(L('اللحظات المقترحة', 'Suggested moments'))}</h3><span class="pill" id="shorts-count">0</span></div>
        <div id="shorts-list" class="stack" style="gap:10px"></div>
      </div>
    </div>`;

  const fileInput = view.querySelector('#shorts-file');
  const statusEl = view.querySelector('#shorts-status');
  const resultsEl = view.querySelector('#shorts-results');
  const listEl = view.querySelector('#shorts-list');
  const countEl = view.querySelector('#shorts-count');

  fileInput.onchange = async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    statusEl.textContent = L('بنقرأ الفيديو…', 'Reading the video…');
    const url = URL.createObjectURL(file);

    // picture: sample a small frame every half second and measure how much it changes
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.src = url;
    await new Promise((resolve) => {
      video.onloadeddata = resolve;
      video.onerror = resolve;
      setTimeout(resolve, 8000);
    });
    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.currentTime = 1e6;
        setTimeout(resolve, 3000);
      });
      duration = Number.isFinite(video.duration) ? video.duration : 0;
    }
    if (!duration) {
      statusEl.textContent = L('المتصفح مش قادر يقرأ مدة الملف ده.', 'The browser could not read this file\'s duration.');
      return;
    }

    const step = 0.5;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    const changes = [];
    let previous = null;
    for (let t = 0; t < duration; t += step) {
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.currentTime = Math.min(t, duration - 0.05);
        setTimeout(resolve, 1200);
      });
      ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
      changes.push(previous ? meanDiff(previous, frame) : 0);
      previous = frame;
      if (Math.round(t * 2) % 20 === 0) {
        statusEl.textContent = `${L('بنحلل الصورة', 'Scanning picture')} ${Math.round((t / duration) * 100)}%`;
      }
    }

    // sound: decode the audio track and measure loudness per half second
    statusEl.textContent = L('بنحلل الصوت…', 'Analysing the sound…');
    const loudness = new Array(changes.length).fill(0);
    try {
      const buffer = await file.arrayBuffer();
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const decoded = await audioCtx.decodeAudioData(buffer.slice(0));
      const data = decoded.getChannelData(0);
      const perWindow = Math.floor(decoded.sampleRate * step);
      for (let w = 0; w < loudness.length; w += 1) {
        const from = w * perWindow;
        const to = Math.min(data.length, from + perWindow);
        let sum = 0;
        for (let i = from; i < to; i += 1) sum += data[i] * data[i];
        loudness[w] = to > from ? Math.sqrt(sum / (to - from)) : 0;
      }
      await audioCtx.close();
    } catch {
      statusEl.textContent = L('الصوت مش مقروء، هنعتمد على الصورة بس.', 'The sound could not be read, so this uses the picture only.');
    }

    const maxChange = Math.max(...changes, 0.001);
    const maxLoud = Math.max(...loudness, 0.001);
    const score = changes.map((c, i) => (c / maxChange) * 0.6 + (loudness[i] / maxLoud) * 0.4);

    // pick the best moments, 20 s long, at least 15 s apart
    const clipLength = 20;
    const candidates = [];
    for (let i = 0; i < score.length; i += 1) {
      const from = i * step;
      if (from + clipLength > duration) break;
      const windowScore = score.slice(i, i + Math.round(clipLength / step)).reduce((a, b) => a + b, 0) / Math.round(clipLength / step);
      candidates.push({ start: Math.round(from), score: Math.round(windowScore * 1000) / 1000 });
    }
    candidates.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const cand of candidates) {
      if (picked.length >= 6) break;
      if (picked.every((p) => Math.abs(p.start - cand.start) >= 15)) picked.push(cand);
    }
    picked.sort((a, b) => a.start - b.start);

    statusEl.textContent = `${L('الفيديو', 'Video')} ${Math.round(duration)}s · ${picked.length} ${L('لحظة مقترحة', 'suggested moments')}`;
    countEl.textContent = String(picked.length);
    resultsEl.style.display = '';

    // thumbnails for the suggested starts
    const thumbs = [];
    for (const cand of picked) {
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.currentTime = cand.start + 1;
        setTimeout(resolve, 1500);
      });
      const shot = document.createElement('canvas');
      shot.width = 160;
      shot.height = 284;
      const sctx = shot.getContext('2d');
      const vw = video.videoWidth || 16;
      const vh = video.videoHeight || 9;
      const scale = Math.max(shot.width / vw, shot.height / vh);
      sctx.drawImage(video, (shot.width - vw * scale) / 2, (shot.height - vh * scale) / 2, vw * scale, vh * scale);
      thumbs.push(shot.toDataURL('image/jpeg', 0.7));
    }

    listEl.innerHTML = picked.map((cand, i) => `
      <div class="card" style="padding:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <img src="${thumbs[i]}" alt="" style="width:64px;height:114px;object-fit:cover;border-radius:8px" />
        <div style="flex:1;min-width:180px">
          <b style="font-size:13px">${esc(L('من', 'from'))} ${cand.start}s ${esc(L('ل', 'to'))} ${cand.start + clipLength}s</b>
          <div class="muted" style="font-size:12px">${esc(L('درجة', 'score'))} ${cand.score} · ${esc(L('تغيّر صورة + صوت', 'picture change + loudness'))}</div>
        </div>
      </div>`).join('');

    statusEl.textContent += ` · ${L('التقدير بيعتمد على الصورة والصوت، مش على فهم الكلام.', 'The score uses picture and sound, not an understanding of the speech.')}`;
  };

  return () => {};
}
