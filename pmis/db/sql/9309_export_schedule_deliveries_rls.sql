-- 9309_export_schedule_deliveries_rls (review point(s) of PR #3057): row-level security on the tables of 4251_export_schedule_delivery.
-- Mirror: db/sql/9309_export_schedule_deliveries_rls.sql (kept byte-identical to prisma/migrations/9309_export_schedule_deliveries_rls/migration.sql).
-- Depends on 4251_export_schedule_delivery (the tables). export_schedule_deliveries is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE export_schedule_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE export_schedule_deliveries FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.export_schedule_deliveries FROM pmis_app;
  END IF;
END $$;
