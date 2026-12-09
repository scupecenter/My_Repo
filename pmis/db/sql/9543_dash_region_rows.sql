-- 9543: dash_ps_rows gains the late_tasks and blocked_tasks counts of its group (late mirrors the _dtask rule of 0038,
-- blocked is a locked task), fed by the optional reference date and override-exclusion that dash_core already knows.
-- dash_core hands both over at its three call sites. dash_ps_card calls the function with the default NULL, and keeps
-- its current behaviour (the view of today without exclusions).
-- The function bodies below are rebuilt from the LIVE definitions: dash_core is the full text of 0137 (the unified
-- site filter and the flagged counts), and dash_ps_rows is the text of 0059 with the migrations 0540, 0543, 0544,
-- 0545 and 0593 applied on top of it; the only additions are the ones marked with 9543.
DROP FUNCTION public.dash_ps_rows(text, boolean);
CREATE OR REPLACE FUNCTION dash_ps_rows(p_group text, p_project_wide boolean, p_ref date DEFAULT NULL, p_excl boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_ jsonb; wide boolean := p_project_wide AND p_group = 'none';
        -- 9543 (B11): the reference date and override exclusion of the current build, for the late/blocked counts below
        ref date := coalesce(p_ref, public.cal_today());
        eff date;
BEGIN
  SELECT max(d) INTO eff FROM _dcal WHERE d <= ref AND is_wd; -- 9543
  WITH ic AS (
    SELECT CASE p_group WHEN 'region' THEN s.region_id::text WHEN 'site' THEN s.site_code ELSE 'all' END AS gk,
           CASE p_group WHEN 'region' THEN coalesce(r.name_en, s.region_id::text) WHEN 'site' THEN s.site_code ELSE 'Project' END AS label,
           c.act, c.item, sum(c.done * coalesce(f.coeff, 1)) AS done, sum(c.applic * coalesce(f.coeff, 1)) AS applic, sum(c.planned * coalesce(f.coeff, 1)) AS planned, sum(c.plan_known * coalesce(f.coeff, 1)) AS plan_known, sum(c.part * coalesce(f.coeff, 1)) AS part
    FROM _dic c JOIN _dsite s ON s.id = c.site_id LEFT JOIN _dscf f ON f.site_id = c.site_id LEFT JOIN public.regions r ON r.id = s.region_id
    GROUP BY 1, 2, c.act, c.item
  ), g AS (
    SELECT DISTINCT gk, label FROM ic
  ), it AS (
    SELECT ic.gk, ic.label, w.act, w.item, w.iw, w.aw,
           least(1, (ic.done + ic.part) / ic.applic) AS pct,
           CASE WHEN ic.plan_known = ic.applic THEN least(1, ic.planned::numeric / ic.applic) END AS ppct, w.loe
    FROM ic JOIN _dwi w ON w.item = ic.item WHERE ic.applic > 0 AND w.iw > 0 AND NOT (w.central AND NOT wide)
    UNION ALL
    SELECT g.gk, g.label, w.act, w.item, w.iw, w.aw, least(1, greatest(0, coalesce(c.pct, wh.pct, m.pct))),
           CASE WHEN NOT w.loe AND mp.ppct IS NOT NULL THEN least(1, greatest(0, mp.ppct)) END, w.loe
    FROM g CROSS JOIN _dwi w LEFT JOIN _dcrc c ON c.item = w.item LEFT JOIN _dcwh wh ON wh.item = w.item LEFT JOIN _dman m ON m.item = w.item LEFT JOIN _dmplan mp ON mp.item = w.item
    WHERE wide AND w.central AND w.method <> 'tasks' AND w.iw > 0
      AND ((w.method NOT IN ('register', 'warehouse') AND m.item IS NOT NULL) OR (w.method = 'register' AND (c.pct IS NOT NULL OR m.item IS NOT NULL)) OR (w.method = 'warehouse' AND (wh.pct IS NOT NULL OR m.item IS NOT NULL)))
  ), act AS (
    SELECT gk, max(label) AS label, act, max(aw) AS aw, sum(iw) AS sw, sum(iw) FILTER (WHERE NOT loe) AS swl,
           count(*) FILTER (WHERE NOT loe) > 0 AS plannable, sum(iw * pct) / sum(iw) AS apct,
           CASE WHEN count(*) FILTER (WHERE NOT loe) = 0 THEN NULL
                WHEN count(*) FILTER (WHERE ppct IS NULL AND NOT loe) = 0 THEN sum(iw * ppct) FILTER (WHERE NOT loe) / sum(iw) FILTER (WHERE NOT loe) END AS pplan,
           CASE WHEN count(*) FILTER (WHERE NOT loe) = 0 THEN 1
                ELSE coalesce(sum(iw) FILTER (WHERE ppct IS NOT NULL AND NOT loe), 0) / sum(iw) FILTER (WHERE NOT loe) END AS cov,
           coalesce(sum(iw * pct) FILTER (WHERE ppct IS NOT NULL AND NOT loe), 0) AS pa_num,
           coalesce(sum(iw * ppct) FILTER (WHERE ppct IS NOT NULL AND NOT loe), 0) AS pp_num,
           coalesce(sum(iw) FILTER (WHERE ppct IS NOT NULL), 0) AS pw
    FROM it GROUP BY gk, act
  ), bnd AS (
    SELECT s.region_id::text AS gk,
           min(coalesce(t.planned_start, t.baseline_date, t.planned_date)) AS start0,
           max(coalesce(t.planned_date, t.baseline_date, t.due_date)) AS end0,
           max(coalesce(t.actual_date, t.approved_date::date, t.updated_at::date)) FILTER (WHERE t.state = 'approved') AS last_actual,
           count(*) FILTER (WHERE t.state <> 'approved') AS open_n
    FROM _dsite s JOIN public.task_instances t ON t.site_id = s.id AND t.state NOT IN ('na', 'skipped') AND NOT t.is_na
    WHERE p_group = 'region' AND NOT s.cancelled
    GROUP BY 1
  ), tot AS (
    SELECT gk, max(label) AS label, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL AND plannable) = 0 THEN sum(aw * pplan) FILTER (WHERE plannable) / sum(aw) FILTER (WHERE plannable) END AS planned,
           sum(aw * cov) / sum(aw) AS coverage,
           sum(aw * pa_num / nullif(swl, 0)) AS pa, sum(aw * pp_num / nullif(swl, 0)) AS pp, sum(aw * pw / nullif(swl, 0)) AS pwt
    FROM act GROUP BY gk
  ), aj AS (
    SELECT gk, jsonb_object_agg(act, round(apct * 100, 3)) AS j, jsonb_object_agg(act, round(pplan * 100, 3)) FILTER (WHERE pplan IS NOT NULL) AS jp FROM act GROUP BY gk
  ), ij AS (
    SELECT gk, jsonb_object_agg(item, round(pct * 100, 3)) AS j FROM it GROUP BY gk
  ), lb AS (
    -- 9543 (B11): late and blocked task counts of the group. Late mirrors the _dtask rule of 0038 (open and past the due date on
    -- the working-day calendar); blocked is a locked task (waiting behind its predecessors or a gate). Read only.
    SELECT CASE p_group WHEN 'region' THEN s.region_id::text WHEN 'site' THEN s.site_code ELSE 'all' END AS gk,
           count(*) FILTER (WHERE t.state = 'locked') AS blocked,
           count(*) FILTER (WHERE t.sla_start_date IS NOT NULL AND t.sla_start_date <= ref
                            AND t.state NOT IN ('locked', 'na', 'skipped') AND NOT t.is_na
                            AND NOT (p_excl AND t.admin_override)
                            AND t.due_date IS NOT NULL
                            AND NOT (t.state = 'approved' AND coalesce(t.sla_end_date, t.actual_date, t.approved_date, ref) <= ref)
                            AND eff > t.due_date) AS late
    FROM _dsite s JOIN public.task_instances t ON t.site_id = s.id
    WHERE NOT s.cancelled
    GROUP BY 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', t.gk, 'label', t.label,
      'progress_pct', round(t.actual * 100, 3), 'planned_pct', round(t.planned * 100, 3),
      'spi', CASE WHEN t.planned > 0 THEN round(t.actual / t.planned, 3) END,
      'progress_vs_plan_index', CASE WHEN t.planned > 0 THEN round(t.actual / t.planned, 3) END,
      'plan_coverage_pct', round(t.coverage * 100, 3),
      'forecast_date', CASE WHEN p_group <> 'region' OR b.gk IS NULL THEN NULL
          WHEN b.open_n = 0 THEN b.last_actual
          WHEN t.planned > 0 AND t.actual > 0 AND b.start0 IS NOT NULL AND b.end0 IS NOT NULL AND b.end0 > b.start0
            THEN (b.start0 + ceil((b.end0 - b.start0)::numeric / (t.actual / t.planned))::int)::date END,
      'partial_index', CASE WHEN t.pwt > 0 THEN jsonb_build_object(
          'value', CASE WHEN t.pp > 0 THEN round(t.pa / t.pp, 3) END, 'coverage_pct', round(t.coverage * 100, 3),
          'actual_pct', round(t.pa / t.pwt * 100, 3), 'planned_pct', round(t.pp / t.pwt * 100, 3)) END,
      'late_tasks', coalesce(lb.late, 0), 'blocked_tasks', coalesce(lb.blocked, 0), -- 9543
      'activities', aj.j, 'planned_activities', aj.jp, 'items', ij.j
    ) ORDER BY CASE WHEN p_group = 'region' THEN lpad(t.gk, 3, '0') ELSE t.gk END), '[]'::jsonb)
  INTO out_ FROM tot t LEFT JOIN bnd b ON b.gk = t.gk JOIN aj ON aj.gk = t.gk LEFT JOIN ij ON ij.gk = t.gk LEFT JOIN lb ON lb.gk = t.gk;
  RETURN out_;
