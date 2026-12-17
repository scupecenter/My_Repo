-- 9972_pmo_termination_release: the termination pipeline actually releases.
-- Mirror: db/sql/9972_pmo_termination_release.sql (kept byte-identical to
-- prisma/migrations/9972_pmo_termination_release/migration.sql).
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
--     the step detail records, per currency, the committed, disbursed and
--     released (committed minus disbursed) amounts. A closed source takes no
--     more money (9613 door), so nothing stays committed to the project.
--   - allocations: every requested or committed pmo_allocations row of a
--     project site becomes released with the deciding actor, time and reason
--     (the same shape pmo_alloc_release writes); hours and percentages freed
--     are recorded. No reservation survives.
--   - demand: every submitted, scored or accepted demand of a project site, or
--     linked to the project, closes as withdrawn with the termination reason;
--     an accepted demand's funding_amount is cleared, so the accepted-funding
--     sum the ceiling and the funding scenarios read drops by exactly the
--     released amount recorded in the step detail. A still-queued demand
--     project is marked failed so the drain never recreates a project for a
--     terminated demand.
-- pmo_terminate_project() now completes all four steps and the termination row
-- is complete; pmo_termination_rerun() runs the same release, so a termination
-- recorded blocked before this migration completes on rerun instead of staying
-- blocked forever. Both stay System Admin doors with a reason and an audit row.
-- No new table, no new status value, no new permission key: the releases write
-- through the existing tables and their existing terminal states.
--
-- DEPENDENCIES. 9643/9644 (projects, terminations), 9612 (demands), 9613
-- (funding sources and disbursements), 9669 (allocations), 9670 (the
-- demand-project link and queue), 9676/9120 (the funding quorum check and
-- engine, late-bound below). The 9972 number is the late-binding range
-- (9970 precedent): in the official lexicographic migration order it sorts
-- after every object it touches.

SELECT set_config('app.region_ids', '*', true);

