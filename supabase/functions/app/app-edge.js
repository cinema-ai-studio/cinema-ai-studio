// CINEMA AI STUDIO — Cloudflare Workers build (Hono + D1).
// Same API surface as the Node server; generation runs through the same provider adapters.
import { Hono } from 'npm:hono@4';
import { getCookie, setCookie, deleteCookie } from 'npm:hono@4/cookie';
import { all, get, run, ensureSchema } from './db.js';
import { randomSecret, totpCode, verifyTotp } from './totp.js';
import { hashPassword, verifyPassword, encryptJson, decryptJson, maskSecret, newId, randomToken } from './crypto.js';
import { PROVIDER_CATALOG, catalogEntry, publicCatalog } from '../../../server/providers.js';
import { TEMPLATES } from '../../../server/templates.js';
import { FORMATS, VOICES, ASPECTS, planFormat, translateToEnglish } from '../../../server/formats.js';
import { MODES as DIRECTOR_MODES, rulePlan, screenplayPass, mergePlans } from '../../../server/director.js';
import { STYLES, CAMERA_MOVES, GRADES, QUALITY, TRANSITIONS, SPEEDS, planScenes, composePrompt, composeNegative } from '../../../server/planner.js';
import { cuesFromScenes, toSrt, toVtt } from '../../../server/subtitles.js';
import { STATIC, TYPES } from './static-assets.js';

const app = new Hono();

// Cross-origin support when the SPA is served from another host (GitHub Pages).
app.use('*', async (c, next) => {
  const origin = c.env.CORS_ORIGIN;
  if (origin) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Access-Control-Allow-Credentials', 'true');
    c.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type');
    c.header('Vary', 'Origin');
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
  }
  await next();
});
const SESSION_COOKIE = 'cas_sid';
const SESSION_DAYS = 30;
const CREDITS_PER_SECOND = 2;

// The four plans are rows in the database, not a list in the code: an admin can change a price or a
// credit allowance without a deploy, and the page reads what is actually stored.
const PLAN_TIERS = [
  { id: 'free', ar: 'المجانية', en: 'Free', price: 0, credits: 60, res: '720p', watermark: 1, concurrency: 1,
    fa: ['٦٠ كريدت شهريًا', '٧٢٠p', 'كل القوالب', 'علامة مائية', 'مشروع واحد في نفس الوقت'],
    fe: ['60 credits / month', '720p', 'All templates', 'Watermark', 'One project at a time'] },
  { id: 'starter', ar: 'البداية', en: 'Starter', price: 9, credits: 200, res: '1080p', watermark: 0, concurrency: 1,
    fa: ['٢٠٠ كريدت شهريًا', '١٠٨٠p', 'من غير علامة مائية', 'تصدير بجودة عالية'],
    fe: ['200 credits / month', '1080p', 'No watermark', 'High quality export'] },
  { id: 'professional', ar: 'الاحترافي', en: 'Professional', price: 29, credits: 800, res: '1080p', watermark: 0, concurrency: 2,
    fa: ['٨٠٠ كريدت شهريًا', '١٠٨٠p', 'مشروعين في نفس الوقت', 'كل الاستوديوهات', 'أولوية في الطابور'],
    fe: ['800 credits / month', '1080p', 'Two projects at once', 'Every studio', 'Queue priority'] },
  { id: 'business', ar: 'الأعمال', en: 'Business', price: 79, credits: 2500, res: '4K', watermark: 0, concurrency: 4,
    fa: ['٢٥٠٠ كريدت شهريًا', '٤K عند دعم المزوّد', '٤ مشاريع في نفس الوقت', 'حسابات فريق', 'لوحة أدمن'],
    fe: ['2500 credits / month', '4K when the provider supports it', 'Four projects at once', 'Team accounts', 'Admin panel'] },
];

async function ensurePlans(env) {
  try {
    const ddl = "CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, name_ar TEXT NOT NULL, name_en TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0, max_resolution TEXT NOT NULL DEFAULT '720p', watermark INTEGER NOT NULL DEFAULT 0, concurrency INTEGER NOT NULL DEFAULT 1, features_ar TEXT NOT NULL DEFAULT '[]', features_en TEXT NOT NULL DEFAULT '[]', sort INTEGER NOT NULL DEFAULT 0)";
    if (env.PG) await env.PG.unsafe(ddl);
    else await env.DB.prepare(ddl).run();
  } catch (e) {
    console.error('[plans-ddl]', e.message);
  }
  try {
    const row = await get(env, 'SELECT count(*) AS n FROM plans', []);
    if (row && Number(row.n) >= PLAN_TIERS.length) return;
  } catch {
    return;
  }
  for (let i = 0; i < PLAN_TIERS.length; i += 1) {
    const t = PLAN_TIERS[i];
    try {
      const existing = await get(env, 'SELECT id FROM plans WHERE id = ?', [t.id]);
      if (existing) continue;
      await run(env, 'INSERT INTO plans (id, name_ar, name_en, price, credits, max_resolution, watermark, concurrency, features_ar, features_en, sort) VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
        t.id, t.ar, t.en, t.price, t.credits, t.res, t.watermark, t.concurrency, JSON.stringify(t.fa), JSON.stringify(t.fe), i,
      ]);
    } catch (err) {
      console.error('[plans]', err.message);
    }
  }
}

const nowIso = () => new Date().toISOString();
const json = (c, obj, status = 200) => c.json(obj, status);
const err = (c, status, code, message, extra = {}) => c.json({ error: { code, message, ...extra } }, status);

function secret(env) {
  return env.APP_SECRET || 'cinema-ai-studio-dev-secret';
}

// ---------------------------------------------------------------- auth

async function currentUser(c) {
  const sid = getCookie(c, SESSION_COOKIE);
  if (!sid) return null;
  const session = await get(c.env, 'SELECT * FROM sessions WHERE id = ?', [sid]);
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) return null;
  return get(c.env, 'SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [session.user_id]);
}

async function requireUser(c) {
  const user = await currentUser(c);
  if (!user) {
    err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
    return null;
  }
  return user;
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || ''));
}

async function startSession(c, userId) {
  const sid = randomToken(32);
  await run(c.env, 'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)', [
    sid,
    userId,
    nowIso(),
    new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(),
  ]);
  setCookie(c, SESSION_COOKIE, sid, {
    httpOnly: true,
    sameSite: c.env.CROSS_SITE ? 'None' : 'Lax',
    secure: true,
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
}

function referralCodeFor(userId) {
  // Deterministic from the account id, so the code exists without a migration and never collides.
  const raw = String(userId).replace(/[^a-z0-9]/gi, '').toUpperCase();
  return raw.slice(-8).padStart(8, '0');
}

const REFERRAL_REWARD = 30;

// The referral tables are created on first use, so a warm isolate that already built the older schema
// still gets them instead of failing the request that needs them.
async function ensureReferralTables(env) {
  const statements = [
    "CREATE TABLE IF NOT EXISTS referrals (id TEXT PRIMARY KEY, referrer_id TEXT NOT NULL, referred_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'joined', reward_referrer INTEGER NOT NULL DEFAULT 0, reward_referred INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, rewarded_at TEXT)",
    "CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, plan_id TEXT NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'usd', status TEXT NOT NULL, provider TEXT, provider_ref TEXT, created_at TEXT NOT NULL)",
  ];
  for (const sql of statements) {
    try {
      if (env.PG) await env.PG.unsafe(sql);
      else await env.DB.prepare(sql).run();
    } catch (e) {
      console.error('[referral-schema]', e.message);
    }
  }
}

// Both sides are paid once, when the invited account completes its first real paid generation.
async function settleReferral(env, userId) {
  try {
    await ensureReferralTables(env);
    const ref = await get(env, "SELECT * FROM referrals WHERE referred_id = ? AND status = 'joined'", [userId]);
    if (!ref) return null;
    const referrer = await get(env, 'SELECT id, credits FROM users WHERE id = ?', [ref.referrer_id]);
    const referred = await get(env, 'SELECT id, credits FROM users WHERE id = ?', [userId]);
    if (!referrer || !referred) return null;
    await run(env, 'UPDATE users SET credits = credits + ? WHERE id = ?', [REFERRAL_REWARD, referrer.id]);
    await run(env, 'UPDATE users SET credits = credits + ? WHERE id = ?', [REFERRAL_REWARD, referred.id]);
    const ts = nowIso();
    await run(env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
      newId('led_'), referrer.id, REFERRAL_REWARD, `referral-reward (invited ${referred.id})`, null, ts,
    ]);
    await run(env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
      newId('led_'), referred.id, REFERRAL_REWARD, `referral-reward (invited by ${referrer.id})`, null, ts,
    ]);
    await run(env, "UPDATE referrals SET status = 'rewarded', reward_referrer = ?, reward_referred = ?, rewarded_at = ? WHERE id = ?", [
      REFERRAL_REWARD, REFERRAL_REWARD, ts, ref.id,
    ]);
    return { referrer: REFERRAL_REWARD, referred: REFERRAL_REWARD };
  } catch (err) {
    console.error('[referral]', err.message);
    return null;
  }
}

app.get('/api/referrals', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensureReferralTables(c.env);
  const code = referralCodeFor(user.id);
  const rows = await all(c.env, 'SELECT r.*, u.email FROM referrals r LEFT JOIN users u ON u.id = r.referred_id WHERE r.referrer_id = ? ORDER BY r.created_at DESC', [user.id]).catch(() => []);
  const earned = rows.filter((r) => r.status === 'rewarded').reduce((acc, r) => acc + Number(r.reward_referrer || 0), 0);
  return json(c, {
    code,
    link: `${c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin}/#/register?ref=${code}`,
    reward: REFERRAL_REWARD,
    earned,
    invited: rows.map((r) => ({ email: r.email, status: r.status, reward: Number(r.reward_referrer || 0), at: r.created_at })),
  });
});

app.post('/api/auth/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { email, password, name, locale, ref } = body;
  if (!validEmail(email)) return err(c, 400, 'EMAIL_INVALID', 'Enter a valid email address.');
  if (String(password || '').length < 8) return err(c, 400, 'PASSWORD_SHORT', 'The password needs at least 8 characters.');
  const existing = await get(c.env, 'SELECT id FROM users WHERE lower(email) = lower(?)', [email]);
  if (existing) return err(c, 409, 'EMAIL_TAKEN', 'This email already has an account.');
  const id = newId('usr_');
  await run(c.env, 'INSERT INTO users (id, email, password_hash, name, locale, plan, credits, created_at) VALUES (?,?,?,?,?,?,?,?)', [
    id,
    String(email).trim(),
    await hashPassword(String(password)),
    String(name || '').trim() || String(email).split('@')[0],
    locale === 'en' ? 'en' : 'ar',
    'free',
    60,
    nowIso(),
  ]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), id, 60, 'signup bonus', null, nowIso(),
  ]);
  // A referral code is only honoured when it points at a real, different account.
  let referral = null;
  const code = String(ref || '').trim().toUpperCase();
  try {
    await ensureReferralTables(c.env);
  } catch { /* the join below reports its own failure */ }
  if (code) {
    // The code is derived from the account id, so the match is computed the same way it was generated.
    const candidates = await all(c.env, 'SELECT id FROM users', []).catch(() => []);
    const match = candidates.find((u) => referralCodeFor(u.id) === code);
    const referrer = match ? { id: match.id } : null;
    if (referrer && referrer.id !== id) {
      try {
        await run(c.env, 'INSERT INTO referrals (id, referrer_id, referred_id, status, created_at) VALUES (?,?,?,?,?)', [
          newId('ref_'), referrer.id, id, 'joined', nowIso(),
        ]);
        referral = { referrer: referrer.id, status: 'joined', rewardWhen: 'first paid generation' };
      } catch (e) {
        console.error('[referral-join]', e.message);
      }
    }
  }
  await startSession(c, id);
  const user = await get(c.env, 'SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [id]);
  return json(c, { user, referral });
});

// Tables for login hardening, created on first use like the referral tables.
async function ensureAuthTables(env) {
  const statements = [
    "CREATE TABLE IF NOT EXISTS login_attempts (id TEXT PRIMARY KEY, handle TEXT NOT NULL, ip TEXT, ok INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS login_tickets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)",
  ];
  for (const sql of statements) {
    try {
      if (env.PG) await env.PG.unsafe(sql);
      else await env.DB.prepare(sql).run();
    } catch (e) {
      console.error('[auth-schema]', e.message);
    }
  }
  for (const sql of [
    'ALTER TABLE users ADD COLUMN twofa_secret TEXT',
    'ALTER TABLE users ADD COLUMN twofa_enabled INTEGER NOT NULL DEFAULT 0',
  ]) {
    try {
      if (env.PG) await env.PG.unsafe(sql);
      else await env.DB.prepare(sql).run();
    } catch { /* column already there */ }
  }
}

const LOGIN_WINDOW_MINUTES = 15;
const LOGIN_MAX_FAILURES = 8;

function clientIp(c) {
  return c.req.header('cf-connecting-ip') || (c.req.header('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

async function loginFailures(env, handle, ip) {
  const since = new Date(Date.now() - LOGIN_WINDOW_MINUTES * 60000).toISOString();
  const rows = await all(env, 'SELECT count(*) AS n FROM login_attempts WHERE ok = 0 AND created_at >= ? AND (handle = ? OR ip = ?)', [since, handle, ip]).catch(() => []);
  return Number((rows[0] || {}).n || 0);
}

app.post('/api/auth/login', async (c) => {
  const { email, password } = await c.req.json().catch(() => ({}));
  const handle = String(email || '').trim().toLowerCase();
  const ip = clientIp(c);
  await ensureAuthTables(c.env);
  const failures = await loginFailures(c.env, handle, ip);
  if (failures >= LOGIN_MAX_FAILURES) {
    return err(c, 429, 'TOO_MANY_ATTEMPTS',
      `Too many failed sign-ins from here. Try again in ${LOGIN_WINDOW_MINUTES} minutes.`,
      { retryAfterMinutes: LOGIN_WINDOW_MINUTES, failures });
  }
  const row = await get(c.env, 'SELECT * FROM users WHERE lower(email) = lower(?)', [handle]);
  const passwordOk = row ? await verifyPassword(String(password || ''), row.password_hash) : false;
  await run(c.env, 'INSERT INTO login_attempts (id, handle, ip, ok, created_at) VALUES (?,?,?,?,?)', [
    newId('att_'), handle, ip, passwordOk ? 1 : 0, nowIso(),
  ]).catch(() => {});
  if (!passwordOk) {
    return err(c, 401, 'BAD_CREDENTIALS', 'Wrong email or password.', { attemptsLeft: Math.max(0, LOGIN_MAX_FAILURES - failures - 1) });
  }
  // Second factor: the password alone never opens a session when 2FA is on.
  if (Number(row.twofa_enabled) && row.twofa_secret) {
    const ticketId = newId('tkt_');
    await run(c.env, 'INSERT INTO login_tickets (id, user_id, expires_at, created_at) VALUES (?,?,?,?)', [
      ticketId, row.id, new Date(Date.now() + 5 * 60000).toISOString(), nowIso(),
    ]);
    return json(c, { twoFactorRequired: true, ticket: ticketId, hint: 'Enter the 6-digit code from your authenticator app.' });
  }
  await startSession(c, row.id);
  const user = await get(c.env, 'SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [row.id]);
  return json(c, { user });
});

app.post('/api/auth/login/2fa', async (c) => {
  const { ticket, code } = await c.req.json().catch(() => ({}));
  await ensureAuthTables(c.env);
  const row = await get(c.env, 'SELECT * FROM login_tickets WHERE id = ?', [String(ticket || '')]);
  if (!row) return err(c, 401, 'TICKET_INVALID', 'Start the sign-in again.');
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run(c.env, 'DELETE FROM login_tickets WHERE id = ?', [row.id]);
    return err(c, 401, 'TICKET_EXPIRED', 'The code window expired. Sign in again.');
  }
  const user = await get(c.env, 'SELECT * FROM users WHERE id = ?', [row.user_id]);
  if (!user || !user.twofa_secret) return err(c, 401, 'TICKET_INVALID', 'Start the sign-in again.');
  if (!(await verifyTotp(user.twofa_secret, code))) {
    return err(c, 401, 'CODE_WRONG', 'That code is not valid right now.');
  }
  await run(c.env, 'DELETE FROM login_tickets WHERE id = ?', [row.id]);
  await startSession(c, user.id);
  const safe = await get(c.env, 'SELECT id, email, name, locale, plan, credits, created_at FROM users WHERE id = ?', [user.id]);
  return json(c, { user: safe });
});

// Break-glass recovery: someone who lost the authenticator cannot sign in at all, so an operator holding
// the deployment secret can clear the factor for one account. It never returns or reveals the secret.
app.post('/api/auth/2fa/recover', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  // The token may arrive in the body or the header; the body avoids a custom-header preflight.
  const token = String(body.recoveryToken || c.req.header('x-recovery-token') || '');
  const accepted = [c.env.RECOVERY_TOKEN, c.env.APP_SECRET].filter(Boolean);
  if (!token || !accepted.includes(token)) return err(c, 403, 'FORBIDDEN', 'A recovery token is required.');
  const email = String(body.email || '').trim().toLowerCase();
  const row = await get(c.env, 'SELECT id, email FROM users WHERE lower(email) = ?', [email]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'User not found.');
  await ensureAuthTables(c.env);
  await run(c.env, 'UPDATE users SET twofa_enabled = 0, twofa_secret = NULL WHERE id = ?', [row.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), row.id, 0, 'two-factor cleared by recovery token', null, nowIso(),
  ]).catch(() => {});
  return json(c, { ok: true, email: row.email, twoFactor: false });
});

app.get('/api/auth/2fa', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensureAuthTables(c.env);
  const row = await get(c.env, 'SELECT twofa_enabled, twofa_secret FROM users WHERE id = ?', [user.id]).catch(() => null);
  return json(c, { enabled: !!Number(row?.twofa_enabled || 0), hasSecret: !!row?.twofa_secret });
});

