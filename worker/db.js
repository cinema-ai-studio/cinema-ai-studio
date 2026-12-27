// D1 data layer with the same shape as server/db.js (all / get / run).
function toPg(text) {
  let i = 0;
  return String(text).replace(/\?/g, () => `$${++i}`);
}

export async function all(env, sql, params = []) {
  if (env.PG) {
    const rows = await env.PG.unsafe(toPg(sql), params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)));
    return rows.map((r) => ({ ...r }));
  }
  const stmt = env.DB.prepare(sql).bind(...params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)));
  const res = await stmt.all();
  return res.results || [];
}

export async function get(env, sql, params = []) {
  const rows = await all(env, sql, params);
  return rows[0] || null;
}

export async function run(env, sql, params = []) {
  if (env.PG) {
    const rows = await env.PG.unsafe(toPg(sql), params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)));
    return { changes: Array.isArray(rows) ? rows.count || rows.length || 0 : 0 };
  }
  const stmt = env.DB.prepare(sql).bind(...params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)));
  const res = await stmt.run();
  return { changes: res.meta?.changes ?? 0 };
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', locale TEXT NOT NULL DEFAULT 'ar', plan TEXT NOT NULL DEFAULT 'free', credits INTEGER NOT NULL DEFAULT 60, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS provider_configs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, provider TEXT NOT NULL, config_enc TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unverified', last_checked_at TEXT, last_error TEXT, created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_unique ON provider_configs(user_id, provider)`,
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, aspect TEXT NOT NULL DEFAULT '16:9', template TEXT, locale TEXT NOT NULL DEFAULT 'ar', scenes TEXT NOT NULL DEFAULT '[]', settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT, scene_id TEXT, kind TEXT NOT NULL, path TEXT, url TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT, scene_id TEXT, type TEXT NOT NULL, provider TEXT, status TEXT NOT NULL DEFAULT 'queued', progress INTEGER NOT NULL DEFAULT 0, request TEXT NOT NULL DEFAULT '{}', result TEXT NOT NULL DEFAULT '{}', error TEXT, error_code TEXT, credits_cost INTEGER NOT NULL DEFAULT 0, provider_job_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS credit_ledger (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, job_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS referrals (id TEXT PRIMARY KEY, referrer_id TEXT NOT NULL, referred_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'joined', reward_referrer INTEGER NOT NULL DEFAULT 0, reward_referred INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, rewarded_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, plan_id TEXT NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'usd', status TEXT NOT NULL, provider TEXT, provider_ref TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, name_ar TEXT NOT NULL, name_en TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, credits INTEGER NOT NULL DEFAULT 0, max_resolution TEXT NOT NULL DEFAULT '720p', watermark INTEGER NOT NULL DEFAULT 0, concurrency INTEGER NOT NULL DEFAULT 1, features_ar TEXT NOT NULL DEFAULT '[]', features_en TEXT NOT NULL DEFAULT '[]', sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS characters (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}', ref_url TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, b64 TEXT NOT NULL, created_at TEXT NOT NULL)`,
  // Clips are stored as objects in the Supabase Storage bucket `clips`; the row keeps the object
  // path. Rows written before that change (and rows written while the bucket was unreachable)
  // still carry the bytes themselves in b64.
  `ALTER TABLE media ADD COLUMN storage_path TEXT`,
];

let schemaReady = null;

export async function ensureSchema(env) {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    for (const stmt of SCHEMA) {
      try {
        if (env.PG) await env.PG.unsafe(stmt);
        else await env.DB.prepare(stmt).run();
      } catch (err) {
        console.error('[schema]', err.message);
      }
    }
    return true;
  })();
  return schemaReady;
}
