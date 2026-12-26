// Assembling the ad: the shot plan from the ad studio becomes a real film file.
// Each scene is the product photo with encoder-side motion (Ken Burns), the promo text is drawn into
// the encoded frames in the brand colours, the logo sits on the corner as a still overlay, the Arabic
// voiceover comes from the free voice engine and the music from the CC0 library. The file that comes
// out is the file the browser encoded, not a claim that something rendered.

import { api } from '../api.js?v=my52gjy6';
import { esc } from '../ui.js?v=my52gjy6';
import { getLocale } from '../i18n.js?v=my52gjy6';
import { exportProjectMp4 } from '../webcodecs-export.js?v=my52gjy6';
import { runQualityChecks } from '../qa.js?v=my52gjy6';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

const SIZES = { '9:16': [720, 1280], '1:1': [1080, 1080], '16:9': [1280, 720] };

export async function renderAdBuild(ctx) {
  const { view, route, navigate } = ctx;
  const projectId = route.id;
  if (!projectId) {
    view.innerHTML = `<div class="card"><p>${esc(L('اختاري مشروع إعلان من استوديو الإعلانات.', 'Open an ad project from the ad studio.'))}</p></div>`;
    return null;
  }
  const data = await api.get(`/api/projects/${projectId}`);
  const project = data.project;
  const scenes = project.scenes || [];
  const brand = project.settings?.brand || {};
  const ads = project.settings?.ads || {};
  const music = (project.settings?.musicTracks || [])[0] || null;
  const [w, h] = SIZES[project.aspect] || SIZES['9:16'];

  // The benefit line is the first clause of the description the user actually wrote, not a guess.
  const description = project.settings?.product?.description || '';
  const benefit = description.split(/[.،,\n]/)[0].trim().slice(0, 70) || scenes[1]?.text || '';
  const copy = {
    headline: brand.name || project.title,
    benefit,
    offer: ads.offer || '',
    cta: scenes[scenes.length - 1]?.text || L('اطلبه الآن', 'Order it now'),
  };

  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head">
          <h2>${esc(L('تجميع الإعلان', 'Assemble the ad'))}</h2>
          <span class="pill">${esc(project.aspect)} · ${esc(String(scenes.length))} ${esc(L('لقطة', 'shots'))}</span>
        </div>
        <p class="muted" style="font-size:12.5px;line-height:1.8;margin:0">
          ${esc(L(
            'اللقطات هنا من صور المنتج بحركة كاميرا حقيقية داخل المشفّر (دفع بطيء وانزلاق)، والنص الترويجي بيتحرق في الفريمات، واللوجو طبقة ثابتة، والفويس أوفر من محرّك الصوت المجاني.',
            'The shots here are the product photos with real camera motion inside the encoder (slow push-in and drift), the promo text is burned into the frames, the logo is a still overlay, and the voiceover comes from the free voice engine.',
          ))}
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('النص الترويجي', 'Promotional copy'))}</h3></div>
        <div class="stack" style="gap:8px">
          <input class="input" id="ad-headline" value="${esc(copy.headline)}" placeholder="${esc(L('العنوان', 'Headline'))}" />
          <input class="input" id="ad-benefit" value="${esc(copy.benefit)}" placeholder="${esc(L('الفايدة', 'Benefit'))}" />
          <input class="input" id="ad-offer" value="${esc(copy.offer)}" placeholder="${esc(L('العرض', 'Offer'))}" />
          <input class="input" id="ad-cta" value="${esc(copy.cta)}" placeholder="${esc(L('الدعوة للطلب', 'Call to action'))}" />
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:12.5px">
            <label style="display:flex;gap:6px;align-items:center">${esc(L('لون النص', 'Text colour'))}
              <input type="color" id="ad-text-color" value="${esc(brand.textColor || '#ffffff')}" /></label>
            <label style="display:flex;gap:6px;align-items:center">${esc(L('لون العرض', 'Offer colour'))}
              <input type="color" id="ad-brand-color" value="${esc(brand.color || '#7b5cff')}" /></label>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('اللقطات', 'Shots'))}</h3></div>
        <div id="ad-shots" class="stack" style="gap:8px"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('الفويس أوفر', 'Voiceover'))}</h3></div>
        <p class="muted" style="font-size:12px;margin:0 0 8px">${esc(L('كل لقطة بتتقرأ بصوت عربي من محرّك مجاني — ٢ كريدت لكل لقطة.', 'Each shot is spoken in Arabic by the free engine — 2 credits per shot.'))}</p>
        <button class="btn" id="ad-voice">${esc(L('اعملي الفويس أوفر', 'Generate the voiceover'))}</button>
        <span class="muted" id="ad-voice-status" style="font-size:12.5px;margin-inline-start:10px"></span>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('التصدير', 'Export'))}</h3></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="btn primary" id="ad-export">${esc(L('ركّبي الإعلان وصدّريه', 'Assemble and export the ad'))}</button>
          <span class="muted" id="ad-export-status" style="font-size:12.5px"></span>
        </div>
        <div id="ad-out" style="margin-top:12px"></div>
      </div>
    </div>`;

  const shotsEl = view.querySelector('#ad-shots');
  const drawShots = () => {
    shotsEl.innerHTML = scenes.map((s, i) => `
      <div style="display:flex;gap:10px;align-items:center">
        ${s.imageUrl ? `<img src="${esc(s.imageUrl)}" style="width:54px;height:72px;object-fit:cover;border-radius:8px" />` : '<div style="width:54px;height:72px;border-radius:8px;background:#151521"></div>'}
        <div style="flex:1;font-size:12.5px">
          <b>${esc(s.text || '')}</b>
          <div class="muted">${esc(String(s.duration || 3))}${esc(L('ث', 's'))}${s.voiceUrl ? ` · ${esc(L('صوت جاهز', 'voice ready'))}` : ` · ${esc(L('من غير صوت', 'no voice yet'))}`}</div>
        </div>
      </div>`).join('');
  };
  drawShots();

  view.querySelector('#ad-voice').onclick = async () => {
    const st = view.querySelector('#ad-voice-status');
    let done = 0;
    let failed = [];
    for (const s of scenes) {
      if (s.voiceUrl) { done += 1; continue; }
      st.textContent = `${L('بيتولّد', 'Generating')} ${done + 1}/${scenes.length}…`;
      try {
        await api.post('/api/voiceover', { projectId, sceneId: s.id, text: s.text, voice: 'ar' });
        done += 1;
      } catch (err) {
        failed.push(`${s.id}: ${err.message || err}`);
      }
    }
    // the worker fills the voice in the background, so read the project back until it lands
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((r) => setTimeout(r, 1200));
      const fresh = await api.get(`/api/projects/${projectId}`);
      const next = fresh.project.scenes || [];
      const ready = next.filter((s) => s.voiceUrl).length;
      st.textContent = `${L('أصوات جاهزة', 'voices ready')}: ${ready}/${scenes.length}`;
      if (ready >= scenes.length) {
        scenes.splice(0, scenes.length, ...next);
        drawShots();
        break;
      }
      next.forEach((s, i) => { if (s.voiceUrl && scenes[i]) scenes[i].voiceUrl = s.voiceUrl; });
      drawShots();
    }
    if (failed.length) st.textContent += ` · ${L('فشل', 'failed')}: ${failed.length}`;
  };

  let qaCleared = false;
  view.querySelector('#ad-export').onclick = async () => {
    const statusEl = view.querySelector('#ad-export-status');
    const outEl = view.querySelector('#ad-out');
    const headline = view.querySelector('#ad-headline').value.trim();
    const benefit = view.querySelector('#ad-benefit').value.trim();
    const offer = view.querySelector('#ad-offer').value.trim();
    const cta = view.querySelector('#ad-cta').value.trim();
    const textColor = view.querySelector('#ad-text-color').value;
    const brandColor = view.querySelector('#ad-brand-color').value;

    // Which line sits on which shot: headline first, benefit in the middle, offer on the offer shot,
    // call to action last. Each clip lives exactly as long as its shot.
    const offerIdx = scenes.findIndex((s) => /عرض|خصم|offer/i.test(s.text || '')) ;
    const lines = scenes.map((s, i) => {
      if (i === 0) return { text: headline, color: textColor, size: Math.round(w * 0.075) };
      if (i === scenes.length - 1) return { text: cta, color: textColor, size: Math.round(w * 0.062) };
      if (i === offerIdx && offer) return { text: offer, color: brandColor, size: Math.round(w * 0.08) };
      return { text: benefit || s.text, color: textColor, size: Math.round(w * 0.05) };
    });

    let start = 0;
    const textClips = scenes.map((s, i) => {
      const dur = Number(s.duration) || 3;
      const clip = { start, duration: dur, text: lines[i].text, position: i === 0 || i === scenes.length - 1 ? 'middle' : 'bottom', color: lines[i].color, size: lines[i].size };
      start += dur;
      return clip;
    }).filter((c) => c.text);

    const totalSeconds = scenes.reduce((acc, s) => acc + (Number(s.duration) || 3), 0);
    const exportScenes = scenes.map((s) => ({
      id: s.id, imageUrl: s.imageUrl, videoUrl: s.videoUrl || null,
      duration: Number(s.duration) || 3, voiceUrl: s.voiceUrl || null,
      gradeFilter: project.settings?.grade && project.settings.grade !== 'neutral'
        ? ({ vivid: 'saturate(1.28) contrast(1.1)', noir: 'grayscale(1) contrast(1.25) brightness(0.96)', warm: 'sepia(0.18) saturate(1.08) brightness(1.04) contrast(1.05)', teal_orange: 'contrast(1.12) saturate(1.15) hue-rotate(-6deg)' }[project.settings.grade] || 'none')
        : 'none',
    }));

    // The quality gate: the first press runs the checks and shows them, the second press exports.
    if (!qaCleared) {
      statusEl.textContent = L('بيفحص قبل التصدير…', 'Checking before export…');
      try {
        const report = await runQualityChecks({
          width: w, height: h, fps: 30, aspect: project.aspect,
          scenes: scenes.map((s, i) => ({ id: s.id, index: i, videoUrl: s.videoUrl || null, imageUrl: s.imageUrl || null, duration: Number(s.duration) || 3, voiceUrl: s.voiceUrl || null, text: s.text || '', subtitle: s.subtitle || '', status: s.status || 'draft' })),
          audioTracks: music ? [{ url: music.url }] : [],
        });
        const failing = report.checks.filter((c) => c.status === 'fail');
        const warning = report.checks.filter((c) => c.status === 'warn');
        outEl.innerHTML = `<div class="card" style="margin-top:10px;border-inline-start:3px solid ${failing.length ? '#ff8f8f' : warning.length ? '#ffcc66' : '#7ee2a8'}">
          <b>${esc(L('تقرير الفحص', 'Quality report'))}</b>
          <div class="muted" style="font-size:12px;margin-top:4px">${report.checks.map((c) => `${esc(c.label)}: ${esc(c.status)}`).join(' · ')}</div>
          ${failing.length ? `<div style="font-size:12px;margin-top:6px">${failing.map((c) => `<div>• ${esc(c.label)} — ${esc((c.issues[0] || {}).detail || '')}</div>`).join('')}</div>` : ''}
          <div class="muted" style="font-size:11.5px;margin-top:6px">${esc(L('اضغطي «ركّبي الإعلان وصدّريه» تاني للتصدير بالرغم من ده.', 'Press the export button again to export anyway.'))}</div>
        </div>`;
        statusEl.textContent = `${L('الفحص خلص', 'Checks done')} · ${report.summary.fail} ${L('مشكلة', 'problems')} · ${report.summary.warn} ${L('تحذير', 'warnings')}`;
        qaCleared = true;
        return;
      } catch (err) {
        statusEl.textContent = `${L('الفحص فشل', 'The check failed')}: ${err.message || err}`;
        return;
      }
    }
    statusEl.textContent = L('بيتصدّر…', 'Exporting…');
    outEl.innerHTML = '';
    try {
      const res = await exportProjectMp4(exportScenes, {
        width: w, height: h, fps: 30,
        textClips,
        overlay: brand.logoUrl ? { imageUrl: brand.logoUrl, start: 0, duration: totalSeconds, scale: 0.18, position: 'tl', opacity: 0.92 } : undefined,
        audio: {
          tracks: music ? [{ url: music.url, start: 0, volume: Number(music.volume) || 0.18, loop: true }] : [],
        },
        onProgress: (p) => {
          const pct = p && typeof p.percent === 'number' ? p.percent : 0;
          statusEl.textContent = `${L('بيتصدّر…', 'Exporting…')} ${pct}%`;
        },
      });
      window.__lastAdExport = res;
      const blob = res.blob;
      const url = URL.createObjectURL(blob);
      const audio = res.audio || {};
      statusEl.textContent = `${L('خلص', 'Done')}: ${w}×${h} · ${(blob.size / 1048576).toFixed(1)} MB · ${res.durationSeconds || totalSeconds}${L(' ثانية', 's')}`;
      outEl.innerHTML = `
        <video controls playsinline style="width:100%;max-width:340px;border-radius:12px;background:#000" src="${url}"></video>
        <div class="muted" style="font-size:12px;margin-top:6px">
          ${esc(L('أصوات في الملف', 'voices in the file'))}: ${Number(audio.voices) || 0} ·
          ${esc(L('موسيقى', 'music'))}: ${(Number(audio.tracks) || 0) > 0 ? L('أه', 'yes') : L('لأ', 'no')} ·
          ${esc(L('نصوص محروقة', 'burned text clips'))}: ${textClips.length} ·
          ${esc(L('لوجو', 'logo'))}: ${brand.logoUrl ? L('أه', 'yes') : L('لأ', 'no')}
        </div>
        <div class="muted" style="font-size:11.5px;margin-top:4px">
          ${esc(L('مستوى الصوت من المخرج نفسه', 'Levels from the mix itself'))}:
          ${esc(String((audio.overall && audio.overall.rmsDb) ?? '—'))} dB RMS ·
          ${esc(L('أعلى قمة', 'peak'))} ${esc(String((audio.overall && audio.overall.peakDb) ?? '—'))} dB
        </div>`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(brand.name || 'ad').replace(/\s+/g, '-')}.mp4`;
      a.className = 'btn primary';
      a.style.display = 'inline-block';
      a.style.marginTop = '8px';
      a.textContent = L('نزّلي الإعلان', 'Download the ad');
      outEl.appendChild(a);
      await api.put(`/api/projects/${projectId}`, {
        settings: { ...(project.settings || {}), promo: { headline, benefit, offer, cta, textColor, brandColor } },
      });
    } catch (err) {
      statusEl.textContent = `${L('التصدير فشل', 'Export failed')}: ${err.message || err}`;
    }
  };

  return null;
}
