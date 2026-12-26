// Admin dashboard. Every number on this page comes from a query against the live database: users,
// jobs, the credit ledger, provider configs. Nothing is seeded, and anything the runtime cannot
// measure is written as what it is instead of a made-up figure.

import { api } from '../api.js?v=my52nv7l';
import { esc } from '../ui.js?v=my52nv7l';
import { getLocale } from '../i18n.js?v=my52nv7l';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

const fmt = (n) => Number(n || 0).toLocaleString('en-US');

export async function renderAdmin(ctx) {
  const { view } = ctx;
  let data;
  try {
    data = await api.get('/api/admin/overview');
  } catch (err) {
    view.innerHTML = `<div class="card"><h2>${esc(L('لوحة الأدمن', 'Admin dashboard'))}</h2>
      <div class="notice blue" style="margin-top:10px"><b>${esc(err.code || 'FORBIDDEN')}</b>
      <div>${esc(err.message || String(err))}</div></div></div>`;
    return null;
  }

  const t = data.totals;
  const maxDay = Math.max(1, ...data.perDay.map((d) => d.jobs));

  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('لوحة الأدمن', 'Admin dashboard'))}</h2>
          <span class="pill">${esc(data.admin.email)}</span></div>
        <div class="grid cards" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">
          ${[
            [L('المستخدمين', 'Users'), fmt(t.users)],
            [L('المشاريع', 'Projects'), fmt(t.projects)],
            [L('مهام التوليد', 'Generation jobs'), fmt(t.jobs)],
            [L('ناجحة', 'Succeeded'), fmt(t.succeeded)],
            [L('فاشلة', 'Failed'), fmt(t.failed)],
            [L('كريدت متصرف', 'Credits spent'), fmt(t.creditsSpent)],
            [L('كريدت مرجّع', 'Credits refunded'), fmt(t.refundedCredits)],
            [L('الرصيد في الحسابات', 'Credits in accounts'), fmt(t.creditsInAccounts)],
          ].map(([label, value]) => `<div style="background:rgba(255,255,255,.03);border-radius:12px;padding:10px">
            <div class="muted" style="font-size:11.5px">${esc(label)}</div>
            <div style="font-size:20px;font-weight:800">${esc(value)}</div></div>`).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('التوليد آخر ٧ أيام', 'Generation, last 7 days'))}</h3></div>
        <div id="adm-chart" style="display:flex;align-items:flex-end;gap:6px;height:90px">
          ${data.perDay.map((d) => `<div title="${esc(d.day)}: ${d.jobs}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px">
            <div style="width:100%;background:linear-gradient(180deg,#8f6bff,#5b3fd6);border-radius:6px 6px 0 0;height:${Math.max(4, Math.round((d.jobs / maxDay) * 70))}px"></div>
            <small class="muted" style="font-size:9.5px">${esc(String(d.day).slice(5))}</small>
          </div>`).join('') || `<p class="muted" style="font-size:12.5px">${esc(L('مفيش مهام في آخر ٧ أيام.', 'No jobs in the last 7 days.'))}</p>`}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المستخدمين', 'Users'))}</h3>
          <input class="input" id="adm-search" placeholder="${esc(L('بحث بالإيميل أو الاسم', 'Search by email or name'))}" style="max-width:240px" /></div>
        <div id="adm-users"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المهام الفاشلة', 'Failed jobs'))}</h3></div>
        <div id="adm-jobs"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المزوّدين', 'Providers'))}</h3></div>
        <div id="adm-providers"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('سجل النظام', 'System log'))}</h3></div>
        <div id="adm-logs"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('حالة السيرفر', 'Server monitoring'))}</h3></div>
        <div id="adm-system" style="font-size:12.5px"></div>
      </div>
    </div>`;

  const renderUsers = (users) => {
    const el = view.querySelector('#adm-users');
    el.innerHTML = `
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr class="muted"><th style="text-align:start;padding:6px 4px">${esc(L('الإيميل', 'Email'))}</th>
          <th style="text-align:start;padding:6px 4px">${esc(L('الخطة', 'Plan'))}</th>
          <th style="text-align:start;padding:6px 4px">${esc(L('الرصيد', 'Credits'))}</th>
          <th style="text-align:start;padding:6px 4px">${esc(L('مشاريع', 'Projects'))}</th>
          <th style="text-align:start;padding:6px 4px">${esc(L('أدمن', 'Admin'))}</th>
          <th style="text-align:start;padding:6px 4px">${esc(L('تحكم', 'Actions'))}</th></tr></thead>
        <tbody>
        ${users.map((u) => `<tr style="border-top:1px solid rgba(255,255,255,.06)" data-user="${esc(u.id)}">
          <td style="padding:6px 4px">${esc(u.email)}<div class="muted" style="font-size:10.5px">${esc(u.name || '')}</div></td>
          <td style="padding:6px 4px">${esc(u.plan)}</td>
          <td style="padding:6px 4px;font-weight:700">${fmt(u.credits)}</td>
          <td style="padding:6px 4px">${fmt(u.projects)}</td>
          <td style="padding:6px 4px">${u.admin ? '✓' : '—'}</td>
          <td style="padding:6px 4px;display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn" data-grant="50" data-id="${esc(u.id)}" style="padding:3px 8px;font-size:11px">+50</button>
            <button class="btn" data-grant="-20" data-id="${esc(u.id)}" style="padding:3px 8px;font-size:11px">−20</button>
            <button class="btn" data-plan-cycle="1" data-id="${esc(u.id)}" data-plan="${esc(u.plan)}" style="padding:3px 8px;font-size:11px">${esc(L('تغيير الخطة', 'Change plan'))}</button>
            <button class="btn" data-toggle-admin="${u.admin ? 0 : 1}" data-id="${esc(u.id)}" style="padding:3px 8px;font-size:11px">${u.admin ? esc(L('شيل الأدمن', 'Remove admin')) : esc(L('خليه أدمن', 'Make admin'))}</button>
            <button class="btn" data-delete-user="1" data-id="${esc(u.id)}" data-email="${esc(u.email)}" style="padding:3px 8px;font-size:11px">${esc(L('امسح الحساب', 'Delete'))}</button>
          </td></tr>`).join('')}
        </tbody>
      </table>`;
    el.querySelectorAll('[data-grant]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api.post(`/api/admin/users/${btn.dataset.id}/credits`, { delta: Number(btn.dataset.grant), reason: 'admin-grant' });
          await loadUsers(view.querySelector('#adm-search').value);
        } catch (err) {
          btn.textContent = err.message || 'error';
        }
      };
    });
    el.querySelectorAll('[data-plan-cycle]').forEach((btn) => {
      btn.onclick = async () => {
        const order = ['free', 'starter', 'professional', 'business'];
        const next = order[(order.indexOf(btn.dataset.plan) + 1) % order.length];
        btn.disabled = true;
        try {
          await api.post(`/api/admin/users/${btn.dataset.id}/plan`, { plan: next });
          await loadUsers(view.querySelector('#adm-search').value);
        } catch (err) {
          btn.textContent = err.message || 'error';
        }
      };
    });
    el.querySelectorAll('[data-delete-user]').forEach((btn) => {
      btn.onclick = async () => {
        if (!window.confirm(L(`مسح حساب ${btn.dataset.email} وكل مشاريعه؟ مفيش رجوع.`, `Delete ${btn.dataset.email} and all their projects? This cannot be undone.`))) return;
        btn.disabled = true;
        try {
          await api.del(`/api/admin/users/${btn.dataset.id}`);
          await loadUsers(view.querySelector('#adm-search').value);
        } catch (err) {
          btn.textContent = err.message || 'error';
        }
      };
    });
    el.querySelectorAll('[data-toggle-admin]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api.post(`/api/admin/users/${btn.dataset.id}/admin`, { admin: btn.dataset.toggleAdmin === '1' });
          await loadUsers(view.querySelector('#adm-search').value);
        } catch (err) {
          btn.textContent = err.message || 'error';
        }
      };
    });
  };

  const loadUsers = async (q) => {
    const res = await api.get(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`).catch(() => ({ users: [] }));
    renderUsers(res.users);
  };

  const loadJobs = async () => {
    const res = await api.get('/api/admin/jobs?status=failed&limit=15').catch(() => ({ jobs: [] }));
    view.querySelector('#adm-jobs').innerHTML = res.jobs.length
      ? res.jobs.map((j) => `<div style="font-size:12px;padding:6px 0;border-top:1px solid rgba(255,255,255,.06)">
          <b>${esc(j.email || j.userId)}</b> · ${esc(j.type)} · ${fmt(j.credits)} ${esc(L('كريدت', 'credits'))}
          <span class="pill" style="margin-inline-start:6px">${j.refunded ? esc(L('اترجّع', 'refunded')) : esc(L('محتاج مراجعة', 'needs review'))}</span>
          <div class="muted" style="font-size:11px;direction:ltr;text-align:left">${esc(String(j.error || j.errorCode || '').slice(0, 200))}</div>
        </div>`).join('')
      : `<p class="muted" style="font-size:12.5px">${esc(L('مفيش مهام فاشلة.', 'No failed jobs.'))}</p>`;
  };

  const loadProviders = async () => {
    const res = await api.get('/api/admin/providers').catch(() => ({ providers: [] }));
    const el = view.querySelector('#adm-providers');
    el.innerHTML = res.providers.length
      ? res.providers.map((p) => `<div style="font-size:12px;padding:6px 0;border-top:1px solid rgba(255,255,255,.06)">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <b>${esc(p.provider)}</b> · ${esc(p.email || p.userId)} · <span class="pill">${esc(p.status)}</span>
            <button class="btn" data-ptest="${esc(p.id)}" style="padding:2px 8px;font-size:11px">${esc(L('اختبر', 'Test'))}</button>
            <button class="btn" data-pdel="${esc(p.id)}" style="padding:2px 8px;font-size:11px">${esc(L('امسح', 'Remove'))}</button>
            <span class="muted" data-pres="${esc(p.id)}" style="font-size:11px"></span>
          </div>
          ${p.lastError ? `<div class="muted" style="font-size:11px">${esc(String(p.lastError).slice(0, 160))}</div>` : ''}
        </div>`).join('')
      : `<p class="muted" style="font-size:12.5px">${esc(L('مفيش مزوّدين متصلين.', 'No providers connected.'))}</p>`;
    el.querySelectorAll('[data-ptest]').forEach((btn) => {
      btn.onclick = async () => {
        const resEl = el.querySelector(`[data-pres="${btn.dataset.ptest}"]`);
        btn.disabled = true;
        resEl.textContent = L('بيختبر…', 'testing…');
        try {
          const r = await api.post(`/api/admin/providers/${btn.dataset.ptest}/test`, {});
          resEl.textContent = r.ok ? L('شغال', 'works') : `${L('فشل', 'failed')}: ${r.detail || ''}`;
          await loadProviders();
        } catch (err) {
          resEl.textContent = err.message || 'error';
        }
      };
    });
    el.querySelectorAll('[data-pdel]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api.del(`/api/admin/providers/${btn.dataset.pdel}`);
          await loadProviders();
        } catch (err) {
          btn.textContent = err.message || 'error';
        }
      };
    });
  };

  const loadLogs = async () => {
    const res = await api.get('/api/admin/logs?limit=30').catch(() => ({ entries: [] }));
    view.querySelector('#adm-logs').innerHTML = res.entries.length
      ? res.entries.map((e) => `<div style="font-size:11.5px;padding:4px 0;border-top:1px solid rgba(255,255,255,.05);display:flex;gap:8px">
          <span class="muted" style="min-width:118px">${esc(String(e.at).replace('T', ' ').slice(0, 16))}</span>
          <span class="pill" style="min-width:96px">${esc(e.kind)}</span>
          <span style="flex:1;direction:ltr;text-align:left">${esc(String(e.detail).slice(0, 180))}</span>
        </div>`).join('')
      : `<p class="muted" style="font-size:12.5px">${esc(L('السجل فاضي.', 'The log is empty.'))}</p>`;
  };

  view.querySelector('#adm-system').innerHTML = `
    <div>${esc(L('وقت القياس', 'Measured at'))}: <b>${esc(data.system.measuredAt)}</b></div>
    <div>${esc(L('زمن قاعدة البيانات', 'Database round trip'))}: <b>${fmt(data.system.dbRoundTripMs)} ms</b></div>
    <div>${esc(L('بيئة التشغيل', 'Runtime'))}: <b>${esc(data.system.runtime)}</b></div>
    <div class="muted" style="margin-top:6px;line-height:1.7">${esc(L(
      'دي الأرقام اللي بيئة التشغيل بتسمح بقياسها فعلًا. الذاكرة والمعالج وحالة السيرفر الفيزيائي مش متاحة من هنا، فمش هنعرضها كأرقام.',
      'These are the numbers this runtime actually exposes. Memory, CPU and host health are not available here, so they are not shown as figures.',
    ))}</div>`;

  const search = view.querySelector('#adm-search');
  let timer = null;
  search.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => loadUsers(search.value.trim()), 350);
  };

  await Promise.all([loadUsers(''), loadJobs(), loadProviders(), loadLogs()]);
  return null;
}