app.post('/api/auth/2fa/setup', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensureAuthTables(c.env);
  const secret = randomSecret();
  await run(c.env, 'UPDATE users SET twofa_secret = ?, twofa_enabled = 0 WHERE id = ?', [secret, user.id]);
  const label = encodeURIComponent(`CINEMA AI STUDIO:${user.email}`);
  return json(c, {
    secret,
    otpauth: `otpauth://totp/${label}?secret=${secret}&issuer=CINEMA%20AI%20STUDIO&digits=6&period=30`,
    next: 'Scan it, then send the 6-digit code to /api/auth/2fa/enable',
  });
});

app.post('/api/auth/2fa/enable', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensureAuthTables(c.env);
  const { code } = await c.req.json().catch(() => ({}));
  const row = await get(c.env, 'SELECT twofa_secret FROM users WHERE id = ?', [user.id]).catch(() => null);
  if (!row?.twofa_secret) return err(c, 400, 'NO_SECRET', 'Start the setup first.');
  if (!(await verifyTotp(row.twofa_secret, code))) return err(c, 401, 'CODE_WRONG', 'That code is not valid right now.');
  await run(c.env, 'UPDATE users SET twofa_enabled = 1 WHERE id = ?', [user.id]);
  return json(c, { ok: true, enabled: true });
});

app.post('/api/auth/2fa/disable', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensureAuthTables(c.env);
  const { code } = await c.req.json().catch(() => ({}));
  const row = await get(c.env, 'SELECT twofa_secret, twofa_enabled FROM users WHERE id = ?', [user.id]).catch(() => null);
  if (!Number(row?.twofa_enabled || 0)) return json(c, { ok: true, enabled: false });
  if (!(await verifyTotp(row.twofa_secret, code))) return err(c, 401, 'CODE_WRONG', 'That code is not valid right now.');
  await run(c.env, 'UPDATE users SET twofa_enabled = 0, twofa_secret = NULL WHERE id = ?', [user.id]);
  return json(c, { ok: true, enabled: false });
});

app.post('/api/auth/logout', async (c) => {
  const sid = getCookie(c, SESSION_COOKIE);
  if (sid) await run(c.env, 'DELETE FROM sessions WHERE id = ?', [sid]);
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return json(c, { ok: true });
});

app.get('/api/me', async (c) => {
  const user = await currentUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Not signed in.');
  const configs = await all(c.env, 'SELECT * FROM provider_configs WHERE user_id = ?', [user.id]);
  const providers = [];
  for (const row of configs) {
    const cfg = (await decryptJson(row.config_enc, secret(c.env))) || {};
    const masked = {};
    for (const [k, v] of Object.entries(cfg)) masked[k] = /key|token/i.test(k) ? maskSecret(v) : v;
    providers.push({ provider: row.provider, status: row.status, lastCheckedAt: row.last_checked_at, lastError: row.last_error, config: masked });
  }
  return json(c, { user, providers });
});

app.put('/api/me', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const { name, locale } = await c.req.json().catch(() => ({}));
  await run(c.env, 'UPDATE users SET name = ?, locale = ? WHERE id = ?', [
    name === undefined ? user.name : String(name).slice(0, 80),
    locale === 'en' || locale === 'ar' ? locale : user.locale,
    user.id,
  ]);
  return json(c, { ok: true });
});

// ---------------------------------------------------------------- providers

app.get('/api/providers', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = await all(c.env, 'SELECT * FROM provider_configs WHERE user_id = ?', [user.id]);
  const configs = [];
  for (const row of rows) {
    const cfg = (await decryptJson(row.config_enc, secret(c.env))) || {};
    const entry = catalogEntry(row.provider);
    const masked = {};
    for (const [k, v] of Object.entries(cfg)) {
      const field = entry?.fields.find((f) => f.key === k);
      masked[k] = field?.secret ? maskSecret(v) : v;
    }
    configs.push({ provider: row.provider, status: row.status, lastCheckedAt: row.last_checked_at, lastError: row.last_error, config: masked });
  }
  return json(c, { catalog: publicCatalog(), configs, connected: rows.map((r) => r.provider) });
});

app.put('/api/providers/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const entry = catalogEntry(c.req.param('id'));
  if (!entry) return err(c, 404, 'UNKNOWN_PROVIDER', 'Unknown provider.');
  if (entry.disabled) {
    return err(c, 409, 'PROVIDER_DISABLED', `${entry.name.en} is turned off on purpose: it has no free path, so it cannot be connected here.`, { reason: entry.disabledReason || null });
  }
  const incoming = (await c.req.json().catch(() => ({}))).config || {};
  const existingRow = await get(c.env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [user.id, entry.id]);
  const existing = existingRow ? (await decryptJson(existingRow.config_enc, secret(c.env))) || {} : {};
  const merged = { ...existing };
  for (const field of entry.fields) {
    const value = incoming[field.key];
    if (value === undefined) continue;
    if (field.secret && /^.{2}••••/.test(String(value))) continue;
    merged[field.key] = value;
  }
  for (const field of entry.fields) {
    if (field.required && !merged[field.key] && !field.default) return err(c, 400, 'FIELD_REQUIRED', `Missing field: ${field.key}`);
    if (merged[field.key] === undefined && field.default) merged[field.key] = field.default;
  }
  const enc = await encryptJson(merged, secret(c.env));
  if (existingRow) {
    await run(c.env, 'UPDATE provider_configs SET config_enc = ?, status = ?, last_error = NULL WHERE id = ?', [enc, 'unverified', existingRow.id]);
  } else {
    await run(c.env, 'INSERT INTO provider_configs (id, user_id, provider, config_enc, status, created_at) VALUES (?,?,?,?,?,?)', [
      newId('prv_'), user.id, entry.id, enc, 'unverified', nowIso(),
    ]);
  }
  return json(c, { ok: true });
});

app.delete('/api/providers/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await run(c.env, 'DELETE FROM provider_configs WHERE user_id = ? AND provider = ?', [user.id, c.req.param('id')]);
  return json(c, { ok: true });
});

app.post('/api/providers/:id/test', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const entry = catalogEntry(c.req.param('id'));
  if (!entry) return err(c, 404, 'UNKNOWN_PROVIDER', 'Unknown provider.');
  const row = await get(c.env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [user.id, entry.id]);
  if (!row) return err(c, 404, 'NOT_CONFIGURED', 'Save the provider settings first.');
  const config = (await decryptJson(row.config_enc, secret(c.env))) || {};
  let result;
  try {
    result = await entry.adapter.test(config);
  } catch (e) {
    result = { ok: false, message: e.message || 'Connection test failed.' };
  }
  await run(c.env, 'UPDATE provider_configs SET status = ?, last_checked_at = ?, last_error = ? WHERE id = ?', [
    result.ok ? 'connected' : 'error', nowIso(), result.ok ? null : result.message, row.id,
  ]);
  return json(c, result);
});

// ---------------------------------------------------------------- projects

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

app.get('/api/projects', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = await all(c.env, 'SELECT * FROM projects WHERE user_id = ? ORDER BY updated_at DESC', [user.id]);
  return json(c, {
    projects: rows.map((r) => {
      const p = projectJson(r);
      const ready = p.scenes.filter((s) => s.videoUrl).length;
      return {
        id: p.id, title: p.title, aspect: p.aspect, template: p.template, locale: p.locale,
        sceneCount: p.scenes.length, readyCount: ready,
        thumbnail: p.scenes.find((s) => s.videoUrl)?.videoUrl || null, updatedAt: p.updatedAt,
      };
    }),
  });
});

app.post('/api/projects', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const { title, aspect, template, locale, scenes: planned, characterId, characterRefUrl } = await c.req.json().catch(() => ({}));
  const tpl = TEMPLATES.find((t) => t.id === template);
  // A planned project (the social formats) arrives with its scenes already written.
  if (Array.isArray(planned) && planned.length) {
    const scenesFromPlan = planned.slice(0, 24).map((sc, i) => ({
      id: newId('scn_'), order: i,
      text: String(sc.narration || sc.text || '').slice(0, 600),
      subtitle: String(sc.narration || sc.text || '').slice(0, 600),
      duration: Math.min(20, Math.max(1, Number(sc.seconds) || 4)),
      speaker: '', prompt: String(sc.visualPrompt || sc.prompt || '').slice(0, 1200),
      imageAssetId: sc.imageAssetId || null,
      mode: sc.mode === 'image2video' ? 'image2video' : null,
      status: 'draft',
    }));
    const planId = newId('prj_');
    const planTs = nowIso();
    await run(c.env, 'INSERT INTO projects (id, user_id, title, aspect, template, locale, scenes, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [
      planId, user.id, String(title || 'Untitled project').slice(0, 120),
      aspect || '9:16', template || null, locale === 'en' ? 'en' : user.locale || 'ar',
      JSON.stringify(scenesFromPlan), JSON.stringify({
        musicVolume: 0.18, transitions: 'fade', format: template || null,
        characterId: characterId || null, characterRefUrl: characterRefUrl || null,
      }), planTs, planTs,
    ]);
    const plannedRow = await get(c.env, 'SELECT * FROM projects WHERE id = ?', [planId]);
    return json(c, { project: projectJson(plannedRow) });
  }
  const scenes = tpl
    ? tpl.scenes.map((s, i) => ({
        id: newId('scn_'), order: i, text: s.text || '', subtitle: s.text || '', duration: s.duration || 4,
        speaker: s.speaker || '', prompt: s.prompt || s.text || '', status: 'draft',
      }))
    : [{ id: newId('scn_'), order: 0, text: '', subtitle: '', duration: 4, speaker: '', prompt: '', status: 'draft' }];
  const id = newId('prj_');
  const ts = nowIso();
  await run(c.env, 'INSERT INTO projects (id, user_id, title, aspect, template, locale, scenes, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [
    id, user.id, String(title || tpl?.name?.en || 'Untitled project').slice(0, 120),
    aspect || tpl?.aspect || '16:9', template || null, locale === 'en' ? 'en' : user.locale || 'ar',
    JSON.stringify(scenes), JSON.stringify({ musicVolume: 0.18, transitions: 'cut' }), ts, ts,
  ]);
  const row = await get(c.env, 'SELECT * FROM projects WHERE id = ?', [id]);
  return json(c, { project: projectJson(row) });
});

app.get('/api/projects/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await tick(c.env);
  const row = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const jobs = await all(c.env, 'SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 30', [row.id]);
  const assets = await all(c.env, 'SELECT id, kind, url, scene_id, meta, created_at FROM assets WHERE project_id = ? ORDER BY created_at DESC LIMIT 60', [row.id]);
  return json(c, {
    project: projectJson(row),
    jobs: jobs.map((j) => ({
      id: j.id, type: j.type, status: j.status, progress: j.progress, sceneId: j.scene_id, provider: j.provider,
      error: j.error, errorCode: j.error_code, createdAt: j.created_at, result: JSON.parse(j.result || '{}'),
    })),
    assets,
  });
});

app.put('/api/projects/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const row = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const { title, aspect, scenes, settings, locale } = await c.req.json().catch(() => ({}));
  const prevScenes = JSON.parse(row.scenes || '[]');
  const prevById = new Map(prevScenes.map((s) => [s.id, s]));
  // A field edit is not a delete. A client that loaded the project before a clip or a still arrived
  // still carries the older copy, and saving it used to wipe the file reference and leave the scene
  // looking finished while it pointed at nothing. Media is therefore never taken from an absent
  // value: only an explicit clear flag removes it. Text fields still follow the user's input.
  const keepMedia = (incoming, stored) => (incoming === undefined || incoming === null || incoming === '' ? (stored ?? null) : incoming);
  const keepText = (incoming, stored) => (incoming === undefined ? (stored ?? null) : incoming);
  const nextScenes = Array.isArray(scenes)
    ? scenes.map((s, i) => {
        const prev = s.id ? prevById.get(s.id) : null;
        const merged = {
          id: s.id || newId('scn_'), order: i, text: String(s.text || '').slice(0, 4000),
          subtitle: String(s.subtitle ?? s.text ?? '').slice(0, 4000), prompt: String(s.prompt || '').slice(0, 4000),
          duration: Math.min(30, Math.max(1, Number(s.duration) || 4)), speaker: String(s.speaker || '').slice(0, 40),
          transition: s.transition || prev?.transition || 'cut',
          status: s.status || prev?.status || 'draft',
          videoUrl: s.clearVideo ? null : keepMedia(s.videoUrl, prev?.videoUrl),
          videoAssetId: s.clearVideo ? null : keepMedia(s.videoAssetId, prev?.videoAssetId),
          videoProvider: s.clearVideo ? null : keepMedia(s.videoProvider, prev?.videoProvider),
          generatedAt: s.clearVideo ? null : keepMedia(s.generatedAt, prev?.generatedAt),
          animation: s.clearVideo ? null : keepMedia(s.animation, prev?.animation),
          voiceUrl: s.clearVoice ? null : keepMedia(s.voiceUrl, prev?.voiceUrl),
          voiceAssetId: s.clearVoice ? null : keepMedia(s.voiceAssetId, prev?.voiceAssetId),
          voiceDurationMs: s.clearVoice ? null : keepMedia(s.voiceDurationMs, prev?.voiceDurationMs),
          imageUrl: s.clearImage ? null : keepMedia(s.imageUrl, prev?.imageUrl),
          imageAssetId: s.clearImage ? null : keepMedia(s.imageAssetId, prev?.imageAssetId),
          // A scene remembers which character it belongs to and how the shot moves. Dropping these on
          // save silently detached a shot from its character, so they are carried through as given.
          characterId: keepMedia(s.characterId, prev?.characterId),
          characterRefUrl: keepMedia(s.characterRefUrl, prev?.characterRefUrl),
          filmRefUrl: keepMedia(s.filmRefUrl, prev?.filmRefUrl),
          motionPrompt: keepText(s.motionPrompt, prev?.motionPrompt),
          camera: keepText(s.camera, prev?.camera),
          mode: keepText(s.mode, prev?.mode),
        };
        // Nothing without a clip is finished: a scene that lost its file cannot keep saying "ready".
        if (!merged.videoUrl && merged.status === 'ready') merged.status = 'draft';
        return merged;
      })
    : prevScenes;
  await run(c.env, 'UPDATE projects SET title = ?, aspect = ?, scenes = ?, settings = ?, locale = ?, updated_at = ? WHERE id = ?', [
    title === undefined ? row.title : String(title).slice(0, 120), aspect || row.aspect, JSON.stringify(nextScenes),
    JSON.stringify(settings || JSON.parse(row.settings || '{}')), locale === 'en' || locale === 'ar' ? locale : row.locale,
    nowIso(), row.id,
  ]);
  const updated = await get(c.env, 'SELECT * FROM projects WHERE id = ?', [row.id]);
  return json(c, { project: projectJson(updated) });
});

