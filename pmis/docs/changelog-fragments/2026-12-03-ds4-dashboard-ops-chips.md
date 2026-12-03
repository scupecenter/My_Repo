## DS-4: the main operations dashboard card uses StatusChip (no migration)

The main operations dashboard card now builds its four count chips (open orders, purchase requests waiting, purchase orders waiting, sites short) from the DS-4 `StatusChip` (plain tone, the same bordered look), with the same test ids and the same numbers. The draft-order links keep their button classes because they are links (`<Link>`), not buttons. No data or permission change.

### قرارات
- البطاقة الرئيسية في لوحة العمليات تستخدم مكوّن StatusChip لشارات العدّ بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس الأرقام ونفس الشكل؛ روابط المسودات تبقى كما هي لأنها روابط وليست أزراراً. لا تغيير في البيانات أو الصلاحيات.
