// Regenerate the Supabase Edge Function copy of the worker app (npm: imports, adjusted paths).
import fs from 'node:fs';

const src = fs.readFileSync('worker/app.js', 'utf8');
let out = src
  .replace("from 'hono';", "from 'npm:hono@4';")
  .replace("from 'hono/cookie';", "from 'npm:hono@4/cookie';")
  .replace("from '../server/providers.js'", "from '../../../server/providers.js'")
  .replace("from '../server/templates.js'", "from '../../../server/templates.js'")
  .replace("from '../server/subtitles.js'", "from '../../../server/subtitles.js'")
  .replace("from '../server/planner.js'", "from '../../../server/planner.js'")
  .replace("from '../server/formats.js'", "from '../../../server/formats.js'")
  .replace("from '../server/director.js'", "from '../../../server/director.js'");

fs.writeFileSync('supabase/functions/app/app-edge.js', out);
fs.copyFileSync('worker/db.js', 'supabase/functions/app/db.js');
fs.copyFileSync('worker/crypto.js', 'supabase/functions/app/crypto.js');
fs.copyFileSync('worker/static-assets.js', 'supabase/functions/app/static-assets.js');
console.log('edge bundle regenerated');
