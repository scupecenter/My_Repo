## 2026-12-08: قراءة حالة تسليم التشغيل والصيانة تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالة `om_handover_json()` (الهجرة 3330) ترفض الآن أي استدعاء بلا مستخدم. المسار الوحيد الذي يستدعيها هو صفحة الإعداد داخل جلسة مدير النظام، فلا يتغيّر شيء في الاستخدام.
- نفس الاسم والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: O&M handover state read needs a signed-in user
**Security**
- `om_handover_json()` (migration 3330) now refuses a call with no actor. Its only caller is the settings page inside a System Admin session, so nothing changes in use.
- Same name, owner and grants; no new table or key.
