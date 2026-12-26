// Multitrack timeline: video, text and audio lanes over one project.
// Two ways to move a clip: drag it on a computer, or tap it and use the nudge buttons on a phone.
// Undo and autosave are built in from the start, because losing an edit is the thing people notice.

import { api } from '../api.js?v=my4iiatv';
import { esc } from '../ui.js?v=my4iiatv';
import { getLocale } from '../i18n.js?v=my4iiatv';
import { exportProjectMp4, downloadBlob, webcodecsSupported } from '../webcodecs-export.js?v=my4iiatv';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);
const PX_PER_SECOND = 46;

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function fromProject(project) {
  const settings = project.settings || {};
  if (settings.timeline && Array.isArray(settings.timeline.tracks) && settings.timeline.tracks.length) {
    return settings.timeline;
  }
  // Build the first timeline out of the scenes, so an existing project opens with real content.
  let cursor = 0;
  const clips = (project.scenes || []).map((scene) => {
    const speed = Math.max(0.25, Math.min(4, Number(scene.speed) || 1));
    const duration = Math.max(0.5, (Number(scene.duration) || 4) / speed);
    const clip = {
      id: uid('clip'),
      sceneId: scene.id,
      label: (scene.text || scene.subtitle || '').slice(0, 40) || `Scene ${scene.order + 1}`,
      start: Math.round(cursor * 10) / 10,
      duration,
      sourceDuration: Number(scene.duration) || 4,
      speed,
      url: scene.videoUrl || null,
      grade: scene.gradeFilter || 'none',
    };
    cursor += duration;
    return clip;
  });
  const tracks = [{ id: uid('trk'), kind: 'video', name: 'Video', clips }];
  const textClips = (project.scenes || [])
    .filter((s) => (s.subtitle || s.text || '').trim())
    .map((s, i) => {
      const speed = Math.max(0.25, Math.min(4, Number(s.speed) || 1));
      const duration = Math.max(0.5, (Number(s.duration) || 4) / speed);
      const start = (project.scenes || []).slice(0, i).reduce((acc, prev) => {
        const sp = Math.max(0.25, Math.min(4, Number(prev.speed) || 1));
        return acc + Math.max(0.5, (Number(prev.duration) || 4) / sp);
      }, 0);
      return { id: uid('clip'), label: (s.subtitle || s.text || '').slice(0, 40), start: Math.round(start * 10) / 10, duration, text: s.subtitle || s.text || '' };
    });
  tracks.push({ id: uid('trk'), kind: 'text', name: 'Text', clips: textClips });
  const musicTracks = Array.isArray(settings.musicTracks) ? settings.musicTracks : [];
  tracks.push({
    id: uid('trk'),
    kind: 'audio',
    name: 'Audio',
    clips: musicTracks.filter((t) => t && t.url).map((t) => ({
      id: uid('clip'),
      label: (t.name || 'music').slice(0, 24),
      start: Number(t.start) || 0,
      duration: Number(t.duration) || 45,
      url: t.url,
      volume: Number.isFinite(t.volume) ? t.volume : 0.18,
    })),
  });
  return { tracks, updatedAt: new Date().toISOString() };
}

