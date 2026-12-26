-- OM8 (999753): audit pack tables are FORCE RLS, evidence delete-blocked;
-- packs are system-data only (PDF/Excel/CSV stored), TCO names currency,
-- period and missing prices, telemetry display rides om_tco_summary.
SELECT 'om_audit_packs' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_audit_packs';
SELECT 'om_audit_pack_downloads' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_audit_pack_downloads';
SELECT 'pdf_xlsx_columns' AS t, count(*) FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'om_audit_packs'
   AND column_name IN ('pdf_base64', 'xlsx_base64');
SELECT 'audit_actor_region_columns' AS t, count(*) FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'om_audit_packs' AND column_name IN
         ('created_by','source_sha256','source_datasets','signature','signing_key_ref','signed_at'))
     OR (table_name = 'om_audit_pack_downloads' AND column_name IN ('downloaded_by','region_id')));
