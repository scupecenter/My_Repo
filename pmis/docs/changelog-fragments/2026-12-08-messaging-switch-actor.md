## 2026-12-08: قراءة مفتاح المراسلة المفتوحة تتطلب مستخدمًا مسجّلًا
**أمان**
- الدالتان `messaging_features()` و`messaging_open()` (الهجرة 8056) ترفضان الآن أي استدعاء بلا مستخدم. كل من يستدعيهما (شاشة الرسائل وأبواب إرسال الرسائل والرد) يعمل داخل جلسة مستخدم، فلا يتغيّر شيء في الاستخدام.
- نفس الأسماء والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Messaging switch readers need a signed-in user
**Security**
- `messaging_features()` and `messaging_open()` (migration 8056) now refuse a call with no actor. Every caller (the messages screen and the send, reply and read doors) already runs inside a user session, so nothing changes in use.
- Same names, owner and grants; no new table or key.
