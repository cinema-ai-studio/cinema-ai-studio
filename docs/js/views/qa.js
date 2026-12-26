// The quality report page: runs the checks on a real project, shows where each problem is, and fixes
// the ones that can be fixed from here. The report is regenerated after every fix, so the user sees the
// same measurement change rather than a green tick that came from a button press.

import { api } from '../api.js?v=my4xalj0';
import { esc } from '../ui.js?v=my4xalj0';
import { getLocale } from '../i18n.js?v=my4xalj0';
import { runQualityChecks } from '../qa.js?v=my4xalj0';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);
const SIZES = { '9:16': [720, 1280], '1:1': [1080, 1080], '16:9': [1280, 720] };

const STATUS_STYLE = {
  pass: { color: '#7ee2a8', label: { ar: 'سليم', en: 'Pass' } },
  warn: { color: '#ffcc66', label: { ar: 'تحذير', en: 'Warning' } },
  fail: { color: '#ff8f8f', label: { ar: 'مشكلة', en: 'Problem' } },
  skip: { color: '#8b8b9a', label: { ar: 'مش متاح', en: 'Not measured' } },
};

export async function renderQa(ctx) {
  const { view, route } = ctx;
  const projectId = route.id;
  if (!projectId) {
    view.innerHTML = `<div class="card"><p>${esc(L('افتحي مشروع الأول.', 'Open a project first.'))}</p></div>`;
    return null;
  }
  const data = await api.get(`/api/projects/${projectId}`);
  const project = data.project;
  const [w, h] = SIZES[project.aspect] || SIZES['9:16'];
  const tracks = [...(project.settings?.musicTracks || []), ...(project.settings?.audioTracks || [])];

  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('فحص الجودة قبل التصدير', 'Quality check before export'))}</h2>
          <span class="pill">${esc(project.title)}</span></div>
        <p class="muted" style="font-size:12.5px;line-height:1.8;margin:0">
          ${esc(L(
            'الفحص بيقرا المقاطع فعليًا ويفكّ الصوت ويقارن الترجمة بالتعليق. الفحوصات اللي بتتقاس بتتقاس على الملف نفسه، والفحوصات الاستدلالية مكتوب جنبها إنها استدلال.',
            'The checks load the clips, decode the audio and compare the subtitles with the narration. Measured checks are measured on the file itself; heuristic checks say so next to them.',
          ))}
        </p>
        <div style="margin-top:12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn primary" id="qa-run">${esc(L('افحصي المشروع', 'Run the checks'))}</button>
          <span class="muted" id="qa-progress" style="font-size:12.5px"></span>
        </div>
      </div>
      <div id="qa-summary"></div>
      <div id="qa-report"></div>
    </div>`;

  const progressEl = view.querySelector('#qa-progress');
  const reportEl = view.querySelector('#qa-report');
  const summaryEl = view.querySelector('#qa-summary');

  const runChecks = async () => {
    reportEl.innerHTML = '';
    summaryEl.innerHTML = '';
    progressEl.textContent = L('بيشتغل…', 'Running…');
    const plan = {
      width: w, height: h, fps: 30, aspect: project.aspect,
      scenes: (project.scenes || []).map((s, i) => ({
        id: s.id, index: i, videoUrl: s.videoUrl || null, imageUrl: s.imageUrl || null,
        duration: Number(s.duration) || 3, voiceUrl: s.voiceUrl || null,
        text: s.text || '', subtitle: s.subtitle || '', status: s.status || 'draft',
      })),
      audioTracks: tracks.filter((t) => t && t.url).map((t) => ({ url: t.url })),
    };
    const report = await runQualityChecks(plan, (check) => {
      progressEl.textContent = `${L('خلص', 'Done')}: ${check.label}`;
    });
    progressEl.textContent = L('خلص الفحص', 'Checks finished');

    summaryEl.innerHTML = `
      <div class="card">
        <div class="card-head"><h3>${esc(L('الملخص', 'Summary'))}</h3>
          <span class="pill">${esc(String(report.checks.length))} ${esc(L('فحص', 'checks'))}</span></div>
        <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:13px">
          ${Object.entries(report.summary).map(([k, n]) => `<div><span class="label" style="margin:0">${esc(STATUS_STYLE[k].label.ar)}</span>
            <b style="color:${STATUS_STYLE[k].color}">${n}</b></div>`).join('')}
          <div class="muted" style="font-size:11.5px">${esc(L('اتقاس', 'Measured'))}: ${esc(report.measuredAt.replace('T', ' ').slice(0, 19))}</div>
        </div>
      </div>`;

    reportEl.innerHTML = report.checks.map((c, i) => {
      const st = STATUS_STYLE[c.status];
      return `<div class="card" style="margin-top:10px;border-inline-start:3px solid ${st.color}">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b style="font-size:14px">${esc(c.label)}</b>
          <span class="pill" style="color:${st.color}">${esc(st.label.ar)}</span>
          <span class="muted" style="font-size:11.5px">${esc(c.measured || '')}</span>
        </div>
        ${c.note ? `<div class="muted" style="font-size:11.5px;margin-top:4px">${esc(c.note)}</div>` : ''}
        ${c.issues.length ? `<div style="margin-top:8px">${c.issues.map((issue, k) => `
          <div style="font-size:12px;padding:7px 0;border-top:1px solid rgba(255,255,255,.06)">
            <b>${esc(issue.where)}</b> — ${esc(issue.detail)}
            <div class="muted" style="font-size:11.5px;margin-top:2px">${esc(L('الإصلاح', 'Fix'))}: ${esc(issue.fix)}</div>
            ${issue.action ? `<button class="btn" data-fix="${esc(JSON.stringify(issue.action))}" data-ci="${i}" data-ii="${k}" style="margin-top:6px;padding:3px 9px;font-size:11.5px">${esc(L('طبّقي الإصلاح', 'Apply the fix'))}</button>` : ''}
          </div>`).join('')}</div>` : `<div class="muted" style="font-size:11.5px;margin-top:4px">${esc(L('مفيش مشاكل في الفحص ده.', 'No issues in this check.'))}</div>`}
      </div>`;
    }).join('');

    reportEl.querySelectorAll('[data-fix]').forEach((btn) => {
      btn.onclick = async () => {
        const action = JSON.parse(btn.dataset.fix);
        btn.disabled = true;
        btn.textContent = L('بيتصلّح…', 'Fixing…');
        try {
          const scenes = (project.scenes || []).map((s) => ({ ...s }));
          const target = scenes.find((s) => s.id === action.sceneId);
          if (target && action.kind === 'extend-scene') {
            target.duration = Math.max(Number(target.duration) || 3, action.seconds);
          }
          if (target && action.kind === 'subtitle-from-text') {
            target.subtitle = target.text;
          }
          await api.put(`/api/projects/${projectId}`, {
            scenes: scenes.map((s) => ({
              id: s.id, text: s.text, subtitle: s.subtitle, prompt: s.prompt, duration: s.duration,
              transition: s.transition, status: s.status, videoUrl: s.videoUrl, voiceUrl: s.voiceUrl,
              imageUrl: s.imageUrl, imageAssetId: s.imageAssetId,
            })),
          });
          const fresh = await api.get(`/api/projects/${projectId}`);
          project.scenes = fresh.project.scenes;
          btn.textContent = L('اتصلّح — بنعيد الفحص', 'Fixed, re-checking');
          await runChecks();
        } catch (err) {
          btn.textContent = `${L('فشل', 'Failed')}: ${err.message || err}`;
        }
      };
    });
  };

  view.querySelector('#qa-run').onclick = runChecks;
  await runChecks();
  return null;
}
