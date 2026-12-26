import { api } from '../api.js?v=my525gjf';
import { t, localized } from '../i18n.js?v=my525gjf';
import { esc, toast } from '../ui.js?v=my525gjf';
import { state, refreshMe } from '../app.js?v=my525gjf';

export async function renderPlans(ctx) {
  const { view } = ctx;
  const data = await api.get('/api/plans');
  const usage = await api.get('/api/usage?limit=25').catch(() => null);
  const refs = await api.get('/api/referrals').catch(() => null);
  const inv = await api.get('/api/invoices').catch(() => null);
  view.innerHTML = `
    <section>
      <h2 style="margin:0 0 6px;font-size:22px">${esc(t('plans.title'))}</h2>
      <p class="card-sub" style="margin:0 0 18px">${esc(t('plans.sub'))}</p>
      <div class="card" style="display:flex;align-items:center;gap:16px;margin-bottom:18px">
        <div><span class="label" style="margin:0">${esc(t('plans.balance'))}</span>
          <div style="font-size:26px;font-weight:800">${data.credits} <small style="font-size:12px;color:var(--muted)">${esc(t('common.credits'))}</small></div></div>
        <div class="spacer" style="flex:1"></div>
        <button class="btn primary" id="claim-credits">${esc(localized({ ar: 'خد كريدت الشهر المجاني', en: 'Claim this month\'s free credits' }))}</button>
        <span class="tag violet">${esc(t('plans.current'))}: ${esc(data.current)}</span>
      </div>
      <div class="notice blue"><b>${esc(t('error.PAYMENT_NOT_CONNECTED'))}</b><div>${esc(t('plans.noPayment'))}</div></div>
      <div class="grid cards" style="margin-top:16px">
        ${data.plans.map((plan) => `
          <article class="card plan-card ${plan.id === data.current ? 'current' : ''}">
            <div style="display:flex;align-items:center;gap:8px">
              <h4 style="margin:0;font-size:16px">${esc(localized(plan.name))}</h4>
              <div class="spacer" style="flex:1"></div>
              ${plan.id === data.current ? `<span class="tag green">${esc(t('plans.currentPlan'))}</span>` : ''}
            </div>
            <div class="plan-price">${plan.price ? `$${plan.price}` : '0'}<small>${esc(t('plans.month'))}</small></div>
            <div class="project-meta">${plan.credits} ${esc(t('common.credits'))}</div>
            <ul class="plan-features">${(plan.features.ar && state.me?.locale === 'en' ? plan.features.en : plan.features.ar).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
            <button class="btn ${plan.id === data.current ? 'ghost' : 'primary'}" data-plan="${esc(plan.id)}" ${plan.id === data.current ? 'disabled' : ''}>${esc(t('plans.upgrade'))}</button>
          </article>`).join('')}
      </div>
      ${refs ? `
      <section class="card" style="margin-top:18px">
        <div class="card-head"><h3>${esc(localized({ ar: 'الإحالات', en: 'Referrals' }))}</h3>
          <span class="pill">${esc(localized({ ar: `مكافأة ${refs.reward} كريدت لكل طرف`, en: `${refs.reward} credits for each side` }))}</span></div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px">
          <span class="label" style="margin:0">${esc(localized({ ar: 'كودك', en: 'Your code' }))}</span>
          <code id="ref-code" style="background:rgba(255,255,255,.06);padding:4px 8px;border-radius:8px">${esc(refs.code)}</code>
          <button class="btn" id="ref-copy" style="padding:4px 10px;font-size:11.5px">${esc(localized({ ar: 'انسخي اللينك', en: 'Copy the link' }))}</button>
          <span class="muted">${esc(localized({ ar: 'اتكسب', en: 'Earned' }))}: <b>${refs.earned}</b></span>
        </div>
        <div style="margin-top:10px;font-size:12px">
          ${refs.invited.length ? refs.invited.map((i) => `<div style="padding:5px 0;border-top:1px solid rgba(255,255,255,.06)">
            ${esc(i.email || '—')} · <span class="pill">${esc(i.status === 'rewarded' ? localized({ ar: 'اتكافأت', en: 'rewarded' }) : localized({ ar: 'مستنية أول توليد', en: 'waiting for first generation' }))}</span>
            ${i.reward ? ` · +${i.reward}` : ''}</div>`).join('')
          : `<p class="muted">${esc(localized({ ar: 'مفيش إحالات لحد الآن.', en: 'No referrals yet.' }))}</p>`}
        </div>
      </section>` : ''}
      ${inv ? `
      <section class="card" style="margin-top:18px">
        <div class="card-head"><h3>${esc(localized({ ar: 'الفواتير', en: 'Invoices' }))}</h3></div>
        ${inv.invoices.length ? `<table style="width:100%;font-size:12px"><tbody>
          ${inv.invoices.map((i) => `<tr style="border-top:1px solid rgba(255,255,255,.06)"><td style="padding:6px 4px">${esc(i.id)}</td><td>${esc(i.plan)}</td><td>${(i.amountCents / 100).toFixed(2)} ${esc(i.currency.toUpperCase())}</td><td>${esc(i.status)}</td></tr>`).join('')}
        </tbody></table>` : `<p class="muted" style="font-size:12.5px;line-height:1.8">${esc(localized(inv.note))}</p>`}
        ${inv.planHistory.length ? `<div class="muted" style="font-size:11.5px;margin-top:8px">${esc(localized({ ar: 'تغييرات الخطة', en: 'Plan changes' }))}: ${inv.planHistory.map((h) => esc(h.reason)).join(' · ')}</div>` : ''}
      </section>` : ''}
      ${usage ? `
      <section class="card" style="margin-top:18px">
        <div class="card-head"><h3>${esc(localized({ ar: 'سجل الاستخدام', en: 'Usage log' }))}</h3>
          <span class="pill">${esc(String(usage.events.length))}</span></div>
        <div style="display:flex;gap:22px;flex-wrap:wrap;font-size:13px;margin-bottom:12px">
          <div><span class="label" style="margin:0">${esc(localized({ ar: 'اتصرف', en: 'Spent' }))}</span><b>${usage.spent}</b></div>
          <div><span class="label" style="margin:0">${esc(localized({ ar: 'اترجّع', en: 'Refunded' }))}</span><b>${usage.refunded}</b></div>
          <div><span class="label" style="margin:0">${esc(localized({ ar: 'الرصيد', en: 'Balance' }))}</span><b>${usage.credits}</b></div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead><tr style="color:var(--muted)">
            <th style="text-align:start;padding:6px 4px">${esc(localized({ ar: 'الوقت', en: 'When' }))}</th>
            <th style="text-align:start;padding:6px 4px">${esc(localized({ ar: 'السبب', en: 'Reason' }))}</th>
            <th style="text-align:start;padding:6px 4px">${esc(localized({ ar: 'التغيير', en: 'Change' }))}</th>
          </tr></thead>
          <tbody>
            ${usage.events.map((e) => `<tr style="border-top:1px solid rgba(255,255,255,.06)">
              <td style="padding:6px 4px;color:var(--muted)">${esc(String(e.at).replace('T', ' ').slice(0, 16))}</td>
              <td style="padding:6px 4px">${esc(e.reason)}</td>
              <td style="padding:6px 4px;font-weight:700;color:${e.delta < 0 ? '#ff9b9b' : '#7ee2a8'}">${e.delta > 0 ? '+' : ''}${e.delta}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        ${usage.events.length ? '' : `<p class="muted" style="font-size:12.5px">${esc(localized({ ar: 'مفيش حركة كريدت على الحساب لحد الآن.', en: 'No credit movement on this account yet.' }))}</p>`}
      </section>` : ''}
    </section>`;

  const claim = document.getElementById('claim-credits');
  if (claim) {
    claim.onclick = async () => {
      claim.disabled = true;
      try {
        const res = await api.post('/api/credits/claim', {});
        toast(localized({ ar: `تم إضافة ${res.granted} كريدت`, en: `${res.granted} credits added` }), 'ok');
        await refreshMe();
        await renderPlans(ctx);
      } catch (err) {
        toast(err.message, 'error');
        claim.disabled = false;
      }
    };
  }

  view.querySelectorAll('[data-plan]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api.post(`/api/plans/${btn.dataset.plan}/upgrade`, {});
      } catch (err) {
        const { modal } = await import('../ui.js');
        modal({
          title: t('error.PAYMENT_NOT_CONNECTED'),
          body: `<div class="notice blue"><div>${esc(err.message)}</div></div>`,
          actions: [{ label: t('common.close'), kind: 'primary' }],
        });
      }
    };
  });
}
