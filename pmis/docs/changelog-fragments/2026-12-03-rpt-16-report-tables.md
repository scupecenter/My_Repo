## RPT-16: أقل صلاحية لجداول التقارير

### أمان
- جدولا جهات الإرسال والروابط العامة للتقارير (1871 و1872): أمان الصفوف إلزامي حتى على المالك، ولا صلاحية لدور التطبيق ولا للعموم، والوصول عبر الأبواب فقط.
- كل إدراج أو تغيير حالة لجهة اتصال في سجل التدقيق.
- المفاتيح تبقى مغلقة افتراضيا ولا يغيرها إلا المدير بسبب مكتوب.

### تعديل
- تشغيل التقرير يمرر حد الصفوف كنص، وإلغاء الرابط يقرأ نتيجة فارغة بشكل صحيح.

## RPT-16: least privilege on the report tables

### Security
- The company-contact notice table and the public report link table (1871, 1872): row security is forced even for the owner, no rights for the application role or PUBLIC, access only through the doors.
- Each contact row inserted or changed in status is audited.
- The switches stay OFF by default and only an admin changes them, with a reason.

### Changed
- A report run passes its row limit as text; revoking a link reads its empty result correctly.
