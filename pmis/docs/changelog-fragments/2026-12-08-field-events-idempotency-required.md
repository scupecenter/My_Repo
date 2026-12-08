## 2026-12-08 (SEC-PL-3404): Idempotency-Key required on the field-events door
**Security fix (Low).** The field-events door (`POST /sites/{site_id}/field-events`) now requires the Idempotency-Key header and answers 400 without it, so a queued field event can never sync twice after a lost answer. The field queue already sends the action id as the key, so nothing changes in the app. Contract 0.15.3404 updated (required header, 400 response).

## العربية
**إصلاح أمني (منخفض).** باب الأحداث الميدانية (`POST /sites/{site_id}/field-events`) صار يشترط ترويسة Idempotency-Key ويرد 400 بدونها، حتى لا يتكرر الحدث الميداني المؤجَّل عند المزامنة بعد ضياع الرد. قائمة الميدان ترسل أصلًا معرّف الإجراء مفتاحًا، فلا يتغير شيء في التطبيق. حُدّث العقد 0.15.3404 (الترويسة إلزامية، ورد 400).
