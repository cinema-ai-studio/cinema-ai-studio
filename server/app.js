import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { all, get, run, initDb, dbDriver } from './db.js';
import { encryptJson, decryptJson, maskSecret, hashPassword, verifyPassword, randomToken, newId } from './crypto.js';
import { publicCatalog, catalogEntry } from './providers.js';
import { pickProvider, ensureMediaDirs, startWorker, mediaRoot } from './jobs.js';
import { cuesFromScenes, toSrt, toVtt, resolutionSize } from './subtitles.js';
import { voiceList, moodList } from './audio.js';
import { TEMPLATES } from './templates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);
const MEDIA_ROOT = mediaRoot();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(async (req, res, next) => {
  try {
    await bootstrap();
    next();
  } catch (err) {
    next(err);
  }
});
app.use(express.json({ limit: '2mb' }));

const SESSION_COOKIE = 'cas_sid';
const SESSION_DAYS = 30;

function nowIso() {
  return new Date().toISOString();
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function setSessionCookie(res, sid) {
  const secure = process.env.COOKIE_SECURE === 'on';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${
      secure ? '; Secure' : ''
    }`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

async function loadUser(req) {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (!sid) return null;
  const session = await get('SELECT * FROM sessions WHERE id = ?', [sid]);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    await run('DELETE FROM sessions WHERE id = ?', [sid]);
    return null;
  }
  const user = await get('SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [session.user_id]);
  return user || null;
}

async function requireUser(req, res, next) {
  const user = await loadUser(req);
  if (!user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in first.' } });
  req.user = user;
  return next();
}

// ------------------------------------------------------------------ auth

const authAttempts = new Map();

function rateLimited(key, limit = 12, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const entry = authAttempts.get(key) || { count: 0, reset: now + windowMs };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + windowMs;
  }
  entry.count += 1;
  authAttempts.set(key, entry);
  return entry.count > limit;
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || ''));
}

app.post('/api/auth/register', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (rateLimited(`reg:${ip}`)) return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } });
  const { email, password, name, locale } = req.body || {};
  if (!validEmail(email)) return res.status(400).json({ error: { code: 'EMAIL_INVALID', message: 'Enter a valid email address.' } });
  if (String(password || '').length < 8) {
    return res.status(400).json({ error: { code: 'PASSWORD_SHORT', message: 'The password needs at least 8 characters.' } });
  }
  const existing = await get('SELECT id FROM users WHERE lower(email) = lower(?)', [email]);
  if (existing) return res.status(409).json({ error: { code: 'EMAIL_TAKEN', message: 'This email already has an account.' } });
  const id = newId('usr_');
  await run('INSERT INTO users (id, email, password_hash, name, locale, plan, credits, created_at) VALUES (?,?,?,?,?,?,?,?)', [
    id,
    String(email).trim(),
    hashPassword(String(password)),
    String(name || '').trim() || String(email).split('@')[0],
    locale === 'en' ? 'en' : 'ar',
    'free',
    60,
    nowIso(),
  ]);
  await run('INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'),
    id,
    60,
    'signup bonus',
    null,
    nowIso(),
  ]);
  const sid = randomToken(32);
  await run('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)', [
    sid,
    id,
    nowIso(),
    new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(),
  ]);
  setSessionCookie(res, sid);
  const user = await get('SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [id]);
  res.json({ user });
});

app.post('/api/auth/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (rateLimited(`login:${ip}`)) return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again later.' } });
  const { email, password } = req.body || {};
  const row = await get('SELECT * FROM users WHERE lower(email) = lower(?)', [String(email || '').trim()]);
  if (!row || !verifyPassword(String(password || ''), row.password_hash)) {
    return res.status(401).json({ error: { code: 'BAD_CREDENTIALS', message: 'Wrong email or password.' } });
  }
  const sid = randomToken(32);
  await run('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)', [
    sid,
    row.id,
    nowIso(),
    new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(),
  ]);
  setSessionCookie(res, sid);
  const user = await get('SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [row.id]);
  res.json({ user });
});

app.post('/api/auth/logout', async (req, res) => {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (sid) await run('DELETE FROM sessions WHERE id = ?', [sid]);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/me', async (req, res) => {
  const user = await loadUser(req);
  if (!user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in.' } });
  const configs = await all('SELECT provider, status, last_checked_at, last_error, config_enc FROM provider_configs WHERE user_id = ?', [user.id]);
  res.json({
    user,
    providers: configs.map((c) => {
      const cfg = decryptJson(c.config_enc) || {};
      const masked = {};
      for (const [k, v] of Object.entries(cfg)) masked[k] = k.toLowerCase().includes('key') || k.toLowerCase().includes('token') ? maskSecret(v) : v;
      return { provider: c.provider, status: c.status, lastCheckedAt: c.last_checked_at, lastError: c.last_error, config: masked };
    }),
  });
});

app.put('/api/me', async (req, res) => {
  const user = await loadUser(req);
  if (!user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in.' } });
  const { name, locale } = req.body || {};
  const nextName = name === undefined ? user.name : String(name).slice(0, 80);
  const nextLocale = locale === 'en' || locale === 'ar' ? locale : user.locale;
  await run('UPDATE users SET name = ?, locale = ? WHERE id = ?', [nextName, nextLocale, user.id]);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ providers

app.get('/api/providers', requireUser, async (req, res) => {
  const rows = await all('SELECT * FROM provider_configs WHERE user_id = ?', [req.user.id]);
  const byId = new Map(rows.map((r) => [r.provider, r]));
  res.json({
    catalog: publicCatalog(),
    configs: rows.map((r) => {
      const cfg = decryptJson(r.config_enc) || {};
      const masked = {};
      for (const [k, v] of Object.entries(cfg)) {
        const field = catalogEntry(r.provider)?.fields.find((f) => f.key === k);
        masked[k] = field?.secret ? maskSecret(v) : v;
      }
      return { provider: r.provider, status: r.status, lastCheckedAt: r.last_checked_at, lastError: r.last_error, config: masked };
    }),
    connected: [...byId.keys()],
  });
});

app.put('/api/providers/:id', requireUser, async (req, res) => {
  const entry = catalogEntry(req.params.id);
  if (!entry) return res.status(404).json({ error: { code: 'UNKNOWN_PROVIDER', message: 'Unknown provider.' } });
  if (entry.disabled) {
    return res.status(409).json({
      error: {
        code: 'PROVIDER_DISABLED',
        message: `${entry.name.en} is turned off on purpose: it has no free path, so it cannot be connected here.`,
        reason: entry.disabledReason || null,
      },
    });
  }
  const incoming = req.body?.config || {};
  const existingRow = await get('SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [req.user.id, entry.id]);
  const existing = existingRow ? decryptJson(existingRow.config_enc) || {} : {};
  const merged = { ...existing };
  for (const field of entry.fields) {
    const value = incoming[field.key];
    if (value === undefined) continue;
    if (field.secret && /^.{2}••••/.test(String(value))) continue; // keep stored secret when the UI sends a mask back
    merged[field.key] = value;
  }
  for (const field of entry.fields) {
    if (field.required && !merged[field.key] && !field.default) {
      return res.status(400).json({ error: { code: 'FIELD_REQUIRED', message: `Missing field: ${field.key}` } });
    }
    if (merged[field.key] === undefined && field.default) merged[field.key] = field.default;
  }
  const enc = encryptJson(merged);
  if (existingRow) {
    await run('UPDATE provider_configs SET config_enc = ?, status = ?, last_error = NULL WHERE id = ?', [enc, 'unverified', existingRow.id]);
  } else {
    await run('INSERT INTO provider_configs (id, user_id, provider, config_enc, status, created_at) VALUES (?,?,?,?,?,?)', [
      newId('prv_'),
      req.user.id,
      entry.id,
      enc,
      'unverified',
      nowIso(),
    ]);
  }
  res.json({ ok: true });
});

app.delete('/api/providers/:id', requireUser, async (req, res) => {
  await run('DELETE FROM provider_configs WHERE user_id = ? AND provider = ?', [req.user.id, req.params.id]);
  res.json({ ok: true });
});

app.post('/api/providers/:id/test', requireUser, async (req, res) => {
  const entry = catalogEntry(req.params.id);
  if (!entry) return res.status(404).json({ error: { code: 'UNKNOWN_PROVIDER', message: 'Unknown provider.' } });
  const row = await get('SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [req.user.id, entry.id]);
  if (!row) return res.status(404).json({ error: { code: 'NOT_CONFIGURED', message: 'Save the provider settings first.' } });
  const config = decryptJson(row.config_enc) || {};
  let result;
  try {
    result = await entry.adapter.test(config);
  } catch (err) {
    result = { ok: false, message: err.message || 'Connection test failed.' };
  }
  await run('UPDATE provider_configs SET status = ?, last_checked_at = ?, last_error = ? WHERE id = ?', [
    result.ok ? 'connected' : 'error',
    nowIso(),
    result.ok ? null : result.message,
    row.id,
  ]);
  res.json(result);
});

// ------------------------------------------------------------------ projects

function projectJson(row) {
  return {
    id: row.id,
    title: row.title,
    aspect: row.aspect,
    template: row.template,
    locale: row.locale,
    scenes: JSON.parse(row.scenes || '[]'),
    settings: JSON.parse(row.settings || '{}'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

app.get('/api/projects', requireUser, async (req, res) => {
  const rows = await all('SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC', [req.user.id]);
  res.json({
    projects: rows.map((r) => {
      const p = projectJson(r);
      const withVideo = p.scenes.filter((s) => s.videoAssetId).length;
      return {
        id: p.id,
        title: p.title,
        aspect: p.aspect,
        template: p.template,
        locale: p.locale,
        sceneCount: p.scenes.length,
        readyCount: withVideo,
        thumbnail: p.scenes.find((s) => s.videoAssetId)?.videoUrl || null,
        updatedAt: p.updatedAt,
      };
    }),
  });
});

app.post('/api/projects', requireUser, async (req, res) => {
  const { title, aspect, template, locale } = req.body || {};
  const tpl = TEMPLATES.find((t) => t.id === template);
  const scenes = tpl
    ? tpl.scenes.map((s, i) => ({
        id: newId('scn_'),
        order: i,
        text: s.text || '',
        subtitle: s.text || '',
        duration: s.duration || 4,
        speaker: s.speaker || '',
        prompt: s.prompt || s.text || '',
        status: 'draft',
      }))
    : [
        {
          id: newId('scn_'),
          order: 0,
          text: '',
          subtitle: '',
          duration: 4,
          speaker: '',
          prompt: '',
          status: 'draft',
        },
      ];
  const id = newId('prj_');
  const ts = nowIso();
  await run(
    'INSERT INTO projects (id, user_id, title, aspect, template, locale, scenes, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [
      id,
      req.user.id,
      String(title || tpl?.name?.en || 'Untitled project').slice(0, 120),
      aspect || tpl?.aspect || '16:9',
      template || null,
      locale === 'en' ? 'en' : req.user.locale || 'ar',
      JSON.stringify(scenes),
      JSON.stringify({ musicVolume: 0.18, transitions: 'cut' }),
      ts,
      ts,
    ]
  );
  const row = await get('SELECT * FROM projects WHERE id = ?', [id]);
  res.json({ project: projectJson(row) });
});

app.get('/api/projects/:id', requireUser, async (req, res) => {
  await serverlessTick();
  const row = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const jobs = await all('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 30', [row.id]);
  const assets = await all('SELECT id, kind, url, scene_id, meta, created_at FROM assets WHERE project_id = ? ORDER BY created_at DESC LIMIT 60', [row.id]);
  res.json({
    project: projectJson(row),
    jobs: jobs.map((j) => ({
      id: j.id,
      type: j.type,
      status: j.status,
      progress: j.progress,
      sceneId: j.scene_id,
      provider: j.provider,
      error: j.error,
      errorCode: j.error_code,
      createdAt: j.created_at,
      result: JSON.parse(j.result || '{}'),
    })),
    assets,
  });
});

app.put('/api/projects/:id', requireUser, async (req, res) => {
  const row = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const { title, aspect, scenes, settings, locale } = req.body || {};
  const nextScenes = Array.isArray(scenes)
    ? scenes.map((s, i) => ({
        id: s.id || newId('scn_'),
        order: i,
        text: String(s.text || '').slice(0, 4000),
        subtitle: String(s.subtitle ?? s.text ?? '').slice(0, 4000),
        prompt: String(s.prompt || '').slice(0, 4000),
        duration: Math.min(30, Math.max(1, Number(s.duration) || 4)),
        speaker: String(s.speaker || '').slice(0, 40),
        transition: s.transition || 'cut',
        status: s.status || 'draft',
        videoUrl: s.videoUrl || null,
        videoAssetId: s.videoAssetId || null,
        voiceUrl: s.voiceUrl || null,
        voiceAssetId: s.voiceAssetId || null,
        voiceDurationMs: s.voiceDurationMs || null,
        imageUrl: s.imageUrl || null,
        imageAssetId: s.imageAssetId || null,
      }))
    : JSON.parse(row.scenes || '[]');
  await run('UPDATE projects SET title = ?, aspect = ?, scenes = ?, settings = ?, locale = ?, updated_at = ? WHERE id = ?', [
    title === undefined ? row.title : String(title).slice(0, 120),
    aspect || row.aspect,
    JSON.stringify(nextScenes),
    JSON.stringify(settings || JSON.parse(row.settings || '{}')),
    locale === 'en' || locale === 'ar' ? locale : row.locale,
    nowIso(),
    row.id,
  ]);
  const updated = await get('SELECT * FROM projects WHERE id = ?', [row.id]);
  res.json({ project: projectJson(updated) });
});

app.delete('/api/projects/:id', requireUser, async (req, res) => {
  await run('DELETE FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ uploads

app.post('/api/upload', requireUser, express.raw({ type: '*/*', limit: '12mb' }), async (req, res) => {
  const mime = String(req.headers['content-type'] || '');
  if (!/^image\/(png|jpe?g|webp|gif)/.test(mime)) {
    return res.status(400).json({ error: { code: 'BAD_TYPE', message: 'Only PNG, JPG, WEBP or GIF images can be uploaded.' } });
  }
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
  const dir = await ensureMediaDirs(req.user.id);
  const name = `${newId('img_')}.${ext}`;
  const abs = path.join(dir, name);
  await fsp.writeFile(abs, req.body);
  const rel = `${req.user.id}/${name}`;
  const url = `/media/${rel}`;
  const id = newId('ast_');
  await run('INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
    id,
    req.user.id,
    req.query.projectId || null,
    req.query.sceneId || null,
    'image',
    rel,
    url,
    JSON.stringify({ mime, bytes: req.body.length }),
    nowIso(),
  ]);
  res.json({ asset: { id, url, path: rel } });
});

// ------------------------------------------------------------------ generation

const CREDITS_PER_SECOND = 2;

app.post('/api/generate', requireUser, async (req, res) => {
  const { projectId, sceneId, mode, prompt, negativePrompt, duration, resolution, imageAssetId } = req.body || {};
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, req.user.id]);
  if (!project) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const scenes = JSON.parse(project.scenes || '[]');
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) return res.status(404).json({ error: { code: 'SCENE_NOT_FOUND', message: 'Scene not found in this project.' } });
  const text = String(prompt || scene.prompt || scene.text || '').trim();
  if (!text) {
    return res.status(400).json({ error: { code: 'PROMPT_REQUIRED', message: 'Write the prompt that describes the shot first.' } });
  }
  const kind = mode === 'image2video' ? 'image2video' : 'text2video';
  const provider = await pickProvider(req.user.id, kind);
  if (!provider) {
    return res.status(409).json({
      error: {
        code: 'PROVIDER_NOT_CONNECTED',
        message: 'No video provider is connected, so nothing can be generated yet. Nothing was charged and no video was created.',
        missing: ['A video provider (free Hugging Face Space, Replicate, fal.ai, Google Veo or a custom endpoint)', 'A saved API key or token for it'],
        action: 'open-provider-settings',
      },
    });
  }
  const seconds = Math.min(10, Math.max(1, Number(duration) || scene.duration || 4));
  const cost = Math.max(2, Math.ceil(seconds * CREDITS_PER_SECOND));
  if (req.user.credits < cost) {
    return res.status(402).json({
      error: { code: 'INSUFFICIENT_CREDITS', message: `This shot needs ${cost} credits and you have ${req.user.credits}.`, needed: cost, available: req.user.credits },
    });
  }
  let imageUrl = null;
  if (kind === 'image2video') {
    if (!imageAssetId && !scene.imageAssetId) {
      return res.status(400).json({ error: { code: 'IMAGE_REQUIRED', message: 'Upload the image you want to animate first.' } });
    }
    const asset = await get('SELECT * FROM assets WHERE id = ? AND user_id = ?', [imageAssetId || scene.imageAssetId, req.user.id]);
    if (!asset) return res.status(400).json({ error: { code: 'IMAGE_NOT_FOUND', message: 'That image is not in your library.' } });
    const base = process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    imageUrl = `${base.replace(/\/$/, '')}${asset.url}`;
  }
  const jobId = newId('job_');
  const ts = nowIso();
  const request = {
    prompt: text,
    negativePrompt: negativePrompt || '',
    duration: seconds,
    resolution: resolution || '720p',
    aspect: project.aspect,
    mode: kind,
    imageUrl,
  };
  await run(
    'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [jobId, req.user.id, projectId, sceneId, 'video', provider.row.provider, 'queued', 2, JSON.stringify(request), '{}', cost, ts, ts]
  );
  await run('UPDATE users SET credits = credits - ? WHERE id = ?', [cost, req.user.id]);
  await run('INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'),
    req.user.id,
    -cost,
    `video:${sceneId}`,
    jobId,
    ts,
  ]);
  const scenesNext = scenes.map((s) => (s.id === sceneId ? { ...s, status: 'queued', prompt: text } : s));
  await run('UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenesNext), ts, projectId]);
  res.json({ job: { id: jobId, status: 'queued', provider: provider.row.provider, creditsCost: cost } });
});

app.post('/api/voiceover', requireUser, async (req, res) => {
  const { projectId, sceneId, text, voice } = req.body || {};
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, req.user.id]);
  if (!project) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const scenes = JSON.parse(project.scenes || '[]');
  const scene = scenes.find((s) => s.id === sceneId);
  const script = String(text || scene?.text || '').trim();
  if (!script) return res.status(400).json({ error: { code: 'TEXT_REQUIRED', message: 'There is no text to speak for this scene.' } });
  if (req.user.credits < 2) return res.status(402).json({ error: { code: 'INSUFFICIENT_CREDITS', message: 'A voiceover costs 2 credits.' } });
  const jobId = newId('job_');
  const ts = nowIso();
  await run(
    'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [jobId, req.user.id, projectId, sceneId, 'voiceover', 'gtts_free', 'queued', 5, JSON.stringify({ text: script, voice, lang: (voice || '').startsWith('en') ? 'en' : 'ar' }), '{}', 2, ts, ts]
  );
  await run('UPDATE users SET credits = credits - 2 WHERE id = ?', [req.user.id]);
  await run('INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'),
    req.user.id,
    -2,
    'voiceover',
    jobId,
    ts,
  ]);
  res.json({ job: { id: jobId, status: 'queued' } });
});

app.post('/api/music', requireUser, async (req, res) => {
  const { projectId, mood, duration } = req.body || {};
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, req.user.id]);
  if (!project) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const jobId = newId('job_');
  const ts = nowIso();
  await run(
    'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [jobId, req.user.id, projectId, null, 'music', 'local_synth', 'queued', 5, JSON.stringify({ mood: mood || 'calm', duration: duration || 20 }), '{}', 0, ts, ts]
  );
  res.json({ job: { id: jobId, status: 'queued' } });
});

app.post('/api/projects/:id/export', requireUser, async (req, res) => {
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!project) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const scenes = JSON.parse(project.scenes || '[]');
  if (!scenes.some((s) => s.videoAssetId)) {
    return res.status(409).json({
      error: {
        code: 'NO_VIDEO_SCENES',
        message: 'Nothing to export yet: no scene has a real generated video.',
        missing: ['At least one scene generated by a connected provider'],
      },
    });
  }
  const jobId = newId('job_');
  const ts = nowIso();
  const request = { resolution: req.body?.resolution || '720p', burnSubtitles: req.body?.burnSubtitles !== false };
  await run(
    'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [jobId, req.user.id, project.id, null, 'export', 'ffmpeg_local', 'queued', 5, JSON.stringify(request), '{}', 0, ts, ts]
  );
  res.json({ job: { id: jobId, status: 'queued' } });
});

app.get('/api/jobs/:id', requireUser, async (req, res) => {
  await serverlessTick();
  const job = await get('SELECT * FROM jobs WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!job) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
  res.json({
    job: {
      id: job.id,
      type: job.type,
      status: job.status,
      progress: job.progress,
      sceneId: job.scene_id,
      projectId: job.project_id,
      provider: job.provider,
      error: job.error,
      errorCode: job.error_code,
      creditsCost: job.credits_cost,
      result: JSON.parse(job.result || '{}'),
      createdAt: job.created_at,
      updatedAt: job.updated_at,
    },
  });
});

app.post('/api/jobs/:id/cancel', requireUser, async (req, res) => {
  const job = await get('SELECT * FROM jobs WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!job) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
  if (job.status === 'succeeded') return res.status(400).json({ error: { code: 'ALREADY_DONE', message: 'This job already finished.' } });
  if (job.credits_cost && (job.status === 'queued' || job.status === 'running')) {
    await run('UPDATE users SET credits = credits + ? WHERE id = ?', [job.credits_cost, req.user.id]);
    await run('INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
      newId('led_'),
      req.user.id,
      job.credits_cost,
      'refund: cancelled',
      job.id,
      nowIso(),
    ]);
  }
  await run("UPDATE jobs SET status = 'canceled', updated_at = ? WHERE id = ?", [nowIso(), job.id]);
  res.json({ ok: true });
});

app.get('/api/projects/:id/subtitles', requireUser, async (req, res) => {
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!project) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
  const scenes = JSON.parse(project.scenes || '[]');
  const cues = cuesFromScenes(scenes);
  const format = String(req.query.format || 'srt').toLowerCase();
  if (format === 'vtt') {
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    return res.send(toVtt(cues));
  }
  res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${project.id}.srt"`);
  res.send(toSrt(cues));
});

