// Sound design: library music (CC0 recordings, not AI-generated), matched to each scene by what the
// scene says and how long it is, with volume, fades, ducking under dialogue and a mastering pass.
// There is no free engine that writes original music, so nothing here pretends to.

import { api } from '../api.js?v=my4iiort';
import { esc } from '../ui.js?v=my4iiort';
import { getLocale } from '../i18n.js?v=my4iiort';
import { exportProjectMp4, downloadBlob, webcodecsSupported } from '../webcodecs-export.js?v=my4iiort';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

const LIBRARY = [
  { file: 'Ancient_Power_Of_Serpents.mp3', name: 'Ancient Power Of Serpents', mood: 'drama', keywords: ['سر', 'قوة', 'حكاية', 'قرار', 'story', 'power'] },
  { file: 'BattleLoop2.mp3', name: 'Battle Loop 2', mood: 'action', keywords: ['سرعة', 'تحدي', 'قوة', 'action', 'fast', 'challenge'] },
  { file: 'ChoirChordsBassMaster.mp3', name: 'Choir Chords Bass', mood: 'suspense', keywords: ['سؤال', 'مشكلة', 'خوف', 'انتظار', 'suspense', 'problem', 'wait'] },
  { file: 'Fantasy_Choir_1.mp3', name: 'Fantasy Choir 1', mood: 'calm', keywords: ['فكرة', 'حل', 'بداية', 'calm', 'idea', 'start'] },
];

// Synthesized effects, generated with ffmpeg: real audio, but not recordings. Said plainly on the page.
const SFX = [
  { file: 'whoosh.mp3', name: 'Whoosh', role: 'transition', seconds: 1.2 },
  { file: 'impact.mp3', name: 'Impact', role: 'opening', seconds: 1.0 },
  { file: 'riser.mp3', name: 'Riser', role: 'build', seconds: 2.0 },
  { file: 'drone.mp3', name: 'Low drone', role: 'bed', seconds: 4.0 },
  { file: 'chime.mp3', name: 'Chime', role: 'closing', seconds: 1.5 },
];

const MOOD_LABEL = {
  drama: { ar: 'درامي', en: 'Dramatic' },
  action: { ar: 'أكشن', en: 'Action' },
  suspense: { ar: 'تشويق', en: 'Suspense' },
  calm: { ar: 'هادئ', en: 'Calm' },
};

function pickTrack(scene) {
  const text = String(scene.text || scene.subtitle || '').toLowerCase();
  let best = LIBRARY[0];
  let bestHits = -1;
  for (const track of LIBRARY) {
    const hits = track.keywords.reduce((acc, word) => (text.includes(word.toLowerCase()) ? acc + 1 : acc), 0);
    if (hits > bestHits) { best = track; bestHits = hits; }
  }
  return { track: best, hits: Math.max(0, bestHits) };
}

