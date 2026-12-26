// Pluggable AI video provider layer.
// Every adapter exposes: test(config), submit(config, request) -> {providerJobId, meta},
// poll(config, job) -> {status: 'running'|'succeeded'|'failed', progress, videoUrl, error, errorCode}
// Nothing here ever fabricates a video: a job only succeeds when a provider returns a real video URL.

export class ProviderError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    this.detail = detail || null;
  }
}

const DEFAULT_NEGATIVE =
  'worst quality, low quality, blurry, jittery, distorted, watermark, text, subtitles, deformed';

// ---------------------------------------------------------------- helpers

function dimsFor(aspect, resolution) {
  const big = String(resolution || '512').toLowerCase() === '1080p' ? 1088 : 704;
  const small = String(resolution || '512').toLowerCase() === '1080p' ? 832 : 512;
  switch (aspect) {
    case '9:16':
      return { width: 512, height: big + 192 };
    case '1:1':
      return { width: 576, height: 576 };
    case '4:5':
      return { width: 512, height: 640 };
    case '21:9':
      return { width: 896, height: 384 };
    default:
      return { width: big, height: small };
  }
}

function spaceBase(spaceId) {
  const sub = String(spaceId).trim().replace(/^https?:\/\//, '').replace(/\.hf\.space.*$/, '');
  const normalized = sub.includes('/') ? sub.replace('/', '-') : sub;
  return `https://${normalized.toLowerCase()}.hf.space`;
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 500) };
  }
}

