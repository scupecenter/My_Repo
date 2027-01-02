-- 202701021517_rls_calendar_sync (V2-5 / #3067, #3437): row-level security on tables that were closed by grants only.
--
-- WHY. These tables are written and read only through SECURITY DEFINER doors (owners sham_definer, pmis_identity_owner
-- and pmis_reset_owner, all BYPASSRLS). They were kept out of check-rls by the allowlist and relied on one REVOKE.
-- app_grants.sql re-runs a blanket GRANT on every deploy, so one missed REVOKE would open them to sham_app.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled (not forced) with no policy for sham_app: whatever grant it holds, it sees and
--      writes no row. The BYPASSRLS door owners are unaffected.
--   2. REVOKE ALL on the tables from both app roles (sham_app and sham_app) is repeated here and stays in app_grants.sql.
-- Additive and safe to repeat. Mirror: db/sql/202701021517_rls_calendar_sync.sql (kept identical to prisma/migrations/202701021517_rls_calendar_sync/migration.sql).

DO $$
DECLARE t text; app_roles text;
BEGIN
  -- Both app roles: app_grants.sql grants sham_app directly and sham_app by membership,
  -- so revoking one alone would leave the other grant in place. Only roles that exist
  -- are named, so the migration also runs before the sham_app rename.
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname) INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app');
  FOREACH t IN ARRAY ARRAY['calendar_connections', 'calendar_oauth_states'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      IF app_roles IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, app_roles);
      END IF;
    END IF;
  END LOOP;
END $$;
