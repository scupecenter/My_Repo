## DS-4: the report builder uses Button (no migration)

The report builder (Reports > build) now builds its six `.btn` buttons (new report, column up and down, save, run, schedule) from the DS-4 `Button`, with the same test ids, aria labels, disabled rules and look. The saved-view list items keep their custom classes because they are not `.btn` buttons. No data or permission change.

### قرارات
- شاشة بناء التقارير تستخدم مكوّن Button لأزرارها بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ عناصر قائمة التقارير المحفوظة تبقى كما هي لأنها ليست أزرار btn. لا تغيير في البيانات أو الصلاحيات.
