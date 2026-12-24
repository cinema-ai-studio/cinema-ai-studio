// Free, real audio generation: Google Translate TTS (no key) and locally synthesised music beds.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ffmpegPath, ffprobePath } from './bins.js';

const MEDIA_ROOT = process.env.MEDIA_DIR || path.resolve('./storage/media');

const VOICES = {
  ar_female: { tl: 'ar', speed: 0.9, label: 'عربي - صوت نسائي هادي' },
  ar_male: { tl: 'ar', speed: 0.95, label: 'عربي - صوت أعمق' },
  ar_fast: { tl: 'ar', speed: 1.1, label: 'عربي - إيقاع أسرع' },
  en_female: { tl: 'en', speed: 0.95, label: 'English - calm' },
  en_male: { tl: 'en', speed: 1.0, label: 'English - neutral' },
};

export function voiceList() {
  return Object.entries(VOICES).map(([id, v]) => ({ id, label: v.label, lang: v.tl }));
}

function run(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out`));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stderr });
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

async function ffprobeDuration(file) {
  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
      let buf = '';
      child.stdout.on('data', (d) => (buf += d.toString()));
      child.on('close', (code) => (code === 0 ? resolve(buf.trim()) : reject(new Error('ffprobe failed'))));
    });
    const n = Number(out);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
  } catch {
    return null;
  }
}

function chunkText(text, max = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?؟،؛])\s+/);
  const chunks = [];
  let current = '';
  for (const s of sentences) {
    if ((current + ' ' + s).trim().length > max) {
      if (current) chunks.push(current.trim());
      if (s.length > max) {
        const words = s.split(' ');
        let part = '';
        for (const w of words) {
          if ((part + ' ' + w).trim().length > max) {
            if (part) chunks.push(part.trim());
            part = w;
          } else part = (part + ' ' + w).trim();
        }
        if (part) chunks.push(part.trim());
        current = '';
      } else current = s;
    } else current = (current + ' ' + s).trim();
  }
  if (current) chunks.push(current.trim());
  return chunks;
}

async function fetchTtsChunk(text, voice, dest) {
  const url = new URL('https://translate.google.com/translate_tts');
  url.searchParams.set('ie', 'UTF-8');
  url.searchParams.set('q', text);
  url.searchParams.set('tl', voice.tl);
  url.searchParams.set('client', 'tw-ob');
  url.searchParams.set('ttsspeed', String(voice.speed || 1));
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
      Referer: 'https://translate.google.com/',
    },
  });
  if (!res.ok) throw new Error(`TTS service answered HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 500) throw new Error('TTS service returned an empty clip');
  await fsp.writeFile(dest, buf);
  return dest;
}

export async function renderVoiceover(userId, jobId, request) {
  const voice = VOICES[request.voice] || VOICES.ar_female;
  const dir = path.join(MEDIA_ROOT, userId);
  await fsp.mkdir(dir, { recursive: true });
  const chunks = chunkText(request.text);
  if (!chunks.length) throw new Error('There is no text to speak.');
  if (chunks.length > 40) throw new Error('This text is too long for one voiceover clip.');
  const parts = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const part = path.join(dir, `${jobId}-part${i}.mp3`);
    await fetchTtsChunk(chunks[i], voice, part);
    parts.push(part);
  }
  const outFile = path.join(dir, `${jobId}.mp3`);
  if (parts.length === 1) {
    await fsp.rename(parts[0], outFile);
  } else {
    const listFile = path.join(dir, `${jobId}-list.txt`);
    await fsp.writeFile(listFile, parts.map((p) => `file '${p}'`).join('\n'));
    await run(ffmpegPath, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', outFile]);
    await Promise.all(parts.map((p) => fsp.unlink(p).catch(() => {})));
    await fsp.unlink(listFile).catch(() => {});
  }
  const durationMs = (await ffprobeDuration(outFile)) || chunks.join(' ').length * 65;
  return { relPath: `${userId}/${jobId}.mp3`, url: `/media/${userId}/${jobId}.mp3`, durationMs };
}

const MOODS = {
  calm: { freqs: [220, 277, 330], tempo: 0.15, filter: 'lowpass=f=1800,tremolo=f=0.15:d=0.5' },
  cinematic: { freqs: [110, 165, 220, 330], tempo: 0.08, filter: 'lowpass=f=2400,aecho=0.8:0.9:400|700:0.3|0.2' },
  upbeat: { freqs: [262, 330, 392, 523], tempo: 0.5, filter: 'lowpass=f=4000,tremolo=f=2.5:d=0.35' },
  sad: { freqs: [196, 233, 294], tempo: 0.1, filter: 'lowpass=f=1400,aecho=0.7:0.8:500:0.3' },
  corporate: { freqs: [262, 330, 392], tempo: 0.3, filter: 'lowpass=f=3000' },
};

export function moodList() {
  return Object.keys(MOODS).map((id) => ({ id, label: id }));
}

export async function renderMusic(userId, jobId, request) {
  const mood = MOODS[request.mood] || MOODS.calm;
  const seconds = Math.min(180, Math.max(5, Number(request.duration) || 20));
  const dir = path.join(MEDIA_ROOT, userId);
  await fsp.mkdir(dir, { recursive: true });
  const outFile = path.join(dir, `${jobId}.mp3`);
  const inputs = [];
  mood.freqs.forEach((f) => inputs.push('-f', 'lavfi', '-t', String(seconds), '-i', `sine=frequency=${f}:sample_rate=44100`));
  const mix = mood.freqs.map((_, i) => `[${i}:a]volume=0.22[a${i}]`).join(';');
  const labels = mood.freqs.map((_, i) => `[a${i}]`).join('');
  const filter = `${mix};${labels}amix=inputs=${mood.freqs.length}:duration=longest:dropout_transition=0,${mood.filter},afade=t=in:st=0:d=2,afade=t=out:st=${Math.max(0, seconds - 3)}:d=3`;
  await run(ffmpegPath, ['-y', ...inputs, '-filter_complex', filter, '-c:a', 'libmp3lame', '-q:a', '5', outFile]);
  return { relPath: `${userId}/${jobId}.mp3`, url: `/media/${userId}/${jobId}.mp3` };
}

export { run as runFfmpeg, ffprobeDuration };
