// Portable data layer: SQLite (local / single-container) or PostgreSQL (DATABASE_URL).
// SQL is written in a portable subset: ? placeholders, TEXT ids, TEXT timestamps, INTEGER numbers.
import fs from 'node:fs';
import path from 'node:path';

let driver = null;
let pgPool = null;

export async function initDb(dataDir = './storage') {
  const url = process.env.DATABASE_URL;
  const hasDiscrete = Boolean(process.env.PGHOST && process.env.PGUSER);
  if ((url && url.startsWith('postgres')) || hasDiscrete) {
    const pg = await import('pg');
    const ssl = process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false };
    const opts = { ssl, max: 3, connectionTimeoutMillis: 15000 };
    if (url && url.startsWith('postgres')) opts.connectionString = url;
    else {
      opts.host = process.env.PGHOST;
      opts.port = Number(process.env.PGPORT || 5432);
      opts.user = process.env.PGUSER;
      opts.password = process.env.PGPASSWORD;
      opts.database = process.env.PGDATABASE || 'postgres';
    }
    pgPool = new pg.default.Pool(opts);
    driver = 'pg';
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(dataDir, { recursive: true });
    const file = process.env.SQLITE_PATH || path.join(dataDir, 'cinema.db');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL;');
    globalThis.__sqlite = db;
    driver = 'sqlite';
  }
  const schema = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  for (const stmt of schema.split(/;\s*\n/).map((s) => s.trim()).filter(Boolean)) {
    await run(stmt);
  }
  return driver;
}

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function normalizeParams(params = []) {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

export async function all(sql, params = []) {
  const args = normalizeParams(params);
  if (driver === 'pg') {
    const r = await pgPool.query(toPg(sql), args);
    return r.rows;
  }
  return globalThis.__sqlite.prepare(sql).all(...args);
}

export async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0] || null;
}

export async function run(sql, params = []) {
  const args = normalizeParams(params);
  if (driver === 'pg') {
    const r = await pgPool.query(toPg(sql), args);
    return { changes: r.rowCount, rows: r.rows };
  }
  const info = globalThis.__sqlite.prepare(sql).run(...args);
  return { changes: Number(info.changes || 0) };
}

export function dbDriver() {
  return driver;
}

export async function closeDb() {
  if (pgPool) await pgPool.end();
}
