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

// Cache busting: GitHub Pages sends max-age=600, so a deploy can look unapplied in a browser
// that already loaded the modules. Stamp every module specifier and the entry script.
const stamp = Date.now().toString(36);
function stampFile(file) {
  const code = fs.readFileSync(file, 'utf8').replace(
    /(from\s+['"])(\.{1,2}\/[^'"?]+\.js)(['"])/g,
    (m, a, spec, c) => `${a}${spec}?v=${stamp}${c}`,
  );
  fs.writeFileSync(file, code);
}
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (p.endsWith('.js') && !p.endsWith('config.js')) stampFile(p);
  }
}
walk(path.join(OUT, 'js'));
const indexPath = path.join(OUT, 'index.html');
fs.writeFileSync(
  indexPath,
  fs.readFileSync(indexPath, 'utf8')
    .replace('src="js/config.js"', `src="js/config.js?v=${stamp}"`)
    .replace('src="js/app.js"', `src="js/app.js?v=${stamp}"`),
);
console.log('docs built for', API, 'stamp', stamp);
