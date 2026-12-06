## DS-4: tab, filter and action buttons in settings, register and shared files use Button (no migration)

The button-class buttons in the register type tabs, daily plan, delegation, calendar settings, view log, studio add menu, media compare, assign dialog, photo annotation, batch review, structure policy card and follow button are now the DS-4 `Button`. The active state is chosen by a priority prop instead of a class string, the default `type="button"` matches the old behaviour, and test ids, labels and handlers are unchanged. Security settings, sign-in pages, access administration screens, StandardTable and TableKit are left unchanged. No data or permission change.

### قرارات
- أزرار التبويب والتصفية والإجراءات في الإعدادات والسجلات والملفات المشتركة تستخدم مكوّن Button.

### تعديل
- نفس معرّفات الاختبار والمعالجات؛ شاشات الأمان وتسجيل الدخول وإدارة الصلاحيات وStandardTable وTableKit بلا تغيير.
