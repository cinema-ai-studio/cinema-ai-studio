// Generation job runner. Jobs only succeed when a provider returns a real video file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { all, get, run } from './db.js';
import { catalogEntry, ProviderError } from './providers.js';
import { decryptJson, newId } from './crypto.js';
import { renderVoiceover, renderMusic } from './audio.js';
import { exportProject } from './export.js';

const MEDIA_ROOT = process.env.MEDIA_DIR || path.resolve('./storage/media');
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const JOB_TIMEOUT_MS = 25 * 60 * 1000;

export function mediaRoot() {
  return MEDIA_ROOT;
}

export async function ensureMediaDirs(userId) {
  const dir = path.join(MEDIA_ROOT, userId);
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

export function publicUrl(req, relPath) {
  const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/$/, '')}/media/${relPath}`;
}

async function userProvider(userId, providerId) {
  const row = await get('SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [userId, providerId]);
  if (!row) return null;
  const config = decryptJson(row.config_enc);
  if (!config) return null;
  return { row, config };
}

export async function pickProvider(userId, mode) {
  const rows = await all('SELECT * FROM provider_configs WHERE user_id = ? ORDER BY created_at ASC', [userId]);
  const wanted = mode === 'image2video' ? 'image2video' : 'text2video';
  for (const row of rows) {
    const entry = catalogEntry(row.provider);
    if (!entry) continue;
    if (!entry.capabilities.includes(wanted)) continue;
    const config = decryptJson(row.config_enc);
    if (!config) continue;
    return { row, config, entry };
  }
  return null;
}

export async function downloadToFile(url, destPath, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8 * 60 * 1000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len && len > MAX_VIDEO_BYTES) throw new Error('video file is too large');
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    const out = fs.createWriteStream(destPath);
    let written = 0;
    for await (const chunk of res.body) {
      written += chunk.length;
      if (written > MAX_VIDEO_BYTES) {
        out.destroy();
        throw new Error('video file is too large');
      }
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    return written;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

async function refund(job, reason) {
  if (!job.credits_cost) return;
  await run('UPDATE users SET credits = credits + ? WHERE id = ?', [job.credits_cost, job.user_id]);
  await run('INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'),
    job.user_id,
    job.credits_cost,
    reason,
    job.id,
    new Date().toISOString(),
  ]);
}

async function finish(job, patch) {
  const now = new Date().toISOString();
  const fields = Object.keys(patch);
  const sets = fields.map((f) => `${f} = ?`).join(', ');
  await run(`UPDATE jobs SET ${sets}, updated_at = ? WHERE id = ?`, [...fields.map((f) => patch[f]), now, job.id]);
}

async function attachVideoToScene(job, url, relPath, meta) {
  const project = await get('SELECT * FROM projects WHERE id = ?', [job.project_id]);
  if (!project) return;
  const scenes = parseJson(project.scenes, []);
  const idx = scenes.findIndex((s) => s.id === job.scene_id);
  if (idx === -1) return;
  scenes[idx] = {
    ...scenes[idx],
    videoUrl: url,
    videoAssetId: relPath,
    videoProvider: job.provider,
    videoMeta: meta || {},
    status: 'ready',
    generatedAt: new Date().toISOString(),
  };
  await run('UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [
    JSON.stringify(scenes),
    new Date().toISOString(),
    project.id,
  ]);
}

async function handleVideoJob(job) {
  const found = await userProvider(job.user_id, job.provider);
  if (!found) {
    await refund(job, 'refund: provider removed');
    await finish(job, {
      status: 'failed',
      error_code: 'PROVIDER_NOT_CONNECTED',
      error: 'The provider used for this job was disconnected before it finished.',
    });
    return;
  }
  const entry = catalogEntry(job.provider);
  const request = parseJson(job.request, {});

  if (job.status === 'queued') {
    try {
      const submitted = await entry.adapter.submit(found.config, request);
      await finish(job, {
        status: 'running',
        progress: 8,
        provider_job_id: submitted.providerJobId,
        result: JSON.stringify({ meta: submitted.meta || {} }),
      });
    } catch (err) {
      const code = err instanceof ProviderError ? err.code : 'PROVIDER_SUBMIT_FAILED';
      await refund(job, 'refund: submit failed');
      await finish(job, {
        status: 'failed',
        error_code: code,
        error: err.message || 'The provider rejected the request.',
        result: JSON.stringify({ detail: err.detail || null }),
      });
    }
    return;
  }

  const startedAt = new Date(job.created_at).getTime();
  if (Date.now() - startedAt > JOB_TIMEOUT_MS) {
    await refund(job, 'refund: timeout');
    await finish(job, { status: 'failed', error_code: 'TIMEOUT', error: 'The provider did not finish in time.' });
    return;
  }

  const meta = parseJson(job.result, {}).meta || {};
  const polled = await entry.adapter.poll(found.config, {
    providerJobId: job.provider_job_id,
    meta,
    progress: job.progress,
    request,
  });

  if (polled.status === 'running') {
    await finish(job, { progress: Math.max(job.progress || 8, polled.progress || 10) });
    return;
  }

  if (polled.status === 'failed') {
    await refund(job, 'refund: generation failed');
    await finish(job, {
      status: 'failed',
      error_code: polled.errorCode || 'PROVIDER_ERROR',
      error: polled.error || 'The provider failed the generation.',
      result: JSON.stringify({ detail: polled.detail || null }),
    });
    return;
  }

  // succeeded -> keep the provider URL on serverless hosts, otherwise download the real file
  if (process.env.SERVERLESS === '1') {
    await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
      newId('ast_'), job.user_id, job.project_id, job.scene_id, 'video', null, polled.videoUrl,
      JSON.stringify({ provider: job.provider, remote: true }), new Date().toISOString(),
    ]);
    await attachVideoToScene(job, polled.videoUrl, null, { provider: job.provider, remote: true });
    await finish(job, { status: 'succeeded', progress: 100, result: JSON.stringify({ videoUrl: polled.videoUrl, remote: true }) });
    return;
  }

  const dir = await ensureMediaDirs(job.user_id);
  const fileName = `${job.id}.mp4`;
  const dest = path.join(dir, fileName);
  try {
    await downloadToFile(polled.videoUrl, dest);
  } catch (err) {
    await refund(job, 'refund: download failed');
    await finish(job, {
      status: 'failed',
      error_code: 'DOWNLOAD_FAILED',
      error: `The provider returned a video but it could not be downloaded (${err.message}).`,
      result: JSON.stringify({ providerUrl: polled.videoUrl }),
    });
    return;
  }
  const relPath = `${job.user_id}/${fileName}`;
  const url = `/media/${relPath}`;
  await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
    newId('ast_'),
    job.user_id,
    job.project_id,
    job.scene_id,
    'video',
    relPath,
    url,
    JSON.stringify({ provider: job.provider, providerUrl: polled.videoUrl }),
    new Date().toISOString(),
  ]);
  await attachVideoToScene(job, url, relPath, { provider: job.provider });
  await finish(job, { status: 'succeeded', progress: 100, result: JSON.stringify({ videoUrl: url }) });
}

async function handleVoiceJob(job) {
  const request = parseJson(job.request, {});
  try {
    const out = await renderVoiceover(job.user_id, job.id, request);
    await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
      newId('ast_'),
      job.user_id,
      job.project_id,
      job.scene_id,
      'voice',
      out.relPath,
      out.url,
      JSON.stringify({ text: request.text, voice: request.voice, lang: request.lang, durationMs: out.durationMs }),
      new Date().toISOString(),
    ]);
    const project = await get('SELECT * FROM projects WHERE id = ?', [job.project_id]);
    if (project) {
      const scenes = parseJson(project.scenes, []);
      const idx = scenes.findIndex((s) => s.id === job.scene_id);
      if (idx !== -1) {
        scenes[idx] = { ...scenes[idx], voiceUrl: out.url, voiceDurationMs: out.durationMs, voiceAssetId: out.relPath };
        await run('UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), new Date().toISOString(), project.id]);
      }
    }
    await finish(job, { status: 'succeeded', progress: 100, result: JSON.stringify({ audioUrl: out.url }) });
  } catch (err) {
    await refund(job, 'refund: voiceover failed');
    await finish(job, { status: 'failed', error_code: 'TTS_FAILED', error: err.message || 'Voiceover failed.' });
  }
}

async function handleMusicJob(job) {
  const request = parseJson(job.request, {});
  try {
    const out = await renderMusic(job.user_id, job.id, request);
    await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
      newId('ast_'),
      job.user_id,
      job.project_id,
      job.scene_id,
      'music',
      out.relPath,
      out.url,
      JSON.stringify({ mood: request.mood }),
      new Date().toISOString(),
    ]);
    await finish(job, { status: 'succeeded', progress: 100, result: JSON.stringify({ audioUrl: out.url }) });
  } catch (err) {
    await finish(job, { status: 'failed', error_code: 'MUSIC_FAILED', error: err.message || 'Music generation failed.' });
  }
}

async function handleExportJob(job) {
  const request = parseJson(job.request, {});
  try {
    const out = await exportProject(job.user_id, job.project_id, request);
    await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
      newId('ast_'),
      job.user_id,
      job.project_id,
      null,
      'export',
      out.relPath,
      out.url,
      JSON.stringify({ resolution: request.resolution }),
      new Date().toISOString(),
    ]);
    await finish(job, { status: 'succeeded', progress: 100, result: JSON.stringify({ videoUrl: out.url }) });
  } catch (err) {
    await finish(job, {
      status: 'failed',
      error_code: err.code || 'EXPORT_FAILED',
      error: err.message || 'Export failed.',
    });
  }
}

let running = false;

export async function tick() {
  if (running) return;
  running = true;
  try {
    const queued = await all("SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 4", []);
    for (const job of queued) {
      if (job.type === 'video') await handleVideoJob(job);
      else if (job.type === 'voiceover') await handleVoiceJob(job);
      else if (job.type === 'music') await handleMusicJob(job);
      else if (job.type === 'export') await handleExportJob(job);
    }
    const active = await all("SELECT * FROM jobs WHERE status = 'running' AND type = 'video' ORDER BY updated_at ASC LIMIT 6", []);
    for (const job of active) await handleVideoJob(job);
  } catch (err) {
    console.error('[jobs] tick error', err);
  } finally {
    running = false;
  }
}

export function startWorker() {
  fs.mkdirSync(MEDIA_ROOT, { recursive: true });
  setInterval(tick, 4000).unref();
  tick();
}
