// Resolve ffmpeg/ffprobe: prefer the bundled static builds, fall back to the system binaries.
let ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg';
let ffprobePath = process.env.FFPROBE_PATH || 'ffprobe';
try {
  const mod = await import('ffmpeg-static');
  if (mod?.default) ffmpegPath = mod.default;
} catch {}
try {
  const mod = await import('ffprobe-static');
  if (mod?.default?.path) ffprobePath = mod.default.path;
} catch {}
export { ffmpegPath, ffprobePath };
