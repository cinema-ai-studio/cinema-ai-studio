// Dubbing studio: a script with speakers, translated and spoken by the free engine voice.
// What is real here: one Arabic (MSA) engine voice and one English voice, per-line synthesis,
// per-speaker speed, translation, timing, subtitles and a mix. What is not: the Gulf, Saudi and
// Levantine dialects at quality, lip sync, and voice cloning of any kind. Those are stated on the page.

import { api } from '../api.js?v=my52gjy6';
import { esc } from '../ui.js?v=my52gjy6';
import { getLocale } from '../i18n.js?v=my52gjy6';
import { downloadBlob } from '../webcodecs-export.js?v=my52gjy6';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

function parseScript(text) {
  const lines = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const match = line.match(/^([^:：]{1,24})[:：]\s*(.+)$/);
    if (match) {
      lines.push({ speaker: match[1].trim(), text: match[2].trim(), order: i });
    } else {
      lines.push({ speaker: L('متحدث 1', 'Speaker 1'), text: line, order: i });
    }
  });
  return lines;
}

function toSrt(cues) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = (sec) => {
    const s = Math.max(0, sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rest = s % 60;
    return `${pad(h)}:${pad(m)}:${pad(Math.floor(rest))},${pad(Math.round((rest % 1) * 1000), 3)}`;
  };
  return cues.map((cue, i) => `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`).join('\n');
}

