-- 1220_dash_tab_activities (contract 0.15.1220): which Project Status activities each dashboard tab counts, editable in Settings > Dashboard.
-- Mirror: db/sql/1220_dash_tab_activities.sql (kept byte-identical).
--
-- The tab is the dashboard view filter. PMO counts every activity. The CW tab counts the activities listed in the setting key `cw` and the TE tab those in `te`
-- (default CW = A2, A4 and TE = A5, A6, A7). The tab figure is the weighted mean of the listed activities that could be measured, with their own weights.
-- Nothing stored is rewritten: the figure is computed on every read, and saved snapshots keep their values.
-- This migration adds only a guarded reader and a guarded writer, the same shape as the weekly snapshot day (0570). No new table, no change to dash_project_status.
--   1. dash_tab_activities_json(): cw, te, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_dash_tab_activities(cw, te, reason, version): admin.settings edit for all regions, a reason, If-Match, one to thirty activity codes per tab,
--      one audit row `dash_tab_activities_update` with before and after.

CREATE OR REPLACE FUNCTION dash_tab_activities_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.tab_activities';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'cw', CASE WHEN jsonb_typeof(v -> 'cw') = 'array' THEN v -> 'cw' ELSE '["A2","A4"]'::jsonb END,
    'te', CASE WHEN jsonb_typeof(v -> 'te') = 'array' THEN v -> 'te' ELSE '["A5","A6","A7"]'::jsonb END,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_dash_tab_activities(p_cw jsonb, p_te jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; t text; arr jsonb; bad boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.tab_activities', '{"cw":["A2","A4"],"te":["A5","A6","A7"]}'::jsonb, 'The Project Status activities the CW and TE dashboard tabs count (PMO counts all).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.tab_activities' FOR UPDATE;
  cur := public.dash_tab_activities_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOREACH t IN ARRAY ARRAY['cw', 'te'] LOOP
    arr := CASE t WHEN 'cw' THEN p_cw ELSE p_te END;
    bad := arr IS NULL OR jsonb_typeof(arr) <> 'array' OR jsonb_array_length(arr) < 1 OR jsonb_array_length(arr) > 30
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(arr) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[A-Z][0-9]{1,3}$')
      OR (SELECT count(DISTINCT e #>> '{}') FROM jsonb_array_elements(arr) e) <> jsonb_array_length(arr);
    IF coalesce(bad, true) THEN
      errs := errs || public.reg_err_item('/' || t, 'invalid', 'One to 30 different activity codes, such as A2.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('cw', p_cw, 'te', p_te), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.tab_activities';
  after := public.dash_tab_activities_json();
  PERFORM public.log_audit_write('dash_tab_activities_update', 'setting', 'dashboard.tab_activities', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dash_tab_activities_json()', 'admin_save_dash_tab_activities(jsonb,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['dash_tab_activities_json()', 'admin_save_dash_tab_activities(jsonb,jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
