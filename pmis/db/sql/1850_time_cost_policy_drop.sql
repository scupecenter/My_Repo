-- 1850_time_cost_policy_drop (contract 0.15.1062): drops the policy rls_cost_totals on time_entries that 1840 added. Nothing else changes.
-- Mirror: apps/api/prisma/migrations/1850_time_cost_policy_drop/migration.sql (kept byte-identical). Needs 1840 (time_cost_rates).
--
-- Why: the policy was `FOR SELECT USING (current_user = 'pmis_definer')`. pmis_definer is created in 002_region_rls.sql as BYPASSRLS, and BYPASSRLS skips row level
-- security even under FORCE. So the policy admitted nothing new: time_cost_by_site (owner pmis_definer) already reads every row, and every other reader still sees what
-- the one policy of 1452 (rls_select) lets it see. Where the role were NOT BYPASSRLS the policy would instead open time_entries to every function that pmis_definer owns,
-- which is wider than the one totals function it was written for. Dropping it removes that possible widening and changes no result.
-- Safe by construction: the policy is dropped only when pmis_definer bypasses RLS (then the drop cannot change any read). Otherwise it is left and a notice says so,
-- so the totals function keeps working on an install whose role was created without BYPASSRLS.
-- Not touched: rls_select, the grants, time_cost_by_site, any other table.
DO $$
BEGIN
  IF coalesce((SELECT rolbypassrls FROM pg_roles WHERE rolname = 'pmis_definer'), false) THEN
    DROP POLICY IF EXISTS rls_cost_totals ON public.time_entries;
  ELSE
    RAISE NOTICE '1850: pmis_definer does not bypass RLS here; rls_cost_totals is kept';
  END IF;
END $$;
