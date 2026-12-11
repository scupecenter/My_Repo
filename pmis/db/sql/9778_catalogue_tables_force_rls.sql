-- 9778_catalogue_tables_force_rls: row security forced on the three catalogue tables of migrations 0922-0924
-- (link_types, file_sources, entity_features). They already have row security ON with their select and seed
-- policies, and the only writes are the admin_save_* definer functions; FORCE makes the table owner obey the
-- same policies. record_links (0922) was forced inline in its creating migration and is untouched here.
-- Additive and idempotent. No new grant, revoke, role or policy; dual-REVOKE posture unchanged.
-- Mirror: apps/api/prisma/migrations/9778_catalogue_tables_force_rls/migration.sql (kept identical).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['link_types', 'file_sources', 'entity_features'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('catalogue_tables_force_rls_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('link_types', 'file_sources', 'entity_features')),
        'Row security forced on the 0922-0924 catalogue tables (migration 9778). Behaviour unchanged: writes stay with the definer functions.');
