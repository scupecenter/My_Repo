## تشديد صلاحيات pmis_app على التكاملات الواردة والويكي (N-IB)

- جداول التكاملات الواردة `inbound_sources` و`inbound_keys` و`inbound_requests` بلا RLS وكانت منحة `GRANT ALL TABLES` العامة في `app_grants.sql` تعيد منحها كلها لـ pmis_app؛ أضيف `REVOKE ALL` عليها فيصبح غياب المنحة هو الحماية، والوصول فقط عبر دوال `inbound_*` و`admin_inbound_*` (SECURITY DEFINER).
- جداول الويكي `wiki_pages` و`wiki_page_versions` و`wiki_page_sites`: سحب INSERT وUPDATE وDELETE وTRUNCATE من pmis_app (الكتابة فقط عبر دوال `wiki_*`)؛ يبقى SELECT لأن قائمة الصفحات تقرأ الجدول مباشرة.
- توسيع جناح أمان قاعدة البيانات: حالتا RL-INV-01 وRL-INV-02 تسردان جداول التكاملات الواردة كجداول مغلقة بلا RLS وبلا منحة، وحالتان جديدتان RL-INV-08 (لا منحة إطلاقاً لـ pmis_app على جداول التكاملات الواردة) وRL-INV-09 (لا كتابة لـ pmis_app على جداول الويكي).