END $$;

CREATE OR REPLACE FUNCTION public.dash_core(p_ref date, p_scope integer[], p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_ws uuid, p_sections text[], p_snap date, p_group text, p_issue_scope integer[], p_issues boolean, p_view text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  out_ jsonb := '{}'::jsonb; ws uuid; wide boolean; all_regions boolean; need_tasks boolean; hl jsonb; ps_card jsonb; snap_ws uuid; flagged int; hist int; wf_versions int[];
  rows_none jsonb; rows_region jsonb; ms jsonb; live boolean := (p_ref = public.cal_today()); blk_ok boolean; appr text[]; gt jsonb;
  v_sites text := nullif(current_setting('pmis.dash_sites', true), '');   -- 0137: the site set of the unified filter (null = no filter)
BEGIN
  PERFORM public.dash_build_cal();
  IF p_snap IS NOT NULL THEN PERFORM public.dash_build_facts_snap(p_snap, p_scope, p_region, p_cluster, p_scenario);
  ELSE PERFORM public.dash_build_facts(p_ref, p_scope, p_region, p_cluster, p_scenario); END IF;
  -- 0137 (contract 0.15.45): the site set of the `filter` tree (GET /dashboard, /project-status, the export), computed by the API on `sites` for the caller and passed as
  -- the transaction-local setting pmis.dash_sites (uuids separated by commas, or the word none). It only narrows what the caller's regions already allow.
  IF v_sites IS NOT NULL THEN
    IF v_sites = 'none' THEN DELETE FROM _dsite;
    ELSE DELETE FROM _dsite s WHERE s.id NOT IN (SELECT x::uuid FROM unnest(string_to_array(v_sites, ',')) x); END IF;
    DELETE FROM _dms m WHERE NOT EXISTS (SELECT 1 FROM _dsite s WHERE s.id = m.site_id);
    IF to_regclass('pg_temp._dstr') IS NOT NULL THEN DELETE FROM _dstr d WHERE NOT EXISTS (SELECT 1 FROM _dsite s WHERE s.id = d.site_id); END IF;
  END IF;
  blk_ok := CASE WHEN p_snap IS NULL THEN live
                 ELSE EXISTS (SELECT 1 FROM public.site_snapshots ss WHERE ss.snapshot_date = p_snap AND public.dash_local_date(ss.created_at) = p_snap) END;
  IF p_snap IS NULL AND (p_stream IS NOT NULL OR p_sections && ARRAY['streams']) THEN PERFORM public.dash_build_streams(p_ref); END IF;
  IF p_stream IS NOT NULL THEN
    DELETE FROM _dsite s WHERE NOT EXISTS (SELECT 1 FROM _dstr x WHERE x.site_id = s.id AND x.stream = p_stream AND x.status <> 'na');
  END IF;
  IF p_view IS NOT NULL THEN
    PERFORM public.dash_build_view(p_view);
    DELETE FROM _dsite s WHERE NOT EXISTS (SELECT 1 FROM public.task_instances t JOIN _dview v ON v.id = t.task_def_id
                                           WHERE t.site_id = s.id AND t.state NOT IN ('na', 'skipped') AND NOT t.is_na);
  END IF;
  all_regions := p_scope IS NULL OR NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id <> ALL (p_scope));
  wide := all_regions AND p_region IS NULL AND p_cluster IS NULL AND p_scenario IS NULL AND p_stream IS NULL AND p_view IS NULL AND v_sites IS NULL;   -- 0137: a narrowed set is not the whole project
  need_tasks := p_sections && ARRAY['sla', 'delay', 'health', 'regions'];
  IF p_sections && ARRAY['headline', 'health', 'regions', 'ps'] THEN
    IF p_snap IS NOT NULL THEN
      SELECT weight_set_id INTO snap_ws FROM public.site_snapshots WHERE snapshot_date = p_snap AND weight_set_id IS NOT NULL LIMIT 1;
      ws := coalesce(p_ws, snap_ws, public.weight_set_in_force('project_status', p_ref));
      IF p_ws IS NULL AND snap_ws IS NOT NULL THEN PERFORM public.dash_build_items_snap(p_snap, ws); ELSE PERFORM public.dash_build_items(p_ref, ws, p_excl); END IF;
    ELSE
      ws := coalesce(p_ws, public.weight_set_in_force('project_status', p_ref));
      PERFORM public.dash_build_items(p_ref, ws, p_excl);
    END IF;
    rows_none := public.dash_ps_rows('none', wide, p_ref, p_excl); -- 9543
    rows_region := public.dash_ps_rows('region', wide, p_ref, p_excl); -- 9543
    ps_card := public.dash_ps_card(wide, rows_none);
  END IF;
  IF need_tasks THEN
    PERFORM public.dash_build_tasks(p_ref, p_stream, p_excl);
    IF p_view IS NOT NULL THEN
      DELETE FROM _dtask x WHERE NOT EXISTS (SELECT 1 FROM public.task_instances ti JOIN _dview v ON v.id = ti.task_def_id WHERE ti.id = x.id);
    END IF;
  END IF;

  SELECT array_agg(DISTINCT wd.version ORDER BY wd.version) INTO wf_versions FROM _dsite s JOIN public.workflow_definitions wd ON wd.id = s.wf;
  SELECT count(*) INTO flagged FROM public.task_instances t JOIN _dsite s ON s.id = t.site_id AND NOT s.cancelled WHERE t.admin_override OR t.historical_no_documents OR t.lock_bypassed OR t.historical_direct_approved;   -- 0085: a lock bypass too; 0092: a direct approval too
  SELECT count(*) INTO hist FROM public.task_instances t JOIN _dsite s ON s.id = t.site_id AND NOT s.cancelled WHERE t.historical_no_documents;   -- 0073 (Q462)
  out_ := jsonb_build_object('meta', jsonb_build_object('project_wide', wide, 'workflow_versions', coalesce(to_jsonb(wf_versions), '[]'::jsonb), 'override_flagged_count', flagged, 'historical_flagged_count', hist,
    'lock_bypass_flagged_count', (SELECT count(*) FROM public.task_instances t JOIN _dsite s ON s.id = t.site_id AND NOT s.cancelled WHERE t.lock_bypassed),
    'historical_direct_flagged_count', (SELECT count(*) FROM public.task_instances t JOIN _dsite s ON s.id = t.site_id AND NOT s.cancelled WHERE t.historical_direct_approved),   -- 0092
    'overrides_excluded', p_excl, 'weight_set_id', ws, 'blocked_gates_available', blk_ok));

  IF p_sections && ARRAY['headline'] THEN
    out_ := out_ || jsonb_build_object('headline', public.dash_sec_status(p_ref) || jsonb_build_object('final_closure', public.dash_sec_closure(p_ref), 'project_status', ps_card));
  END IF;
  IF p_sections && ARRAY['pipeline', 'headline'] THEN
    ms := public.dash_sec_milestones(p_ref, CASE WHEN p_stream IN (SELECT DISTINCT stream_code FROM _dms WHERE stream_code IS NOT NULL) THEN p_stream END);
    IF p_view IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(x.e ORDER BY x.n), '[]'::jsonb) INTO ms FROM jsonb_array_elements(ms) WITH ORDINALITY x(e, n) WHERE x.e ->> 'code' IN (SELECT code FROM _dviewms);
    END IF;
    -- Q186: a blocked count that cannot be known for the date is null ("historically unavailable"), not 0
    SELECT coalesce(jsonb_agg(CASE WHEN blk_ok THEN x.e || jsonb_build_object('blocked_available', true)
                                   ELSE x.e || jsonb_build_object('blocked', NULL, 'blocked_available', false) END ORDER BY x.n), '[]'::jsonb)
    INTO ms FROM jsonb_array_elements(ms) WITH ORDINALITY x(e, n);
    out_ := out_ || jsonb_build_object('milestones', ms);
  END IF;
  IF p_sections && ARRAY['streams'] THEN out_ := out_ || jsonb_build_object('streams', public.dash_sec_streams()); END IF;
  IF p_sections && ARRAY['sla'] THEN out_ := out_ || jsonb_build_object('sla', public.dash_sec_sla(p_ref)); END IF;
  IF p_sections && ARRAY['gates'] THEN
    IF live THEN gt := public.dash_sec_gates(p_ref) || jsonb_build_object('status', 'live');
    ELSIF blk_ok THEN
      gt := jsonb_build_object('available', false, 'status', 'snapshot', 'by_gate', '[]'::jsonb, 'items', '[]'::jsonb,
        'blocked_total', (SELECT count(*) FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled WHERE m.blocked));
    ELSE
      gt := jsonb_build_object('available', false, 'status', 'historically_unavailable', 'blocked_total', NULL, 'by_gate', '[]'::jsonb, 'items', '[]'::jsonb);
    END IF;
    out_ := out_ || jsonb_build_object('gates', gt);
  END IF;
  IF p_sections && ARRAY['issues'] THEN
    out_ := out_ || jsonb_build_object('issues', CASE WHEN p_issues THEN public.dash_sec_issues(p_ref, p_issue_scope) ELSE NULL END);
  END IF;
  IF p_sections && ARRAY['health', 'regions'] THEN
    hl := public.dash_sec_health(p_ref, wide, p_issue_scope, p_issues, rows_none, rows_region);
    -- D16: the draft label sits on each factor the owner has not approved; the index itself carries none (Q121)
    SELECT coalesce(array_agg(x), ARRAY[]::text[]) INTO appr FROM jsonb_array_elements_text(public.calc_setting('dashboard.health_approved_factors', '["D", "I"]'::jsonb)) x;
    hl := hl || jsonb_build_object('draft', false,
      'components', coalesce((SELECT jsonb_agg(c.e || jsonb_build_object('draft', NOT ((c.e ->> 'code') = ANY (appr))) ORDER BY c.n)
                              FROM jsonb_array_elements(hl -> 'components') WITH ORDINALITY c(e, n)), '[]'::jsonb),
      'draft_factors', coalesce((SELECT jsonb_agg(c.e ->> 'code' ORDER BY c.n) FROM jsonb_array_elements(hl -> 'components') WITH ORDINALITY c(e, n)
                                 WHERE NOT ((c.e ->> 'code') = ANY (appr))), '[]'::jsonb),
      'approved_factors', to_jsonb(appr));
  END IF;
  IF p_sections && ARRAY['health'] THEN out_ := out_ || jsonb_build_object('health', hl); END IF;
  IF p_sections && ARRAY['delay'] THEN out_ := out_ || jsonb_build_object('delay', public.dash_sec_delay(p_ref)); END IF;
  IF p_sections && ARRAY['regions'] THEN out_ := out_ || jsonb_build_object('regions', public.dash_sec_regions(hl, true, rows_region)); END IF;
  IF p_sections && ARRAY['ps'] THEN
    out_ := out_ || jsonb_build_object('ps', jsonb_build_object('card', ps_card, 'rows', CASE WHEN p_group = 'region' THEN rows_region WHEN p_group = 'site' THEN public.dash_ps_rows('site', wide, p_ref, p_excl) ELSE '[]'::jsonb END,
      'sites_in_scope', (SELECT count(*) FROM _dsite WHERE NOT cancelled)));
  END IF;
  RETURN out_;
END $function$;
-- grants and revokes unchanged: the new signature is recreated with the security definer and search_path attributes
-- of the old one, which carry the grants over (the pmis_app execute grant is attached to the function's attributes,
-- and the roles that could call it keep that ability on the new signature).
