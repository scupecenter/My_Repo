## أمان: سحب صلاحيات الكتابة على جداول أقفال السجلات من pmis_app

- الجدولان `register_record_locks` و`register_column_locks` بلا RLS وكانت منحة `GRANT ALL TABLES` العامة في `app_grants.sql` تمنح pmis_app الكتابة عليهما؛ أضيف `REVOKE INSERT, UPDATE, DELETE, TRUNCATE` فتصبح الكتابة فقط عبر `reg_record_lock_set` و`reg_column_lock_set` (SECURITY DEFINER، مع التدقيق).
- يبقى SELECT لأن خدمة السجلات تقرأ `register_column_locks` مباشرة ولأن العرض `locks_open` (security invoker) يقرأ الجدولين.
- جناح أمان قاعدة البيانات: حالة جديدة RL-INV-10 (لا كتابة لـ pmis_app على الجدولين)، وأزيل الجدولان من قائمة الكتابة المسموحة في RL-INV-05 ومن استثناء RL-INV-06.
- لا ترحيل ولا مفتاح صلاحية ولا دور جديد.
