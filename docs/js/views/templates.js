import { api } from '../api.js?v=my4zakn6';
import { t, localized, getLocale } from '../i18n.js?v=my4zakn6';
import { esc, toast } from '../ui.js?v=my4zakn6';
import { navigate } from '../app.js?v=my4zakn6';

export async function renderTemplates(ctx) {
  const { view } = ctx;
  const { templates } = await api.get('/api/templates');
  view.innerHTML = `
    <section>
      <h2 style="margin:0 0 6px;font-size:22px">${esc(t('templates.title'))}</h2>
      <p class="card-sub" style="margin:0 0 18px">${esc(t('templates.sub'))}</p>
      <div class="grid cards">
        ${templates.map((tpl) => `
          <article class="card pad-0 template-card fade-in" data-id="${esc(tpl.id)}">
            <div class="template-cover" style="background:${esc(tpl.gradient)}">
              <span>${esc(tpl.aspect)}</span>
            </div>
            <div class="template-body">
              <h4 style="margin:0;font-size:15px">${esc(localized(tpl.name))}</h4>
              <div class="project-meta"><span>${esc(t('templates.scenes', { n: tpl.scenes.length }))}</span></div>
              <button class="btn sm" data-use="${esc(tpl.id)}">${esc(t('templates.use'))}</button>
            </div>
          </article>`).join('')}
      </div>
    </section>`;

  view.querySelectorAll('[data-use]').forEach((btn) => {
    btn.onclick = async (event) => {
      event.stopPropagation();
      btn.disabled = true;
      try {
        const data = await api.post('/api/projects', {
          title: localized(templates.find((x) => x.id === btn.dataset.use).name),
          template: btn.dataset.use,
          locale: getLocale(),
        });
        toast(t('toast.projectCreated'), 'ok');
        navigate(`/studio/${data.project.id}`);
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    };
  });
}
