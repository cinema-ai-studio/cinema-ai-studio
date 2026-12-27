// Supabase Edge Function entry: serves the CINEMA AI STUDIO API and the SPA from one URL.
import postgres from 'npm:postgres@3.4.4';
import app from './app-edge.js';
import { ensureSchema } from './db.js';

let sql = null;
let env = null;

function buildEnv() {
  if (env) return env;
  const dbUrl = Deno.env.get('SUPABASE_DB_URL') || Deno.env.get('DATABASE_URL');
  if (!dbUrl) throw new Error('No database URL in the environment');
  sql = postgres(dbUrl, { prepare: false, ssl: 'require', max: 3, idle_timeout: 20 });
  env = {
    PG: sql,
    APP_SECRET: Deno.env.get('APP_SECRET') || 'cinema-ai-studio-edge-secret',
    PUBLIC_BASE_URL: Deno.env.get('PUBLIC_BASE_URL') || '',
    POLL_WINDOW_MS: '6000',
    CORS_ORIGIN: Deno.env.get('CORS_ORIGIN') || '',
    CROSS_SITE: Deno.env.get('CROSS_SITE') || '',
    AGNES_API_KEY: Deno.env.get('AGNES_API_KEY') || '',
    // Clips are stored as objects in our own Storage bucket; without these two the app falls back
    // to keeping the bytes in the media row, which is still ours but not what we prefer.
    SUPABASE_URL: Deno.env.get('SUPABASE_URL') || '',
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  };
  return env;
}

Deno.serve(async (request) => {
  const e = buildEnv();
  await ensureSchema(e);
  const url = new URL(request.url);
  // Supabase hands the function "/app/<path>"; the app expects "/<path>".
  if (url.pathname === '/app') url.pathname = '/';
  else if (url.pathname.startsWith('/app/')) url.pathname = url.pathname.slice(4);
  const inner = new Request(url.toString(), request);
  return app.fetch(inner, e, {});
});