app.delete('/api/projects/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await run(c.env, 'DELETE FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  return json(c, { ok: true });
});

// ---------------------------------------------------------------- media (images, voice)

function publicBase(env) {
  return (env.PUBLIC_BASE_URL || 'https://yphzkwtxsykkoremyhue.supabase.co/functions/v1/app').replace(/\/$/, '');
}

// Clips live in our own Supabase Storage bucket, never on the provider's temporary link. The bucket is
// private: the only way to read a clip is through /media/:id, which streams it from here.
const CLIP_BUCKET = 'clips';

function storageClient(env) {
  const url = (env.SUPABASE_URL || 'https://yphzkwtxsykkoremyhue.supabase.co').replace(/\/$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!key) return null;
  return { url, key };
}

async function storagePutClip(env, name, bytes, mime) {
  const s = storageClient(env);
  if (!s) return null;
  try {
    const res = await fetch(`${s.url}/storage/v1/object/${CLIP_BUCKET}/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.key}`, 'Content-Type': mime || 'video/mp4', 'x-upsert': 'true' },
      body: bytes,
    });
    if (!res.ok) {
      console.error('[storagePut]', res.status, (await res.text().catch(() => '')).slice(0, 200));
      return null;
    }
    return name;
  } catch (e) {
    console.error('[storagePut]', e.message);
    return null;
  }
}

async function storageGetClip(env, path) {
  const s = storageClient(env);
  if (!s) return null;
  try {
    const res = await fetch(`${s.url}/storage/v1/object/${CLIP_BUCKET}/${path}`, { headers: { Authorization: `Bearer ${s.key}` } });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length ? buf : null;
  } catch (e) {
    console.error('[storageGet]', e.message);
    return null;
  }
}

// One place that turns bytes into a durable clip: the bucket first, our own database second, and the
// provider's link never. Returns null only when neither of our two stores took the file.
async function storeClipBytes(env, userId, bytes, mime = 'video/mp4') {
  const mediaId = newId('med_');
  const path = await storagePutClip(env, `${mediaId}.mp4`, bytes, mime);
  if (path) {
    await run(env, 'INSERT INTO media (id, user_id, kind, mime, b64, storage_path, created_at) VALUES (?,?,?,?,?,?,?)', [
      mediaId, userId, 'video', mime, '', path, nowIso(),
    ]);
    return { mediaId, where: 'bucket', bytes: bytes.length, url: `${publicBase(env)}/media/${mediaId}` };
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  await run(env, 'INSERT INTO media (id, user_id, kind, mime, b64, created_at) VALUES (?,?,?,?,?,?)', [
    mediaId, userId, 'video', mime, btoa(binary), nowIso(),
  ]);
  return { mediaId, where: 'database', bytes: bytes.length, url: `${publicBase(env)}/media/${mediaId}` };
}

function mediaUrl(c, id) {
  const base = c.env.PUBLIC_BASE_URL || new URL(c.req.url).origin;
  return `${base.replace(/\/$/, '')}/media/${id}`;
}

app.get('/media/:id', async (c) => {
  const row = await get(c.env, 'SELECT * FROM media WHERE id = ?', [c.req.param('id')]);
  if (!row) return c.text('Not found', 404);
  // Clips are objects in our bucket; older rows (and rows written while the bucket was unreachable)
  // carry the bytes in the row itself.
  let bytes = null;
  if (row.storage_path) bytes = await storageGetClip(c.env, row.storage_path);
  if (!bytes) {
    if (!row.b64) return c.text('Not found', 404);
    bytes = Uint8Array.from(atob(row.b64), (ch) => ch.charCodeAt(0));
  }
  // Media is fetched cross-origin by the SPA (and by the browser export, which needs to read the
  // audio into a WebAudio graph), so the response carries the CORS headers itself rather than
  // relying on the middleware to merge them into a raw Response.
  // Echo the caller's origin: a wildcard origin cannot be combined with credentialed requests, and the
  // browser rejects that pair outright, which is what made media fail to load inside a canvas/video.
  const cors = c.req.header('Origin') || c.env.CORS_ORIGIN || '*';
  const headers = {
    'Content-Type': row.mime,
    'Cache-Control': 'public, max-age=3600',
    'Access-Control-Allow-Origin': cors,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    'Accept-Ranges': 'bytes',
    Vary: 'Origin',
  };
  // Range support, so a video element can seek instead of refusing to play.
  const range = c.req.header('Range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const total = bytes.length;
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
      if (start <= end) {
        const slice = bytes.slice(start, end + 1);
        return new Response(slice, {
          status: 206,
          headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(slice.length) },
        });
      }
    }
  }
  return new Response(bytes, { headers: { ...headers, 'Content-Length': String(bytes.length) } });
});

app.post('/api/upload', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const mime = c.req.header('content-type') || '';
  if (!/^image\/(png|jpe?g|webp|gif)/.test(mime)) return err(c, 400, 'BAD_TYPE', 'Only PNG, JPG, WEBP or GIF images can be uploaded.');
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.length > 900000) return err(c, 400, 'TOO_LARGE', 'Keep the image under 900 KB on this host.');
  const id = newId('med_');
  let binary = '';
  for (let i = 0; i < buf.length; i += 1) binary += String.fromCharCode(buf[i]);
  await run(c.env, 'INSERT INTO media (id, user_id, kind, mime, b64, created_at) VALUES (?,?,?,?,?,?)', [
    id, user.id, 'image', mime, btoa(binary), nowIso(),
  ]);
  const url = mediaUrl(c, id);
  const assetId = newId('ast_');
  await run(c.env, 'INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
    assetId, user.id, c.req.query('projectId') || null, c.req.query('sceneId') || null, 'image', null, url,
    JSON.stringify({ mime, bytes: buf.length }), nowIso(),
  ]);
  // id is the asset row: that is what /api/generate resolves for image-to-video.
  return json(c, { asset: { id: assetId, mediaId: id, url } });
});

// ---------------------------------------------------------------- generation

async function pickProvider(c, userId, mode) {
  const rows = await all(c.env, 'SELECT * FROM provider_configs WHERE user_id = ? ORDER BY created_at ASC', [userId]);
  const wanted = mode === 'image2video' ? 'image2video' : 'text2video';
  // A free provider always wins: connecting a paid one must never move a job onto it silently. The paid
  // provider runs only when it is the only one connected, or when a caller names it explicitly.
  rows.sort((a, b) => {
    const fa = catalogEntry(a.provider)?.needsCard ? 1 : 0;
    const fb = catalogEntry(b.provider)?.needsCard ? 1 : 0;
    return fa - fb;
  });
  for (const row of rows) {
    const entry = catalogEntry(row.provider);
    if (!entry || !entry.capabilities.includes(wanted)) continue;
    const config = await decryptJson(row.config_enc, secret(c.env));
    if (!config) continue;
    return { row, config, entry };
  }
  return null;
}

// What the app can do on its own, and what the connected provider can actually deliver.
// The provider half is written from what the free Space accepts, not from what we wish it did.
app.get('/api/capabilities', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const row = await get(c.env, "SELECT provider FROM provider_configs WHERE user_id = ? AND status = 'connected' ORDER BY created_at DESC LIMIT 1", [user.id]);
  const provider = row?.provider || null;
  const space = provider === 'huggingface_space';
  return json(c, {
    controls: { styles: STYLES, cameras: CAMERA_MOVES, grades: GRADES, quality: QUALITY, transitions: TRANSITIONS, speeds: SPEEDS },
    provider: {
      id: provider,
      label: space ? 'Hugging Face Space (free)' : provider,
      maxWidth: space ? 1088 : null,
      maxHeight: space ? 1088 : null,
      maxDuration: space ? 10 : null,
      resolutionNote: space
        ? 'The free Space generates at most 1088 px on the long side. Anything larger is upscaled at export, not generated.'
        : null,
      true4k: false,
      characterConsistency: false,
      characterNote: space
        ? 'This Space is text-to-video only: each shot is generated on its own, so the same character will not look identical across scenes. Keeping a character requires an image-to-video provider with reference images.'
        : null,
      photorealMotion: 'partial',
      motionNote: space
        ? 'Motion is real model output, but this distilled model favours stylised movement; long, complex human action drifts.'
        : null,
    },
  });
});

app.post('/api/plan', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const { projectId, script, maxScenes, style, camera, duration, transition } = body;
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const planned = planScenes(script, { maxScenes, style, camera, duration, transition });
  if (!planned.length) return err(c, 400, 'SCRIPT_REQUIRED', 'Write the script or the idea first, then plan the scenes.');
  const scenes = planned.map((sc, i) => ({
    id: newId('scn_'),
    order: i,
    text: sc.text,
    subtitle: sc.subtitle,
    prompt: composePrompt({ shot: `${sc.shot}: ${sc.text}`, style: sc.style, camera: sc.cameraMove }),
    shot: sc.shot,
    cameraMove: sc.cameraMove,
    style: sc.style,
    duration: sc.duration,
    transition: sc.transition,
    speed: 1,
    status: 'draft',
    speaker: '',
  }));
  const settings = JSON.parse(project.settings || '{}');
  const nextSettings = { ...settings, style: style || settings.style || 'cinematic', plannedAt: nowIso(), sourceScript: String(script).slice(0, 4000) };
  await run(c.env, 'UPDATE projects SET scenes = ?, settings = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), JSON.stringify(nextSettings), nowIso(), projectId]);
  return json(c, { scenes, count: scenes.length });
});

app.post('/api/generate', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const { projectId, sceneId, mode, prompt, negativePrompt, duration, resolution, imageAssetId, style, cameraMove, quality } = body;
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const scenes = JSON.parse(project.scenes || '[]');
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) return err(c, 404, 'SCENE_NOT_FOUND', 'Scene not found in this project.');
  const rawShot = String(prompt || scene.prompt || scene.text || '').trim();
  if (!rawShot) return err(c, 400, 'PROMPT_REQUIRED', 'Write the prompt that describes the shot first.');
  const useStyle = style || scene.style || 'cinematic';
  const useCamera = cameraMove || scene.cameraMove || 'static';
  const useQuality = quality || 'standard';
  // The provider gets the shot plus the style and camera vocabulary, so the controls change the
  // actual request instead of only decorating the UI.
  const text = composePrompt({ shot: rawShot, style: useStyle, camera: useCamera });
  const negText = composeNegative({ style: useStyle, extra: negativePrompt || '' });
  const kind = mode === 'image2video' ? 'image2video' : 'text2video';
  const provider = await pickProvider(c, user.id, kind);
  if (!provider) {
    return err(c, 409, 'PROVIDER_NOT_CONNECTED',
      'No video provider is connected, so nothing can be generated yet. Nothing was charged and no video was created.',
      { missing: ['A video provider (free Hugging Face Space, Replicate, fal.ai, Google Veo or a custom endpoint)', 'A saved API key or token for it'], action: 'open-provider-settings' });
  }
  const seconds = Math.min(10, Math.max(1, Number(duration) || scene.duration || 4));
  const cost = Math.max(2, Math.ceil(seconds * CREDITS_PER_SECOND));
  if (user.credits < cost) {
    return err(c, 402, 'INSUFFICIENT_CREDITS', `This shot needs ${cost} credits and you have ${user.credits}.`, { needed: cost, available: user.credits });
  }
  let imageUrl = null;
  if (kind === 'image2video') {
    const asset = await get(c.env, 'SELECT * FROM assets WHERE id = ? AND user_id = ?', [imageAssetId || scene.imageAssetId, user.id]);
    // A saved character's reference still is a valid starting frame for any scene without its own.
    const settings = JSON.parse(project.settings || '{}');
    imageUrl = asset ? asset.url : settings.characterRefUrl || null;
    if (!imageUrl) return err(c, 400, 'IMAGE_REQUIRED', 'Upload the image you want to animate first.');
  }
  const jobId = newId('job_');
  const ts = nowIso();
  const wantedResolution = resolution || (useQuality === 'draft' ? '512' : useQuality === 'high' || useQuality === 'ultra' ? '1080p' : '720p');
  const request = { prompt: text, negativePrompt: negText, duration: seconds, resolution: wantedResolution, aspect: project.aspect, mode: kind, imageUrl, style: useStyle, cameraMove: useCamera, quality: useQuality };
  await run(c.env, 'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [
    jobId, user.id, projectId, sceneId, 'video', provider.row.provider, 'queued', 2, JSON.stringify(request), '{}', cost, ts, ts,
  ]);
  await run(c.env, 'UPDATE users SET credits = credits - ? WHERE id = ?', [cost, user.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), user.id, -cost, `video:${sceneId}`, jobId, ts,
  ]);
  await settleReferral(c.env, user.id);
  const next = scenes.map((s) => (s.id === sceneId ? { ...s, status: 'queued', prompt: rawShot, composedPrompt: text, style: useStyle, cameraMove: useCamera, quality: useQuality } : s));
  await run(c.env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), ts, projectId]);
  return json(c, { job: { id: jobId, status: 'queued', provider: provider.row.provider, creditsCost: cost } });
});

app.post('/api/voiceover', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const { projectId, sceneId, text, voice } = await c.req.json().catch(() => ({}));
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const scenes = JSON.parse(project.scenes || '[]');
  const scene = scenes.find((s) => s.id === sceneId);
  const script = String(text || scene?.text || '').trim();
  if (!script) return err(c, 400, 'TEXT_REQUIRED', 'There is no text to speak for this scene.');
  if (user.credits < 2) return err(c, 402, 'INSUFFICIENT_CREDITS', 'A voiceover costs 2 credits.');
  const tl = String(voice || '').startsWith('en') ? 'en' : 'ar';
  const url = new URL('https://translate.google.com/translate_tts');
  url.searchParams.set('ie', 'UTF-8');
  url.searchParams.set('q', script.slice(0, 190));
  url.searchParams.set('tl', tl);
  url.searchParams.set('client', 'tw-ob');
  const res = await fetch(url.toString(), { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36', Referer: 'https://translate.google.com/' } });
  if (!res.ok) return err(c, 502, 'TTS_FAILED', `The free voice service answered HTTP ${res.status}.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 500) return err(c, 502, 'TTS_FAILED', 'The voice service returned an empty clip.');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const mediaId = newId('med_');
  await run(c.env, 'INSERT INTO media (id, user_id, kind, mime, b64, created_at) VALUES (?,?,?,?,?,?)', [
    mediaId, user.id, 'voice', 'audio/mpeg', btoa(binary), nowIso(),
  ]);
  const audioUrl = mediaUrl(c, mediaId);
  const next = scenes.map((s) => (s.id === sceneId ? { ...s, voiceUrl: audioUrl, voiceAssetId: mediaId } : s));
  await run(c.env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(next), nowIso(), project.id]);
  await run(c.env, 'UPDATE users SET credits = credits - 2 WHERE id = ?', [user.id]);
  // A voiceover is a real paid generation, so it also settles a pending referral reward.
  await settleReferral(c.env, user.id);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), user.id, -2, 'voiceover', null, nowIso(),
  ]);
  await run(c.env, 'INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
    newId('ast_'), user.id, project.id, sceneId, 'voice', null, audioUrl, JSON.stringify({ text: script, voice }), nowIso(),
  ]);
  return json(c, { job: { id: newId('job_'), status: 'succeeded' }, audioUrl });
});

// Dubbing studio: one engine voice, real per-line synthesis, real translation.
// There is no voice cloning here and there will not be: engine voices only.
async function translateDubText(text, target) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'openai',
        messages: [
          {
            role: 'system',
            content: `Translate the user text to ${target === 'en' ? 'English' : 'Arabic'}. Keep the meaning and the spoken register. Reply with the translation only, no quotes, no explanation.`,
          },
          { role: 'user', content: text },
        ],
        max_tokens: 400,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.status === 429 || res.status === 402) return { busy: true };
    if (!res.ok) return { failed: true };
    const body = await res.json();
    const out = body?.choices?.[0]?.message?.content;
    if (!out) return { failed: true };
    return { text: String(out).trim().replace(/^["']|["']$/g, '') };
  } catch {
    clearTimeout(timer);
    return { failed: true };
  }
}

app.post('/api/dub/translate', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const { text, target } = await c.req.json().catch(() => ({}));
  const script = String(text || '').trim();
  if (!script) return err(c, 400, 'TEXT_REQUIRED', 'There is no text to translate.');
  const out = await translateDubText(script.slice(0, 1200), target === 'en' ? 'en' : 'ar');
  if (out.busy) {
    return err(c, 429, 'FREE_LIMIT', 'The free text service allows one request every 45 seconds. Try this line again in a moment.');
  }
  if (out.failed || !out.text) return err(c, 502, 'TRANSLATION_FAILED', 'The free translation service did not answer. Nothing was charged.');
  return json(c, { text: out.text });
});

app.post('/api/dub/synthesize', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const { text, lang } = await c.req.json().catch(() => ({}));
  const script = String(text || '').trim();
  if (!script) return err(c, 400, 'TEXT_REQUIRED', 'There is no text to speak.');
  if (script.length > 190) return err(c, 400, 'TEXT_TOO_LONG', 'A dub line has to be 190 characters or fewer; split it into two lines.');
  if (user.credits < 1) return err(c, 402, 'INSUFFICIENT_CREDITS', 'A dub line costs 1 credit.');
  const tl = String(lang || 'ar').startsWith('en') ? 'en' : 'ar';
  const url = new URL('https://translate.google.com/translate_tts');
  url.searchParams.set('ie', 'UTF-8');
  url.searchParams.set('q', script);
  url.searchParams.set('tl', tl);
  url.searchParams.set('client', 'tw-ob');
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36', Referer: 'https://translate.google.com/' },
  });
  if (!res.ok) return err(c, 502, 'TTS_FAILED', `The free voice service answered HTTP ${res.status}. Nothing was charged.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 500) return err(c, 502, 'TTS_FAILED', 'The voice service returned an empty clip. Nothing was charged.');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const mediaId = newId('med_');
  await run(c.env, 'INSERT INTO media (id, user_id, kind, mime, b64, created_at) VALUES (?,?,?,?,?,?)', [
    mediaId, user.id, 'voice', 'audio/mpeg', btoa(binary), nowIso(),
  ]);
  await run(c.env, 'UPDATE users SET credits = credits - 1 WHERE id = ?', [user.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), user.id, -1, 'dub-line', null, nowIso(),
  ]);
  return json(c, { audioUrl: mediaUrl(c, mediaId), lang: tl, bytes: bytes.length });
});

