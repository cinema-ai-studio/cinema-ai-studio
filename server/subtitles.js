// Subtitle generation: SRT / VTT / ASS (RTL aware) straight from the project's scene script.

function fmtTime(ms, sep = ',') {
  const total = Math.max(0, Math.round(ms));
  const h = String(Math.floor(total / 3600000)).padStart(2, '0');
  const m = String(Math.floor((total % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((total % 60000) / 1000)).padStart(2, '0');
  const msec = String(total % 1000).padStart(3, '0');
  return `${h}:${m}:${s}${sep}${msec}`;
}

function assTime(ms) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = String(Math.floor((total % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((total % 60000) / 1000)).padStart(2, '0');
  const cs = String(Math.floor((total % 1000) / 10)).padStart(2, '0');
  return `${h}:${m}:${s}.${cs}`;
}

export function sceneDuration(scene) {
  return Math.max(1, Number(scene.duration) || 4);
}

export function cuesFromScenes(scenes) {
  const cues = [];
  let cursor = 0;
  for (const scene of scenes || []) {
    const dur = sceneDuration(scene);
    const text = String(scene.subtitle || scene.text || '').trim();
    const start = cursor;
    const end = cursor + dur * 1000;
    if (text) {
      const pieces = text
        .split(/(?<=[.!?؟])\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      const groups = pieces.length > 3 ? groupPieces(pieces, 3) : [text];
      const per = (end - start) / groups.length;
      groups.forEach((g, i) => {
        cues.push({
          start: Math.round(start + i * per),
          end: Math.round(start + (i + 1) * per),
          text: g,
          speaker: scene.speaker || '',
          sceneId: scene.id,
        });
      });
    }
    cursor = end;
  }
  return cues;
}

function groupPieces(pieces, max) {
  const out = [];
  const step = Math.ceil(pieces.length / max);
  for (let i = 0; i < pieces.length; i += step) out.push(pieces.slice(i, i + step).join(' '));
  return out;
}

export function toSrt(cues) {
  return cues
    .map((c, i) => `${i + 1}\n${fmtTime(c.start)} --> ${fmtTime(c.end)}\n${c.speaker ? `${c.speaker}: ` : ''}${c.text}\n`)
    .join('\n');
}

export function toVtt(cues) {
  return `WEBVTT\n\n${cues
    .map((c, i) => `${i + 1}\n${fmtTime(c.start, '.')} --> ${fmtTime(c.end, '.')}\n${c.text}\n`)
    .join('\n')}`;
}

export function toAss(cues, opts = {}) {
  const width = opts.width || 1920;
  const height = opts.height || 1080;
  const rtl = opts.rtl !== false;
  const font = opts.font || 'Noto Naskh Arabic';
  const fontSize = Math.round(height * 0.045);
  const marginV = Math.round(height * 0.06);
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(fontSize * 0.06))},1,2,${Math.round(width * 0.08)},${Math.round(width * 0.08)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const body = cues
    .map((c) => {
      const text = String(c.text || '')
        .replace(/\n/g, '\\N')
        .replace(/[{}]/g, '')
        .trim();
      const markup = rtl ? `{\\q2}${text}` : `{\\q1}${text}`;
      return `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${markup}`;
    })
    .join('\n');
  return `${header}${body}\n`;
}

export function resolutionSize(res) {
  switch (String(res || '720p')) {
    case '1080p':
      return { width: 1920, height: 1080 };
    case '4k':
      return { width: 3840, height: 2160 };
    default:
      return { width: 1280, height: 720 };
  }
}
