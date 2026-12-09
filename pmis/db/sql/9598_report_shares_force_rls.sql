-- 9598_report_shares_force_rls: row security forced on report_shares (migration 9313 enabled it without FORCE).
-- Additive and idempotent. report_shares already has row security ON and its policy for pmis_definer; FORCE makes the table owner obey
-- the same policy, so only the definer functions reach the rows. No grant, role, permission or visibility change.
-- Mirror: apps/api/prisma/migrations/9598_report_shares_force_rls/migration.sql (kept identical).

DO $$ BEGIN
  IF to_regclass('public.report_shares') IS NOT NULL THEN
    ALTER TABLE public.report_shares ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.report_shares FORCE ROW LEVEL SECURITY;
  END IF;
END $$;
