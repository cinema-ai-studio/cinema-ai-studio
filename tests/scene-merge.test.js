// Regression tests for the defect fixed in 795d721: editing a scene field must never erase its clip.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSceneSave, MEDIA_FIELDS } from '../worker/scene-merge.js';

const CLIP = 'https://example.test/media/med_clip_1';
const STILL = 'https://example.test/media/med_still_1';
const storedScene = () => ({
  id: 'scn_1', order: 0, text: 'المشهد الأول', subtitle: 'المشهد الأول', prompt: 'وصف', duration: 4,
  speaker: '', transition: 'cut', status: 'ready',
  videoUrl: CLIP, videoAssetId: 'med_clip_1', videoProvider: 'flow', generatedAt: '2026-12-28T14:57:12.980Z',
  animation: { state: 'completed', bytes: 1064283, verifiedBytes: 1064283 },
  imageUrl: STILL, imageAssetId: 'med_still_1',
  voiceUrl: 'https://example.test/media/med_voice_1', voiceAssetId: 'med_voice_1', voiceDurationMs: 4000,
  characterId: 'chr_1', characterRefUrl: STILL, filmRefUrl: STILL,
  motionPrompt: 'very slow push-in', camera: 'push_in',
});

// The exact payload the studio used to send: a copy loaded before the clip arrived, with the duration
// changed by the user.
const staleCopy = (duration) => ({
  id: 'scn_1', text: 'المشهد الأول', subtitle: 'المشهد الأول', prompt: 'وصف', duration,
  speaker: '', transition: 'cut', status: 'ready',
  videoUrl: null, videoAssetId: null, voiceUrl: null, voiceDurationMs: null,
  imageUrl: null, imageAssetId: null, characterId: null, characterRefUrl: null, filmRefUrl: null,
  motionPrompt: null, camera: null, animation: null,
});

test('test 1: a duration change sent with a stale copy keeps the clip, its asset and its bytes', () => {
  const before = storedScene();
  const [after] = mergeSceneSave([before], [staleCopy(3)], () => 'scn_new');

  assert.equal(after.duration, 3, 'the edited duration is saved');
  assert.equal(after.videoUrl, CLIP, 'the clip stays linked');
  assert.equal(after.videoAssetId, 'med_clip_1', 'the clip asset stays');
  assert.equal(after.videoProvider, 'flow');
  assert.equal(after.generatedAt, before.generatedAt);
  assert.equal(after.animation.bytes, 1064283, 'the stored byte count is untouched');
  assert.equal(after.animation.verifiedBytes, 1064283);
  assert.equal(after.imageUrl, STILL, 'the still stays linked');
  assert.equal(after.voiceUrl, before.voiceUrl, 'the voice stays linked');
  assert.equal(after.characterId, 'chr_1', 'the character stays attached');
  assert.equal(after.filmRefUrl, STILL);
  assert.equal(after.status, 'ready', 'a scene that still has its clip can stay ready');
});

test('test 1b: every media field survives an absent value in the incoming copy', () => {
  const before = storedScene();
  const [after] = mergeSceneSave([before], [{ id: 'scn_1', text: 'x', duration: 4 }], () => 'scn_new');
  for (const field of MEDIA_FIELDS) {
    assert.deepEqual(after[field], before[field], `${field} must come back from storage`);
  }
});

test('test 2: the studio payload never carries media, so the client cannot overwrite a clip', () => {
  // Same guarantee as the browser test: what the screen sends cannot name a clip at all.
  return import('../public/js/scene-payload.js').then(({ buildSceneSavePayload, EDITABLE_SCENE_FIELDS }) => {
    const payload = buildSceneSavePayload({ title: 'p', aspect: '16:9', settings: {}, scenes: [storedScene()] });
    assert.deepEqual(Object.keys(payload.scenes[0]).sort(), [...EDITABLE_SCENE_FIELDS].sort());
    for (const field of MEDIA_FIELDS) {
      assert.equal(field in payload.scenes[0], false, `${field} must not be sent by the studio`);
    }
  });
});

