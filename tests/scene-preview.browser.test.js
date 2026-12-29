// Regression test 2, in a real browser: change the scene duration in the studio UI, and the clip must
// still be linked, still playing in the preview, and still the same bytes.
//
// Run with:
//   TEST_EMAIL=... TEST_PASSWORD=... npm run test:browser
// Needs Playwright's Chromium (`npx playwright install chromium`). The site and API can be pointed
// elsewhere with TEST_SITE / TEST_API_BASE. It creates a throwaway project and deletes it at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const API = process.env.TEST_API_BASE || 'https://yphzkwtxsykkoremyhue.supabase.co/functions/v1/app';
const SITE = process.env.TEST_SITE || 'https://cinema-ai-studio.github.io/cinema-ai-studio/index.html';
const EMAIL = process.env.TEST_EMAIL || '';
const PASSWORD = process.env.TEST_PASSWORD || '';
const skip = !EMAIL || !PASSWORD ? 'set TEST_EMAIL and TEST_PASSWORD to run the browser test' : false;

const md5 = (buf) => createHash('md5').update(buf).digest('hex');

function makeClip() {
  const dir = mkdtempSync(join(tmpdir(), 'cinema-clip-'));
  const file = join(dir, 'clip.mp4');
  execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=160x120:d=1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: 'ignore' });
  return readFileSync(file);
}

async function signInCookie() {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `sign-in answered ${res.status}`);
  const raw = res.headers.getSetCookie?.() || [];
  assert.ok(raw.length, 'sign-in returned no cookie');
  const parts = raw[0].split(';').map((p) => p.trim());
  const [name, ...rest] = parts[0].split('=');
  const value = rest.join('=');
  const attr = (key) => parts.find((p) => p.toLowerCase().startsWith(`${key}=`))?.split('=')[1];
  return {
    name, value, domain: attr('domain') || new URL(API).hostname, path: attr('path') || '/',
    secure: !parts.some((p) => p.toLowerCase() === 'secure') ? true : true,
    httpOnly: parts.some((p) => p.toLowerCase() === 'httponly'),
    sameSite: (attr('samesite') || 'None'),
  };
}

test('browser: changing the duration in the studio keeps the clip playing, byte for byte', { skip, timeout: 240000 }, async () => {
  const { chromium } = await import('playwright');
  const cookie = await signInCookie();
  const clip = makeClip();
  const clipMd5 = md5(clip);
  const api = async (path, init = {}) => {
    const r = await fetch(`${API}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', cookie: `${cookie.name}=${cookie.value}`, ...(init.headers || {}) },
    });
    return r.json();
  };

  let projectId = null;
  const browser = await chromium.launch();
  try {
    const created = await api('/api/projects', { method: 'POST', body: JSON.stringify({ title: `browser regression ${Date.now()}`, aspect: '16:9' }) });
    projectId = created.project.id;
    const withScene = await api(`/api/projects/${projectId}`, { method: 'PUT', body: JSON.stringify({ scenes: [{ id: 'scn_browser_1', text: 'مشهد المتصفح', duration: 4 }] }) });
    const sceneId = withScene.project.scenes[0].id;
    const attached = await api(`/api/projects/${projectId}/scenes/${sceneId}/attach`, {
      method: 'POST', body: JSON.stringify({ b64: clip.toString('base64'), duration: 4, engineId: 'external', sourceUrl: 'browser-test:clip.mp4' }),
    });
    const clipUrl = attached.scene.videoUrl;

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{
      name: cookie.name, value: cookie.value, url: new URL(API).origin,
      httpOnly: cookie.httpOnly, secure: true, sameSite: cookie.sameSite,
    }]);
    const page = await context.newPage();
    await page.goto(`${SITE}?cb=browser${Date.now()}#/studio/${projectId}`, { waitUntil: 'load' });
    await page.waitForSelector('#duration-input', { timeout: 60000 });
    await page.waitForSelector('video', { timeout: 60000 });

    const before = await page.evaluate(() => {
      const v = document.querySelector('video');
      return { dur: document.querySelector('#duration-input').value, src: v?.currentSrc || v?.src || '', canPlay: v ? v.readyState : -1 };
    });
    assert.match(before.src, new RegExp(clipUrl.split('/media/')[1]), 'the preview shows our clip');
    assert.equal(before.dur, '4');
    assert.ok(before.canPlay > 0, 'the clip is decodable in the preview');

    // A real edit through the real input.
    await page.fill('#duration-input', '3');
    await page.dispatchEvent('#duration-input', 'change');
    await page.waitForTimeout(3000);

    const after = await page.evaluate(() => {
      const v = document.querySelector('video');
      return { dur: document.querySelector('#duration-input').value, src: v?.currentSrc || v?.src || '', ready: v ? v.readyState : -1 };
    });
    assert.equal(after.dur, '3', 'the edited duration is on screen');
    assert.match(after.src, new RegExp(clipUrl.split('/media/')[1]), 'the preview still shows the same clip');
    assert.ok(after.ready > 0, 'the clip is still decodable after the save');

    const stored = await api(`/api/projects/${projectId}`);
    const scene = stored.project.scenes.find((s) => s.id === sceneId);
    assert.equal(scene.duration, 3, 'the server saved the new duration');
    assert.equal(scene.videoUrl, clipUrl, 'the server kept the clip linked');
    assert.equal(scene.status, 'ready');
    const bytes = Buffer.from(await (await fetch(`${scene.videoUrl}?nc=${Date.now()}`)).arrayBuffer());
    assert.equal(md5(bytes), clipMd5, 'the bytes after the UI edit are identical');
  } finally {
    await browser.close();
    if (projectId) await api(`/api/projects/${projectId}`, { method: 'DELETE' });
  }
});
