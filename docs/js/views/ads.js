// Commercial advertising studio: a product photo and a description become a planned ad film.
// The plan, the copy, the brand identity and the music are real and immediate. The cinematic shots
// themselves need a video provider (image-to-video); when none is connected the page says so and the
// scenes stay as written plans with their stills, never as a pretend finished film.

import { api } from '../api.js?v=my4w199p';
import { esc } from '../ui.js?v=my4w199p';
import { getLocale } from '../i18n.js?v=my4w199p';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

const STYLES = [
  { id: 'luxury', ar: 'فاخر سينمائي', en: 'Cinematic luxury', grade: 'noir', music: 'Ancient_Power_Of_Serpents.mp3', tone: 'هدوء، ضوء منخفض، تفاصيل قريبة' },
  { id: 'sale', ar: 'عرض سريع', en: 'Fast sale', grade: 'vivid', music: 'BattleLoop2.mp3', tone: 'إيقاع سريع، أرقام كبيرة، طاقة' },
  { id: 'clean', ar: 'منتج على خلفية نظيفة', en: 'Clean product', grade: 'neutral', music: 'Fantasy_Choir_1.mp3', tone: 'خلفية بسيطة، المنتج هو البطل' },
  { id: 'story', ar: 'قصة عميل', en: 'Customer story', grade: 'warm', music: 'ChoirChordsBassMaster.mp3', tone: 'قبل وبعد، إحساس إنساني' },
  { id: 'festive', ar: 'موسمي / مناسبة', en: 'Seasonal', grade: 'warm', music: 'ChoirChordsBassMaster.mp3', tone: 'دفء، احتفال، هدايا' },
  { id: 'tech', ar: 'تقني / استعراض', en: 'Tech demo', grade: 'teal_orange', music: 'BattleLoop2.mp3', tone: 'تفاصيل، حركة، إثبات' },
];

const TEMPLATES = [
  { id: 'bumper', ar: '١٠ ثواني — بنر', en: '10 s bumper', shots: 3, seconds: 3 },
  { id: 'reel', ar: '١٥ ثانية — ريلز', en: '15 s reel', shots: 5, seconds: 3 },
  { id: 'campaign', ar: '٣٠ ثانية — حملة', en: '30 s campaign', shots: 6, seconds: 5 },
];

const ASPECTS = [
  { id: '9:16', ar: 'ستوري / ريلز ٩:١٦', en: 'Story / Reels 9:16' },
  { id: '1:1', ar: 'مربع ١:١', en: 'Square 1:1' },
  { id: '16:9', ar: 'أفقي ١٦:٩', en: 'Landscape 16:9' },
];

const SHOT_ROLES = {
  bumper: ['hook', 'hero', 'cta'],
  reel: ['hook', 'hero', 'feature', 'offer', 'cta'],
  campaign: ['hook', 'hero', 'feature', 'demo', 'offer', 'cta'],
};

function shotCopy(role, product, style, offer) {
  const name = product.name || L('المنتج', 'the product');
  const base = {
    hook: L(`سؤال يوقف السكرول عن ${name}`, `A question that stops the scroll about ${name}`),
    hero: L(`${name} في أقرب لقطة`, `${name}, up close`),
    feature: L(`أهم ميزة في ${name}`, `The one feature that matters in ${name}`),
    demo: L(`${name} وهو بيشتغل`, `${name} in use`),
    offer: offer ? L(`العرض: ${offer}`, `The offer: ${offer}`) : L(`عرض محدود على ${name}`, `A limited offer on ${name}`),
    cta: L(`اطلبه الآن — ${name}`, `Order it now — ${name}`),
  };
  return base[role] || base.hero;
}

function shotPrompt(role, product, style) {
  const name = product.name || 'the product';
  const desc = (product.description || '').slice(0, 220);
  const tone = {
    luxury: 'cinematic low-key lighting, shallow depth of field, slow camera move, premium mood',
    sale: 'bright punchy lighting, fast push-in, high energy, bold contrast',
    clean: 'seamless light background, soft studio light, product centred, minimal props',
    story: 'natural window light, warm tones, human hands, candid feel',
    festive: 'warm golden light, festive props, gentle bokeh, celebratory mood',
    tech: 'cool light, macro details, precise mechanical motion, clean background',
  }[style.id] || 'cinematic lighting, shallow depth of field';
  const roleHint = {
    hook: 'opening shot that grabs attention',
    hero: 'hero product shot, rotating slowly',
    feature: 'macro detail of the product in use',
    demo: 'product demonstration shot',
    offer: 'product with offer graphics space',
    cta: 'final pack shot with room for the call to action',
  }[role] || 'product shot';
  return `${roleHint} of ${name}${desc ? ` (${desc})` : ''}, ${tone}, vertical advertising film, no on-screen text`;
}

