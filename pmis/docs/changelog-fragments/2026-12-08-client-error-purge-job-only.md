## 2026-12-08: حذف أخطاء العميل القديمة يعمل داخل مهمة الخلفية فقط
**أمان**
- الباب `client_error_purge()` كان يستطيع أي جلسة مسجّلة تنفيذه وحذف تقارير وتنبيهات أخطاء العميل الأقدم من مدة الاحتفاظ. الآن يرفض أي استدعاء لا يحمل سياق مهمة موقّعًا باسم `client_error_purge`، ومهمة التنظيف اليومية تعمل كما كانت وصار لها سجل تشغيل باسمها (الهجرة 9364).
- نفس الاسم والمالك والصلاحيات؛ لا جداول ولا مفاتيح جديدة.

## 2026-12-08: Old client error purge runs only as its own named job
**Security**
- `client_error_purge()` was callable by any signed-in session and could delete client error reports and alerts older than the retention. It now refuses a call unless the signed context is a job named `client_error_purge` (migration 9364). The daily purge runs it as its own recorded job.
- Same name, owner and grants; no new table or key.
