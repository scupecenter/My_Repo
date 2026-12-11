-- 10284: "every working hour" schedule cadence (C1-7). Additive: one settings key, four functions, patches in place of two existing functions. No new table.
-- A schedule may now run every working hour: each working day (Sunday to Thursday by default, 08:00 to 16:00, Africa/Tripoli, with a holiday list)
-- the export runs once an hour. The cadence is read from the one settings key org.working_hours, changed only by a System Admin.
-- export_schedules_json and export_schedules_due_unattended both call export_schedule_next, so both are covered without a change of their own.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('org.working_hours', '{"days": [0, 1, 2, 3, 4], "start_time": "08:00", "end_time": "16:00", "timezone": "Africa/Tripoli", "holidays": []}'::jsonb,
        'Working hours (10284): the days, start and end times, time zone and holidays that the every-working-hour schedule cadence runs in; changed only through admin_set_org_working_hours.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_org_working_hours ON settings;
DROP TRIGGER IF EXISTS b_settings_org_working_hours_update ON settings;
DROP TRIGGER IF EXISTS b_settings_org_working_hours_delete ON settings;
CREATE TRIGGER b_settings_org_working_hours BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'org.working_hours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_working_hours_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.working_hours' OR NEW.key = 'org.working_hours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_org_working_hours_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'org.working_hours') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION org_working_hours_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'org.working_hours';
  RETURN jsonb_build_object('days', coalesce(s.value -> 'days', '[0, 1, 2, 3, 4]'::jsonb),
    'start_time', coalesce(s.value ->> 'start_time', '08:00'),
    'end_time', coalesce(s.value ->> 'end_time', '16:00'),
    'timezone', coalesce(s.value ->> 'timezone', 'Africa/Tripoli'),
    'holidays', coalesce(s.value -> 'holidays', '[]'::jsonb),
    'version', public.settings_etag('org.working_hours'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_org_working_hours(p_days integer[], p_start_time text, p_end_time text, p_timezone text, p_holidays text[], p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nw jsonb; h text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'working hours: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_days IS NULL OR cardinality(p_days) = 0 OR cardinality(p_days) > 7 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/days', 'invalid', 'One to seven weekdays, 0 (Sunday) to 6.')));
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_days) d WHERE d < 0 OR d > 6) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/days', 'invalid', 'One to seven weekdays, 0 (Sunday) to 6.')));
  END IF;
  IF p_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR p_end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR p_start_time::time >= p_end_time::time THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/start_time', 'invalid', 'A start time before the end time, HH:MM.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_timezone) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/timezone', 'invalid', 'A known time zone.')));
  END IF;
  FOREACH h IN ARRAY coalesce(p_holidays, ARRAY[]::text[]) LOOP
    IF h !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/holidays', 'invalid', 'Dates as YYYY-MM-DD.')));
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'org.working_hours' FOR UPDATE;
  cur := public.org_working_hours_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nw := jsonb_build_object('days', to_jsonb(p_days), 'start_time', p_start_time, 'end_time', p_end_time, 'timezone', p_timezone,
    'holidays', to_jsonb(coalesce(p_holidays, ARRAY[]::text[])));
  UPDATE public.settings SET value = nw, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'org.working_hours';
  PERFORM public.log_audit_write('org_working_hours_update', 'setting', 'org.working_hours', cur - 'version' - 'updated_at' - 'updated_by' - 'can_edit', nw, btrim(p_reason));
  RETURN public.org_working_hours_json();
END $$;

-- The next working hour strictly after p_after: the next hour boundary whose local time is inside the working hours and not a holiday.
CREATE OR REPLACE FUNCTION export_schedule_next_working_hour(p_item jsonb, p_after timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  wh jsonb := coalesce((SELECT value FROM public.settings WHERE key = 'org.working_hours'), '{}'::jsonb);
  tz text := coalesce(wh ->> 'timezone', coalesce(public.calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb) #>> '{}', 'Africa/Tripoli'));
  days int[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(wh -> 'days', '[0, 1, 2, 3, 4]'::jsonb))::int);
  start_t time := coalesce((wh ->> 'start_time'), '08:00')::time;
  end_t time := coalesce((wh ->> 'end_time'), '16:00')::time;
  holidays text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(wh -> 'holidays', '[]'::jsonb)));
  cand timestamptz := date_trunc('hour', p_after) + interval '1 hour';
  i int; loc timestamp; ld date; lt time;
BEGIN
  FOR i IN 1..8760 LOOP
    loc := cand AT TIME ZONE tz;
    ld := loc::date; lt := loc::time;
    IF extract(dow FROM ld)::int = ANY(days) AND NOT (to_char(ld, 'YYYY-MM-DD') = ANY(holidays)) AND lt >= start_t AND lt < end_t THEN
      RETURN cand;
    END IF;
    cand := cand + interval '1 hour';
  END LOOP;
  RAISE EXCEPTION 'no working hour found within a year' USING ERRCODE = 'invalid_parameter_value';
END $$;

-- The next N runs of one schedule draft (default 5, at most 10), each strictly after the previous one.
CREATE OR REPLACE FUNCTION export_schedule_next_runs(p_item jsonb, p_after timestamptz, p_n integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); n int := least(greatest(coalesce(p_n, 5), 1), 10); cur timestamptz := p_after; runs jsonb := '[]'::jsonb; i int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  IF (p_item ->> 'cadence') IS NULL OR (p_item ->> 'cadence') NOT IN ('daily', 'weekly', 'monthly', 'hourly_working') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cadence', 'invalid', 'daily, weekly, monthly or every working hour.')));
  END IF;
  IF p_after IS NULL THEN cur := now(); END IF;
  FOR i IN 1..n LOOP
    cur := public.export_schedule_next(p_item, cur);
    runs := runs || jsonb_build_array(cur);
  END LOOP;
  RETURN jsonb_build_object('runs', runs);
END $$;

-- Patch export_schedule_next (0251) in place: hourly_working delegates to the working-hour helper; daily, weekly and monthly are untouched.
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_next(jsonb,timestamptz)'::regprocedure);
  a := '  IF p_item ->> ''cadence'' = ''daily'' THEN
    d := d + 1;';
  IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedule_next: the daily branch was not found'; END IF;
  def := replace(def, a, '  IF p_item ->> ''cadence'' = ''hourly_working'' THEN
    RETURN public.export_schedule_next_working_hour(p_item, p_after);
  ELSIF p_item ->> ''cadence'' = ''daily'' THEN
    d := d + 1;');
  EXECUTE def;
END $$;

-- Patch export_schedule_save (0251, as patched by 0659) in place: accept the hourly_working cadence.
DO $$
DECLARE def text; a text; b text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  a := 'IF cad IS NULL OR cad NOT IN (''daily'', ''weekly'', ''monthly'') THEN';
  b := '''daily, weekly or monthly.''';
  IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the cadence check was not found'; END IF;
  IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the cadence message was not found'; END IF;
  def := replace(def, a, 'IF cad IS NULL OR cad NOT IN (''daily'', ''weekly'', ''monthly'', ''hourly_working'') THEN');
  def := replace(def, b, '''daily, weekly, monthly or every working hour.''');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['org_working_hours_json()', 'admin_set_org_working_hours(integer[],text,text,text,text[],text,integer)', 'export_schedule_next_working_hour(jsonb,timestamptz)', 'export_schedule_next_runs(jsonb,timestamptz,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION org_working_hours_json(), admin_set_org_working_hours(integer[], text, text, text, text[], text, integer), export_schedule_next_runs(jsonb, timestamptz, integer) TO pmis_app;
  END IF;
END $$;
