## 2026-12-10: بناء حوكمة الكتابة بالذكاء الاصطناعي

**البناء:** نُفّذت طبقة الحوكمة فوق جانب الكتابة (2020) بعد اعتماد التصميم وحسم الأسئلة الخمسة بالتوصيات المسجلة. كل شيء يبقى مطفأ افتراضياً.

**المراحل والسماحيات:** كل نطاق يكتسب طوراً (مطفأ/تجريبي/عام) مع قائمة أشخاص للتجريبي، وقوائم سماح للمزودات والنماذج — القائمة الفارغة لا تسمح بشيء.

**الحفظ الثنائي:** أي تغيير مُرخّص (نحو التشغيل أو التوسيع) يُرحَّل مؤقتاً ويطبّقه مدير ai ثانٍ عبر باب تأكيد مستقل؛ التشديد يطبَّق فوراً دائماً حتى أثناء وقف الشذوذ.

**وقف الشذوذ:** بوابة الكتابة تراقب حركة الكتابات وتطفئ الكتابة بنفسها عند تجاوز العتبات (مرفوضات الساعة، حصة الشخص، ساعات الراحة، تتابع أخطاء المزود) مع سطر تدقيق وإشعار لمديري النظام.

**سجل المراجعات:** جدول مراجعات الحوكمة الشهرية (KEEP، RLS قسري، منحة pmis_reset_owner، مستثنى من المسح) وباب تسجيل المراجعة.

**باب الحالة:** أعمار المفاتيح مع استحقاق التدوير (90 يوماً)، التغيير المرحَّل، آخر مراجعة، عدّادات المقترحات الأسبوعية وأعلى أسباب الرفض.

Write governance gains `proposal_ttl_hours` (1..168, default 24; stale proposals expire in the retention sweep), `maker_checker_scopes` (default status moves and documents: a second `ai.write` holder must confirm even while the global second-approver switch is off) and `require_reason` for approve/reject decisions. A region-scoped `ai.write` right may propose and decide; execution still runs as the asker through the domain doors. Relaxing any of these is a two-admin staged save.
