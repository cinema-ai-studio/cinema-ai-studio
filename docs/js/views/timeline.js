// Multitrack timeline: video, text and audio lanes over one project.
// Two ways to move a clip: drag it on a computer, or tap it and use the nudge buttons on a phone.
// Undo and autosave are built in from the start, because losing an edit is the thing people notice.

import { api } from '../api.js?v=my37n7lh';
import { esc } from '../ui.js?v=my37n7lh';
import { getLocale } from '../i18n.js?v=my37n7lh';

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
  try {
    data = await api.get(`/api/projects/${projectId}`);
  } catch (err) {
    view.innerHTML = `<div class="card"><p class="muted">${esc(err.message || 'load-failed')}</p></div>`;
    return null;
  }
  const project = data.project;
  let timeline = fromProject(project);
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
        </div>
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
      <button class="btn" data-act="delete">${esc(L('حذف', 'Delete'))}</button>`;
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

  renderLanes();
  return () => { if (saveTimer) clearTimeout(saveTimer); };
}
