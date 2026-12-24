// Cinematic planning layer: style, camera, grading, quality, transitions, speeds, scene planning.
// Everything here is deterministic and local. No model is called to "plan" a film: the script is
// split into shots by rules, and every prompt is composed from the user's own controls plus the
// style/camera vocabulary below. Nothing here claims a provider can do more than it can; the
// capability report is written from what the connected provider actually accepts.

export const STYLES = [
  {
    id: 'cinematic',
    name: { ar: 'سينمائي', en: 'Cinematic' },
    prompt: 'cinematic film still, anamorphic lens, shallow depth of field, dramatic practical lighting, volumetric haze, film grain, 35mm',
    negative: 'flat lighting, video look, oversaturated, cartoon',
    grade: 'cinematic',
  },
  {
    id: 'youtube',
    name: { ar: 'يوتيوب', en: 'YouTube' },
    prompt: 'bright creator-style footage, clean key light, saturated but natural color, sharp focus, friendly framing, 4k detail',
    negative: 'muddy shadows, dull color, film grain, vignette',
    grade: 'vivid',
  },
  {
    id: 'tiktok',
    name: { ar: 'تيك توك وريلز', en: 'TikTok / Reels' },
    prompt: 'punchy vertical social footage, ring-light key, crisp edges, bold contrast, close framing on the subject, high energy',
    negative: 'flat lighting, wide empty frame, muted color, slow',
    grade: 'warm',
  },
  {
    id: 'historical',
    name: { ar: 'حكي تاريخي', en: 'Historical storytelling' },
    prompt: 'period drama still, warm oil-lamp light, textured costumes and stone, dust in the air, painterly composition, shallow focus',
    negative: 'modern clothing, plastic textures, neon, contemporary signage',
    grade: 'warm',
  },
  {
    id: 'documentary',
    name: { ar: 'وثائقي', en: 'Documentary' },
    prompt: 'documentary photography, natural available light, handheld realism, true-to-life color, candid framing',
    negative: 'staged, studio lighting, glossy, cgi',
    grade: 'neutral',
  },
  {
    id: 'product',
    name: { ar: 'إعلان منتج', en: 'Product commercial' },
    prompt: 'high-end product commercial, controlled soft key light, glossy reflections, clean seamless background, macro detail',
    negative: 'cluttered background, harsh shadows, low detail',
    grade: 'vivid',
  },
  {
    id: 'noir',
    name: { ar: 'نوار', en: 'Film noir' },
    prompt: 'film noir, hard directional key light, deep shadows, venetian blind patterns, high contrast monochrome feel',
    negative: 'flat, bright, cheerful, pastel',
    grade: 'noir',
  },
  {
    id: 'dreamy',
    name: { ar: 'حالم', en: 'Dreamy' },
    prompt: 'dreamlike, soft diffused light, pastel palette, gentle bloom, slow atmospheric particles',
    negative: 'harsh contrast, gritty, noisy',
    grade: 'warm',
  },
  {
    id: 'anime',
    name: { ar: 'أنمي', en: 'Anime' },
    prompt: 'anime key visual, cel shading, bold line work, painted backgrounds, dramatic rim light',
    negative: 'photorealistic, 3d render, blurry',
    grade: 'vivid',
  },
];

export const CAMERA_MOVES = [
  { id: 'static', name: { ar: 'ثابتة', en: 'Locked off' }, prompt: 'locked-off static camera, no movement' },
  { id: 'push_in', name: { ar: 'دخول بطيء', en: 'Slow push in' }, prompt: 'slow dolly push in towards the subject' },
  { id: 'pull_out', name: { ar: 'تراجع', en: 'Pull out' }, prompt: 'slow dolly pull out revealing the scene' },
  { id: 'pan', name: { ar: 'تحريك أفقي', en: 'Pan' }, prompt: 'smooth lateral pan across the scene' },
  { id: 'orbit', name: { ar: 'دوران حول الموضوع', en: 'Orbit' }, prompt: 'camera orbits the subject in a smooth arc, 3d parallax' },
  { id: 'crane', name: { ar: 'رفع الكاميرا', en: 'Crane up' }, prompt: 'crane shot rising up and back, revealing scale' },
  { id: 'handheld', name: { ar: 'محمولة', en: 'Handheld' }, prompt: 'handheld camera, subtle organic shake' },
];

export const GRADES = [
  { id: 'neutral', name: { ar: 'طبيعي', en: 'Neutral' }, filter: 'none' },
  { id: 'cinematic', name: { ar: 'سينمائي', en: 'Cinematic' }, filter: 'contrast(1.08) saturate(0.92) brightness(1.02)' },
  { id: 'teal_orange', name: { ar: 'تركواز وبرتقالي', en: 'Teal & orange' }, filter: 'contrast(1.12) saturate(1.15) hue-rotate(-6deg)' },
  { id: 'warm', name: { ar: 'دافئ', en: 'Warm film' }, filter: 'sepia(0.18) saturate(1.08) brightness(1.04) contrast(1.05)' },
  { id: 'noir', name: { ar: 'نوار', en: 'Noir' }, filter: 'grayscale(1) contrast(1.25) brightness(0.96)' },
  { id: 'vivid', name: { ar: 'زاهي', en: 'Vivid' }, filter: 'saturate(1.28) contrast(1.1)' },
];

