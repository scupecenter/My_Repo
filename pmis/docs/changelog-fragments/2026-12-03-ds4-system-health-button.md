## DS-4: the system health settings use Button (no migration)

Settings > Data > System health now builds its refresh button from the DS-4 `Button`, with the same test id, aria label and look. The health status chips keep their classes because they use a health-specific colour palette (ok / degraded / down / unknown) that has no matching `StatusChip` tone. No data or permission change.

### قرارات
- شاشة صحة النظام في الإعدادات تستخدم مكوّن Button لزر التحديث بدل الأصناف مباشرة.

### تعديل
- نفس معرّف الاختبار ونفس الشكل؛ شارات الحالة تبقى كما هي لأنها تستخدم ألواناً خاصة بالصحة لا مقابل لها في StatusChip. لا تغيير في البيانات أو الصلاحيات.
