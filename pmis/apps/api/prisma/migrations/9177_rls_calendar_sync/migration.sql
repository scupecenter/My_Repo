-- 9177_rls_calendar_sync (V2-5 / #3067, #3437): row-level security on tables that were closed by grants only.
--
-- WHY. These tables are written and read only through SECURITY DEFINER doors (owners pmis_definer, pmis_identity_owner
-- and pmis_reset_owner, all BYPASSRLS). They were kept out of check-rls by the allowlist and relied on one REVOKE.
-- app_grants.sql re-runs a blanket GRANT on every deploy, so one missed REVOKE would open them to pmis_app.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled and forced, with a definer-only policy (TO pmis_definer USING (true) WITH CHECK
--      (true)): whatever grant pmis_app or sham_app holds, it sees and writes no row; the table owner is held to the
--      same bar. The BYPASSRLS door owners are unaffected.
--   2. REVOKE ALL on the tables from sham_app and pmis_app is repeated here and stays in app_grants.sql.
-- Additive and safe to repeat. Mirror: db/sql/9177_rls_calendar_sync.sql (kept identical to prisma/migrations/9177_rls_calendar_sync/migration.sql).

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_connections', 'calendar_task_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_pmis_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t || '_pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['calendar_oauth_states'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_pmis_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t || '_pmis_definer', t);
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;