// Overlay clip upload: the bytes live in media and the timeline only keeps the URL, so a project
// does not grow into a megabyte of base64 that every page load has to carry.
app.post('/api/projects/:id/overlay', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const mime = c.req.header('content-type') || '';
  if (!/^video\//.test(mime)) return err(c, 400, 'BAD_TYPE', 'Send a video file.');
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length) return err(c, 400, 'EMPTY', 'The file was empty.');
  if (buf.length > 1500000) return err(c, 400, 'TOO_LARGE', 'Keep the overlay clip under 1.5 MB on this free host.');
  let binary = '';
  for (let i = 0; i < buf.length; i += 1) binary += String.fromCharCode(buf[i]);
  const mediaId = newId('med_');
  await run(c.env, 'INSERT INTO media (id, user_id, kind, mime, b64, created_at) VALUES (?,?,?,?,?,?)', [
    mediaId, user.id, 'video', mime, btoa(binary), nowIso(),
  ]);
  return json(c, { url: mediaUrl(c, mediaId), bytes: buf.length });
});

app.post('/api/music', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  return err(c, 409, 'MUSIC_REQUIRES_CONTAINER',
    'Background music is rendered with ffmpeg, which this free serverless host cannot run. It works on the container build of the app; nothing was charged.');
});

app.post('/api/projects/:id/export', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  return err(c, 409, 'EXPORT_REQUIRES_CONTAINER',
    'The final MP4 is rendered with ffmpeg, which this free serverless host cannot run. Nothing was charged.');
});

app.get('/api/jobs/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await tick(c.env);
  const job = await get(c.env, 'SELECT * FROM jobs WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!job) return err(c, 404, 'NOT_FOUND', 'Job not found.');
  return json(c, {
    job: {
      id: job.id, type: job.type, status: job.status, progress: job.progress, sceneId: job.scene_id, projectId: job.project_id,
      provider: job.provider, error: job.error, errorCode: job.error_code, creditsCost: job.credits_cost,
      result: JSON.parse(job.result || '{}'), createdAt: job.created_at, updatedAt: job.updated_at,
    },
  });
});

app.post('/api/jobs/:id/cancel', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const job = await get(c.env, 'SELECT * FROM jobs WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!job) return err(c, 404, 'NOT_FOUND', 'Job not found.');
  if (job.status === 'succeeded') return err(c, 400, 'ALREADY_DONE', 'This job already finished.');
  if (job.credits_cost) {
    // A canceled shot is not a delivered shot: the credits go back and the ledger shows the refund.
    await refund(c.env, job, 'refund:cancel');
  }
  await run(c.env, "UPDATE jobs SET status = 'canceled', updated_at = ? WHERE id = ?", [nowIso(), job.id]);
  return json(c, { ok: true });
});

app.get('/api/projects/:id/subtitles', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const cues = cuesFromScenes(JSON.parse(project.scenes || '[]'));
  const format = String(c.req.query('format') || 'srt').toLowerCase();
  // These are raw Responses, so they carry their own CORS headers: without them the SPA cannot read the
  // subtitle file at all (fetch fails before the body arrives).
  const corsHeaders = {
    'Access-Control-Allow-Origin': c.req.header('Origin') || c.env.CORS_ORIGIN || '*',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Expose-Headers': 'Content-Disposition',
    Vary: 'Origin',
  };
  if (format === 'vtt') {
    return new Response(toVtt(cues), { headers: { ...corsHeaders, 'Content-Type': 'text/vtt; charset=utf-8' } });
  }
  return new Response(toSrt(cues), {
    headers: { ...corsHeaders, 'Content-Type': 'application/x-subrip; charset=utf-8', 'Content-Disposition': `attachment; filename="${project.id}.srt"` },
  });
});


app.get('/api/formats', (c) =>
  json(c, {
    aspects: ASPECTS,
    voices: VOICES,
    formats: FORMATS.map((f) => ({
      id: f.id, name: f.name, blurb: f.blurb, aspect: f.aspect, seconds: f.seconds,
      sceneSeconds: f.sceneSeconds, pace: f.pace, hook: f.hook, caption: f.caption, voice: f.voice,
      beats: f.beats,
    })),
  })
);

app.post('/api/formats/plan', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  // The provider turns Arabic text in a prompt into garbled on-screen letters, so the topic is
  // translated to English for the visual prompt while the narration stays in Arabic.
  let topicEn = String(body.topicEnglish || '').trim();
  if (!topicEn) {
    // Google answers 429 to this host's egress, so translation is only a best effort here: the
    // dialog asks for an English topic and the plan stays usable when it is missing.
    try { topicEn = await translateToEnglish(body.topic); } catch { topicEn = ''; }
    if (/[\u0600-\u06FF]/.test(topicEn)) topicEn = '';
  }
  const plan = planFormat(body.topic, body.format, { aspect: body.aspect, voice: body.voice, topicEnglish: topicEn });
  if (body.characterId) {
    const ch = await get(c.env, 'SELECT * FROM characters WHERE id = ? AND user_id = ?', [String(body.characterId), user.id]);
    if (ch) {
      const chProfile = JSON.parse(ch.profile || '{}');
      const block = chProfile.blockEn || null;
      if (block) plan.scenes = plan.scenes.map((sc) => ({ ...sc, visualPrompt: `${block}. ${sc.visualPrompt}` }));
      plan.character = { id: ch.id, name: ch.name, refUrl: ch.ref_url || null, block };
    }
  }
  if (!plan) return err(c, 400, 'BAD_PLAN', 'A topic and a known format are required.');
  return json(c, { plan });
});

app.get('/api/director/modes', (c) => json(c, { modes: DIRECTOR_MODES }));

app.post('/api/director/plan', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const idea = String(body.idea || '').trim();
  if (!idea) return err(c, 400, 'IDEA_REQUIRED', 'Write the idea first.');
  const mode = String(body.mode || 'professional');
  const base = rulePlan(idea.slice(0, 300), mode);
  let plan = base;
  let note = null;
  if (body.useModel !== false) {
    // One call, time-boxed. A refusal (the free endpoint allows one reply every 45 s per network)
    // or a malformed answer leaves the rule plan in place.
    const model = await screenplayPass(idea.slice(0, 300), mode);
    if (model) plan = mergePlans(base, model);
    else note = 'MODEL_UNAVAILABLE';
  }
  if (body.characterId) {
    const ch = await get(c.env, 'SELECT * FROM characters WHERE id = ? AND user_id = ?', [String(body.characterId), user.id]);
    if (ch) {
      const chProfile2 = JSON.parse(ch.profile || '{}');
      const block = chProfile2.blockEn || null;
      if (block) plan = { ...plan, scenes: plan.scenes.map((sc) => ({ ...sc, prompt: `${block}. ${sc.prompt}` })) };
      plan.character = { id: ch.id, name: ch.name, refUrl: ch.ref_url || null, block };
    }
  }
  return json(c, { plan, note });
});

// Long-form arithmetic, computed rather than promised: how many clips a runtime needs, what that
// costs, and whether the connected provider can carry it at all.
app.get('/api/longform/options', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const row = await get(c.env, "SELECT provider FROM provider_configs WHERE user_id = ? AND status != 'disabled' ORDER BY created_at DESC LIMIT 1", [user.id]);
  const provider = row?.provider || null;
  const space = provider === 'huggingface_space';
  const clipSeconds = space ? 4 : 6;          // what the free Space returns per job
  const maxClipSeconds = space ? 10 : 30;     // hard ceiling per job on this provider
  const perSecond = 2;                        // credits per second (CREDITS_PER_SECOND)
  const clipCost = Math.max(2, Math.ceil(clipSeconds * perSecond));
  const durations = [5, 10, 20, 30, 60];
  const options = durations.map((minutes) => {
    const clips = Math.ceil((minutes * 60) / clipSeconds);
    const credits = clips * clipCost;
    const providerMinutes = Math.round((clips * 45) / 60); // ~45 s of queue time per clip on the free Space
    const feasible = !!provider && credits <= user.credits && clips <= 60;
    let reason = null;
    if (!provider) reason = { ar: 'مفيش مزوّد متصل.', en: 'No provider is connected.' };
    else if (credits > user.credits) reason = { ar: `محتاج ${credits} كريدت وعندك ${user.credits}.`, en: `Needs ${credits} credits and you have ${user.credits}.` };
    else if (clips > 60) reason = { ar: `${clips} مشهد مش عملي على مزوّد مجاني — الحصة اليومية مش هتكمّل.`, en: `${clips} shots is not workable on a free provider — the daily quota will not carry it.` };
    return { minutes, clips, clipSeconds, credits, providerMinutes, feasible, reason };
  });
  return json(c, {
    provider: { id: provider, clipSeconds, maxClipSeconds, note: space ? 'The free Space returns about 4 seconds per clip and needs roughly 45 seconds of queue time each.' : null },
    credits: user.credits,
    options,
  });
});

// ---------------------------------------------------------------- characters

// One fixed description block per character, composed once and injected verbatim into every scene
// prompt. Paraphrasing it per scene is exactly what makes a character drift between shots.
// Arabic input is what she will actually type, but the provider renders Arabic in a prompt as
// garbled letters. So the block is translated once, at save time, through the free text endpoint —
// one request per character, not per scene. Failure is not fatal: the block is stored untranslated
// and the API says so.
async function translateCharacterBlock(text) {
  if (!/[\u0600-\u06FF]/.test(text)) return text;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'openai',
        messages: [
          { role: 'system', content: 'Translate the user text to English for an image prompt. Reply with the translation only, no quotes, no explanation.' },
          { role: 'user', content: text },
        ],
        max_tokens: 300,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = await res.json();
    const out = body?.choices?.[0]?.message?.content;
    if (!out || /[\u0600-\u06FF]/.test(out)) return null;
    return String(out).trim().replace(/^["']|["']$/g, '');
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function characterBlock(profile) {
  const parts = [];
  if (profile.name) parts.push(profile.name);
  if (profile.age) parts.push(String(profile.age));
  if (profile.appearance) parts.push(String(profile.appearance));
  if (profile.clothing) parts.push(`wearing ${profile.clothing}`);
  if (profile.accessories) parts.push(`with ${profile.accessories}`);
  if (profile.expression) parts.push(`expression ${profile.expression}`);
  if (profile.movement) parts.push(`moves ${profile.movement}`);
  if (profile.personality) parts.push(`personality ${profile.personality}`);
  const body = parts.filter(Boolean).join(', ');
  return body ? `the same character in every shot: ${body}` : '';
}

// ---------------------------------------------------------------- animation (Agnes image-to-video)

// The free Agnes tier runs one clip at a time: a second concurrent submit answers 429 "rate limit for
// free users", and a full shared queue answers 503 video_queue_full. Both are waits, not failures, so
// every animation goes through the jobs table and the worker in tick() submits exactly one at a time.
const CAMERA_PHRASES = {
  static: 'locked-off static camera, no camera movement',
  push_in: 'slow camera push-in toward the character',
  pull_out: 'slow camera pull-out revealing the scene',
  pan: 'smooth horizontal camera pan',
  orbit: 'camera orbits slowly around the character',
  handheld: 'gentle handheld camera drift',
};

// Animation providers. Agnes is the free default and needs no account. The paid ones are wired to the
// same provider layer, but they only become selectable when their own server secret (or the user's
// saved provider key) exists: no key means the row is disabled and says so, never a silent fallback.
const ANIMATION_PROVIDERS = [
  { id: 'agnes_video', ar: 'Agnes AI', en: 'Agnes AI', secret: 'AGNES_API_KEY', free: true, perSecond: 0, source: 'https://www.agnes-ai.com/en/docs/agnes-video-25-flash' },
  { id: 'kling', ar: 'Kling AI', en: 'Kling AI', secret: 'KLING_API_KEY', free: false, perSecond: 0.16, source: 'https://klingai.com/dev' },
  { id: 'runway', ar: 'Runway', en: 'Runway', secret: 'RUNWAY_API_KEY', free: false, perSecond: 0.23, source: 'https://runwayml.com/pricing' },
  { id: 'veo', ar: 'Google Veo', en: 'Google Veo', secret: 'GEMINI_API_KEY', free: false, perSecond: 0.10, source: 'https://ai.google.dev/gemini-api/docs/pricing' },
  { id: 'luma', ar: 'Luma AI', en: 'Luma AI', secret: 'LUMA_API_KEY', free: false, perSecond: 0.20, source: 'https://lumalabs.ai/api/pricing' },
];
const ANIMATION_IDS = ANIMATION_PROVIDERS.map((p) => p.id);

async function providerReady(env, user, def) {
  if (env[def.secret]) return true;
  const row = await get(env, 'SELECT id FROM provider_configs WHERE user_id = ? AND provider = ?', [user.id, def.id]).catch(() => null);
  return Boolean(row);
}

// Lip sync is a separate engine with its own providers and its own keys: no free provider does Arabic
// lip sync, so this section is built and locked rather than absent, and it never borrows Agnes's key.
const LIPSYNC_PROVIDERS = [
  { id: 'sync_so', name: { ar: 'sync.so', en: 'sync.so' }, secret: 'SYNC_SO_API_KEY', perSecond: 0.05, planMonthly: 5, source: 'https://sync.so/pricing' },
];

app.get('/api/lipsync/providers', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = [];
  for (const def of LIPSYNC_PROVIDERS) {
    const saved = await get(c.env, 'SELECT id FROM provider_configs WHERE user_id = ? AND provider = ?', [user.id, def.id]).catch(() => null);
    rows.push({ id: def.id, name: def.name, secret: def.secret, perSecond: def.perSecond, planMonthly: def.planMonthly, source: def.source, ready: Boolean(c.env[def.secret] || saved) });
  }
  return json(c, { providers: rows, ready: rows.some((r) => r.ready) });
});

app.get('/api/animate/providers', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = [];
  for (const def of ANIMATION_PROVIDERS) {
    rows.push({
      id: def.id, name: def, free: def.free, ready: await providerReady(c.env, user, def),
      perSecond: def.perSecond, price4s: Number((def.perSecond * 4).toFixed(2)), source: def.source,
    });
  }
  return json(c, { providers: rows, defaultProvider: 'agnes_video' });
});

function motionPrompt(base, camera) {
  const move = CAMERA_PHRASES[camera] || CAMERA_PHRASES.static;
  const clean = String(base || '').trim();
  return `${clean || 'the character breathes, blinks and moves naturally'}. ${move}. Keep the face, hairstyle, clothing and colours identical to the reference image.`;
}

// The animation engine works on any still, not only a project scene: a character sheet, a scene image,
// or a picture the user just uploaded. A still that belongs to no project lands in the clips library,
// so it is saved, playable, and can be pulled into an edit later.
const LIBRARY_TITLE = 'مكتبة الكليبات';

async function libraryProject(env, userId) {
  const existing = await all(env, "SELECT * FROM projects WHERE user_id = ? AND title = ? ORDER BY created_at ASC LIMIT 1", [userId, LIBRARY_TITLE]);
  if (existing.length) return existing[0];
  const id = newId('prj_');
  const ts = nowIso();
  await run(env, 'INSERT INTO projects (id, user_id, title, aspect, template, locale, scenes, settings, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [
    id, userId, LIBRARY_TITLE, '16:9', null, 'ar', '[]', JSON.stringify({ library: true, musicVolume: 0.18, transitions: 'fade' }), ts, ts,
  ]);
  return get(env, 'SELECT * FROM projects WHERE id = ?', [id]);
}

