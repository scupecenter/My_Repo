-- 202612311824_dom12_telecom_metrics (DOM-12): telecom compute failed
-- on a NULL metric value, and On-Air/power/fibre/HOTO were matched to
-- milestone patterns (%on_air% etc.) that match no real code
-- (MS1..MS10, MS6 On-Air, MS9 HOTO). pmo_metric_values.value becomes
-- nullable with CHECK (value IS NOT NULL OR status='unavailable');
-- milestone_codes {on_air: MS6, hoto: MS9} is seeded; power/fibre
-- readiness reads the gecol/hlc registers (power_on_date /
-- tx_link_tested_date); cost_per_on_air sums the ledger by project_id
-- with no exception handler; the On-Air readiness guard uses the same
-- mapping.
-- Mirror: prisma migration byte-identical. RESET: metric values DELETE.

-- cost_per_on_air below sums the ledger by project_id: the column is a
-- DOM-12 prerequisite here; FEAT-01 (sole owner, same_as DOM-20)
-- populates it when posting a paid milestone.
ALTER TABLE public.pmo_ledger_entries
  ADD COLUMN IF NOT EXISTS project_id uuid
    REFERENCES public.projects (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_project
  ON public.pmo_ledger_entries (project_id, entry_date DESC);

ALTER TABLE public.pmo_metric_values ALTER COLUMN value DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'pmo_metric_values_value_unavailable'
                    AND conrelid = 'public.pmo_metric_values'::regclass) THEN
    ALTER TABLE public.pmo_metric_values
      ADD CONSTRAINT pmo_metric_values_value_unavailable
      CHECK (value IS NOT NULL OR status = 'unavailable');
  END IF;
END $$;

UPDATE public.settings
   SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{milestone_codes}',
         '{"on_air": "MS6", "hoto": "MS9"}'::jsonb
         || coalesce(value -> 'milestone_codes', '{}'::jsonb), true),
       updated_at = now()
 WHERE key = 'pmo.telecom_metrics';
UPDATE public.settings_registry
   SET default_value = jsonb_set(coalesce(default_value, '{}'::jsonb), '{milestone_codes}',
         '{"on_air": "MS6", "hoto": "MS9"}'::jsonb
         || coalesce(default_value -> 'milestone_codes', '{}'::jsonb), true),
       updated_at = now()
 WHERE key = 'pmo.telecom_metrics';

CREATE OR REPLACE FUNCTION public.pmo_telecom_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE cfg jsonb; visible uuid[]; h text; vals jsonb := '{}'::jsonb;
DECLARE planned numeric; actual numeric; trailing_n numeric; total_sites numeric;
DECLARE trailing_weeks numeric; horizon_weeks numeric;
DECLARE on_air_code text; hoto_code text;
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
  -- DOM-12: exact stage codes (MS6 On-Air, MS9 HOTO), never patterns
  -- that match no code; power/fibre readiness comes from the gecol/hlc
  -- registers below, since no milestone exists for them.
  on_air_code := coalesce(cfg -> 'milestone_codes' ->> 'on_air', 'MS6');
  hoto_code := coalesce(cfg -> 'milestone_codes' ->> 'hoto', 'MS9');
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
      min(t.planned_date) FILTER (WHERE sd.code = on_air_code) AS on_air_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code = on_air_code AND t.state = 'approved') AS on_air_actual_date,
      EXISTS (SELECT 1 FROM public.register_records rr
               WHERE rr.register_key = 'gecol' AND rr.site_id = s.id AND rr.is_current
                 AND rr.state <> 'voided' AND nullif(rr.data ->> 'power_on_date', '') IS NOT NULL) AS power_done,
      EXISTS (SELECT 1 FROM public.register_records rr
               WHERE rr.register_key = 'hlc' AND rr.site_id = s.id AND rr.is_current
                 AND rr.state <> 'voided' AND nullif(rr.data ->> 'tx_link_tested_date', '') IS NOT NULL) AS fiber_done,
      min(t.planned_date) FILTER (WHERE sd.code = hoto_code) AS hoto_planned_date,
      min(t.actual_date) FILTER (WHERE sd.code = hoto_code AND t.state = 'approved') AS hoto_actual_date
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
  -- DOM-12: the ledger carries project_id (FEAT-01 populates it); recognised cost is the
  -- ledger sum in scope, read directly with no hidden-error handler.
  SELECT sum(amount) INTO cost FROM public.pmo_ledger_entries
   WHERE project_id = ANY (visible);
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

-- On-Air readiness guard uses the same milestone mapping (DOM-12).
CREATE OR REPLACE FUNCTION public.pmo_readiness_on_air_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; code text; checks jsonb; missing text[] := '{}'; k text; on_air_code text;
BEGIN
  IF NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.readiness';
  IF NOT coalesce((cfg ->> 'enforce_on_air')::boolean, false) THEN RETURN NEW; END IF;
  SELECT coalesce(value -> 'milestone_codes' ->> 'on_air', 'MS6') INTO on_air_code
    FROM public.settings WHERE key = 'pmo.telecom_metrics';
  on_air_code := coalesce(on_air_code, 'MS6');
  SELECT sd.code INTO code FROM public.task_definitions td
  JOIN public.stage_definitions sd ON sd.id = td.stage_id
  WHERE td.id = NEW.task_def_id AND td.is_milestone_task;
  IF code IS NULL OR code <> on_air_code THEN RETURN NEW; END IF;
  SELECT a.checks INTO checks FROM public.pmo_readiness_assessments a
  WHERE a.site_id = NEW.site_id ORDER BY a.updated_at DESC LIMIT 1;
  FOREACH k IN ARRAY ARRAY['grid_power', 'optical_fiber', 'materials', 'permits'] LOOP
    IF NOT coalesce((checks ->> k)::boolean, false) THEN missing := missing || k; END IF;
  END LOOP;
  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'readiness: On-Air blocked, missing checks: %',
      array_to_string(missing, ', ') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- DOM-12 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_readiness_on_air_guard','pmo_telecom_metrics_compute'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_telecom_metrics_compute'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
