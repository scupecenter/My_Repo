## DS-4: the finance budgets settings use Button (no migration)

Settings > Finance > Budgets now builds its two buttons (remove a line, save) from the DS-4 `Button`, with the same test ids, disabled rules and look (save keeps its accent class). The scope label keeps its bare chip class because it has no tone classes to map. Saving still asks for a reason. No data or permission change.

### قرارات
- شاشة ميزانيات المالية في الإعدادات تستخدم مكوّن Button لأزرارها بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ وسم النطاق يبقى كما هو لأنه بلا درجة لونية. لا تغيير في البيانات أو الصلاحيات.
