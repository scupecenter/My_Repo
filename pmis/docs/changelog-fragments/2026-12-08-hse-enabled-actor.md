## 2026-12-08: قراءة مفتاح وحدة حوادث الصحة والسلامة تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالة `hse_enabled()` (الهجرة 2300) ترفض الآن أي استدعاء بلا مستخدم. مهمة التنبيه بالإجراءات المتأخرة تعمل بلا جلسة، فصارت تقرأ المفتاح مباشرة داخل الدالة نفسها، فلا يتغيّر سلوكها.
- نفس الاسم والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: HSE module switch read needs a signed-in user
**Security**
- `hse_enabled()` (migration 2300) now refuses a call with no actor. The overdue-notice job runs with no session, so it reads the switch inline inside its own function and behaves as before.
- Same name, owner and grants; no new table or key.
