import { api } from '../api.js?v=my8x7gq7';
import { exportProject, exportSupported, downloadBlob } from '../client-export.js?v=my8x7gq7';
import { exportProjectMp4, webcodecsSupported } from '../webcodecs-export.js?v=my8x7gq7';
import { generateInBrowser } from '../browser-gen.js?v=my8x7gq7';
import { t, localized } from '../i18n.js?v=my8x7gq7';
import { esc, icons, toast, modal, fmtDuration, statusTag } from '../ui.js?v=my8x7gq7';
import { state, navigate, refreshMe } from '../app.js?v=my8x7gq7';

// Bundled CC0 music. The free serverless host cannot render music (no ffmpeg), so the app ships
// a small library of public-domain tracks and mixes the chosen one in the browser export.
// Sources and licence evidence: public/audio/LICENSES.md
// Export size follows the project's aspect: a 9:16 project must not come out letterboxed 16:9.
// The short side is what the resolution option sets, so 1080p means 1080 on the short edge.
function exportDims(aspect, res) {
  const short = res === '4k' ? 2160 : res === '1080p' ? 1080 : 720;
  const long = Math.round((short * 16) / 9);
  switch (aspect) {
    case '9:16': return { width: short, height: long };
    case '1:1': return { width: short, height: short };
    case '4:5': return { width: short, height: Math.round(short * 1.25) };
    case '21:9': return { width: long, height: Math.round((short * 9) / 16) };
    default: return { width: long, height: short };
  }
}

const MUSIC_LIBRARY = [
  { file: 'Fantasy_Choir_1.mp3', en: 'Choir - cinematic swell', ar: 'كورال - تصعيد سينمائي' },
  { file: 'ChoirChordsBassMaster.mp3', en: 'Choir and bass - documentary', ar: 'كورال وباس - وثائقي' },
  { file: 'BattleLoop2.mp3', en: 'Percussion loop - action', ar: 'إيقاع - حركة' },
  { file: 'Ancient_Power_Of_Serpents.mp3', en: 'Dark orchestral - drama', ar: 'أوركسترا داكنة - دراما' },
];

const STATUS_ALIAS = { succeeded: 'ready', running: 'running', queued: 'queued', failed: 'failed', canceled: 'failed', draft: 'draft', ready: 'ready' };
const STATUS_LABEL = (status) => {
  const key = `studio.status.${STATUS_ALIAS[status] || 'draft'}`;
  return t(key);
};

