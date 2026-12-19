-- 9309_export_schedule_deliveries_rls (review point(s) of PR #3057): row-level security on the tables of 4251_export_schedule_delivery.
-- Mirror: db/sql/9309_export_schedule_deliveries_rls.sql (kept byte-identical to prisma/migrations/9309_export_schedule_deliveries_rls/migration.sql).
-- Depends on 4251_export_schedule_delivery (the tables). export_schedule_deliveries is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No pmis_app grant is widened (pmis_reset_owner gets SELECT, UPDATE as its siblings do), no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE export_schedule_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE export_schedule_deliveries FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.export_schedule_deliveries;
    CREATE POLICY rls_definer ON public.export_schedule_deliveries FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.export_schedule_deliveries FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.export_schedule_deliveries FROM sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.export_schedule_deliveries FROM pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the delivery list of a scheduled export is configuration (KEEP), like the schedule itself. data_reset_plan() is
-- patched in place (0772 pattern), never redefined, and pmis_reset_owner gets the same grant its siblings have. Idempotent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''export_schedule_deliveries''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: register_links of 0409 was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''export_schedule_deliveries''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.export_schedule_deliveries TO pmis_reset_owner;
  END IF;
END $$;