async function fetchJson(url, opts = {}, timeoutMs = 60000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const body = await readJson(res);
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- gradio space presets

const GRADIO_PRESETS = {
  'Lightricks/ltx-video-distilled': {
    label: 'LTX-Video 13B (Lightricks, ZeroGPU)',
    // ZeroGPU quota is attributed by identity: anonymous calls from a shared egress (a serverless
    // function) get none and fail with "no video was returned", while the same call from a browser
    // on another IP works. So a token is required here — it moves the quota onto the account.
    publicNoAuth: false,
    endpoints: { text: 'text_to_video', image: 'image_to_video' },
    build(req, kind) {
      const { width, height } = dimsFor(req.aspect, req.resolution);
      const duration = Math.min(10, Math.max(1, Number(req.duration) || 2));
      const common = [
        req.prompt || '',
        req.negativePrompt || DEFAULT_NEGATIVE,
      ];
      // Gradio needs a full FileData object; a bare {path} makes the Space return no video.
      const imageArg = kind === 'image' && req.imageUrl
        ? { path: req.imageUrl, url: req.imageUrl, meta: { _type: 'gradio.FileData' } }
        : null;
      return [
        ...common,
        imageArg,
        null,
        height,
        width,
        kind === 'image' ? 'image-to-video' : 'text-to-video',
        duration,
        9,
        Math.floor(Math.random() * 100000),
        true,
        1,
        true,
      ];
    },
    parse(data) {
      const item = Array.isArray(data) ? data[0] : data;
      return videoUrlFrom(item);
    },
  },
  'multimodalart/wan2-1-fast': {
    label: 'Wan 2.1 Fast (ZeroGPU)',
    endpoints: { text: 'generate_video', image: 'generate_video' },
    build(req, kind) {
      const { width, height } = dimsFor(req.aspect, req.resolution);
      return [
        kind === 'image' ? { path: req.imageUrl } : null,
        req.prompt || '',
        height,
        width,
        req.negativePrompt || DEFAULT_NEGATIVE,
        Math.min(6, Math.max(1, Number(req.duration) || 2)),
        1.0,
        4,
        Math.floor(Math.random() * 100000),
        true,
      ];
    },
    parse(data) {
      const item = Array.isArray(data) ? data[0] : data;
      return videoUrlFrom(item);
    },
  },
  'zerogpu-aoti/wan2-2-fp8da-aoti-faster': {
    label: 'Wan 2.2 Faster (ZeroGPU)',
    endpoints: { text: 'generate_video', image: 'generate_video' },
    build(req, kind) {
      const { width, height } = dimsFor(req.aspect, req.resolution);
      return [
        kind === 'image' ? { path: req.imageUrl } : null,
        req.prompt || '',
        height,
        width,
        req.negativePrompt || DEFAULT_NEGATIVE,
        Math.min(6, Math.max(1, Number(req.duration) || 2)),
        1.0,
        4,
        Math.floor(Math.random() * 100000),
        true,
      ];
    },
    parse(data) {
      const item = Array.isArray(data) ? data[0] : data;
      return videoUrlFrom(item);
    },
  },
};

function videoUrlFrom(item) {
  if (!item) return null;
  if (typeof item === 'string') return item;
  if (item.url) return item.url;
  if (item.video && item.video.url) return item.video.url;
  if (Array.isArray(item) && item[0]) return videoUrlFrom(item[0]);
  if (item.path && /^https?:/.test(item.path)) return item.path;
  return null;
}

async function gradioSubmit(config, request) {
  const spaceId = (config.spaceId || 'Lightricks/ltx-video-distilled').trim();
  const preset = GRADIO_PRESETS[spaceId];
  if (!preset) {
    throw new ProviderError(
      'SPACE_NOT_SUPPORTED',
      `The space "${spaceId}" is not in the built-in preset list (${Object.keys(GRADIO_PRESETS).join(', ')}).`
    );
  }
  const kind = request.mode === 'image2video' ? 'image' : 'text';
  const endpoint = preset.endpoints[kind];
  const base = spaceBase(spaceId);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'CinemaAIStudio/1.0' };
  if (config.token && !preset.publicNoAuth) headers.Authorization = `Bearer ${config.token}`;
  const data = preset.build({ ...request, imageUrl: request.imageUrl }, kind);
  const res = await fetchJson(`${base}/gradio_api/call/${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data }),
  }, 90000);
  if (!res.ok || !res.body.event_id) {
    throw new ProviderError(
      'PROVIDER_REJECTED',
      `The free space refused the request (HTTP ${res.status}).`,
      res.body
    );
  }
  return {
    providerJobId: res.body.event_id,
    meta: { base, endpoint, kind, spaceId },
  };
}

async function gradioPoll(config, job) {
  const meta = job.meta || {};
  const base = meta.base || spaceBase(config.spaceId || 'Lightricks/ltx-video-distilled');
  const endpoint = meta.endpoint || 'text_to_video';
  const headers = { Accept: 'text/event-stream', 'User-Agent': 'CinemaAIStudio/1.0' };
  const preset = GRADIO_PRESETS[meta.spaceId || config.spaceId || 'Lightricks/ltx-video-distilled'];
  if (config.token && !(preset && preset.publicNoAuth)) headers.Authorization = `Bearer ${config.token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(process.env.POLL_WINDOW_MS || 25000));
  let text = '';
  try {
    const res = await fetch(`${base}/gradio_api/call/${endpoint}/${job.providerJobId}`, {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: 'running', progress: job.progress || 10, note: `HTTP ${res.status}` };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let lastEvent = '';
    let progress = job.progress || 10;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop() || '';
      for (const block of blocks) {
        const lines = block.split('\n');
        const evLine = lines.find((l) => l.startsWith('event:'));
        const dataLine = lines.find((l) => l.startsWith('data:'));
        const ev = evLine ? evLine.slice(6).trim() : lastEvent;
        const raw = dataLine ? dataLine.slice(5).trim() : '';
        if (ev === 'error') {
          return { status: 'failed', errorCode: 'PROVIDER_ERROR', error: 'The provider reported an error (no video was returned).' };
        }
        if (ev === 'progress' && raw) {
          try {
            const p = JSON.parse(raw);
            if (p && typeof p.progress === 'number') progress = Math.max(progress, Math.min(95, Math.round(p.progress * 100)));
          } catch {}
          lastEvent = ev;
          continue;
        }
        if (ev === 'complete' && raw) {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch {}
          const url = GRADIO_PRESETS[meta.spaceId]?.parse(parsed?.data ?? parsed);
          if (url) return { status: 'succeeded', progress: 100, videoUrl: url };
          return { status: 'failed', errorCode: 'NO_VIDEO_IN_RESPONSE', error: 'The provider finished without returning a video file.' };
        }
        lastEvent = ev;
      }
    }
    return { status: 'running', progress };
  } catch (err) {
    if (err.name === 'AbortError') return { status: 'running', progress: job.progress || 10 };
    return { status: 'running', progress: job.progress || 10, note: String(err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- replicate

async function replicateSubmit(config, request) {
  const model = config.model || 'lightricks/ltx-video';
  const input = { prompt: request.prompt };
  if (request.negativePrompt) input.negative_prompt = request.negativePrompt;
  if (request.imageUrl) input.image = request.imageUrl;
  if (request.duration) input.duration = Number(request.duration);
  const res = await fetchJson(`https://api.replicate.com/v1/models/${model}/predictions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Prefer: 'wait=5',
    },
    body: JSON.stringify({ input }),
  });
  if (!res.ok) throw new ProviderError('PROVIDER_REJECTED', `Replicate rejected the request (HTTP ${res.status}).`, res.body);
  return { providerJobId: res.body.id, meta: { getUrl: res.body.urls?.get } };
}

async function replicatePoll(config, job) {
  const url = job.meta?.getUrl || `https://api.replicate.com/v1/predictions/${job.providerJobId}`;
  const res = await fetchJson(url, { headers: { Authorization: `Bearer ${config.apiKey}` } });
  if (!res.ok) return { status: 'running', progress: job.progress || 10 };
  const b = res.body;
  if (b.status === 'succeeded') {
    const out = Array.isArray(b.output) ? b.output[b.output.length - 1] : b.output;
    const url2 = typeof out === 'string' ? out : out?.url;
    if (!url2) return { status: 'failed', errorCode: 'NO_VIDEO_IN_RESPONSE', error: 'Replicate finished without a video URL.' };
    return { status: 'succeeded', progress: 100, videoUrl: url2 };
  }
  if (b.status === 'failed' || b.status === 'canceled') {
    return { status: 'failed', errorCode: 'PROVIDER_ERROR', error: b.error || 'The provider failed the generation.' };
  }
  return { status: 'running', progress: Math.min(90, (job.progress || 10) + 5) };
}

// ---------------------------------------------------------------- fal.ai

async function falSubmit(config, request) {
  const model = config.model || 'fal-ai/ltx-video';
  const body = { prompt: request.prompt };
  if (request.negativePrompt) body.negative_prompt = request.negativePrompt;
  if (request.imageUrl) body.image_url = request.imageUrl;
  const res = await fetchJson(`https://queue.fal.run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new ProviderError('PROVIDER_REJECTED', `fal.ai rejected the request (HTTP ${res.status}).`, res.body);
  return {
    providerJobId: res.body.request_id,
    meta: { statusUrl: res.body.status_url, responseUrl: res.body.response_url, model },
  };
}

async function falPoll(config, job) {
  const statusUrl = job.meta?.statusUrl || `https://queue.fal.run/${job.meta?.model || 'fal-ai/ltx-video'}/requests/${job.providerJobId}/status`;
  const res = await fetchJson(statusUrl, { headers: { Authorization: `Key ${config.apiKey}` } });
  if (!res.ok) return { status: 'running', progress: job.progress || 10 };
  const st = res.body.status;
  if (st === 'COMPLETED') {
    const out = await fetchJson(job.meta?.responseUrl || statusUrl.replace('/status', ''), {
      headers: { Authorization: `Key ${config.apiKey}` },
    });
    const url = out.body?.video?.url || out.body?.videos?.[0]?.url;
    if (!url) return { status: 'failed', errorCode: 'NO_VIDEO_IN_RESPONSE', error: 'fal.ai finished without a video URL.' };
    return { status: 'succeeded', progress: 100, videoUrl: url };
  }
  if (st === 'FAILED') return { status: 'failed', errorCode: 'PROVIDER_ERROR', error: 'fal.ai reported a failed generation.' };
  return { status: 'running', progress: Math.min(90, (job.progress || 10) + 5) };
}

// ---------------------------------------------------------------- Google Veo (Gemini API)

async function veoSubmit(config, request) {
  const model = config.model || 'veo-3.0-fast-generate-001';
  const res = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: request.prompt, ...(request.imageUrl ? { image: { imageUri: request.imageUrl } } : {}) }],
        parameters: { aspectRatio: request.aspect || '16:9', durationSeconds: Math.max(4, Number(request.duration) || 4) },
      }),
    }
  );
  if (!res.ok) throw new ProviderError('PROVIDER_REJECTED', `Google rejected the request (HTTP ${res.status}).`, res.body);
  return { providerJobId: res.body.name, meta: {} };
}

async function veoPoll(config, job) {
  const res = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/${job.providerJobId}`, {
    headers: { 'x-goog-api-key': config.apiKey },
  });
  if (!res.ok) return { status: 'running', progress: job.progress || 10 };
  if (res.body.done) {
    const resp = res.body.response || {};
    const sample = resp.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
      || resp.generatedVideos?.[0]?.video?.uri
      || resp.predictions?.[0]?.videoUri;
    if (!sample) {
      return { status: 'failed', errorCode: 'NO_VIDEO_IN_RESPONSE', error: 'Google finished without a video URI (the API key may not have Veo access).', detail: resp };
    }
    return { status: 'succeeded', progress: 100, videoUrl: sample };
  }
  return { status: 'running', progress: Math.min(90, (job.progress || 10) + 5) };
}

// ---------------------------------------------------------------- custom HTTP endpoint

async function customSubmit(config, request) {
  const base = (config.baseUrl || '').replace(/\/$/, '');
  if (!base) throw new ProviderError('CONFIG_INVALID', 'The custom provider needs a base URL.');
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers[config.authHeader || 'Authorization'] = config.authHeader ? config.apiKey : `Bearer ${config.apiKey}`;
  const body = JSON.parse(
    String(config.bodyTemplate || '{"prompt":"{{prompt}}","duration":{{duration}}}')
      .replaceAll('{{prompt}}', JSON.stringify(request.prompt || '').slice(1, -1))
      .replaceAll('{{duration}}', String(Number(request.duration) || 4))
      .replaceAll('{{aspect}}', request.aspect || '16:9')
      .replaceAll('{{image_url}}', request.imageUrl || '')
  );
  const res = await fetchJson(base + (config.submitPath || '/generate'), { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) throw new ProviderError('PROVIDER_REJECTED', `The custom endpoint rejected the request (HTTP ${res.status}).`, res.body);
  const id = pickPath(res.body, config.idPath || 'id');
  if (!id) throw new ProviderError('NO_JOB_ID', 'The custom endpoint did not return a job id.');
  return { providerJobId: String(id), meta: {} };
}

async function customPoll(config, job) {
  const base = (config.baseUrl || '').replace(/\/$/, '');
  const headers = {};
  if (config.apiKey) headers[config.authHeader || 'Authorization'] = config.authHeader ? config.apiKey : `Bearer ${config.apiKey}`;
  const path = String(config.pollPath || '/status/{{id}}').replaceAll('{{id}}', job.providerJobId);
  const res = await fetchJson(base + path, { headers });
  if (!res.ok) return { status: 'running', progress: job.progress || 10 };
  const status = String(pickPath(res.body, config.statusPath || 'status') || '').toLowerCase();
  const done = (config.doneValues || 'completed,succeeded,done').split(',').map((s) => s.trim().toLowerCase());
  const failed = (config.failValues || 'failed,error,canceled').split(',').map((s) => s.trim().toLowerCase());
  if (failed.includes(status)) return { status: 'failed', errorCode: 'PROVIDER_ERROR', error: 'The custom provider reported a failure.' };
  if (done.includes(status)) {
    const url = pickPath(res.body, config.videoUrlPath || 'video_url');
    if (!url) return { status: 'failed', errorCode: 'NO_VIDEO_IN_RESPONSE', error: 'The custom provider finished without a video URL.' };
    return { status: 'succeeded', progress: 100, videoUrl: String(url) };
  }
  return { status: 'running', progress: Math.min(90, (job.progress || 10) + 5) };
}

function pickPath(obj, path) {
  return String(path).split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
}

// ---------------------------------------------------------------- catalog

const AGNES_BASE = 'https://apihub.agnes-ai.com';
const AGNES_MODEL = 'agnes-video-2.5-flash';

async function agnesTest(config) {
  const key = config.apiKey || config.token;
  if (!key) return { ok: false, message: 'API key is required.' };
  const res = await fetchJson(`${AGNES_BASE}/v1/models`, { headers: { Authorization: `Bearer ${key}` } }, 30000);
  if (res.status === 401) return { ok: false, message: 'Agnes rejected the key (HTTP 401).' };
  if (!res.ok) return { ok: false, message: `Agnes answered HTTP ${res.status}.` };
  const ids = (res.body.data || []).map((m) => m.id);
  const has = ids.includes(AGNES_MODEL);
  return { ok: has, message: has ? 'Key works and agnes-video-2.5-flash is available.' : `Key works but ${AGNES_MODEL} is not listed (${ids.join(', ')}).` };
}

async function agnesSubmit(config, request) {
  const key = config.apiKey || config.token;
  if (!key) throw new ProviderError('NO_KEY', 'Agnes needs an API key.');
  const model = config.model || AGNES_MODEL;
  const seconds = Math.min(12, Math.max(4, Math.round(Number(request.duration) || 4)));
  const aspect = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(request.aspect) ? request.aspect : '16:9';

  // Per the Flash docs: `seconds` is a string 4-12, size is fixed to "720P", n must be 1, and
  // unknown fields are rejected outright, so the body carries nothing else.
  const body = { model, prompt: request.prompt, seconds: String(seconds), size: '720P', n: 1 };
  if (request.mode === 'image2video') {
    if (!request.imageUrl) throw new ProviderError('IMAGE_REQUIRED', 'Image-to-video needs a scene image.');
    body.mode = 'keyframe';
    body.first_frame = request.imageUrl;   // the still becomes the literal first frame
    // keyframe mode refuses aspect_ratio: the clip follows the input image's own shape
  } else {
    body.mode = 'text';
    body.aspect_ratio = aspect;
  }

  const res = await fetchJson(`${AGNES_BASE}/v1/videos`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, 90000);

  const code = (res.body && (res.body.code || (res.body.error && res.body.error.code))) || null;
  if (res.status === 503 || code === 'video_queue_full') {
    throw new ProviderError('PROVIDER_QUEUE_FULL', 'The free video queue is full. Retry shortly.', { retryAfter: 25 });
  }
  if (res.status === 429) {
    throw new ProviderError('PROVIDER_RATE_LIMITED', 'Free-tier rate limit reached. Wait a minute.', { retryAfter: 60 });
  }
  if (!res.ok || !res.body || !res.body.video_id) {
    const why = res.body && (res.body.message || res.body.error?.message || res.body.error || res.body.raw);
    throw new ProviderError('PROVIDER_REJECTED', `Agnes refused the request (HTTP ${res.status}${why ? `: ${String(why).slice(0, 160)}` : ''}).`, res.body);
  }
  return { providerJobId: res.body.video_id, meta: { model, seconds, aspect, mode: body.mode } };
}

async function agnesPoll(config, job) {
  const key = config.apiKey || config.token;
  const model = (job.meta && job.meta.model) || config.model || AGNES_MODEL;
  const url = `${AGNES_BASE}/agnesapi?video_id=${encodeURIComponent(job.providerJobId)}&model_name=${encodeURIComponent(model)}`;
  const res = await fetchJson(url, { headers: { Authorization: `Bearer ${key}` } }, 30000);
  if (!res.ok) return { status: 'running', progress: job.progress || 5, note: `HTTP ${res.status}` };
  const b = res.body || {};
  const p = typeof b.progress === 'number' ? b.progress : 0;
  if (b.status === 'completed') {
    if (!b.url) return { status: 'failed', errorCode: 'NO_URL', error: 'Provider said completed but returned no video url.' };
    return { status: 'succeeded', progress: 100, videoUrl: b.url };
  }
  if (b.status === 'failed') {
    return { status: 'failed', errorCode: 'PROVIDER_ERROR', error: b.error || 'The provider failed this job.' };
  }
  if (b.status === 'in_progress') {
    return { status: 'running', progress: Math.max(job.progress || 0, Math.min(95, p || 10)) };
  }
  return { status: 'running', progress: job.progress || 2, note: 'queued' };
}

// To add a provider: write test/submit/poll (submit returns {providerJobId, meta}; poll returns
// {status:'running'|'succeeded'|'failed', progress, videoUrl}), append one catalog entry with its
// fields and adapter, and for the animation engine add one line to ANIMATION_PROVIDERS in worker/app.js
// naming its server secret. Nothing else changes: the queue, the scene status and the UI read both lists.
export const PROVIDER_CATALOG = [
  {
    id: 'huggingface_space',
    name: { ar: 'مساحة Hugging Face مجانية', en: 'Free Hugging Face Space' },
    summary: {
      ar: 'توليد حقيقي من موديل مفتوح على مساحة عامة، بدون بطاقة. أسرع طريقة للتشغيل.',
      en: 'Real generation on a public open-model Space, no card. The fastest way to get going.',
    },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'مجاني (حصة GPU يومية)', en: 'Free (daily GPU quota)' },
    needsCard: false,
    docs: 'https://huggingface.co/spaces/Lightricks/ltx-video-distilled',
    fields: [
      {
        key: 'spaceId',
        label: { ar: 'المساحة', en: 'Space' },
        type: 'select',
        required: true,
        default: 'Lightricks/ltx-video-distilled',
        options: Object.keys(GRADIO_PRESETS),
      },
      {
        key: 'token',
        label: { ar: 'توكن Hugging Face (اختياري)', en: 'Hugging Face token (optional)' },
        type: 'password',
        required: false,
        secret: true,
        help: {
          ar: 'مش مطلوب. المساحة عامة والتطبيق بينادي عليها من غير توكن، لأن التوكن بيربط كل الطلبات بحصة الحساب اليومية وبعد ما تخلص كل الطلبات بترجع فاضية.',
          en: 'Not needed. The Space is public and the app calls it anonymously: a token ties every request to that account\'s daily GPU quota, and once that runs out every job comes back empty.',
        },
      },
    ],
    adapter: { test: gradioTest, submit: gradioSubmit, poll: gradioPoll },
  },
  {
    id: 'replicate',
    name: { ar: 'Replicate', en: 'Replicate' },
    summary: { ar: 'موديلات LTX / Wan / Hunyuan بمفتاح API.', en: 'LTX / Wan / Hunyuan models through an API key.' },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'رصيد تجريبي ثم دفع لكل ثانية', en: 'Trial credit, then pay per second' },
    needsCard: true,
    docs: 'https://replicate.com/account/api-tokens',
    fields: [
      { key: 'apiKey', label: { ar: 'مفتاح API', en: 'API token' }, type: 'password', required: true, secret: true },
      { key: 'model', label: { ar: 'الموديل', en: 'Model' }, type: 'text', required: false, default: 'lightricks/ltx-video' },
    ],
    adapter: { test: replicateTest, submit: replicateSubmit, poll: replicatePoll },
  },
  {
    id: 'fal',
    name: { ar: 'fal.ai', en: 'fal.ai' },
    summary: { ar: 'مزوّد سريع لموديلات الفيديو، عنده رصيد مجاني عند التسجيل.', en: 'A fast video-model host with free signup credit.' },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'رصيد مجاني محدود', en: 'Limited free credit' },
    needsCard: true,
    docs: 'https://fal.ai/dashboard/keys',
    fields: [
      { key: 'apiKey', label: { ar: 'مفتاح API', en: 'API key' }, type: 'password', required: true, secret: true },
      { key: 'model', label: { ar: 'الموديل', en: 'Model' }, type: 'text', required: false, default: 'fal-ai/ltx-video' },
    ],
    adapter: { test: falTest, submit: falSubmit, poll: falPoll },
  },
  {
    id: 'veo',
    name: { ar: 'Google Veo (Gemini API)', en: 'Google Veo (Gemini API)' },
    summary: { ar: 'أعلى جودة، ومحتاج حساب Google مفعّل عليه الفاتورة.', en: 'Highest quality, needs a Google account with billing enabled.' },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'مدفوع لكل ثانية', en: 'Paid per second' },
    needsCard: true,
    docs: 'https://ai.google.dev/gemini-api/docs/video',
    fields: [
      { key: 'apiKey', label: { ar: 'مفتاح Google AI', en: 'Google AI key' }, type: 'password', required: true, secret: true },
      { key: 'model', label: { ar: 'الموديل', en: 'Model' }, type: 'text', required: false, default: 'veo-3.0-fast-generate-001' },
    ],
    adapter: { test: veoTest, submit: veoSubmit, poll: veoPoll },
  },
  {
    id: 'runway',
    name: { ar: 'Runway', en: 'Runway' },
    summary: {
      ar: 'موديل Gen-3/Gen-4 بجودة عالية، لكن مفيش API مجاني.',
      en: 'Gen-3/Gen-4 models with strong quality, but no free API tier.',
    },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'دفع لكل ثانية من أول ثانية', en: 'Pay per second from the first second' },
    needsCard: true,
    docs: 'https://docs.dev.runwayml.com/',
    disabled: true,
    disabledReason: {
      ar: 'مقفول عن قصد: Runway ماعندهاش أي حصة مجانية للـ API — الحساب محتاج بطاقة والاستخدام بيتحاسب لكل ثانية من أول طلب. إنت اخترتِ تفضلي على المجاني، فالمزوّد ظاهر هنا للمرجع بس ومش بيتوصل.',
      en: 'Deliberately off: Runway has no free API quota at all. The account needs a card and every second is billed from the first request. You chose to stay on free, so this row is shown for reference only and cannot be connected.',
    },
    fields: [],
    adapter: null,
  },
  {
    id: 'luma',
    name: { ar: 'Luma Dream Machine', en: 'Luma Dream Machine' },
    summary: {
      ar: 'موديل Ray بجودة سينمائية، والـ API على خطة مدفوعة بس.',
      en: 'Ray models with a cinematic look, but the API is paid-plan only.',
    },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'خطة API مدفوعة', en: 'Paid API plan' },
    needsCard: true,
    docs: 'https://docs.lumalabs.ai/',
    disabled: true,
    disabledReason: {
      ar: 'مقفول عن قصد: Luma ماعندهاش خطة API مجانية خالص — الـ API متاح بس لحسابات على خطة مدفوعة. على المجاني مفيش طريقة تشغيل حقيقية، فالسطر هنا للتوضيح ومش بيتوصل.',
      en: 'Deliberately off: Luma has no free API plan. API access exists only on paid accounts. There is no real way to run it on free, so this row is informational and cannot be connected.',
    },
    fields: [],
    adapter: null,
  },
  {
    id: 'kling',
    name: { ar: 'Kling AI', en: 'Kling AI' },
    summary: {
      ar: 'موديل Kling 2.x، والوصول للـ API عن طريق وسطاء بدفع مقدم.',
      en: 'Kling 2.x models, reachable only through prepaid broker resellers.',
    },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'دفع مقدم عند الوسيط', en: 'Prepaid through a broker' },
    needsCard: true,
    docs: 'https://app.klingai.com/',
    disabled: true,
    disabledReason: {
      ar: 'مقفول عن قصد: Kling مابتديش API مباشر للأفراد — الوصول بيتم عن طريق وسطاء بدفع مقدم مقدماً (رصيد بيتشحن بكارت). مفيش مسار مجاني حقيقي، فالسطر ظاهر للمقارنة بس.',
      en: 'Deliberately off: Kling offers no direct API to individuals. Access goes through resellers on prepaid credit loaded by card. There is no real free path, so this row is shown for comparison only.',
    },
    fields: [],
    adapter: null,
  },
  {
    id: 'custom',
    name: { ar: 'مزوّد مخصص (HTTP)', en: 'Custom HTTP provider' },
    summary: { ar: 'أي خدمة عندها submit/poll بترجع رابط فيديو.', en: 'Any service with a submit/poll flow that returns a video URL.' },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'حسب المزوّد', en: 'Depends on the provider' },
    needsCard: false,
    docs: null,
    fields: [
      { key: 'baseUrl', label: { ar: 'العنوان الأساسي', en: 'Base URL' }, type: 'text', required: true, placeholder: 'https://api.example.com' },
      { key: 'submitPath', label: { ar: 'مسار الإرسال', en: 'Submit path' }, type: 'text', required: true, default: '/generate' },
      { key: 'pollPath', label: { ar: 'مسار المتابعة', en: 'Poll path' }, type: 'text', required: true, default: '/status/{{id}}' },
      { key: 'apiKey', label: { ar: 'المفتاح', en: 'API key' }, type: 'password', required: false, secret: true },
      { key: 'authHeader', label: { ar: 'اسم هيدر المصادقة', en: 'Auth header name' }, type: 'text', required: false, placeholder: 'Authorization' },
      { key: 'idPath', label: { ar: 'مسار رقم العملية', en: 'Job id path' }, type: 'text', required: false, default: 'id' },
      { key: 'statusPath', label: { ar: 'مسار الحالة', en: 'Status path' }, type: 'text', required: false, default: 'status' },
      { key: 'videoUrlPath', label: { ar: 'مسار رابط الفيديو', en: 'Video URL path' }, type: 'text', required: false, default: 'video_url' },
      { key: 'bodyTemplate', label: { ar: 'قالب الطلب JSON', en: 'Request body template' }, type: 'textarea', required: false, default: '{"prompt":"{{prompt}}","duration":{{duration}}}' },
    ],
    adapter: { test: customTest, submit: customSubmit, poll: customPoll },
  },
  {
    id: 'agnes_video',
    name: { ar: 'Agnes AI (مجاني)', en: 'Agnes AI (free)' },
    summary: {
      ar: 'تحويل صورة الشخصية إلى فيديو متحرك حقيقي، ٤–١٢ ثانية، بدون بطاقة وبدون فلوس. طابور مشترك: لو ممتلئ أعد المحاولة.',
      en: 'Real image-to-video from a character still, 4–12 s, no card, no cost. Shared queue: retry when full.',
    },
    capabilities: ['text2video', 'image2video'],
    cost: { ar: 'مجاني ($0/ثانية للـFlash)', en: 'Free ($0/second on Flash)' },
    needsCard: false,
    docs: 'https://www.agnes-ai.com/en/docs/agnes-video-25-flash',
    fields: [
      { key: 'apiKey', label: { ar: 'مفتاح API', en: 'API key' }, type: 'password', required: true, secret: true,
        help: { ar: 'من platform.agnes-ai.com ← API Keys. مجاني وبدون كارت.', en: 'From platform.agnes-ai.com -> API Keys. Free, no card.' } },
      { key: 'model', label: { ar: 'الموديل', en: 'Model' }, type: 'select', required: false, default: 'agnes-video-2.5-flash',
        options: ['agnes-video-2.5-flash'] },
    ],
    adapter: { test: agnesTest, submit: agnesSubmit, poll: agnesPoll },
  },
];

export function catalogEntry(id) {
  return PROVIDER_CATALOG.find((p) => p.id === id) || null;
}

// What each provider actually costs and allows, in one line, so nobody has to open a pricing page to
// find out. Only what was checked is claimed; anything unverified says so instead of guessing.
const PROVIDER_TERMS = {
  huggingface_space: {
    ar: 'مجاني بحصة GPU يومية، بدون كارت، ومفيش علامة مائية من المساحة. الحصة بتخلص ومعاها التوليد بيرجع فاضي. الاستخدام التجاري حسب رخصة الموديل.',
    en: 'Free with a daily GPU quota, no card, no watermark from the Space. The quota runs out and generation then returns empty. Commercial use follows the model licence.',
    url: 'https://huggingface.co/terms-of-service',
  },
  agnes_video: {
    ar: 'مجاني في فترة العرض ($0/ثانية على Flash)، بدون كارت، والكليب اللي اتولّد مافيهوش علامة مائية. الطابور مشترك، وكليب واحد في المرة للمستخدم المجاني. الشروط التجارية على صفحة المزوّد.',
    en: 'Free during the promotion ($0/second on Flash), no card, and the clip we generated carried no watermark. Shared queue, one clip at a time for a free user. Commercial terms are on the provider page.',
    url: 'https://www.agnes-ai.com/en/docs/agnes-video-25-flash',
  },
  replicate: { ar: 'مدفوع: رصيد تجريبي بسيط بعدين دفع لكل ثانية، ومحتاج كارت.', en: 'Paid: a small trial credit, then per-second billing; needs a card.', url: 'https://replicate.com/pricing' },
  fal: { ar: 'مدفوع: رصيد عند التسجيل بعدين دفع لكل ثانية، ومحتاج كارت.', en: 'Paid: signup credit, then per-second billing; needs a card.', url: 'https://fal.ai/pricing' },
  veo: { ar: 'مدفوع: دفع لكل ثانية مع تفعيل الفواتير على حساب Google.', en: 'Paid: per-second billing with billing enabled on the Google account.', url: 'https://ai.google.dev/gemini-api/docs/pricing' },
  runway: { ar: 'مدفوع: كريدت شهري، حوالي ١٢ كريدت لكل ثانية فيديو.', en: 'Paid: monthly credits, about 12 credits per second of video.', url: 'https://runwayml.com/pricing' },
  luma: { ar: 'مدفوع: كريدت لكل ثانية، والسعر بيتغيّر حسب الموديل.', en: 'Paid: credits per second, price varies by model.', url: 'https://lumalabs.ai/api/pricing' },
  kling: { ar: 'مدفوع: باقات ورصيد، والسعر لكل ثانية حسب الموديل.', en: 'Paid: plans and credits, per-second price depends on the model.', url: 'https://klingai.com/dev' },
  custom: { ar: 'حسب المزوّد اللي بتوصله: السعر والشروط بتاعته هو.', en: 'Whatever provider you point it at: its own price and terms.', url: null },
};

export function publicCatalog() {
  return PROVIDER_CATALOG.map(({ adapter, ...rest }) => ({ ...rest, terms: PROVIDER_TERMS[rest.id] || null }));
}

async function gradioTest(config) {
  const spaceId = (config.spaceId || 'Lightricks/ltx-video-distilled').trim();
  const preset = GRADIO_PRESETS[spaceId];
  if (!preset) return { ok: false, message: `Unknown space: ${spaceId}` };
  const headers = {};
  if (config.token) headers.Authorization = `Bearer ${config.token}`;
  const res = await fetchJson(`${spaceBase(spaceId)}/gradio_api/info`, { headers }, 30000);
  if (!res.ok) return { ok: false, message: `Space did not answer (HTTP ${res.status}).` };
  const endpoints = Object.keys(res.body.named_endpoints || {});
  const ok = endpoints.includes(`/${preset.endpoints.text}`);
  return {
    ok,
    message: ok
      ? `Space is up and exposes /${preset.endpoints.text}.`
      : `Space is up but the expected endpoint is missing (${endpoints.slice(0, 6).join(', ')}).`,
  };
}

async function replicateTest(config) {
  const res = await fetchJson('https://api.replicate.com/v1/account', {
    headers: { Authorization: `Bearer ${config.apiKey}` },
  }, 30000);
  return res.ok
    ? { ok: true, message: `Connected as ${res.body.username || res.body.name || 'account'}.` }
    : { ok: false, message: `Replicate rejected the token (HTTP ${res.status}).` };
}

async function falTest(config) {
  const res = await fetchJson('https://queue.fal.run/fal-ai/any-llm/requests', {
    headers: { Authorization: `Key ${config.apiKey}` },
  }, 30000);
  return res.status === 401
    ? { ok: false, message: 'fal.ai rejected the key (HTTP 401).' }
    : { ok: true, message: 'fal.ai accepted the key.' };
}

async function veoTest(config) {
  const res = await fetchJson('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: { 'x-goog-api-key': config.apiKey },
  }, 30000);
  if (!res.ok) return { ok: false, message: `Google rejected the key (HTTP ${res.status}).` };
  const models = (res.body.models || []).map((m) => m.name);
  const hasVeo = models.some((m) => m.includes('veo'));
  return {
    ok: hasVeo,
    message: hasVeo
      ? 'Key works and Veo models are listed.'
      : 'Key works but no Veo model is available on it (Veo needs billing enabled).',
  };
}

async function customTest(config) {
  if (!config.baseUrl) return { ok: false, message: 'Base URL is required.' };
  const res = await fetchJson(String(config.baseUrl).replace(/\/$/, '') + (config.testPath || '/'), {}, 20000).catch(() => ({ ok: false, status: 0 }));
  return { ok: res.status > 0, message: res.status ? `Endpoint answered HTTP ${res.status}.` : 'Endpoint unreachable.' };
}
