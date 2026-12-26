import { api } from '../api.js?v=my52skzf';
import { t, localized } from '../i18n.js?v=my52skzf';
import { esc, toast, modal } from '../ui.js?v=my52skzf';
import { state, loadProviders } from '../app.js?v=my52skzf';

export async function renderSettings(ctx) {
  const { view } = ctx;
  const data = await loadProviders();
  const twofa = await api.get('/api/auth/2fa').catch(() => ({ enabled: false }));
  const configs = new Map(data.configs.map((c) => [c.provider, c]));

  view.innerHTML = `
    <section>
      <h2 style="margin:0 0 6px;font-size:22px">${esc(t('settings.title'))}</h2>
      <p class="card-sub" style="margin:0 0 14px">${esc(t('settings.sub'))}</p>
      <div class="notice blue"><div>${esc(t('settings.encrypted'))}</div></div>
      <div class="card" style="margin-top:14px">
        <div class="card-head"><h3>${esc(localized({ ar: 'التحقق بخطوتين', en: 'Two-factor authentication' }))}</h3>
          <span class="pill">${twofa.enabled ? esc(localized({ ar: 'مفعّل', en: 'On' })) : esc(localized({ ar: 'مقفول', en: 'Off' }))}</span></div>
        <p class="muted" style="font-size:12.5px;line-height:1.8;margin:0">
          ${esc(localized({ ar: 'كود ٦ أرقام من تطبيق مصادقة (Google Authenticator أو أي تطبيق TOTP). الحساب مش هيفتح بالباسورد لوحده لما يكون مفعّل.', en: 'A 6-digit code from an authenticator app (Google Authenticator or any TOTP app). The password alone will not open the account once this is on.' }))}
        </p>
        <div id="twofa-box" style="margin-top:10px;font-size:12.5px"></div>
      </div>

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
                ${provider.terms ? `<p class="hint" style="font-size:11.5px;margin:4px 0 0">${esc(localized(provider.terms))}${provider.terms.url ? ` · <a href="${esc(provider.terms.url)}" target="_blank" rel="noreferrer">${esc(t('settings.docs'))}</a>` : ''}</p>` : ''}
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
                ${provider.terms ? `<p class="hint" style="font-size:11.5px;margin:4px 0 0">${esc(localized(provider.terms))}${provider.terms.url ? ` · <a href="${esc(provider.terms.url)}" target="_blank" rel="noreferrer">${esc(t('settings.docs'))}</a>` : ''}</p>` : ''}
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

  // --- two-factor setup / disable: the secret is shown once and the code is checked by the server
  const box = view.querySelector('#twofa-box');
  if (box) {
    const renderState = (st) => {
      if (st.stage === 'setup') {
        box.innerHTML = `
          <div class="notice blue" style="font-size:12px;line-height:1.8">
            <div>${esc(localized({ ar: 'السر (اكتبيه في التطبيق مرة واحدة):', en: 'Secret (type it into the app once):' }))} <code style="user-select:all">${esc(st.secret)}</code></div>
            <div style="direction:ltr;text-align:left;font-size:11px;margin-top:4px;word-break:break-all">${esc(st.otpauth)}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">
            <input class="input" id="twofa-code" maxlength="6" inputmode="numeric" placeholder="000000" style="max-width:140px" />
            <button class="btn primary" id="twofa-enable">${esc(localized({ ar: 'تأكيد وتفعيل', en: 'Confirm and turn on' }))}</button>
            <span class="muted" id="twofa-msg"></span>
          </div>`;
        box.querySelector('#twofa-enable').onclick = async () => {
          const msg = box.querySelector('#twofa-msg');
          try {
            await api.post('/api/auth/2fa/enable', { code: box.querySelector('#twofa-code').value.trim() });
            msg.textContent = localized({ ar: 'اتفعّل', en: 'Enabled' });
            renderState({ stage: 'on' });
          } catch (err) { msg.textContent = err.message || 'error'; }
        };
      } else if (st.stage === 'on') {
        box.innerHTML = `
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <input class="input" id="twofa-off-code" maxlength="6" inputmode="numeric" placeholder="000000" style="max-width:140px" />
            <button class="btn" id="twofa-disable">${esc(localized({ ar: 'اقفلي التحقق', en: 'Turn it off' }))}</button>
            <span class="muted" id="twofa-msg"></span>
          </div>`;
        box.querySelector('#twofa-disable').onclick = async () => {
          const msg = box.querySelector('#twofa-msg');
          try {
            await api.post('/api/auth/2fa/disable', { code: box.querySelector('#twofa-off-code').value.trim() });
            msg.textContent = localized({ ar: 'اتقفل', en: 'Off' });
            renderState({ stage: 'off' });
          } catch (err) { msg.textContent = err.message || 'error'; }
        };
      } else {
        box.innerHTML = `<button class="btn" id="twofa-start">${esc(localized({ ar: 'فعّلي التحقق بخطوتين', en: 'Turn on two-factor' }))}</button>`;
        box.querySelector('#twofa-start').onclick = async () => {
          try {
            const res = await api.post('/api/auth/2fa/setup', {});
            renderState({ stage: 'setup', secret: res.secret, otpauth: res.otpauth });
          } catch (err) { box.textContent = err.message || 'error'; }
        };
      }
    };
    renderState({ stage: twofa.enabled ? 'on' : 'off' });
  }
}
