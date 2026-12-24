import { api } from '../api.js?v=my1ujbps';
import { t } from '../i18n.js?v=my1ujbps';
import { esc, icons, fmtDate, toast } from '../ui.js?v=my1ujbps';
import { createProjectDialog, state, navigate } from '../app.js?v=my1ujbps';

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
  view.querySelector('#hero-templates').onclick = () => navigate('/templates');
  const banner = view.querySelector('#banner-settings');
  if (banner) banner.onclick = () => navigate('/settings');
  view.querySelectorAll('.project-card').forEach((card) => {
    card.onclick = () => navigate(`/studio/${card.dataset.id}`);
  });
}
