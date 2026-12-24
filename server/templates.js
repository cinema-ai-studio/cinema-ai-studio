// Project templates: each one opens a ready scene skeleton in the studio.
export const TEMPLATES = [
  {
    id: 'ad_30s',
    name: { ar: 'إعلان منتج ٣٠ ثانية', en: '30s product ad' },
    category: 'ads',
    aspect: '16:9',
    gradient: 'linear-gradient(135deg,#7c3aed,#2563eb)',
    scenes: [
      { text: 'لقطة افتتاحية: المنتج على طاولة خشبية، إضاءة دافئة، الكاميرا تقترب ببطء.', duration: 4 },
      { text: 'لقطة قريبة على التفاصيل، قطرة ماء على السطح، ضوء جانبي.', duration: 4 },
      { text: 'شخص يستخدم المنتج في مطبخ حديث، حركة سلسة.', duration: 4 },
      { text: 'لقطة ختامية: المنتج في المنتصف مع مساحة للنص والشعار.', duration: 4 },
    ],
  },
  {
    id: 'youtube_intro',
    name: { ar: 'مقدمة يوتيوب', en: 'YouTube intro' },
    category: 'youtube',
    aspect: '16:9',
    gradient: 'linear-gradient(135deg,#ef4444,#f59e0b)',
    scenes: [
      { text: 'شاشة سوداء تتفتح على ضوء بنفسجي، عنوان القناة يظهر.', duration: 3 },
      { text: 'مونتاج سريع لثلاث لقطات من محتوى القناة.', duration: 4 },
    ],
  },
  {
    id: 'tiktok_hook',
    name: { ar: 'هوك تيك توك', en: 'TikTok hook' },
    category: 'tiktok',
    aspect: '9:16',
    gradient: 'linear-gradient(135deg,#06b6d4,#8b5cf6)',
    scenes: [
      { text: 'لقطة رأسية سريعة: يد تفتح صندوقاً على طاولة، ضوء نيون.', duration: 3 },
      { text: 'وجه الشخص مندهش، كاميرا قريبة، حركة خفيفة.', duration: 3 },
      { text: 'المنتج يدور في الهواء بخلفية متدرجة.', duration: 3 },
    ],
  },
  {
    id: 'reels_lifestyle',
    name: { ar: 'ريلز لايف ستايل', en: 'Reels lifestyle' },
    category: 'reels',
    aspect: '9:16',
    gradient: 'linear-gradient(135deg,#f472b6,#a855f7)',
    scenes: [
      { text: 'مشهد صباحي: ستارة تتحرك مع ضوء الشمس، قهوة على الطاولة.', duration: 4 },
      { text: 'الشخص يمشي في شارع هادئ، كاميرا تتبعه من الخلف.', duration: 4 },
      { text: 'لقطة قريبة على الابتسامة والتفاصيل.', duration: 3 },
    ],
  },
  {
    id: 'cinematic_scene',
    name: { ar: 'مشهد سينمائي', en: 'Cinematic scene' },
    category: 'cinema',
    aspect: '21:9',
    gradient: 'linear-gradient(135deg,#0ea5e9,#111827)',
    scenes: [
      { text: 'مشهد واسع: مدينة في الليل تحت المطر، أضواء النيون تنعكس على الأسفلت.', duration: 5 },
      { text: 'لقطة متوسطة: شخص واقف تحت مظلة ينظر للسماء.', duration: 4 },
      { text: 'لقطة قريبة: قطرات المطر على الوجه، ضوء أزرق بارد.', duration: 3 },
    ],
  },
  {
    id: 'islamic_story',
    name: { ar: 'قصة قصيرة توعوية', en: 'Short awareness story' },
    category: 'story',
    aspect: '16:9',
    gradient: 'linear-gradient(135deg,#10b981,#0ea5e9)',
    scenes: [
      { text: 'مشهد هادي: غرفة نهارية، ضوء طبيعي، شخصية تجلس على السرير تفكر.', duration: 4 },
      { text: 'الشخصية تتحدث مع صديقتها، تعبيرات هادئة.', duration: 4 },
      { text: 'لقطة ختامية: نافذة تفتح على ضوء، سلام وطمأنينة.', duration: 4 },
    ],
  },
];
