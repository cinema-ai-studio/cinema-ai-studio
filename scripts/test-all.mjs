// Runs the regression suites and prints one line per test: name, PASS/FAIL/SKIP, and the reason when
// it did not pass. Any failing test makes the whole run fail.
//
//   npm test            unit tests (always), plus the live and browser suites when TEST_EMAIL and
//                       TEST_PASSWORD are set; those two are reported as SKIP otherwise
//   npm run test:live   only the suites that talk to a real deployment
//   npm run test:browser only the real-browser suite
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const SUITES = [
  { file: 'tests/scene-merge.test.js', name: 'scene save - unit', needsCreds: false },
  { file: 'tests/scene-save.live.test.js', name: 'scene save - live API', needsCreds: true },
  { file: 'tests/scene-preview.browser.test.js', name: 'scene save - real browser', needsCreds: true },
];

const mode = process.argv.includes('--live') ? 'live' : process.argv.includes('--browser') ? 'browser' : 'all';
const hasCreds = Boolean(process.env.TEST_EMAIL && process.env.TEST_PASSWORD);
const wanted = SUITES.filter((s) => {
  if (mode === 'live') return s.file.includes('.live.');
  if (mode === 'browser') return s.file.includes('.browser.');
  return true;
});

const results = [];
function parseTap(suiteName, out) {
  const lines = String(out || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(not ok|ok)\s+\d+\s+-\s+(.*)$/);
    if (!m) continue;
    const passed = m[1] === 'ok';
    const [rawName, directive] = m[2].split(' # ');
    const name = rawName.trim();
    let reason = '';
    if (directive && /SKIP/i.test(directive)) {
      results.push({ suite: suiteName, name, passed: true, skipped: true, reason: `skipped (${directive.replace(/^SKIP\s*/i, '')})` });
      continue;
    }
    if (!passed) {
      const block = lines.slice(i, i + 18).join('\n');
      const err = block.match(/error:\s*'([^']*)'/s) || block.match(/error:\s*\|-?\n\s*(.+)/);
      const detail = block.match(/(?:actual|expected|message):\s*(.+)/);
      reason = err ? String(err[1]).split('\n')[0].trim() : 'failed';
      if (detail) reason = `${reason} (${detail[1].trim()})`;
    } else {
      const block = lines.slice(i, i + 10).join('\n');
      if (/#\s*SKIP|skip:\s*['"]/.test(block)) reason = 'skipped (no credentials)';
    }
    results.push({ suite: suiteName, name, passed, skipped: /SKIP|skipped/.test(reason), reason });
  }
}

for (const suite of wanted) {
  if (!existsSync(suite.file)) {
    results.push({ suite: suite.name, name: suite.file, passed: false, reason: 'test file is missing' });
    continue;
  }
  if (suite.needsCreds && !hasCreds && mode !== 'all') {
    results.push({ suite: suite.name, name: 'suite', passed: true, skipped: true, reason: 'skipped (no credentials)' });
    continue;
  }
  const run = spawnSync(process.execPath, ['--test', suite.file], { encoding: 'utf8', env: process.env, timeout: 300000 });
  parseTap(suite.name, `${run.stdout || ''}\n${run.stderr || ''}`);
  if (!results.some((r) => r.suite === suite.name)) {
    results.push({ suite: suite.name, name: suite.file, passed: false, reason: (run.stderr || 'the runner produced no result').split('\n').slice(0, 2).join(' ') });
  }
}

const pad = (s, n) => (s.length > n ? s : s.padEnd(n));
console.log(`\n${pad('TEST', 58)} ${pad('RESULT', 7)} REASON`);
console.log('-'.repeat(128));
for (const r of results) {
  const state = r.skipped ? 'SKIP' : r.passed ? 'PASS' : 'FAIL';
  console.log(`${pad(r.name, 76)} ${pad(state, 7)} ${r.reason || ''}`);
}
const failed = results.filter((r) => !r.passed && !r.skipped).length;
const skipped = results.filter((r) => r.skipped).length;
const passed = results.filter((r) => r.passed && !r.skipped).length;
console.log('-'.repeat(128));
console.log(`${passed} passed · ${failed} failed · ${skipped} skipped`);
if (failed) {
  console.log('\nThe change is NOT accepted: a failing test means the scene save is broken.');
  process.exit(1);
}
console.log(skipped ? `\nEvery test that ran passed. ${skipped} test(s) were skipped, not passed.` : '\nEvery test passed.');