export const QUALITY = [
  { id: 'draft', name: { ar: 'سريع', en: 'Draft' }, resolution: '512', bitrate: 2_500_000, note: null },
  { id: 'standard', name: { ar: 'عادي', en: 'Standard' }, resolution: '720p', bitrate: 6_000_000, note: null },
  { id: 'high', name: { ar: 'عالي', en: 'High' }, resolution: '1080p', bitrate: 10_000_000, note: null },
  {
    id: 'ultra',
    name: { ar: '4K', en: '4K' },
    resolution: '2160p',
    bitrate: 24_000_000,
    note: {
      ar: 'التصدير 4K بيتم في المتصفح، لكن التوليد نفسه محدود بالمزوّد المجاني (أقصى عرض 1088 بكسل)، فالمشهد الأصلي مش 4K حقيقي.',
      en: 'Export can be 4K in the browser, but generation is capped by the free provider (max 1088 px wide), so the source shot is not true 4K.',
    },
  },
];

export const TRANSITIONS = [
  { id: 'cut', name: { ar: 'قطع', en: 'Cut' } },
  { id: 'fade', name: { ar: 'تلاشي', en: 'Crossfade' } },
];

export const SPEEDS = [
  { id: 0.5, name: { ar: 'سلو موشن 0.5×', en: 'Slow motion 0.5×' } },
  { id: 0.75, name: { ar: 'بطيء 0.75×', en: 'Slow 0.75×' } },
  { id: 1, name: { ar: 'عادي', en: 'Normal' } },
  { id: 2, name: { ar: 'سريع 2×', en: 'Fast 2×' } },
  { id: 4, name: { ar: 'تايم لابس 4×', en: 'Time-lapse 4×' } },
];

export function styleById(id) {
  return STYLES.find((s) => s.id === id) || STYLES[0];
}
export function cameraById(id) {
  return CAMERA_MOVES.find((c) => c.id === id) || CAMERA_MOVES[0];
}
export function gradeById(id) {
  return GRADES.find((g) => g.id === id) || GRADES[0];
}
export function qualityById(id) {
  return QUALITY.find((q) => q.id === id) || QUALITY[1];
}

// Compose the prompt that actually goes to the provider: the shot, then the style vocabulary,
// then the camera instruction. The user's own words always come first and are never rewritten.
export function composePrompt({ shot, style, camera, extra }) {
  const parts = [String(shot || '').trim()];
  const st = styleById(style);
  const cam = cameraById(camera);
  if (st?.prompt) parts.push(st.prompt);
  if (cam?.prompt) parts.push(cam.prompt);
  if (extra) parts.push(String(extra).trim());
  return parts.filter(Boolean).join(', ');
}

export function composeNegative({ style, extra }) {
  const st = styleById(style);
  const base = 'worst quality, low quality, blurry, jittery, distorted, watermark, text, subtitles, deformed';
  return [base, st?.negative, extra].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- scene planning
// Splits a script into shots. Deterministic on purpose: no model is called, and the same script
// always plans the same way. Each beat becomes a scene with its own shot prompt, camera move and
// duration, so the user can then generate them one by one and see exactly what was planned.

const SHOT_TYPES = ['establishing wide shot', 'medium shot', 'close-up', 'over-the-shoulder shot', 'detail insert'];
const CAMERA_CYCLE = ['push_in', 'static', 'orbit', 'pan', 'crane', 'handheld'];

function splitBeats(script) {
  const text = String(script || '').replace(/\r/g, '').trim();
  if (!text) return [];
  const byLine = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (byLine.length > 1) return byLine;
  const bySentence = text.split(/(?<=[.!?؟۔])\s+/).map((s) => s.trim()).filter(Boolean);
  if (bySentence.length > 1) return bySentence;
  // One long sentence: cut on commas, then group so no beat is shorter than a shot can be.
  const parts = text.split(/[,،]\s*/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [text];
}

export function planScenes(script, opts = {}) {
  const beats = splitBeats(script);
  if (!beats.length) return [];
  const max = Math.max(1, Math.min(12, Number(opts.maxScenes) || 6));
  const style = opts.style || 'cinematic';
  const duration = Math.max(1, Math.min(10, Number(opts.duration) || 4));
  const transition = opts.transition === 'fade' ? 'fade' : 'cut';

  // More beats than the cap: fold the tail into the last planned scene so nothing is dropped.
  const groups = [];
  for (let i = 0; i < beats.length; i += 1) {
    const slot = Math.min(groups.length, max - 1);
    if (groups[slot]) groups[slot].push(beats[i]);
    else groups[slot] = [beats[i]];
  }

  return groups.map((lines, index) => {
    const shotText = lines.join(' ').trim();
    const shotType = SHOT_TYPES[index % SHOT_TYPES.length];
    const camera = opts.camera && opts.camera !== 'auto' ? opts.camera : CAMERA_CYCLE[index % CAMERA_CYCLE.length];
    return {
      text: shotText,
      subtitle: shotText,
      shot: shotType,
      cameraMove: camera,
      style,
      duration,
      transition,
      speed: 1,
      status: 'draft',
    };
  });
}

export function planSummary(scenes) {
  return scenes.map((s, i) => `${i + 1}. ${s.shot} — ${s.text.slice(0, 80)}`).join('\n');
}
