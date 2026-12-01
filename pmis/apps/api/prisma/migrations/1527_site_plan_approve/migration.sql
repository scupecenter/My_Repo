-- 1527_site_plan_approve: item 28 (owner decision 2026-12-01, option 3) - the "Approve plan" action itself. site_plan_approve freezes the baseline of a
-- site: every task that is planned (state not N/A or skipped, a planned date set) takes its planned date as its baseline date, in one statement so the
-- statement trigger recalculates the site once (the 0086 lesson). The site records who approved and when; re-approval moves the stamp and re-freezes the
-- tasks whose dates changed since. Right: the 'approve_plan' action of module 'sites' (1526), region-scoped like every site action; a System Admin passes.
-- The record date of a record is its approval date, with the creation date as the fallback (owner decision 13, 2026-12-01) - this freeze sets the dates
-- that rule reads from. Audited as 'site_plan_approved' with the number of tasks frozen and whether it was a re-approval.
-- Additive on data. New function; the grants block below is the only permission change (EXECUTE to pmis_app).
-- Mirror: apps/api/prisma/migrations/1527_site_plan_approve/migration.sql (kept byte-identical).

CREATE FUNCTION public.site_plan_approve(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  regs int[] := public.wf_actor_regions('sites', 'approve_plan');
  s public.sites%ROWTYPE;
  n int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND OR NOT s.is_active OR s.overall_status = 'cancelled' THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.'));
  END IF;
  IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.task_instances WHERE site_id = p_site AND state NOT IN ('na', 'skipped') AND planned_date IS NOT NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/planned_date', 'code', 'required', 'message', 'No task of the site has a planned date.'))));
  END IF;
  UPDATE public.task_instances SET baseline_date = planned_date, version = version + 1, updated_at = now()
   WHERE site_id = p_site AND state NOT IN ('na', 'skipped') AND planned_date IS NOT NULL AND baseline_date IS DISTINCT FROM planned_date;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.sites SET plan_approved_at = now(), plan_approved_by = actor, updated_at = clock_timestamp() WHERE id = p_site;
  PERFORM public.log_audit_write('site_plan_approved', 'site', p_site::text, NULL,
    jsonb_build_object('site_id', p_site, 'tasks_frozen', n, 're_approved', s.plan_approved_at IS NOT NULL), NULL, p_site, s.region_id);
  RETURN jsonb_build_object('site_id', p_site, 'site_code', s.site_code, 'plan_approved_at', now(), 'plan_approved_by', actor, 'tasks_frozen', n);
END $$;

-- ===== GRANTS (item 28 option 3: new EXECUTE grant for the new function - reported to main 2026-12-01) =====
DO $$
BEGIN
  ALTER FUNCTION public.site_plan_approve(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.site_plan_approve(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.site_plan_approve(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.site_plan_approve(uuid) TO pmis_app;
  END IF;
END $$;
-- ===== END GRANTS =====
