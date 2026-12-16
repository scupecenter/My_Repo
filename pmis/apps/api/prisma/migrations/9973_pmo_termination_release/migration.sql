-- 9973_pmo_termination_release: the termination pipeline actually releases.
-- Mirror: db/sql/9973_pmo_termination_release.sql (kept byte-identical to
-- prisma/migrations/9973_pmo_termination_release/migration.sql).
--
-- WHAT THIS FIXES. pmo_terminate_project() (9644) recorded the funding_release,
-- allocations_release and demand_close steps as BLOCKED with their carrier PRs
-- (#3872 finance, #3868 allocation, #3863 demand) until those carriers merged,
-- and pmo_termination_rerun() never completed them. All three carriers are on
-- main now (9613, 9669, 9612/9670), so a termination that leaves funding
-- committed, allocations reserved and demands open is a live defect: the
-- money, the people and the demand stay held by a terminated project.
--
-- WHAT THIS ADDS. pmo_termination_release(project, reason) performs the three
-- releases in the termination transaction, scoped to the project's sites
-- (sites.project_id) plus the demand linked to the project by the exactly-one
-- link (pmo_demand_projects):
--   - funding: every active pmo_funding_sources row of a project site closes;
--     the step detail records the source count and the committed, disbursed and
--     released (committed minus disbursed) amounts. A closed source takes no
--     more disbursements (the 9613 door already refuses them).
--   - allocations: every requested or committed pmo_allocations row of a
--     project site becomes released with the deciding actor, time and reason
--     (the same shape pmo_alloc_release writes); hours and percentages freed
--     are recorded. No active allocation of the project remains.
--   - demand: every submitted, scored or accepted demand of a project site, or
--     linked to the project, closes as withdrawn with the termination reason;
--     an accepted demand's funding_amount is cleared, so the accepted-funding
--     sum the ceiling and the funding scenarios read drops by exactly the
--     released amount recorded in the step detail.
-- pmo_terminate_project() now completes all four steps and the termination
-- itself in one transaction. pmo_termination_rerun() completes a termination
-- left blocked by the old pipeline the same way, and stays idempotent on a
-- complete one. Rows of other projects and sites are never touched.
-- No table, setting, grant or permission is added or widened: the release
-- helper is reachable only through the two existing termination doors.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.pmo_termination_release(p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  why text := btrim(p_reason);
  n int;
  committed numeric;
  disbursed numeric;
  hours numeric;
  pct numeric;
  demand_funding numeric;
  funding jsonb;
  allocations jsonb;
  demand jsonb;
BEGIN
  SELECT coalesce(sum(f.committed_amount), 0),
         coalesce(sum(coalesce((SELECT sum(d.amount) FROM public.pmo_funding_disbursements d WHERE d.source_id = f.id), 0)), 0)
    INTO committed, disbursed
    FROM public.pmo_funding_sources f
    JOIN public.sites s ON s.id = f.site_id
   WHERE s.project_id = p_project AND f.status = 'active';
  UPDATE public.pmo_funding_sources f SET status = 'closed', updated_at = now()
    FROM public.sites s
   WHERE s.id = f.site_id AND s.project_id = p_project AND f.status = 'active';
  GET DIAGNOSTICS n = ROW_COUNT;
  funding := jsonb_build_object('released', true, 'sources_closed', n,
    'committed_amount', committed, 'disbursed_amount', disbursed,
    'released_amount', committed - disbursed);

  SELECT coalesce(sum(a.hours), 0), coalesce(sum(a.pct), 0)
    INTO hours, pct
    FROM public.pmo_allocations a
    JOIN public.sites s ON s.id = a.site_id
   WHERE s.project_id = p_project AND a.status IN ('requested', 'committed') AND a.removed_at IS NULL;
  UPDATE public.pmo_allocations a
     SET status = 'released', decision_reason = why, decided_by = actor, decided_at = now(),
         version = a.version + 1, updated_at = now()
    FROM public.sites s
   WHERE s.id = a.site_id AND s.project_id = p_project
     AND a.status IN ('requested', 'committed') AND a.removed_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  allocations := jsonb_build_object('released', true, 'allocations_released', n,
    'hours_released', hours, 'pct_released', pct);

  SELECT coalesce(sum(d.funding_amount), 0)
    INTO demand_funding
    FROM public.pmo_demands d
   WHERE d.status IN ('submitted', 'scored', 'accepted')
     AND (d.site_id IN (SELECT s.id FROM public.sites s WHERE s.project_id = p_project)
          OR d.id IN (SELECT dp.demand_id FROM public.pmo_demand_projects dp WHERE dp.project_id = p_project));
  UPDATE public.pmo_demands d
     SET status = 'withdrawn', funding_amount = NULL, decided_by = actor, decided_at = now(),
         decision_reason = why, row_version = d.row_version + 1, updated_at = now()
   WHERE d.status IN ('submitted', 'scored', 'accepted')
     AND (d.site_id IN (SELECT s.id FROM public.sites s WHERE s.project_id = p_project)
          OR d.id IN (SELECT dp.demand_id FROM public.pmo_demand_projects dp WHERE dp.project_id = p_project));
  GET DIAGNOSTICS n = ROW_COUNT;
  demand := jsonb_build_object('released', true, 'demands_closed', n,
    'funding_released', demand_funding);

  RETURN jsonb_build_object('funding', funding, 'allocations', allocations, 'demand', demand);
END $$;

-- The termination pipeline as one flow, completed: the project status moves to
-- terminated and funding, allocations and the linked demand are released in
-- the same transaction (9973). A gate kill decision is not executed here.
CREATE OR REPLACE FUNCTION public.pmo_terminate_project(p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.projects%ROWTYPE; term uuid; before jsonb; rel jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.projects WHERE id = p_project FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF t.status = 'terminated' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'invalid', 'The project is terminated already.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_terminations tm WHERE tm.project_id = p_project AND tm.status <> 'complete') THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A termination pipeline is open for this project already.'));
  END IF;
  before := public.pmo_project_json(p_project, public.app_actor());
  rel := public.pmo_termination_release(p_project, p_reason);
  INSERT INTO public.pmo_terminations (project_id, decided_by, reason, status) VALUES (p_project, public.app_actor(), btrim(p_reason), 'complete') RETURNING id INTO term;
  INSERT INTO public.pmo_termination_steps (termination_id, step, status, dependency, carrier_pr, detail) VALUES
    (term, 'project_status', 'done', NULL, NULL, '{"released":"project status is terminated"}'::jsonb),
    (term, 'funding_release', 'done', NULL, NULL, rel -> 'funding'),
    (term, 'allocations_release', 'done', NULL, NULL, rel -> 'allocations'),
    (term, 'demand_close', 'done', NULL, NULL, rel -> 'demand');
  UPDATE public.projects SET status = 'terminated', updated_at = now(), row_version = row_version + 1 WHERE id = p_project;
  PERFORM public.log_audit_write('pmo_project_terminate', 'project', p_project::text, before, public.pmo_project_json(p_project, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_termination_json(term, public.app_actor());
END $$;

-- Re-run a termination: idempotent on a complete one; a termination left
-- blocked by the pre-9973 pipeline releases funding, allocations and demand
-- now and completes, with the same step details a fresh termination records.
CREATE OR REPLACE FUNCTION public.pmo_termination_rerun(p_termination uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tm public.pmo_terminations%ROWTYPE; rel jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO tm FROM public.pmo_terminations WHERE id = p_termination FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF tm.status = 'complete' THEN RETURN public.pmo_termination_json(p_termination, public.app_actor()); END IF;
  rel := public.pmo_termination_release(tm.project_id, p_reason);
  UPDATE public.projects SET status = 'terminated', updated_at = now(), row_version = row_version + 1
  WHERE id = tm.project_id AND status <> 'terminated';
  UPDATE public.pmo_termination_steps SET status = 'done', dependency = NULL, carrier_pr = NULL,
      detail = CASE step
        WHEN 'project_status' THEN '{"released":"project status is terminated"}'::jsonb
        WHEN 'funding_release' THEN rel -> 'funding'
        WHEN 'allocations_release' THEN rel -> 'allocations'
        WHEN 'demand_close' THEN rel -> 'demand'
        ELSE detail END,
      updated_at = now()
  WHERE termination_id = p_termination;
  UPDATE public.pmo_terminations SET status = 'complete', updated_at = now() WHERE id = p_termination;
  PERFORM public.log_audit_write('pmo_termination_rerun', 'project', tm.project_id::text, NULL, public.pmo_termination_json(p_termination, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_termination_json(p_termination, public.app_actor());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_termination_release(uuid,text)',
                           'pmo_terminate_project(uuid,text)', 'pmo_termination_rerun(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_terminate_project(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_termination_rerun(uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_termination_release(uuid, text) FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON FUNCTION public.pmo_termination_release(uuid, text) FROM sham_app;
  END IF;
END $$;