-- The three releases, in the caller's transaction. Internal: only the two
-- termination doors below call it, so it is never granted to pmis_app.
CREATE OR REPLACE FUNCTION public.pmo_termination_release(p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  site_ids uuid[];
  funding jsonb;
  allocations jsonb;
  demand jsonb;
  demand_ids uuid[];
  accepted_n int;
  released_funding numeric;
  n int;
BEGIN
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO site_ids
  FROM public.sites WHERE project_id = p_project;

  -- Funding: close the active sources of the project's sites and record what
  -- was committed, what was already disbursed and what is released.
  SELECT coalesce(jsonb_agg(c ORDER BY c ->> 'currency'), '[]'::jsonb) INTO funding FROM (
    SELECT jsonb_build_object(
      'currency', s.currency,
      'sources', count(*)::int,
      'committed', sum(s.committed_amount),
      'disbursed', coalesce(sum(d.amt), 0),
      'released', sum(s.committed_amount) - coalesce(sum(d.amt), 0)) AS c
    FROM public.pmo_funding_sources s
    LEFT JOIN (SELECT source_id, sum(amount) AS amt
               FROM public.pmo_funding_disbursements GROUP BY source_id) d
      ON d.source_id = s.id
    WHERE s.site_id = ANY (site_ids) AND s.status = 'active'
    GROUP BY s.currency
  ) x;
  UPDATE public.pmo_funding_sources
  SET status = 'closed', updated_at = now()
  WHERE site_id = ANY (site_ids) AND status = 'active';
  GET DIAGNOSTICS n = ROW_COUNT;
  funding := jsonb_build_object('released', true, 'sources_closed', n, 'by_currency', funding);

  -- Allocations: requested and committed reservations of the project's sites
  -- are released, in the same shape the allocation release door writes.
  WITH rel AS (
    UPDATE public.pmo_allocations
    SET status = 'released',
        decision_reason = left('Project terminated: allocation released. ' || btrim(p_reason), 1000),
        decided_by = actor, decided_at = now(), version = version + 1, updated_at = now()
    WHERE site_id = ANY (site_ids) AND status IN ('requested', 'committed') AND removed_at IS NULL
    RETURNING hours, pct
  )
  SELECT jsonb_build_object('released', true,
    'allocations_released', count(*)::int,
    'hours_released', coalesce(sum(hours), 0),
    'pct_released', coalesce(sum(pct), 0))
  INTO allocations FROM rel;

  -- Demand: open and accepted demands of the project's sites, and the demand
  -- linked to the project itself, close; accepted funding is cleared so the
  -- ceiling and scenario sums drop by the released amount.
  SELECT coalesce(array_agg(d.id), '{}'::uuid[]),
         count(*) FILTER (WHERE d.status = 'accepted')::int,
         coalesce(sum(d.funding_amount) FILTER (WHERE d.status = 'accepted'), 0)
  INTO demand_ids, accepted_n, released_funding
  FROM public.pmo_demands d
  WHERE d.status IN ('submitted', 'scored', 'accepted')
    AND (d.site_id = ANY (site_ids)
         OR EXISTS (SELECT 1 FROM public.pmo_demand_projects dp
                    WHERE dp.demand_id = d.id AND dp.project_id = p_project));
  UPDATE public.pmo_demands
  SET status = 'withdrawn', funding_amount = NULL,
      decided_by = actor, decided_at = now(),
      decision_reason = left('Project terminated: demand closed and its funding released. ' || btrim(p_reason), 1000),
      row_version = row_version + 1, updated_at = now()
  WHERE id = ANY (demand_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.pmo_demand_project_queue
  SET status = 'failed', attempts = attempts + 1,
      last_error = 'Project terminated before the demand project was created.',
      processed_at = now()
  WHERE demand_id = ANY (demand_ids) AND status = 'pending';
  demand := jsonb_build_object('released', true,
    'demands_closed', n,
    'accepted_closed', accepted_n,
    'funding_released', released_funding);

  RETURN jsonb_build_object('funding', funding, 'allocations', allocations, 'demand', demand);
END $$;

-- The termination pipeline as one flow, completed: the project status moves
-- to terminated and the funding, allocations and demand releases execute in
-- the same transaction (9972). A gate kill decision is not executed here.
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
    (term, 'funding_release', 'done', NULL, 3872, rel -> 'funding'),
    (term, 'allocations_release', 'done', NULL, 3868, rel -> 'allocations'),
    (term, 'demand_close', 'done', NULL, 3863, rel -> 'demand');
  UPDATE public.projects SET status = 'terminated', updated_at = now(), row_version = row_version + 1 WHERE id = p_project;
  PERFORM public.log_audit_write('pmo_project_terminate', 'project', p_project::text, before,
    public.pmo_project_json(p_project, public.app_actor()) || jsonb_build_object('release', rel), btrim(p_reason));
  RETURN public.pmo_termination_json(term, public.app_actor());
END $$;

-- Re-run a termination: idempotent when complete; a termination recorded
-- blocked before 9972 executes the releases now and completes, with the
-- released counts merged into each step detail.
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
  UPDATE public.pmo_termination_steps SET status = 'done', dependency = NULL, updated_at = now(),
    detail = CASE step
      WHEN 'project_status' THEN '{"released":"project status is terminated"}'::jsonb
      WHEN 'funding_release' THEN detail || (rel -> 'funding')
      WHEN 'allocations_release' THEN detail || (rel -> 'allocations')
      WHEN 'demand_close' THEN detail || (rel -> 'demand')
      ELSE detail END
  WHERE termination_id = p_termination;
  UPDATE public.projects SET status = 'terminated', updated_at = now(), row_version = row_version + 1
  WHERE id = tm.project_id AND status <> 'terminated';
  UPDATE public.pmo_terminations SET status = 'complete', updated_at = now() WHERE id = p_termination;
  PERFORM public.log_audit_write('pmo_termination_rerun', 'project', tm.project_id::text, NULL,
    public.pmo_termination_json(p_termination, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_termination_json(p_termination, public.app_actor());
END $$;

-- The funding quorum check, late-bound: 9972 sorts after 9676 (the check) and
-- 9120 (the quorum engine), so this is the definition in force. It evaluates
-- the pmo_demand policy directly through approval_quorum_evaluate with the
-- same parameters the vote door passes (area, register_key, subject, round,
-- value_amount), instead of the guarded dynamic call in 9676: a policy
-- attached to the demand's amount is pending until the quorum approves, and
-- may_fund is true only on approval or when no policy is attached. The
-- amount is the funding amount once decided, else the requested amount; a
-- zero funding amount never hides the requested amount from the band. The
-- BEFORE UPDATE guard trigger from 9676 calls this same function, so the
-- read door and the accept guard can never disagree.
CREATE OR REPLACE FUNCTION public.pmo_funding_quorum_check(p_demand_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; ev jsonb; state text; amount numeric;
BEGIN
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  amount := coalesce(nullif(d.funding_amount, 0), d.requested_amount);
  -- No policy attached to this amount means no block (9676), and it must not
  -- need a signed-in actor: approval_quorum_evaluate raises 'no signed-in
  -- actor' before it ever looks for a policy, so a direct/system accept of a
  -- demand with no policy attached was refused for the wrong reason. The
  -- band test below is the evaluate policy match for area pmo_demand with a
  -- null register_key, so the short-circuit can never skip an attached
  -- policy: with one attached, the evaluation (and its actor requirement)
  -- still decides, and dropping the actor cannot bypass the gate.
  IF NOT EXISTS (SELECT 1 FROM public.approval_quorum_policies pol
                 WHERE pol.is_active AND pol.area = 'pmo_demand'
                   AND pol.register_key IS NULL
                   AND (pol.value_min IS NULL OR amount >= pol.value_min)
                   AND (pol.value_max IS NULL OR amount <= pol.value_max)) THEN
    RETURN jsonb_build_object('demand_id', p_demand_id, 'may_fund', true,
      'state', 'no_policy',
      'evaluation', jsonb_build_object('state', 'no_policy', 'round', 1,
        'branches', '[]'::jsonb,
        'enabled', public.advanced_ops_enabled('approval_quorum')));
  END IF;
  ev := public.approval_quorum_evaluate(jsonb_build_object(
    'area', 'pmo_demand', 'register_key', NULL,
    'subject_type', 'pmo_demand', 'subject_id', p_demand_id::text,
    'round', 1, 'value_amount', amount));
  state := coalesce(ev ->> 'state', 'no_policy');
  RETURN jsonb_build_object('demand_id', p_demand_id,
    'may_fund', state IN ('approved', 'no_policy'),
    'state', state, 'evaluation', ev);
END $$;

-- The portfolio rollup, late-bound: 9972 sorts after 9796 (the last previous
-- definition), so this is the definition in force. Two defects kept the live
-- figure from returning here (PMO item 8):
--   1. The 2640/9796/12085 body was marked STABLE yet built the dashboard
--      temp tables (_dic/_dwi) inside itself with dash_build_items. Under a
--      STABLE snapshot the rows just written to those temp tables are not
--      visible to the aggregation query that follows, so every
--      progress_pct/planned_pct/spi came back null and best/worst site were
--      always null despite measured execution. The function builds temp
--      tables, so it is VOLATILE; the runnable doors already are.
--   2. The aggregation averaged per-site percentages (each site-activity row
--      weighed by the activity weight), so the project figure could never
--      reconcile with the dashboard headline or its region rows, which pool
--      the item counts across sites and weigh each site by its complexity
--      coefficient (0593/0879). This body pools exactly like dash_ps_rows:
--      item counts summed across the project's sites (done + partial credit,
--      applic, planned, plan_known, each times the site coefficient from
--      _dscf), item weights inside the activity, activity weights across
--      activities, central items excluded (they count only project-wide),
--      LOE items excluded from planned/SPI (0540). Register-method rows ride
--      _dic as the dashboard builds them. Best/worst site stay per-site
--      figures (the coefficient cancels in a site's own ratio), tie-broken
--      deterministically by site_code.
-- Scope is unchanged: the _dsite facts the runnable door built for the
-- caller's regions, membership, and the 12085 activation contract. The
-- exclude-overrides flag follows the dashboard setting, as dash_core passes
-- it, so the rollup and the dashboard count the same task instances.
CREATE OR REPLACE FUNCTION public.portfolio_rollup(p_ref date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref, current_date); ws uuid; out_ jsonb;
BEGIN
  ws := public.weight_set_in_force('project_status', ref);
  PERFORM public.dash_build_items(ref, ws,
    coalesce((public.calc_setting('dashboard.exclude_overrides', 'true'::jsonb) #>> '{}')::boolean, true));
  WITH s0 AS (
    SELECT ds.id AS site_id, s.site_code, s.region_id, s.project_id
    FROM _dsite ds JOIN public.sites s ON s.id = ds.id
    WHERE NOT ds.cancelled
      AND (s.project_id IS NULL OR public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = s.project_id AND m.user_id = public.app_actor()))
      AND (s.project_id IS NULL OR EXISTS (SELECT 1 FROM public.projects px
             WHERE px.id = s.project_id AND px.status = 'active' AND px.is_active))
  ),
  ic AS (
    -- pooled item counts per project, per project x region, and per site:
    -- one pass over _dic with the complexity coefficient, grouped three ways
    SELECT coalesce(s0.project_id::text, '') AS proj, s0.region_id, s0.site_code, c.act, c.item,
           sum(c.done * coalesce(f.coeff, 1)) AS done,
           sum(c.part * coalesce(f.coeff, 1)) AS part,
           sum(c.applic * coalesce(f.coeff, 1)) AS applic,
           sum(c.planned * coalesce(f.coeff, 1)) AS planned,
           sum(c.plan_known * coalesce(f.coeff, 1)) AS plan_known,
           GROUPING(s0.region_id, s0.site_code) AS grp
    FROM _dic c
    JOIN s0 ON s0.site_id = c.site_id
    LEFT JOIN _dscf f ON f.site_id = c.site_id
    GROUP BY GROUPING SETS (
      (coalesce(s0.project_id::text, ''), c.act, c.item),
      (coalesce(s0.project_id::text, ''), s0.region_id, c.act, c.item),
      (coalesce(s0.project_id::text, ''), s0.region_id, s0.site_code, c.act, c.item)
    )
  ),
  it AS (
    SELECT ic.proj, ic.region_id, ic.site_code, ic.grp, ic.act, w.iw, w.aw, w.loe,
           least(1, (ic.done + ic.part) / ic.applic) AS pct,
           CASE WHEN ic.plan_known = ic.applic THEN least(1, ic.planned / ic.applic) END AS ppct
    FROM ic JOIN _dwi w ON w.act = ic.act AND w.item = ic.item
    WHERE ic.applic > 0 AND w.iw > 0 AND NOT w.central
  ),
  act AS (
    SELECT proj, region_id, site_code, grp, act, max(aw) AS aw,
           count(*) FILTER (WHERE NOT loe) > 0 AS plannable,
           sum(iw * pct) / sum(iw) AS apct,
           CASE WHEN count(*) FILTER (WHERE NOT loe) = 0 THEN NULL
                WHEN count(*) FILTER (WHERE ppct IS NULL AND NOT loe) = 0
                THEN sum(iw * ppct) FILTER (WHERE NOT loe) / sum(iw) FILTER (WHERE NOT loe) END AS pplan
    FROM it GROUP BY proj, region_id, site_code, grp, act
  ),
  tot AS (
    SELECT proj, region_id, site_code, grp,
           sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL AND plannable) = 0
                THEN sum(aw * pplan) FILTER (WHERE plannable) / sum(aw) FILTER (WHERE plannable) END AS planned
    FROM act GROUP BY proj, region_id, site_code, grp
  ),
  cp AS (SELECT coalesce(project_id::text, '') AS proj, count(*) AS sites FROM s0 GROUP BY 1),
  cr AS (SELECT coalesce(project_id::text, '') AS proj, region_id, count(*) AS sites FROM s0 GROUP BY 1, 2),
  tp AS (SELECT cp.proj, cp.sites, t.actual, t.planned FROM cp LEFT JOIN tot t ON t.proj = cp.proj AND t.grp = 3),
  tr AS (SELECT cr.proj, cr.region_id, cr.sites, t.actual, t.planned
         FROM cr LEFT JOIN tot t ON t.proj = cr.proj AND t.region_id = cr.region_id AND t.grp = 1),
  bw AS (
    SELECT DISTINCT ON (proj, kind) proj, kind, site_code, actual
    FROM (SELECT proj, site_code, actual, 'best' AS kind FROM tot WHERE grp = 0
          UNION ALL SELECT proj, site_code, actual, 'worst' AS kind FROM tot WHERE grp = 0) x
    ORDER BY proj, kind, CASE WHEN kind = 'best' THEN -actual ELSE actual END, site_code
  )
  SELECT jsonb_build_object('ref_date', ref, 'weight_set_id', ws,
    'definition_version', public.pmo_metric_definition_version(),
    'excluded_projects', public.pmo_rollup_excluded_projects(),
    'projects', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'project', CASE WHEN tp.proj = '' THEN NULL ELSE jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) END,
      'sites', tp.sites,
      'progress_pct', round(tp.actual * 100, 3),
      'planned_pct', round(tp.planned * 100, 3),
      'spi', CASE WHEN tp.planned > 0 THEN round(tp.actual / tp.planned, 3) END,
      'regions', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'region_id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
                 'sites', tr.sites,
                 'progress_pct', round(tr.actual * 100, 3),
                 'planned_pct', round(tr.planned * 100, 3),
                 'spi', CASE WHEN tr.planned > 0 THEN round(tr.actual / tr.planned, 3) END
               ) ORDER BY r.id) FROM tr JOIN public.regions r ON r.id = tr.region_id WHERE tr.proj = tp.proj), '[]'::jsonb),
      'best_site', (SELECT jsonb_build_object('site_code', b.site_code, 'progress_pct', round(b.actual * 100, 3)) FROM bw b WHERE b.proj = tp.proj AND b.kind = 'best'),
      'worst_site', (SELECT jsonb_build_object('site_code', w2.site_code, 'progress_pct', round(w2.actual * 100, 3)) FROM bw w2 WHERE w2.proj = tp.proj AND w2.kind = 'worst')
    ) ORDER BY p.code NULLS LAST) FROM tp LEFT JOIN public.projects p ON p.id::text = tp.proj
  ), '[]'::jsonb)) INTO out_;
  RETURN out_;
