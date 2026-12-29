// The Supabase Edge Function is a copy of worker/app.js with Deno-friendly imports.
// Keep them identical by generating the copy here instead of editing both by hand.
import fs from 'node:fs';

const SRC = 'worker/app.js';
const OUT = 'supabase/functions/app/app-edge.js';

let code = fs.readFileSync(SRC, 'utf8');
code = code
  .replace("from 'hono'", "from 'npm:hono@4'")
  .replace("from 'hono/cookie'", "from 'npm:hono@4/cookie'")
  .replace(/from '\.\.\/server\//g, "from '../../../server/");
fs.writeFileSync(OUT, code);
console.log(`edge function synced from ${SRC}`);

// Local modules that app-edge.js imports must be copied beside it, or the edge bundle fails to resolve them.
for (const extra of ['totp.js', 'db.js', 'crypto.js', 'scene-merge.js']) {
  const from = `worker/${extra}`;
  const to = `supabase/functions/app/${extra}`;
  if (fs.existsSync(from)) fs.copyFileSync(from, to);
}
