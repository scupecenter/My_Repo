## DS-4: the issue task map settings use Button (no migration)

Settings > Issue task map now builds its three buttons (edit, cancel, save) from the DS-4 `Button`, with the same test ids, disabled rules and look (save keeps its accent class). The status banner keeps its chip classes because it is a paragraph with a status role, not a chip span. No data or permission change.

### قرارات
- شاشة ربط البلاغات بالمهام في الإعدادات تستخدم مكوّن Button لأزرارها بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ شريط الحالة يبقى كما هو لأنه فقرة حالة وليس شارة. لا تغيير في البيانات أو الصلاحيات.
