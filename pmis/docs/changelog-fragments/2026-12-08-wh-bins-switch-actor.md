## 2026-12-08: قراءة مفتاح خانة الرف في المخزن تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالتان `wh_bins_enabled()` و`wh_bins_settings_json()` (الهجرة 1491) ترفضان الآن أي استدعاء بلا مستخدم. كل من يستدعيهما (شاشة الإعداد وقائمة الخانات وباب الحفظ) يعمل داخل جلسة مستخدم.
- فحص القفل `ent_lock_check()` (الهجرة 1490) يقرأ مفتاح القفل بنفسه، فيبقى يعمل للكاتب الذي يعمل بلا جلسة بعد أن صارت `ent_lock_enabled()` تتطلب مستخدمًا (الهجرة 1470).
- نفس الأسماء والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Warehouse bins switch readers need a signed-in user
**Security**
- `wh_bins_enabled()` and `wh_bins_settings_json()` (migration 1491) now refuse a call with no actor. Every caller (the settings screen, the bin list and the save door) already runs inside a user session.
- The lock check `ent_lock_check()` (migration 1490) reads the lock switch itself, so a writer running with no session still works now that `ent_lock_enabled()` needs an actor (migration 1470).
- Same names, owner and grants; no new table or key.
