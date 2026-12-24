// Final render with ffmpeg: normalise scenes, concat, burn subtitles, mix voice + music.
import fsp from 'node:fs/promises';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { ffmpegPath, ffprobePath } from './bins.js';
import { get } from './db.js';
import { cuesFromScenes, toAss, resolutionSize } from './subtitles.js';

const MEDIA_ROOT = process.env.MEDIA_DIR || path.resolve('./storage/media');

function run(cmd, args, timeoutMs = 15 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 12000) stderr = stderr.slice(-6000);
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
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-800)}`));
    });
  });
}

async function hasFfmpeg() {
  try {
    await run(ffmpegPath, ['-version'], 10000);
    return true;
  } catch {
    return false;
  }
}

export async function exportProject(userId, projectId, request) {
  if (process.env.SERVERLESS === '1') {
    const err = new Error('This free serverless host cannot run ffmpeg. Open the project on a container deploy (or download the scenes) to render the final MP4.');
    err.code = 'EXPORT_ENGINE_UNAVAILABLE';
    throw err;
  }
  if (!(await hasFfmpeg())) {
    const err = new Error('This server has no ffmpeg, so the final render cannot run here.');
    err.code = 'EXPORT_ENGINE_UNAVAILABLE';
    throw err;
  }
  const project = await get('SELECT * FROM projects WHERE id = ? AND user_id = ?', [projectId, userId]);
  if (!project) {
    const err = new Error('Project not found.');
    err.code = 'NOT_FOUND';
    throw err;
  }
  let scenes = [];
  try {
    scenes = JSON.parse(project.scenes || '[]');
  } catch {
    scenes = [];
  }
  const ready = scenes.filter((s) => s.videoAssetId);
  if (!ready.length) {
    const err = new Error('No scene has a generated video yet. Generate at least one scene with a connected provider first.');
    err.code = 'NO_VIDEO_SCENES';
    throw err;
  }
  const { width, height } = resolutionSize(request.resolution);
  const settings = JSON.parse(project.settings || '{}');
  const dir = path.join(MEDIA_ROOT, userId);
  await fsp.mkdir(dir, { recursive: true });
  const totalMs = ready.reduce((acc, s) => acc + Math.max(1, Number(s.duration) || 4) * 1000, 0);

  const args = ['-y'];
  const filters = [];
  const vLabels = [];
  const aLabels = [];
  let inputIdx = 0;

  for (const scene of ready) {
    const dur = Math.max(1, Number(scene.duration) || 4);
    const videoPath = path.join(MEDIA_ROOT, scene.videoAssetId);
    if (!fs.existsSync(videoPath)) continue;
    args.push('-i', videoPath);
    const vi = inputIdx;
    inputIdx += 1;
    filters.push(
      `[${vi}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,setsar=1,trim=duration=${dur},setpts=PTS-STARTPTS[v${vi}]`
    );
    vLabels.push(`[v${vi}]`);
    if (scene.voiceAssetId && fs.existsSync(path.join(MEDIA_ROOT, scene.voiceAssetId))) {
      args.push('-i', path.join(MEDIA_ROOT, scene.voiceAssetId));
      const ai = inputIdx;
      inputIdx += 1;
      filters.push(`[${ai}:a]aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=${dur},atrim=duration=${dur}[a${ai}]`);
      aLabels.push(`[a${ai}]`);
    } else {
      filters.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${dur},aformat=channel_layouts=stereo[a${inputIdx}]`);
      aLabels.push(`[a${inputIdx}]`);
      inputIdx += 1;
    }
  }
  if (!vLabels.length) {
    const err = new Error('The generated video files for this project are missing on this server.');
    err.code = 'ASSETS_MISSING';
    throw err;
  }
  filters.push(`${vLabels.join('')}concat=n=${vLabels.length}:v=1:a=0[vcat]`);
  filters.push(`${aLabels.join('')}concat=n=${aLabels.length}:v=0:a=1[acat]`);

  let lastVideo = '[vcat]';
  let musicPath = null;
  const musicAsset = await get("SELECT * FROM assets WHERE project_id = ? AND kind = 'music' ORDER BY created_at DESC LIMIT 1", [projectId]);
  if (musicAsset && fs.existsSync(path.join(MEDIA_ROOT, musicAsset.path))) {
    musicPath = path.join(MEDIA_ROOT, musicAsset.path);
  }

  if (request.burnSubtitles !== false) {
    const cues = cuesFromScenes(ready);
    if (cues.length) {
      const assPath = path.join(dir, `${projectId}-${Date.now()}.ass`);
      await fsp.writeFile(assPath, toAss(cues, { width, height, rtl: (project.locale || 'ar') === 'ar' }));
      filters.push(`${lastVideo}ass=${assPath.replace(/:/g, '\\:')}[vsub]`);
      lastVideo = '[vsub]';
    }
  }

  let lastAudio = '[acat]';
  if (musicPath) {
    args.push('-stream_loop', '-1', '-i', musicPath);
    const mi = inputIdx;
    inputIdx += 1;
    const volume = Number(settings.musicVolume ?? 0.18);
    filters.push(`[${mi}:a]volume=${volume},atrim=duration=${(totalMs / 1000).toFixed(2)},aformat=channel_layouts=stereo[amusic]`);
    filters.push(`[acat][amusic]amix=inputs=2:duration=first:dropout_transition=2[amix]`);
    lastAudio = '[amix]';
  }

  const outName = `${projectId}-${request.resolution || '720p'}-${Date.now()}.mp4`;
  const outPath = path.join(dir, outName);
  args.push('-filter_complex', filters.join(';'), '-map', lastVideo, '-map', lastAudio);
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  args.push('-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath);
  await run(ffmpegPath, args);

  return { relPath: `${userId}/${outName}`, url: `/media/${userId}/${outName}` };
}
