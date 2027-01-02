-- 11712: scheduling calendar settings and delivery subscriptions
-- (contract 0.15.11712). Additive.
-- Mirror: db/sql/11712_report_calendar_subscriptions.sql (kept byte-identical).
--
-- Scheduling, retries, alerts and scheduled packs already exist (0896/0900),
-- and self-subscribe to an existing schedule exists in its own carrier
-- (10303); neither is rebuilt. New here: the calendar settings (weekend days,
-- conflict threshold, digest and format/channel choices) and subscriptions
-- that define their own cadence, format, channel, digest grouping and
-- saved-layout descriptor for a report, a saved design or a pack. A
-- subscription is the subscriber's own: delivery runs through the existing
-- schedule/export engine, grants are re-checked at send time, and the layout
-- hash keeps screen, print, export and schedule on the same saved layout.
-- Door table: RLS on, functions only. Data reset: KEEP.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.calendar_subscriptions',
  '{"calendar_enabled":true,"subscriptions_enabled":false,"max_subscriptions_per_user":20,"conflict_threshold":3,"weekend_days":[5,6],"digest_enabled":true,"default_send_time":8,"allowed_formats":["csv","pdf","xlsx"],"allowed_channels":["in_app","mail","both"],"holidays":[],"holiday_policy":"flag","missed_alert_hours":24,"schedule_version_mode":"follow"}'::jsonb,
  'Report scheduling calendar and delivery subscriptions (migration 11712). Subscriptions are off until a System Admin enables them.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_calendar ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_calendar_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_calendar_delete ON settings;
CREATE TRIGGER b_settings_reports_calendar BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.calendar_subscriptions') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_calendar_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.calendar_subscriptions' OR NEW.key = 'reports.calendar_subscriptions') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_calendar_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.calendar_subscriptions') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION reports_calendar_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"calendar_enabled":true,"subscriptions_enabled":false,"max_subscriptions_per_user":20,"conflict_threshold":3,"weekend_days":[5,6],"digest_enabled":true,"default_send_time":8,"allowed_formats":["csv","pdf","xlsx"],"allowed_channels":["in_app","mail","both"],"holidays":[],"holiday_policy":"flag","missed_alert_hours":24,"schedule_version_mode":"follow"}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; k text;
  bools text[] := ARRAY['calendar_enabled','subscriptions_enabled','digest_enabled'];
  nums jsonb := '{"max_subscriptions_per_user":[1,200],"conflict_threshold":[2,50],"default_send_time":[0,23],"missed_alert_hours":[1,720]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The calendar settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN (SELECT jsonb_object_keys(d));
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY bools LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(nums) LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric)
       AND (p ->> k)::numeric BETWEEN (nums -> k ->> 0)::numeric AND (nums -> k ->> 1)::numeric THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number in its allowed range.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF jsonb_typeof(p -> 'weekend_days') = 'array'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'weekend_days') e
       WHERE jsonb_typeof(e) <> 'number' OR (e::text)::numeric <> trunc((e::text)::numeric)
          OR (e::text)::numeric NOT BETWEEN 0 AND 6) THEN
    out := out || jsonb_build_object('weekend_days', p -> 'weekend_days');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/weekend_days', 'invalid', 'weekend_days are day numbers 0 to 6.');
  ELSE out := out || jsonb_build_object('weekend_days', d -> 'weekend_days'); END IF;
  IF jsonb_typeof(p -> 'holidays') = 'array' AND jsonb_array_length(p -> 'holidays') <= 366
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'holidays') e
       WHERE e !~ '^\d{4}-\d{2}-\d{2}$') THEN
    out := out || jsonb_build_object('holidays', p -> 'holidays');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/holidays', 'invalid', 'holidays are dates (YYYY-MM-DD).');
  ELSE out := out || jsonb_build_object('holidays', d -> 'holidays'); END IF;
  IF p ->> 'holiday_policy' IN ('flag', 'skip', 'next_working_day') THEN
    out := out || jsonb_build_object('holiday_policy', p -> 'holiday_policy');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/holiday_policy', 'invalid', 'holiday_policy is flag, skip or next_working_day.');
  ELSE out := out || jsonb_build_object('holiday_policy', d -> 'holiday_policy'); END IF;
  IF p ->> 'schedule_version_mode' IN ('follow', 'pin') THEN
    out := out || jsonb_build_object('schedule_version_mode', p -> 'schedule_version_mode');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/schedule_version_mode', 'invalid', 'schedule_version_mode is follow or pin.');
  ELSE out := out || jsonb_build_object('schedule_version_mode', d -> 'schedule_version_mode'); END IF;
  FOREACH k IN ARRAY ARRAY['allowed_formats', 'allowed_channels'] LOOP
    IF jsonb_typeof(p -> k) = 'array' AND jsonb_array_length(p -> k) BETWEEN 1 AND 3
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> k) e
         WHERE e NOT IN (SELECT jsonb_array_elements_text(d -> k))) THEN
      out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' picks from the allowed choices.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION reports_calendar_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.reports_calendar_normalize(
    coalesce((SELECT value -> 'calendar_subscriptions' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.calendar_subscriptions')), false)
$$;

CREATE OR REPLACE FUNCTION reports_calendar_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.calendar_subscriptions';
  RETURN public.reports_calendar_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.calendar_subscriptions'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_calendar(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.reports_calendar_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.calendar_subscriptions', public.reports_calendar_normalize(NULL, false), 'Report calendar and subscriptions (11712).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.calendar_subscriptions' FOR UPDATE;
  cur := public.reports_calendar_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.calendar_subscriptions') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the calendar settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.calendar_subscriptions';
  PERFORM public.log_audit_write('reports_calendar_update', 'setting', 'reports.calendar_subscriptions', cur, nxt, btrim(p_reason));
  RETURN public.reports_calendar_state();
END $$;

CREATE TABLE IF NOT EXISTS report_delivery_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  target_kind text NOT NULL CHECK (target_kind IN ('report', 'design', 'pack')),
  target_key  text NOT NULL CHECK (char_length(btrim(target_key)) BETWEEN 1 AND 120),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  cadence     text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly')),
  weekday     integer CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  day_of_month integer CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 28),
  send_time   integer NOT NULL DEFAULT 8 CHECK (send_time BETWEEN 0 AND 23),
  format      text NOT NULL DEFAULT 'pdf' CHECK (format IN ('csv', 'pdf', 'xlsx')),
  channel     text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'mail', 'both')),
  digest      boolean NOT NULL DEFAULT false,
  layout_hash text CHECK (layout_hash IS NULL OR layout_hash ~ '^[a-f0-9]{8}$'),
  layout      jsonb CHECK (layout IS NULL OR (jsonb_typeof(layout) = 'object' AND pg_column_size(layout) <= 8000)),
  paused      boolean NOT NULL DEFAULT false,
  definition_version integer CHECK (definition_version IS NULL OR definition_version >= 1),
  version_mode text NOT NULL DEFAULT 'follow' CHECK (version_mode IN ('follow', 'pin')),
  last_sent_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS report_delivery_subscriptions_user ON report_delivery_subscriptions (user_id) WHERE removed_at IS NULL;
