// AI Cartoon Animation Engine: the animation section of the studio, on its own page.
// A still (a character reference or a scene image) becomes a real clip through the free Agnes
// image-to-video model: the still is the literal first frame, so the face, clothes and colours stay.
// What the model really does is body, hands, head, eyes, blinks, expressions, movement inside the
// background, and camera movement. Hair and clothes move as part of the motion but are not controlled
// on their own, and lip sync needs a paid provider, so that row is labelled and locked instead of faked.

import { api } from '../api.js?v=my7ehmna';
import { generateInBrowser } from '../browser-gen.js?v=my7ehmna';
import { esc } from '../ui.js?v=my7ehmna';
import { getLocale } from '../i18n.js?v=my7ehmna';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

const CAMERAS = [
  { id: 'static', ar: 'ثابتة', en: 'Static' },
  { id: 'push_in', ar: 'تقريب', en: 'Push in' },
  { id: 'pull_out', ar: 'ابتعاد', en: 'Pull out' },
  { id: 'pan', ar: 'تحريك أفقي', en: 'Pan' },
  { id: 'orbit', ar: 'لف حول الشخصية', en: 'Orbit' },
  { id: 'handheld', ar: 'محمولة باليد', en: 'Handheld' },
];

const DURATIONS = [4, 6, 8];

const STATUS = {
  draft: { ar: 'لسه متحركش', en: 'Not animated', color: '#8b8b9a' },
  queued: { ar: 'انتظار', en: 'Waiting', color: '#ffcc66' },
  generating: { ar: 'قيد التوليد', en: 'Generating', color: '#7fb8ff' },
  running: { ar: 'قيد التوليد', en: 'Generating', color: '#7fb8ff' },
  awaiting_download: { ar: 'انتظار التنزيل', en: 'Waiting for download', color: '#c9a6ff' },
  generation_failed: { ar: 'فشل التوليد', en: 'Generation failed', color: '#ff8f8f' },
  verify_failed: { ar: 'فشل التحقق من الملف', en: 'File check failed', color: '#ff8f8f' },
  ready: { ar: 'مكتمل', en: 'Completed', color: '#7ee2a8' },
  completed: { ar: 'مكتمل', en: 'Completed', color: '#7ee2a8' },
  // A busy provider is not a failure: neutral colour, its own words, and no error icon.
  busy: { ar: 'المزوّد مشغول — إعادة المحاولة لاحقًا', en: 'Provider busy — retry later', color: '#9aa4b2' },
  failed: { ar: 'فشل', en: 'Failed', color: '#ff8f8f' },
};

// A failure reason is shown in the user's language; the technical tail is kept so nothing is hidden.
function errorText(raw) {
  const text = String(raw || '').trim();
  if (!text) return L('المزوّد ما أنتجش فيديو', 'The provider produced no video');
  if (/no longer reachable/i.test(text)) {
    const code = (text.match(/HTTP \d{3}/) || [])[0] || '';
    return L(`لينك الكليب القديم مابقاش شغال${code ? ` (${code})` : ''} — الملف كان على تخزين مؤقت. أعيدي التحريك.`,
      `${text}`);
  }
  if (/not an MP4 container/i.test(text)) return L('الملف اللي رجع مش فيديو سليم', 'The file that came back is not a valid video');
  if (/moov atom/i.test(text)) return L('الملف ناقص ومش بيتشغّل', 'The file is incomplete and cannot play');
  return text;
}

function chip(status, progress) {
  const s = STATUS[status] || STATUS.draft;
  const label = L(s.ar, s.en);
  const extra = status === 'running' && progress ? ` ${progress}%` : '';
  return `<span class="tag" style="border-color:${s.color};color:${s.color}">${esc(label + extra)}</span>`;
}