app.post('/api/animate', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  let project = null;
  if (body.projectId && body.sceneId) {
    project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [String(body.projectId), user.id]);
    if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  } else {
    // No scene given: animate a loose still into the clips library.
    if (!String(body.imageUrl || '').trim()) return err(c, 400, 'IMAGE_REQUIRED', 'Send the image URL you want animated.');
    project = await libraryProject(c.env, user.id);
  }
  let scenes = JSON.parse(project.scenes || '[]');
  let idx = scenes.findIndex((s) => s.id === body.sceneId);
  if (idx === -1) {
    if (body.sceneId) return err(c, 404, 'SCENE_NOT_FOUND', 'Scene not found in this project.');
    const fresh = {
      id: newId('scn_'), order: scenes.length, text: '', subtitle: '',
      duration: Math.min(12, Math.max(4, Math.round(Number(body.seconds) || 4))),
      speaker: '', prompt: String(body.prompt || '').slice(0, 1200),
      imageUrl: String(body.imageUrl), imageAssetId: body.imageAssetId || null, mode: 'image2video', status: 'draft',
    };
    scenes = [...scenes, fresh];
    idx = scenes.length - 1;
  }
  const scene = scenes[idx];
  let imageUrl = String(body.imageUrl || scene.imageUrl || '').trim();
  if (!imageUrl && scene.imageAssetId) {
    const asset = await get(c.env, 'SELECT * FROM assets WHERE id = ? AND user_id = ?', [scene.imageAssetId, user.id]);
    if (asset) imageUrl = asset.url || '';
  }
  if (!imageUrl) imageUrl = JSON.parse(project.settings || '{}').characterRefUrl || '';
  if (!/^https?:\/\//.test(imageUrl)) {
    return err(c, 400, 'IMAGE_REQUIRED', 'The animation starts from a still: upload or pick a character image first.');
  }
  const seconds = Math.min(12, Math.max(4, Math.round(Number(body.seconds) || 4)));
  const providerId = ANIMATION_IDS.includes(String(body.provider || '')) ? String(body.provider) : 'agnes_video';
  const providerDef = ANIMATION_PROVIDERS.find((p) => p.id === providerId);
  if (!(await providerReady(c.env, user, providerDef))) {
    return err(c, 409, 'PROVIDER_NEEDS_KEY',
      `${providerDef.en} has no key on this server yet. Add ${providerDef.secret} to the deployment secrets, or connect the provider in Settings.`);
  }
  const camera = String(body.camera || scene.camera || 'static');
  const prompt = motionPrompt(body.prompt || scene.motionPrompt, camera);
  const ts = nowIso();
  const jobId = newId('job_');
  const request = { prompt, duration: seconds, aspect: project.aspect || '16:9', mode: 'image2video', imageUrl, camera, sceneId: scene.id };
  await run(c.env, 'INSERT INTO jobs (id, user_id, project_id, scene_id, type, provider, status, progress, request, result, credits_cost, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', [
    jobId, user.id, project.id, scene.id, 'video', providerId, 'queued', 1, JSON.stringify(request), '{}', 0, ts, ts,
  ]);
  scenes[idx] = {
    ...scene, status: 'queued', motionPrompt: String(body.prompt || scene.motionPrompt || ''), camera,
    animation: { jobId, status: 'queued', state: 'queued', seconds, camera, imageUrl, prompt, provider: providerId, startedAt: ts },
  };
  await run(c.env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), ts, project.id]);
  await tick(c.env).catch(() => {});
  return json(c, { taskId: jobId, status: 'queued', seconds, prompt, provider: providerId });
});

app.get('/api/animate/:taskId', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await tick(c.env).catch(() => {});
  const job = await get(c.env, 'SELECT * FROM jobs WHERE id = ? AND user_id = ?', [c.req.param('taskId'), user.id]);
  if (!job) return err(c, 404, 'NOT_FOUND', 'Task not found.');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ?', [job.project_id]);
  const scenes = JSON.parse((project && project.scenes) || '[]');
  const scene = scenes.find((s) => s.id === job.scene_id) || null;
  const status = job.status === 'succeeded' ? 'completed'
    : job.status === 'running' ? 'running'
      : job.status === 'queued' ? 'queued'
        : job.status === 'waiting' ? 'busy'
          : job.status === 'canceled' ? 'canceled' : 'failed';
  let retryInSeconds = null;
  try {
    const retryAt = JSON.parse(job.request || '{}').retryAt;
    if (retryAt) retryInSeconds = Math.max(0, Math.round((Date.parse(retryAt) - Date.now()) / 1000));
  } catch { retryInSeconds = null; }
  let attempts = 0;
  let attemptLog = [];
  try {
    const req = JSON.parse(job.request || '{}');
    attempts = req.attempts || 0;
    attemptLog = req.attemptLog || [];
  } catch { /* a job without a readable request simply has no log */ }
  return json(c, {
    status, progress: job.progress || 0, url: status === 'completed' ? ((scene && scene.videoUrl) || null) : null,
    sceneId: job.scene_id, error: job.error || null, errorCode: job.error_code || null, retryInSeconds,
    attempts, attemptLog, lastAttemptAt: attemptLog.length ? attemptLog[attemptLog.length - 1].at : null,
  });
});

app.get('/api/characters', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = await all(c.env, 'SELECT * FROM characters WHERE user_id = ? ORDER BY created_at DESC', [user.id]);
  return json(c, {
    characters: rows.map((r) => ({
      id: r.id, name: r.name, profile: JSON.parse(r.profile || '{}'), refUrl: r.ref_url || null,
      // The form is filled from these, so every stored field is handed over as it is stored.
      age: (JSON.parse(r.profile || '{}').age) || '',
      appearance: (JSON.parse(r.profile || '{}').appearance) || '',
      clothing: (JSON.parse(r.profile || '{}').clothing) || '',
      accessories: (JSON.parse(r.profile || '{}').accessories) || '',
      expression: (JSON.parse(r.profile || '{}').expression) || '',
      movement: (JSON.parse(r.profile || '{}').movement) || '',
      personality: (JSON.parse(r.profile || '{}').personality) || '',
      projectId: (JSON.parse(r.profile || '{}').projectId) || null,
      filmRefUrl: (JSON.parse(r.profile || '{}').filmRefUrl) || null,
      filmRefAssetId: (JSON.parse(r.profile || '{}').filmRefAssetId) || null,
      block: (() => { const p = JSON.parse(r.profile || '{}'); return p.blockEn || null; })(),
      blockAr: (() => { const p = JSON.parse(r.profile || '{}'); return p.blockEn ? null : characterBlock(p); })(),
      needsTranslation: (() => { const p = JSON.parse(r.profile || '{}'); return !p.blockEn && /[\u0600-\u06FF]/.test(characterBlock(p)); })(),
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/characters', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return err(c, 400, 'NAME_REQUIRED', 'Give the character a name.');
  // A character belongs to one project. It is stored on the character, not inferred from whatever
  // was last open, so two projects can never share a character by accident.
  const projectId = String(body.projectId || '').trim();
  let boundProject = null;
  if (projectId) {
    const owned = await get(c.env, 'SELECT id FROM projects WHERE id = ? AND user_id = ?', [projectId, user.id]);
    if (!owned) return err(c, 404, 'NOT_FOUND', 'That project is not yours.');
    boundProject = owned.id;
  }
  const profile = {
    projectId: boundProject,
    // The identity still (ref_url) and the still approved for the film are two different things:
    // the film one wins in scenes, the identity one stays on the record.
    filmRefUrl: String(body.filmRefUrl || '') || null,
    filmRefAssetId: String(body.filmRefAssetId || '') || null,
    name: name.slice(0, 60),
    age: String(body.age || '').slice(0, 40),
    // Clothing carries the whole garment description (a khimar is not a two-word item), so the
    // limits are wide enough that a full sentence is never cut in half.
    appearance: String(body.appearance || '').slice(0, 400),
    clothing: String(body.clothing || '').slice(0, 400),
    accessories: String(body.accessories || '').slice(0, 200),
    expression: String(body.expression || '').slice(0, 200),
    movement: String(body.movement || '').slice(0, 200),
    personality: String(body.personality || '').slice(0, 200),
  };
  let refUrl = null;
  if (body.refAssetId) {
    const asset = await get(c.env, 'SELECT * FROM assets WHERE id = ? AND user_id = ?', [String(body.refAssetId), user.id]);
    if (asset) refUrl = asset.url;
  }
  const blockAr = characterBlock(profile);
  // A caller that already wrote the English block can hand it over: machine translation of a name
  // turns "حياة" into "Laila", and a character whose name changes between shots is a different person.
  const given = String(body.blockEn || '').trim();
  let translated = null;
  if (given) {
    profile.blockEn = given.slice(0, 900);
  } else {
    translated = await translateCharacterBlock(blockAr);
    if (translated) profile.blockEn = translated;
  }
  // Untranslated Arabic must not reach a prompt: the provider turns it into garbled letters.
  profile.needsTranslation = !profile.blockEn && /[\u0600-\u06FF]/.test(blockAr);
  const id = newId('chr_');
  await run(c.env, 'INSERT INTO characters (id, user_id, name, profile, ref_url, created_at) VALUES (?,?,?,?,?,?)', [
    id, user.id, profile.name, JSON.stringify(profile), refUrl, nowIso(),
  ]);
  return json(c, {
    character: { id, name: profile.name, profile, refUrl, block: profile.blockEn || null, blockAr, translated: !!profile.blockEn, needsTranslation: !!profile.needsTranslation },
  });
});

app.post('/api/characters/:id/translate', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const row = await get(c.env, 'SELECT * FROM characters WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Character not found.');
  const profile = JSON.parse(row.profile || '{}');
  const blockAr = characterBlock(profile);
  const translated = await translateCharacterBlock(blockAr);
  if (!translated) {
    return err(c, 429, 'TRANSLATION_BUSY', 'The free translation service allows one request every 45 seconds per network. Try again in a minute.');
  }
  profile.blockEn = translated;
  profile.needsTranslation = false;
  await run(c.env, 'UPDATE characters SET profile = ? WHERE id = ?', [JSON.stringify(profile), row.id]);
  return json(c, { character: { id: row.id, name: row.name, block: translated, translated: true } });
});

app.put('/api/characters/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const row = await get(c.env, 'SELECT * FROM characters WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Character not found.');
  const body = await c.req.json().catch(() => ({}));
  const profile = JSON.parse(row.profile || '{}');
  const pick = (key, max) => (body[key] === undefined ? (profile[key] || '') : String(body[key]).slice(0, max));
  const next = {
    ...profile,
    name: body.name === undefined ? row.name : String(body.name).trim().slice(0, 60) || row.name,
    age: pick('age', 40),
    appearance: pick('appearance', 400),
    clothing: pick('clothing', 400),
    accessories: pick('accessories', 200),
    expression: pick('expression', 200),
    movement: pick('movement', 200),
    personality: pick('personality', 200),
  };
  if (body.projectId !== undefined) {
    const pid = String(body.projectId || '').trim();
    if (pid) {
      const owned = await get(c.env, 'SELECT id FROM projects WHERE id = ? AND user_id = ?', [pid, user.id]);
      if (!owned) return err(c, 404, 'NOT_FOUND', 'That project is not yours.');
      next.projectId = owned.id;
    } else {
      next.projectId = null;
    }
  }
  if (body.filmRefUrl !== undefined) next.filmRefUrl = String(body.filmRefUrl || '') || null;
  if (body.filmRefAssetId !== undefined) next.filmRefAssetId = String(body.filmRefAssetId || '') || null;
  const given = String(body.blockEn || '').trim();
  if (given) next.blockEn = given.slice(0, 900);
  // Only a character with no English block of its own gets translated: a block handed over by the
  // caller is the authoritative wording, and re-translating it renames the character ("حياة" -> "Laila").
  if (!given && !next.blockEn) {
    const translated = await translateCharacterBlock(characterBlock(next));
    if (translated) next.blockEn = translated;
  }
  next.needsTranslation = !next.blockEn && /[\u0600-\u06FF]/.test(characterBlock(next));
  await run(c.env, 'UPDATE characters SET name = ?, profile = ? WHERE id = ? AND user_id = ?', [
    next.name, JSON.stringify(next), row.id, user.id,
  ]);
  return json(c, {
    character: { id: row.id, name: next.name, profile: next, refUrl: row.ref_url || null, block: next.blockEn || null, needsTranslation: !!next.needsTranslation },
  });
});

app.delete('/api/characters/:id', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await run(c.env, 'DELETE FROM characters WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  return json(c, { ok: true });
});

// Browser-side generation: the free Space attributes GPU quota to the caller's network, and a
// serverless egress shares an exhausted one. The browser submits, polls and fetches the clip, then
// hands the bytes here to be stored like any other clip.
app.post('/api/projects/:id/scenes/:sceneId/attach', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const b64 = String(body.b64 || '');
  if (!b64) return err(c, 400, 'VIDEO_REQUIRED', 'No video was sent.');
  const bytes = Math.floor((b64.length * 3) / 4);
  if (bytes > 14000000) return err(c, 413, 'TOO_LARGE', 'The clip is larger than this host will store.');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const scenes = JSON.parse(project.scenes || '[]');
  const idx = scenes.findIndex((s) => s.id === c.req.param('sceneId'));
  if (idx === -1) return err(c, 404, 'SCENE_NOT_FOUND', 'Scene not found in this project.');
  const seconds = Math.min(20, Math.max(1, Number(body.duration) || scenes[idx].duration || 4));
  // The animation engines are free by policy: the fallback Space costs nothing, and attaching its clip
  // must not touch the user's credits. Anything else keeps the usual per-second price.
  const engineLabel = String(body.engineId || body.provider || 'browser-hf-space');
  // A clip made outside the app (Flow) is attached, not generated here, so it never spends app credits.
  const freeEngine = ['hf_space', 'browser-hf-space', 'agnes_video', 'flow', 'external'].includes(engineLabel);
  const cost = freeEngine ? 0 : Math.max(2, Math.ceil(seconds * CREDITS_PER_SECOND));
  if (!freeEngine && user.credits < cost) return err(c, 402, 'INSUFFICIENT_CREDITS', `This shot needs ${cost} credits and you have ${user.credits}.`, { needed: cost, available: user.credits });
  const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  if (raw.length < 2048 || !String.fromCharCode(...raw.slice(0, 64)).includes('ftyp')) {
    return err(c, 400, 'CLIP_UNUSABLE', 'The clip is not a readable MP4 file, so it was not attached.');
  }
  // Bytes go into our own storage; the scene never points at a provider link.
  const stored = await storeClipBytes(c.env, user.id, raw, 'video/mp4');
  const url = stored.url;
  // "Completed" is earned, not assumed: our own copy is read back and must come back whole, with a
  // playable container, before the scene is allowed to say it is done. A short or unreadable copy
  // leaves the scene exactly as it was.
  const readBack = await inspectClip(url);
  if (!readBack.ok || readBack.bytes !== raw.length) {
    return err(c, 502, 'STORE_VERIFY_FAILED',
      `The clip was stored but did not read back intact (${readBack.ok ? `${readBack.bytes} of ${raw.length} bytes` : readBack.reason}). The scene was not marked completed.`,
      { storedMediaId: stored.mediaId, readBack });
  }
  scenes[idx] = { ...scenes[idx], videoUrl: url, videoAssetId: stored.mediaId, videoProvider: engineLabel, status: 'ready', generatedAt: nowIso(),
    animation: { ...(scenes[idx].animation || {}), state: 'completed', stateAt: nowIso(), bytes: raw.length, verifiedBytes: readBack.bytes,
      storedUrl: url, storedWhere: stored.where, sourceLink: body.sourceUrl ? String(body.sourceUrl).slice(0, 300) : null,
      sourceLinkDropped: true, stateNote: 'our own copy read back whole and playable; no provider link is used' } };
  await run(c.env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
  if (cost > 0) {
    await run(c.env, 'UPDATE users SET credits = credits - ? WHERE id = ?', [cost, user.id]);
    await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
      newId('led_'), user.id, -cost, `browser-video:${scenes[idx].id}`, null, nowIso(),
    ]);
    await settleReferral(c.env, user.id);
  }
  await run(c.env, 'INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
    newId('ast_'), user.id, project.id, scenes[idx].id, 'video', null, url, JSON.stringify({ provider: engineLabel, bytes: raw.length, storedWhere: stored.where }), nowIso(),
  ]);
  return json(c, { scene: { id: scenes[idx].id, videoUrl: url }, credits: user.credits - cost, charged: cost, storedWhere: stored.where, bytes: raw.length, verifiedBytes: readBack.bytes, state: 'completed' });
});

