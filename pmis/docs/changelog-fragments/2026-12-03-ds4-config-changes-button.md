## DS-4: the config changes log uses Button (no migration)

Settings > Config changes now builds its load-more button from the DS-4 `Button`, with the same test id, disabled rule and look. The record id label keeps its classes because its `bg-card2` with mono font has no exact `StatusChip` tone. No data or permission change.

### قرارات
- سجل تغييرات الإعدادات يستخدم مكوّن Button لزر تحميل المزيد بدل الأصناف مباشرة.

### تعديل
- نفس معرّف الاختبار ونفس الشكل؛ وسم معرّف السجل يبقى كما هو لأن تنسيقه لا مقابل له في StatusChip. لا تغيير في البيانات أو الصلاحيات.
