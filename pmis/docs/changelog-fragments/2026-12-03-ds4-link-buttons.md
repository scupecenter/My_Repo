## DS-4: last link-styled and cancel buttons use Button (no migration)

Three links styled as buttons (as-built items back link, two library forms links) now use `Button` with its link variant, and the two cancel buttons on the profile page use `Button`. Same routes, labels, handlers and layout classes; the default `type="button"` matches the old behaviour. The approval levels list keeps its `li` chip, because the DS-4 `StatusChip` is a span and an `li` cannot be swapped without changing the list markup. No data or permission change.

### قرارات
- الروابط الشكلية بزر وأزرار الإلغاء في صفحة الملف الشخصي تستخدم مكوّن Button.

### تعديل
- نفس المسارات والعناوين والمعالجات؛ عنصر li في مستويات الاعتماد يبقى كما هو.
