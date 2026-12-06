## DS-4: the phase dashboard card uses StatusChip (no migration)

The phase card of the operations dashboard now builds its four chips (total sites, on air, monthly target, and the nested manual-source marker) from the DS-4 `StatusChip` (plain tone, the same bordered look), with the same test ids, titles and numbers. No data or permission change.

### قرارات
- بطاقة المرحلة في لوحة العمليات تستخدم مكوّن StatusChip لشاراتها بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس الأرقام ونفس الشكل (شارة بإطار)؛ لا تغيير في البيانات أو الصلاحيات.
