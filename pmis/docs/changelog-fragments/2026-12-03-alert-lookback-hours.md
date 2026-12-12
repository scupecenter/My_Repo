## Settings: the failed-jobs lookback is now an operational limit

The admin alerts strip looked back a hardcoded 24 hours for failed job runs; that is now the limit `jobs.alert_lookback_hours` in Settings > Security > Limits (default 24, the number the code used before). The Online-now sessions listing also stopped using its own hardcoded 8 hours and now reads the session idle setting, the same number the session validity check reads. A change to either applies within 30 seconds.

## الإعدادات: مدة البحث عن المهام الفاشلة أصبحت حدًا تشغيليًا

كان شريط تنبيهات المدير يبحث 24 ساعة ثابتة في الشيفرة عن تشغيلات المهام الفاشلة؛ أصبح ذلك الحد jobs.alert_lookback_hours في الإعدادات > الأمان > الحدود (الافتراضي 24). كما توقفت قائمة الجلسات الحالية عن استخدام 8 ساعات ثابتة وأصبحت تقرأ إعداد خمول الجلسة نفسه الذي تقرأه صلاحية الجلسة.
