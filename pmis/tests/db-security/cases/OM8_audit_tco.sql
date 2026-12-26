-- OM8 (999753): audit pack tables are FORCE RLS, evidence delete-blocked.
SELECT 'om_audit_packs' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_audit_packs';
SELECT 'om_audit_pack_downloads' AS t, relforcerowsecurity FROM pg_class WHERE relname = 'om_audit_pack_downloads';
