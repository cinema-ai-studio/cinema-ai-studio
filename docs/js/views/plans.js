import { api } from '../api.js?v=my1xe7s4';
import { t, localized } from '../i18n.js?v=my1xe7s4';
import { esc, toast } from '../ui.js?v=my1xe7s4';
import { state, refreshMe } from '../app.js?v=my1xe7s4';

export async function renderPlans(ctx) {
  const { view } = ctx;
  const data = await api.get('/api/plans');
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
    </section>`;

  view.querySelectorAll('[data-plan]').forEach((btn) => {
    btn.onclick = async () => {
      try {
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