// Admin self-test for the clip-state machine: runs the real download + verify step against any URL and
// records the resulting state on a scene, so "provider said ok but the file is broken" is provable
// without waiting for a provider to misbehave.
app.post('/api/admin/animation-selftest', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return err(c, 403, 'FORBIDDEN', 'Admins only.');
  const body = await c.req.json().catch(() => ({}));
  const projectId = String(body.projectId || '');
  const sceneId = String(body.sceneId || '');
  const url = String(body.url || '');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const fake = { project_id: project.id, scene_id: sceneId, provider: 'agnes_video', id: 'selftest' };
  await setClipState(c.env, fake, 'awaiting_download', { progress: 96 });
  const check = await inspectClip(url);
  if (!check.ok) {
    await setClipState(c.env, fake, 'verify_failed', { error: check.reason });
    return json(c, { state: 'verify_failed', reason: check.reason });
  }
  await setClipState(c.env, fake, 'completed', { bytes: check.bytes, stateNote: 'selftest: file downloaded and checked' });
  return json(c, { state: 'completed', bytes: check.bytes });
});

// Proves the store path end to end: download the bytes, put them in our own storage, then read our
// own link back and compare it to what came in. No scene is touched and nothing is charged.
app.post('/api/admin/clip-store-selftest', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return err(c, 403, 'FORBIDDEN', 'Admins only.');
  const body = await c.req.json().catch(() => ({}));
  const url = String(body.url || '');
  if (!url) return err(c, 400, 'URL_REQUIRED', 'Pass the source clip URL.');
  const check = await inspectClip(url);
  if (!check.ok) return json(c, { ok: false, stage: 'download', reason: check.reason });
  const stored = await persistVideo(c.env, { user_id: user.id }, url);
  if (!stored) return json(c, { ok: false, stage: 'store', reason: 'the bytes could not be stored' });
  const readBack = await inspectClip(stored.url);
  return json(c, {
    ok: readBack.ok && readBack.bytes === stored.bytes,
    sourceBytes: check.bytes,
    storedBytes: stored.bytes,
    ourUrl: stored.url,
    where: stored.where,
    readBack: { ok: readBack.ok, status: readBack.ok ? 200 : null, bytes: readBack.bytes || null, reason: readBack.reason || null },
  });
});

// A clip whose file lives on someone else's temporary link is not a finished clip: the Space deletes
// those files, and a scene must not keep saying "completed" over a link that no longer plays. This
// re-checks every scene that points outside our own media storage and downgrades the ones that are gone.
app.post('/api/projects/:id/clips/reverify', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const project = await get(c.env, 'SELECT * FROM projects WHERE id = ? AND user_id = ?', [c.req.param('id'), user.id]);
  if (!project) return err(c, 404, 'NOT_FOUND', 'Project not found.');
  const scenes = JSON.parse(project.scenes || '[]');
  const base = publicBase(c.env);
  const checked = [];
  let changed = false;
  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i];
    if (!sc.videoUrl) continue;
    const ours = sc.videoUrl.startsWith(base);
    // "It is on our domain" is not proof: the object behind it has to answer with real bytes. This
    // fetches every link, ours included, so a stored row that lost its file cannot stay "completed".
    const check = await inspectClip(sc.videoUrl);
    checked.push({ id: sc.id, ok: check.ok, stored: ours, reason: check.reason || null, bytes: check.bytes || null });
    if (!check.ok) {
      const reasonAr = ours
        ? `ملف الكليب مش موجود في تخزيننا (${check.reason}). أعيدي التحريك.`
        : `لينك الكليب القديم مابقاش شغال (${check.reason}). الملف كان على تخزين مؤقت. أعيدي التحريك.`;
      scenes[i] = {
        ...sc,
        deadVideoUrl: sc.videoUrl,
        videoUrl: null,
        animation: { ...(sc.animation || {}), state: 'verify_failed', stateAt: nowIso(), error: reasonAr },
        status: 'failed',
      };
      changed = true;
    }
  }
  if (changed) await run(c.env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
  return json(c, { checked, changed });
});

// ---------------------------------------------------------------- engine settings

// The fallback engine is a user choice, off by default: it never runs unless the user turned it on
// and the primary engine is busy. The minutes shown are what the Space reports, or "unknown" - never
// a number we made up.
async function ensureUserSettings(env) {
  const ddl = 'CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key))';
  try {
    if (env.PG) await env.PG.unsafe(ddl);
    else await env.DB.prepare(ddl).run();
  } catch (e) {
    console.error('[user-settings-ddl]', e.message);
  }
}

async function getSetting(env, userId, key, fallback = null) {
  await ensureUserSettings(env);
  const row = await get(env, 'SELECT value FROM user_settings WHERE user_id = ? AND key = ?', [userId, key]).catch(() => null);
  return row ? row.value : fallback;
}

async function setSetting(env, userId, key, value) {
  await ensureUserSettings(env);
  const existing = await get(env, 'SELECT user_id FROM user_settings WHERE user_id = ? AND key = ?', [userId, key]).catch(() => null);
  if (existing) await run(env, 'UPDATE user_settings SET value = ? WHERE user_id = ? AND key = ?', [String(value), userId, key]);
  else await run(env, 'INSERT INTO user_settings (user_id, key, value) VALUES (?,?,?)', [userId, key, String(value)]);
}

app.get('/api/settings/engines', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const fallback = (await getSetting(c.env, user.id, 'fallbackEngine', 'off')) === 'on';
  return json(c, {
    primary: 'agnes_video',
    fallback: { id: 'hf_space', enabled: fallback, minutesToday: null, minutesKnown: false },
  });
});

app.post('/api/settings/engines', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  await setSetting(c.env, user.id, 'fallbackEngine', body.fallbackEnabled ? 'on' : 'off');
  return json(c, { fallback: { id: 'hf_space', enabled: !!body.fallbackEnabled, minutesToday: null, minutesKnown: false } });
});

// ---------------------------------------------------------------- misc

app.get('/api/templates', (c) => json(c, { templates: TEMPLATES }));
app.get('/api/voices', (c) =>
  json(c, {
    voices: [
      { id: 'ar_female', label: 'عربي - صوت نسائي هادي', lang: 'ar' },
      { id: 'ar_male', label: 'عربي - صوت أعمق', lang: 'ar' },
      { id: 'ar_fast', label: 'عربي - إيقاع أسرع', lang: 'ar' },
      { id: 'en_female', label: 'English - calm', lang: 'en' },
      { id: 'en_male', label: 'English - neutral', lang: 'en' },
    ],
  })
);
app.get('/api/moods', (c) => json(c, { moods: ['calm', 'cinematic', 'upbeat', 'sad', 'corporate'].map((id) => ({ id, label: id })) }));

// Free-plan credits, once every 30 days. This is the app's own credit, not money: no payment is
// involved, and the ledger keeps the grant visible next to every other credit movement.
app.post('/api/credits/claim', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const last = await get(c.env, "SELECT created_at FROM credit_ledger WHERE user_id = ? AND reason = 'monthly-grant' ORDER BY created_at DESC LIMIT 1", [user.id]);
  if (last) {
    const age = Date.now() - new Date(last.created_at).getTime();
    const waitMs = 30 * 24 * 3600 * 1000 - age;
    if (waitMs > 0) {
      return err(c, 429, 'ALREADY_CLAIMED', `The free credits for this period were already granted on ${last.created_at}. They renew in ${Math.ceil(waitMs / 86400000)} days.`, { nextInDays: Math.ceil(waitMs / 86400000) });
    }
  }
  const amount = 60;
  await run(c.env, 'UPDATE users SET credits = credits + ? WHERE id = ?', [amount, user.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), user.id, amount, 'monthly-grant', null, nowIso(),
  ]);
  return json(c, { granted: amount, credits: user.credits + amount });
});

app.get('/api/plans', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  await ensurePlans(c.env);
  let rows = [];
  try {
    rows = await all(c.env, 'SELECT * FROM plans ORDER BY sort ASC, price ASC', []);
  } catch {
    rows = [];
  }
  const plans = rows.length
    ? rows.map((r) => ({
        id: r.id,
        name: { ar: r.name_ar, en: r.name_en },
        price: Number(r.price) || 0,
        credits: Number(r.credits) || 0,
        maxResolution: r.max_resolution,
        watermark: !!Number(r.watermark),
        concurrency: Number(r.concurrency) || 1,
        features: { ar: JSON.parse(r.features_ar || '[]'), en: JSON.parse(r.features_en || '[]') },
      }))
    : PLAN_TIERS.map((t) => ({
        id: t.id, name: { ar: t.ar, en: t.en }, price: t.price, credits: t.credits,
        maxResolution: t.res, watermark: !!t.watermark, concurrency: t.concurrency,
        features: { ar: t.fa, en: t.fe },
      }));
  const current = plans.find((p) => p.id === user.plan) || plans[0];
  return json(c, {
    current: user.plan,
    currentPlan: current,
    credits: user.credits,
    paymentConnected: false,
    paymentNote: { ar: 'الدفع محتاج حساب Stripe ومفتاح سري؛ لحد ما يتضاف، تغيير الخطة مش متاح ومفيش أي مبلغ بيتحصّل.', en: 'Payments need a Stripe account and secret key; until that is added, changing plans is not available and no money is charged.' },
    plans,
  });
});

// Transparent cost before a job starts: the same formula the charge uses, plus the balance after it.
app.post('/api/generate/quote', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const body = await c.req.json().catch(() => ({}));
  const shots = Math.max(1, Math.min(24, Number(body.shots) || 1));
  const seconds = Math.min(20, Math.max(1, Number(body.seconds) || 4));
  const perShot = Math.max(2, Math.ceil(seconds * CREDITS_PER_SECOND));
  const total = perShot * shots;
  return json(c, {
    perShot, shots, seconds, total,
    balance: user.credits,
    after: user.credits - total,
    affordable: user.credits >= total,
    refundOnFailure: true,
    note: { ar: 'لو التوليد فشل، الكريدت بيرجع تلقائيًا وبيسجل في سجل الاستخدام.', en: 'If generation fails, the credits are returned automatically and recorded in the usage log.' },
  });
});

// Usage tracking: every credit movement the account ever had, newest first, with a summary.
app.get('/api/usage', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 50));
  const events = await all(c.env, 'SELECT id, delta, reason, job_id, created_at FROM credit_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [user.id, limit]).catch(() => []);
  const summary = await all(c.env, 'SELECT reason, count(*) AS n, sum(delta) AS delta FROM credit_ledger WHERE user_id = ? GROUP BY reason ORDER BY n DESC', [user.id]).catch(() => []);
  const spent = summary.filter((r) => Number(r.delta) < 0).reduce((acc, r) => acc + Math.abs(Number(r.delta)), 0);
  const refunded = summary.filter((r) => String(r.reason).startsWith('refund')).reduce((acc, r) => acc + Number(r.delta), 0);
  return json(c, {
    credits: user.credits,
    spent, refunded,
    events: events.map((e) => ({ id: e.id, delta: Number(e.delta), reason: e.reason, jobId: e.job_id, at: e.created_at })),
    byReason: summary.map((r) => ({ reason: r.reason, count: Number(r.n), delta: Number(r.delta) })),
  });
});

app.post('/api/plans/:id/upgrade', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  return err(c, 409, 'PAYMENT_NOT_CONNECTED',
    'No payment method is connected to this account, so the plan was not changed and nothing was charged.',
    { missing: ['A payment provider key saved in settings'] });
});

// ---------------------------------------------------------------- admin

// An admin is a column on the user row, not a name in the code. The first account to exist becomes the
// admin once, so a fresh database has someone who can open the panel; every other promotion is explicit.
async function ensureAdminColumn(env) {
  try {
    await run(env, 'ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0', []);
  } catch {
    /* the column is already there */
  }
  try {
    const row = await get(env, 'SELECT count(*) AS n FROM users WHERE admin = 1', []);
    if (row && Number(row.n) === 0) {
      const oldest = await get(env, 'SELECT id FROM users ORDER BY created_at ASC LIMIT 1', []);
      if (oldest) await run(env, 'UPDATE users SET admin = 1 WHERE id = ?', [oldest.id]);
    }
  } catch {
    /* nothing to bootstrap yet */
  }
}

async function requireAdmin(c) {
  const user = await requireUser(c);
  // Return null, never the error Response: a Response is truthy and the handler would go on and serve
  // the data it was supposed to refuse. The caller writes the 403.
  if (!user) return null;
  await ensureAdminColumn(c.env);
  const row = await get(c.env, 'SELECT admin FROM users WHERE id = ?', [user.id]).catch(() => null);
  if (!row || !Number(row.admin)) return null;
  return user;
}

const FORBIDDEN = (c) => err(c, 403, 'FORBIDDEN', 'This page is for administrators.');

app.get('/api/admin/overview', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const dbStart = Date.now();
  const users = await get(c.env, 'SELECT count(*) AS n, sum(credits) AS credits FROM users', []).catch(() => ({ n: 0, credits: 0 }));
  const projects = await get(c.env, 'SELECT count(*) AS n FROM projects', []).catch(() => ({ n: 0 }));
  const jobsByStatus = await all(c.env, 'SELECT status, count(*) AS n FROM jobs GROUP BY status', []).catch(() => []);
  const ledger = await get(c.env, "SELECT sum(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS spent, sum(CASE WHEN delta > 0 THEN delta ELSE 0 END) AS added FROM credit_ledger", []).catch(() => ({ spent: 0, added: 0 }));
  const refunds = await get(c.env, "SELECT count(*) AS n, sum(delta) AS credits FROM credit_ledger WHERE reason LIKE 'refund%'", []).catch(() => ({ n: 0, credits: 0 }));
  const providers = await all(c.env, 'SELECT provider, status, count(*) AS n FROM provider_configs GROUP BY provider, status', []).catch(() => []);
  const perDay = await all(c.env, 'SELECT substr(created_at, 1, 10) AS day, count(*) AS jobs FROM jobs WHERE created_at >= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC', [new Date(Date.now() - 7 * 86400000).toISOString()]).catch(() => []);
  const recent = await all(c.env, 'SELECT id, user_id, type, status, credits_cost, created_at FROM jobs ORDER BY created_at DESC LIMIT 12', []).catch(() => []);
  const dbMs = Date.now() - dbStart;
  const statusCount = (name) => Number((jobsByStatus.find((r) => r.status === name) || {}).n || 0);
  return json(c, {
    admin: { email: user.email, name: user.name },
    totals: {
      users: Number(users.n) || 0,
      creditsInAccounts: Number(users.credits) || 0,
      projects: Number(projects.n) || 0,
      jobs: jobsByStatus.reduce((acc, r) => acc + Number(r.n), 0),
      succeeded: statusCount('succeeded'),
      failed: statusCount('failed'),
      queued: statusCount('queued'),
      running: statusCount('running'),
      creditsSpent: Number(ledger.spent) || 0,
      creditsAdded: Number(ledger.added) || 0,
      refunds: Number(refunds.n) || 0,
      refundedCredits: Number(refunds.credits) || 0,
    },
    providers: providers.map((r) => ({ provider: r.provider, status: r.status, users: Number(r.n) })),
    perDay: perDay.map((r) => ({ day: r.day, jobs: Number(r.jobs) })),
    recentJobs: recent.map((r) => ({ id: r.id, userId: r.user_id, type: r.type, status: r.status, credits: Number(r.credits_cost), at: r.created_at })),
    // Server monitoring: these are the numbers this runtime can actually measure. Anything the edge
    // runtime does not expose (CPU, memory, host health) is absent rather than invented.
    system: {
      measuredAt: nowIso(),
      dbRoundTripMs: dbMs,
      runtime: 'cloudflare-workers (supabase edge)',
      region: c.req.header('cf-ipcountry') || null,
      uptime: 'not exposed by this runtime',
    },
  });
});