// ------------------------------------------------------------------ misc

app.get('/api/templates', (req, res) => res.json({ templates: TEMPLATES }));
app.get('/api/voices', (req, res) => res.json({ voices: voiceList() }));
app.get('/api/moods', (req, res) => res.json({ moods: moodList() }));

app.get('/api/plans', requireUser, (req, res) => {
  res.json({
    current: req.user.plan,
    credits: req.user.credits,
    paymentConnected: false,
    plans: [
      { id: 'free', name: { ar: 'المجانية', en: 'Free' }, credits: 60, price: 0, features: { ar: ['٦٠ كريدت شهرياً', '٧٢٠p', 'كل القوالب', 'ترجمة وتصدير'], en: ['60 credits / month', '720p', 'All templates', 'Subtitles and export'] } },
      { id: 'creator', name: { ar: 'المبدع', en: 'Creator' }, credits: 300, price: 12, features: { ar: ['٣٠٠ كريدت شهرياً', '١٠٨٠p', 'أولوية في الطابور'], en: ['300 credits / month', '1080p', 'Priority queue'] } },
      { id: 'studio', name: { ar: 'الاستوديو', en: 'Studio' }, credits: 1200, price: 39, features: { ar: ['١٢٠٠ كريدت شهرياً', '4K عند دعم المزوّد', 'مزوّدين متعددين'], en: ['1200 credits / month', '4K when the provider supports it', 'Multiple providers'] } },
    ],
  });
});