export async function renderAds(ctx) {
  const { view, navigate } = ctx;
  view.innerHTML = `
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>${esc(L('استوديو الإعلانات التجارية', 'Commercial advertising studio'))}</h2></div>
        <p class="muted" style="font-size:13px;line-height:1.8;margin:0">
          ${esc(L(
            'ارفعي صورة المنتج ووصفه، اختاري الستايل والقالب، وهيطلع مشروع إعلان كامل: لقطات مكتوبة، نص ترويجي، هوية براند، فويس أوفر، وموسيقى — جاهز للتصدير من الاستوديو.',
            'Upload the product photo and description, choose a style and a template, and get a full ad project: written shots, promotional copy, brand identity, voiceover and music — ready to export from the studio.',
          ))}
        </p>
        <p class="muted" style="font-size:12.5px;line-height:1.8;margin:8px 0 0;color:#ffb86b">
          ${esc(L(
            'اللقطات السينمائية نفسها محتاجة مزود فيديو (تحويل صورة لمنتج لفيديو). لو مفيش مزود متصل، المشهد بيفضل مكتوب ومعه صورة المنتج، والصفحة بتقول ده صريح — مش بنعمل فيديو وهمي.',
            'The cinematic shots themselves need a video provider (image-to-video). With no provider connected the scene stays a written shot with the product still, and the page says so plainly — we do not fake a video.',
          ))}
        </p>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('المنتج', 'The product'))}</h3></div>
        <div class="stack" style="gap:10px">
          <input class="input" id="ads-name" placeholder="${esc(L('اسم المنتج', 'Product name'))}" />
          <textarea class="input" id="ads-desc" rows="4" style="font-family:inherit" placeholder="${esc(L('وصف المنتج — اكتبي بالعربي أو الإنجليزي', 'Product description — Arabic or English'))}"></textarea>
          <input class="input" id="ads-offer" placeholder="${esc(L('العرض أو الخصم (اختياري) — مثال: خصم ٢٥٪ لأول ١٠٠ طلب', 'The offer (optional) — e.g. 25% off for the first 100 orders'))}" />
          <div class="stack" style="gap:6px">
            <span style="font-size:12.5px">${esc(L('صور المنتج (حتى ٣ صور)', 'Product images (up to 3)'))}</span>
            <input class="input" id="ads-images" type="file" accept="image/*" multiple />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('هوية البراند', 'Brand identity'))}</h3></div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('لون البراند', 'Brand colour'))}
            <input type="color" id="ads-color" value="#7b5cff" />
          </label>
          <label style="font-size:12.5px;display:flex;gap:6px;align-items:center">
            ${esc(L('لون النص', 'Text colour'))}
            <input type="color" id="ads-text-color" value="#ffffff" />
          </label>
          <div class="stack" style="gap:6px">
            <span style="font-size:12.5px">${esc(L('لوجو (اختياري)', 'Logo (optional)'))}</span>
            <input class="input" id="ads-logo" type="file" accept="image/*" />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('الستايل', 'Style'))}</h3></div>
        <div id="ads-styles" style="display:flex;gap:8px;flex-wrap:wrap"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(L('القالب والمقاس', 'Template and aspect'))}</h3></div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">
          <select class="input" id="ads-template" style="max-width:260px">
            ${TEMPLATES.map((t) => `<option value="${t.id}">${esc(L(t.ar, t.en))}</option>`).join('')}
          </select>
          <select class="input" id="ads-aspect" style="max-width:220px">
            ${ASPECTS.map((a) => `<option value="${a.id}">${esc(L(a.ar, a.en))}</option>`).join('')}
          </select>
        </div>
        <div style="margin-top:12px">
          <button class="btn primary" id="ads-build">${esc(L('أنشئي مشروع الإعلان', 'Create the ad project'))}</button>
          <span class="muted" id="ads-status" style="font-size:12.5px;margin-inline-start:10px"></span>
        </div>
      </div>

      <div class="card" id="ads-plan-card" style="display:none">
        <div class="card-head"><h3>${esc(L('خطة اللقطات', 'The shot plan'))}</h3><span class="pill" id="ads-plan-count">0</span></div>
        <div id="ads-plan" class="stack" style="gap:6px"></div>
      </div>
    </div>`;

  let styleId = STYLES[0].id;
  const stylesEl = view.querySelector('#ads-styles');
  const renderStyles = () => {
    stylesEl.innerHTML = STYLES.map((s) => `
      <button class="btn ${s.id === styleId ? 'primary' : ''}" data-style="${s.id}" style="text-align:start">
        <b>${esc(L(s.ar, s.en))}</b><br /><small class="muted">${esc(s.tone)}</small>
      </button>`).join('');
    stylesEl.querySelectorAll('[data-style]').forEach((btn) => {
      btn.onclick = () => { styleId = btn.dataset.style; renderStyles(); };
    });
  };
  renderStyles();

  const statusEl = view.querySelector('#ads-status');
  const planCard = view.querySelector('#ads-plan-card');
  const planEl = view.querySelector('#ads-plan');
  const planCount = view.querySelector('#ads-plan-count');

  const uploadImage = async (file) => {
    const res = await fetch(`${(typeof window !== 'undefined' && window.__API_BASE__) || ''}/api/upload`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'image/png' },
      credentials: 'include',
      body: file,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error((body && body.error && body.error.message) || `upload ${res.status}`);
    }
    const body = await res.json();
    return body.asset;
  };

  view.querySelector('#ads-build').onclick = async () => {
    const name = view.querySelector('#ads-name').value.trim();
    const description = view.querySelector('#ads-desc').value.trim();
    const offer = view.querySelector('#ads-offer').value.trim();
    if (!name || !description) {
      statusEl.textContent = L('اكتبي اسم المنتج ووصفه الأول.', 'Enter the product name and description first.');
      return;
    }
    const style = STYLES.find((s) => s.id === styleId) || STYLES[0];
    const template = TEMPLATES.find((t) => t.id === view.querySelector('#ads-template').value) || TEMPLATES[0];
    const aspect = view.querySelector('#ads-aspect').value;
    const brandColor = view.querySelector('#ads-color').value;
    const textColor = view.querySelector('#ads-text-color').value;

    statusEl.textContent = L('بنرفع الصور…', 'Uploading the images…');
    let images = [];
    try {
      const files = Array.from(view.querySelector('#ads-images').files || []).slice(0, 3);
      for (const file of files) {
        const asset = await uploadImage(file);
        images.push(asset);
      }
      const logoFile = (view.querySelector('#ads-logo').files || [])[0];
      var logoUrl = null;
      if (logoFile) {
        const logoAsset = await uploadImage(logoFile);
        logoUrl = logoAsset.url;
      }
    } catch (err) {
      statusEl.textContent = `${L('رفع الصور فشل', 'Image upload failed')}: ${err.message || err}`;
      return;
    }

    const roles = SHOT_ROLES[template.id] || SHOT_ROLES.reel;
    const scenes = roles.map((role, i) => {
      const img = images.length ? images[i % images.length] : null;
      return {
        narration: shotCopy(role, { name, description }, style, offer),
        visualPrompt: shotPrompt(role, { name, description }, style),
        seconds: template.seconds,
        imageUrl: img ? img.url : null,
        imageAssetId: img ? img.id : null,
      };
    });

    planCard.style.display = '';
    planCount.textContent = String(scenes.length);
    planEl.innerHTML = scenes.map((s, i) => `
      <div style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px">
        <span class="muted" style="min-width:16px">${i + 1}</span>
        <div style="flex:1">
          <b>${esc(s.narration)}</b>
          <div class="muted" style="font-size:11.5px;direction:ltr;text-align:left">${esc(s.visualPrompt)}</div>
        </div>
        <span class="pill">${esc(String(s.seconds))}${L('ث', 's')}</span>
      </div>`).join('');

    statusEl.textContent = L('بننشئ المشروع…', 'Creating the project…');
    try {
      const created = await api.post('/api/projects', {
        title: `${name} — ${L(style.ar, style.en)}`,
        aspect,
        template: 'ads',
        scenes: scenes.map((s) => ({
          narration: s.narration, visualPrompt: s.visualPrompt, seconds: s.seconds,
          imageAssetId: s.imageAssetId, mode: s.imageAssetId ? 'image2video' : null,
        })),
      });
      const project = created.project;
      const settings = {
        musicVolume: 0.18,
        transitions: 'fade',
        grade: style.grade,
        format: 'ads',
        brand: { name, color: brandColor, textColor, logoUrl: logoUrl || null },
        product: { name, description },
        ads: { style: style.id, template: template.id, aspect, offer: offer || null },
        musicTracks: [{ name: style.music.replace(/\.mp3$/, ''), url: `audio/${style.music}`, start: 0, span: template.seconds * roles.length, volume: 0.18, loop: true }],
      };
      await api.put(`/api/projects/${project.id}`, {
        settings,
        scenes: scenes.map((s) => ({
          text: s.narration, subtitle: s.narration, prompt: s.visualPrompt,
          duration: s.seconds, imageUrl: s.imageUrl, imageAssetId: s.imageAssetId,
        })),
      });
      statusEl.textContent = `${L('اتعمل المشروع', 'Project created')} · ${scenes.length} ${L('لقطة', 'shots')}`;
      navigate(`/adbuild/${project.id}`);
    } catch (err) {
      statusEl.textContent = `${L('إنشاء المشروع فشل', 'Creating the project failed')}: ${err.message || err}`;
    }
  };

  return null;
}
