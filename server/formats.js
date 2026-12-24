// Social media video formats: eight templates with their own hook style, pacing and
// scene structure, planned deterministically from a single topic. No model call, so a
// plan never invents footage that the provider cannot make.

export const VOICES = [
  { id: 'ar_msa_female', lang: 'ar', available: true, label: { ar: 'عربي فصحى - صوت نسائي', en: 'Arabic (MSA) - female' } },
  { id: 'ar_msa_male', lang: 'ar', available: true, label: { ar: 'عربي فصحى - صوت أعمق', en: 'Arabic (MSA) - deeper voice' } },
  { id: 'en_female', lang: 'en', available: true, label: { ar: 'English - female', en: 'English - female' } },
  { id: 'en_male', lang: 'en', available: true, label: { ar: 'English - male', en: 'English - male' } },
  {
    id: 'ar_eg_female',
    lang: 'ar',
    available: false,
    label: { ar: 'مصري', en: 'Egyptian Arabic' },
    reason: {
      ar: 'الصوت المجاني بيرجّع فصحى بس. مفيش لهجة مصرية متاحة على الخطة المجانية.',
      en: 'The free voice service returns one MSA voice only, so an Egyptian accent is not available on the free plan.',
    },
  },
  {
    id: 'ar_gulf_male',
    lang: 'ar',
    available: false,
    label: { ar: 'خليجي', en: 'Gulf Arabic' },
    reason: {
      ar: 'الصوت المجاني بيرجّع فصحى بس. مفيش لهجة خليجية متاحة على الخطة المجانية.',
      en: 'The free voice service returns one MSA voice only, so a Gulf accent is not available on the free plan.',
    },
  },
];

export const ASPECTS = ['9:16', '16:9', '1:1'];

