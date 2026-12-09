## 2026-12-08 (الأبواب): دالة نتيجة الإشعار الفوري تطلب سياق المهمة الموقّع (بلا جدول جديد وبلا تغيير في الصلاحيات)
**أمان.** الدالة `push_mark` التي يسجّل بها المرسل نتيجة كل إشعار فوري صارت ترفض أي جلسة لا تحمل سياق مهمة `web_push` الموقّع. يفتح `PushService.sendDue` هذا السياق. تشديد فقط.

## 2026-12-08 (doors): the web push result function needs the signed job context (no new table, no permission change)
**Security.** `push_mark`, the function the sender uses to record the result of each push, now refuses any session that does not carry the signed `web_push` job context. `PushService.sendDue` opens that context. Tighten only.
