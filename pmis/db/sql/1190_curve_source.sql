-- 1190_curve_source (contract 0.15.1190): where the progress curve of the dashboard reads its figures is a Settings choice, and the typed values can be left out of it.
-- Mirror: db/sql/1190_curve_source.sql (kept byte-identical).
--
-- The S-curve card (planned vs actual, weekly velocity, forecast) read only the frozen weekly Project Status snapshots, and the whole-project figure there
-- also carries the central items typed by hand (manual values and manual plan points). This migration adds:
--   1. curve_source_json() / admin_save_curve_source(source, reason, version): setting dashboard.curve_source, 'snapshots' (default, today's behaviour),
--      'tasks' (computed on read from task data) or 'tasks_reports' (task data plus the Site Daily Reports, available once that register exists).
--      Guarded like forecast_method: admin.settings edit for all regions, a reason, If-Match, one audit row `curve_source_update`.
--   2. dash_build_wi(uuid) is patched IN PLACE and idempotently: when the transaction setting pmis.dash_no_manual is 'on', a central item that is not measured
--      from tasks gets weight 0, so every figure of that run reads task data only (typed values stay as an override in the Project Status card, never in the curve).
-- No table, no data change, no snapshot rewritten.

CREATE OR REPLACE FUNCTION curve_source_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; m text;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.curve_source';
  m := coalesce(s.value #>> '{}', 'snapshots');
  RETURN jsonb_build_object(
    'source', m,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_curve_source(p_source text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.curve_source', to_jsonb('snapshots'::text), 'Where the progress curve (planned vs actual, velocity and forecast) reads its figures: snapshots (the frozen weekly Project Status snapshots), tasks (computed from task data) or tasks_reports (tasks plus the Site Daily Reports).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.curve_source' FOR UPDATE;
  cur := public.curve_source_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_source IS NULL OR p_source NOT IN ('snapshots', 'tasks', 'tasks_reports') THEN
    errs := errs || public.reg_err_item('/source', 'invalid', 'snapshots, tasks or tasks_reports.');
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = to_jsonb(p_source), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.curve_source';
  after := public.curve_source_json();
  PERFORM public.log_audit_write('curve_source_update', 'setting', 'dashboard.curve_source', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['curve_source_json()', 'admin_save_curve_source(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['curve_source_json()', 'admin_save_curve_source(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

DO $$
DECLARE def text;
  anchor text := 'coalesce(i.weight, 0) AS iw';
  repl text := $r$CASE WHEN coalesce(current_setting('pmis.dash_no_manual', true), '') = 'on' AND jsonb_typeof(i.measure_rule) = 'object'
                       AND coalesce((i.measure_rule ->> 'central')::boolean, false) AND coalesce(i.measure_rule ->> 'method', 'none') <> 'tasks'
                  THEN 0 ELSE coalesce(i.weight, 0) END AS iw$r$;
BEGIN
  def := pg_get_functiondef('public.dash_build_wi(uuid)'::regprocedure);
  IF position('dash_no_manual' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'dash_build_wi() has no item weight to patch'; END IF;
    EXECUTE replace(def, anchor, repl);
  END IF;
END $$;
