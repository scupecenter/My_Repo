## 2026-12-08: مسح إغلاق الوسوم في مُصيّر القوالب أسرع عند الحد الأقصى 3 ميغابايت
**أداء**
- في `library/render.ts` كان البحث عن إغلاق الوسم البعيد يُعاد من كل سطر طويل يفتح وسماً (زمن فوق خطي حتى حد 3 ميغابايت). صار البحث يُحفظ لكل نص ووسم ويُعاد استخدامه. الناتج مطابق تماماً (اختبار عشوائي من 30000 قالباً مقابل النسخة السابقة)، ولا تغيير في القواعد.
- EN: the far-close search in the template renderer is remembered per source text, so the 3 MB cap worst case (300-character lines, each opening a tag) takes about 50 ms instead of about 750 ms. Same output, same grammar.
