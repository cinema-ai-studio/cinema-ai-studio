import { api } from '../api.js?v=my667m2k';
import { t, localized } from '../i18n.js?v=my667m2k';
import { esc, icons, fmtDate, toast, modal } from '../ui.js?v=my667m2k';
import { createProjectDialog, state, navigate } from '../app.js?v=my667m2k';

export async function renderDashboard(ctx) {
  const { view } = ctx;
  const projects = await (await import('../app.js')).loadProjects();
  const me = state.me;
  const connected = state.providers.connected?.length || 0;
  const totalVideos = projects.reduce((acc, p) => acc + (p.readyCount || 0), 0);

  view.innerHTML = `
    <section class="hero fade-in">
      <div class="hero-glow"></div>
      <h2>${esc(t('dash.greeting', { name: me?.name || '' }))} — ${esc(t('dash.heroTitle'))}</h2>
      <p>${esc(t('dash.heroSub'))}</p>
      <div class="hero-actions">
        <button class="btn primary" id="hero-new">${icons.plus}<span>${esc(t('dash.newProject'))}</span></button>
        <button class="btn" id="hero-topic">${icons.spark}<span>${esc(localized({ ar: 'فيديو من موضوع', en: 'Video from a topic' }))}</span></button>
        <button class="btn" id="hero-templates">${icons.templates}<span>${esc(t('dash.openTemplates'))}</span></button>
      </div>
    </section>

    ${connected ? '' : `<div class="notice"><b>${esc(t('studio.noProviderTitle'))}</b><div>${esc(t('dash.providerBanner'))}</div>
      <button class="btn sm" id="banner-settings">${esc(t('dash.openSettings'))}</button></div>`}

    <section class="grid stats">
      <div class="card stat"><span>${esc(t('dash.stats.projects'))}</span><b>${projects.length}</b></div>
      <div class="card stat"><span>${esc(t('dash.stats.videos'))}</span><b>${totalVideos}</b></div>
      <div class="card stat"><span>${esc(t('dash.stats.credits'))}</span><b>${me?.credits ?? 0}</b></div>
      <div class="card stat"><span>${esc(t('dash.stats.providers'))}</span><b>${connected}</b></div>
    </section>


    <section class="fade-in" style="margin-bottom:22px">
      <div class="section-head" style="margin-bottom:12px">
        <h3>${esc(localized({ ar: 'ابدأ من هنا', en: 'Start here' }))}</h3><div class="spacer"></div>
        <span class="tag">${esc(localized({ ar: 'اللي شغّال دلوقتي', en: 'what works today' }))}</span>
      </div>
      <div class="grid cards">
        ${[
          { id: 'topic', icon: icons.spark, title: { ar: 'فيلم من موضوع', en: 'Film from a topic' }, desc: { ar: 'اكتب موضوع، اختار شكل من ٨، والتطبيق يخطّط المشاهد بالتعليق والوصف.', en: 'Type a topic, pick one of eight formats, and the app plans the scenes with narration and shot descriptions.' }, ok: true },
          { id: 't2v', icon: icons.film, title: { ar: 'نص إلى فيديو', en: 'Text to video' }, desc: { ar: 'مشهد واحد من وصف، بمزوّد حقيقي متصل.', en: 'One shot from a description, on the real connected provider.' }, ok: true },
          { id: 'i2v', icon: icons.templates, title: { ar: 'صورة إلى فيديو', en: 'Image to video' }, desc: { ar: 'ارفع صورة والمشهد بيتحرك منها.', en: 'Upload a still and the shot moves from it.' }, ok: true },
          { id: 'voice', icon: icons.play, title: { ar: 'استوديو الصوت العربي', en: 'Arabic voice studio' }, desc: { ar: 'تعليق صوتي فصحى أو إنجليزي لكل مشهد.', en: 'MSA or English voiceover per scene.' }, ok: true },
          { id: 'subs', icon: icons.globe, title: { ar: 'الترجمة المتزامنة', en: 'Synced subtitles' }, desc: { ar: 'ملف SRT/VTT حقيقي، أو حرق الترجمة على الفيديو.', en: 'A real SRT/VTT file, or burned into the picture.' }, ok: true },
          { id: 'music', icon: icons.spark, title: { ar: 'مكتبة الموسيقى', en: 'Music library' }, desc: { ar: 'موسيقى CC0 مع مستوي صوت، بتتخلط في التصدير.', en: 'CC0 music with a volume control, mixed in the export.' }, ok: true },
          { id: 'export', icon: icons.film, title: { ar: 'تصدير MP4', en: 'MP4 export' }, desc: { ar: '9:16 أو 16:9 أو 1:1، بانتقالات وتدريج وسرعة.', en: '9:16, 16:9 or 1:1, with transitions, grading and speed.' }, ok: true },
          { id: 'longform', icon: icons.film, title: { ar: 'فيلم طويل', en: 'Long-form film' }, desc: { ar: 'الاختيارات والحساب الحقيقي: كام مشهد وكام كريدت ووقت الانتظار، واللي مش ممكن مقفول.', en: 'The real arithmetic: shots, credits and waiting time, with the impossible options locked.' }, ok: true },
          { id: 'director', icon: icons.spark, title: { ar: 'المخرج', en: 'Director' }, desc: { ar: 'فكرة → خطة مشاهد بلقطات وإضاءة وحركة، بثلاث مستويات خبرة.', en: 'An idea becomes a shot plan with lighting and movement, at three levels of detail.' }, ok: true },
          { id: 'ad', icon: icons.film, title: { ar: 'استوديو الإعلانات', en: 'Advertising studio' }, desc: { ar: 'صورة المنتج + وصف = إعلان من ٤ مشاهد، كل مشهد بيتحرك من الصورة.', en: 'Product image plus a description becomes a four-shot ad, each shot animated from the image.' }, ok: true },
          { id: 'characters', icon: icons.templates, title: { ar: 'استوديو الشخصيات', en: 'Character studio' }, desc: { ar: 'بروفايل ثابت للشخصية بيتحقن في كل مشهد بنفس الكلام، مع صورة مرجعية.', en: 'A saved character profile injected into every shot word for word, with a reference still.' }, ok: true },
          { id: 'timeline', icon: icons.play, title: { ar: 'التايم لاين متعدد المسارات', en: 'Multitrack timeline' }, desc: { ar: 'أكتر من مسار صوت ببداية ومستوى لكل واحد، وكلهم بيتخلطوا في التصدير.', en: 'Several audio tracks, each with its own start and volume, all mixed into the export.' }, ok: true },
          { id: 'projects', icon: icons.dashboard, title: { ar: 'المشاريع المحفوظة', en: 'Saved projects' }, desc: { ar: 'كل مشروع بيتحفظ ويتفتح تاني.', en: 'Every project is saved and reopens.' }, ok: true },
        ].map((c) => `
          <article class="card" style="display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;gap:8px">
              <span style="opacity:.9">${c.icon}</span>
              <b style="font-size:14.5px">${esc(localized(c.title))}</b>
              <span class="spacer" style="flex:1"></span>
              <span class="tag ok">${esc(localized({ ar: 'شغّال', en: 'live' }))}</span>
            </div>
            <div class="card-sub" style="margin:0">${esc(localized(c.desc))}</div>
            <button class="btn sm" data-launch="${esc(c.id)}" style="align-self:flex-start">${esc(localized({ ar: 'افتح', en: 'Open' }))}</button>
          </article>`).join('')}
      </div>
    </section>

    <section class="fade-in" style="margin-bottom:22px">
      <div class="section-head" style="margin-bottom:12px">
        <h3>${esc(localized({ ar: 'لسه مش شغّال', en: 'Not available yet' }))}</h3><div class="spacer"></div>
        <span class="tag">${esc(localized({ ar: 'بالسبب، من غير أزرار وهمية', en: 'with the reason, no fake buttons' }))}</span>
      </div>
      <div class="grid cards">
        ${[
          { title: { ar: 'الدبلجة', en: 'Dubbing' }, why: { ar: 'محتاجة خدمة استنساخ صوت مدفوعة. الصوت المجاني فصحى واحدة، فمفيش دبلجة بنفس الصوت.', en: 'Needs a paid voice-cloning service. The free voice is one MSA voice, so dubbing in the same voice is not possible.' } },
          { title: { ar: 'اللهجة المصرية والخليجية', en: 'Egyptian and Gulf accents' }, why: { ar: 'خدمة الصوت المجانية بترجّع فصحى واحدة لكل الطلبات.', en: 'The free voice service returns one MSA voice for every request.' } },
          { title: { ar: 'مقاطع من فيديو طويل', en: 'Shorts from a long video' }, why: { ar: 'محتاجة رفع فيديو طويل وتحليله — لسه مش مبني.', en: 'Needs long-video upload and analysis — not built yet.' } },
          { title: { ar: 'تحسين الجودة', en: 'Enhancement (upscale, denoise)' }, why: { ar: 'محتاج موديل تحسين على سيرفر. التصدير بيكبّر الصورة بس من غير تفاصيل جديدة.', en: 'Needs an upscaling model on a server. Export scales up the picture without adding detail.' } },
          { title: { ar: '4K حقيقي', en: 'True 4K' }, why: { ar: 'المزوّد المجاني بيولّد ١٠٨٨ بكسل كحد أقصى؛ خيار 4K بيكبّر الصورة.', en: 'The free provider generates at most 1088 px; the 4K option upscales.' } },
        ].map((c) => `
          <article class="card" style="display:flex;flex-direction:column;gap:8px;opacity:.85">
            <div style="display:flex;align-items:center;gap:8px">
              <b style="font-size:14.5px">${esc(localized(c.title))}</b>
              <span class="spacer" style="flex:1"></span>
              <span class="tag">${esc(localized({ ar: 'مقفول', en: 'locked' }))}</span>
            </div>
            <div class="card-sub" style="margin:0">${esc(localized(c.why))}</div>
            <button class="btn sm" disabled style="align-self:flex-start">${esc(localized({ ar: 'غير متاح', en: 'Unavailable' }))}</button>
          </article>`).join('')}
      </div>
    </section>
    <section>
      <div class="section-head" style="margin-bottom:12px">
        <h3>${esc(t('dash.recent'))}</h3><div class="spacer"></div>
        <span class="tag violet">${projects.length}</span>
      </div>
      ${projects.length ? `<div class="grid cards" id="project-grid">
        ${projects.map((p) => `
          <article class="card pad-0 project-card fade-in" data-id="${esc(p.id)}">
            <div class="project-thumb">
              ${p.thumbnail ? `<video src="${esc(p.thumbnail)}#t=0.4" muted playsinline preload="metadata"></video>` : `<span class="placeholder">${esc(p.aspect)}</span>`}
            </div>
            <div class="project-body">
              <h4>${esc(p.title)}</h4>
              <div class="project-meta">
                <span>${esc(t('project.scenes', { n: p.sceneCount }))}</span>
                <span>·</span>
                <span>${esc(t('project.ready', { n: p.readyCount }))}</span>
                <span>·</span>
                <span>${esc(fmtDate(p.updatedAt, state.me?.locale))}</span>
              </div>
              <div class="progress"><i style="width:${p.sceneCount ? Math.round((p.readyCount / p.sceneCount) * 100) : 0}%"></i></div>
            </div>
          </article>`).join('')}
      </div>` : `<div class="empty"><b>${esc(t('dash.empty'))}</b><span>${esc(t('dash.emptySub'))}</span>
        <button class="btn primary sm" id="empty-new">${icons.plus}<span>${esc(t('dash.newProject'))}</span></button></div>`}
    </section>`;

  const openNew = () => createProjectDialog();
  view.querySelector('#hero-new').onclick = openNew;
  const emptyNew = view.querySelector('#empty-new');
  if (emptyNew) emptyNew.onclick = openNew;
  view.querySelector('#hero-topic').onclick = () => topicDialog();
  const openStudio = (tab) => {
    const target = projects[0];
    if (!target) { createProjectDialog(); return; }
    navigate(`/studio/${target.id}${tab ? `/${tab}` : ''}`);
  };
  view.querySelectorAll('[data-launch]').forEach((btn) => {
    btn.onclick = () => {
      const kind = btn.dataset.launch;
      if (kind === 'topic') return topicDialog();
      if (kind === 't2v' || kind === 'i2v') return createProjectDialog();
      if (kind === 'characters') return charactersDialog(new URLSearchParams((location.hash.split('?')[1] || '')).get('project'));
      if (kind === 'longform') return longformDialog();
      if (kind === 'director') return directorDialog();
      if (kind === 'ad') return adDialog();
      if (kind === 'projects') { view.querySelector('#project-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (kind === 'voice' || kind === 'timeline') return openStudio('voice');
      if (kind === 'subs') return openStudio('subtitles');
      if (kind === 'music' || kind === 'export') return openStudio('export');
      return openStudio();
    };
  });
  view.querySelector('#hero-templates').onclick = () => navigate('/templates');
  const banner = view.querySelector('#banner-settings');
  if (banner) banner.onclick = () => navigate('/settings');
  view.querySelectorAll('.project-card').forEach((card) => {
    card.onclick = () => navigate(`/studio/${card.dataset.id}`);
  });
}


// Social formats: a topic becomes a planned project with scenes, beats and narration.
async function topicDialog() {
  const { formats, voices, aspects } = await api.get('/api/formats');
  const isAr = (state.me?.locale || 'ar') === 'ar';
  const nameOf = (n) => (isAr ? n.ar : n.en);
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="field"><label class="label">${esc(localized({ ar: 'الموضوع', en: 'Topic' }))}</label>
      <input class="input" id="tp-topic" placeholder="${esc(localized({ ar: 'مثال: الذكاء الاصطناعي في التعليم', en: 'e.g. AI in education' }))}" /></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الموضوع بالإنجليزي (اختياري، بيحسّن وصف الصورة)', en: 'Topic in English (optional, improves the shot descriptions)' }))}</label>
      <input class="input" id="tp-topic-en" placeholder="AI in education" /></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الشكل', en: 'Format' }))}</label>
      <select class="select" id="tp-format">
        ${formats.map((f) => `<option value="${esc(f.id)}" data-aspect="${esc(f.aspect)}" data-voice="${esc(f.voice)}">${esc(nameOf(f.name))} — ${esc(f.aspect)} · ${f.seconds}s</option>`).join('')}
      </select></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'المقاس', en: 'Aspect' }))}</label>
      <select class="select" id="tp-aspect">${aspects.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}</select></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الشخصية (اختياري)', en: 'Character (optional)' }))}</label>
      <select class="select" id="tp-character"><option value="">${esc(localized({ ar: 'بدون شخصية محفوظة', en: 'No saved character' }))}</option></select></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الصوت', en: 'Voice' }))}</label>
      <select class="select" id="tp-voice">
        ${voices.map((v) => `<option value="${esc(v.id)}" ${v.available ? '' : 'disabled'}>${esc(nameOf(v.label))}${v.available ? '' : ' — ' + esc(localized({ ar: 'غير متاح على الخطة المجانية', en: 'not available on the free plan' }))}</option>`).join('')}
      </select></div>
    <div class="hint">${esc(localized({ ar: 'الشكل بيحدد الخطّاف والإيقاع وبنية المشاهد. المشاهد بتتولّد واحدة واحدة بعد كده، وكل مشهد تقدر تعدّله.', en: 'The format sets the hook, pacing and scene structure. Scenes are generated one by one afterwards, and each one stays editable.' }))}</div>`;
  const m = modal({
    title: localized({ ar: 'فيديو من موضوع', en: 'Video from a topic' }),
    body: wrap,
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: localized({ ar: 'خطّط المشاهد', en: 'Plan the scenes' }),
        kind: 'primary',
        onClick: async () => {
          const topic = wrap.querySelector('#tp-topic').value.trim();
          if (!topic) {
            toast(localized({ ar: 'اكتب الموضوع الأول.', en: 'Write the topic first.' }), 'error');
            return false;
          }
          const format = wrap.querySelector('#tp-format').value;
          const aspect = wrap.querySelector('#tp-aspect').value;
          const voice = wrap.querySelector('#tp-voice').value;
          try {
            const topicEnglish = wrap.querySelector('#tp-topic-en').value.trim();
            const characterId = wrap.querySelector('#tp-character')?.value || null;
            const chosen = characterList.find((c) => c.id === characterId) || null;
            const { plan } = await api.post('/api/formats/plan', { topic, topicEnglish, format, aspect, voice, characterId });
            const { project } = await api.post('/api/projects', {
              title: topic, aspect: plan.aspect, template: format, scenes: plan.scenes, locale: isAr ? 'ar' : 'en',
              characterId: characterId || null, characterRefUrl: chosen?.refUrl || null,
            });
            toast(localized({ ar: `اتخطط ${plan.scenes.length} مشاهد`, en: `${plan.scenes.length} scenes planned` }), 'ok');
            navigate(`/studio/${project.id}`);
          } catch (err) {
            toast(err.message, 'error');
            return false;
          }
          return true;
        },
      },
    ],
  });
  let characterList = [];
  try {
    const { characters } = await api.get('/api/characters');
    characterList = characters || [];
    const chSel = wrap.querySelector('#tp-character');
    characters.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      chSel.appendChild(opt);
    });
  } catch {}
  const fmtSel = wrap.querySelector('#tp-format');
  const applyDefaults = () => {
    const opt = fmtSel.selectedOptions[0];
    if (opt?.dataset.aspect) wrap.querySelector('#tp-aspect').value = opt.dataset.aspect;
    if (opt?.dataset.voice) {
      const v = wrap.querySelector('#tp-voice');
      const target = [...v.options].find((o) => o.value === opt.dataset.voice && !o.disabled);
      if (target) v.value = target.value;
    }
  };
  fmtSel.onchange = applyDefaults;
  applyDefaults();
  setTimeout(() => wrap.querySelector('#tp-topic')?.focus(), 80);
  return m;
}


// Advertising studio: one product image plus a description becomes a four-shot ad. Every scene
// carries the image, so generation animates the real product instead of inventing one.
async function adDialog() {
  const isAr = (state.me?.locale || 'ar') === 'ar';
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="field"><label class="label">${esc(localized({ ar: 'صورة المنتج', en: 'Product image' }))}</label>
      <input id="ad-file" type="file" accept="image/png,image/jpeg,image/webp" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none" />
      <label for="ad-file" class="btn" id="ad-file-btn" style="width:100%;justify-content:center;cursor:pointer">${esc(localized({ ar: 'اختاري صورة المنتج', en: 'Choose the product image' }))}</label>
      <div class="hint" id="ad-file-name" style="text-align:center">${esc(localized({ ar: 'لسه مفيش صورة', en: 'No image selected yet' }))}</div>
      <img id="ad-preview" alt="" style="display:none;max-width:100%;max-height:160px;border-radius:12px;margin:8px auto 0" />
    </div>
    <div class="field"><label class="label">${esc(localized({ ar: 'وصف المنتج', en: 'Product description' }))}</label>
      <textarea class="textarea" id="ad-desc" placeholder="${esc(localized({ ar: 'مثال: ساعة يد جلدية بسوار نحاسي', en: 'e.g. a leather watch with a brass strap' }))}"></textarea></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الوصف بالإنجليزي (بيحسّن اللقطات)', en: 'Description in English (improves the shots)' }))}</label>
      <input class="input" id="ad-desc-en" placeholder="leather watch with a brass strap" /></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'المقاس', en: 'Aspect' }))}</label>
      <select class="select" id="ad-aspect"><option value="9:16">9:16</option><option value="16:9">16:9</option><option value="1:1">1:1</option></select></div>
    <div class="hint">${esc(localized({ ar: 'الإعلان بيتبني على ٤ مشاهد: الفايدة، الدليل، العرض، والدعوة للشراء. كل مشهد بيتحرك من صورة المنتج.', en: 'The ad is built on four shots: benefit, proof, offer, call to action. Each shot animates from the product image.' }))}</div>`;
  const modalRef = modal({
    title: localized({ ar: 'استوديو الإعلانات', en: 'Advertising studio' }),
    body: wrap,
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: localized({ ar: 'ابنِ الإعلان', en: 'Build the ad' }),
        kind: 'primary',
        onClick: async () => {
          const file = wrap.querySelector('#ad-file').files?.[0];
          const desc = wrap.querySelector('#ad-desc').value.trim();
          const descEn = wrap.querySelector('#ad-desc-en').value.trim();
          const aspect = wrap.querySelector('#ad-aspect').value;
          if (!file) { toast(localized({ ar: 'اختار صورة المنتج الأول.', en: 'Choose the product image first.' }), 'error'); return false; }
          if (!desc) { toast(localized({ ar: 'اكتب وصف المنتج.', en: 'Write the product description.' }), 'error'); return false; }
          try {
            const buf = await file.arrayBuffer();
            const res = await fetch(`${window.__API_BASE__}/api/upload`, {
              method: 'POST', credentials: 'include',
              headers: { 'content-type': file.type || 'image/jpeg' },
              body: buf,
            });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error?.message || 'upload failed');
            const { asset: img } = await res.json();
            const { plan } = await api.post('/api/formats/plan', { topic: desc, topicEnglish: descEn, format: 'ad', aspect });
            const scenes = plan.scenes.map((sc) => ({ ...sc, imageAssetId: img.id, mode: 'image2video' }));
            const { project } = await api.post('/api/projects', {
              title: desc, aspect: plan.aspect, template: 'ad', scenes, locale: isAr ? 'ar' : 'en',
            });
            toast(localized({ ar: 'الإعلان اتخطّط — ابدأ التوليد من الاستوديو', en: 'Ad planned — generate from the studio' }), 'ok');
            navigate(`/studio/${project.id}`);
          } catch (err) {
            toast(err.message, 'error');
            return false;
          }
          return true;
        },
      },
    ],
  });

  const fileInput = wrap.querySelector('#ad-file');
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    const nameEl = wrap.querySelector('#ad-file-name');
    const imgEl = wrap.querySelector('#ad-preview');
    if (!f) {
      nameEl.textContent = localized({ ar: 'لسه مفيش صورة', en: 'No image selected yet' });
      imgEl.style.display = 'none';
      return;
    }
    nameEl.textContent = f.name;
    imgEl.src = URL.createObjectURL(f);
    imgEl.style.display = 'block';
    wrap.querySelector('#ad-file-btn').textContent = localized({ ar: 'تغيير الصورة', en: 'Change the image' });
  };
}


