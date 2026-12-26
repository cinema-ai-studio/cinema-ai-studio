// Lip Sync Engine: a separate engine, on purpose.
// Moving the mouth in time with the Arabic voice track is not something the free animation provider
// does, so it lives here as its own locked unit instead of a note inside the animation engine: the
// section exists, its provider and price are named, and it turns on the day a key exists. Nothing here
// pretends to work without a provider.

import { api } from '../api.js?v=my52gjy6';
import { esc } from '../ui.js?v=my52gjy6';
import { getLocale } from '../i18n.js?v=my52gjy6';

const L = (ar, en) => (getLocale() === 'ar' ? ar : en);

export async function renderLipsync(ctx) {
  const { view } = ctx;
  const data = await api.get('/api/lipsync/providers').catch(() => ({ providers: [], ready: false }));
  const providers = data.providers || [];
  const anyReady = providers.some((p) => p.ready);

  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Lip Sync Engine</h1>
        <p class="muted">${esc(L('محرك مزامنة الشفايف: يحرّك فم الشخصية على التعليق الصوتي العربي بالثانية. محرك مستقل عن محرك التحريك — مش بيوقف شغله ولا بيتأثر بيه.',
          'The lip sync engine: moves the character mouth in time with the Arabic voiceover. Separate from the animation engine, so it neither blocks it nor depends on it.'))}</p>
      </div>
      <span class="tag" style="border-color:${anyReady ? '#7ee2a8' : '#ff8f8f'};color:${anyReady ? '#7ee2a8' : '#ff8f8f'}">
        ${esc(anyReady ? L('جاهز', 'Ready') : L('مقفول — محتاج مفتاح', 'Locked — needs a key'))}
      </span>
    </div>

    <div class="notice" style="border-color:${anyReady ? '#7ee2a8' : '#ff8f8f'};margin-bottom:14px">
      <b>${esc(anyReady ? L('المزوّد متصل، المحرك يقدر يشتغل على المشاهد اللي عندها صوت.', 'A provider is connected, so the engine can run on scenes that have a voice track.')
        : L('المحرك مبني ومكانه موجود، بس مفيش مزوّد شغال. مفيش مزوّد مجاني لمزامنة الشفايف بالعربي — كلهم بفلوس لكل ثانية.',
          'The engine is built and in place, but no provider is active. There is no free provider for Arabic lip sync; all of them charge per second.'))}</b>
    </div>

    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 8px">${esc(L('المزوّدون', 'Providers'))}</h3>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
        ${providers.map((p) => `
          <div class="card" style="margin:0;border-color:${p.ready ? '#7ee2a8' : '#3a3a46'}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <b>${esc(p.name.en)}</b>
              <span class="tag" style="border-color:${p.ready ? '#7ee2a8' : '#ff8f8f'};color:${p.ready ? '#7ee2a8' : '#ff8f8f'}">${esc(p.ready ? L('جاهز', 'Ready') : L('محتاج مفتاح', 'Needs key'))}</span>
            </div>
            <div style="font-size:12.5px;color:var(--muted)">
              <div>${esc(L('سعر الثانية', 'Per second'))}: <b>$${p.perSecond}</b></div>
              <div>${esc(L('مشهد ٤ ثواني', 'A 4 s scene'))}: <b>~$${(p.perSecond * 4).toFixed(2)}</b></div>
              <div>${esc(L('خطة المزوّد', 'Provider plan'))}: $${p.planMonthly}${esc(L('/شهر', '/month'))}</div>
              <div style="margin-top:6px">${esc(L('المفتاح المطلوب', 'Key needed'))}: <code>${esc(p.secret)}</code></div>
              <div style="margin-top:4px"><a href="${esc(p.source)}" target="_blank" rel="noopener">${esc(L('صفحة الأسعار', 'Pricing page'))}</a></div>
            </div>
          </div>`).join('')}
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 8px">${esc(L('إزاي هيشتغل لما يتفعّل', 'How it runs once it is enabled'))}</h3>
      <ol style="margin:0;padding-inline-start:20px;font-size:13.5px;line-height:1.9">
        <li>${esc(L('المشهد يكون متحرك في محرك التحريك وعنده تعليق صوتي عربي.', 'The scene is animated in the animation engine and has an Arabic voiceover.'))}</li>
        <li>${esc(L('المحرك يبعت الفيديو + الصوت للمزوّد ويرجّع نسخة فمها متزامن.', 'The engine sends the clip plus the audio to the provider and gets back a version with the mouth in sync.'))}</li>
        <li>${esc(L('النسخة المتزامنة تتحفظ على المشهد وتاخد مكانها في الفيلم، والنسخة الأصلية تفضل محفوظة.', 'The synced version is saved on the scene and takes its place in the film; the original stays saved.'))}</li>
      </ol>
      <p class="muted" style="font-size:12.5px;margin-top:8px">${esc(L('الكريدت مش بيتخصم لو المزوّد فشل أو رفض — بيتخصم بس لما يرجّع فيديو حقيقي.',
        'Credits are never charged when the provider fails or refuses; they are charged only when a real video comes back.'))}</p>
    </div>

    <div class="card">
      <h3 style="margin:0 0 6px">${esc(L('ليه مقفول دلوقتي', 'Why it is locked now'))}</h3>
      <p class="muted" style="font-size:13px;margin:0">
        ${esc(L('مفيش مزوّد مجاني لمزامنة الشفايف بالعربي. عشان كده المحرك ظاهر ومبني، ومقفول بسبب المفتاح مش بسبب إنه مش موجود: أول ما تحطي مفتاح المزوّد، نفس الصفحة تبقى شغالة.',
          'No free provider does Arabic lip sync. That is why the engine is visible and built, and locked for a missing key rather than missing: the moment a provider key exists, this same page runs.'))}
      </p>
      <a class="btn" style="margin-top:10px" href="#/settings">${esc(L('إعدادات المزوّدين', 'Provider settings'))}</a>
      <a class="btn" style="margin-top:10px;margin-inline-start:8px" href="#/animate">${esc(L('محرك التحريك', 'Animation engine'))}</a>
    </div>
  `;
  return null;
}
