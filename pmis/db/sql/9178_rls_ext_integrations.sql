-- 9178_rls_ext_integrations (V2-3 / #3325): row-level security on tables that were closed by grants only.
--
-- WHY. These tables are written and read only through SECURITY DEFINER doors (owners pmis_definer, pmis_identity_owner
-- and pmis_reset_owner, all BYPASSRLS). They were kept out of check-rls by the allowlist and relied on one REVOKE.
-- app_grants.sql re-runs a blanket GRANT on every deploy, so one missed REVOKE would open them to pmis_app.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled (not forced) with no policy for pmis_app: whatever grant it holds, it sees and
--      writes no row. The BYPASSRLS door owners are unaffected.
--   2. REVOKE ALL on the tables from pmis_app is repeated here and stays in app_grants.sql.
-- Additive and safe to repeat. Mirror: db/sql/9178_rls_ext_integrations.sql (kept identical to prisma/migrations/9178_rls_ext_integrations/migration.sql).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ext_integration_settings', 'scim_identities', 'esign_envelopes', 'sync_links', 'sync_events', 'releases', 'release_items'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
  END LOOP;
END $$;