// Each format: how long it runs, how many scenes, its hook style, and the beats it walks.
export const FORMATS = [
  {
    id: 'tiktok',
    aspect: '9:16',
    seconds: 24,
    sceneSeconds: 3,
    pace: 'fast',
    hook: { style: 'pattern-interrupt', seconds: 2 },
    caption: 'bold-center',
    voice: 'ar_msa_female',
    name: { ar: 'تيك توك فيرال', en: 'Viral TikTok' },
    blurb: {
      ar: 'خطّاف قوي في أول ثانيتين، إيقاع سريع، وقفة عند كل فكرة، وقفة أخيرة للتعليق.',
      en: 'A hard hook in the first two seconds, fast cuts, one idea per scene, a closing line built for comments.',
    },
    beats: ['hook', 'problem', 'reveal', 'proof', 'twist', 'cta'],
  },
  {
    id: 'reel',
    aspect: '9:16',
    seconds: 30,
    sceneSeconds: 4,
    pace: 'medium-fast',
    hook: { style: 'question', seconds: 3 },
    caption: 'lower-third',
    voice: 'ar_msa_female',
    name: { ar: 'إنستجرام ريل', en: 'Instagram Reel' },
    blurb: { ar: 'سؤال في البداية، لقطات أنضف وأطول شوية، ونهاية بحفظ الفيديو.', en: 'A question up front, cleaner and slightly longer shots, an ending that asks for a save.' },
    beats: ['hook', 'context', 'turn', 'payoff', 'save'],
  },
  {
    id: 'short',
    aspect: '9:16',
    seconds: 45,
    sceneSeconds: 4,
    pace: 'medium',
    hook: { style: 'promise', seconds: 3 },
    caption: 'bold-center',
    voice: 'ar_msa_male',
    name: { ar: 'يوتيوب شورت', en: 'YouTube Short' },
    blurb: { ar: 'وعد واضح، شرح في ثلاث خطوات، وخلاصة تخلّي المشاهد يكمّل.', en: 'A clear promise, three steps, and a payoff that keeps people to the end.' },
    beats: ['hook', 'promise', 'step1', 'step2', 'step3', 'payoff'],
  },
  {
    id: 'longform',
    aspect: '16:9',
    seconds: 150,
    sceneSeconds: 6,
    pace: 'measured',
    hook: { style: 'cold-open', seconds: 5 },
    caption: 'lower-third',
    voice: 'ar_msa_male',
    name: { ar: 'يوتيوب طويل', en: 'YouTube long-form' },
    blurb: { ar: 'افتتاحية باردة، فصول واضحة، ولقطات أهدى تناسب المشاهدة الطويلة.', en: 'A cold open, clear chapters, and calmer shots that suit a long watch.' },
    beats: ['coldopen', 'stakes', 'chapter1', 'chapter2', 'chapter3', 'example', 'objection', 'close'],
  },
  {
    id: 'ad',
    aspect: '16:9',
    seconds: 30,
    sceneSeconds: 4,
    pace: 'medium-fast',
    hook: { style: 'benefit-first', seconds: 3 },
    caption: 'lower-third',
    voice: 'ar_msa_female',
    name: { ar: 'إعلان احترافي', en: 'Professional ad' },
    blurb: { ar: 'الفايدة في أول لحظة، دليل، عرض، ودعوة واضحة للشراء.', en: 'The benefit in the first moment, proof, the offer, and one clear call to action.' },
    beats: ['benefit', 'proof', 'offer', 'cta'],
  },
  {
    id: 'documentary',
    aspect: '16:9',
    seconds: 120,
    sceneSeconds: 8,
    pace: 'slow',
    hook: { style: 'scene-setter', seconds: 6 },
    caption: 'minimal',
    voice: 'ar_msa_male',
    name: { ar: 'وثائقي', en: 'Documentary' },
    blurb: { ar: 'مشهد افتتاحي هادي، سرد متصل، ولقطات واسعة بتتنفس.', en: 'A quiet opening scene, continuous narration, and wide shots that breathe.' },
    beats: ['establish', 'context', 'turn', 'evidence', 'consequence', 'reflection'],
  },
  {
    id: 'educational',
    aspect: '16:9',
    seconds: 90,
    sceneSeconds: 6,
    pace: 'measured',
    hook: { style: 'question', seconds: 4 },
    caption: 'lower-third',
    voice: 'ar_msa_female',
    name: { ar: 'تعليمي', en: 'Educational' },
    blurb: { ar: 'سؤال، تعريف، خطوات مرقّمة، ومثال، وخلاصة قابلة للتطبيق.', en: 'A question, a definition, numbered steps, an example, and a takeaway people can use.' },
    beats: ['question', 'define', 'step1', 'step2', 'example', 'takeaway'],
  },
  {
    id: 'cinematic',
    aspect: '16:9',
    seconds: 60,
    sceneSeconds: 7,
    pace: 'slow',
    hook: { style: 'atmosphere', seconds: 5 },
    caption: 'minimal',
    voice: 'ar_msa_male',
    name: { ar: 'قصة سينمائية', en: 'Cinematic story' },
    blurb: { ar: 'جوّ في البداية، شخصية، صراع، ولقطة أخيرة تسيب أثر.', en: 'Mood first, a character, a conflict, and a final shot that lingers.' },
    beats: ['atmosphere', 'character', 'want', 'obstacle', 'turn', 'resolution'],
  },
];

// Keep the declared length and the per-scene length consistent, so a template never
// promises 24 seconds and plans 18.
for (const f of FORMATS) {
  f.sceneSeconds = Math.max(2, Math.round(f.seconds / f.beats.length));
  f.seconds = f.sceneSeconds * f.beats.length;
}

