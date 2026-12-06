## DS-4: toggle, tab and tool buttons in 20 files use Button (no migration)

Native buttons in 20 files (site documents toggles, notification panel tabs, calendar grid views, dictate button, dashboard tabs, roles, inbox, layout panel, site map, data hub settings, drawer frame, workflow conditions, nav gadgets, record tools, export dialog and CSV button, screen settings link, upload staging, related records, template changes) are now the DS-4 `Button`. The priority comes from a prop instead of a class string, extra classes move to `className`, and the default `type="button"` matches the old behaviour. Same test ids, labels and handlers. Register tab buttons, TableKit buttons and security screens are left unchanged. No data or permission change.

### قرارات
- أزرار التبديل والتبويب والأدوات في عشرين ملفاً تستخدم مكوّن Button.

### تعديل
- نفس معرّفات الاختبار ونفس المعالجات؛ لا تغيير في البيانات أو الصلاحيات.
