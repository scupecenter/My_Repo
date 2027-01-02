-- 202612310603_pmo_telecom_metrics_correct (PMO-10): pmo_telecom_metrics_compute
-- reads the planned/actual On-Air milestone dates, power/fibre scope
-- completion from their own milestones, HOTO from the handover
-- milestone, late = planned date passed and not on air; trailing and
-- horizon weeks come from pmo.telecom_metrics; enabled=false refuses;
-- cost_per_on_air from recognised cost when a ledger exists, NULL
-- (never 0) when unavailable. Milestone stage codes are settings
-- (pmo.telecom_metrics.milestone_codes) with pattern defaults.
-- pmo_telecom_metrics_tick() is the daily tick door (12861 seed).
-- Mirror: db/sql byte-identical. RESET: metric values DELETE; setting KEEP.
CREATE OR REPLACE FUNCTION public.pmo_telecom_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE cfg jsonb; visible uuid[]; h text; vals jsonb := '{}'::jsonb;
DECLARE planned numeric; actual numeric; trailing_n numeric; total_sites numeric;
DECLARE trailing_weeks numeric; horizon_weeks numeric;
DECLARE on_air_pat text; power_pat text; fiber_pat text; hoto_pat text;
DECLARE k text; v numeric; num numeric; den numeric; cost numeric;
BEGIN
  IF actor IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_scope_key IS NULL OR p_scope_key <> 'all' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/scope_key','invalid','''all'' for the telecom keys.'))));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.telecom_metrics';
  cfg := coalesce(cfg, '{}'::jsonb);
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Telecom metrics are off.'));
  END IF;
  trailing_weeks := greatest(coalesce((cfg ->> 'trailing_rate_weeks')::numeric, 4), 1);
  horizon_weeks := greatest(coalesce((cfg ->> 'forecast_horizon_weeks')::numeric, 4), 0);
  on_air_pat := coalesce(cfg -> 'milestone_codes' ->> 'on_air', '%on_air%');
  power_pat := coalesce(cfg -> 'milestone_codes' ->> 'grid_power', '%power%');
  fiber_pat := coalesce(cfg -> 'milestone_codes' ->> 'optical_fiber', '%fiber%');
  hoto_pat := coalesce(cfg -> 'milestone_codes' ->> 'hoto', '%hoto%');
  visible := coalesce(public.pmo_member_project_ids(actor), '{}'::uuid[]);
  IF actor IS NULL THEN
    SELECT coalesce(array_agg(DISTINCT project_id), '{}'::uuid[]) INTO visible
    FROM public.sites WHERE is_active AND project_id IS NOT NULL;
  END IF;
  h := md5(coalesce(array_to_string(visible, ','), '') || '|telecom|' || ref::text);

  CREATE TEMP TABLE IF NOT EXISTS pmo_telecom_ms ON COMMIT DROP AS (
    SELECT s.id AS site_id, s.project_id, s.overall_status::text AS status,
      s.scope_gecol_power, s.scope_hlc_fiber, s.scope_tower_erection,
      s.scope_site_adaption, s.scope_te_full, s.cw_delivery_model,
      min(t.planned_date) FILTER (WHERE sd.code ILIKE on_air_pat) AS on_air_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code ILIKE on_air_pat AND t.state = 'approved') AS on_air_actual_date,
      bool_or(sd.code ILIKE power_pat AND t.state = 'approved') AS power_done,
      bool_or(sd.code ILIKE fiber_pat AND t.state = 'approved') AS fiber_done,
      min(t.planned_date) FILTER (WHERE sd.code ILIKE hoto_pat) AS hoto_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code ILIKE hoto_pat AND t.state = 'approved') AS hoto_actual_date
    FROM public.sites s
    LEFT JOIN public.task_instances t ON t.site_id = s.id
    LEFT JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    LEFT JOIN public.stage_definitions sd ON sd.id = td.stage_id
    WHERE s.project_id = ANY (visible) AND s.is_active AND s.overall_status <> 'cancelled'
    GROUP BY s.id
  );
  SELECT
    count(*) FILTER (WHERE on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref),
    count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref),
    count(*) FILTER (WHERE on_air_actual_date IS NOT NULL
      AND on_air_actual_date > ref - (trailing_weeks * 7)::int AND on_air_actual_date <= ref),
    count(*)
  INTO planned, actual, trailing_n, total_sites FROM pmo_telecom_ms;

  FOR k, v, num, den IN
    SELECT 'on_air_planned', planned, planned, total_sites
    UNION ALL SELECT 'on_air_actual', actual, actual, planned
    UNION ALL SELECT 'on_air_rate_pct',
      CASE WHEN planned > 0 THEN round(100 * actual / planned, 2) END, actual, planned
    UNION ALL SELECT 'on_air_forecast',
      least(total_sites, actual + round(trailing_n / trailing_weeks * horizon_weeks)), actual, planned
    UNION ALL SELECT 'grid_power_ready_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_gecol_power = 'yes' AND coalesce(power_done, false))::numeric AS num,
        count(*) FILTER (WHERE scope_gecol_power = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_gecol_power = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_gecol_power = 'yes' AND coalesce(power_done, false))
            / count(*) FILTER (WHERE scope_gecol_power = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'optical_fiber_ready_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND coalesce(fiber_done, false))::numeric AS num,
        count(*) FILTER (WHERE scope_hlc_fiber = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_hlc_fiber = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND coalesce(fiber_done, false))
            / count(*) FILTER (WHERE scope_hlc_fiber = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'cw_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')
          AND status = 'completed')::numeric AS num,
        count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')
            AND status = 'completed')
            / count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'te_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE scope_te_full = 'yes' AND status = 'completed')::numeric AS num,
        count(*) FILTER (WHERE scope_te_full = 'yes')::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE scope_te_full = 'yes') > 0
          THEN round(100.0 * count(*) FILTER (WHERE scope_te_full = 'yes' AND status = 'completed')
            / count(*) FILTER (WHERE scope_te_full = 'yes'), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'hoto_complete_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE hoto_actual_date IS NOT NULL AND hoto_actual_date <= ref)::numeric AS num,
        count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE hoto_actual_date IS NOT NULL AND hoto_actual_date <= ref)
            / count(*) FILTER (WHERE hoto_planned_date IS NOT NULL AND hoto_planned_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'contractor_on_air_share_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)::numeric AS num,
        count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref)
            / count(*) FILTER (WHERE on_air_actual_date IS NOT NULL AND on_air_actual_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
    UNION ALL SELECT 'contractor_late_pct', x.pct, x.num, x.den FROM (
      SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_planned_date IS NOT NULL AND on_air_planned_date < ref
          AND (on_air_actual_date IS NULL OR on_air_actual_date > ref))::numeric AS num,
        count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
          AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref)::numeric AS den,
        CASE WHEN count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
            AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref) > 0
          THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_planned_date IS NOT NULL AND on_air_planned_date < ref
              AND (on_air_actual_date IS NULL OR on_air_actual_date > ref))
            / count(*) FILTER (WHERE cw_delivery_model = 'outsourced'
              AND on_air_planned_date IS NOT NULL AND on_air_planned_date <= ref), 2) END AS pct FROM pmo_telecom_ms) x
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash,
      computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
    VALUES (p_scope_key, k, ref, v, h, actor, 'pmo_telecom_metrics_compute',
      (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k),
      CASE WHEN v IS NULL THEN 'unavailable' ELSE 'available' END,
      CASE WHEN v IS NULL THEN 'no sites in this scope' ELSE NULL END, num, den)
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value,
      inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by,
      contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version,
      status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
      coverage_num = EXCLUDED.coverage_num, coverage_den = EXCLUDED.coverage_den;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;

  -- cost_per_on_air: recognised cost / on-air actual; NULL when no cost.
  cost := NULL;
  IF to_regclass('public.pmo_ledger_entries') IS NOT NULL THEN
    BEGIN EXECUTE $q$ SELECT sum(amount) FROM public.pmo_ledger_entries
      WHERE project_id = ANY ($1) $q$ INTO cost USING visible;
    EXCEPTION WHEN OTHERS THEN cost := NULL; END;
  END IF;
  IF cost IS NULL AND to_regclass('public.pmo_baseline_costs') IS NOT NULL THEN
    BEGIN SELECT sum(actual_amount) INTO cost FROM public.pmo_baseline_costs;
    EXCEPTION WHEN OTHERS THEN cost := NULL; END;
  END IF;
  v := CASE WHEN cost IS NOT NULL AND actual > 0 THEN round(cost / actual, 2) END;
  INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash,
    computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
  VALUES (p_scope_key, 'cost_per_on_air', ref, v, h, actor, 'pmo_telecom_metrics_compute',
    (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = 'cost_per_on_air'),
    CASE WHEN v IS NULL THEN 'unavailable' ELSE 'available' END,
    CASE WHEN v IS NULL THEN 'no recognised cost in scope' ELSE NULL END, cost, actual)
  ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value,
    inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by,
    contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version,
    status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
    coverage_num = EXCLUDED.coverage_num, coverage_den = EXCLUDED.coverage_den;
  vals := vals || jsonb_build_object('cost_per_on_air', v);
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(),
    'inputs_hash', h, 'metrics', vals,
    'basis', 'planned/actual On-Air milestone dates; power/fibre/HOTO from their own milestones; settings trailing/horizon weeks');
END $$;

CREATE OR REPLACE FUNCTION public.pmo_telecom_metrics_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.telecom_metrics';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'telecom_metrics_off');
  END IF;
  RETURN public.pmo_telecom_metrics_compute('all', public.cal_today());
END $$;
