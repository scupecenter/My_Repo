## GitHub: كتّاب الـ webhook الأربعة يتحققون من المتصل

### أمان
- الدوال github_event_seen وgithub_event_mark وgithub_link_upsert وgithub_link_ci (SECURITY DEFINER) صارت ترفض أي استدعاء لا يحمل سياق الوظيفة الموقّع github_webhook (الترحيل 9398). الخدمة تفتح هذا السياق بعد التحقق من توقيع HMAC للتسليم فقط، ولا يستطيع دور التطبيق صنعه وحده.
- لم يكن ممكناً سحب EXECUTE من دور التطبيق لأن الـ webhook عام ويعمل بهذا الدور.
- السر المشفّر لمستودع GitHub لم يعد يخرج من دالة البحث بالاسم قبل التحقق من التوقيع (الترحيل 9399): تُرجع الدالة id وfull_name وactive فقط، ويُقرأ السر عبر github_repo_secret داخل سياق موقّع مستقل (github_webhook_lookup).
