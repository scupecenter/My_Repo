-- 2780_dashboard_thresholds (contract 0.15.2780, settings review item 1): the two day counts of the dashboard operations cards, now one setting with an editor. Existing values are the defaults.
-- Mirror: db/sql/2780_dashboard_thresholds.sql (kept identical).
--
-- Why: an admin could not change how many days an open risk or issue may sit unchanged before the dashboard counts it as stale (30), or how many days ahead an invoice counts as due soon (7).
-- The setting dashboard.thresholds = {stale_days, due_soon_days}. Each default is the number the code used before, so nothing changes until an admin saves a value.
-- The object may carry more day counts later (for example the data hub change window) without a new key.
-- Reuse: the `settings` table and the audited definer pattern. No table, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app.
--   1. dashboard_thresholds_json(): the setting merged over the defaults, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_dashboard_thresholds(thresholds, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `dashboard_thresholds_update`.

CREATE OR REPLACE FUNCTION dashboard_thresholds_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"stale_days": 30, "due_soon_days": 7}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.thresholds';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_dashboard_thresholds(p_thresholds jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.thresholds', '{}'::jsonb, 'Settings review item 1: days before an open risk or issue counts as stale, and days ahead an invoice counts as due soon. Defaults are the former code values.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.thresholds' FOR UPDATE;
  cur := public.dashboard_thresholds_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_thresholds IS NULL OR jsonb_typeof(p_thresholds) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_thresholds) LOOP
      IF k NOT IN ('stale_days', 'due_soon_days') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['stale_days', 'due_soon_days'] LOOP
      lo := 1;
      hi := CASE k WHEN 'stale_days' THEN 365 ELSE 90 END;
      IF jsonb_typeof(p_thresholds -> k) IS DISTINCT FROM 'number' OR (p_thresholds ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_thresholds ->> k)::int NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', format('%s to %s.', lo, hi));
      ELSE
        clean := clean || jsonb_build_object(k, (p_thresholds ->> k)::int);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'dashboard.thresholds';
  after := public.dashboard_thresholds_json();
  PERFORM public.log_audit_write('dashboard_thresholds_update', 'setting', 'dashboard.thresholds', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dashboard_thresholds_json()', 'admin_save_dashboard_thresholds(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