const BEAT_VISUAL = {
  hook: 'a striking opening image that stops the scroll, strong single subject',
  'pattern-interrupt': 'an unexpected close-up that breaks the expected frame',
  question: 'a face or object held in frame as if asking',
  promise: 'a clean reveal of the subject, bright and hopeful',
  'cold-open': 'a wide atmospheric establishing shot',
  'benefit-first': 'the product or result shown in use, close and clear',
  'scene-setter': 'a slow wide landscape with depth',
  atmosphere: 'a moody wide frame with haze and low light',
  problem: 'the everyday frustration the topic solves, shown plainly',
  context: 'the setting around the subject, mid shot',
  stakes: 'a wide shot that shows scale',
  reveal: 'the subject revealed clearly for the first time',
  turn: 'the moment things change, tighter framing',
  proof: 'evidence in detail, texture and hands',
  evidence: 'a detail shot that supports the claim',
  twist: 'an unexpected angle on the subject',
  payoff: 'the result, held on screen',
  consequence: 'the aftermath, quieter frame',
  step1: 'the first step shown as a clean action',
  step2: 'the second step, closer',
  step3: 'the third step completing the action',
  example: 'a concrete example in a real setting',
  objection: 'a considered mid shot, calm',
  offer: 'the offer presented plainly',
  benefit: 'the benefit in one clear frame',
  cta: 'a direct closing frame with room for text',
  save: 'a closing frame that invites a second look',
  close: 'a final wide shot',
  establish: 'a wide establishing scene',
  reflection: 'a quiet closing detail',
  define: 'a clean graphic-friendly frame',
  takeaway: 'a simple closing frame',
  character: 'a single character in their environment',
  want: 'the character reaching for something',
  obstacle: 'the obstacle in frame, tension',
  resolution: 'the character at rest, soft light',
  chapter1: 'a wide shot opening the first chapter',
  chapter2: 'a mid shot moving the story on',
  chapter3: 'a detail shot raising the stakes',
};

const BEAT_AR = {
  hook: 'الخطّاف', problem: 'المشكلة', reveal: 'الكشف', proof: 'الدليل', twist: 'اللفتة',
  cta: 'الدعوة', context: 'السياق', turn: 'التحوّل', payoff: 'النهاية', save: 'الحفظ',
  promise: 'الوعد', step1: 'الخطوة ١', step2: 'الخطوة ٢', step3: 'الخطوة ٣',
  coldopen: 'الافتتاحية', stakes: 'الرهان', chapter1: 'الفصل ١', chapter2: 'الفصل ٢',
  chapter3: 'الفصل ٣', example: 'مثال', objection: 'الاعتراض', close: 'الخاتمة',
  benefit: 'الفايدة', offer: 'العرض', establish: 'التأسيس', evidence: 'الشاهد',
  consequence: 'النتيجة', reflection: 'التأمل', question: 'السؤال', define: 'التعريف',
  takeaway: 'الخلاصة', atmosphere: 'الجو', character: 'الشخصية', want: 'الرغبة',
  obstacle: 'العقبة', resolution: 'الحل',
};