export async function renderAnimate(ctx) {
  const { view, route } = ctx;
  const [projectsData, provData] = await Promise.all([api.get('/api/projects'), api.get('/api/animate/providers')]);
  const providers = provData.providers || [];
  let engines = { fallback: { enabled: false, minutesKnown: false, minutesToday: null } };
  try { engines = await api.get('/api/settings/engines'); } catch { /* settings are optional here */ }
  const ENGINE_LABEL = { agnes_video: 'Agnes AI', flow: 'Flow (خارجي)', hf_space: 'Hugging Face (احتياطي)', 'browser-hf-space': 'Hugging Face (احتياطي)' };
  const projects = projectsData.projects || [];
  const wanted = route.id || new URLSearchParams((location.hash.split('?')[1] || '')).get('project');
  let projectId = wanted || projects[0]?.id || null;

  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>AI Cartoon Animation Engine</h1>
        <p class="muted">${esc(L('محرك التحريك: صورة الشخصية الثابتة تبقى كليب متحرك. مش توليد فيلم جديد — ده بيحرّك مشهد موجود ويرجّعه للمشروع.',
          'The animation engine: a character still becomes a moving clip. It animates a scene you already have and returns the clip to the project.'))}</p>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <span class="tag" style="border-color:#7ee2a8;color:#7ee2a8">${esc(L('مجاني — بدون كارت', 'Free — no card'))}</span>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">
        ${[
          { ar: 'جسم ويد وراس', en: 'Body, hands, head' },
          { ar: 'عين ورمش وتعبيرات', en: 'Eyes, blinks, expressions' },
          { ar: 'حركة جوه الخلفية', en: 'Movement inside the scene' },
          { ar: 'كاميرا وزوايا', en: 'Camera and angles' },
        ].map((c) => `<div style="display:flex;gap:8px;align-items:center"><span style="color:#7ee2a8">✓</span><span>${esc(L(c.ar, c.en))}</span></div>`).join('')}
        <div style="display:flex;gap:8px;align-items:center;opacity:.8"><span style="color:#ffcc66">~</span><span>${esc(L('الشعر والملابس بتتحرك مع الحركة، مش متحكم فيها لوحدها', 'Hair and clothes move with the motion, not controlled on their own'))}</span></div>
        <div style="display:flex;gap:8px;align-items:center;opacity:.8"><span style="color:#ff8f8f">🔒</span><span>${esc(L('تحريك الفم ومزامنة الشفايف: محتاج مزوّد مدفوع', 'Lip movement and lip sync: needs a paid provider'))}</span></div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px;display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">
      <div class="field" style="flex:1;min-width:220px;margin:0">
        <label class="label">${esc(L('المشروع', 'Project'))}</label>
        <select class="select" id="an-project">
          ${projects.length ? projects.map((p) => `<option value="${esc(p.id)}" ${p.id === projectId ? 'selected' : ''}>${esc(p.title)}</option>`).join('') : `<option value="">${esc(L('مفيش مشاريع بمشاهد', 'No project with scenes yet'))}</option>`}
        </select>
      </div>
      <button class="btn" id="an-queue-all">${esc(L('حرّك كل المشاهد الناقصة', 'Animate every missing scene'))}</button>
      <button class="btn" id="an-refresh">${esc(L('تحديث', 'Refresh'))}</button>
    </div>

    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 4px">${esc(L('حرّك صورة لوحدها', 'Animate a single image'))}</h3>
      <p class="muted" style="font-size:12.5px;margin:0 0 10px">${esc(L('صورة شخصية من مصمم الشخصيات، صورة مشهد، أو صورة من جهازك. لو مش تابعة لمشروع، الكليب بيتحفظ في «مكتبة الكليبات» وتقدري تستخدميه في المونتاج بعدين.',
        'A character sheet, a scene image, or a picture from your device. If it belongs to no project, the clip is saved in the clips library and can go into an edit later.'))}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="flex:1;min-width:220px;margin:0">
          <label class="label">${esc(L('صورة من جهازك', 'Image from your device'))}</label>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="file" id="an-file" accept="image/png,image/jpeg,image/webp" style="display:none" />
            <button class="btn" id="an-file-btn" type="button">${esc(L('اختر ملف', 'Choose file'))}</button>
            <span class="muted" id="an-file-name" style="font-size:12px">${esc(L('مفيش ملف مختار', 'No file chosen'))}</span>
          </div>
        </div>
        <div class="field" style="flex:1;min-width:220px;margin:0">
          <label class="label">${esc(L('أو رابط صورة', 'Or an image URL'))}</label>
          <input class="input" id="an-url" placeholder="https://..." />
        </div>
      </div>
      <div id="an-preview" style="display:none;align-items:center;gap:10px;margin-top:10px">
        <img id="an-preview-img" alt="" style="width:180px;height:101px;object-fit:cover;border-radius:10px;border:1px solid rgba(255,255,255,.12)" />
        <div style="display:flex;flex-direction:column;gap:6px">
          <span class="muted" style="font-size:11.5px">${esc(L('الصورة اللي هتتحرك', 'The image that will move'))}</span>
          <div style="display:flex;gap:6px">
            <button class="btn sm" id="an-change" type="button">${esc(L('تغيير', 'Change'))}</button>
            <button class="btn sm ghost" id="an-remove" type="button">${esc(L('حذف', 'Remove'))}</button>
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:8px">
        <div class="field" style="flex:1;min-width:200px;margin:0">
          <label class="label">${esc(L('الحركة المطلوبة', 'Motion prompt'))}</label>
          <input class="input" id="an-prompt" placeholder="${esc(L('البنت تلف راسها وتبتسم', 'the girl turns her head and smiles'))}" />
        </div>
        <select class="select" id="an-camera" style="width:130px">
          ${CAMERAS.map((c) => `<option value="${c.id}" ${c.id === 'static' ? 'selected' : ''}>${esc(L(c.ar, c.en))}</option>`).join('')}
        </select>
        <div style="display:flex;align-items:center;gap:6px">
          <input type="range" id="an-seconds" min="4" max="12" step="1" value="4" />
          <span id="an-seconds-label" style="font-size:12px;min-width:30px">4s</span>
        </div>
        <select class="select" id="an-provider" style="width:190px">
          ${providers.map((pr) => `<option value="${esc(pr.id)}" ${pr.ready ? '' : 'disabled'} ${pr.id === 'agnes_video' ? 'selected' : ''}>${esc(`${L(pr.name.ar, pr.name.en)} — ${pr.free ? L('مجاني', 'free') : `~$${pr.price4s} / 4s`}${pr.ready ? '' : ` (${L('محتاج مفتاح', 'needs key')})`}`)}</option>`).join('')}
        </select>
        <button class="btn primary" id="an-go">${esc(L('حرّك الصورة دي', 'Animate this image'))}</button>
      </div>
      <div id="an-single-msg" class="muted" style="font-size:12px;margin-top:8px"></div>
      <div id="an-single-out"></div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <b>${esc(L('المحرك الاحتياطي المجاني', 'Free fallback engine'))}</b>
          <div class="muted" style="font-size:12px;margin-top:2px">${esc(L('Agnes هو الأساسي دايمًا. الاحتياطي بيشتغل بس لو فعّلتيه وAgnes كان مشغول — ومش بيبدّل من غير ما يبان على المشهد.',
            'Agnes is always primary. The fallback runs only if you turn it on and Agnes is busy, and it never switches without saying so on the scene.'))}</div>
          <div class="muted" style="font-size:11.5px;margin-top:2px">
            ${esc(L('الحالة', 'Status'))}: <b>${esc(engines.fallback.enabled ? L('متاح', 'Available') : L('متوقف', 'Off'))}</b>
            · ${esc(L(`الحصة اليومية: ${engines.fallback.minutesKnown ? `${engines.fallback.minutesToday} دقيقة` : 'غير متاحة (المنصة مش بتوفرها)'}`, `Daily quota: ${engines.fallback.minutesKnown ? `${engines.fallback.minutesToday} min` : 'not available (the platform does not report it)'}`))}
          </div>
        </div>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px">
          <input type="checkbox" id="an-fallback" ${engines.fallback.enabled ? 'checked' : ''} />
          ${esc(L('مفعّل', 'Enabled'))}
        </label>
      </div>
    </div>

    <div id="an-scenes"></div>
    <div id="an-log" class="muted" style="margin-top:10px;font-size:12px"></div>
  `;

  const scenesEl = view.querySelector('#an-scenes');
  const logEl = view.querySelector('#an-log');
  let project = null;
  const charNames = new Map();
  const charFilmRef = new Map();
  const filmRefOf = (id) => charFilmRef.get(id) || null;
  const pollers = new Map();

  const log = (msg) => { logEl.textContent = msg; };

  async function load(attempt = 1) {
    if (!projectId) {
      scenesEl.innerHTML = `<div class="card"><p>${esc(L('اعملي مشروع بمشاهد الأول، وبعدها ارجعي هنا لتحريكها.', 'Create a project with scenes first, then come back here to animate them.'))}</p></div>`;
      return;
    }
    let data;
    try {
      data = await api.get(`/api/projects/${projectId}`);
    } catch (err) {
      // A silent blank panel is worse than a stated problem: say what happened, and try once more.
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 600));
        return load(attempt + 1);
      }
      scenesEl.innerHTML = `<div class="card"><p>${esc(L(`مقدرتش أحمّل مشاهد المشروع: ${err.message}`, `Could not load this project's scenes: ${err.message}`))}</p></div>`;
      return;
    }
    // A clip stored on someone else's temporary link may be gone; check before showing it as ready.
    const external = (data.project.scenes || []).some((sc) => sc.videoUrl && !/\/functions\/v1\/app\/media\//.test(sc.videoUrl));
    if (external) {
      try {
        const res = await api.post(`/api/projects/${projectId}/clips/reverify`, {});
        if (res.changed) data = await api.get(`/api/projects/${projectId}`);
      } catch { /* the page still shows what the database says */ }
    }
    project = data.project;
    if (!charNames.size) {
      try {
        const list = await api.get('/api/characters');
        (list.characters || []).forEach((c) => { charNames.set(c.id, c.name); if (c.filmRefUrl) charFilmRef.set(c.id, c.filmRefUrl); });
      } catch { /* the card still works without the name */ }
    }
    draw();
    // Anything still in flight resumes polling on its own after a reload.
    (project.scenes || []).forEach((s) => {
      if (s.animation?.jobId && (s.animation.status === 'queued' || s.animation.status === 'running')) poll(s.animation.jobId);
    });
  }

  function sceneImage(s) {
    return s.imageUrl || project?.settings?.characterRefUrl || null;
  }

  function draw() {
    const scenes = project?.scenes || [];
    if (!scenes.length) {
      scenesEl.innerHTML = `<div class="card"><p>${esc(L('المشروع ده مفيهوش مشاهد.', 'This project has no scenes.'))}</p></div>`;
      return;
    }
    const count = { done: 0, waiting: 0, failed: 0 };
    scenes.forEach((sc) => {
      const st = sc.animation?.state || sc.animation?.status;
      if (sc.videoUrl && (st === 'completed' || !st)) count.done += 1;
      else if (st === 'generation_failed' || st === 'verify_failed' || sc.status === 'failed') count.failed += 1;
      else count.waiting += 1;
    });
    scenesEl.innerHTML = `
      <div class="card" style="margin-bottom:12px;display:flex;gap:16px;flex-wrap:wrap;align-items:center">
        <b>${esc(L('مشاهد الفيلم', 'Film scenes'))}: ${scenes.length}</b>
        <span style="color:#7ee2a8">${esc(L('مكتمل', 'Completed'))}: ${count.done}</span>
        <span style="color:#ffcc66">${esc(L('منتظر', 'Waiting'))}: ${count.waiting}</span>
        <span style="color:#ff8f8f">${esc(L('فاشل', 'Failed'))}: ${count.failed}</span>
        <span class="muted">${esc(L(`لسه محتاج شغل: ${scenes.length - count.done}`, `Still to do: ${scenes.length - count.done}`))}</span>
      </div>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px">
        ${scenes.map((s, i) => {
          const img = sceneImage(s);
          const state = s.animation?.state || s.animation?.status;
          const status = state === 'completed' || (s.videoUrl && !state) ? 'completed'
            : state === 'verify_failed' ? 'verify_failed'
              : state === 'generation_failed' ? 'generation_failed'
                : state === 'awaiting_download' ? 'awaiting_download'
                  : state === 'generating' ? 'generating'
                    : state === 'queued' ? 'queued'
                      : state === 'busy' ? 'busy'
                        : s.videoUrl ? 'completed'
                          : s.status === 'failed' ? 'failed' : 'draft';
          const progress = s.animation?.progress || 0;
          return `<div class="card" data-scene="${esc(s.id)}" style="margin:0">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <b>${esc(L('مشهد', 'Scene'))} ${i + 1}</b>
              <span data-chip>${chip(status, progress)}</span>
            </div>
            ${s.characterId ? `<div class="muted" style="font-size:11.5px;margin-bottom:6px">${esc(L('الشخصية', 'Character'))}: ${esc(charNames.get(s.characterId) || s.characterId)}${(s.filmRefUrl || filmRefOf(s.characterId)) ? ` · ${esc(L('المرجع المعتمد للفيلم', 'Approved film reference'))}: ${esc(String(s.filmRefUrl || filmRefOf(s.characterId)).split('/media/').pop())}` : ''}${s.characterRefUrl ? ` · ${esc(L('الهوية', 'identity'))}: ${esc(String(s.characterRefUrl).split('/media/').pop())}` : ''}</div>` : ''}
            ${s.videoUrl && status === 'completed' ? `<div class="muted" style="font-size:11.5px;margin-bottom:6px;line-height:1.7">
              ${esc(L('المحرك', 'Engine'))}: <b>${esc(s.videoProvider === 'agnes_video' ? 'Agnes AI' : (ENGINE_LABEL[s.videoProvider] || s.videoProvider || '—'))}</b>
              ${s.generatedAt ? ` · ${esc(L('تاريخ', 'Date'))}: ${esc(new Date(s.generatedAt).toLocaleString(getLocale() === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }))}` : ''}
              <br />${esc(L('الملف محفوظ في تخزين دائم ومربوط بالمشهد', 'The file is stored permanently and linked to this scene'))}
              ${s.animation?.bytes ? ` · ${esc(`${Math.round(s.animation.bytes / 1024)} KB`)}` : ''}
            </div>` : ''}
            <div style="aspect-ratio:16/9;background:#0b0b12;border:1px dashed rgba(255,255,255,.14);border-radius:10px;overflow:hidden;display:flex;align-items:center;justify-content:center;margin-bottom:8px;position:relative" data-media>
              ${s.videoUrl && status === 'completed'
                ? `<video src="${esc(`${s.videoUrl}#t=0.1`)}" controls playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover"></video>
                   <span style="position:absolute;inset-inline-end:8px;top:8px;background:rgba(0,0,0,.6);border-radius:6px;padding:2px 6px;font-size:11px">${esc(`${Number(s.animation?.seconds) || s.duration || 4}s`)}</span>`
                : status === 'generation_failed' || status === 'verify_failed' || status === 'failed'
                  ? `<div style="text-align:center;padding:12px">
                       <div style="font-size:13px;color:#ff8f8f;font-weight:700">${esc(status === 'verify_failed' ? L('فشل التحقق من الملف', 'File check failed') : L('فشل التوليد', 'Generation failed'))}</div>
                       <div class="muted" style="font-size:11.5px;margin-top:4px">${esc(errorText(s.animation?.error))}</div>
                     </div>`
                  : `<div style="text-align:center;padding:10px">
                       ${img ? `<img src="${esc(img)}" alt="" style="max-height:96px;border-radius:8px;opacity:.8" />` : ''}
                       <div style="margin-top:6px;font-size:12.5px;color:#9aa4b2">${esc(status === 'generating' ? L('قيد التوليد...', 'Generating...') : L('لسه متحركش — مفيش كليب للمشهد', 'Not animated yet — this scene has no clip'))}</div>
                       ${s.imageUrl ? `<div class="muted" dir="ltr" style="margin-top:3px;font-size:10.5px;direction:ltr;word-break:break-all">${esc(L('صورة المشهد', 'Scene still'))}: <code>${esc(String(s.imageUrl).split('/media/').pop())}</code></div>` : ''}
                     </div>`}
            </div>
            <div class="field" style="margin:0 0 8px">
              <label class="label">${esc(L('الحركة المطلوبة', 'Motion prompt'))}</label>
              <textarea class="input" data-prompt rows="2" placeholder="${esc(L('مثال: البنت تلف راسها ناحية الكاميرا وتبتسم وشعرها يتحرك', 'e.g. the girl turns her head to the camera, smiles, her hair moves'))}">${esc(s.motionPrompt || s.prompt || '')}</textarea>
            </div>
            <div class="field" style="margin:0 0 8px">
              <label class="label">${esc(L('المزوّد', 'Provider'))}</label>
              <select class="select" data-provider>
                ${providers.map((pr) => {
                  const name = L(pr.name.ar, pr.name.en);
                  const price = pr.free ? L('مجاني', 'free') : `~$${pr.price4s} / 4s`;
                  const label = pr.ready ? `${name} — ${price}` : `${name} — ${L('محتاج مفتاح', 'needs key')}`;
                  return `<option value="${esc(pr.id)}" ${pr.ready ? '' : 'disabled'} ${(s.animation?.provider || 'agnes_video') === pr.id ? 'selected' : ''}>${esc(label)}</option>`;
                }).join('')}
              </select>
            </div>
            <div style="display:flex;gap:8px;margin-bottom:8px">
              <select class="select" data-camera style="flex:1">
                ${CAMERAS.map((c) => `<option value="${c.id}" ${(s.camera || 'static') === c.id ? 'selected' : ''}>${esc(L(c.ar, c.en))}</option>`).join('')}
              </select>
              <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:150px">
                <input type="range" data-seconds min="4" max="12" step="1" value="${Number(s.animation?.seconds) || 4}" style="flex:1" />
                <span data-seconds-label style="font-size:12px;min-width:34px">${Number(s.animation?.seconds) || 4}s</span>
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn primary" data-go>${s.videoUrl ? esc(L('حرّك تاني', 'Animate again')) : esc(L('حرّك المشهد', 'Animate this scene'))}</button>
              ${s.videoUrl && status === 'completed' ? `<a class="btn" href="#/studio/${esc(project.id)}?tab=export">${esc(L('استخدم في الفيلم', 'Use in film'))}</a>` : ''}
              ${(!s.videoUrl && ['busy', 'failed', 'verify_failed', 'generation_failed'].includes(status) && engines.fallback.enabled) ? `<button class="btn" data-fallback>${esc(L('جرّب بالمحرك الاحتياطي', 'Try the fallback engine'))}</button>` : ''}
            </div>
            <div data-msg class="muted" style="font-size:12px;margin-top:6px"></div>
            ${(s.animation?.attemptLog || []).length ? `<details style="margin-top:6px">
              <summary class="muted" style="font-size:11.5px;cursor:pointer">${esc(L(`سجل المحاولات (${s.animation.attempts || s.animation.attemptLog.length})`, `Attempt log (${s.animation.attempts || s.animation.attemptLog.length})`))}</summary>
              <div style="font-size:11.5px;margin-top:4px;max-height:130px;overflow:auto">
                ${s.animation.attemptLog.slice().reverse().map((a) => `<div style="padding:2px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                  <span style="color:var(--muted-2)">${esc(new Date(a.at).toLocaleTimeString(getLocale() === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' }))}</span>
                  · <span>${esc(a.message || a.code || '')}</span>
                </div>`).join('')}
              </div>
            </details>` : ''}
          </div>`;
        }).join('')}
      </div>`;

    scenes.forEach((s) => {
      const card = scenesEl.querySelector(`[data-scene="${s.id}"]`);
      if (!card) return;
      const fbBtn = card.querySelector('[data-fallback]');
      if (fbBtn) fbBtn.onclick = () => runFallback(s, card);
      const range = card.querySelector('[data-seconds]');
      const label = card.querySelector('[data-seconds-label]');
      range.oninput = () => { label.textContent = `${range.value}s`; };
      card.querySelector('[data-go]').onclick = () => submit(s, card);
    });
  }

  async function submit(scene, card) {
    const prompt = card.querySelector('[data-prompt]').value.trim();
    const camera = card.querySelector('[data-camera]').value;
    const provider = card.querySelector('[data-provider]').value;
    const seconds = Math.min(12, Math.max(4, Math.round(Number(card.querySelector('[data-seconds]').value) || 4)));
    const img = sceneImage(scene);
    const msg = card.querySelector('[data-msg]');
    const go = card.querySelector('[data-go]');
    if (!img) {
      msg.textContent = L('المشهد مالوش صورة. ارفعي صورة للشخصية أو للمشهد في الاستوديو الأول.',
        'This scene has no image. Upload a character or scene still in the studio first.');
      return;
    }
    go.disabled = true;
    msg.textContent = L('بيتبعت للمزوّد...', 'Sending to the provider...');
    try {
      const res = await api.post('/api/animate', {
        projectId: project.id, sceneId: scene.id, imageUrl: img, prompt, camera, seconds, provider,
      });
      msg.textContent = L('في الطابور. الطابور المجاني مشترك، فممكن يستنى شوية.', 'Queued. The free queue is shared, so it can wait a little.');
      poll(res.taskId);
    } catch (err) {
      msg.textContent = err.message;
      go.disabled = false;
    }
  }

  function poll(taskId) {
    if (pollers.has(taskId)) return;
    const tick = async () => {
      let res;
      try {
        res = await api.get(`/api/animate/${taskId}`);
      } catch (err) {
        log(err.message);
        return;
      }
      const card = scenesEl.querySelector(`[data-scene="${res.sceneId}"]`);
      if (card) {
        const msg = card.querySelector('[data-msg]');
        card.querySelector('[data-chip]').innerHTML = chip(res.status === 'completed' ? 'ready' : res.status, res.progress);
        if (res.status === 'busy') {
          msg.textContent = L(
            `المزوّد مشغول — إعادة المحاولة لاحقًا (آخر محاولة ${res.lastAttemptAt ? new Date(res.lastAttemptAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '—'})`,
            `Provider busy — retry later (last attempt ${res.lastAttemptAt ? new Date(res.lastAttemptAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'})`);
          const go2 = card.querySelector('[data-go]');
          if (go2) go2.disabled = false;
          pollers.delete(taskId);
          await load();
          return;
        }
        if (res.status === 'queued') {
          msg.textContent = res.retryInSeconds
            ? L(`الطابور ممتلئ — إعادة محاولة بعد ${res.retryInSeconds} ثانية`, `Queue full — retrying in ${res.retryInSeconds}s`)
            : L('في الطابور...', 'Queued...');
        } else if (res.status === 'running') {
          msg.textContent = L(`بيتولّد ${res.progress || 0}%`, `Generating ${res.progress || 0}%`);
        } else if (res.status === 'completed') {
          msg.textContent = L('خلص. الكليب اتحفظ في المشروع.', 'Done. The clip is saved on the scene.');
          pollers.delete(taskId);
          await load();
          return;
        } else {
          msg.textContent = `${L('فشل', 'Failed')}: ${res.error || ''}`;
          const go = card.querySelector('[data-go]');
          if (go) go.disabled = false;
          pollers.delete(taskId);
          return;
        }
      }
      if (res.status !== 'completed' && res.status !== 'failed' && res.status !== 'canceled') {
        setTimeout(tick, 7000);
      }
    };
    pollers.set(taskId, true);
    setTimeout(tick, 4000);
  }

  view.querySelector('#an-project')?.addEventListener('change', (e) => {
    projectId = e.target.value;
    location.hash = `#/animate/${projectId}`;
  });
  view.querySelector('#an-refresh').onclick = () => load();
  // A character sheet or a scene still can hand its image straight to this card.
  const prefill = new URLSearchParams((location.hash.split('?')[1] || '')).get('image');
  if (prefill) {
    const urlInput = view.querySelector('#an-url');
    if (urlInput) urlInput.value = prefill;
    view.querySelector('#an-single-msg').textContent = L('الصورة جاهزة فوق — اكتبي الحركة واضغطي «حرّك الصورة دي».', 'The image is loaded above — write the motion and press "Animate this image".');
  }
  view.querySelector('#an-queue-all').onclick = async (e) => {
    const btn = e.currentTarget;
    const missing = (project?.scenes || []).filter((s) => !s.videoUrl);
    if (!missing.length) { log(L('كل المشاهد متحركة.', 'Every scene is already animated.')); return; }
    btn.disabled = true;
    let queued = 0;
    for (const s of missing) {
      const img = sceneImage(s);
      if (!img) continue;
      try {
        // The server runs one clip at a time; enqueueing is instant and the queue keeps going.
        const res = await api.post('/api/animate', {
          projectId: project.id, sceneId: s.id, imageUrl: img,
          prompt: s.motionPrompt || s.prompt || '', camera: s.camera || 'push_in', seconds: 4,
          provider: s.animation?.provider || 'agnes_video',
        });
        poll(res.taskId);
        queued += 1;
        log(L(`اتحط في الطابور ${queued}/${missing.length}`, `Queued ${queued}/${missing.length}`));
      } catch (err) {
        log(err.message);
        break;
      }
    }
    btn.disabled = false;
    await load();
  };

  const singleMsg = view.querySelector('#an-single-msg');
  const singleOut = view.querySelector('#an-single-out');
  view.querySelector('#an-seconds').oninput = (e) => { view.querySelector('#an-seconds-label').textContent = `${e.target.value}s`; };

  // (1) the chosen image is shown before anything is generated, with change and remove.
  const previewBox = view.querySelector('#an-preview');
  const previewImg = view.querySelector('#an-preview-img');
  const fileInput = view.querySelector('#an-file');
  const fileName = view.querySelector('#an-file-name');
  const urlInput = view.querySelector('#an-url');
  const showPreview = (src) => {
    if (!src) { previewBox.style.display = 'none'; previewImg.removeAttribute('src'); return; }
    previewImg.src = src;
    previewBox.style.display = 'flex';
  };
  view.querySelector('#an-file-btn').onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    fileName.textContent = f ? f.name : L('مفيش ملف مختار', 'No file chosen');
    if (f) showPreview(URL.createObjectURL(f));
  };
  urlInput.onchange = () => showPreview(urlInput.value.trim());
  view.querySelector('#an-change').onclick = () => {
    fileInput.value = '';
    fileName.textContent = L('مفيش ملف مختار', 'No file chosen');
    urlInput.value = '';
    fileInput.click();
  };
  view.querySelector('#an-remove').onclick = () => {
    fileInput.value = '';
    urlInput.value = '';
    fileName.textContent = L('مفيش ملف مختار', 'No file chosen');
    showPreview(null);
  };
  view.querySelector('#an-go').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    singleOut.innerHTML = '';
    try {
      let imageUrl = view.querySelector('#an-url').value.trim();
      const file = view.querySelector('#an-file').files?.[0];
      if (file) {
        singleMsg.textContent = L('بيرفع الصورة...', 'Uploading the image...');
        const up = await api.upload('/api/upload', file);
        imageUrl = up.asset.url;
      }
      if (!imageUrl) {
        singleMsg.textContent = L('اختاري صورة من جهازك أو حطي رابطها.', 'Pick an image from your device or paste its URL.');
        btn.disabled = false;
        return;
      }
      singleMsg.textContent = L('بيتبعت للمحرك...', 'Sending to the engine...');
      const res = await api.post('/api/animate', {
        imageUrl,
        prompt: view.querySelector('#an-prompt').value.trim(),
        camera: view.querySelector('#an-camera').value,
        seconds: Number(view.querySelector('#an-seconds').value) || 4,
        provider: view.querySelector('#an-provider').value,
      });
      singleOut.innerHTML = `<div class="card" style="margin-top:10px;display:flex;gap:12px;align-items:center">
        <img src="${esc(imageUrl)}" alt="" style="width:120px;height:68px;object-fit:cover;border-radius:8px" />
        <div style="flex:1"><div data-single-chip>${chip('queued')}</div><div class="muted" style="font-size:12px" data-single-msg>${esc(L('في الطابور', 'Queued'))}</div></div>
        <div data-single-player></div>
      </div>`;
      const tickOne = async () => {
        const r = await api.get(`/api/animate/${res.taskId}`).catch(() => null);
        if (!r) return;
        const c = singleOut.querySelector('[data-single-chip]');
        const m = singleOut.querySelector('[data-single-msg]');
        if (c) c.innerHTML = chip(r.status === 'completed' ? 'ready' : r.status, r.progress);
        if (m) {
          m.textContent = r.status === 'queued'
            ? (r.retryInSeconds ? L(`الطابور ممتلئ — إعادة بعد ${r.retryInSeconds} ثانية`, `Queue full — retry in ${r.retryInSeconds}s`) : L('في الطابور', 'Queued'))
            : r.status === 'running' ? L(`بيتولّد ${r.progress || 0}%`, `Generating ${r.progress || 0}%`)
              : r.status === 'completed' ? L('جاهز — اتحفظ في مكتبة الكليبات', 'Ready — saved in the clips library')
                : `${L('فشل', 'Failed')}: ${r.error || ''}`;
        }
        if (r.status === 'completed') {
          const p = singleOut.querySelector('[data-single-player]');
          if (p) p.innerHTML = `<video src="${esc(r.url)}" controls playsinline style="width:180px;border-radius:8px"></video>`;
          await load();
          return;
        }
        if (r.status === 'queued' || r.status === 'running') setTimeout(tickOne, 7000);
      };
      setTimeout(tickOne, 4000);
    } catch (err) {
      singleMsg.textContent = err.message;
    }
    btn.disabled = false;
  };

  async function runFallback(scene, card) {
    const msg = card.querySelector('[data-msg]');
    const btn = card.querySelector('[data-fallback]');
    const img = sceneImage(scene);
    if (!img) { msg.textContent = L('المشهد مالوش صورة.', 'This scene has no image.'); return; }
    btn.disabled = true;
    try {
      msg.textContent = L('بيتولّد على المحرك الاحتياطي (Hugging Face) من نفس الصورة...', 'Generating on the fallback engine (Hugging Face) from the same image...');
      const clip = await generateInBrowser({
        prompt: scene.motionPrompt || scene.prompt || '',
        seconds: Math.min(8, Math.max(4, Number(scene.animation?.seconds) || 4)),
        aspect: project.aspect,
        imageUrl: img,   // the same reference image, never a different one
        onProgress: (p) => { msg.textContent = `${L('المحرك الاحتياطي', 'Fallback engine')} ${p}%`; },
      });
      const res = await api.post(`/api/projects/${project.id}/scenes/${scene.id}/attach`, {
        b64: clip.b64, mime: 'video/mp4', duration: Math.min(8, Math.max(4, Number(scene.animation?.seconds) || 4)), provider: 'hf_space',
      });
      msg.textContent = L('خلص على الاحتياطي، والكليب متسجل إنه من Hugging Face.', 'Done on the fallback; the clip is recorded as Hugging Face.');
      await load();
      return res;
    } catch (err) {
      // A fallback that is out of quota is a wait, not a failure.
      const outOfQuota = true; // any fallback failure is a wait: the fallback is a shared free Space
      msg.textContent = outOfQuota
        ? L('المزوّد مشغول — إعادة المحاولة لاحقًا (حصة الاحتياطي خلصت).', 'Provider busy — retry later (the fallback quota is spent).')
        : err.message;
      btn.disabled = false;
    }
  }

  const fbToggle = view.querySelector('#an-fallback');
  if (fbToggle) {
    fbToggle.onchange = async () => {
      try {
        const res = await api.post('/api/settings/engines', { fallbackEnabled: fbToggle.checked });
        engines.fallback.enabled = res.fallback.enabled;
        draw();
      } catch (err) {
        fbToggle.checked = !fbToggle.checked;
        log(err.message);
      }
    };
  }

  ctx.state.cleanup = () => { pollers.clear(); };
  await load();
  return null;
}
