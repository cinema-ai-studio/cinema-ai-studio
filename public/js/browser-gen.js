// Generation from the browser. The free Space attributes GPU quota to the caller's network, and a
// serverless function shares an exhausted one, so the browser does the work and hands the bytes to
// the API to be stored. Nothing here invents a result: every failure is reported as a failure.

const SPACE = 'https://lightricks-ltx-video-distilled.hf.space';

function dims(aspect) {
  if (aspect === '9:16') return { width: 512, height: 704 };
  if (aspect === '1:1') return { width: 576, height: 576 };
  return { width: 704, height: 512 };
}

export async function generateInBrowser({ prompt, seconds = 2, aspect = '16:9', imageUrl = null, onProgress }) {
  const { width, height } = dims(aspect);
  const kind = imageUrl ? 'image' : 'text';
  const endpoint = kind === 'image' ? 'image_to_video' : 'text_to_video';
  const imageArg = imageUrl ? { path: imageUrl, url: imageUrl, meta: { _type: 'gradio.FileData' } } : null;
  const data = [
    String(prompt || '').slice(0, 900),
    'worst quality, blurry, jittery, distorted, watermark, text',
    imageArg,
    null,
    height,
    width,
    kind === 'image' ? 'image-to-video' : 'text-to-video',
    Math.min(8, Math.max(1, Number(seconds) || 2)),
    9,
    Math.floor(Math.random() * 100000),
    true,
    1,
    true,
  ];
  if (onProgress) onProgress(5);
  const submit = await fetch(`${SPACE}/gradio_api/call/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  if (!submit.ok) throw new Error(`The free Space refused the request (HTTP ${submit.status}).`);
  const { event_id: eventId } = await submit.json();
  if (!eventId) throw new Error('The free Space did not return a job id.');
  if (onProgress) onProgress(15);

  const poll = await fetch(`${SPACE}/gradio_api/call/${endpoint}/${eventId}`, { headers: { accept: 'text/event-stream' } });
  if (!poll.ok) throw new Error(`The free Space answered HTTP ${poll.status} while generating.`);
  const text = await poll.text();
  if (onProgress) onProgress(70);
  if (/event:\s*error/.test(text)) throw new Error('The free Space refused to generate this shot (its free GPU quota is spent for this network).');
  const match = text.match(/"url"\s*:\s*"([^"]+\.mp4[^"]*)"/);
  if (!match) throw new Error('The free Space finished without a video.');
  const videoUrl = match[1].replace(/\\u002F/g, '/');

  const clip = await fetch(videoUrl);
  if (!clip.ok) throw new Error(`The generated clip could not be downloaded (HTTP ${clip.status}).`);
  const blob = await clip.blob();
  if (!blob.size) throw new Error('The generated clip was empty.');
  if (onProgress) onProgress(85);
  const b64 = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(new Error('The clip could not be read in this browser.'));
    fr.readAsDataURL(blob);
  });
  if (onProgress) onProgress(95);
  return { b64, bytes: blob.size, sourceUrl: videoUrl };
}
