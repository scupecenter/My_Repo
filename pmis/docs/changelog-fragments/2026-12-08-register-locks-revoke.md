## 2026-12-08: سجلات الأقفال لا يكتبها التطبيق مباشرة (register lock tables are written only through their doors)
**أمان**
- جدولا `register_record_locks` و`register_column_locks` كانا يحصلان على INSERT وUPDATE وDELETE وTRUNCATE من المنحة العامة في `app_grants.sql`. سُحبت هذه الصلاحيات من `pmis_app` ويبقى SELECT؛ الكتابة فقط عبر دوال القفل. لا هجرة.
- EN: register_record_locks and register_column_locks got INSERT, UPDATE, DELETE and TRUNCATE from the blanket grant in app_grants.sql. These are now revoked from pmis_app (SELECT stays); writes go only through the lock functions. No migration.
- جدولا `intake_forms` و`intake_submissions` (نماذج الإدخال العامة وسجل تقديماتها): سُحبت كل صلاحيات `pmis_app` عليهما؛ الوصول فقط عبر دوال `intake_*`.
- EN: intake_forms and intake_submissions (public intake forms and their submission log): every privilege revoked from pmis_app; access only through the intake_* functions.
