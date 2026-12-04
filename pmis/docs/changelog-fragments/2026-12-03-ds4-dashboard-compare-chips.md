## DS-4: the comparison card uses StatusChip for the best/worst markers (no migration)

The regions-vs-contractors comparison card of the operations dashboard now builds its "best region" and "worst contractor" chips from the DS-4 `StatusChip` (plain and late tones, the same look), with the same test ids. The per-party level chip stays as it is because its "ok" level uses a plain card background that has no exact DS-4 tone. No data or permission change.

### قرارات
- بطاقة مقارنة المناطق والمقاولين في لوحة العمليات تستخدم مكوّن StatusChip لشارتَي الأفضل والأسوأ بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس الشكل؛ شارة مستوى كل مقاول تبقى كما هي لعدم وجود درجة مطابقة لمستوى ok؛ لا تغيير في البيانات أو الصلاحيات.