COMMENT ON TABLE report_delivery_subscriptions IS 'Delivery subscriptions (11712): own cadence, format, channel, digest and saved-layout descriptor for a report, design or pack. Door table; hidden, never deleted.';

ALTER TABLE report_delivery_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_subscriptions FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_delivery_subscriptions' AND policyname = 'report_delivery_subscriptions_door') THEN
    CREATE POLICY report_delivery_subscriptions_door ON report_delivery_subscriptions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_subscription_json(d public.report_delivery_subscriptions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'target_kind', d.target_kind, 'target_key', d.target_key,
    'name', d.name, 'cadence', d.cadence, 'weekday', d.weekday, 'day_of_month', d.day_of_month,
    'send_time', d.send_time, 'format', d.format, 'channel', d.channel, 'digest', d.digest,
    'layout_hash', d.layout_hash, 'layout', d.layout, 'paused', d.paused,
    'definition_version', d.definition_version, 'version_mode', d.version_mode,
    'last_sent_at', d.last_sent_at, 'updated_at', d.updated_at)
$$;

CREATE OR REPLACE FUNCTION report_subscription_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_subscription_json(d) ORDER BY d.name, d.created_at)
    FROM public.report_delivery_subscriptions d WHERE d.user_id = a AND d.removed_at IS NULL), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION report_subscription_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.reports_calendar_cfg();
  rec public.report_delivery_subscriptions%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((cfg ->> 'subscriptions_enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Subscriptions are off in Settings > Reports > Calendar.'));
  END IF;
  IF coalesce(p_item ->> 'format', 'pdf') NOT IN (SELECT jsonb_array_elements_text(cfg -> 'allowed_formats'))
     OR coalesce(p_item ->> 'channel', 'in_app') NOT IN (SELECT jsonb_array_elements_text(cfg -> 'allowed_channels')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That format or channel is not allowed in Settings.'));
  END IF;
  IF coalesce((p_item ->> 'digest')::boolean, false) AND coalesce((cfg ->> 'digest_enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Digest delivery is off in Settings.'));
  END IF;
  IF p_item ? 'id' THEN
    UPDATE public.report_delivery_subscriptions d SET
      target_kind = p_item ->> 'target_kind', target_key = btrim(p_item ->> 'target_key'),
      name = btrim(p_item ->> 'name'), cadence = p_item ->> 'cadence',
      weekday = NULLIF(p_item ->> 'weekday', '')::int, day_of_month = NULLIF(p_item ->> 'day_of_month', '')::int,
      send_time = coalesce((p_item ->> 'send_time')::int, (cfg ->> 'default_send_time')::int),
      format = coalesce(p_item ->> 'format', 'pdf'), channel = coalesce(p_item ->> 'channel', 'in_app'),
      digest = coalesce((p_item ->> 'digest')::boolean, false),
      layout_hash = NULLIF(p_item ->> 'layout_hash', ''), layout = p_item -> 'layout',
      paused = coalesce((p_item ->> 'paused')::boolean, false),
      definition_version = NULLIF(p_item ->> 'definition_version', '')::int,
      version_mode = coalesce(NULLIF(p_item ->> 'version_mode', ''), cfg ->> 'schedule_version_mode', 'follow'),
      updated_at = now()
    WHERE d.id = (p_item ->> 'id')::uuid AND d.user_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    IF (SELECT count(*) FROM public.report_delivery_subscriptions d WHERE d.user_id = a AND d.removed_at IS NULL)
       >= (cfg ->> 'max_subscriptions_per_user')::int THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The configured maximum of subscriptions per person is reached.'));
    END IF;
    INSERT INTO public.report_delivery_subscriptions
      (user_id, target_kind, target_key, name, cadence, weekday, day_of_month, send_time, format, channel, digest, layout_hash, layout, paused, definition_version, version_mode)
    VALUES (a, p_item ->> 'target_kind', btrim(p_item ->> 'target_key'), btrim(p_item ->> 'name'), p_item ->> 'cadence',
      NULLIF(p_item ->> 'weekday', '')::int, NULLIF(p_item ->> 'day_of_month', '')::int,
      coalesce((p_item ->> 'send_time')::int, (cfg ->> 'default_send_time')::int),
      coalesce(p_item ->> 'format', 'pdf'), coalesce(p_item ->> 'channel', 'in_app'),
      coalesce((p_item ->> 'digest')::boolean, false), NULLIF(p_item ->> 'layout_hash', ''), p_item -> 'layout',
      coalesce((p_item ->> 'paused')::boolean, false),
      NULLIF(p_item ->> 'definition_version', '')::int,
      coalesce(NULLIF(p_item ->> 'version_mode', ''), cfg ->> 'schedule_version_mode', 'follow'))
    RETURNING * INTO rec;
  END IF;
  PERFORM public.log_audit_write('report_subscription_save', 'report_subscription', rec.id::text, NULL,
    jsonb_build_object('target_kind', rec.target_kind, 'target_key', rec.target_key, 'cadence', rec.cadence), NULL);
  RETURN public.report_subscription_json(rec);
END $$;

CREATE OR REPLACE FUNCTION report_subscription_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_delivery_subscriptions d SET removed_at = now(), paused = true
   WHERE d.id = p_id AND d.user_id = a AND d.removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_subscription_remove', 'report_subscription', p_id::text, NULL, NULL, NULL);
END $$;

-- Due subscriptions for the delivery engine: descriptors only, with the
-- saved-layout hash, so the sender renders exactly the saved layout and
-- re-checks the subscriber's grants before anything is sent.
CREATE OR REPLACE FUNCTION report_subscription_due_json(p_day date DEFAULT current_date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_calendar_cfg();
BEGIN
  IF coalesce((cfg ->> 'subscriptions_enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'digest_items', '[]'::jsonb);
  END IF;
  -- 8424 holiday/working-day rule: skip (or shift, which the calendar shows
  -- on the next working day; the due door answers that day, not the holiday).
  IF cfg ->> 'holiday_policy' IN ('skip', 'next_working_day')
     AND (cfg -> 'holidays') @> to_jsonb(to_char(p_day, 'YYYY-MM-DD')) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'digest_items', '[]'::jsonb, 'holiday', true);
  END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(public.report_subscription_json(d) || jsonb_build_object('user_id', d.user_id) ORDER BY d.send_time, d.name)
      FROM public.report_delivery_subscriptions d
      WHERE d.removed_at IS NULL AND NOT d.paused AND NOT d.digest
        AND (d.cadence = 'daily'
          OR (d.cadence = 'weekly' AND extract(dow FROM p_day)::int = coalesce(d.weekday, 1))
          OR (d.cadence = 'monthly' AND extract(day FROM p_day)::int = coalesce(d.day_of_month, 1)))), '[]'::jsonb),
    'digest_items', coalesce((SELECT jsonb_agg(x ORDER BY x.user_id) FROM (
      SELECT d.user_id, jsonb_agg(public.report_subscription_json(d) ORDER BY d.name) AS subscriptions
      FROM public.report_delivery_subscriptions d
      WHERE d.removed_at IS NULL AND NOT d.paused AND d.digest
        AND (d.cadence = 'daily'
          OR (d.cadence = 'weekly' AND extract(dow FROM p_day)::int = coalesce(d.weekday, 1))
          OR (d.cadence = 'monthly' AND extract(day FROM p_day)::int = coalesce(d.day_of_month, 1)))
      GROUP BY d.user_id) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION report_subscription_mark_sent(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.report_delivery_subscriptions SET last_sent_at = now(), updated_at = now() WHERE id = p_id;
END $$;


-- Missed-run alerts (8424): an enabled schedule whose next due instant is
-- past the configured alert window notifies its owner once per due instant
-- (the marker on the schedule item makes the hourly pass idempotent; a new
-- due instant alerts again). The unified notification engine delivers it;
-- nothing is sent while the calendar is off in Settings.
CREATE OR REPLACE FUNCTION report_calendar_missed_alerts() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_calendar_cfg(); hours int; item jsonb; n int := 0;
BEGIN
  IF coalesce((cfg ->> 'calendar_enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  hours := coalesce((cfg ->> 'missed_alert_hours')::int, 24);
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  FOR item IN
    SELECT x FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
     WHERE s.key = 'master_export.schedules'
       AND coalesce((x ->> 'enabled')::boolean, true)
       AND NOT coalesce((x ->> 'deleted')::boolean, false)
       AND x ->> 'owner_id' IS NOT NULL
       AND x ->> 'next_due_at' IS NOT NULL
       AND (x ->> 'next_due_at')::timestamptz < clock_timestamp() - make_interval(hours => hours)
       AND coalesce(x ->> 'missed_alerted_for', '') <> x ->> 'next_due_at'
  LOOP
    BEGIN
      PERFORM public.notify_emit(ARRAY[(item ->> 'owner_id')::uuid], 'report_schedule_missed',
        'Scheduled report missed: ' || coalesce(item ->> 'name', item ->> 'id'),
        'The scheduled report ' || coalesce(item ->> 'name', item ->> 'id')
          || ' was due at ' || (item ->> 'next_due_at')
          || ' and has not run within ' || hours || ' hours. Open the scheduling calendar to pause or reschedule it.',
        '/admin/settings/data/export', NULL, NULL, 'reports');
      UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
          CASE WHEN y ->> 'id' = item ->> 'id'
               THEN y || jsonb_build_object('missed_alerted_for', item ->> 'next_due_at') ELSE y END), '[]'::jsonb)
        FROM jsonb_array_elements(value -> 'items') y)),
        updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN NULL; -- one bad item never blocks the pass
    END;
  END LOOP;
  RETURN n;
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_delivery_subscriptions''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''report_delivery_subscriptions''');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_delivery_subscriptions OWNER TO pmis_definer;
REVOKE ALL ON public.report_delivery_subscriptions FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_delivery_subscriptions TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_delivery_subscriptions TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'reports_calendar_normalize(jsonb,boolean)', 'reports_calendar_cfg()', 'reports_calendar_state()',
    'admin_set_reports_calendar(jsonb,text,integer)',
    'report_subscription_list()', 'report_subscription_save(jsonb)', 'report_subscription_remove(uuid)',
    'report_subscription_due_json(date)', 'report_subscription_mark_sent(uuid)',
    'report_calendar_missed_alerts()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_calendar_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_reports_calendar(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_subscription_list() TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_subscription_save(jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_subscription_remove(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_subscription_due_json(date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_subscription_mark_sent(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_calendar_missed_alerts() TO pmis_app;
    REVOKE ALL ON FUNCTION reports_calendar_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION reports_calendar_cfg() FROM pmis_app;
  END IF;
END $$;
