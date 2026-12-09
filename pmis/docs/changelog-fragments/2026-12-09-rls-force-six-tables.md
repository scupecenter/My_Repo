## أمن الصفوف القسري على ستة جداول (P-25)

### أمان
- تفعيل FORCE ROW LEVEL SECURITY على `access_requests` و`dashboard_share_links` و`entity_aliases` و`intake_staged` و`register_header_aliases` و`site_weather` — كان أمن الصفوف مفعلاً دون قسر، والآن يسري على مالك الجدول أيضاً كباقي المخطط. لا تغيير في أي مسار وصول: دوال الباب تحمل BYPASSRLS ومالك الجداول هو المثبت. التهجير 9565 مع مرآة مطابقة في db/sql.
