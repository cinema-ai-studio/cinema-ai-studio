import { api } from '../api.js?v=my1xvwwu';
import { t, localized } from '../i18n.js?v=my1xvwwu';
import { esc, icons, fmtDate, toast, modal } from '../ui.js?v=my1xvwwu';
import { createProjectDialog, state, navigate } from '../app.js?v=my1xvwwu';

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
            const { plan } = await api.post('/api/formats/plan', { topic, topicEnglish, format, aspect, voice });
            const { project } = await api.post('/api/projects', {
              title: topic, aspect: plan.aspect, template: format, scenes: plan.scenes, locale: isAr ? 'ar' : 'en',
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