app.get('/api/admin/users', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const q = String(c.req.query('q') || '').trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 50));
  const rows = q
    ? await all(c.env, 'SELECT id, email, name, plan, credits, admin, created_at FROM users WHERE email ILIKE ? OR name ILIKE ? ORDER BY created_at DESC LIMIT ?', [`%${q}%`, `%${q}%`, limit]).catch(() => [])
    : await all(c.env, 'SELECT id, email, name, plan, credits, admin, created_at FROM users ORDER BY created_at DESC LIMIT ?', [limit]).catch(() => []);
  const counts = await all(c.env, 'SELECT user_id, count(*) AS n FROM projects GROUP BY user_id', []).catch(() => []);
  const byUser = new Map(counts.map((r) => [r.user_id, Number(r.n)]));
  return json(c, {
    users: rows.map((r) => ({
      id: r.id, email: r.email, name: r.name, plan: r.plan, credits: Number(r.credits),
      admin: !!Number(r.admin), projects: byUser.get(r.id) || 0, createdAt: r.created_at,
    })),
  });
});

app.post('/api/admin/users/:id/credits', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const body = await c.req.json().catch(() => ({}));
  const delta = Math.round(Number(body.delta));
  if (!Number.isFinite(delta) || delta === 0) return err(c, 400, 'BAD_DELTA', 'Send a non-zero whole number of credits.');
  const target = await get(c.env, 'SELECT id, credits FROM users WHERE id = ?', [c.req.param('id')]);
  if (!target) return err(c, 404, 'NOT_FOUND', 'User not found.');
  const reason = String(body.reason || (delta > 0 ? 'admin-grant' : 'admin-deduct')).slice(0, 60);
  await run(c.env, 'UPDATE users SET credits = credits + ? WHERE id = ?', [delta, target.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), target.id, delta, `${reason} (by ${user.email})`, null, nowIso(),
  ]);
  return json(c, { ok: true, userId: target.id, credits: Number(target.credits) + delta, delta });
});

app.post('/api/admin/users/:id/plan', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const body = await c.req.json().catch(() => ({}));
  const plan = String(body.plan || '');
  await ensurePlans(c.env);
  const row = await get(c.env, 'SELECT * FROM plans WHERE id = ?', [plan]).catch(() => null);
  if (!row) return err(c, 400, 'UNKNOWN_PLAN', 'That plan does not exist.');
  const target = await get(c.env, 'SELECT id, plan FROM users WHERE id = ?', [c.req.param('id')]);
  if (!target) return err(c, 404, 'NOT_FOUND', 'User not found.');
  await run(c.env, 'UPDATE users SET plan = ? WHERE id = ?', [plan, target.id]);
  // A plan change made by an admin moves no money, so it writes no invoice: it is logged as an event.
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), target.id, 0, `plan:${target.plan}->${plan} (by ${user.email})`, null, nowIso(),
  ]);
  return json(c, { ok: true, plan });
});

app.post('/api/admin/users/:id/admin', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const body = await c.req.json().catch(() => ({}));
  const makeAdmin = body.admin ? 1 : 0;
  const target = await get(c.env, 'SELECT id, email FROM users WHERE id = ?', [c.req.param('id')]);
  if (!target) return err(c, 404, 'NOT_FOUND', 'User not found.');
  if (!makeAdmin && target.id === user.id) return err(c, 400, 'SELF', 'You cannot remove your own admin rights.');
  await run(c.env, 'UPDATE users SET admin = ? WHERE id = ?', [makeAdmin, target.id]);
  return json(c, { ok: true, admin: !!makeAdmin });
});

app.delete('/api/admin/users/:id', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const target = await get(c.env, 'SELECT id, email, admin FROM users WHERE id = ?', [c.req.param('id')]);
  if (!target) return err(c, 404, 'NOT_FOUND', 'User not found.');
  if (target.id === user.id) return err(c, 400, 'SELF', 'You cannot delete your own account from here.');
  if (Number(target.admin)) {
    const admins = await get(c.env, 'SELECT count(*) AS n FROM users WHERE admin = 1', []);
    if (Number((admins || {}).n || 0) <= 1) return err(c, 400, 'LAST_ADMIN', 'This is the last admin account.');
  }
  // Everything that belongs to the account goes with it, so no orphan rows are left behind.
  const owned = await all(c.env, 'SELECT id FROM projects WHERE user_id = ?', [target.id]).catch(() => []);
  await run(c.env, 'DELETE FROM assets WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM media WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM jobs WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM projects WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM provider_configs WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM sessions WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM characters WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM referrals WHERE referrer_id = ? OR referred_id = ?', [target.id, target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM credit_ledger WHERE user_id = ?', [target.id]).catch(() => {});
  await run(c.env, 'DELETE FROM users WHERE id = ?', [target.id]);
  // A trace survives on the admin's own ledger, because the account itself is gone.
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), user.id, 0, `admin-deleted-user:${target.email} (${owned.length} projects)`, null, nowIso(),
  ]);
  return json(c, { ok: true, deleted: target.email, projects: owned.length });
});

app.get('/api/admin/jobs', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const status = String(c.req.query('status') || '').trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 30));
  const rows = status
    ? await all(c.env, 'SELECT j.id, j.user_id, u.email, j.type, j.status, j.credits_cost, j.error, j.error_code, j.created_at FROM jobs j LEFT JOIN users u ON u.id = j.user_id WHERE j.status = ? ORDER BY j.created_at DESC LIMIT ?', [status, limit]).catch(() => [])
    : await all(c.env, 'SELECT j.id, j.user_id, u.email, j.type, j.status, j.credits_cost, j.error, j.error_code, j.created_at FROM jobs j LEFT JOIN users u ON u.id = j.user_id ORDER BY j.created_at DESC LIMIT ?', [limit]).catch(() => []);
  // A failed job that was never refunded is a real defect; surface it instead of hiding it in a log.
  const refunded = await all(c.env, "SELECT job_id FROM credit_ledger WHERE reason LIKE 'refund%' AND job_id IS NOT NULL", []).catch(() => []);
  const refundedIds = new Set(refunded.map((r) => r.job_id));
  return json(c, {
    jobs: rows.map((r) => ({
      id: r.id, userId: r.user_id, email: r.email, type: r.type, status: r.status,
      credits: Number(r.credits_cost) || 0, error: r.error, errorCode: r.error_code, at: r.created_at,
      refunded: refundedIds.has(r.id),
    })),
  });
});

app.get('/api/admin/providers', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const rows = await all(c.env, 'SELECT p.id, p.user_id, u.email, p.provider, p.status, p.last_checked_at, p.last_error, p.created_at FROM provider_configs p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 50', []).catch(() => []);
  const catalog = await all(c.env, 'SELECT provider, count(*) AS n FROM provider_configs GROUP BY provider', []).catch(() => []);
  return json(c, {
    // Secrets never leave the database: only the provider name, the owner and the status are returned.
    providers: rows.map((r) => ({
      id: r.id, userId: r.user_id, email: r.email, provider: r.provider, status: r.status,
      lastCheckedAt: r.last_checked_at, lastError: r.last_error, createdAt: r.created_at,
    })),
    byProvider: catalog.map((r) => ({ provider: r.provider, users: Number(r.n) })),
  });
});

app.delete('/api/admin/providers/:id', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const row = await get(c.env, 'SELECT * FROM provider_configs WHERE id = ?', [c.req.param('id')]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Provider config not found.');
  await run(c.env, 'DELETE FROM provider_configs WHERE id = ?', [row.id]);
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), row.user_id, 0, `provider-removed:${row.provider} (by ${user.email})`, null, nowIso(),
  ]);
  return json(c, { ok: true, removed: { id: row.id, provider: row.provider, userId: row.user_id } });
});

app.post('/api/admin/providers/:id/test', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const row = await get(c.env, 'SELECT * FROM provider_configs WHERE id = ?', [c.req.param('id')]);
  if (!row) return err(c, 404, 'NOT_FOUND', 'Provider config not found.');
  const entry = catalogEntry(row.provider);
  if (!entry) return err(c, 404, 'UNKNOWN_PROVIDER', 'Unknown provider.');
  const config = (await decryptJson(row.config_enc, secret(c.env))) || {};
  let result;
  try {
    result = await entry.adapter.test(config);
  } catch (e) {
    result = { ok: false, error: e.message };
  }
  await run(c.env, 'UPDATE provider_configs SET status = ?, last_checked_at = ?, last_error = ? WHERE id = ?', [
    result?.ok ? 'connected' : 'unverified', nowIso(), result?.ok ? null : String(result?.error || 'test failed').slice(0, 300), row.id,
  ]);
  return json(c, { ok: !!result?.ok, provider: row.provider, userId: row.user_id, detail: result?.error || null });
});

app.post('/api/admin/providers', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const body = await c.req.json().catch(() => ({}));
  const target = await get(c.env, 'SELECT id, email FROM users WHERE id = ?', [body.userId]);
  if (!target) return err(c, 404, 'NOT_FOUND', 'User not found.');
  const entry = catalogEntry(String(body.provider || ''));
  if (!entry) return err(c, 404, 'UNKNOWN_PROVIDER', 'Unknown provider.');
  if (entry.disabled) return err(c, 409, 'PROVIDER_DISABLED', `${entry.name.en} is turned off: it has no free path.`);
  const incoming = body.config || {};
  const existingRow = await get(c.env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [target.id, entry.id]);
  const existing = existingRow ? (await decryptJson(existingRow.config_enc, secret(c.env))) || {} : {};
  const merged = { ...existing };
  for (const field of entry.fields) {
    const value = incoming[field.key];
    if (value === undefined) continue;
    if (field.secret && /^.{2}••••/.test(String(value))) continue;
    merged[field.key] = value;
  }
  for (const field of entry.fields) {
    if (field.required && !merged[field.key] && !field.default) return err(c, 400, 'FIELD_REQUIRED', `Missing field: ${field.key}`);
    if (merged[field.key] === undefined && field.default) merged[field.key] = field.default;
  }
  const enc = await encryptJson(merged, secret(c.env));
  if (existingRow) {
    await run(c.env, 'UPDATE provider_configs SET config_enc = ?, status = ?, last_error = NULL WHERE id = ?', [enc, 'unverified', existingRow.id]);
  } else {
    await run(c.env, 'INSERT INTO provider_configs (id, user_id, provider, config_enc, status, created_at) VALUES (?,?,?,?,?,?)', [
      newId('prv_'), target.id, entry.id, enc, 'unverified', nowIso(),
    ]);
  }
  // The key itself is never returned: only who changed it and for which account.
  await run(c.env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), target.id, 0, `provider-saved:${entry.id} (by ${user.email})`, null, nowIso(),
  ]);
  return json(c, { ok: true, provider: entry.id, userId: target.id, updated: !!existingRow });
});

app.get('/api/admin/logs', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit')) || 40));
  // The log is built from what the system actually recorded: failed jobs, provider errors, credit
  // movements and plan changes. There is no separate log table, so nothing here is synthesized.
  const failed = await all(c.env, "SELECT id, user_id, error, error_code, created_at FROM jobs WHERE status = 'failed' ORDER BY created_at DESC LIMIT ?", [limit]).catch(() => []);
  const providerErr = await all(c.env, 'SELECT user_id, provider, last_error, last_checked_at FROM provider_configs WHERE last_error IS NOT NULL ORDER BY last_checked_at DESC LIMIT ?', [limit]).catch(() => []);
  const events = await all(c.env, 'SELECT user_id, delta, reason, created_at FROM credit_ledger ORDER BY created_at DESC LIMIT ?', [limit]).catch(() => []);
  const entries = [
    ...failed.map((r) => ({ at: r.created_at, kind: 'job-failed', actor: r.user_id, detail: `${r.error_code || 'ERROR'}: ${r.error || ''}`.slice(0, 240) })),
    ...providerErr.map((r) => ({ at: r.last_checked_at, kind: 'provider-error', actor: r.user_id, detail: `${r.provider}: ${String(r.last_error).slice(0, 200)}` })),
    ...events.map((r) => ({ at: r.created_at, kind: 'credit', actor: r.user_id, detail: `${r.reason} ${r.delta > 0 ? '+' : ''}${r.delta}` })),
  ].filter((e) => e.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
  return json(c, { entries });
});

