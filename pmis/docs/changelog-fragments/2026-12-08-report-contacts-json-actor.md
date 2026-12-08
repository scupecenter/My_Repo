## 2026-12-08: قراءة إعداد إرسال التقارير إلى جهات اتصال الشركات تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالة `report_contacts_json()` (الهجرة 1113) ترفض الآن أي استدعاء بلا مستخدم. كل من يستدعيها (قراءة الإعداد وحفظه والمعاينة والإرسال) يعمل داخل جلسة مستخدم، فلا يتغيّر شيء في الاستخدام.
- نفس الاسم والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Reports-to-company-contacts setting read needs a signed-in user
**Security**
- `report_contacts_json()` (migration 1113) now refuses a call with no actor. Every caller (read and save the setting, preview, send) already runs inside a user session, so nothing changes in use.
- Same name, owner and grants; no new table or key.
