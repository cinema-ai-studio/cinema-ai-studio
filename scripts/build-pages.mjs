// Build the GitHub Pages bundle: copy public/ to docs/ and point the SPA at the edge API.
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API_BASE || 'https://yphzkwtxsykkoremyhue.supabase.co/functions/v1/app';
const SRC = 'public';
const OUT = 'docs';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

function copyDir(from, to) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(dest, { recursive: true });
      copyDir(src, dest);
    } else {
      fs.copyFileSync(src, dest);
    }
  }
}

copyDir(SRC, OUT);
fs.writeFileSync(
  path.join(OUT, 'js', 'config.js'),
  `window.__API_BASE__ = ${JSON.stringify(API)};\n`
);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log('docs built for', API);