app.post('/api/plans/:id/upgrade', requireUser, (req, res) => {
  res.status(409).json({
    error: {
      code: 'PAYMENT_NOT_CONNECTED',
      message: 'No payment method is connected to this account, so the plan was not changed and nothing was charged.',
      missing: ['A payment provider (Stripe / Paymob) key saved in settings'],
    },
  });
});

app.get('/api/health', async (req, res) => {
  let ffmpeg = false;
  try {
    const { spawnSync } = await import('node:child_process');
    ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  } catch {}
  res.json({
    status: 'ok',
    db: dbDriver(),
    ffmpeg,
    providers: publicCatalog().map((p) => p.id),
    time: nowIso(),
  });
});

// ------------------------------------------------------------------ static

app.use('/media', express.static(MEDIA_ROOT, { maxAge: '1h', fallthrough: false }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: err.message || 'Unexpected error.' } });
});

let booted = null;
export async function bootstrap() {
  if (booted) return booted;
  booted = (async () => {
    try {
      fs.mkdirSync(MEDIA_ROOT, { recursive: true });
    } catch {}
    const driver = await initDb(process.env.SQLITE_DIR || path.resolve('./storage'));
    if (process.env.SERVERLESS !== '1') startWorker();
    return driver;
  })();
  return booted;
}

export async function serverlessTick() {
  if (process.env.SERVERLESS !== '1') return;
  const { tick } = await import('./jobs.js');
  try { await tick(); } catch (err) { console.error('[tick]', err.message); }
}

export default app;