app.get('/api/invoices', async (c) => {
  const user = await requireUser(c);
  if (!user) return err(c, 401, 'UNAUTHENTICATED', 'Sign in first.');
  const rows = await all(c.env, 'SELECT * FROM invoices WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [user.id]).catch(() => []);
  const planChanges = await all(c.env, "SELECT delta, reason, created_at FROM credit_ledger WHERE user_id = ? AND reason LIKE 'plan:%' ORDER BY created_at DESC LIMIT 20", [user.id]).catch(() => []);
  return json(c, {
    invoices: rows.map((r) => ({ id: r.id, plan: r.plan_id, amountCents: Number(r.amount_cents), currency: r.currency, status: r.status, provider: r.provider, at: r.created_at })),
    planHistory: planChanges.map((r) => ({ reason: r.reason, at: r.created_at })),
    paymentConnected: false,
    // An invoice exists only for money that was actually taken. With no payment provider, the list is
    // empty by construction instead of filled with numbers for payments that never happened.
    note: { ar: 'مفيش فواتير لأن مفيش أي مبلغ اتحصّل. الفواتير بتتعمل تلقائيًا لما يتم ربط حساب دفع حقيقي (Stripe ومفتاحه).', en: 'There are no invoices because no money has been charged. Invoices appear automatically once a real payment account (Stripe and its key) is connected.' },
  });
});

// Audit endpoint: real table counts and real query timings, admin only. This is what the audit report
// quotes instead of adjectives.
app.get('/api/admin/audit', async (c) => {
  const user = await requireAdmin(c);
  if (!user) return FORBIDDEN(c);
  const tables = ['users', 'sessions', 'projects', 'jobs', 'credit_ledger', 'plans', 'referrals', 'invoices', 'provider_configs', 'media', 'assets', 'characters'];
  const counts = [];
  for (const t of tables) {
    const start = Date.now();
    let n = null;
    let error = null;
    try {
      const row = await get(c.env, `SELECT count(*) AS n FROM ${t}`, []);
      n = Number(row.n);
    } catch (e) {
      error = e.message;
    }
    counts.push({ table: t, rows: n, ms: Date.now() - start, error });
  }
  const probes = [
    { name: 'health', method: 'GET', path: '/api/health' },
    { name: 'plans', method: 'GET', path: '/api/plans' },
    { name: 'usage', method: 'GET', path: '/api/usage' },
    { name: 'invoices', method: 'GET', path: '/api/invoices' },
    { name: 'referrals', method: 'GET', path: '/api/referrals' },
    { name: 'projects', method: 'GET', path: '/api/projects' },
    { name: 'templates', method: 'GET', path: '/api/templates' },
    { name: 'voices', method: 'GET', path: '/api/voices' },
    { name: 'formats', method: 'GET', path: '/api/formats' },
    { name: 'providers', method: 'GET', path: '/api/providers' },
  ];
  const self = new URL(c.req.url);
  const basePath = self.pathname.replace(/\/api\/.*$/, '');
  const origin = `${self.origin}${basePath}`;
  const timings = [];
  for (const p of probes) {
    const start = Date.now();
    let status = 0;
    try {
      const res = await fetch(`${origin}${p.path}`, { headers: { Cookie: c.req.header('Cookie') || '' } });
      status = res.status;
    } catch (e) {
      status = -1;
    }
    timings.push({ ...p, status, ms: Date.now() - start });
  }
  return json(c, { tables: counts, endpoints: timings, measuredAt: nowIso() });
});

app.get('/api/health', async (c) => {
  const row = await get(c.env, 'SELECT count(*) AS n FROM users', []).catch(() => null);
  return json(c, { status: 'ok', db: 'd1', users: row?.n ?? null, runtime: 'workers', time: nowIso() });
});

app.get('/api/providers/catalog', (c) => json(c, { catalog: publicCatalog() }));

// ---------------------------------------------------------------- job worker (poll driven)

async function finish(env, job, patch) {
  const fields = Object.keys(patch);
  const sets = fields.map((f) => `${f} = ?`).join(', ');
  await run(env, `UPDATE jobs SET ${sets}, updated_at = ? WHERE id = ?`, [...fields.map((f) => patch[f]), nowIso(), job.id]);
}

// Copy a provider-hosted clip into our media table and return our own URL. Returns null when the
// clip cannot be fetched or is too large, in which case the caller keeps the remote URL.
// The six clip states the product distinguishes. The request state and the file state are different
// things: a provider can succeed while the download fails, so nothing jumps straight to completed.
const CLIP_STATES = ['queued', 'generating', 'generation_failed', 'awaiting_download', 'verify_failed', 'completed'];

async function setClipState(env, job, state, extra = {}) {
  try {
    const project = await get(env, 'SELECT * FROM projects WHERE id = ?', [job.project_id]);
    if (!project) return;
    const scenes = JSON.parse(project.scenes || '[]');
    const idx = scenes.findIndex((s) => s.id === job.scene_id);
    if (idx === -1) return;
    const anim = scenes[idx].animation || {};
    scenes[idx] = {
      ...scenes[idx],
      animation: { ...anim, state, stateAt: nowIso(), ...extra },
      // The legacy status stays in step so the older views keep working.
      status: state === 'completed' ? 'ready' : state === 'generation_failed' || state === 'verify_failed' ? 'failed' : state === 'queued' ? 'queued' : 'animating',
    };
    await run(env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
  } catch (e) {
    console.error('[setClipState]', e.message);
  }
}

// Downloads the clip and checks it is a real, non-empty MP4 before anything marks the scene ready.
// Size alone is not enough: an error page also has bytes, so the MP4 box structure is checked too.
async function inspectClip(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'CinemaAIStudio/1.0' } });
    if (!res.ok) return { ok: false, reason: `download answered HTTP ${res.status}` };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length) return { ok: false, reason: 'the file is empty' };
    if (bytes.length < 2048) return { ok: false, reason: `the file is only ${bytes.length} bytes` };
    const head = String.fromCharCode(...bytes.slice(0, 64));
    if (!head.includes('ftyp')) return { ok: false, reason: 'the bytes are not an MP4 container' };
    const tail = String.fromCharCode(...bytes.slice(Math.max(0, bytes.length - 4096)));
    const hasMoov = head.includes('moov') || tail.includes('moov');
    if (!hasMoov) return { ok: false, reason: 'the MP4 has no moov atom, so it cannot play' };
    return { ok: true, bytes: bytes.length };
  } catch (e) {
    return { ok: false, reason: String(e.message || 'unreachable').slice(0, 120) };
  }
}

async function persistVideo(env, job, remoteUrl) {
  try {
    const res = await fetch(remoteUrl, { headers: { 'User-Agent': 'CinemaAIStudio/1.0' } });
    if (!res.ok) {
      console.error('[persistVideo] download', res.status);
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.length || bytes.length > 12000000) return null;
    const stored = await storeClipBytes(env, job.user_id, bytes, 'video/mp4');
    return { ...stored, sourceUrl: remoteUrl };
  } catch (e) {
    console.error('[persistVideo]', e.message);
    return null;
  }
}

async function attachVideo(env, job, url) {
  const project = await get(env, 'SELECT * FROM projects WHERE id = ?', [job.project_id]);
  if (!project) return;
  const scenes = JSON.parse(project.scenes || '[]');
  const idx = scenes.findIndex((s) => s.id === job.scene_id);
  if (idx === -1) return;
  scenes[idx] = { ...scenes[idx], videoUrl: url, videoProvider: job.provider, status: 'ready', generatedAt: nowIso() };
  await run(env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
}

// A scene must not sit on "queued" after its job died: the timeline would spin forever.
async function markSceneFailed(env, job) {
  const project = await get(env, 'SELECT * FROM projects WHERE id = ?', [job.project_id]);
  if (!project) return;
  const scenes = JSON.parse(project.scenes || '[]');
  const idx = scenes.findIndex((s) => s.id === job.scene_id);
  if (idx === -1) return;
  if (scenes[idx].status !== 'queued' && scenes[idx].status !== 'running') return;
  scenes[idx] = { ...scenes[idx], status: 'failed' };
  await run(env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
}

async function refund(env, job, reason) {
  if (!job.credits_cost) return;
  await run(env, 'UPDATE users SET credits = credits + ? WHERE id = ?', [job.credits_cost, job.user_id]);
  await run(env, 'INSERT INTO credit_ledger (id, user_id, delta, reason, job_id, created_at) VALUES (?,?,?,?,?,?)', [
    newId('led_'), job.user_id, job.credits_cost, reason, job.id, nowIso(),
  ]);
}

// How many times a busy provider is retried before the job parks itself. The queue can stay closed for
// hours; retrying past this only adds pressure without changing the answer.
const MAX_ATTEMPTS = 12;

// Every attempt is written on the scene, so the page can show when it last tried and what came back.
async function noteAttempt(env, job, entry) {
  try {
    const project = await get(env, 'SELECT * FROM projects WHERE id = ?', [job.project_id]);
    if (!project) return;
    const scenes = JSON.parse(project.scenes || '[]');
    const idx = scenes.findIndex((s) => s.id === job.scene_id);
    if (idx === -1) return;
    const anim = scenes[idx].animation || {};
    const attemptLog = [...(anim.attemptLog || []), entry].slice(-10);
    scenes[idx] = {
      ...scenes[idx],
      animation: { ...anim, status: entry.attempts > MAX_ATTEMPTS ? 'busy' : 'queued', attempts: entry.attempts, lastAttemptAt: entry.at, lastError: entry.message, attemptLog },
    };
    await run(env, 'UPDATE projects SET scenes = ?, updated_at = ? WHERE id = ?', [JSON.stringify(scenes), nowIso(), project.id]);
  } catch (e) {
    console.error('[noteAttempt]', e.message);
  }
}

async function tick(env) {
  try {
    // The quiet window: parked jobs get one fresh chance after midnight, once per night, so a film
    // resumes by itself without the user pressing anything - and without retrying all day.
    const cairoHour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date()));
    if (cairoHour < 6) {
      const today = new Date().toISOString().slice(0, 10);
      const parked = await all(env, "SELECT * FROM jobs WHERE status = 'waiting' AND type = 'video' ORDER BY updated_at ASC LIMIT 10", []).catch(() => []);
      for (const p of parked) {
        const req = JSON.parse(p.request || '{}');
        if (req.nightResumed === today) continue;
        await finish(env, p, {
          status: 'queued', progress: 1, error_code: null, error: null,
          request: JSON.stringify({ ...req, attempts: 0, retryAt: null, nightResumed: today }),
        });
      }
    }
    // One Agnes clip at a time: the free tier rejects a second concurrent submit with 429. The rest of
    // the queue waits in the database, so a long run can stop and pick up where it left off.
    const idsSql = ANIMATION_IDS.map((id) => `'${id}'`).join(',');
    const animRunning = await get(env, `SELECT count(*) AS n FROM jobs WHERE status = 'running' AND provider IN (${idsSql})`, []).catch(() => null);
    let agnesFree = Number((animRunning && animRunning.n) || 0) === 0;
    const queued = await all(env, "SELECT * FROM jobs WHERE status = 'queued' AND type = 'video' ORDER BY created_at ASC LIMIT 4", []);
    for (const job of queued) {
      let config = null;
      if (ANIMATION_IDS.includes(job.provider)) {
        if (!agnesFree) continue;
        const req0 = JSON.parse(job.request || '{}');
        if (req0.retryAt && Date.parse(req0.retryAt) > Date.now()) continue;
        const def = ANIMATION_PROVIDERS.find((p) => p.id === job.provider);
        const saved = await get(env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [job.user_id, job.provider]).catch(() => null);
        if (env[def.secret]) config = { apiKey: env[def.secret] };
        else if (saved) config = (await decryptJson(saved.config_enc, secret(env))) || {};
        if (!config || !(config.apiKey || config.token)) {
          // A job that never ran is never charged, whatever its provider costs.
          await refund(env, job, 'refund: no provider key');
          await markSceneFailed(env, job);
          await finish(env, job, { status: 'failed', error_code: 'NO_KEY', error: `${def.en} has no key on this server yet (${def.secret}).` });
          continue;
        }
        agnesFree = false;
      } else {
        const row = await get(env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [job.user_id, job.provider]);
        if (!row) {
          await refund(env, job, 'refund: provider removed');
          await markSceneFailed(env, job);
          await finish(env, job, { status: 'failed', error_code: 'PROVIDER_NOT_CONNECTED', error: 'The provider was disconnected before the job finished.' });
          continue;
        }
        config = (await decryptJson(row.config_enc, secret(env))) || {};
      }
      const entry = catalogEntry(job.provider);
      try {
        const submitted = await entry.adapter.submit(config, JSON.parse(job.request || '{}'));
        await finish(env, job, {
          status: 'running', progress: 8, provider_job_id: submitted.providerJobId,
          result: JSON.stringify({ meta: submitted.meta || {} }),
        });
        if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'generating', { progress: 8 });
      } catch (e) {
        if (e.code === 'PROVIDER_QUEUE_FULL' || e.code === 'PROVIDER_RATE_LIMITED') {
          // A busy provider is not a failure: it is a wait with a ceiling. Three quick tries, then
          // every 10-15 minutes, and after MAX_ATTEMPTS the job parks itself in `waiting` until the
          // user asks again or the next quiet window - it never retries forever.
          const req0 = JSON.parse(job.request || '{}');
          const attempts = (req0.attempts || 0) + 1;
          const base = Number((e.detail && e.detail.retryAfter) || 0);
          const wait = attempts <= 3 ? Math.max(base, 150) : 900;
          const log = [...(req0.attemptLog || []), { at: nowIso(), code: e.code, message: String(e.message || '').slice(0, 160) }].slice(-10);
          await noteAttempt(env, job, { at: nowIso(), code: e.code, message: String(e.message || '').slice(0, 160), attempts });
          if (attempts > MAX_ATTEMPTS) {
            await finish(env, job, {
              status: 'waiting', progress: 1, error_code: 'PROVIDER_BUSY',
              error: `The provider stayed busy for ${attempts - 1} tries. It will not retry on its own; ask again or wait for the quiet window.`,
              request: JSON.stringify({ ...req0, attempts, retryAt: null, attemptLog: log }),
            });
            continue;
          }
          await finish(env, job, {
            status: 'queued', progress: 1, error_code: e.code,
            error: `${e.message} Retrying in ${wait}s (attempt ${attempts} of ${MAX_ATTEMPTS}).`,
            request: JSON.stringify({ ...req0, retryAt: new Date(Date.now() + wait * 1000).toISOString(), attempts, attemptLog: log }),
          });
          continue;
        }
        await refund(env, job, 'refund: submit failed');
        await markSceneFailed(env, job);
        await finish(env, job, { status: 'failed', error_code: e.code || 'PROVIDER_SUBMIT_FAILED', error: e.message || 'The provider rejected the request.' });
      }
    }
    const active = await all(env, "SELECT * FROM jobs WHERE status = 'running' AND type = 'video' ORDER BY updated_at ASC LIMIT 3", []);
    for (const job of active) {
      const row = await get(env, 'SELECT * FROM provider_configs WHERE user_id = ? AND provider = ?', [job.user_id, job.provider]);
      if (!row) continue;
      const config = (await decryptJson(row.config_enc, secret(env))) || {};
      const entry = catalogEntry(job.provider);
      const meta = JSON.parse(job.result || '{}').meta || {};
      let polled;
      try {
        polled = await entry.adapter.poll(config, { providerJobId: job.provider_job_id, meta, progress: job.progress, request: JSON.parse(job.request || '{}') });
      } catch (e) {
        polled = { status: 'running', progress: job.progress };
      }
      if (polled.status === 'running') {
        await finish(env, job, { progress: Math.max(job.progress || 8, polled.progress || 10) });
        continue;
      }
      if (polled.status === 'failed') {
        if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'generation_failed', { error: polled.error || 'The provider failed this job.' });
        await refund(env, job, 'refund: generation failed');
        await markSceneFailed(env, job);
        await finish(env, job, { status: 'failed', error_code: polled.errorCode || 'PROVIDER_ERROR', error: polled.error || 'The provider failed the generation.' });
        continue;
      }
      // The Space's file links stop working once its session ends ("File not allowed"), so copy the
      // finished clip into our own storage before the scene points at it.
      // A provider saying "succeeded" is not proof of a playable file: the bytes are checked before the
      // scene is allowed to call itself ready. Anything that is not a readable MP4 is a failure.
      // The generation is done but the file is not ours yet: the scene says so explicitly.
      if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'awaiting_download', { progress: 96 });
      const check = await inspectClip(polled.videoUrl);
      if (!check.ok) {
        if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'verify_failed', { error: check.reason });
        await refund(env, job, 'refund: unusable clip');
        await markSceneFailed(env, job);
        await finish(env, job, { status: 'failed', error_code: 'CLIP_UNUSABLE', error: `The provider returned no usable video file: ${check.reason}.` });
        continue;
      }
      // The provider's own link is temporary: it is never what the scene points at. The clip only
      // becomes ours when its bytes are in our storage, and a failed copy is a failed clip.
      const stored = await persistVideo(env, job, polled.videoUrl);
      if (!stored) {
        const reason = 'the clip could not be copied into our own storage';
        if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'verify_failed', { error: reason });
        await refund(env, job, 'refund: clip not stored');
        await markSceneFailed(env, job);
        await finish(env, job, { status: 'failed', error_code: 'CLIP_STORE_FAILED', error: `The provider made a clip but ${reason}.` });
        continue;
      }
      await attachVideo(env, job, stored.url);
      if (ANIMATION_IDS.includes(job.provider)) await setClipState(env, job, 'completed', { progress: 100, bytes: check.bytes, storedUrl: stored.url, storedWhere: stored.where, stateNote: 'file stored and checked' });
      await run(env, 'INSERT INTO assets (id, user_id, project_id, scene_id, kind, path, url, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [
        newId('ast_'), job.user_id, job.project_id, job.scene_id, 'video', null, stored.url,
        JSON.stringify({ provider: job.provider, storedWhere: stored.where, mediaId: stored.mediaId, sourceUrl: polled.videoUrl }), nowIso(),
      ]);
      await finish(env, job, { status: 'succeeded', progress: 100, result: JSON.stringify({ videoUrl: stored.url, storedWhere: stored.where, sourceUrl: polled.videoUrl }) });
    }
  } catch (e) {
    console.error('[tick]', e.message);
  }
}

// ---------------------------------------------------------------- static + SPA

app.all('*', async (c) => {
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  const path = new URL(c.req.url).pathname;
  const asset = STATIC[path];
  if (asset) {
    const ext = path.slice(path.lastIndexOf('.'));
    return new Response(asset, {
      headers: { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': path.endsWith('.html') ? 'no-store' : 'public, max-age=300' },
    });
  }
  return new Response(STATIC['/index.html'], { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
});

export default {
  async fetch(request, env, ctx) {
    await ensureSchema(env);
    return app.fetch(request, env, ctx);
  },
};
