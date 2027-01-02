-- 202701021539_notification_deliveries_rls (review point(s) of PR #2097): row-level security on the tables of 202701021538_notification_deliveries.
-- Mirror: db/sql/202701021539_notification_deliveries_rls.sql (kept byte-identical to prisma/migrations/202701021539_notification_deliveries_rls/migration.sql).
-- Depends on 202701021538_notification_deliveries (the tables). notification_deliveries is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by sham_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_deliveries FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.notification_deliveries FROM sham_app;
  END IF;
END $$;
