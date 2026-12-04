## DS-4: the dashboard share dialog and share list use Button (no migration)

The share trigger, the create/cancel/copy/close buttons of the share dialog, and the revoke button and revoke confirm dialog buttons are now the DS-4 `Button` (primary for create and confirm, ghost for the row revoke), with the same test ids, labels and actions. None of them sat inside a form, so the default `type="button"` changes nothing. No data or permission change.

### قرارات
- مكوّن مشاركة اللوحة يستخدم مكوّن Button لكل أزراره بدل الأصناف مباشرة.

### تعديل
- نفس معرّفات الاختبار ونفس السلوك؛ لا توجد نماذج حول هذه الأزرار؛ لا تغيير في البيانات أو الصلاحيات.
