## DS-4: the invoices, warehouse and stale-items dashboard card uses StatusChip (no migration)

The level-4 operations dashboard card (open and overdue invoices, warehouse pending counts, stale items) now builds its seven count chips from the DS-4 `StatusChip` (plain tone, the same bordered look), with the same test ids and the same numbers. No data or permission change.

### قرارات
- بطاقة الفواتير والمخزون والعناصر الراكدة في لوحة العمليات تستخدم مكوّن StatusChip لشارات العدّ بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس الأرقام ونفس الشكل (شارة بإطار)؛ لا تغيير في البيانات أو الصلاحيات.
