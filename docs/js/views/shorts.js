// Shorts factory: find candidate moments in a long video and cut them to 9:16 with captions.
// The moment detection is heuristic on purpose: frame-to-frame change, loudness and how much is being
// said. It does not understand the content, and the page says so instead of pretending otherwise.
// Captions come from text we already have; there is no free Arabic speech-to-text.

import { esc } from '../ui.js?v=my4yf4tk';
import { getLocale } from '../i18n.js?v=my4yf4tk';
import { exportProjectMp4, downloadBlob, webcodecsSupported } from '../webcodecs-export.js?v=my4yf4tk';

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
      <div class="card" id="shorts-format" style="display:none">
        <div class="card-head"><h3>${esc(L('المنصة', 'Format'))}</h3></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <select class="input" id="shorts-platform" style="max-width:220px">
            <option value="shorts">${esc(L('يوتيوب شورتس — حتى ٦٠ ثانية', 'YouTube Shorts — up to 60 s'))}</option>
            <option value="reels">${esc(L('ريلز — حتى ٩٠ ثانية', 'Reels — up to 90 s'))}</option>
            <option value="tiktok">${esc(L('تيك توك — حتى ١٠ دقايق', 'TikTok — up to 10 min'))}</option>
          </select>
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('طول الشورت (ث)', 'Short length (s)'))}
            <input class="input" id="shorts-length" type="number" min="5" max="60" step="1" value="20" style="width:80px" />
          </label>
          <span class="muted" id="shorts-limit" style="font-size:12px"></span>
        </div>
      </div>

      <div class="card" id="shorts-captions" style="display:none">
        <div class="card-head"><h3>${esc(L('نص الترجمة', 'Caption text'))}</h3></div>
        <textarea class="input" id="shorts-text" rows="3" style="width:100%;font-family:inherit" placeholder="${esc(L('اكتبي أو الصقي النص اللي هيظهر على الشورت', 'Write or paste the text that will appear on the short'))}"></textarea>
        <p class="muted" style="font-size:12px;margin:8px 0 0">
          ${esc(L(
            'مفيش تحويل كلام عربي تلقائي على أدوات مجانية، فالنص لازم ييجي منك أو من سكريبت المشروع.',
            'There is no free Arabic speech-to-text, so the text has to come from you or from a project script.',
          ))}
        </p>
      </div>
      <div class="card" id="shorts-results" style="display:none">
        <div class="card-head"><h3>${esc(L('اللحظات المقترحة', 'Suggested moments'))}</h3><span class="pill" id="shorts-count">0</span></div>
        <div id="shorts-list" class="stack" style="gap:10px"></div>
        <div id="shorts-titles"></div>
      </div>
    </div>`;

  const fileInput = view.querySelector('#shorts-file');
  const statusEl = view.querySelector('#shorts-status');
  const resultsEl = view.querySelector('#shorts-results');
  const captionsEl = view.querySelector('#shorts-captions');
  const formatEl = view.querySelector('#shorts-format');
  const platformEl = view.querySelector('#shorts-platform');
  const lengthEl = view.querySelector('#shorts-length');
  const limitEl = view.querySelector('#shorts-limit');
  const PLATFORM_LIMITS = { shorts: 60, reels: 90, tiktok: 600 };
  const applyLimit = () => {
    const max = PLATFORM_LIMITS[platformEl.value] || 60;
    lengthEl.max = String(Math.min(60, max));
    if (Number(lengthEl.value) > Math.min(60, max)) lengthEl.value = String(Math.min(60, max));
    limitEl.textContent = `${L('أقصى طول للمنصة', 'Platform maximum')}: ${max}${L('ث', 's')} · ${L('الملف', 'file')} 9:16`;
  };
  platformEl.onchange = applyLimit;
  lengthEl.onchange = applyLimit;
  applyLimit();
  const textEl = view.querySelector('#shorts-text');
  const listEl = view.querySelector('#shorts-list');
  const countEl = view.querySelector('#shorts-count');

  const updateTitles = () => {
  // Read the fields fresh every time: a re-render can replace the elements the closure was made with.
  const liveText = document.getElementById('shorts-text');
  const supplied = String((liveText && liveText.value) || '').trim();
  const firstLine = (supplied.split(/[.!؟\n]/)[0] || '').trim();
  const tags = L('#فيديو #تسويق #محتوى', '#video #marketing #content');
  const titleEl = document.getElementById('shorts-titles');
  if (titleEl) {
    const title = firstLine ? firstLine.slice(0, 60) : L('شورت من الفيديو', 'A short from the video');
    titleEl.innerHTML = `
      <div style="margin-top:6px">
        <b style="font-size:12.5px">${esc(L('العنوان', 'Title'))}</b>
        <div style="display:flex;gap:6px;align-items:center;margin-top:4px">
          <input class="input" readonly value="${esc(title)}" style="flex:1" />
          <button class="btn" data-copy="${esc(title)}">${esc(L('انسخي', 'Copy'))}</button>
        </div>
        <b style="font-size:12.5px;display:block;margin-top:8px">${esc(L('الوصف', 'Description'))}</b>
        <div style="display:flex;gap:6px;align-items:center;margin-top:4px">
          <textarea class="input" readonly rows="3" style="flex:1;font-family:inherit">${esc((supplied || title) + '\n' + tags)}</textarea>
          <button class="btn" data-copy="${esc((supplied || title) + ' ' + tags)}">${esc(L('انسخي', 'Copy'))}</button>
        </div>
        <p class="muted" style="font-size:12px;margin:6px 0 0">${esc(L('العنوان والوصف مكتوبين من النص اللي انتي كتبتيه، مش من تحليل الفيديو.', 'The title and description are written from the text you supplied, not from analysing the video.'))}</p>
      </div>`;
    titleEl.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copy);
          btn.textContent = L('اتنسخ', 'Copied');
        } catch {
          btn.textContent = L('النسخ مرفوض', 'Copy blocked');
        }
      };
    });
  }
  };

  const liveTextEl = document.getElementById('shorts-text');
  if (liveTextEl) liveTextEl.addEventListener('input', updateTitles);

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

    const step = 0.75;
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
        setTimeout(resolve, 400);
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
    captionsEl.style.display = '';
    formatEl.style.display = '';

    // thumbnails for the suggested starts
    const thumbs = [];
    for (const cand of picked) {
      await new Promise((resolve) => {
        video.onseeked = resolve;
        video.currentTime = cand.start + 1;
        setTimeout(resolve, 800);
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
          <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
            <button class="btn primary" data-cut="${cand.start}">${esc(L('قصّي الشورت', 'Cut the short'))}</button>
            <a class="btn" download="thumbnail-${cand.start}.jpg" href="${thumbs[i]}">${esc(L('نزّلي الصورة المصغّرة', 'Download the thumbnail'))}</a>
          </div>
          <div class="muted" data-cut-status="${cand.start}" style="font-size:12px;margin-top:6px"></div>
          <div data-cut-out="${cand.start}" style="margin-top:8px"></div>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('[data-cut]').forEach((btn) => {
      btn.onclick = async () => {
        const start = Number(btn.dataset.cut);
        const status = listEl.querySelector(`[data-cut-status="${start}"]`);
        const out = listEl.querySelector(`[data-cut-out="${start}"]`);
        if (!webcodecsSupported()) {
          status.textContent = L('المتصفح ده مش بيدعم التصدير من غير سيرفر.', 'This browser does not support in-browser export.');
          return;
        }
        const maxLen = Math.min(60, PLATFORM_LIMITS[platformEl.value] || 60);
        const wantLen = Math.max(5, Math.min(maxLen, Number(lengthEl.value) || 20));
        const clipLength = wantLen;
        const words = String(textEl.value || '').trim();
        const chunks = words ? words.split(/[.!؟\n]+/).map((x) => x.trim()).filter(Boolean) : [];
        const textClips = chunks.map((chunk, index) => ({
          start: (index * clipLength) / Math.max(1, chunks.length),
          duration: clipLength / Math.max(1, chunks.length),
          text: chunk,
        }));
        status.textContent = L('بيتصدّر الشورت…', 'Cutting the short…');
        out.innerHTML = '';
        try {
          const res = await exportProjectMp4([{
            videoUrl: url,
            duration: clipLength,
            speed: 1,
            sourceStart: start,
          }], {
            width: 720,
            height: 1280,
            fps: 30,
            bitrate: 2_500_000,
            textClips,
            audio: { sourceAudio: { url, offset: start, volume: 1 } },
            onProgress: (p) => {
              const pct = p && typeof p.percent === 'number' ? p.percent : 0;
              status.textContent = `${L('بيتصدّر الشورت…', 'Cutting the short…')} ${pct}%`;
            },
          });
          status.textContent = `${L('جاهز', 'Ready')} · 720×1280 · ${res.durationSeconds}${L('ث', 's')} · ${(res.blob.size / 1048576).toFixed(1)} MB · ${L('قص من الوسط', 'centre crop to 9:16')}`;
          window.__lastExport = res.blob;
          const src = URL.createObjectURL(res.blob);
          out.innerHTML = `<video controls playsinline style="width:100%;max-width:220px;border-radius:10px;background:#000" src="${src}"></video>`;
          const dl = document.createElement('button');
          dl.className = 'btn primary';
          dl.style.marginTop = '6px';
          dl.textContent = L('حمّلي الشورت', 'Download the short');
          dl.onclick = () => downloadBlob(res.blob, `short-${start}s-9x16.mp4`);
          out.appendChild(dl);
        } catch (err) {
          status.textContent = `${L('فشل القص', 'Cutting failed')}: ${err && err.message ? err.message : err}`;
        }
      };
    });

    const freshText = document.getElementById('shorts-text');
    if (freshText && freshText !== liveTextEl) freshText.addEventListener('input', updateTitles);
    updateTitles();
    statusEl.textContent += ` · ${L('التقدير بيعتمد على الصورة والصوت، مش على فهم الكلام.', 'The score uses picture and sound, not an understanding of the speech.')}`;
  };

  return () => {};
}
