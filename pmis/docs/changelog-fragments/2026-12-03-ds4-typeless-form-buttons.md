## DS-4: buttons in six form-bearing files use Button (no migration)

The delay periods card, register drawer, site snags card, manual items page, new site page and template mapping page each contain a form. Their other buttons (37 in total, including the triage send button and the template mapping tabs, whose priority is now chosen by a prop instead of a class string) are now the DS-4 `Button`. Every converted button sits outside the forms (checked by file structure), so the default `type="button"` matches the old behaviour. Same test ids, labels and handlers. No data or permission change.

### قرارات
- الأزرار الباقية في ستة ملفات فيها نماذج (فترات التأخير، درج السجل، ملاحظات الموقع، البنود اليدوية، موقع جديد، ربط القوالب) تستخدم مكوّن Button.

### تعديل
- كل الأزرار المحوّلة خارج النماذج فلا يتغيّر سلوك الإرسال؛ نفس معرّفات الاختبار ونفس المعالجات؛ لا تغيير في البيانات أو الصلاحيات.
