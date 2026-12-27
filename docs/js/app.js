import { api, ApiError } from './api.js?v=my66075t';
import { setLocale, t, getLocale } from './i18n.js?v=my66075t';
import { icons, esc, initials, toast } from './ui.js?v=my66075t';
import { renderAuth } from './views/auth.js?v=my66075t';
import { renderDashboard } from './views/dashboard.js?v=my66075t';
import { renderStudio } from './views/studio.js?v=my66075t';
import { renderTemplates } from './views/templates.js?v=my66075t';
import { renderSettings } from './views/settings.js?v=my66075t';
import { renderPlans } from './views/plans.js?v=my66075t';
import { renderVfx } from './views/vfx.js?v=my66075t';
import { renderTimeline } from './views/timeline.js?v=my66075t';
import { renderDubbing } from './views/dubbing.js?v=my66075t';
import { renderSound } from './views/sound.js?v=my66075t';
import { renderShorts } from './views/shorts.js?v=my66075t';
import { renderAds } from './views/ads.js?v=my66075t';
import { renderAdBuild } from './views/adbuild.js?v=my66075t';
import { renderAdmin } from './views/admin.js?v=my66075t';
import { renderQa } from './views/qa.js?v=my66075t';
import { renderAnimate } from './views/animate.js?v=my66075t';
import { renderLipsync } from './views/lipsync.js?v=my66075t';

export const state = {
  me: null,
  providers: { catalog: [], configs: [], connected: [] },
  projects: [],
  cleanup: null,
};

const appEl = document.getElementById('app');

export async function refreshMe() {
  try {
    const data = await api.get('/api/me');
    state.me = data.user;
    state.providers = { ...state.providers, configs: data.providers, connected: data.providers.map((p) => p.provider) };
    setLocale(state.me.locale || getLocale());
    return state.me;
  } catch (err) {
    state.me = null;
    return null;
  }
}

export async function loadProviders() {
  const data = await api.get('/api/providers');
  state.providers = data;
  return data;
}

export async function loadProjects() {
  const data = await api.get('/api/projects');
  state.projects = data.projects;
  return data.projects;
}

export function navigate(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = `#${path}`;
}

export function rerender() {
  render();
}

