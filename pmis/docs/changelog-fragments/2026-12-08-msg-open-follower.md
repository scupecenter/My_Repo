## 2026-12-08: المراسلة المفتوحة تتبع القاعدة (#1920/#2230) بدل نسخة ثانية
**تعديل**
- الهجرة 8056 صارت تابعة للقاعدة 2100/2110: لا تنشئ جداول الرسائل ولا تكرر دوال المفتاح؛ تضيف فقط فحوص المستخدم على قارئي المفتاح، وسقف المرفقات غير المرسلة (25 ميجابايت و20 ملفًا)، وفحص رؤية السجل المربوط، وتنظيف المرفقات القديمة، وبابَي الإرسال الموحدين (الإشارات والمرفقات والروابط) فوق أبواب القاعدة مع قواعد القنوات.
- الهجرة 4256 (الإشارات @ ورفع الملفات) تستخدم جدول المرفقات من القاعدة (`uploaded_by`, `thread_id`) ولا تنشئه.
- بلا جداول جديدة وبلا صلاحيات أو مفاتيح جديدة.

## 2026-12-08: Open messaging follows the base (#1920/#2230) instead of a second copy
**Changed**
- Migration 8056 is now a follower of 2100/2110: it creates no messaging table and repeats no switch function. It only adds the actor checks on the two flag readers, the cap on unsent uploads (25 MB, 20 files), the view check on a linked record, the purge of stale unsent uploads, and the two union send doors (mentions, attachments and links) over the base doors, with the channel rules.
- Migration 4256 (@mentions and file uploads) uses the base message_attachments table (`uploaded_by`, `thread_id`) and does not create it.
- No new table, permission key or grant.
