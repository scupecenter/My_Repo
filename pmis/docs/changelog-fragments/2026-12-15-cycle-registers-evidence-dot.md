EN: Break the registers -> site-master -> sites -> registers dependency cycle by moving the pure evidenceDot helper and its EvidenceDot type into a leaf module (site-master/evidence-dot.ts); the site-master service re-exports them unchanged and the registers service imports the leaf directly. No behaviour change.

AR:
كسر دورة الاعتماد بين السجلات والماستر والمواقع بنقل دالة نقطة الأدلة ونوعها إلى وحدة مستقلة، مع بقاء التصدير من خدمة الماستر كما هو واستيراد خدمة السجلات من الوحدة مباشرة. لا تغيير في السلوك.
