## 2026-12-08: قراءة إعدادات أخطاء العميل تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالة `client_error_settings_json()` (الهجرة 9113) ترفض الآن أي استدعاء بلا مستخدم، كباقي أبواب أخطاء العميل. لا يغيّر ذلك سلوك أي مسار قائم: كل من يستدعيها (الإبلاغ، التنبيهات، حفظ الإعدادات) يعمل داخل جلسة مستخدم.
- نفس الاسم والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Client error settings read needs a signed-in user
**Security**
- `client_error_settings_json()` (migration 9113) now refuses a call with no actor, like the other client error doors. No existing path changes: every caller (report, alerts, save settings) already runs inside a user session.
- Same name, owner and grants; no new table or key.
