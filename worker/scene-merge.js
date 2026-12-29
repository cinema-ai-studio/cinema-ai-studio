// What a scene looks like after a save. One place decides it, so the route, the studio screen and the
// regression tests cannot drift apart.
//
// A field edit is not a delete. A client that loaded the project before a clip or a still arrived
// still carries the older copy, and saving that copy used to wipe the file reference and leave the
// scene looking finished while it pointed at nothing. Media is therefore never taken from an absent
// value: only an explicit clear flag removes it. Text fields still follow the user's input.

export const MEDIA_FIELDS = [
  'videoUrl', 'videoAssetId', 'videoProvider', 'generatedAt', 'animation',
  'voiceUrl', 'voiceAssetId', 'voiceDurationMs',
  'imageUrl', 'imageAssetId',
  'characterId', 'characterRefUrl', 'filmRefUrl',
];

export const CLEAR_FLAGS = { videoUrl: 'clearVideo', imageUrl: 'clearImage', voiceUrl: 'clearVoice' };

function keepMedia(incoming, stored) {
  return incoming === undefined || incoming === null || incoming === '' ? (stored ?? null) : incoming;
}

function keepText(incoming, stored) {
  return incoming === undefined ? (stored ?? null) : incoming;
}

export function mergeSceneSave(prevScenes, incomingScenes, makeId) {
  const prev = Array.isArray(prevScenes) ? prevScenes : [];
  if (!Array.isArray(incomingScenes)) return prev;
  const prevById = new Map(prev.map((s) => [s.id, s]));
  return incomingScenes.map((s, i) => {
    const stored = s && s.id ? prevById.get(s.id) : null;
    const clearVideo = Boolean(s && s.clearVideo);
    const clearImage = Boolean(s && s.clearImage);
    const clearVoice = Boolean(s && s.clearVoice);
    const merged = {
      id: (s && s.id) || makeId(), order: i,
      text: String((s && s.text) || '').slice(0, 4000),
      subtitle: String((s && (s.subtitle ?? s.text)) || '').slice(0, 4000),
      prompt: String((s && s.prompt) || '').slice(0, 4000),
      duration: Math.min(30, Math.max(1, Number(s && s.duration) || 4)),
      speaker: String((s && s.speaker) || '').slice(0, 40),
      transition: (s && s.transition) || stored?.transition || 'cut',
      status: (s && s.status) || stored?.status || 'draft',
      videoUrl: clearVideo ? null : keepMedia(s?.videoUrl, stored?.videoUrl),
      videoAssetId: clearVideo ? null : keepMedia(s?.videoAssetId, stored?.videoAssetId),
      videoProvider: clearVideo ? null : keepMedia(s?.videoProvider, stored?.videoProvider),
      generatedAt: clearVideo ? null : keepMedia(s?.generatedAt, stored?.generatedAt),
      animation: clearVideo ? null : keepMedia(s?.animation, stored?.animation),
      voiceUrl: clearVoice ? null : keepMedia(s?.voiceUrl, stored?.voiceUrl),
      voiceAssetId: clearVoice ? null : keepMedia(s?.voiceAssetId, stored?.voiceAssetId),
      voiceDurationMs: clearVoice ? null : keepMedia(s?.voiceDurationMs, stored?.voiceDurationMs),
      imageUrl: clearImage ? null : keepMedia(s?.imageUrl, stored?.imageUrl),
      imageAssetId: clearImage ? null : keepMedia(s?.imageAssetId, stored?.imageAssetId),
      characterId: keepMedia(s?.characterId, stored?.characterId),
      characterRefUrl: keepMedia(s?.characterRefUrl, stored?.characterRefUrl),
      filmRefUrl: keepMedia(s?.filmRefUrl, stored?.filmRefUrl),
      motionPrompt: keepText(s?.motionPrompt, stored?.motionPrompt),
      camera: keepText(s?.camera, stored?.camera),
      mode: keepText(s?.mode, stored?.mode),
    };
    // Nothing without a clip is finished: a scene that lost its file cannot keep saying "ready".
    if (!merged.videoUrl && merged.status === 'ready') merged.status = 'draft';
    return merged;
  });
}