// Director: a rule-based plan that always works, with one optional language-model pass on top.
// The dialog says which one produced the plan, and the AI wording appears only for a model plan.
async function directorDialog() {
  const isAr = (state.me?.locale || 'ar') === 'ar';
  const { modes } = await api.get('/api/director/modes');
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="field"><label class="label">${esc(localized({ ar: 'الفكرة', en: 'Idea' }))}</label>
      <textarea class="textarea" id="dr-idea" placeholder="${esc(localized({ ar: 'مثال: مخبز صغير بيفتح في بلدة على البحر', en: 'e.g. a small bakery opening in a coastal town' }))}"></textarea></div>
    <div class="field"><label class="label">${esc(localized({ ar: 'المستوى', en: 'Level' }))}</label>
      <select class="select" id="dr-mode">
        ${modes.map((m) => `<option value="${esc(m.id)}" ${m.id === 'professional' ? 'selected' : ''}>${esc(isAr ? m.name.ar : m.name.en)} — ${m.sceneCount} ${esc(localized({ ar: 'مشهد', en: 'shots' }))}</option>`).join('')}
      </select>
      <div class="hint" id="dr-blurb">${esc(isAr ? modes[1].blurb.ar : modes[1].blurb.en)}</div></div>
    <div class="field" style="display:flex;align-items:center;gap:8px">
      <input type="checkbox" id="dr-model" checked />
      <label for="dr-model" class="label" style="margin:0">${esc(localized({ ar: 'جرّب موديل كتابة مجاني (لو متاح)', en: 'Try a free writing model when it is available' }))}</label>
    </div>
    <div class="hint">${esc(localized({ ar: 'الخطة الأساسية بتتكتب بالسيستم وبتشتغل دايمًا. لو الموديل رد، بيحل محل نصوص المشاهد وبس، والخطة الأصلية بتفضل تحت.', en: 'The base plan is written by the system and always works. If the model answers, it replaces the scene text only, and the original plan stays underneath.' }))}</div>`;
  modal({
    title: localized({ ar: 'المخرج', en: 'Director' }),
    body: wrap,
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: localized({ ar: 'اعمل الخطة', en: 'Build the plan' }),
        kind: 'primary',
        onClick: async () => {
          const idea = wrap.querySelector('#dr-idea').value.trim();
          if (!idea) { toast(localized({ ar: 'اكتب الفكرة الأول.', en: 'Write the idea first.' }), 'error'); return false; }
          const mode = wrap.querySelector('#dr-mode').value;
          const useModel = wrap.querySelector('#dr-model').checked;
          try {
            const { plan, note } = await api.post('/api/director/plan', { idea, mode, useModel });
            const scenes = plan.scenes.map((sc) => ({
              text: sc.beat || '', narration: sc.beat || '', prompt: sc.prompt,
              seconds: sc.seconds || 5,
            }));
            const { project } = await api.post('/api/projects', {
              title: plan.title || idea, aspect: '16:9', template: `director-${plan.mode}`, scenes, locale: isAr ? 'ar' : 'en',
            });
            toast(plan.source === 'model'
              ? localized({ ar: 'الخطة اتكتبت بموديل الكتابة', en: 'The plan was written by the writing model' })
              : localized({ ar: 'الخطة اتكتبت بالسيستم (الموديل مش متاح دلوقتي)', en: 'The plan was written by the system (the model is unavailable right now)' }), 'ok');
            navigate(`/studio/${project.id}`);
          } catch (err) {
            toast(err.message, 'error');
            return false;
          }
          return true;
        },
      },
    ],
  });
  const modeSel = wrap.querySelector('#dr-mode');
  modeSel.onchange = () => {
    const m = modes.find((x) => x.id === modeSel.value);
    wrap.querySelector('#dr-blurb').textContent = m ? (isAr ? m.blurb.ar : m.blurb.en) : '';
  };
  setTimeout(() => wrap.querySelector('#dr-idea')?.focus(), 80);
}


// Long-form: the honest arithmetic first. A runtime that the free provider cannot carry is shown
// with its real numbers and disabled, instead of a button that would fail an hour later.
async function longformDialog() {
  const isAr = (state.me?.locale || 'ar') === 'ar';
  const data = await api.get('/api/longform/options');
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="hint" style="margin-bottom:10px">${esc(localized({ ar: `المزوّد الحالي بيرجّع ${data.provider.clipSeconds} ثانية لكل مشهد، وعندك ${data.credits} كريدت.`, en: `The current provider returns about ${data.provider.clipSeconds} seconds per clip, and you have ${data.credits} credits.` }))}</div>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${data.options.map((o) => `
        <div class="card" style="display:flex;align-items:center;gap:10px;padding:10px 12px;${o.feasible ? '' : 'opacity:.75'}">
          <b style="min-width:64px">${o.minutes} ${esc(localized({ ar: 'دقيقة', en: 'min' }))}</b>
          <span class="card-sub" style="margin:0;flex:1">${o.clips} ${esc(localized({ ar: 'مشهد', en: 'shots' }))} · ${o.credits} ${esc(localized({ ar: 'كريدت', en: 'credits' }))} · ${esc(localized({ ar: `حوالي ${o.providerMinutes} دقيقة انتظار`, en: `about ${o.providerMinutes} min of queueing` }))}</span>
          <span class="tag ${o.feasible ? 'ok' : ''}">${o.feasible ? esc(localized({ ar: 'متاح', en: 'available' })) : esc(localized({ ar: 'مقفول', en: 'locked' }))}</span>
        </div>
        ${o.feasible ? '' : `<div class="hint" style="margin:-4px 0 4px 12px">${esc(o.reason ? (isAr ? o.reason.ar : o.reason.en) : '')}</div>`}
      `).join('')}
    </div>
    <div class="hint" style="margin-top:10px">${esc(localized({ ar: 'المشاهد بتتحفظ واحدة واحدة، فلو وقفت تقدر تكمّل من آخر مشهد خلص. مفيش فيلم كامل بيتسلّم قبل ما الملف يتصدّر فعلاً.', en: 'Scenes are saved one at a time, so a stop can be resumed from the last finished shot. No film is called finished until the file has actually been exported.' }))}</div>`;
  modal({
    title: localized({ ar: 'فيلم طويل', en: 'Long-form film' }),
    body: wrap,
    actions: [{ label: t('common.close'), kind: 'primary' }],
  });
}


