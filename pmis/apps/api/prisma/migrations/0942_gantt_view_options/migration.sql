-- 0942_gantt_view_options (work item V-4): the site timeline (Gantt) shows its dependency connectors and its baseline ghost bars as configured in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   gantt {deps, ghost, critical} - draw the dependency connectors, draw the ghost bar from the baseline date to the current date (both default on), mark the critical path of the stage dependency (UX-8, default on: the critical path summary of the timeline).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. Plus one read function, plan_freeze_site_dates (a saved plan as the baseline of the timeline). No table, no permission change.
-- Mirror: apps/api/prisma/migrations/0942_gantt_view_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"gantt": {"deps": true, "ghost": true, "critical": true}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''gantt''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'gantt';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/gantt', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('deps', 'ghost', 'critical') THEN errs := errs || public.reg_err_item('/sections/gantt/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'deps' IS NOT NULL AND jsonb_typeof(s -> 'deps') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/gantt/deps', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'ghost' IS NOT NULL AND jsonb_typeof(s -> 'ghost') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/gantt/ghost', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'critical' IS NOT NULL AND jsonb_typeof(s -> 'critical') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/gantt/critical', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"gantt"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/gantt' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- V-4 saved baseline: the site timeline can compare against a SAVED plan (a frozen plan of 0621, "plan freeze"), not only the official baseline.
-- Read only: the baseline dates one frozen plan holds for one site. Same right as the frozen plans list (view on the dashboard module), limited to the caller's regions.
-- No table, no permission key: the frozen plans, their naming, hiding and audit are those of 0621 (System Admin freezes).
CREATE OR REPLACE FUNCTION public.plan_freeze_site_dates(p_freeze uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; f record; d jsonb;
BEGIN
  regs := public.plan_freeze_scope(false);
  SELECT id, label, frozen_at INTO f FROM public.plan_freezes WHERE id = p_freeze AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_object_agg(r.milestone_code, r.baseline_date), '{}'::jsonb) INTO d
    FROM public.plan_freeze_rows r
   WHERE r.freeze_id = p_freeze AND r.site_id = p_site AND (regs IS NULL OR r.region_id = ANY (regs));
  RETURN jsonb_build_object('freeze_id', f.id, 'label', f.label, 'frozen_at', f.frozen_at, 'dates', d);
END $$;
ALTER FUNCTION public.plan_freeze_site_dates(uuid, uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.plan_freeze_site_dates(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.plan_freeze_site_dates(uuid, uuid) TO pmis_definer, pmis_app;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gantt_view_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section gantt added to ui.features'),
        'The site timeline shows dependency connectors and baseline ghost bars as set in Settings (migration 0942, V-4, contract 0.15.942).');