END
$$;

-- The notification catalogue wrapper (9970, merged from main after this
-- carrier's PUBLIC-execute gate was measured): 9970 renames the catalogue
-- (owner pmis_definer, PUBLIC revoked in 0145) to notif_catalogue_core_9970
-- and creates a new SECURITY DEFINER wrapper, which is born EXECUTE-able by
-- PUBLIC. Restore the catalogue's original rights on the wrapper here, where
-- 9972 sorts after 9970: definer-owned (so it can call the core and the
-- 12234 extra rows, both pmis_definer-owned), PUBLIC revoked, and EXECUTE
-- only for the app and definer roles that call it (the API reads the
-- catalogue directly; definer doors call it as their owner). No allowlist
-- entry is added: the gate stays a ratchet.
DO $$
DECLARE r text;
BEGIN
  ALTER FUNCTION public.notif_catalogue() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.notif_catalogue() FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['pmis_definer', 'sham_definer', 'pmis_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.notif_catalogue() TO %I', r);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_termination_release(uuid,text)',
                           'pmo_terminate_project(uuid,text)', 'pmo_termination_rerun(uuid,text)',
                           'pmo_funding_quorum_check(uuid)', 'portfolio_rollup(date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_terminate_project(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_termination_rerun(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.pmo_funding_quorum_check(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.portfolio_rollup(date) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_termination_release(uuid, text) FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_termination_release_applied', 'workflow', NULL,
        jsonb_build_object('steps', jsonb_build_array('project_status', 'funding_release', 'allocations_release', 'demand_close'),
          'doors', jsonb_build_array('pmo_terminate_project', 'pmo_termination_rerun')),
        'PMO termination release: funding closes, allocations are released and demands close with their funding cleared, in the termination transaction (migration 9972).');
