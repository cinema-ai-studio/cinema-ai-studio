// A rule-based director that always works, with one optional language-model pass on top.
// The rules produce structure (beats, shot vocabulary, pacing, prompt detail) and the model, when
// it answers, rewrites the beats. The rule plan is never thrown away: any scene the model skips
// keeps its rule beat and prompt.

export const MODES = [
  {
    id: 'beginner',
    name: { ar: 'مبتدئ', en: 'Beginner' },
    blurb: { ar: 'خطة قصيرة، لقطات واضحة، ووصف بسيط.', en: 'A short plan, clear shots, simple descriptions.' },
    shots: ['wide shot', 'medium shot', 'close-up', 'detail shot', 'closing wide'],
    vocabulary: 'simple, one subject per shot',
    detail: 1,
    sceneCount: 5,
    seconds: 5,
    beats: ['hook', 'context', 'main', 'payoff', 'close'],
  },
  {
    id: 'professional',
    name: { ar: 'احترافي', en: 'Professional' },
    blurb: { ar: 'لقطات متنوعة، إضاءة محددة، ووصف أطول.', en: 'Varied shots, named lighting, longer descriptions.' },
    shots: ['establishing wide', 'over-the-shoulder medium', 'close-up on hands', 'low-angle medium', 'tracking medium', 'cutaway detail', 'two-shot', 'closing wide'],
    vocabulary: 'clear subject and action, named light direction',
    detail: 2,
    sceneCount: 8,
    seconds: 5,
    beats: ['hook', 'setup', 'turn', 'detail', 'proof', 'emotion', 'payoff', 'close'],
  },
  {
    id: 'hollywood',
    name: { ar: 'هوليوود', en: 'Hollywood' },
    blurb: { ar: 'لقطات سينمائية بالعدسة والحركة، وإضاءة ومزاج لكل مشهد.', en: 'Cinematic lenses and movement, with lighting and mood per shot.' },
    shots: ['anamorphic establishing wide', 'slow push-in medium', 'tight close-up, 85mm', 'overhead insert', 'low-angle hero shot', 'handheld follow', 'dutch-angle reaction', 'profile two-shot', 'crane reveal', 'macro detail', 'silhouette wide', 'final crane out'],
    vocabulary: 'lens, camera movement, light source, mood, and what the character feels',
    detail: 3,
    sceneCount: 12,
    seconds: 5,
    beats: ['cold open', 'world', 'character', 'want', 'obstacle', 'turn', 'cost', 'decision', 'climax', 'aftermath', 'image', 'close'],
  },
];

const LIGHT = ['soft morning light', 'golden hour backlight', 'overcast diffusion', 'hard side light', 'practical lamps at night', 'window light with falloff'];
const MOVE = ['static', 'slow push in', 'slow pull out', 'pan left', 'handheld follow', 'crane up'];

export function getMode(id) {
  return MODES.find((m) => m.id === id) || MODES[1];
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministic plan. Same idea and mode always give the same film, so a retry never surprises her.
export function rulePlan(idea, modeId) {
  const mode = getMode(modeId);
  const seed = hash(`${idea}|${mode.id}`);
  const scenes = [];
  for (let i = 0; i < mode.sceneCount; i += 1) {
    const shot = mode.shots[i % mode.shots.length];
    const light = LIGHT[(seed + i) % LIGHT.length];
    const move = MOVE[(seed + i * 3) % MOVE.length];
    const beat = mode.beats[i % mode.beats.length];
    const parts = [shot, `of ${idea}`, light];
    if (mode.detail >= 2) parts.push(`camera ${move}`, mode.vocabulary);
    if (mode.detail >= 3) parts.push('cinematic composition, shallow depth of field, film grain', 'character emotion clear in the frame');
    scenes.push({
      index: i,
      beat,
      shot,
      lighting: light,
      movement: move,
      seconds: mode.seconds,
      narration: '',
      prompt: parts.join(', '),
    });
  }
  return { title: String(idea).slice(0, 90), mode: mode.id, source: 'rules', scenes };
}

// One model call, capped and time-boxed. Returns null on any failure so the caller keeps the rules.
export async function screenplayPass(idea, modeId, timeoutMs = 25000) {
  const mode = getMode(modeId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const system = 'You are a film director. Answer with JSON only, no prose.';
  const user = [
    `Idea: ${idea}.`,
    `Plan exactly ${mode.sceneCount} shots in the ${mode.id} register.`,
    'JSON shape: {"title":"...","scenes":[{"beat":"...","shot":"...","lighting":"...","movement":"...","prompt":"an English image prompt for one still frame"}]}',
  ].join(' ');
  try {
    const res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'openai', messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: 1400 }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = await res.json();
    const content = body?.choices?.[0]?.message?.content;
    if (!content) return null;
    const match = String(content).match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!parsed || !Array.isArray(parsed.scenes) || !parsed.scenes.length) return null;
    return parsed;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

// Merge the model's scenes over the rule plan. Rule scenes stay as the floor: a scene the model
// skipped still has a beat, a shot and a prompt.
export function mergePlans(rule, model) {
  if (!model) return rule;
  const scenes = rule.scenes.map((base, i) => {
    const m = model.scenes[i];
    if (!m) return base;
    return {
      ...base,
      beat: String(m.beat || base.beat).slice(0, 40),
      shot: String(m.shot || base.shot).slice(0, 80),
      lighting: String(m.lighting || base.lighting).slice(0, 80),
      movement: String(m.movement || base.movement).slice(0, 60),
      prompt: String(m.prompt || base.prompt).slice(0, 900),
    };
  });
  return { ...rule, title: String(model.title || rule.title).slice(0, 90), source: 'model', scenes };
}
