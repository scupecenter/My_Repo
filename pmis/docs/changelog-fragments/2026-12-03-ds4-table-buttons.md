## DS-4: shared table buttons use Button (no migration)

The button-class buttons in the shared table kit (columns menu, density options, reset columns, clear filter, clear all filter chips, filter toggle) and the standard table "load more" button are now the DS-4 `Button`. Active states keep their accent-soft background through `className`, the default `type="button"` matches the old behaviour, and test ids, roles, aria attributes and handlers are unchanged. The column menu items, the move and resize icon buttons, the chip remove buttons and the column menu trigger keep their own look and stay native buttons. No data or permission change.

### قرارات
- أزرار الجداول المشتركة (قائمة الأعمدة، الكثافة، إعادة الضبط، مسح التصفية، زر المزيد) تستخدم مكوّن Button.

### تعديل
- نفس معرّفات الاختبار والأدوار والمعالجات؛ أزرار الأيقونات وعناصر القائمة تبقى كما هي.
