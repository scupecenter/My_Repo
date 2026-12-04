## DS-4: the media library uses Button and StatusChip (no migration)

The media library now builds its nine buttons (view, download, pick all, compare, export, clear filters, load more) from the DS-4 `Button`, and the far-from-site and archived-state chips from `StatusChip` (late and lock tones), with the same test ids, aria labels, disabled rules and look. The record links and the settings link keep their button classes because they are links; the panorama and drone kind chips keep their accent-soft classes (no matching tone); the thumbnail tile keeps its custom classes. No data or permission change.

### قرارات
- مكتبة الوسائط تستخدم مكوّن Button لأزرارها وStatusChip لشارتي البعد عن الموقع وحالة الأرشيف بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس قواعد التعطيل ونفس الشكل؛ الروابط تبقى كما هي لأنها روابط، وشارات النوع (بانوراما/طائرة) تبقى لأن لونها لا مقابل له في StatusChip. لا تغيير في البيانات أو الصلاحيات.