export async function renderStudio(ctx) {
  const { view, route } = ctx;
  const projectId = route.id;
  let project = null;
  let jobs = [];
  let assets = [];
  let selectedId = null;
  // The dashboard can open a specific tab: #/studio/<id>/voice
  const wantedTab = (location.hash.replace(/^#/, '').split('/').filter(Boolean)[2] || '').toLowerCase();
  let tab = ['generate', 'voice', 'subtitles', 'export'].includes(wantedTab) ? wantedTab : 'generate';
  let mode = 'text2video';
  let pollTimer = null;
  let saveTimer = null;
  let lastStatuses = '';
  let playAllIndex = -1;

  const voices = (await api.get('/api/voices')).voices;
  const moods = (await api.get('/api/moods')).moods;
  const capData = await api.get('/api/capabilities');
  const caps = capData.controls;
  const providerCaps = capData.provider;

  async function load() {
    const data = await api.get(`/api/projects/${projectId}`);
    project = data.project;
    jobs = data.jobs;
    assets = data.assets;
    if (!selectedId || !project.scenes.find((s) => s.id === selectedId)) {
      selectedId = project.scenes[0]?.id || null;
    }
    await refreshMe();
  }

  await load();
  const hasProvider = (state.providers.connected || []).length > 0;
  const connectedNames = (state.providers.configs || []).filter((c) => c.status === 'connected' || state.providers.connected.includes(c.provider));

  function scene() {
    return project.scenes.find((s) => s.id === selectedId) || null;
  }

  function totalDuration() {
    return project.scenes.reduce((acc, s) => acc + (Number(s.duration) || 0), 0);
  }

  function activeJobs() {
    return jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  }

  function sceneJob(sceneId) {
    return jobs.find((j) => j.sceneId === sceneId && (j.status === 'queued' || j.status === 'running'));
  }

  function lastSceneJob(sceneId) {
    return jobs.find((j) => j.sceneId === sceneId);
  }

  async function save(extra = {}) {
    // Only the fields this screen edits are sent. The clip, the still and the voice are not ours to
    // rewrite: a local copy loaded before a clip arrived must never be able to save over it.
    const payload = {
      title: project.title,
      aspect: project.aspect,
      scenes: project.scenes.map((s) => ({
        id: s.id, text: s.text, subtitle: s.subtitle, prompt: s.prompt, duration: s.duration,
        speaker: s.speaker, transition: s.transition,
      })),
      settings: project.settings,
      ...extra,
    };
    const res = await api.put(`/api/projects/${projectId}`, payload);
    project = res.project;
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      save().catch((err) => toast(err.message, 'error'));
    }, 800);
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        const data = await api.get(`/api/projects/${projectId}`);
        const before = JSON.stringify(jobs.map((j) => `${j.id}:${j.status}:${j.progress}`));
        project = data.project;
        jobs = data.jobs;
        assets = data.assets;
        const after = JSON.stringify(jobs.map((j) => `${j.id}:${j.status}:${j.progress}`));
        if (before !== after) {
          await refreshMe();
          draw();
        }
        if (!activeJobs().length) {
          clearInterval(pollTimer);
          pollTimer = null;
          draw();
        }
      } catch (err) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }, 3500);
  }

  function ensurePolling() {
    if (!pollTimer && activeJobs().length) startPolling();
  }

  // ---------------------------------------------------------------- drawing

  function sceneItem(s, index) {
    const job = sceneJob(s.id);
    const st = job ? job.status : s.status || (s.videoAssetId ? 'ready' : 'draft');
    const words = (s.text || s.prompt || '').trim().slice(0, 46) || t('studio.status.draft');
    return `
      <div class="scene-item ${s.id === selectedId ? 'active' : ''}" data-scene="${esc(s.id)}" draggable="true">
        <div class="scene-num">${index + 1}</div>
        <div style="min-width:0">
          <h5>${esc(words)}</h5>
          <small>${s.duration || 4}${esc(t('common.seconds'))} · ${esc(STATUS_LABEL(st))}${job ? ` · ${job.progress || 0}%` : ''}</small>
        </div>
      </div>`;
  }

  function playerHtml() {
    const s = scene();
    const job = s ? sceneJob(s.id) : null;
    return `
      <div class="player" data-aspect="${esc(project.aspect)}" id="player">
        ${s?.videoUrl ? `<video id="video" src="${esc(s.videoUrl)}" playsinline preload="metadata" ${s.voiceUrl ? '' : ''}></video>` : ''}
        <div class="stage-empty" ${s?.videoUrl ? 'hidden' : ''}>
          ${job ? `<div style="font-size:22px;font-weight:800">${job.progress || 0}%</div><div>${esc(t('studio.generating'))}</div>` : `<b>${esc(t('studio.noVideoYet'))}</b><span>${esc(t('studio.noVideoYetSub'))}</span>`}
        </div>
        <div class="subtitle-overlay" id="subtitle-overlay" hidden></div>
      </div>
      <div class="player-controls">
        <button class="icon-btn" id="play-btn">${icons.play}</button>
        <div class="scrub" id="scrub"><i style="width:0%"></i><b style="inset-inline-start:0%"></b></div>
        <span class="timecode" id="timecode">0:00 / ${fmtDuration(s?.duration || 4)}</span>
        <button class="btn sm ghost" id="play-all">${esc(t('studio.playAll'))}</button>
        <button class="btn sm" id="queue-all">${esc(localized({ ar: 'كمّل المشاهد الناقصة', en: 'Generate the missing scenes' }))}</button>
        <a class="btn sm" href="#/animate/${esc(project.id)}" title="${esc(localized({ ar: 'محرك تحريك الكرتون: صورة الشخصية تبقى كليب متحرك', en: 'Cartoon animation engine: a still becomes a moving clip' }))}">${esc(localized({ ar: 'محرك التحريك', en: 'Animation engine' }))}</a>
      </div>`;
  }

  function timelineHtml() {
    const videoClips = project.scenes
      .map((s, i) => {
        const job = sceneJob(s.id);
        return `<div class="clip ${s.id === selectedId ? 'selected' : ''}" data-clip="${esc(s.id)}" draggable="true"
          style="width:${Math.max(62, (Number(s.duration) || 4) * 20)}px">
          <b>${i + 1}. ${esc((s.text || s.prompt || '').slice(0, 18) || '—')}</b>
          <span>${s.duration || 4}${esc(t('common.seconds'))}${job ? ` · ${job.progress || 0}%` : s.videoAssetId ? ' · ✓' : ''}</span>
        </div>`;
      })
      .join('');
    const voiceClips = project.scenes
      .map((s, i) =>
        s.voiceUrl
          ? `<div class="clip audio" data-clip="${esc(s.id)}" style="width:${Math.max(62, (Number(s.duration) || 4) * 20)}px">
              <b>${i + 1}. ${esc(t('studio.voiceTrack'))}</b><span>${s.voiceDurationMs ? fmtDuration(s.voiceDurationMs / 1000) : ''}</span></div>`
          : ''
      )
      .join('');
    const music = assets.find((a) => a.kind === 'music');
    const exportsList = assets.filter((a) => a.kind === 'export');
    return `
      <div class="timeline">
        <div class="timeline-head">
          <h4>${esc(t('studio.timeline'))}</h4>
          <span class="tag violet">${fmtDuration(totalDuration())}</span>
          <div class="spacer" style="flex:1"></div>
          <button class="btn sm ghost" id="add-scene">${icons.plus}<span>${esc(t('studio.addScene'))}</span></button>
        </div>
        <div class="tracks">
          <div class="track">
            <div class="track-label">${esc(t('studio.videoTrack'))}</div>
            <div class="track-lane" id="video-lane">${videoClips || `<span class="hint" style="padding:10px">${esc(t('studio.noVideoYet'))}</span>`}</div>
          </div>
          <div class="track">
            <div class="track-label">${esc(t('studio.voiceTrack'))}</div>
            <div class="track-lane" id="voice-lane">${voiceClips || `<span class="hint" style="padding:10px">—</span>`}</div>
          </div>
          <div class="track">
            <div class="track-label">${esc(t('studio.musicTrack'))}</div>
            <div class="track-lane" id="music-lane">${
              (project.settings?.audioTracks || []).length
                ? (project.settings.audioTracks || []).map((tr, i) => `<div class="clip music" data-track="${i}" style="width:${Math.max(48, Math.min(100, (Number(tr.span) || 6) * 8))}px">
                    <b>${esc(String(tr.label || 'music').slice(0, 14))}</b><span>${esc(String(tr.start ?? 0))}${esc(t('common.seconds'))}</span></div>`).join('')
                : music
                  ? `<div class="clip music" style="width:100%"><b>${esc(music.meta?.mood || 'music')}</b><span>${esc(t('studio.musicTrack'))}</span></div>`
                  : `<span class="hint" style="padding:10px">—</span>`
            }</div>
          </div>
        </div>
      </div>`;
  }

  function providerNotice() {
    return `
      <div class="notice">
        <b>${esc(t('studio.noProviderTitle'))}</b>
        <div>${esc(t('studio.noProviderBody'))}</div>
        <div>${esc(t('studio.noProviderMissing'))}
          <ul><li>${esc(localized({ ar: 'مزوّد فيديو (مساحة Hugging Face المجانية، Replicate، fal.ai، Google Veo، أو مزوّد مخصص)', en: 'A video provider (free Hugging Face Space, Replicate, fal.ai, Google Veo, or a custom endpoint)' }))}</li>
          <li>${esc(localized({ ar: 'مفتاح API محفوظ للمزوّد', en: 'A saved API key or token for it' }))}</li></ul>
        </div>
        <button class="btn sm" id="go-settings">${esc(t('studio.openProviderSettings'))}</button>
      </div>`;
  }

  function inspectorHtml() {
    const s = scene();
    if (!s) return `<div class="card"><p class="card-sub">${esc(t('studio.noVideoYet'))}</p></div>`;
    // A scene can arrive already set to image-to-video (the advertising studio attaches a product
    // image to every shot), so the select follows the scene instead of the last thing she chose.
    if (s.mode) mode = s.mode;
    const job = sceneJob(s.id);
    const lastJob = lastSceneJob(s.id);
    const cost = Math.max(2, Math.ceil((Number(s.duration) || 4) * 2));
    const tabs = `
      <div class="tabs">
        ${['generate', 'voice', 'subtitles', 'export']
          .map((id) => `<button class="tab ${tab === id ? 'active' : ''}" data-tab="${id}">${esc(t(`studio.tab.${id}`))}</button>`)
          .join('')}
      </div>`;

    let body = '';
    if (tab === 'generate') {
      body = `
        ${hasProvider ? '' : providerNotice()}
        <div class="notice blue" style="font-size:12px">
          <b>${esc(t('studio.planTitle'))}</b>
          <textarea class="textarea" id="script-input" style="min-height:64px;margin-top:6px" placeholder="${esc(t('studio.planHint'))}">${esc(project.settings?.sourceScript || '')}</textarea>
          <div style="display:flex;gap:8px;margin-top:6px">
            <input class="input" id="plan-count" type="number" min="1" max="12" value="${Math.min(6, Math.max(1, (project.scenes || []).length || 4))}" style="width:70px" />
            <button class="btn sm primary" id="plan-btn">${esc(t('studio.planButton'))}</button>
          </div>
          <div style="margin-top:6px">${esc(t('studio.planNote'))}</div>
        </div>
        <div class="field"><label class="label">${esc(t('studio.mode'))}</label>
          <select class="select" id="mode-select">
            <option value="text2video" ${mode === 'text2video' ? 'selected' : ''}>${esc(t('studio.mode.text'))}</option>
            <option value="image2video" ${mode === 'image2video' ? 'selected' : ''}>${esc(t('studio.mode.image'))}</option>
          </select>
        </div>
        <div class="field"><label class="label">${esc(t('studio.prompt'))}</label>
          <textarea class="textarea" id="prompt-input" placeholder="${esc(t('studio.promptHint'))}">${esc(s.prompt || s.text || '')}</textarea>
          <span class="hint">${esc(t('studio.promptHint'))}</span>
        </div>
        <div class="field"><label class="label">${esc(t('studio.negative'))}</label>
          <input class="input" id="negative-input" value="${esc(s.negativePrompt || '')}" />
        </div>
        <div class="field"><label class="label">${esc(t('studio.style'))}</label>
          <select class="select" id="style-select">
            ${caps.styles.map((st) => `<option value="${esc(st.id)}" ${(s.style || project.settings?.style || 'cinematic') === st.id ? 'selected' : ''}>${esc(localized(st.name))}</option>`).join('')}
          </select></div>
        <div class="field"><label class="label">${esc(t('studio.camera'))}</label>
          <select class="select" id="camera-select">
            ${caps.cameras.map((c) => `<option value="${esc(c.id)}" ${(s.cameraMove || 'static') === c.id ? 'selected' : ''}>${esc(localized(c.name))}</option>`).join('')}
          </select></div>
        <div class="field"><label class="label">${esc(t('studio.quality'))}</label>
          <select class="select" id="quality-select">
            ${caps.quality.map((q) => `<option value="${esc(q.id)}" ${(s.quality || 'standard') === q.id ? 'selected' : ''}>${esc(localized(q.name))}</option>`).join('')}
          </select>
          <span class="hint" id="quality-hint">${esc(providerCaps.resolutionNote || '')}</span></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label class="label">${esc(t('studio.duration'))}</label>
            <input class="input" id="duration-input" type="number" min="1" max="${providerCaps.maxDuration || 10}" step="1" value="${s.duration || 4}" /></div>
          <div class="field"><label class="label">${esc(t('studio.aspect'))}</label>
            <div class="input" style="display:flex;align-items:center">${esc(project.aspect || '16:9')}</div></div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label class="label">${esc(t('studio.transition'))}</label>
            <select class="select" id="transition-select">
              ${caps.transitions.map((tr) => `<option value="${esc(tr.id)}" ${(s.transition || 'cut') === tr.id ? 'selected' : ''}>${esc(localized(tr.name))}</option>`).join('')}
            </select></div>
          <div class="field"><label class="label">${esc(t('studio.speed'))}</label>
            <select class="select" id="speed-select">
              ${caps.speeds.map((sp) => `<option value="${sp.id}" ${Number(s.speed || 1) === Number(sp.id) ? 'selected' : ''}>${esc(localized(sp.name))}</option>`).join('')}
            </select></div>
        </div>
        ${
          mode === 'image2video'
            ? `<div class="field"><label class="label">${esc(t('studio.image'))}</label>
                <input type="file" id="image-input" accept="image/*" class="input" />
                ${s.imageUrl ? `<img src="${esc(s.imageUrl)}" style="width:100%;border-radius:10px;margin-top:8px" />` : ''}
              </div>`
            : ''
        }
        <button class="btn primary" id="generate-btn" style="width:100%" ${job ? 'disabled' : ''}>
          ${icons.spark}<span>${job ? `${esc(t('studio.generating'))} ${job.progress || 0}%` : esc(t('studio.generate'))}</span>
        </button>
        <button class="btn" id="browser-gen-btn" style="width:100%">${esc(localized({ ar: 'توليد من المتصفح (حصة الشبكة)', en: 'Generate in the browser (network quota)' }))}</button>
        <div class="hint" style="text-align:center">${esc(t('studio.cost', { n: cost }))} · ${state.me?.credits ?? 0} ${esc(t('common.credits'))}</div>
        ${
          job
            ? `<div class="job-row"><div class="top"><span class="tag blue">${esc(STATUS_LABEL(job.status))}</span><div class="spacer"></div><span class="timecode">${job.progress || 0}%</span></div>
                <div class="progress"><i style="width:${job.progress || 0}%"></i></div>
                <button class="btn sm ghost" data-cancel="${esc(job.id)}">${esc(t('studio.cancel'))}</button></div>`
            : ''
        }
        ${
          lastJob && lastJob.status === 'failed'
            ? `<div class="notice red"><b>${esc(lastJob.errorCode || 'ERROR')}</b><div>${esc(lastJob.error || '')}</div></div>`
            : ''
        }`;
    } else if (tab === 'voice') {
      body = `
        <div class="field"><label class="label">${esc(t('studio.voiceText'))}</label>
          <textarea class="textarea" id="voice-text">${esc(s.text || '')}</textarea></div>
        <div class="field"><label class="label">${esc(t('studio.voice'))}</label>
          <select class="select" id="voice-select">
            ${voices.map((v) => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('')}
          </select></div>
        <button class="btn primary" id="voice-btn" style="width:100%">${icons.spark}<span>${esc(t('studio.makeVoice'))}</span></button>
        <div class="hint" style="text-align:center">${esc(t('studio.voiceCost'))}</div>
        ${s.voiceUrl ? `<audio controls src="${esc(s.voiceUrl)}" style="width:100%"></audio>` : ''}
        <hr style="border-color:var(--line);width:100%" />
        <div class="field"><label class="label">${esc(t('studio.music'))}</label>
          <select class="select" id="music-track">
            <option value="">${esc(localized({ ar: 'بدون موسيقى', en: 'No music' }))}</option>
            ${MUSIC_LIBRARY.map((m) => `<option value="${esc(m.file)}" ${project.settings?.musicTrack === m.file ? 'selected' : ''}>${esc(localized({ ar: m.ar, en: m.en }))}</option>`).join('')}
          </select></div>
        <div class="field"><label class="label">${esc(t('studio.musicVolume'))}</label>
          <input class="input" id="music-volume" type="range" min="0" max="1" step="0.02" value="${project.settings?.musicVolume ?? 0.18}" /></div>
        <div class="field"><label class="label">${esc(localized({ ar: 'بداية المسار (ثانية)', en: 'Track start (seconds)' }))}</label>
          <input class="input" id="music-start" type="number" min="0" step="0.5" value="0" /></div>
        <button class="btn" id="music-add" style="width:100%">${esc(localized({ ar: 'أضف المسار للتايم لاين', en: 'Add the track to the timeline' }))}</button>
        <div class="hint" style="text-align:center">${esc(localized({ ar: 'موسيقى مجانية بترخيص CC0 بتتخلط في التصدير على جهازك. تقدر تضيف أكتر من مسار ببدايات مختلفة.', en: 'CC0 music, mixed into the film during the browser export. You can add more than one track at different starts.' }))}</div>`;
    } else if (tab === 'subtitles') {
      body = `
        <p class="card-sub">${esc(t('studio.subtitlesHint'))}</p>
        <div class="field"><label class="label">${esc(t('studio.subtitleText'))}</label>
          <textarea class="textarea" id="subtitle-input">${esc(s.subtitle ?? s.text ?? '')}</textarea></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn sm" href="/api/projects/${esc(project.id)}/subtitles?format=srt">${esc(t('studio.downloadSrt'))}</a>
          <a class="btn sm" href="/api/projects/${esc(project.id)}/subtitles?format=vtt">${esc(t('studio.downloadVtt'))}</a>
        </div>
        <div class="hint">RTL · ${project.scenes.length} ${esc(t('project.scenes', { n: '' }))}</div>`;
    } else {
      const exportsList = assets.filter((a) => a.kind === 'export');
      const exportJob = jobs.find((j) => j.type === 'export' && (j.status === 'queued' || j.status === 'running'));
      // A scene without a clip cannot be in the film: it is named here instead of quietly skipped.
      const ungenerated = project.scenes.filter((sc) => !sc.videoUrl);
      body = `
        <p class="card-sub">${esc(t('studio.exportHint'))}</p>
        ${ungenerated.length ? `<div class="notice" style="border-color:#ffcc66">
          <b>${esc(localized({ ar: `محتاج توليد: ${ungenerated.length} مشهد`, en: `Needs generation: ${ungenerated.length} scene(s)` }))}</b>
          <div style="font-size:12.5px;margin-top:4px">${esc(localized({ ar: 'المشاهد دي هتطلع صور ثابتة في الفيلم. حرّكيها من محرك التحريك الأول لو عايزاها فيديو.', en: 'These scenes will appear as still images in the film. Animate them in the animation engine first if you want video.' }))}</div>
          <div style="font-size:12px;margin-top:4px">${ungenerated.map((sc, i) => `#${project.scenes.indexOf(sc) + 1}`).join(' · ')}</div>
          <a class="btn sm" style="margin-top:8px" href="#/animate/${esc(project.id)}">${esc(localized({ ar: 'افتحي محرك التحريك', en: 'Open the animation engine' }))}</a>
        </div>` : ''}
        <div class="field"><label class="label">${esc(t('studio.exportRes'))}</label>
          <select class="select" id="export-res">
            <option value="720p">720p</option><option value="1080p">1080p</option><option value="4k">4K</option>
          </select>
        <div class="field"><label class="label">${esc(localized({ ar: 'مؤثرات على الصورة', en: 'Picture effects' }))}</label>
          <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fx-vignette" /> ${esc(localized({ ar: 'فينييت', en: 'Vignette' }))}</label>
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fx-grain" /> ${esc(localized({ ar: 'حبيبات فيلم', en: 'Film grain' }))}</label>
          </div>
          <label class="label" style="margin-top:8px">${esc(localized({ ar: 'اهتزاز الكاميرا', en: 'Camera shake' }))}</label>
          <input class="input" id="fx-shake" type="range" min="0" max="1" step="0.1" value="0" />
          <span class="hint">${esc(localized({ ar: 'المؤثرات دي بتتحسب على كل فريم بيتشفر، مش فلتر على العرض بس.', en: 'These are computed on every encoded frame, not a filter on the preview.' }))}</span></div></div>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px">
          <input type="checkbox" id="burn-subs" checked /> ${esc(t('studio.burnSubs'))}
        </label>
        <button class="btn" id="client-export-btn" style="width:100%;margin-top:8px">
          ${icons.film}<span>${esc(t('studio.clientExport'))}</span>
        </button>
        <p class="card-sub" style="margin:6px 0 0;font-size:12px">${esc(t('studio.clientExportHint'))}</p>
        <button class="btn primary" id="export-btn" style="width:100%" ${exportJob ? 'disabled' : ''}>
          ${icons.film}<span>${exportJob ? `${esc(t('studio.generating'))} ${exportJob.progress || 0}%` : esc(t('studio.export'))}</span>
        </button>
        ${exportJob ? `<div class="job-row"><div class="progress"><i style="width:${exportJob.progress || 0}%"></i></div></div>` : ''}
        ${
          exportsList.length
            ? `<div class="field"><label class="label">${esc(t('studio.exports'))}</label>
                ${exportsList
                  .map((a) => `<a class="btn sm" href="${esc(a.url)}" download>${esc(a.url.split('/').pop())}</a>`)
                  .join('<div style="height:6px"></div>')}
              </div>`
            : ''
        }`;
    }

    return `
      <div class="card inspector">
        <div class="card-title">${esc(t('studio.scene', { n: project.scenes.findIndex((x) => x.id === s.id) + 1 }))}
          <div class="spacer" style="flex:1"></div>
          ${statusTag(job ? job.status : s.status || (s.videoAssetId ? 'ready' : 'draft'), STATUS_LABEL(job ? job.status : s.status || (s.videoAssetId ? 'ready' : 'draft')))}
        </div>
        ${tabs}
        <div style="display:grid;gap:10px">${body}</div>
        <div class="field" style="margin-top:6px"><label class="label">${esc(t('studio.speaker'))}</label>
          <input class="input" id="speaker-input" value="${esc(s.speaker || '')}" /></div>
        <button class="btn sm ghost" id="delete-scene" style="justify-self:start">${esc(t('studio.deleteScene'))}</button>
      </div>`;
  }

  function jobsHtml() {
    if (!jobs.length) return '';
    return `
      <div class="card">
        <div class="card-title">${esc(t('studio.jobs'))}</div>
        <div style="display:grid;gap:8px">
          ${jobs
            .slice(0, 5)
            .map(
              (j) => `<div class="job-row">
                <div class="top">
                  <span class="tag ${j.status === 'succeeded' ? 'green' : j.status === 'failed' ? 'red' : 'blue'}">${esc(STATUS_LABEL(j.status))}</span>
                  <span class="hint">${esc(j.type)}${j.provider ? ` · ${esc(j.provider)}` : ''}</span>
                  <div class="spacer"></div>
                  <span class="timecode">${j.progress || 0}%</span>
                </div>
                ${j.error ? `<div class="hint" style="color:#fca5a5">${esc(j.error)}</div>` : ''}
                <div class="progress"><i style="width:${j.progress || 0}%"></i></div>
              </div>`
            )
            .join('')}
        </div>
      </div>`;
  }

  function draw() {
    const playerState = capturePlayerState();
    view.innerHTML = `
      <div class="studio">
        <section class="card" style="display:grid;gap:12px;align-content:start">
          <div style="display:flex;align-items:center;gap:8px">
            <input class="input" id="title-input" value="${esc(project.title)}" style="font-weight:700" />
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <span class="tag violet">${esc(project.aspect)}</span>
            <span class="tag blue">${fmtDuration(totalDuration())}</span>
            <span class="tag">${esc(t('project.scenes', { n: project.scenes.length }))}</span>
          </div>
          <div class="scene-list" id="scene-list">
            ${project.scenes.map((s, i) => sceneItem(s, i)).join('')}
          </div>
          <button class="btn sm" id="add-scene-2">${icons.plus}<span>${esc(t('studio.addScene'))}</span></button>
          <div class="hint">${esc(t('settings.encrypted'))}</div>
        </section>

        <section class="stage">
          ${playerHtml()}
          ${timelineHtml()}
          ${jobsHtml()}
        </section>

        <aside class="inspector" id="inspector">
          ${inspectorHtml()}
        </aside>
      </div>`;

    bind();
    restorePlayerState(playerState);
    ensurePolling();
  }

  function capturePlayerState() {
    const video = document.getElementById('video');
    if (!video) return null;
    return { time: video.currentTime, paused: video.paused };
  }

  function restorePlayerState(snap) {
    const video = document.getElementById('video');
    if (!video || !snap) return;
    try {
      video.currentTime = Math.min(snap.time || 0, video.duration || snap.time || 0);
    } catch {}
    if (!snap.paused) video.play().catch(() => {});
    wirePlayer();
  }

  function wirePlayer() {
    const video = document.getElementById('video');
    const playBtn = document.getElementById('play-btn');
    const scrub = document.getElementById('scrub');
    const timecode = document.getElementById('timecode');
    const overlay = document.getElementById('subtitle-overlay');
    const s = scene();
    if (!playBtn) return;
    const updateOverlay = () => {
      if (!overlay) return;
      const text = (s?.subtitle ?? s?.text ?? '').trim();
      if (text && video && !video.paused) {
        overlay.hidden = false;
        overlay.textContent = text;
        overlay.dir = (project.locale || 'ar') === 'ar' ? 'rtl' : 'ltr';
      } else if (overlay) {
        overlay.hidden = true;
      }
    };
    const sync = () => {
      if (!video) return;
      const dur = video.duration || Number(s?.duration) || 4;
      const pct = Math.min(100, (video.currentTime / dur) * 100);
      if (scrub) {
        scrub.querySelector('i').style.width = `${pct}%`;
        scrub.querySelector('b').style.insetInlineStart = `${pct}%`;
      }
      if (timecode) timecode.textContent = `${fmtDuration(video.currentTime)} / ${fmtDuration(dur)}`;
    };
    playBtn.onclick = () => {
      if (!video) return;
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    };
    if (video) {
      video.onplay = () => {
        playBtn.innerHTML = icons.pause;
        updateOverlay();
      };
      video.onpause = () => {
        playBtn.innerHTML = icons.play;
        updateOverlay();
      };
      video.ontimeupdate = () => {
        sync();
        updateOverlay();
      };
      video.onended = () => {
        if (playAllIndex >= 0) playNext();
      };
      sync();
    }
    if (scrub && video) {
      scrub.onclick = (event) => {
        const rect = scrub.getBoundingClientRect();
        const rtl = document.documentElement.dir === 'rtl';
        const ratio = rtl ? (rect.right - event.clientX) / rect.width : (event.clientX - rect.left) / rect.width;
        video.currentTime = Math.max(0, Math.min(1, ratio)) * (video.duration || 0);
      };
    }
    // Queue: generate every scene that has no clip yet, one at a time, saving after each one.
    // It resumes from whatever is still missing, so closing the tab never loses finished scenes.
    const queueAllBtn = document.getElementById('queue-all');
    if (queueAllBtn) {
      queueAllBtn.onclick = async () => {
        const missing = project.scenes.filter((sc) => !sc.videoUrl && sc.status !== 'queued' && sc.status !== 'running');
        if (!missing.length) { toast(localized({ ar: 'كل المشاهد خلصت.', en: 'Every scene is already generated.' }), 'ok'); return; }
        queueAllBtn.disabled = true;
        let done = 0;
        for (const sc of missing) {
          queueAllBtn.textContent = `${localized({ ar: 'بيولّد', en: 'Generating' })} ${done + 1}/${missing.length}`;
          try {
            // The browser does the generating: the free Space's quota follows the caller's
            // network, and the serverless egress has none.
            const clip = await generateInBrowser({
              prompt: sc.prompt || sc.text,
              seconds: Math.min(8, Number(sc.duration) || 4),
              aspect: project.aspect,
              imageUrl: sc.imageUrl || project.settings?.characterRefUrl || null,
            });
            await api.post(`/api/projects/${project.id}/scenes/${sc.id}/attach`, {
              b64: clip.b64, mime: 'video/mp4', duration: Math.min(8, Number(sc.duration) || 4),
            });
            done += 1;
            await refresh();
          } catch (err) {
            toast(err.message, 'error');
            break;
          }
        }
        queueAllBtn.disabled = false;
        queueAllBtn.textContent = localized({ ar: 'كمّل المشاهد الناقصة', en: 'Generate the missing scenes' });
        toast(localized({ ar: `خلص ${done} مشهد`, en: `${done} scenes finished` }), 'ok');
      };
    }
    const playAllBtn = document.getElementById('play-all');
    if (playAllBtn) {
      playAllBtn.onclick = () => {
        playAllIndex = 0;
        playNext();
      };
    }
  }

  function playNext() {
    const playable = project.scenes.filter((s) => s.videoUrl);
    if (!playable.length) return;
    const target = playable[playAllIndex];
    if (!target) {
      playAllIndex = -1;
      return;
    }
    if (selectedId !== target.id) {
      selectedId = target.id;
      draw();
      const video = document.getElementById('video');
      if (video) {
        video.play().catch(() => {});
        video.onended = () => {
          playAllIndex += 1;
          playNext();
        };
      }
    } else {
      playAllIndex += 1;
      playNext();
    }
  }

  // ---------------------------------------------------------------- actions

  async function refresh() {
    await load();
    draw();
  }

  function bind() {
    const titleInput = document.getElementById('title-input');
    if (titleInput) {
      titleInput.oninput = () => {
        project.title = titleInput.value;
        scheduleSave();
      };
    }
    view.querySelectorAll('[data-scene]').forEach((el) => {
      el.onclick = () => {
        selectedId = el.dataset.scene;
        draw();
      };
    });
    view.querySelectorAll('[data-clip]').forEach((el) => {
      el.onclick = () => {
        selectedId = el.dataset.clip;
        draw();
      };
    });
    view.querySelectorAll('[data-tab]').forEach((el) => {
      el.onclick = () => {
        tab = el.dataset.tab;
        draw();
      };
    });
    const addScene = () => {
      const id = `scn_${Math.random().toString(36).slice(2, 10)}`;
      project.scenes.push({ id, text: '', subtitle: '', prompt: '', duration: 4, speaker: '', status: 'draft', transition: 'cut' });
      selectedId = id;
      save()
        .then(() => {
          toast(t('toast.sceneAdded'), 'ok');
          draw();
        })
        .catch((err) => toast(err.message, 'error'));
    };
    ['add-scene', 'add-scene-2'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.onclick = addScene;
    });
    const del = document.getElementById('delete-scene');
    if (del) {
      del.onclick = () => {
        project.scenes = project.scenes.filter((s) => s.id !== selectedId);
        selectedId = project.scenes[0]?.id || null;
        save().then(() => {
          toast(t('toast.deleted'), 'ok');
          draw();
        });
      };
    }
    const goSettings = document.getElementById('go-settings');
    if (goSettings) goSettings.onclick = () => navigate('/settings');

    const promptInput = document.getElementById('prompt-input');
    if (promptInput) {
      promptInput.oninput = () => {
        const s = scene();
        if (!s) return;
        s.prompt = promptInput.value;
        if (!s.text) s.text = promptInput.value;
        scheduleSave();
      };
    }
    const negativeInput = document.getElementById('negative-input');
    if (negativeInput) {
      negativeInput.oninput = () => {
        const s = scene();
        if (s) {
          s.negativePrompt = negativeInput.value;
          scheduleSave();
        }
      };
    }
    const durationInput = document.getElementById('duration-input');
    if (durationInput) {
      durationInput.onchange = () => {
        const s = scene();
        if (!s) return;
        s.duration = Math.min(10, Math.max(1, Number(durationInput.value) || 4));
        save().then(draw);
      };
    }
    const modeSelect = document.getElementById('mode-select');
    if (modeSelect) {
      modeSelect.onchange = () => {
        mode = modeSelect.value;
        draw();
      };
    }
    const imageInput = document.getElementById('image-input');
    if (imageInput) {
      imageInput.onchange = async () => {
        const file = imageInput.files?.[0];
        if (!file) return;
        try {
          const res = await api.upload(`/api/upload?projectId=${projectId}&sceneId=${selectedId}`, file);
          const s = scene();
          s.imageUrl = res.asset.url;
          s.imageAssetId = res.asset.id;
          await save();
          toast(t('toast.uploaded'), 'ok');
          draw();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    const planBtn = document.getElementById('plan-btn');
    if (planBtn) {
      planBtn.onclick = async () => {
        const script = document.getElementById('script-input')?.value || '';
        planBtn.disabled = true;
        try {
          const result = await api.post('/api/plan', {
            projectId,
            script,
            maxScenes: Number(document.getElementById('plan-count')?.value) || 4,
            style: document.getElementById('style-select')?.value || project.settings?.style || 'cinematic',
            camera: 'auto',
            duration: Number(document.getElementById('duration-input')?.value) || 4,
            transition: document.getElementById('transition-select')?.value || 'cut',
          });
          toast(t('studio.planDone', { n: result.count }), 'ok');
          selectedId = result.scenes[0]?.id || null;
          await refresh();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          planBtn.disabled = false;
        }
      };
    }
    ['style-select', 'camera-select', 'quality-select', 'transition-select', 'speed-select', 'duration-input'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.onchange = () => {
        const sc = scene();
        if (!sc) return;
        if (id === 'style-select') sc.style = el.value;
        if (id === 'camera-select') sc.cameraMove = el.value;
        if (id === 'quality-select') sc.quality = el.value;
        if (id === 'transition-select') sc.transition = el.value;
        if (id === 'speed-select') sc.speed = Number(el.value) || 1;
        if (id === 'duration-input') sc.duration = Number(el.value) || 4;
        scheduleSave();
      };
    });
    const browserGenBtn = document.getElementById('browser-gen-btn');
    if (browserGenBtn) {
      browserGenBtn.onclick = async () => {
        const s2 = scene();
        if (!s2) return;
        browserGenBtn.disabled = true;
        const label = browserGenBtn.textContent;
        try {
          const result = await generateInBrowser({
            prompt: s2.prompt || s2.text || '',
            seconds: Math.min(8, Number(s2.duration) || 2),
            aspect: project.aspect,
            imageUrl: s2.imageUrl || project.settings?.characterRefUrl || null,
            onProgress: (p) => { browserGenBtn.textContent = `${localized({ ar: 'بيولّد', en: 'Generating' })} ${p}%`; },
          });
          browserGenBtn.textContent = localized({ ar: 'بيحفظ', en: 'Saving' });
          await api.post(`/api/projects/${project.id}/scenes/${s2.id}/attach`, {
            b64: result.b64, mime: 'video/mp4', duration: Math.min(8, Number(s2.duration) || 2),
          });
          toast(localized({ ar: 'المشهد اتولّد واتحفظ', en: 'Scene generated and saved' }), 'ok');
          await refresh();
          await refreshMe();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          browserGenBtn.disabled = false;
          browserGenBtn.textContent = label;
        }
      };
    }
    const genBtn = document.getElementById('generate-btn');
    if (genBtn) {
      genBtn.onclick = async () => {
        const s = scene();
        if (!s) return;
        genBtn.disabled = true;
        try {
          await api.post('/api/generate', {
            projectId,
            sceneId: s.id,
            mode,
            prompt: s.prompt || s.text,
            negativePrompt: s.negativePrompt || '',
            duration: s.duration || 4,
            style: document.getElementById('style-select')?.value || 'cinematic',
            cameraMove: document.getElementById('camera-select')?.value || 'static',
            quality: document.getElementById('quality-select')?.value || 'standard',
            imageAssetId: s.imageAssetId || null,
          });
          toast(t('toast.generatingStarted'), 'ok');
          await refresh();
          startPolling();
        } catch (err) {
          genBtn.disabled = false;
          if (err.code === 'PROVIDER_NOT_CONNECTED') {
            modal({
              title: t('studio.noProviderTitle'),
              body: `<div class="notice"><b>${esc(t('studio.noProviderBody'))}</b>
                <div>${esc(t('studio.noProviderMissing'))}</div>
                <ul>${(err.detail?.missing || []).map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>`,
              actions: [
                { label: t('common.close'), kind: 'ghost' },
                { label: t('studio.openProviderSettings'), kind: 'primary', onClick: () => navigate('/settings') },
              ],
            });
          } else {
            toast(err.message, 'error');
          }
        }
      };
    }
    const cancelBtn = view.querySelector('[data-cancel]');
    if (cancelBtn) {
      cancelBtn.onclick = async () => {
        await api.post(`/api/jobs/${cancelBtn.dataset.cancel}/cancel`, {});
        toast(t('studio.refund'), 'ok');
        await refresh();
      };
    }
    const voiceBtn = document.getElementById('voice-btn');
    if (voiceBtn) {
      voiceBtn.onclick = async () => {
        const s = scene();
        const text = document.getElementById('voice-text')?.value || s.text;
        try {
          await api.post('/api/voiceover', { projectId, sceneId: s.id, text, voice: document.getElementById('voice-select').value });
          toast(t('toast.voiceStarted'), 'ok');
          await refresh();
          startPolling();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    const musicAdd = document.getElementById('music-add');
    if (musicAdd) {
      musicAdd.onclick = async () => {
        const file = document.getElementById('music-track')?.value || '';
        if (!file) { toast(localized({ ar: 'اختار مسار الأول.', en: 'Choose a track first.' }), 'error'); return; }
        const start = Math.max(0, Number(document.getElementById('music-start')?.value || 0));
        const entry = MUSIC_LIBRARY.find((m) => m.file === file);
        const tracks = [...(project.settings?.audioTracks || []), {
          url: new URL(`audio/${file}`, location.href).href,
          label: entry ? localized({ ar: entry.ar, en: entry.en }) : file,
          start,
          span: Math.max(4, totalDuration() - start),
          volume: Number(project.settings?.musicVolume ?? 0.18),
        }];
        project.settings = { ...(project.settings || {}), audioTracks: tracks };
        try {
          await api.put(`/api/projects/${project.id}`, { settings: project.settings });
          toast(localized({ ar: 'المسار اتضاف للتايم لاين', en: 'Track added to the timeline' }), 'ok');
          await refresh();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    const musicTrack = document.getElementById('music-track');
    if (musicTrack) {
      musicTrack.onchange = async () => {
        project.settings = { ...(project.settings || {}), musicTrack: musicTrack.value || null };
        try {
          await api.put(`/api/projects/${project.id}`, { settings: project.settings });
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    const volume = document.getElementById('music-volume');
    if (volume) {
      volume.onchange = () => {
        project.settings = { ...(project.settings || {}), musicVolume: Number(volume.value) };
        scheduleSave();
      };
    }
    const subtitleInput = document.getElementById('subtitle-input');
    if (subtitleInput) {
      subtitleInput.oninput = () => {
        const s = scene();
        if (s) {
          s.subtitle = subtitleInput.value;
          scheduleSave();
        }
      };
    }
    const speakerInput = document.getElementById('speaker-input');
    if (speakerInput) {
      speakerInput.oninput = () => {
        const s = scene();
        if (s) {
          s.speaker = speakerInput.value;
          scheduleSave();
        }
      };
    }
    const clientExportBtn = document.getElementById('client-export-btn');
    if (clientExportBtn) {
      if (!exportSupported()) {
        clientExportBtn.disabled = true;
        clientExportBtn.title = t('studio.clientExportUnsupported');
      }
      clientExportBtn.onclick = async () => {
        const scenes = (project?.scenes || []).filter((sc) => sc.videoUrl || sc.imageUrl).map((sc) => ({
          id: sc.id,
          videoUrl: sc.videoUrl || null,
          imageUrl: sc.videoUrl ? null : sc.imageUrl || null,
          duration: sc.duration,
          subtitle: sc.subtitle || sc.text || '',
          voiceUrl: sc.voiceUrl || null,
          speed: Number(sc.speed) || 1,
          transition: sc.transition || 'cut',
          grade: sc.grade || project?.settings?.grade || project?.settings?.style || 'cinematic',
          gradeFilter: (caps.grades.find((g) => g.id === (sc.grade || project?.settings?.grade || project?.settings?.style || 'cinematic')) || {}).filter || 'none',
        }));
        const musicAsset = (project?.assets || assets || []).find((a) => a.kind === 'music');
        if (!scenes.length) {
          toast(t('studio.clientExportNoScenes'), 'error');
          return;
        }
        clientExportBtn.disabled = true;
        const label = clientExportBtn.querySelector('span');
        const original = label ? label.textContent : '';
        try {
          const onProgress = (p) => {
            if (label && p.percent != null) label.textContent = `${t('studio.clientExporting')} ${p.percent}%`;
          };
          const pickedTrack = document.getElementById('music-track')?.value || project?.settings?.musicTrack || '';
          const pickedUrl = pickedTrack ? new URL(`audio/${pickedTrack}`, location.href).href : null;
          // The ad studio stores its bed in musicTracks; the timeline stores it in audioTracks. Both are
          // real tracks of this project and both belong in the exported mix.
          const storedTracks = [
            ...(project?.settings?.audioTracks || []),
            ...(project?.settings?.musicTracks || []),
          ];
          const timelineTracks = storedTracks.map((tr) => ({
            url: tr.url, start: Number(tr.start) || 0, volume: Number(tr.volume ?? project?.settings?.musicVolume ?? 0.18), loop: true,
          }));
          const audioOpts = {
            // Every timeline track is mixed at its own start. The single music pick is only used
            // when the timeline has no tracks of its own.
            musicUrl: timelineTracks.length ? null : (pickedUrl || musicAsset?.url || null),
            musicVolume: Number(project?.settings?.musicVolume ?? 0.18),
            tracks: timelineTracks,
          };
          // WebCodecs first: it muxes picture and sound into one MP4. MediaRecorder is the
          // fallback, and it cannot carry the audio track, so it renders picture only.
          let result = null;
          let path = 'webcodecs';
          if (webcodecsSupported()) {
            try {
              const dims = exportDims(project?.aspect, document.getElementById('export-res')?.value || '720p');
              const effects = {
                vignette: !!document.getElementById('fx-vignette')?.checked,
                grain: document.getElementById('fx-grain')?.checked ? 0.5 : 0,
                shake: Number(document.getElementById('fx-shake')?.value || 0),
              };
              try { window.__studioAudioOpts = JSON.parse(JSON.stringify(audioOpts)); } catch { window.__studioAudioOpts = audioOpts; }
              const burnSubtitles = !!document.getElementById('burn-subs')?.checked;
              result = await exportProjectMp4(scenes, { width: dims.width, height: dims.height, fps: 30, audio: audioOpts, effects, burnSubtitles, onProgress });
              try { window.__studioAudioReport = result.audio; } catch { /* diagnostics only */ }
            } catch (err) {
              result = null;
            }
          }
          if (!result) {
            path = 'mediarecorder';
            const dimsFallback = exportDims(project?.aspect, document.getElementById('export-res')?.value || '720p');
            result = await exportProject(scenes, { width: dimsFallback.width, height: dimsFallback.height, fps: 30, audio: null, onProgress });
          }
          window.__lastExportPath = path;
          downloadBlob(result.blob, `${(project?.title || 'cinema').replace(/[^\w\u0600-\u06FF-]+/g, '-')}.${result.extension}`);
          toast(t('studio.clientExportDone', { size: Math.round(result.bytes / 1024) }), 'ok');
          if (result.audio?.dropped) toast(t('studio.clientExportNoAudio'), 'error');
          else if (result.audio?.failed?.length) toast(t('studio.clientExportPartialAudio'), 'error');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          if (label) label.textContent = original;
          clientExportBtn.disabled = false;
        }
      };
    }
    const exportBtn = document.getElementById('export-btn');
    if (exportBtn) {
      // Same browser exporter as the timeline: it is the only path that can actually produce a file here.
      exportBtn.onclick = async () => {
        const target = document.getElementById('client-export-btn');
        if (target) {
          target.click();
          return;
        }
        exportBtn.disabled = true;
        try {
          await api.post(`/api/projects/${projectId}/export`, {
            resolution: document.getElementById('export-res').value,
            burnSubtitles: document.getElementById('burn-subs').checked,
          });
          toast(t('toast.exportStarted'), 'ok');
          await refresh();
          startPolling();
        } catch (err) {
          exportBtn.disabled = false;
          toast(err.message, 'error');
        }
      };
    }
    // drag to reorder scenes
    let dragId = null;
    view.querySelectorAll('[draggable=true]').forEach((el) => {
      el.ondragstart = () => {
        dragId = el.dataset.scene || el.dataset.clip;
        el.classList.add('dragging');
      };
      el.ondragend = () => el.classList.remove('dragging');
      el.ondragover = (event) => event.preventDefault();
      el.ondrop = async (event) => {
        event.preventDefault();
        const targetId = el.dataset.scene || el.dataset.clip;
        if (!dragId || dragId === targetId) return;
        const from = project.scenes.findIndex((s) => s.id === dragId);
        const to = project.scenes.findIndex((s) => s.id === targetId);
        if (from < 0 || to < 0) return;
        const [moved] = project.scenes.splice(from, 1);
        project.scenes.splice(to, 0, moved);
        await save();
        dragId = null;
        draw();
      };
    });
    wirePlayer();
  }

  ctx.state.cleanup = () => {
    clearInterval(pollTimer);
    clearTimeout(saveTimer);
  };

  draw();
}
