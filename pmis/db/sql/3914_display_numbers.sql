-- 3914_display_numbers (contract 0.15.3914, settings deep review item 22): one organization number format, shared by the dashboard and the tables.
-- Mirror of this file: db/sql/3914_display_numbers.sql (kept byte-identical).
--
-- WHY. Plain figures grouped and read differently per screen: the dashboard had its own number format (1071), the tables each formatted
-- their own way, and there was no organization-wide choice. The setting display.numbers = {grouping, arabic_digits, na_label} holds the
-- one format; every default is the value the screens used before (grouping on, latin digits, the dash for a missing figure), so nothing
-- changes until an admin saves a value. The dashboard keeps its own section of ui.features as the more specific choice; when it has none,
-- it follows this setting. Money keeps its own formatters (the currency is a separate proposal).
-- Reuse: the `settings` table and the audited definer pattern (as files.limits of 2771). No table, no permission key, no role.
-- Two functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of every settings door):
--   1. display_numbers_json(): the setting merged over the defaults, version (seconds of the last change, 0 when never changed),
--      updated_at, updated_by, can_edit. Every signed-in user reads it (the screens format with it).
--   2. admin_save_display_numbers(numbers, reason, version): admin.settings edit for all regions, a reason, a step-up and If-Match;
--      one audit row `display_numbers_update`.

CREATE OR REPLACE FUNCTION display_numbers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"grouping": true, "arabic_digits": false, "na_label": ""}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'display.numbers';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_display_numbers(p_numbers jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('display.numbers', '{}'::jsonb, 'Settings deep review item 22: the organization number format (grouping, Arabic-Indic digits, the not-available word) shared by the dashboard and the tables. Defaults are the former code behavior.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'display.numbers' FOR UPDATE;
  cur := public.display_numbers_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_numbers IS NULL OR jsonb_typeof(p_numbers) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_numbers) LOOP
      IF k NOT IN ('grouping', 'arabic_digits', 'na_label') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['grouping', 'arabic_digits'] LOOP
      IF jsonb_typeof(p_numbers -> k) IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'True or false.');
      ELSE
        clean := clean || jsonb_build_object(k, (p_numbers ->> k)::boolean);
      END IF;
    END LOOP;
    IF jsonb_typeof(p_numbers -> 'na_label') IS DISTINCT FROM 'string' THEN
      errs := errs || public.reg_err_item('/na_label', 'invalid', 'A short text.');
    ELSIF char_length(p_numbers ->> 'na_label') > 20 THEN
      errs := errs || public.reg_err_item('/na_label', 'invalid', 'At most 20 characters.');
    ELSE
      clean := clean || jsonb_build_object('na_label', btrim(p_numbers ->> 'na_label'));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by' - 'can_edit';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'display.numbers';
  after := public.display_numbers_json();
  PERFORM public.log_audit_write('display_numbers_update', 'setting', 'display.numbers', before, after - 'version' - 'updated_at' - 'updated_by' - 'can_edit', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['display_numbers_json()', 'admin_save_display_numbers(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