export async function renderDubbing(ctx) {
  const { view } = ctx;
  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('استوديو الدبلجة', 'Dubbing studio'))}</h2></div>
        <p class="muted" style="font-size:13px;line-height:1.8;margin:0 0 8px">
          ${esc(L(
            'اكتبي السكريبت سطر لكل متحدث بالشكل "سلمى: النص". كل سطر بيتكلم بصوت المحرك المجاني، وكل متحدث تقدر تخليه أسرع أو أبطأ.',
            'Write the script one line per speaker as "Salma: the line". Every line is spoken by the free engine voice, and each speaker can be set faster or slower.',
          ))}
        </p>
        <p class="muted" style="font-size:12.5px;line-height:1.8;margin:0;color:#ffb86b">
          ${esc(L(
            'اللي متاح فعلًا: صوت عربي فصحى واحد وصوت إنجليزي واحد. اللهجات السعودية والخليجية والشامية بجودة مش متاحة على أدوات مجانية، ومفيش مزامنة شفايف (محتاجة خدمة مدفوعة)، ومفيش استنساخ صوت لأي حد — أصوات المحرك فقط.',
            'What actually exists: one MSA Arabic voice and one English voice. Saudi, Gulf and Levantine dialects are not available at quality on free tools, lip sync needs a paid service, and there is no voice cloning of anyone — engine voices only.',
          ))}
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('السكريبت', 'Script'))}</h3></div>
        <textarea class="input" id="dub-script" rows="7" style="width:100%;font-family:inherit"></textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center">
          <select class="input" id="dub-lang" style="max-width:200px">
            <option value="ar">${esc(L('عربي (فصحى)', 'Arabic (MSA)'))}</option>
            <option value="en">${esc(L('إنجليزي', 'English'))}</option>
          </select>
          <button class="btn" id="dub-translate">${esc(L('ترجمي السطور', 'Translate the lines'))}</button>
          <button class="btn primary" id="dub-synth">${esc(L('ولّدي الأصوات', 'Generate the voices'))}</button>
          <button class="btn" id="dub-srt">${esc(L('نزّلي الترجمة SRT', 'Download the subtitles (SRT)'))}</button>
          <button class="btn" id="dub-to-timeline">${esc(L('حطي السطور على الخط الزمني', 'Put the lines on the timeline'))}</button>
        </div>
        <div class="muted" id="dub-status" style="font-size:12.5px;margin-top:8px"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('السطور', 'Lines'))}</h3><span class="pill" id="dub-total">0.0s</span></div>
        <div id="dub-lines" class="stack" style="gap:8px"></div>
      </div>
    </div>`;

  const scriptEl = view.querySelector('#dub-script');
  // Opened from inside a project, the box shows that project's own lines. The sample script is only a
  // starting point for someone who arrived here with no project, never a substitute for the real one.
  if (ctx.route && ctx.route.id) {
    try {
      const data = await api.get(`/api/projects/${ctx.route.id}`);
      const scenes = data.project.scenes || [];
      const fromScenes = scenes
        .filter((sc) => (sc.text || '').trim())
        .map((sc) => `${sc.speaker ? `${sc.speaker}: ` : ''}${String(sc.text).replace(/^[^:：]{1,24}[:：]\s*/, '').trim()}`)
        .join('\n');
      scriptEl.value = fromScenes || '';
      if (!fromScenes) scriptEl.placeholder = L('المشروع ده مفيهوش سطور لسه.', 'This project has no lines yet.');
    } catch {
      scriptEl.placeholder = L('مش قادر أقرا المشروع.', 'Could not read the project.');
    }
  } else {
    scriptEl.value = 'سلمى: إزاي مشروع صغير يوصل للناس على إنستجرام؟\nكريم: السر مش في الإعلان، السر في أول تلات ثواني.\nسلمى: يعني إيه؟\nكريم: خلّي المشاهد يشوف النتيجة قبل ما تقول أي حاجة.';
  }
  const langEl = view.querySelector('#dub-lang');
  const statusEl = view.querySelector('#dub-status');
  const linesEl = view.querySelector('#dub-lines');
  const totalEl = view.querySelector('#dub-total');
  let lines = [];
  const synthesized = []; // { index, url, seconds, speaker }

  const speeds = new Map(); // speaker -> playback rate

  const renderLines = () => {
    lines = parseScript(scriptEl.value);
    const speakers = [...new Set(lines.map((l) => l.speaker))];
    linesEl.innerHTML = lines.map((line, i) => `
      <div class="card" style="padding:10px" data-line="${i}">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <b style="font-size:13px">${esc(line.speaker)}</b>
          <span style="flex:1"></span>
          <label style="font-size:12px;color:var(--muted);display:flex;gap:6px;align-items:center">
            ${esc(L('سرعة', 'Speed'))}
            <input type="range" min="0.7" max="1.3" step="0.05" value="${speeds.get(line.speaker) || 1}" data-speed="${esc(line.speaker)}" style="width:110px" />
          </label>
          <span class="muted" style="font-size:12px" data-len="${i}">—</span>
        </div>
        <div style="font-size:13px;line-height:1.7;margin-top:6px">${esc(line.text)}</div>
        <div style="margin-top:6px" data-audio="${i}"></div>
      </div>`).join('');

    linesEl.querySelectorAll('[data-speed]').forEach((input) => {
      input.oninput = () => {
        speeds.set(input.dataset.speed, Number(input.value) || 1);
        linesEl.querySelectorAll(`[data-speed="${CSS.escape(input.dataset.speed)}"]`).forEach((other) => {
          if (other !== input) other.value = input.value;
        });
      };
    });
    totalEl.textContent = '0.0s';
    return speakers;
  };

  renderLines();
  scriptEl.oninput = () => renderLines();

  view.querySelector('#dub-translate').onclick = async () => {
    const target = langEl.value === 'ar' ? 'en' : 'ar';
    statusEl.textContent = L('جاري الترجمة…', 'Translating…');
    let done = 0;
    const translated = [];
    for (const line of lines) {
      try {
        const res = await api.post('/api/dub/translate', { text: line.text, target });
        translated.push({ ...line, text: res.text });
        done += 1;
      } catch (err) {
        translated.push(line);
        statusEl.textContent = `${L('الترجمة وقفت عند السطر', 'Translation stopped at line')} ${done + 1}: ${err.message || err}`;
        break;
      }
      statusEl.textContent = `${L('اترجمة', 'Translated')} ${done}/${lines.length}`;
      // the free service allows one request every 45 seconds on the same network
      if (done < lines.length) await new Promise((r) => setTimeout(r, 2000));
    }
    scriptEl.value = translated.map((l) => `${l.speaker}: ${l.text}`).join('\n');
    langEl.value = target;
    renderLines();
    if (done === lines.length) statusEl.textContent = L('خلصت الترجمة.', 'Translation done.');
  };

  view.querySelector('#dub-synth').onclick = async () => {
    const lang = langEl.value;
    statusEl.textContent = L('جاري توليد الأصوات…', 'Generating the voices…');
    let total = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      try {
        const res = await api.post('/api/dub/synthesize', { text: line.text, lang });
        const rate = speeds.get(line.speaker) || 1;
        const audio = new Audio(res.audioUrl);
        audio.playbackRate = rate;
        const holder = linesEl.querySelector(`[data-audio="${i}"]`);
        if (holder) {
          holder.innerHTML = '';
          audio.controls = true;
          audio.style.width = '100%';
          holder.appendChild(audio);
        }
        const seconds = await new Promise((resolve) => {
          audio.onloadedmetadata = () => resolve(audio.duration || 0);
          setTimeout(() => resolve(0), 4000);
        });
        const outSeconds = seconds / rate;
        synthesized[i] = { index: i, url: res.audioUrl, seconds: outSeconds, speaker: line.speaker };
        const lenEl = linesEl.querySelector(`[data-len="${i}"]`);
        if (lenEl) lenEl.textContent = `${outSeconds.toFixed(1)}s`;
        total += outSeconds;
        totalEl.textContent = `${total.toFixed(1)}s`;
        statusEl.textContent = `${L('جاهز', 'Ready')} ${i + 1}/${lines.length}`;
      } catch (err) {
        statusEl.textContent = `${L('وقف عند السطر', 'Stopped at line')} ${i + 1}: ${err.message || err}`;
        break;
      }
    }
  };

  view.querySelector('#dub-to-timeline').onclick = async () => {
    const ready = synthesized.filter(Boolean);
    if (!ready.length) {
      statusEl.textContent = L('ولّدي الأصوات الأول.', 'Generate the voices first.');
      return;
    }
    const projectId = ctx.route.id;
    if (!projectId) {
      statusEl.textContent = L('افتحي الصفحة من داخل مشروع.', 'Open this page from inside a project.');
      return;
    }
    statusEl.textContent = L('بنحفظ السطور على الخط الزمني…', 'Saving the lines onto the timeline…');
    try {
      const data = await api.get(`/api/projects/${projectId}`);
      const settings = data.project.settings || {};
      const timeline = settings.timeline && Array.isArray(settings.timeline.tracks) && settings.timeline.tracks.length
        ? settings.timeline
        : { tracks: [{ id: 'trk_video', kind: 'video', name: 'Video', clips: [] }, { id: 'trk_text', kind: 'text', name: 'Text', clips: [] }, { id: 'trk_audio', kind: 'audio', name: 'Audio', clips: [] }] };
      let audioLane = timeline.tracks.find((t) => t.kind === 'audio');
      if (!audioLane) {
        audioLane = { id: `trk_${Math.random().toString(36).slice(2, 9)}`, kind: 'audio', name: 'Audio', clips: [] };
        timeline.tracks.push(audioLane);
      }
      // each line starts where the previous one ended, so the dialogue plays in order
      let cursor = 0;
      for (const line of ready) {
        audioLane.clips.push({
          id: `clip_${Math.random().toString(36).slice(2, 9)}`,
          label: `دبلجة ${line.speaker}`,
          start: Math.round(cursor * 10) / 10,
          duration: Math.round(line.seconds * 10) / 10,
          url: line.url,
          volume: 1,
          duck: false,
          loop: false,
        });
        cursor += line.seconds;
      }
      settings.timeline = timeline;
      await api.put(`/api/projects/${projectId}`, { settings });
      statusEl.textContent = `${L('اتحفظت', 'Saved')} ${ready.length} ${L('سطر على الخط الزمني', 'lines on the timeline')} · ${cursor.toFixed(1)}s`;
    } catch (err) {
      statusEl.textContent = `${L('الحفظ فشل', 'Saving failed')}: ${err.message || err}`;
    }
  };

  view.querySelector('#dub-srt').onclick = () => {
    let cursor = 0;
    const cues = lines.map((line) => {
      const rate = speeds.get(line.speaker) || 1;
      // ~14 characters per second of speech is the usual subtitle reading rate
      const seconds = Math.max(1.2, line.text.length / (14 * rate));
      const cue = { start: cursor, end: cursor + seconds, text: line.text };
      cursor += seconds;
      return cue;
    });
    const blob = new Blob([toSrt(cues)], { type: 'application/x-subrip' });
    downloadBlob(blob, 'dubbing.srt');
    statusEl.textContent = `${L('الترجمة نزلت', 'Subtitles downloaded')} · ${cues.length} ${L('سطر', 'lines')}`;
  };

  return null;
}
