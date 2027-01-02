## DS-4: the remaining plain, primary, danger and ghost buttons use Button (no migration)

The remaining `.btn`, `btn-primary`, `btn-danger`, `btn-ghost` and `btn-accent` buttons in shared components and non-security pages (674 buttons in 224 files) are now the DS-4 `Button` with the matching priority; extra classes stay in `className`. Buttons with no `type` in a file that contains a form were not converted automatically (listed in the PR). Security screens, the core dialogs and the table internals were not touched. Same test ids, labels and handlers. No data or permission change.

### قرارات
- بقية الأزرار (العادية والأساسية والخطرة والشفافة وذات اللون المميّز) في المكوّنات المشتركة والصفحات غير الأمنية تستخدم مكوّن Button بالأولوية المطابقة.

### تعديل
- نفس معرّفات الاختبار ونفس المعالجات ونفس الشكل؛ الأزرار بلا type داخل ملفات فيها نماذج لم تُحوَّل آلياً؛ شاشات الأمان والحوارات الأساسية وجداول StandardTable لم تُمَسّ؛ لا تغيير في البيانات أو الصلاحيات.
