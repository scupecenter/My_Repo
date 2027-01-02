-- 9683_evm_availability (PMO bundle J-3, 3d, 2026-12-11): the "unavailable" state for earned value.
-- Mirror: db/sql/9683_evm_availability.sql (kept byte-identical).
--
-- WHAT. When the inputs of earned value are not there, the value is shown as "unavailable" — never
-- as a misleading zero. pmo_evm_availability names every missing input (no approved baseline, no
-- cut-off date, no planned cost, no cost matching, incomplete labour cost because hours exist but no
-- rate exists anywhere), and pmo_evm_status (migration 9681) is the single source of that answer:
-- this function projects its status, reasons and warnings. The operational progress indicators keep
-- running whatever the earned-value state is: pmo_task_progress reads the approved share of the
-- milestone-counting tasks (the rule of 0.15.594) straight from the tasks, with no baseline, cost or
-- period in the path, and answers null — not zero — when the site has no milestone-counting tasks at
-- all. The API status endpoint returns both the earned value and the operational progress together,
-- so a page can show progress while the earned value says "unavailable".
--
-- WHO. Reads only, no tables, no writes. Readers see their own regions of sites view.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

-- The availability of earned value for one site: 'valid' or 'unavailable', with every missing
-- input named. This is a projection of pmo_evm_status (migration 9681), the single source.
CREATE OR REPLACE FUNCTION public.pmo_evm_availability(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE st jsonb := public.pmo_evm_status(p_site_id);
BEGIN
  RETURN jsonb_build_object('site_id', p_site_id, 'status', st ->> 'status', 'reasons', st -> 'reasons',
    'warnings', st -> 'warnings', 'baseline_version_id', st -> 'baseline_version_id',
    'cut_off_date', st -> 'cut_off_date', 'as_of', st -> 'as_of');
END $$;

-- The operational progress of one site: the approved share of the milestone-counting tasks
-- (the rule of 0.15.594). It needs no baseline, cost or period, so it keeps running while the
-- earned value is unavailable. Null when the site has no milestone-counting tasks — never zero.
CREATE OR REPLACE FUNCTION public.pmo_task_progress(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.sites%ROWTYPE; tot bigint; done bigint; today date := public.cal_today();
BEGIN
  regs := public.pmo_baseline_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')),
         count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')
    INTO tot, done FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.site_id = p_site_id;
  RETURN jsonb_build_object('site_id', p_site_id, 'total', tot, 'done', done,
    'progress_pct', CASE WHEN tot > 0 THEN round(done * 100.0 / tot, 1) ELSE NULL END,
    'reason', CASE WHEN tot > 0 THEN NULL ELSE 'no_milestone_tasks' END, 'as_of', today);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_evm_availability(uuid)', 'pmo_task_progress(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_evm_availability(uuid), public.pmo_task_progress(uuid) TO pmis_app;
  END IF;
END $$;
