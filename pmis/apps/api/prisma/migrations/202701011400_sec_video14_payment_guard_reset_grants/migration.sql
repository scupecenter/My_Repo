-- 202701011400_sec_video14_payment_guard_reset_grants: the reset role may read the payment guard tables.
-- Mirror: db/sql/202701011400_sec_video14_payment_guard_reset_grants.sql (kept byte-identical).
-- WHAT. 202701011200 classified payment_guard_exceptions (KEEP) and payment_guard_exception_approvals (LOG)
-- for data reset but granted sham_reset_owner no right on them, so data_reset_core refuses the reset
-- ("the reset role has no right on ...: payment_guard_exception_approvals, payment_guard_exceptions").
-- sham_reset_owner is the only role with SELECT on every table (docs/ops/data-reset.md); both tables are
-- kept by a reset, so the grant is SELECT (the count/unchanged check) plus UPDATE, which LOCK TABLE IN SHARE MODE
-- requires (0146: the role updates no KEEP table). No DELETE.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_guard_exceptions','payment_guard_exception_approvals'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
    END IF;
  END LOOP;
END $$;