// Character studio: one saved profile, one fixed description block, one reference still.
async function charactersDialog(projectId = null) {
  const isAr = (state.me?.locale || 'ar') === 'ar';
  const { characters } = await api.get('/api/characters');
  let project = null;
  if (projectId) {
    try { project = (await api.get(`/api/projects/${projectId}`)).project; } catch { project = null; }
  }
  // The form is bound to exactly one character: whichever row is selected. Nothing is copied from
  // another project, another character, or a previous session - an empty form stays empty.
  let editingId = null;
  const FIELDS = ['age', 'appearance', 'clothing', 'accessories', 'expression', 'movement', 'personality'];
  const wrap = document.createElement('div');
  // English values read left-to-right inside an Arabic page, and a long description must be visible
  // whole: every text box wraps and grows with its content instead of clipping it.
  const autosize = () => {
    wrap.querySelectorAll('textarea.ch-text').forEach((el) => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(320, Math.max(42, el.scrollHeight + 2))}px`;
    });
  };
  const fill = (c) => {
    editingId = c ? c.id : null;
    wrap.querySelector('#ch-name').value = c ? c.name : '';
    FIELDS.forEach((f) => { wrap.querySelector(`#ch-${f}`).value = c ? (c[f] || '') : ''; });
    const bound = wrap.querySelector('[data-binding]');
    bound.innerHTML = c
      ? `<b>${esc(localized({ ar: 'بتحرري', en: 'Editing' }))}: ${esc(c.name)}</b> · ${esc(localized({ ar: 'معرّف الشخصية', en: 'Character id' }))}: <code>${esc(c.id)}</code> · ${esc(localized({ ar: 'المشروع', en: 'Project' }))}: <code>${esc(c.projectId || (project ? project.id : '—'))}</code>`
      : `<b>${esc(localized({ ar: 'شخصية جديدة', en: 'New character' }))}</b> · ${esc(localized({ ar: 'الحقول فاضية', en: 'the fields are empty' }))} · ${esc(localized({ ar: 'المشروع', en: 'Project' }))}: <code>${esc(project ? project.id : '—')}</code>`;
    autosize();
    wrap.querySelectorAll('[data-edit]').forEach((b) => { b.classList.toggle('primary', b.dataset.edit === editingId); });
    const del = wrap.querySelector('#ch-remove-img');
    if (del) del.style.display = 'none';
  };
  wrap.innerHTML = `
    <div class="hint" style="margin-bottom:10px">${esc(localized({
      ar: `المشروع الحالي: ${project ? project.title : 'مفيش مشروع محدد — الشخصية بتتحفظ على حسابك بس'}`,
      en: `Current project: ${project ? project.title : 'none selected — the character is saved on your account only'}`,
    }))}</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
      ${characters.length ? characters.map((c) => `
        <div class="card" style="display:grid;grid-template-columns:44px minmax(0,1fr);gap:10px;padding:10px 12px;align-items:start" data-row="${esc(c.id)}">
          ${c.refUrl ? `<img src="${esc(c.refUrl)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:10px" />` : `<span class="tag">${esc(localized({ ar: 'بدون صورة', en: 'no still' }))}</span>`}
          <div style="min-width:0">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;justify-content:space-between">
              <b>${esc(c.name)}</b>
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                <button class="btn sm" data-edit="${esc(c.id)}">${esc(localized({ ar: 'تحرير', en: 'Edit' }))}</button>
                ${c.refUrl ? `<a class="btn sm" href="#/animate?image=${encodeURIComponent(c.refUrl)}">${esc(localized({ ar: 'حرّك الصورة دي', en: 'Animate this still' }))}</a>` : ''}
                <button class="btn sm ghost" data-del="${esc(c.id)}">${esc(t('common.delete'))}</button>
              </div>
            </div>
            <div class="card-sub" dir="ltr" style="margin:4px 0 0;direction:ltr;text-align:left;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(c.block || '')}</div>
            ${c.filmRefUrl ? `<div class="muted" dir="ltr" style="font-size:11.5px;direction:ltr;text-align:left;margin-top:4px;line-height:1.6;word-break:break-all">${esc(localized({ ar: 'المرجع المعتمد للفيلم', en: 'Approved film reference' }))}: <code>${esc(String(c.filmRefUrl).split('/media/').pop())}</code><br>${esc(localized({ ar: 'الهوية', en: 'identity' }))}: <code>${esc(String(c.refUrl || '').split('/media/').pop())}</code></div>` : ''}
          </div>
        </div>`).join('') : `<div class="hint">${esc(localized({ ar: 'مفيش شخصيات محفوظة بعد.', en: 'No saved characters yet.' }))}</div>`}
    </div>
    <div style="margin:16px 0 10px;padding-top:14px;border-top:1px solid #2a2f3a">
      <div data-binding class="hint" style="margin-bottom:8px"></div>
      <button class="btn sm" id="ch-new">${esc(localized({ ar: 'شخصية جديدة (فاضي)', en: 'New character (empty)' }))}</button>
    </div>
    <div class="field"><label class="label">${esc(localized({ ar: 'الاسم', en: 'Name' }))}</label><input class="input" id="ch-name" autocomplete="off" /></div>
    ${FIELDS.map((f) => `<div class="field"><label class="label">${esc(localized({
      ar: { age: 'السن', appearance: 'الشكل (بالإنجليزي)', clothing: 'الملابس', accessories: 'إكسسوارات', expression: 'تعبيرات الوجه', movement: 'طريقة الحركة', personality: 'الشخصية' }[f],
      en: { age: 'Age', appearance: 'Appearance (English)', clothing: 'Clothing', accessories: 'Accessories', expression: 'Facial expression', movement: 'Movement style', personality: 'Personality' }[f],
    }))}</label><textarea class="input ch-text" id="ch-${f}" dir="ltr" rows="1" autocomplete="off"></textarea></div>`).join('')}
    <div class="field"><label class="label">${esc(localized({ ar: 'صورة مرجعية (اختياري — بتتغير بس لو اخترتي صورة جديدة)', en: 'Reference still (optional — only replaced when you pick a new one)' }))}</label>
      <input id="ch-file" type="file" accept="image/png,image/jpeg,image/webp" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none" />
      <label for="ch-file" class="btn" id="ch-file-btn" style="width:100%;justify-content:center;cursor:pointer">${esc(localized({ ar: 'اختاري صورة للشخصية', en: 'Choose a still' }))}</label></div>
    <div class="hint">${esc(localized({ ar: 'الوصف بيتكتب مرة واحدة وبيتحقن زي ما هو في كل مشهد — إعادة الصياغة هي اللي بتخلي الشخصية تتغيّر بين اللقطات. الصورة المرجعية بتقلل الاختلاف ومش بتمنعه.', en: 'The description is written once and injected verbatim into every shot — paraphrasing is what makes a character drift. The reference still reduces drift; it does not prevent it.' }))}</div>`;
  const modalRef = modal({
    title: localized({ ar: 'استوديو الشخصيات', en: 'Character studio' }),
    body: wrap,
    actions: [
      { label: t('common.close'), kind: 'ghost' },
      {
        label: localized({ ar: 'احفظ', en: 'Save' }),
        kind: 'primary',
        onClick: async () => {
          const name = wrap.querySelector('#ch-name').value.trim();
          if (!name) { toast(localized({ ar: 'اكتب الاسم.', en: 'Write the name.' }), 'error'); return false; }
          const payload = { name };
          FIELDS.forEach((f) => { payload[f] = wrap.querySelector(`#ch-${f}`).value.trim(); });
          try {
            if (editingId) {
              // Only the selected character is written; the project and the still stay as they are.
              await api.put(`/api/characters/${editingId}`, payload);
              toast(localized({ ar: 'اتحفظت على الشخصية المحددة', en: 'Saved on the selected character' }), 'ok');
            } else {
              let refAssetId = null;
              const file = wrap.querySelector('#ch-file').files?.[0];
              if (file) {
                const buf = await file.arrayBuffer();
                const res = await fetch(`${window.__API_BASE__}/api/upload`, { method: 'POST', credentials: 'include', headers: { 'content-type': file.type || 'image/jpeg' }, body: buf });
                if (res.ok) refAssetId = (await res.json()).asset?.id || null;
              }
              await api.post('/api/characters', { ...payload, refAssetId, projectId: project ? project.id : null });
              toast(localized({ ar: 'الشخصية اتحفظت', en: 'Character saved' }), 'ok');
            }
            await charactersDialog(projectId);
          } catch (err) {
            toast(err.message, 'error');
            return false;
          }
          return true;
        },
      },
    ],
  });
  wrap.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => {
      const c = characters.find((x) => x.id === b.dataset.edit);
      if (!c) return;
      fill(c);
      wrap.querySelector('#ch-name').scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
  });
  wrap.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      try { await api.del(`/api/characters/${b.dataset.del}`); toast(localized({ ar: 'اتشالت', en: 'Removed' }), 'ok'); await charactersDialog(projectId); } catch (err) { toast(err.message, 'error'); }
    };
  });
  wrap.querySelector('#ch-new').onclick = () => { fill(null); wrap.querySelector('#ch-name').focus(); };
  wrap.querySelectorAll('textarea.ch-text').forEach((el) => { el.oninput = autosize; });
  const fileInput = wrap.querySelector('#ch-file');
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    if (f) wrap.querySelector('#ch-file-btn').textContent = f.name;
  };
  fill(null);
  return modalRef;
}