export async function renderTimeline(ctx) {
  const { view, route } = ctx;
  const projectId = route.id;
  if (!projectId) {
    try {
      const list = await api.get('/api/projects');
      const first = (list.projects || [])[0];
      if (first) {
        location.hash = `#/timeline/${first.id}`;
        return null;
      }
    } catch {
      /* fall through to the message below */
    }
    view.innerHTML = `<div class="card"><p class="muted">${esc(L('افتحي مشروع من الرئيسية الأول.', 'Open a project from the dashboard first.'))}</p></div>`;
    return null;
  }

  view.innerHTML = `<div class="card"><p class="muted">${esc(L('بنجهّز الخط الزمني…', 'Loading the timeline…'))}</p></div>`;
  let data;
  // A second render can replace #view while this one is waiting; write nothing in that case.
  const viewAtStart = view;
  try {
    data = await api.get(`/api/projects/${projectId}`);
  } catch (err) {
    view.innerHTML = `<div class="card"><p class="muted">${esc(err.message || 'load-failed')}</p></div>`;
    return null;
  }
  if (!viewAtStart.isConnected) return null;
  const project = data.project;
  let timeline = fromProject(project);
  let droppedSessionClips = 0;
  for (const track of timeline.tracks) {
    const kept = track.clips.filter((c) => {
      const sessionOnly = typeof c.url === 'string' && c.url.startsWith('blob:');
      if (sessionOnly) droppedSessionClips += 1;
      return !sessionOnly;
    });
    track.clips = kept;
  }
  let selected = null;
  const undoStack = [];
  const redoStack = [];
  let saveTimer = null;
  let saving = false;

  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head">
          <h2>${esc(project.title || L('مشروع', 'Project'))}</h2>
          <span class="pill" id="tl-save-state">${esc(L('محفوظ', 'Saved'))}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button class="btn" id="tl-undo">↶ ${esc(L('تراجع', 'Undo'))}</button>
          <button class="btn" id="tl-redo">↷ ${esc(L('إعادة', 'Redo'))}</button>
          <span style="flex:1"></span>
          <button class="btn" id="tl-zoom-out">−</button>
          <button class="btn" id="tl-zoom-in">+</button>
          <button class="btn" id="tl-add-video">+ ${esc(L('مسار فيديو ثاني', 'Second video track'))}</button>
          <button class="btn primary" id="tl-export">${esc(L('تصدير من الخط الزمني', 'Export from the timeline'))}</button>
          <input id="tl-overlay-file" type="file" accept="video/*" style="display:none" />
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">
          <span style="font-size:12.5px;color:var(--muted)">${esc(L('موسيقى من المكتبة', 'Music from the library'))}</span>
          <select class="input" id="tl-music" style="max-width:240px">
            <option value="Ancient_Power_Of_Serpents.mp3">Ancient Power Of Serpents</option>
            <option value="BattleLoop2.mp3">Battle Loop 2</option>
            <option value="ChoirChordsBassMaster.mp3">Choir Chords Bass</option>
            <option value="Fantasy_Choir_1.mp3">Fantasy Choir 1</option>
          </select>
          <button class="btn" id="tl-add-music">${esc(L('أضيفي للمسار الصوتي', 'Add to the audio lane'))}</button>
        </div>
        ${droppedSessionClips ? `<p class="muted" style="font-size:12px;margin:8px 0 0;color:#ffb86b">${esc(L('مقطع الفيديو الثاني كان متحدد من الجلسة اللي فاتت ومش محفوظ، لازم تختاريه تاني.', 'A second-track clip was picked in an earlier session and is not stored, so it was removed. Pick the file again.'))}</p>` : ''}
        <div class="muted" id="tl-export-summary" style="font-size:12.5px;margin-top:8px"></div>
        <div class="muted" id="tl-export-progress" style="font-size:12.5px;margin-top:4px"></div>
        <div id="tl-export-out" style="margin-top:8px"></div>
        <div id="tl-nudge" style="display:none;gap:6px;flex-wrap:wrap;margin-top:10px;align-items:center"></div>
        <p class="muted" style="font-size:12px;margin:10px 0 0">
          ${esc(L(
            'على الكمبيوتر اسحبي المقطع بالماوس. على الموبايل اضغطي على المقطع وبعدين استخدمي أزرار التحريك والقص.',
            'On a computer, drag a clip with the mouse. On a phone, tap a clip and use the nudge and trim buttons.',
          ))}
        </p>
      </div>
      <div class="card">
        <div id="tl-lanes"></div>
      </div>
    </div>`;

  const lanesEl = view.querySelector('#tl-lanes');
  const saveState = view.querySelector('#tl-save-state');
  const nudgeEl = view.querySelector('#tl-nudge');
  let zoom = 1;

  const snapshot = () => JSON.stringify(timeline);
  const pushUndo = () => {
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
  };

  const scheduleSave = () => {
    saveState.textContent = L('بيتحفظ…', 'Saving…');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saving = true;
      try {
        const settings = { ...(project.settings || {}), timeline };
        await api.put(`/api/projects/${projectId}`, { settings });
        project.settings = settings;
        saveState.textContent = L('محفوظ', 'Saved');
      } catch (err) {
        saveState.textContent = L('الحفظ فشل', 'Save failed');
      } finally {
        saving = false;
      }
    }, 1200);
  };

  const findClip = (id) => {
    for (const track of timeline.tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return { track, clip };
    }
    return null;
  };

  const totalSeconds = () => timeline.tracks.reduce((max, t) => Math.max(max, ...t.clips.map((c) => c.start + c.duration), 0), 0);

  const renderLanes = () => {
    const total = Math.max(6, Math.ceil(totalSeconds() + 2));
    lanesEl.innerHTML = timeline.tracks.map((track) => `
      <div style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--muted);margin-bottom:4px">
          <b>${esc(track.name)}</b><span>${esc(track.kind)}</span>
        </div>
        <div class="tl-lane" data-track="${esc(track.id)}" style="position:relative;height:58px;background:#0c0c14;border:1px solid #1e1e2c;border-radius:10px;overflow-x:auto;overflow-y:hidden">
          <div style="position:relative;height:100%;width:${total * PX_PER_SECOND * zoom}px">
            ${track.clips.map((clip) => `
              <div class="tl-clip" data-clip="${esc(clip.id)}" data-track="${esc(track.id)}"
                   style="position:absolute;left:${clip.start * PX_PER_SECOND * zoom}px;width:${Math.max(28, clip.duration * PX_PER_SECOND * zoom)}px;top:6px;bottom:6px;
                          border-radius:8px;padding:6px 8px;font-size:11.5px;overflow:hidden;cursor:grab;
                          background:${selected === clip.id ? 'linear-gradient(135deg,#7b5cff,#3f8cff)' : track.kind === 'audio' ? '#123a2a' : track.kind === 'text' ? '#3a2a12' : '#1b1b2c'};
                          border:1px solid ${selected === clip.id ? '#a58bff' : '#2a2a3d'};color:#e8e8f2;user-select:none">
                ${esc(clip.label || '')}
              </div>`).join('')}
          </div>
        </div>
      </div>`).join('');

    lanesEl.querySelectorAll('.tl-clip').forEach((el) => {
      el.onclick = () => {
        selected = el.dataset.clip;
        renderLanes();
        renderNudge();
      };
      // Drag for a mouse or a finger that has one; the buttons below are the reliable path.
      let dragging = null;
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return; // phones use tap + nudge instead
        const found = findClip(el.dataset.clip);
        if (!found) return;
        dragging = { startX: e.clientX, startAt: found.clip.start, moved: false, id: found.clip.id };
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const delta = (e.clientX - dragging.startX) / (PX_PER_SECOND * zoom);
        if (Math.abs(delta) < 0.05) return;
        if (!dragging.moved) { pushUndo(); dragging.moved = true; }
        const found = findClip(dragging.id);
        if (found) {
          found.clip.start = Math.max(0, Math.round((dragging.startAt + delta) * 10) / 10);
          el.style.left = `${found.clip.start * PX_PER_SECOND * zoom}px`;
        }
      });
      el.addEventListener('pointerup', () => {
        if (dragging && dragging.moved) scheduleSave();
        dragging = null;
      });
    });
  };

  const nudge = (deltaStart, deltaDuration, edge) => {
    const found = selected ? findClip(selected) : null;
    if (!found) return;
    pushUndo();
    const clip = found.clip;
    if (edge === 'in') {
      const change = Math.min(deltaDuration, clip.duration - 0.5);
      clip.start = Math.max(0, Math.round((clip.start + change) * 10) / 10);
      clip.duration = Math.round((clip.duration - change) * 10) / 10;
    } else if (edge === 'out') {
      clip.duration = Math.max(0.5, Math.round((clip.duration + deltaDuration) * 10) / 10);
    } else {
      clip.start = Math.max(0, Math.round((clip.start + deltaStart) * 10) / 10);
    }
    renderLanes();
    scheduleSave();
  };

  const renderNudge = () => {
    const found = selected ? findClip(selected) : null;
    if (!found) { nudgeEl.style.display = 'none'; return; }
    nudgeEl.style.display = 'flex';
    nudgeEl.innerHTML = `
      <span style="font-size:12.5px;color:var(--muted)">${esc(L('المقطع المحدد:', 'Selected:'))} <b>${esc(found.clip.label || '')}</b></span>
      <button class="btn" data-act="left">← 0.5s</button>
      <button class="btn" data-act="right">0.5s →</button>
      <button class="btn" data-act="in-short">${esc(L('قص البداية', 'Trim start'))} +</button>
      <button class="btn" data-act="in-long">${esc(L('قص البداية', 'Trim start'))} −</button>
      <button class="btn" data-act="out-short">${esc(L('قص النهاية', 'Trim end'))} −</button>
      <button class="btn" data-act="out-long">${esc(L('قص النهاية', 'Trim end'))} +</button>
      <button class="btn" data-act="delete">${esc(L('حذف', 'Delete'))}</button>
      ${found.track.name === 'Video 2' ? `
        <span style="display:flex;gap:6px;align-items:center;font-size:12.5px">
          ${esc(L('حجم الطبقة', 'Layer size'))}
          <input type="range" min="0.15" max="1" step="0.05" data-overlay="scale" value="${Number(found.clip.scale) || 0.32}" style="width:100px" />
          ${esc(L('شفافية', 'Opacity'))}
          <input type="range" min="0.1" max="1" step="0.05" data-overlay="opacity" value="${Number(found.clip.opacity) || 1}" style="width:90px" />
          <select class="input" data-overlay="position" style="max-width:120px">
            <option value="tr" ${!found.clip.position || found.clip.position === 'tr' ? 'selected' : ''}>${esc(L('فوق يمين', 'Top right'))}</option>
            <option value="tl" ${found.clip.position === 'tl' ? 'selected' : ''}>${esc(L('فوق شمال', 'Top left'))}</option>
            <option value="br" ${found.clip.position === 'br' ? 'selected' : ''}>${esc(L('تحت يمين', 'Bottom right'))}</option>
            <option value="bl" ${found.clip.position === 'bl' ? 'selected' : ''}>${esc(L('تحت شمال', 'Bottom left'))}</option>
            <option value="center" ${found.clip.position === 'center' ? 'selected' : ''}>${esc(L('وسط', 'Centre'))}</option>
          </select>
        </span>` : ''}
      ${found.track.kind === 'text' ? `
        <span style="display:flex;gap:6px;align-items:center;font-size:12.5px">
          ${esc(L('مكان النص', 'Text position'))}
          <select class="input" data-style="position" style="max-width:130px">
            <option value="top" ${found.clip.position === 'top' ? 'selected' : ''}>${esc(L('فوق', 'Top'))}</option>
            <option value="middle" ${found.clip.position === 'middle' ? 'selected' : ''}>${esc(L('وسط', 'Middle'))}</option>
            <option value="bottom" ${!found.clip.position || found.clip.position === 'bottom' ? 'selected' : ''}>${esc(L('تحت', 'Bottom'))}</option>
          </select>
          <input type="color" data-style="color" value="${esc(found.clip.color || '#ffffff')}" />
          <input type="range" min="14" max="64" step="2" data-style="size" value="${Number(found.clip.size) || 32}" style="width:100px" />
        </span>` : ''}`;
    nudgeEl.querySelectorAll('[data-overlay]').forEach((input) => {
      input.oninput = () => {
        const found2 = findClip(selected);
        if (!found2) return;
        found2.clip[input.dataset.overlay] = input.dataset.overlay === 'position' ? input.value : Number(input.value);
        scheduleSave();
      };
    });
    nudgeEl.querySelectorAll('[data-style]').forEach((input) => {
      input.oninput = () => {
        const found2 = findClip(selected);
        if (!found2) return;
        if (input.dataset.style === 'size') found2.clip.size = Number(input.value);
        else found2.clip[input.dataset.style] = input.value;
        scheduleSave();
      };
    });
    nudgeEl.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        const act = b.dataset.act;
        if (act === 'left') nudge(-0.5, 0);
        else if (act === 'right') nudge(0.5, 0);
        else if (act === 'in-short') nudge(-0.5, 0, 'in');
        else if (act === 'in-long') nudge(0.5, 0, 'in');
        else if (act === 'out-short') nudge(0, -0.5, 'out');
        else if (act === 'out-long') nudge(0, 0.5, 'out');
        else if (act === 'delete') {
          pushUndo();
          found.track.clips = found.track.clips.filter((c) => c.id !== selected);
          selected = null;
          renderLanes();
          renderNudge();
          scheduleSave();
        }
      };
    });
  };

  view.querySelector('#tl-undo').onclick = () => {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    timeline = JSON.parse(undoStack.pop());
    selected = null;
    renderLanes();
    renderNudge();
    scheduleSave();
  };
  view.querySelector('#tl-redo').onclick = () => {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    timeline = JSON.parse(redoStack.pop());
    selected = null;
    renderLanes();
    renderNudge();
    scheduleSave();
  };
  view.querySelector('#tl-zoom-in').onclick = () => { zoom = Math.min(3, zoom + 0.25); renderLanes(); };
  view.querySelector('#tl-zoom-out').onclick = () => { zoom = Math.max(0.5, zoom - 0.25); renderLanes(); };

  const overlayInput = view.querySelector('#tl-overlay-file');
  const progressEl = view.querySelector('#tl-export-progress');
  const outEl = view.querySelector('#tl-export-out');

  view.querySelector('#tl-add-video').onclick = () => {
    pushUndo();
    let second = timeline.tracks.find((t) => t.kind === 'video' && t.name === 'Video 2');
    if (!second) {
      second = { id: uid('trk'), kind: 'video', name: 'Video 2', clips: [] };
      timeline.tracks.push(second);
      renderLanes();
      scheduleSave();
    }
    overlayInput.click();
  };

  view.querySelector('#tl-add-music').onclick = () => {
    const name = view.querySelector('#tl-music').value;
    let audioLane = timeline.tracks.find((t) => t.kind === 'audio');
    if (!audioLane) {
      audioLane = { id: uid('trk'), kind: 'audio', name: 'Audio', clips: [] };
      timeline.tracks.push(audioLane);
    }
    pushUndo();
    audioLane.clips.push({
      id: uid('clip'),
      label: name.replace(/\.mp3$/, ''),
      start: 0,
      duration: 45,
      url: `audio/${name}`,
      volume: 0.22,
    });
    renderLanes();
    scheduleSave();
  };

  overlayInput.onchange = async () => {
    const file = overlayInput.files && overlayInput.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.muted = true;
    probe.playsInline = true;
    probe.src = url;
    await new Promise((resolve) => {
      probe.onloadeddata = resolve;
      probe.onerror = resolve;
      setTimeout(resolve, 6000);
    });
    let duration = probe.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      await new Promise((resolve) => {
        probe.onseeked = resolve;
        probe.currentTime = 1e6;
        setTimeout(resolve, 2500);
      });
      duration = Number.isFinite(probe.duration) ? probe.duration : 3;
    }
    const second = timeline.tracks.find((t) => t.kind === 'video' && t.name === 'Video 2');
    if (!second) return;
    pushUndo();
    // The clip is uploaded and kept as a media asset; the timeline only stores its URL, so the
    // project stays small and the picture survives a reload.
    let storedUrl = url;
    if (file.size <= 1_500_000) {
      try {
        const apiBase = (typeof window !== 'undefined' && window.__API_BASE__) || '';
        const res = await fetch(`${apiBase}/api/projects/${projectId}/overlay`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'video/mp4' },
          credentials: 'include',
          body: file,
        });
        if (res.ok) {
          const body = await res.json();
          if (body && body.url) storedUrl = body.url;
        }
      } catch {
        storedUrl = url;
      }
    }
    second.clips.push({
      id: uid('clip'),
      label: (file.name || 'overlay').slice(0, 24),
      start: 0,
      duration: Math.round(Math.min(duration, 6) * 10) / 10,
      url: storedUrl,
      sessionOnly: storedUrl === url,
    });
    renderLanes();
    scheduleSave();
  };

  view.querySelector('#tl-export').onclick = async () => {
    if (!webcodecsSupported()) {
      progressEl.textContent = L(
        'المتصفح ده مش بيدعم التصدير من غير سيرفر. جرّبي Chrome أو Edge.',
        'This browser does not support in-browser export. Try Chrome or Edge.',
      );
      return;
    }
    const videoTracks = timeline.tracks.filter((t) => t.kind === 'video');
    const main = videoTracks.find((t) => t.name !== 'Video 2') || videoTracks[0];
    const overlayTrack = videoTracks.find((t) => t !== main);
    const ordered = (main ? main.clips : [])
      .filter((c) => c.url)
      .sort((a, b) => a.start - b.start);
    // Empty space on the lane becomes empty (black) time in the file instead of being skipped.
    const scenes = [];
    let cursor = 0;
    for (const clip of ordered) {
      const start = Number(clip.start) || 0;
      if (start > cursor + 0.05) {
        scenes.push({ gap: true, duration: Math.round((start - cursor) * 10) / 10 });
      }
      scenes.push({ videoUrl: clip.url, duration: Number(clip.duration) || 4, speed: 1, gradeFilter: clip.grade || 'none' });
      cursor = start + (Number(clip.duration) || 4);
    }
    if (!scenes.length) {
      progressEl.textContent = L('مفيش مقاطع فيديو في الخط الزمني.', 'There are no video clips on the timeline.');
      return;
    }
    const aspect = String(project.aspect || '16:9');
    const sizes = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [1080, 1080], '4:5': [864, 1080] };
    const [width, height] = sizes[aspect] || sizes['16:9'];
    const overlayClip = overlayTrack && overlayTrack.clips[0]
      ? {
        url: overlayTrack.clips[0].url,
        start: overlayTrack.clips[0].start,
        duration: overlayTrack.clips[0].duration,
        scale: Number(overlayTrack.clips[0].scale) || 0.32,
        opacity: Number.isFinite(overlayTrack.clips[0].opacity) ? overlayTrack.clips[0].opacity : 1,
        position: overlayTrack.clips[0].position || 'tr',
      }
      : null;
    const textLane = timeline.tracks.find((t) => t.kind === 'text') || { clips: [] };
    const textClips = textLane.clips.map((c) => ({
      start: Number(c.start) || 0,
      duration: Number(c.duration) || 2,
      text: c.text || c.label || '',
      position: c.position || 'bottom',
      size: Number(c.size) || undefined,
      color: c.color || undefined,
    })).filter((c) => c.text);
    const audioTrack = timeline.tracks.find((t) => t.kind === 'audio');
    const audioTracks = (audioTrack ? audioTrack.clips : [])
      .filter((c) => c.url)
      .map((c) => ({ url: c.url, start: c.start, volume: Number.isFinite(c.volume) ? c.volume : 0.2, loop: true }));
    const overlayNote = overlayClip ? L('مسار فيديو ثاني', 'second video track') : L('مفيش مسار فيديو ثاني', 'no second video track');
    const summaryEl = view.querySelector('#tl-export-summary');
    if (summaryEl) {
      summaryEl.textContent = `${L('اللي بيتصدّر', 'In this export')}: ${scenes.length} ${L('مقطع', 'clips')} · ${textClips.length} ${L('نص', 'text clips')} · ${overlayNote} · ${audioTracks.length} ${L('صوت', 'audio tracks')}`;
    }
    outEl.innerHTML = '';
    try {
      const res = await exportProjectMp4(scenes, {
        width,
        height,
        fps: 30,
        overlay: overlayClip,
        textClips,
        audio: audioTracks.length ? { tracks: audioTracks } : undefined,
        onProgress: (p) => {
          const pct = p && typeof p.percent === 'number' ? p.percent : 0;
          progressEl.textContent = `${L('بيتصدّر…', 'Exporting…')} ${pct}%`;
        },
      });
      window.__lastExport = res.blob; // a stable reference for checks, instead of hooking createObjectURL
      progressEl.textContent = `${L('خلص', 'Done')}: ${width}×${height} · ${(res.blob.size / 1048576).toFixed(1)} MB · ${res.durationSeconds}${L(' ثانية', 's')} · ${res.scenes} ${L('مقطع', 'clips')}`;
      const url = URL.createObjectURL(res.blob);
      outEl.innerHTML = `<video controls playsinline style="width:100%;max-width:360px;border-radius:12px;background:#000" src="${url}"></video>`;
      const btn = document.createElement('button');
      btn.className = 'btn primary';
      btn.style.marginTop = '8px';
      btn.textContent = L('حمّلي الملف', 'Download the file');
      btn.onclick = () => downloadBlob(res.blob, `${(project.title || 'timeline').replace(/[^\w\u0600-\u06FF-]+/g, '-').slice(0, 40)}-timeline.mp4`);
      outEl.appendChild(btn);
    } catch (err) {
      progressEl.textContent = `${L('فشل التصدير', 'Export failed')}: ${err && err.message ? err.message : err}`;
    }
  };

  renderLanes();
  return () => { if (saveTimer) clearTimeout(saveTimer); };
}
