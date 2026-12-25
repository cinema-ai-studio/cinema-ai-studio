// Paste into cloud_browser execute-js on the VFX page AFTER processing a clip.
// It compares the processed file (window.__blob) with the source clip on the same project.
// Keep every value in local consts: the page's capture hook overwrites window.__blob whenever
// anything calls URL.createObjectURL, so reading it again after loading a video gives the wrong file.
(async () => {
  const OUT = window.__blob;
  if (!OUT) return { err: 'no processed blob captured' };
  const base = window.__API_BASE__ || '';
  const proj = await (await fetch(base + '/api/projects/prj_e9da5a63-0e93-433b-b2cb-5209c9c432ef', { credentials: 'include' })).json();
  const scene = (proj.project.scenes || []).find((s) => s.videoUrl);
  const SRC = await (await fetch(scene.videoUrl)).blob();
  const outBytes = OUT.size;
  const srcBytes = SRC.size;

  async function load(blob) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.src = URL.createObjectURL(blob);
    await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 6000); });
    return v;
  }
  const W = 512, H = 704;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  function seek(v, t) {
    return new Promise((r) => { v.onseeked = r; v.currentTime = t; setTimeout(r, 3000); });
  }
  async function frame(v, t) {
    await seek(v, t);
    ctx.drawImage(v, 0, 0, W, H);
    return ctx.getImageData(0, 0, W, H).data;
  }
  function lum(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
  function box(d, x0, y0, w, h) {
    let s = 0, n = 0;
    for (let y = y0; y < y0 + h; y += 1) {
      for (let x = x0; x < x0 + w; x += 1) { s += lum(d, (y * W + x) * 4); n += 1; }
    }
    return Number((s / n).toFixed(2));
  }
  function mad(a, b) {
    let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) { s += Math.abs(lum(a, i) - lum(b, i)); n += 1; }
    return Number((s / n).toFixed(2));
  }
  const vo = await load(OUT);
  const vs = await load(SRC);
  // the processed file is 0.5x speed: 1.0s of source sits at 2.0s of output
  const oA = await frame(vo, 2.0);
  const oB = await frame(vo, 2.1);
  const sA = await frame(vs, 1.0);
  return {
    out: { bytes: outBytes, corners: Number(((box(oA, 0, 0, 100, 140) + box(oA, 412, 0, 100, 140) + box(oA, 0, 564, 100, 140) + box(oA, 412, 564, 100, 140)) / 4).toFixed(2)), center: box(oA, 206, 282, 100, 140), frameDiff: mad(oA, oB) },
    src: { bytes: srcBytes, corners: Number(((box(sA, 0, 0, 100, 140) + box(sA, 412, 0, 100, 140) + box(sA, 0, 564, 100, 140) + box(sA, 412, 564, 100, 140)) / 4).toFixed(2)), center: box(sA, 206, 282, 100, 140) },
  };
})();
