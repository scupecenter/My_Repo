# Operations automation: door checks (migration 9125)

The three doors of the operations top-ups that had no check of their own (the run journal write, the run
lookup and the operations settings read) now require an administrator or an admin.settings delegate, and
the settings sandbox checks the shape of a proposed value. No new permission, table or grant.

## العربية

أصبحت الأبواب الثلاثة في إضافات التشغيل التي لم يكن لها فحص خاص (تسجيل التشغيل، البحث عن نتيجة تشغيل،
وقراءة إعدادات التشغيل) تتطلب مدير النظام أو مفوّضاً لصلاحية إعدادات الإدارة، ويتحقق صندوق الإعدادات
من شكل القيمة المقترحة. لا صلاحية جديدة ولا جدول جديد ولا منح جديد.
