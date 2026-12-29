// End-to-end regression for the same defect, against a real deployment: a real clip is attached, a
// real save is sent, and the bytes are compared before and after. It creates a throwaway project and
// deletes it at the end.
//
// Run with:
//   TEST_EMAIL=... TEST_PASSWORD=... npm run test:live
// Optional: TEST_API_BASE (defaults to the deployed edge function).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { buildSceneSavePayload } from '../public/js/scene-payload.js';

const API = process.env.TEST_API_BASE || 'https://yphzkwtxsykkoremyhue.supabase.co/functions/v1/app';
const EMAIL = process.env.TEST_EMAIL || '';
const PASSWORD = process.env.TEST_PASSWORD || '';
const skip = !EMAIL || !PASSWORD ? 'set TEST_EMAIL and TEST_PASSWORD to run the live test' : false;

const md5 = (buf) => createHash('md5').update(buf).digest('hex');

async function signIn() {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `sign-in answered ${res.status}`);
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  assert.ok(cookie, 'sign-in returned no session cookie');
  return async (path, init = {}) => {
    const r = await fetch(`${API}${path}`, { ...init, headers: { 'Content-Type': 'application/json', cookie, ...(init.headers || {}) } });
    return r;
  };
}

function makeClip() {
  const dir = mkdtempSync(join(tmpdir(), 'cinema-clip-'));
  const file = join(dir, 'clip.mp4');
  execFileSync(ffmpegPath, ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=160x120:d=1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: 'ignore' });
  return readFileSync(file);
}

test('live: a duration change through the studio payload keeps the clip, byte for byte', { skip, timeout: 180000 }, async () => {
  const call = await signIn();
  const clip = makeClip();
  const clipMd5 = md5(clip);

  let projectId = null;
  try {
    const created = await (await call('/api/projects', { method: 'POST', body: JSON.stringify({ title: `regression scene save ${Date.now()}`, aspect: '16:9' }) })).json();
    projectId = created.project.id;

    // A scene with a real clip attached.
    const withScene = await (await call(`/api/projects/${projectId}`, {
      method: 'PUT', body: JSON.stringify({ scenes: [{ id: 'scn_reg_1', text: 'مشهد الانحدار', duration: 4 }] }),
    })).json();
    const sceneId = withScene.project.scenes[0].id;
    const attached = await (await call(`/api/projects/${projectId}/scenes/${sceneId}/attach`, {
      method: 'POST', body: JSON.stringify({ b64: clip.toString('base64'), duration: 4, engineId: 'external', sourceUrl: 'regression-test:clip.mp4' }),
    })).json();
    const clipUrl = attached.scene.videoUrl;
    assert.equal(attached.charged, 0, 'attaching a clip made outside the app must not spend credits');
    assert.equal(md5(Buffer.from(await (await fetch(clipUrl)).arrayBuffer())), clipMd5, 'the stored clip matches the file that went in');

    // The studio screen saves a duration change. It sends only the fields it edits.
    const project = (await (await call(`/api/projects/${projectId}`)).json()).project;
    const payload = buildSceneSavePayload(project);
    payload.scenes = payload.scenes.map((s) => ({ ...s, duration: 3 }));
    assert.equal('videoUrl' in payload.scenes[0], false, 'the studio payload carries no clip field');
    const saved = await (await call(`/api/projects/${projectId}`, { method: 'PUT', body: JSON.stringify(payload) })).json();
    const afterSave = saved.project.scenes.find((s) => s.id === sceneId);
    assert.equal(afterSave.duration, 3, 'the new duration was saved');
    assert.equal(afterSave.videoUrl, clipUrl, 'the clip is still linked');
    assert.equal(afterSave.status, 'ready', 'the scene is still ready');
    assert.equal(md5(Buffer.from(await (await fetch(`${afterSave.videoUrl}?nc=${Date.now()}`)).arrayBuffer())), clipMd5, 'the bytes after the save are identical');

    // And the old, stale copy - the payload that caused the defect - cannot take the clip away either.
    const stale = await (await call(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: JSON.stringify({ scenes: [{ id: sceneId, text: 'مشهد الانحدار', duration: 2, status: 'ready', videoUrl: null, videoAssetId: null, animation: null }] }),
    })).json();
    const afterStale = stale.project.scenes.find((s) => s.id === sceneId);
    assert.equal(afterStale.duration, 2);
    assert.equal(afterStale.videoUrl, clipUrl, 'a stale copy cannot unlink the clip');
    assert.equal(md5(Buffer.from(await (await fetch(`${afterStale.videoUrl}?nc=${Date.now()}`)).arrayBuffer())), clipMd5, 'the bytes are still identical');

    // A scene that says it is ready without a clip is saved as a draft.
    const fake = await (await call(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: JSON.stringify({ scenes: [{ id: sceneId, duration: 2, status: 'ready' }, { id: 'scn_reg_2', text: 'من غير كليب', duration: 4, status: 'ready' }] }),
    })).json();
    const noClip = fake.project.scenes.find((s) => s.id === 'scn_reg_2');
    assert.equal(noClip.videoUrl, null);
    assert.equal(noClip.status, 'draft', 'ready without a clip is downgraded to draft');

    // Adding a scene, then removing it, survives a fresh read of the project.
    const titleBefore = (await (await call(`/api/projects/${projectId}`)).json()).project.title;
    const withAdded = await (await call(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: JSON.stringify({ scenes: [{ id: sceneId, duration: 2, status: 'ready' }, { text: 'مشهد مضاف', duration: 4 }] }),
    })).json();
    const added = withAdded.project.scenes.find((s) => s.text === 'مشهد مضاف');
    assert.ok(added, 'the added scene is in the saved project');
    assert.ok(added.id, 'the added scene was given an id');
    const reread = (await (await call(`/api/projects/${projectId}`)).json()).project;
    assert.equal(reread.scenes.length, 2, 'the added scene is there after reloading the project');
    assert.equal(reread.scenes.find((s) => s.id === sceneId).videoUrl, clipUrl, 'the first scene kept its clip');

    const afterDelete = await (await call(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: JSON.stringify({ scenes: [{ id: sceneId, duration: 2, status: 'ready' }] }),
    })).json();
    const reloaded = (await (await call(`/api/projects/${projectId}`)).json()).project;
    assert.equal(reloaded.scenes.length, 1, 'the removed scene is gone after reloading');
    assert.equal(reloaded.scenes.find((s) => s.id === added.id), undefined, 'exactly the removed scene is gone');
    assert.equal(reloaded.scenes[0].id, sceneId, 'the other scene is still there');
    assert.equal(reloaded.scenes[0].videoUrl, clipUrl, 'the other scene still has its clip');
    assert.equal(reloaded.title, titleBefore, 'the project itself was not damaged');
    assert.equal(afterDelete.project.scenes.length, 1);
  } finally {
    if (projectId) await call(`/api/projects/${projectId}`, { method: 'DELETE' });
  }
});
