## 2026-12-08: قراءة مفاتيح قفل المواقع والمستندات وخيارات القراءة الضوئية تتطلب مستخدمًا مسجّلًا
**أمان**
- الدوال `ent_lock_enabled()` و`ent_lock_settings_json()` (الهجرة 1470) ترفض الآن أي استدعاء بلا مستخدم. فحص القفل `ent_lock_check()` يقرأ المفتاح بنفسه فيبقى يعمل للكاتب الذي يعمل بلا جلسة.
- الدالة `document_ocr_config()` (الهجرة 1471) تقبل جلسة مستخدم مسجّل أو سياق مهمة القراءة الضوئية الموقّع (`document_ocr`) فقط. المهمة الدورية صارت تفتح هذا السياق قبل قراءة الإعداد والملفات المنتظرة، فلا يتغيّر سلوكها.
- نفس الأسماء والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Lock and OCR switch readers need a signed-in user
**Security**
- `ent_lock_enabled()` and `ent_lock_settings_json()` (migration 1470) now refuse a call with no actor. The lock check `ent_lock_check()` reads the switch itself, so a writer running with no session still works.
- `document_ocr_config()` (migration 1471) answers only a signed-in session or the signed context of the OCR job (`document_ocr`). The timer job now opens that context before it reads the config and the pending files, so its behavior is unchanged.
- Same names, owner and grants; no new table or key.
