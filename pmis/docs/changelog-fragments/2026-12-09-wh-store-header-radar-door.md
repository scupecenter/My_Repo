## 2026-12-09 (تعديل وأمان): ترقيم الهجرة 9492، استعادة المخزن في رأس مستند المستودع وباب رادار الصلاحية
**تعديل.** الهجرة 3822 (الدفعات بتاريخ انتهاء) أعادت كتابة الدالة `wh_create_movement` كاملة بعد أن كانت الهجرة 1594 قد عدّلت رأس الإدخال فيها ليحمل المخزن. الهجرة 9492 تعيد ذلك التعديل بالعلامة نفسها (`wh_movement_store`) ولا تفعل شيئا حين لا توجد الدالة `wh_movement_store()`. لا جدول جديد ولا تغيير في العقد.
**أمان.** الدالة `expiry_radar_notify` (ممنوحة للتطبيق وتكتب الإشعارات) صار لها باب داخلي: مستخدم مسجَّل الدخول، أو مهمة `expiry_radar` الموقَّعة، ولا أحد غيرهما. لا صلاحية جديدة ولا منح جديد.

English: migration 9492 re-applies the per-store header patch of 1594 to `wh_create_movement` after 3822 rewrote the function, and adds an in-body door to `expiry_radar_notify` (a signed-in actor or the signed `expiry_radar` job). No table, grant or permission key.