const BEAT_LINE = {
  hook: (t) => `${t}؟ ثانيتين بس وهتعرف ليه الكلام ده مهم.`,
  problem: (t) => `المشكلة إن ${t} لسه بيتكسّر عند أغلب الناس.`,
  reveal: (t) => `الحل بسيط: ${t} بطريقة واحدة واضحة.`,
  proof: () => `والدليل قدامك، مش كلام.`,
  twist: () => `والحاجة اللي محدش بيقولها؟`,
  cta: () => `لو عجبك، احفظه وابعته للي محتاجه.`,
  context: (t) => `خلينا نبدأ من الأول: ${t}.`,
  turn: () => `وهنا بيحصل التحوّل.`,
  payoff: () => `وده اللي بيطلع في الآخر.`,
  save: () => `احفظ الفيديو قبل ما تكمل.`,
  promise: (t) => `في أقل من دقيقة هتشوف ${t} من الأول للآخر.`,
  step1: () => `أول خطوة: ابدأ بالأساس.`,
  step2: () => `تاني خطوة: ركّز على التفصيلة.`,
  step3: () => `تالت خطوة: كمّل للنهاية.`,
  coldopen: (t) => `${t}. خلينا نشوف الحكاية من بدايتها.`,
  stakes: () => `ولو ده اتأخر، كل حاجة بتتأثر.`,
  chapter1: () => `الفصل الأول: البداية.`,
  chapter2: () => `الفصل التاني: لما الأمور اتغيّرت.`,
  chapter3: () => `الفصل التالت: النتيجة.`,
  example: () => `مثال واحد يوضّح كل حاجة.`,
  objection: () => `طيب، والاعتراض المتوقع؟`,
  close: () => `وده اللي محتاج تعرفه.`,
  benefit: (t) => `${t} من غير تعقيد.`,
  offer: () => `والعرض دلوقتي.`,
  establish: (t) => `${t}، من أول لحظة.`,
  evidence: () => `والأثر واضح.`,
  consequence: () => `وده اللي فضل بعد كده.`,
  reflection: () => `وسؤال واحد يفضل مفتوح.`,
  question: (t) => `إيه الحكاية الحقيقية ورا ${t}؟`,
  define: (t) => `${t} يعني إيه بالظبط؟`,
  takeaway: () => `الخلاصة: حاجة واحدة تعملها النهاردة.`,
  atmosphere: () => `في مكان زي ده، كل حاجة بتحصل بهدوء.`,
  character: () => `وهنا تبدأ الحكاية.`,
  want: () => `كان عايز حاجة واحدة بس.`,
  obstacle: () => `والطريق مكانش سهل.`,
  resolution: () => `وفي الآخر، الحاجة اللي كانت مستخبية ظهرت.`,
};

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Free Google translate endpoint, the same service the voiceover already uses. Returns the input
// unchanged when it fails, so a plan never dies because translation is down.
export async function translateToEnglish(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  try {
    const url = `https://translate.google.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(clean)}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36' } });
    if (!res.ok) return clean;
    const data = await res.json();
    const out = Array.isArray(data) && Array.isArray(data[0]) ? data[0].map((part) => (Array.isArray(part) ? part[0] : '')).join('') : '';
    return String(out || clean).trim();
  } catch {
    return clean;
  }
}

export function getFormat(id) {
  return FORMATS.find((f) => f.id === id) || null;
}

export function planFormat(topic, formatId, opts = {}) {
  const topicEn = String(opts.topicEnglish || '').trim();
  const format = getFormat(formatId);
  if (!format) return null;
  const clean = String(topic || '').trim();
  if (!clean) return null;
  const aspect = ASPECTS.includes(opts.aspect) ? opts.aspect : format.aspect;
  const voice = VOICES.find((v) => v.id === (opts.voice || format.voice));
  const seed = hash(clean + format.id);
  const scenes = format.beats.map((beat, index) => {
    const line = (BEAT_LINE[beat] || ((t) => t))(clean);
    const visual = BEAT_VISUAL[beat] || 'a clear shot of the subject';
    return {
      index,
      beat,
      beatLabel: BEAT_AR[beat] || beat,
      narration: line,
      // English prompt: the provider returns clean frames for English text only.
      visualPrompt: `${visual}, ${format.pace} pacing, shot for a ${format.name.en.toLowerCase()} video about ${topicEn || 'the subject of the video'}, vertical composition`.replace(
        'vertical composition',
        aspect === '9:16' ? 'vertical 9:16 composition, subject centred' : aspect === '1:1' ? 'square 1:1 composition, subject centred' : 'widescreen 16:9 composition, cinematic framing',
      ),
      seconds: format.sceneSeconds,
    };
  });
  return {
    format: { id: format.id, name: format.name, aspect, hook: format.hook, caption: format.caption, pace: format.pace },
    aspect,
    seconds: scenes.reduce((n, s) => n + s.seconds, 0),
    voice: voice ? { id: voice.id, available: voice.available, label: voice.label, reason: voice.reason || null } : null,
    hookStyle: format.hook.style,
    scenes,
    seed,
  };
}
