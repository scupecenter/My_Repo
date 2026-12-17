-- ---------------------------------------------------------------------------------------------------------------------
-- 9610_ai_stack_force_rls: the AI-stack audit and write tables landed with ENABLE ROW LEVEL SECURITY only; add FORCE.
-- audit_log_archive (1844_audit_log_retention), ai_write_keys and ai_write_requests (2020_ai_write).
-- Mirror: db/sql/9610_ai_stack_force_rls.sql (kept identical to prisma/migrations/9610_ai_stack_force_rls/migration.sql).
-- to_regclass-guarded: a no-op where a table is absent - the same patch rides each stacked PR and lands once.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.audit_log_archive') IS NOT NULL THEN
    ALTER TABLE public.audit_log_archive FORCE ROW LEVEL SECURITY;
  END IF;
  IF to_regclass('public.ai_write_keys') IS NOT NULL THEN
    ALTER TABLE public.ai_write_keys FORCE ROW LEVEL SECURITY;
  END IF;
  IF to_regclass('public.ai_write_requests') IS NOT NULL THEN
    ALTER TABLE public.ai_write_requests FORCE ROW LEVEL SECURITY;
  END IF;
END $$;