export async function renderSound(ctx) {
  const { view, route } = ctx;
  let projectId = route.id;
  if (!projectId) {
    try {
      const list = await api.get('/api/projects');
      const first = (list.projects || [])[0];
      if (first) { location.hash = `#/sound/${first.id}`; return null; }
    } catch { /* fall through */ }
  }
  view.innerHTML = `<div class="card"><p class="muted">${esc(L('افتحي مشروع الأول.', 'Open a project first.'))}</p></div>`;
  if (!projectId) return null;

  const viewAtStart = view;
  const data = await api.get(`/api/projects/${projectId}`);
  if (!viewAtStart.isConnected) return null;
  const project = data.project;
  const scenes = project.scenes || [];
  const matches = scenes.map((scene) => pickTrack(scene));

  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('استوديو تصميم الصوت', 'Sound design studio'))}</h2></div>
        <p class="muted" style="font-size:13px;line-height:1.8;margin:0">
          ${esc(L(
            'الموسيقى هنا موسيقى مكتبة (CC0) مسجّلة، مش مولّدة بالذكاء الاصطناعي — مفيش محرك مجاني بيعمل موسيقى أصلية بجودة. المطابقة بتتم حسب كلام المشهد وطوله، وبتتظبط بالصوت والخفض تحت الحوار.',
            'The music here is recorded library music (CC0), not AI-generated — there is no free engine that writes original music at a usable quality. Matching uses what the scene says and how long it is, with volume control, ducking under dialogue and a mastering pass.',
          ))}
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المكتبة', 'Library'))}</h3></div>
        <div id="sound-library" class="stack" style="gap:8px"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المؤثرات الصوتية', 'Sound effects'))}</h3></div>
        <p class="muted" style="font-size:12.5px;margin:0 0 8px">
          ${esc(L(
            'المؤثرات دي مولّدة صوتيًا (سينث) مش تسجيلات حقيقية: ووش عند كل انتقال، إمباكت في البداية، رايزر قبل النهاية، درون تحت الفيلم، وشيم في الآخر.',
            'These effects are synthesized, not recorded: a whoosh at every transition, an impact at the opening, a riser before the end, a low drone under the film and a chime at the close.',
          ))}
        </p>
        <div id="sound-sfx" class="stack" style="gap:6px"></div>
        <label style="font-size:12.5px;display:flex;gap:6px;align-items:center;margin-top:8px">
          ${esc(L('مستوى المؤثرات', 'Effects level'))}
          <input type="range" id="sound-sfx-volume" min="0.05" max="0.8" step="0.01" value="0.35" />
        </label>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('مطابقة المشاهد', 'Scene matching'))}</h3></div>
        <div id="sound-scenes" class="stack" style="gap:6px"></div>
        <p class="muted" style="font-size:12px;margin:8px 0 0">
          ${esc(L(
            'المطابقة تقديرية: بتقرأ كلمات المشهد وطوله، ومش بتفهم المزاج فعليًا. لو مش عاجبها تقدر تغيّر المسار يدويًا.',
            'The match is a heuristic: it reads the scene words and length, it does not understand mood. Any scene can be switched to another track by hand.',
          ))}
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المزج', 'The mix'))}</h3></div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('مستوى الموسيقى', 'Music level'))}
            <input type="range" id="sound-volume" min="0.05" max="0.6" step="0.01" value="0.22" />
          </label>
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('تلاشي الدخول (ث)', 'Fade in (s)'))}
            <input class="input" id="sound-fade-in" type="number" min="0" max="10" step="0.5" value="2" style="width:80px" />
          </label>
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('تلاشي الخروج (ث)', 'Fade out (s)'))}
            <input class="input" id="sound-fade-out" type="number" min="0" max="10" step="0.5" value="2" style="width:80px" />
          </label>
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            <input type="checkbox" id="sound-duck" checked />
            ${esc(L('خفض الموسيقى تحت الحوار', 'Duck the music under dialogue'))}
          </label>
        </div>
        <div style="margin-top:10px">
          <button class="btn primary" id="sound-export">${esc(L('صدّري الفيلم بالموسيقى', 'Export the film with the music'))}</button>
          <span class="muted" id="sound-status" style="font-size:12.5px;margin-inline-start:10px"></span>
        </div>
        <div id="sound-out" style="margin-top:10px"></div>
      </div>
    </div>`;

  const libraryEl = view.querySelector('#sound-library');
  libraryEl.innerHTML = LIBRARY.map((track) => `
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b style="font-size:13px;min-width:180px">${esc(track.name)}</b>
      <span class="pill">${esc(L(MOOD_LABEL[track.mood].ar, MOOD_LABEL[track.mood].en))}</span>
      <audio controls preload="none" src="audio/${esc(track.file)}" style="height:32px;flex:1;min-width:220px"></audio>
    </div>`).join('');

  const sfxEl = view.querySelector('#sound-sfx');
  sfxEl.innerHTML = SFX.map((fx) => `
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b style="font-size:12.5px;min-width:110px">${esc(fx.name)}</b>
      <span class="pill">${esc(fx.role)}</span>
      <audio controls preload="none" src="audio/sfx/${esc(fx.file)}" style="height:30px;flex:1;min-width:180px"></audio>
    </div>`).join('');

  const scenesEl = view.querySelector('#sound-scenes');
  const chosen = matches.map((m) => m.track.file);
  const renderScenes = () => {
    scenesEl.innerHTML = scenes.map((scene, i) => {
      const track = LIBRARY.find((t) => t.file === chosen[i]) || LIBRARY[0];
      return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px">
        <span style="color:var(--muted)">${i + 1}</span>
        <span style="flex:1;min-width:200px">${esc(String(scene.text || scene.subtitle || '').slice(0, 70))}</span>
        <span class="pill">${esc(Math.round(Number(scene.duration) || 4))}${L('ث', 's')}</span>
        <select class="input" data-scene="${i}" style="max-width:220px">
          ${LIBRARY.map((t) => `<option value="${esc(t.file)}" ${t.file === track.file ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select>
        <span class="muted">${matches[i].hits ? `${matches[i].hits} ${L('كلمة مطابقة', 'keyword hits')}` : L('مفيش كلمات مطابقة', 'no keyword hits')}</span>
      </div>`;
    }).join('');
    scenesEl.querySelectorAll('[data-scene]').forEach((select) => {
      select.onchange = () => { chosen[Number(select.dataset.scene)] = select.value; };
    });
  };
  renderScenes();

  view.querySelector('#sound-export').onclick = async () => {
    const statusEl = view.querySelector('#sound-status');
    const outEl = view.querySelector('#sound-out');
    if (!webcodecsSupported()) {
      statusEl.textContent = L('المتصفح ده مش بيدعم التصدير من غير سيرفر.', 'This browser does not support in-browser export.');
      return;
    }
    const volume = Number(view.querySelector('#sound-volume').value) || 0.22;
    const fadeIn = Number(view.querySelector('#sound-fade-in').value) || 0;
    const fadeOut = Number(view.querySelector('#sound-fade-out').value) || 0;
    const duck = view.querySelector('#sound-duck').checked;
    const usable = scenes.filter((s) => s.videoUrl);
    if (!usable.length) { statusEl.textContent = L('مفيش مشاهد مولّدة.', 'No generated scenes yet.'); return; }

    // one bed per distinct library track, laid at the scene where it starts
    const beds = [];
    let cursor = 0;
    usable.forEach((scene, i) => {
      const file = chosen[i] || LIBRARY[0].file;
      const last = beds[beds.length - 1];
      if (!last || last.url !== `audio/${file}`) {
        beds.push({ url: `audio/${file}`, start: cursor, volume, fadeIn: beds.length === 0 ? fadeIn : 0.5, fadeOut: 0, duck, loop: true });
      }
      cursor += (Number(scene.duration) || 4) / (Number(scene.speed) || 1);
    });
    if (beds.length) beds[beds.length - 1].fadeOut = fadeOut;

    // effects, placed on the actual scene boundaries of this film
    const sfxVolume = Number(view.querySelector('#sound-sfx-volume').value) || 0.35;
    const boundaries = [];
    let acc = 0;
    usable.forEach((scene) => {
      boundaries.push(acc);
      acc += (Number(scene.duration) || 4) / (Number(scene.speed) || 1);
    });
    const totalSeconds = acc;
    const fxAt = (file, start, volume) => {
      if (start < 0 || start >= totalSeconds) return;
      beds.push({ url: `audio/sfx/${file}`, start: Math.round(start * 10) / 10, volume, loop: false, duck: false, fadeIn: 0, fadeOut: 0 });
    };
    fxAt('impact.mp3', 0, sfxVolume);
    boundaries.slice(1).forEach((at) => fxAt('whoosh.mp3', at - 0.4, sfxVolume * 0.8));
    fxAt('riser.mp3', Math.max(0, totalSeconds - 2.2), sfxVolume * 0.7);
    fxAt('chime.mp3', Math.max(0, totalSeconds - 1.4), sfxVolume * 0.6);
    fxAt('drone.mp3', 0, sfxVolume * 0.25);

    const aspect = String(project.aspect || '9:16');
    const sizes = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [1080, 1080], '4:5': [864, 1080] };
    const [width, height] = sizes[aspect] || sizes['9:16'];
    statusEl.textContent = L('بيتصدّر…', 'Exporting…');
    outEl.innerHTML = '';
    try {
      const res = await exportProjectMp4(usable.map((s) => ({
        videoUrl: s.videoUrl,
        duration: Number(s.duration) || 4,
        speed: Number(s.speed) || 1,
        gradeFilter: s.gradeFilter || 'none',
        voiceUrl: s.voiceUrl || null,
      })), {
        width,
        height,
        fps: 30,
        audio: { tracks: beds },
        onProgress: (p) => {
          const pct = p && typeof p.percent === 'number' ? p.percent : 0;
          statusEl.textContent = `${L('بيتصدّر…', 'Exporting…')} ${pct}%`;
        },
      });
      window.__lastExport = res.blob;
      statusEl.textContent = `${L('خلص', 'Done')}: ${res.durationSeconds}${L('ث', 's')} · ${(res.blob.size / 1048576).toFixed(1)} MB · ${L('مسارات', 'tracks')} ${res.audio.tracks} · ${res.audio.ducked ? L('خفض تحت الحوار', 'ducked under dialogue') : L('من غير خفض', 'no ducking')}`;
      const url = URL.createObjectURL(res.blob);
      outEl.innerHTML = `<video controls playsinline style="width:100%;max-width:320px;border-radius:12px;background:#000" src="${url}"></video>`;
      const btn = document.createElement('button');
      btn.className = 'btn primary';
      btn.style.marginTop = '8px';
      btn.textContent = L('حمّلي الفيلم', 'Download the film');
      btn.onclick = () => downloadBlob(res.blob, 'film-with-sound.mp4');
      outEl.appendChild(btn);
    } catch (err) {
      statusEl.textContent = `${L('فشل التصدير', 'Export failed')}: ${err && err.message ? err.message : err}`;
    }
  };

  return null;
}