test('test 3: a scene without a clip cannot be "ready"', () => {
  const [after] = mergeSceneSave([], [{ id: 'scn_9', text: 'فاضي', duration: 4, status: 'ready' }], () => 'scn_new');
  assert.equal(after.videoUrl, null);
  assert.equal(after.status, 'draft', 'ready without a clip is downgraded to draft');

  const [kept] = mergeSceneSave([storedScene()], [{ id: 'scn_1', status: 'ready' }], () => 'scn_new');
  assert.equal(kept.status, 'ready', 'ready with a clip is left alone');
});

test('test 3b: a clip can still be removed on purpose', () => {
  const [after] = mergeSceneSave([storedScene()], [{ id: 'scn_1', clearVideo: true, status: 'ready' }], () => 'scn_new');
  assert.equal(after.videoUrl, null);
  assert.equal(after.videoAssetId, null);
  assert.equal(after.animation, null);
  assert.equal(after.status, 'draft', 'a scene that just lost its clip is not ready');
});

test('test 4: text edits are still the user\'s to make', () => {
  const [after] = mergeSceneSave([storedScene()], [{ id: 'scn_1', text: 'نص جديد', prompt: 'وصف جديد', duration: 5, motionPrompt: 'tilt up' }], () => 'scn_new');
  assert.equal(after.text, 'نص جديد');
  assert.equal(after.prompt, 'وصف جديد');
  assert.equal(after.motionPrompt, 'tilt up');
  assert.equal(after.videoUrl, CLIP);
});

test('test 5: adding a scene keeps it in the list, with an id and an order', () => {
  const existing = storedScene();
  const added = mergeSceneSave([existing], [existing, { text: 'مشهد جديد', duration: 4 }], () => 'scn_added');
  assert.equal(added.length, 2, 'the new scene is in the list');
  assert.equal(added[1].id, 'scn_added', 'it was given an id');
  assert.equal(added[1].order, 1, 'it was given its place in the order');
  assert.equal(added[1].text, 'مشهد جديد');
  assert.equal(added[0].videoUrl, CLIP, 'the scene that was already there keeps its clip');
});

test('test 6: removing a scene drops only that scene and leaves the rest untouched', () => {
  const keep = storedScene();
  const drop = { ...storedScene(), id: 'scn_2', videoUrl: 'https://example.test/media/med_clip_2', videoAssetId: 'med_clip_2' };
  const before = JSON.parse(JSON.stringify([keep, drop]));
  const after = mergeSceneSave([keep, drop], [{ id: keep.id, text: keep.text, duration: 4 }], () => 'scn_new');
  assert.equal(after.length, 1, 'the removed scene is gone');
  assert.equal(after[0].id, keep.id);
  assert.equal(after[0].videoUrl, CLIP, 'the kept scene still has its clip');
  assert.deepEqual([keep, drop], before, 'the stored list itself was not mutated');
});

test('test 7: the duration is clamped to 1-30 and defaults to 4', () => {
  const cases = [[undefined, 4], [0, 4], ['abc', 4], [0.2, 1], [-5, 1], [1, 1], [30, 30], [45, 30], ['12', 12]];
  for (const [input, expected] of cases) {
    const [scene] = mergeSceneSave([], [{ id: 'scn_d', text: 'x', duration: input }], () => 'scn_new');
    assert.equal(scene.duration, expected, `duration ${JSON.stringify(input)} should become ${expected}`);
  }
});

test('test 8: a very long text is cut to 4000 characters and nothing else is damaged', () => {
  const long = 'ا'.repeat(5000);
  const [scene] = mergeSceneSave([storedScene()], [{ id: 'scn_1', text: long, prompt: 'وصف سليم', duration: 4 }], () => 'scn_new');
  assert.equal(scene.text.length, 4000, 'the text is cut at 4000 characters');
  assert.equal(scene.text, long.slice(0, 4000), 'what is kept is the start of the text, unchanged');
  assert.equal(scene.prompt, 'وصف سليم', 'the prompt is untouched');
  assert.equal(scene.videoUrl, CLIP, 'the clip is untouched');
  assert.equal(scene.characterId, 'chr_1', 'the character is untouched');
});
