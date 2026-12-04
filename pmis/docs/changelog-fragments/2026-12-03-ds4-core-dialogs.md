## DS-4: shared form dialog and unsaved-changes dialog use Button (no migration)

The buttons in the shared `FormDialog` (cancel and submit, with the danger variant) and in the unsaved-changes dialog (stay, discard, save) are now the DS-4 `Button`. The priority comes from a prop, and the default `type="button"` matches the old behaviour. Same test ids, labels, titles and handlers, so every screen that uses these dialogs behaves as before. No data or permission change.

### قرارات
- أزرار نافذة النموذج المشتركة ونافذة التغييرات غير المحفوظة تستخدم مكوّن Button.

### تعديل
- نفس معرّفات الاختبار والعناوين والمعالجات؛ لا تغيير في البيانات أو الصلاحيات.
