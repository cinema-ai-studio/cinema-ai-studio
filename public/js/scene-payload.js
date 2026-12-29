// What the studio screen is allowed to send when it saves a project. Only the fields this screen
// edits go out: the clip, the still and the voice are not ours to rewrite, so a local copy loaded
// before a clip arrived can never save over it. The server merges the rest from storage.

export const EDITABLE_SCENE_FIELDS = ['id', 'text', 'subtitle', 'prompt', 'duration', 'speaker', 'transition'];

export function buildSceneSavePayload(project, extra = {}) {
  const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
  return {
    title: project?.title,
    aspect: project?.aspect,
    scenes: scenes.map((s) => {
      const out = {};
      for (const field of EDITABLE_SCENE_FIELDS) out[field] = s?.[field];
      return out;
    }),
    settings: project?.settings,
    ...extra,
  };
}