function parseRoute() {
  // A query string can ride on the hash (#/animate?image=...), so it is split off before the route.
  const hash = location.hash.replace(/^#/, '') || '/dashboard';
  const [pathPart, queryPart] = hash.split('?');
  const [path, id] = pathPart.split('/').filter(Boolean);
  return { name: path || 'dashboard', id: id || null, query: new URLSearchParams(queryPart || ''), raw: hash };
}

const NAV = [
  { id: 'dashboard', icon: icons.dashboard, path: '/dashboard' },
  { id: 'templates', icon: icons.templates, path: '/templates' },
  { id: 'vfx', icon: icons.studio || icons.templates, path: '/vfx' },
  { id: 'timeline', icon: icons.templates, path: '/timeline' },
  { id: 'dubbing', icon: icons.studio || icons.templates, path: '/dubbing' },
  { id: 'sound', icon: icons.studio || icons.templates, path: '/sound' },
  { id: 'shorts', icon: icons.templates, path: '/shorts' },
  { id: 'ads', icon: icons.studio || icons.templates, path: '/ads' },
  { id: 'animate', icon: icons.film || icons.studio || icons.templates, path: '/animate' },
  { id: 'lipsync', icon: icons.studio || icons.templates, path: '/lipsync', locked: true },
  { id: 'settings', icon: icons.settings, path: '/settings' },
  { id: 'plans', icon: icons.plans, path: '/plans' },
  { id: 'admin', icon: icons.settings, path: '/admin' },
  { id: 'qa', icon: icons.templates, path: '/qa' },
];

function shell(route, contentEl) {
  const me = state.me;
  const connected = state.providers.connected?.length || 0;
  appEl.innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="brand">
          <div class="brand-mark">C</div>
          <div class="brand-text">CINEMA AI<br /><small>STUDIO</small></div>
        </div>
        <nav class="nav">
          ${NAV.map(
            (item) => `<a class="nav-item ${route.name === item.id || (route.name === 'studio' && item.id === 'dashboard') ? 'active' : ''}" href="#${item.path}">
              ${item.icon}<span>${esc(t(`nav.${item.id}`))}</span>${item.locked ? ` <small style="color:#ff8f8f;font-size:10px">${esc(t('nav.locked'))}</small>` : ''}</a>`
          ).join('')}
        </nav>
        <button class="btn primary" id="new-project-btn">${icons.plus}<span>${esc(t('nav.newProject'))}</span></button>
        <div class="sidebar-foot">
          <div class="credit-card">
            <span>${esc(t('plans.balance'))}</span>
            <b>${me?.credits ?? 0} <small style="font-size:11px;color:var(--muted)">${esc(t('common.credits'))}</small></b>
            <div class="credit-bar"><i style="width:${Math.min(100, ((me?.credits ?? 0) / 60) * 100)}%"></i></div>
            <span>${connected ? `${connected} ${esc(t('dash.stats.providers'))}` : esc(t('settings.none'))}</span>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <div class="avatar">${esc(initials(me?.name || me?.email))}</div>
            <div style="min-width:0;flex:1">
              <div style="font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(me?.name || '')}</div>
              <div style="font-size:10.5px;color:var(--muted-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(me?.email || '')}</div>
            </div>
            <button class="icon-btn" id="logout-btn" title="${esc(t('nav.logout'))}">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 17l5-5-5-5M20 12H9M12 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6"/></svg>
            </button>
          </div>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn mobile-nav" id="menu-btn">${icons.menu}</button>
          <h1 id="page-title">${esc(pageTitle(route))}</h1>
          <div class="spacer"></div>
          <span class="pill ${connected ? 'ok' : 'warn'} dot">${connected ? esc(t('settings.connected')) : esc(t('settings.none'))}</span>
          <span class="pill"><b>${me?.credits ?? 0}</b> ${esc(t('common.credits'))}</span>
          <button class="icon-btn" id="lang-btn" title="${esc(t('common.language'))}">${icons.globe}</button>
        </header>
        <main class="content" id="view"></main>
      </div>
    </div>`;
  const view = document.getElementById('view');
  if (contentEl) view.appendChild(contentEl);
  document.getElementById('logout-btn').onclick = async () => {
    await api.post('/api/auth/logout');
    state.me = null;
    navigate('/login');
  };
  document.getElementById('lang-btn').onclick = async () => {
    const next = getLocale() === 'ar' ? 'en' : 'ar';
    setLocale(next);
    if (state.me) {
      state.me.locale = next;
      try {
        await api.put('/api/me', { locale: next });
      } catch {}
    }
    render();
  };
  document.getElementById('menu-btn').onclick = () => {
    document.getElementById('sidebar').classList.toggle('open');
  };
  document.getElementById('new-project-btn').onclick = () => createProjectDialog();
  return view;
}

function pageTitle(route) {
  if (route.name === 'studio') return t('nav.studio');
  return t(`nav.${route.name}`) || t('nav.dashboard');
}

export async function createProjectDialog() {
  const { modal } = await import('./ui.js');
  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="field"><label class="label">${esc(t('project.newTitle'))}</label>
      <input class="input" id="np-title" placeholder="${esc(t('project.untitled'))}" /></div>
    <div class="field"><label class="label">${esc(t('studio.aspect'))}</label>
      <select class="select" id="np-aspect">
        <option value="16:9">16:9</option><option value="9:16">9:16</option>
        <option value="1:1">1:1</option><option value="4:5">4:5</option><option value="21:9">21:9</option>
      </select></div>`;
  const m = modal({
    title: t('nav.newProject'),
    body: wrapper,
    actions: [
      { label: t('common.cancel'), kind: 'ghost' },
      {
        label: t('project.create'),
        kind: 'primary',
        onClick: async () => {
          const title = wrapper.querySelector('#np-title').value.trim() || t('project.untitled');
          const aspect = wrapper.querySelector('#np-aspect').value;
          const data = await api.post('/api/projects', { title, aspect, locale: getLocale() });
          toast(t('toast.projectCreated'), 'ok');
          navigate(`/studio/${data.project.id}`);
          return true;
        },
      },
    ],
  });
  setTimeout(() => wrapper.querySelector('#np-title')?.focus(), 60);
  return m;
}

async function render() {
  if (state.cleanup) {
    try {
      state.cleanup();
    } catch {}
    state.cleanup = null;
  }
  const route = parseRoute();
  if (!state.me) {
    await refreshMe();
  }
  if (!state.me) {
    renderAuth(appEl, render);
    return;
  }
  if (!state.providers.catalog.length) {
    try {
      await loadProviders();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        state.me = null;
        return render();
      }
    }
  }
  if (route.name === 'login' || route.name === 'register' || route.name === '') {
    navigate('/dashboard');
    return;
  }
  const view = shell(route);
  const ctx = { view, route, render, navigate, state };
  try {
    if (route.name === 'dashboard') await renderDashboard(ctx);
    else if (route.name === 'templates') await renderTemplates(ctx);
    else if (route.name === 'settings') await renderSettings(ctx);
    else if (route.name === 'plans') await renderPlans(ctx);
    else if (route.name === 'vfx') await renderVfx(ctx);
    else if (route.name === 'timeline') await renderTimeline(ctx);
    else if (route.name === 'dubbing') await renderDubbing(ctx);
    else if (route.name === 'sound') await renderSound(ctx);
    else if (route.name === 'shorts') await renderShorts(ctx);
    else if (route.name === 'ads') await renderAds(ctx);
    else if (route.name === 'adbuild') await renderAdBuild(ctx);
    else if (route.name === 'admin') await renderAdmin(ctx);
    else if (route.name === 'qa') await renderQa(ctx);
    else if (route.name === 'animate') await renderAnimate(ctx);
    else if (route.name === 'lipsync') await renderLipsync(ctx);
    else if (route.name === 'studio') await renderStudio(ctx);
    else navigate('/dashboard');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      state.me = null;
      return render();
    }
    view.innerHTML = `<div class="notice red"><b>${esc(t('common.error'))}</b><div>${esc(err.message)}</div></div>`;
  }
}

window.addEventListener('hashchange', () => render());
window.addEventListener('DOMContentLoaded', () => render());
if (document.readyState !== 'loading') render();
