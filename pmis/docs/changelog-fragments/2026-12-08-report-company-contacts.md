## إرسال إشعار التقرير إلى جهات اتصال الشركة (0.15.854)

## العربية

### إضافة
- مسار جديد `POST /reports/{key}/send-contacts`: إرسال إشعار نصي بالتقرير إلى جهات الاتصال المحفوظة للشركات. يحتاج المفتاح في الإعدادات > البيانات > التقارير (مطفأ افتراضيًا؛ 403 `action_forbidden` ما دام مطفأ، قبل تشغيل التقرير) وصلاحية عرض الشركات. جهات الاتصال فعّالة ولها بريد إلكتروني وتتبع شركة فعّالة (422 غير ذلك). الرسالة إشعار فقط: بلا أرقام وبلا ملف وبلا رابط. تحفظ الأرقام كلمظهر (snapshot) ويُقيد كل مرسل إليه. يطبَّق قفل التصدير.
- قراءة المفتاح وتبديله متاحان من مساري الإعداد (القراءة لكل مستخدم موقّع، والكتابة لمدير النظام مع سبب وIf-Match وقيد تدقيق)، والاستجابة تحمل ETag.

## English

### Added
- New path `POST /reports/{key}/send-contacts`: send a text notice of a report to saved company contacts. Needs the switch in Settings > Data > Reports (OFF by default; 403 `action_forbidden` while OFF, before the report is run) and view on Companies. Contacts are active, have an email address and belong to an active company (422 otherwise). The mail is a notice only, with no figures, no file and no link. The figures are saved as a snapshot and each contact is logged. The export lock applies.
- The switch has its own read/save routes (read for any signed-in user, write for a System Admin with reason, If-Match and audit); the response carries an ETag.
