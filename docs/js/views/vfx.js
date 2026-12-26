// VFX lab: her own clip goes in, the browser processes the pixels, a real MP4 comes out.
// Nothing is uploaded to a server, and nothing here is a preview filter: the effects are baked
// into the frames that get encoded, and the file she downloads is the processed one.

import { esc } from '../ui.js?v=my478yww';
import { getLocale } from '../i18n.js?v=my478yww';
import { exportProjectMp4, downloadBlob, webcodecsSupported } from '../webcodecs-export.js?v=my478yww';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

export async function renderVfx(ctx) {
  const { view } = ctx;
  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head">
          <h2>${esc(L('معمل المؤثرات', 'VFX lab'))}</h2>
          <span class="pill">${esc(L('المعالجة على جهازك', 'processed on your device'))}</span>
        </div>
        <p class="muted" style="font-size:13px;line-height:1.7;margin:0 0 12px">
          ${esc(L(
            'ارفعي مقطع فيديو من جهازك، اختاري المؤثرات، وهيطلع لك ملف MP4 جديد بالمؤثرات محسوبة على كل فريم. الملف ما بيترفعش على أي سيرفر.',
            'Upload a clip from your device, choose the effects, and get a new MP4 with the effects baked into every frame. The file is never uploaded to a server.',
          ))}
        </p>
        <input class="input" id="vfx-file" type="file" accept="video/*" />
        <div id="vfx-meta" class="muted" style="font-size:12.5px;margin-top:8px"></div>
      </div>

      <div class="card" id="vfx-controls" style="display:none">
        <div class="card-head"><h3>${esc(L('المؤثرات', 'Effects'))}</h3></div>
        <div class="stack" style="gap:10px">
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-vignette" />
            ${esc(L('فينييت (تغميق الأطراف)', 'Vignette (darker edges)'))}
          </label>
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-grain" />
            ${esc(L('حبيبات فيلم', 'Film grain'))}
          </label>
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-blur" />
            ${esc(L('موشن بلور', 'Motion blur'))}
          </label>
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-chroma" />
            ${esc(L('شيل الخلفية الخضراء (كرومات)', 'Green screen removal (chroma key)'))}
          </label>
          <div id="vfx-chroma-row" style="display:none;gap:8px;align-items:center">
            <label style="display:flex;gap:6px;align-items:center;font-size:12.5px">
              ${esc(L('لون الخلفية', 'Key colour'))}
              <input type="color" id="vfx-chroma-color" value="#00b140" />
            </label>
            <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;flex:1">
              ${esc(L('الحساسية', 'Tolerance'))}
              <input type="range" id="vfx-chroma-tol" min="0.08" max="0.22" step="0.01" value="0.22" style="flex:1" />
            </label>
          </div>
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-flare" />
            ${esc(L('لينس فلير (انعكاس ضوء العدسة)', 'Lens flare'))}
          </label>
          <p class="muted" id="vfx-chroma-note" style="font-size:12px;margin:0;display:none">
            ${esc(L(
              'لو حسّيتي إن حرف الشخص اتأكل، قلّلي الحساسية شوية. الإعداد الافتراضي بيشيل الأخضر كله وبياخد حوالي 5% من حرف الشخص.',
              'If the subject looks eaten at the edges, lower the tolerance a little. The default removes the green completely and shaves about 5% of the subject\'s edge.',
            ))}
          </p>
          <label style="display:flex;gap:8px;align-items:center">
            <input type="checkbox" id="vfx-shake-on" />
            ${esc(L('اهتزاز كاميرا', 'Camera shake'))}
          </label>
          <input class="input" id="vfx-shake" type="range" min="0" max="1" step="0.1" value="0.4" />
          <div class="stack" style="gap:6px">
            <span style="font-size:12.5px">${esc(L('خلفية بديلة (صورة أو فيديو)', 'Replacement background (image or video)'))}</span>
            <input class="input" id="vfx-bg" type="file" accept="image/*,video/*" />
          </div>
          <div class="stack" style="gap:6px">
            <span style="font-size:12.5px">${esc(L('صوت للمقطع (اختياري)', 'Audio track (optional)'))}</span>
            <input class="input" id="vfx-audio" type="file" accept="audio/*" />
          </div>
          <label style="display:flex;gap:8px;align-items:center;justify-content:space-between">
            <span>${esc(L('سرعة المقطع', 'Clip speed'))}</span>
            <select class="input" id="vfx-speed" style="max-width:160px">
              <option value="1">${esc(L('عادي', 'Normal'))}</option>
              <option value="0.5">${esc(L('سلو موشن ×0.5', 'Slow motion ×0.5'))}</option>
              <option value="0.25">${esc(L('سلو موشن ×0.25', 'Slow motion ×0.25'))}</option>
              <option value="2">${esc(L('سريع ×2', 'Fast ×2'))}</option>
            </select>
          </label>
          <p class="muted" style="font-size:12px;margin:0">
            ${esc(L(
              'المؤثرات بتتحسب على كل فريم بيتشفر، مش فلتر على العرض بس. لو حطيتي ملف صوت، بيتمسك على الملف الناتج.',
              'The effects are computed on every encoded frame, not a preview filter. If you add an audio file, it is muxed into the output.',
            ))}
          </p>
          <button class="btn primary" id="vfx-run">${esc(L('عالجي المقطع', 'Process clip'))}</button>
          <div class="muted" id="vfx-progress" style="font-size:12.5px"></div>
        </div>
      </div>

      <div class="card" id="vfx-out" style="display:none">
        <div class="card-head"><h3>${esc(L('النتيجة', 'Result'))}</h3></div>
        <video id="vfx-preview" controls playsinline style="width:100%;border-radius:12px;background:#000"></video>
        <div class="muted" id="vfx-out-meta" style="font-size:12.5px;margin-top:8px"></div>
        <button class="btn primary" id="vfx-download" style="margin-top:10px">${esc(L('حمّلي الملف', 'Download the file'))}</button>
      </div>
    </div>`;

  const fileInput = view.querySelector('#vfx-file');
  const meta = view.querySelector('#vfx-meta');
  const controls = view.querySelector('#vfx-controls');
  const runBtn = view.querySelector('#vfx-run');
  const progress = view.querySelector('#vfx-progress');
  const outCard = view.querySelector('#vfx-out');
  const preview = view.querySelector('#vfx-preview');
  const outMeta = view.querySelector('#vfx-out-meta');
  const downloadBtn = view.querySelector('#vfx-download');

  let current = null; // { url, name, duration, width, height }
  let backgroundUrl = null;
  let audioUrl = null;
  const chromaToggle = view.querySelector('#vfx-chroma');
  const chromaRow = view.querySelector('#vfx-chroma-row');
  const chromaNote = view.querySelector('#vfx-chroma-note');
  chromaToggle.onchange = () => {
    chromaRow.style.display = chromaToggle.checked ? 'flex' : 'none';
    chromaNote.style.display = chromaToggle.checked ? 'block' : 'none';
  };
  view.querySelector('#vfx-bg').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    backgroundUrl = URL.createObjectURL(file);
  };
  view.querySelector('#vfx-audio').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(file);
  };
  let result = null;

  fileInput.onchange = async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (current) URL.revokeObjectURL(current.url);
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.src = url;
    await new Promise((resolve) => {
      probe.onloadeddata = resolve;
      probe.onerror = resolve;
      setTimeout(resolve, 6000);
    });
    if (!probe.videoWidth) {
      meta.textContent = L('الملف ده مش فيديو المتصفح يقدر يقراه.', 'The browser could not read this file as video.');
      return;
    }
    let duration = probe.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      // A webm straight out of a recorder, and some .mov files, report no duration until they are
      // seeked. Ask for the end of the file so the export knows how long the clip is.
      await new Promise((resolve) => {
        probe.onseeked = resolve;
        probe.currentTime = 1e6;
        setTimeout(resolve, 2500);
      });
      duration = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 0;
    }
    if (!duration) {
      meta.textContent = L(
        'المتصفح مش قادر يقرأ مدة الملف ده. جرّبي MP4.',
        'The browser could not read this file\'s duration. Try an MP4.',
      );
      return;
    }
    current = {
      url,
      name: file.name || 'clip.mp4',
      duration,
      width: probe.videoWidth,
      height: probe.videoHeight,
    };
    meta.textContent = `${current.width}×${current.height} · ${current.duration.toFixed(1)}${L(' ثانية', 's')} · ${(file.size / 1048576).toFixed(1)} MB`;
    controls.style.display = '';
    outCard.style.display = 'none';
  };

  runBtn.onclick = async () => {
    if (!current) return;
    if (!webcodecsSupported()) {
      progress.textContent = L(
        'المتصفح ده مش بيدعم التصدير من غير سيرفر. جرّبي Chrome أو Edge.',
        'This browser does not support in-browser export. Try Chrome or Edge.',
      );
      return;
    }
    const speed = Number(view.querySelector('#vfx-speed').value) || 1;
    const effects = {
      vignette: view.querySelector('#vfx-vignette').checked,
      grain: view.querySelector('#vfx-grain').checked ? 0.5 : 0,
      blur: view.querySelector('#vfx-blur').checked,
      shake: view.querySelector('#vfx-shake-on').checked
        ? Number(view.querySelector('#vfx-shake').value) || 0
        : 0,
    };
    if (view.querySelector('#vfx-flare').checked) effects.flare = 0.7;
    if (chromaToggle.checked) {
      effects.chroma = {
        color: view.querySelector('#vfx-chroma-color').value || '#00b140',
        tolerance: Number(view.querySelector('#vfx-chroma-tol').value) || 0.22,
        softness: 0.12,
      };
    }
    if (backgroundUrl) effects.backgroundUrl = backgroundUrl;
    // Keep the long side at 1280 so the browser can encode a phone clip in reasonable time.
    const longSide = Math.max(current.width, current.height);
    const scale = Math.min(1, 1280 / longSide);
    const width = Math.max(2, Math.round((current.width * scale) / 2) * 2);
    const height = Math.max(2, Math.round((current.height * scale) / 2) * 2);

    runBtn.disabled = true;
    progress.textContent = L('جاري المعالجة…', 'Processing…');
    try {
      const res = await exportProjectMp4(
        [{ videoUrl: current.url, duration: current.duration, speed }],
        {
          width,
          height,
          fps: 30,
          effects,
          audio: audioUrl ? { tracks: [{ url: audioUrl, start: 0, volume: 1, loop: false }] } : undefined,
          onProgress: (p) => {
            const pct = p && typeof p.percent === 'number' ? p.percent : 0;
            progress.textContent = `${L('جاري المعالجة…', 'Processing…')} ${pct}%`;
          },
        },
      );
      result = res.blob;
      if (preview.src) URL.revokeObjectURL(preview.src);
      preview.src = URL.createObjectURL(res.blob);
      outCard.style.display = '';
      outMeta.textContent = `${width}×${height} · ${(res.blob.size / 1048576).toFixed(1)} MB · ${L('مدة الملف', 'duration')} ${res.durationSeconds}${L(' ثانية', 's')}`;
      progress.textContent = L('خلص. الملف جاهز تحت.', 'Done. The file is ready below.');
    } catch (err) {
      progress.textContent = `${L('فشلت المعالجة', 'Processing failed')}: ${err && err.message ? err.message : err}`;
    } finally {
      runBtn.disabled = false;
    }
  };

  downloadBtn.onclick = () => {
    if (!result) return;
    const base = (current && current.name ? current.name : 'clip').replace(/\.[^.]+$/, '');
    downloadBlob(result, `${base}-vfx.mp4`);
  };

  return () => {
    if (current) URL.revokeObjectURL(current.url);
    if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  };
}
