import { api } from '../api.js?v=my4h4ady';
import { t, localized } from '../i18n.js?v=my4h4ady';
import { esc, toast, modal } from '../ui.js?v=my4h4ady';
import { state, loadProviders } from '../app.js?v=my4h4ady';

export async function renderSettings(ctx) {
  const { view } = ctx;
  const data = await loadProviders();
  const configs = new Map(data.configs.map((c) => [c.provider, c]));

  view.innerHTML = `
    <section>
      <h2 style="margin:0 0 6px;font-size:22px">${esc(t('settings.title'))}</h2>
      <p class="card-sub" style="margin:0 0 14px">${esc(t('settings.sub'))}</p>
      <div class="notice blue"><div>${esc(t('settings.encrypted'))}</div></div>
      <div class="grid" style="grid-template-columns:1fr;margin-top:16px">
        ${data.catalog.map((provider) => {
          const conf = configs.get(provider.id);
          if (provider.disabled) {
            return `
          <article class="card provider-card is-off fade-in" data-provider="${esc(provider.id)}">
            <div class="provider-head">
              <div>
                <div class="card-title">${esc(localized(provider.name))}
                  <span class="tag red">${esc(t('settings.off'))}</span>
                  ${provider.needsCard ? `<span class="tag amber">${esc(t('settings.needsCard'))}</span>` : ''}
                </div>
                <p class="card-sub">${esc(localized(provider.summary))}</p>
              </div>
              <div class="spacer"></div>
              ${provider.docs ? `<a class="btn sm ghost" href="${esc(provider.docs)}" target="_blank" rel="noreferrer">${esc(t('settings.docs'))}</a>` : ''}
            </div>
            <div class="notice red" style="font-size:12px">${esc(localized(provider.disabledReason || provider.summary))}</div>
            <div class="provider-actions">
              <button class="btn sm" disabled>${esc(t('settings.connect'))}</button>
            </div>
          </article>`;
          }
          const status = conf?.status || 'none';
          const tagClass = status === 'connected' ? 'green' : status === 'error' ? 'red' : 'amber';
          const tagLabel = status === 'connected' ? t('settings.connected') : status === 'error' ? t('settings.error') : conf ? t('settings.unverified') : t('settings.notConfigured');
          return `
          <article class="card provider-card fade-in" data-provider="${esc(provider.id)}">
            <div class="provider-head">
              <div>
                <div class="card-title">${esc(localized(provider.name))}
                  <span class="tag ${tagClass}">${esc(tagLabel)}</span>
                  ${provider.needsCard ? `<span class="tag amber">${esc(t('settings.needsCard'))}</span>` : `<span class="tag green">${esc(t('settings.free'))}</span>`}
                </div>
                <p class="card-sub">${esc(localized(provider.summary))}</p>
              </div>
              <div class="spacer"></div>
              ${provider.docs ? `<a class="btn sm ghost" href="${esc(provider.docs)}" target="_blank" rel="noreferrer">${esc(t('settings.docs'))}</a>` : ''}
            </div>
            ${provider.id === 'huggingface_space' ? `<div class="notice blue" style="font-size:12px"><b>${esc(t('settings.howto'))}</b><div>${esc(t('settings.hfHowto'))}</div></div>` : ''}
            <div class="provider-fields">
              ${provider.fields.map((field) => {
                const value = conf?.config?.[field.key] ?? field.default ?? '';
                const label = `<label class="label">${esc(localized(field.label))}${field.required ? ' *' : ''}</label>`;
                if (field.type === 'select') {
                  return `<div class="field">${label}<select class="select" data-field="${esc(field.key)}">
                    ${field.options.map((opt) => `<option value="${esc(opt)}" ${String(value) === String(opt) ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
                  </select>${field.help ? `<span class="hint">${esc(localized(field.help))}</span>` : ''}</div>`;
                }
                if (field.type === 'textarea') {
                  return `<div class="field">${label}<textarea class="textarea" data-field="${esc(field.key)}" style="min-height:70px">${esc(value)}</textarea></div>`;
                }
                return `<div class="field">${label}<input class="input" type="${field.type === 'password' ? 'password' : 'text'}"
                  data-field="${esc(field.key)}" value="${esc(value)}" placeholder="${esc(field.placeholder || '')}" autocomplete="off" />
                  ${field.help ? `<span class="hint">${esc(localized(field.help))}</span>` : ''}</div>`;
              }).join('')}
            </div>
            ${conf?.lastError ? `<div class="notice red" style="font-size:12px">${esc(conf.lastError)}</div>` : ''}
            <div class="provider-actions">
              <button class="btn primary sm" data-action="save">${esc(t('settings.connect'))}</button>
              <button class="btn sm" data-action="test" ${conf ? '' : 'disabled'}>${esc(t('settings.test'))}</button>
              ${conf ? `<button class="btn sm danger" data-action="disconnect">${esc(t('settings.disconnect'))}</button>` : ''}
            </div>
          </article>`;
        }).join('')}
      </div>
    </section>`;

  view.querySelectorAll('.provider-card').forEach((card) => {
    const providerId = card.dataset.provider;
    const collect = () => {
      const config = {};
      card.querySelectorAll('[data-field]').forEach((el) => {
        config[el.dataset.field] = el.value;
      });
      return config;
    };
    const saveBtn = card.querySelector('[data-action=save]');
    if (!saveBtn) return; // locked row (provider switched off on purpose)
    saveBtn.onclick = async () => {
      try {
        await api.put(`/api/providers/${providerId}`, { config: collect() });
        toast(t('settings.saved'), 'ok');
        await renderSettings(ctx);
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    const testBtn = card.querySelector('[data-action=test]');
    if (testBtn) {
      testBtn.onclick = async () => {
        testBtn.disabled = true;
        try {
          const result = await api.post(`/api/providers/${providerId}/test`, {});
          toast(t('settings.tested', { msg: result.message }), result.ok ? 'ok' : 'error');
          await renderSettings(ctx);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          testBtn.disabled = false;
        }
      };
    }
    const disconnectBtn = card.querySelector('[data-action=disconnect]');
    if (disconnectBtn) {
      disconnectBtn.onclick = () => {
        modal({
          title: t('settings.disconnect'),
          body: `<p>${esc(localized(state.providers.catalog.find((p) => p.id === providerId)?.name))}</p>`,
          actions: [
            { label: t('common.cancel'), kind: 'ghost' },
            {
              label: t('settings.disconnect'),
              kind: 'danger',
              onClick: async () => {
                await api.del(`/api/providers/${providerId}`);
                toast(t('toast.deleted'), 'ok');
                await renderSettings(ctx);
              },
            },
          ],
        });
      };
    }
  });
}
