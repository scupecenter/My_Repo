## DS-4: the settings pages use Button accent priority for their save/apply buttons (no migration)

The accent save, apply, add and publish buttons across the settings pages (88 buttons in 75 files, studio pages included) are now the DS-4 `Button` with the `accent` priority, with the same test ids, labels, handlers and look. The security-related settings screens (security locks and pages, passkeys, new device code, API tokens, guest and support access, access explanation, login page, structure policy, team scope match) were not touched. A button that had no `type` and sat outside a form now has the default `type="button"`; the one form button (link trigger add) keeps `type="submit"`. No data or permission change.

### قرارات
- أزرار الحفظ والتطبيق والإضافة والنشر ذات اللون المميّز في صفحات الإعدادات تستخدم مكوّن Button بأولوية accent بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس المعالجات ونفس الشكل؛ شاشات الأمان لم تُمَسّ؛ لا تغيير في البيانات أو الصلاحيات.
