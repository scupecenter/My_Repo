## DS-4: the changes and actions dashboard card uses StatusChip (no migration)

The changes-and-actions card of the operations dashboard now builds its five count chips (pending and approved changes, open, overdue and undated actions) from the DS-4 `StatusChip` (plain tone, the same bordered look), with the same test ids and the same numbers. The per-kind list items keep their chip classes because they are list items (`<li>`), not chip spans. No data or permission change.

### قرارات
- بطاقة التغييرات والإجراءات في لوحة العمليات تستخدم مكوّن StatusChip لشارات العدّ بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس الأرقام ونفس الشكل؛ عناصر قائمة الأنواع تبقى كما هي لأنها عناصر قائمة وليست شارات. لا تغيير في البيانات أو الصلاحيات.
