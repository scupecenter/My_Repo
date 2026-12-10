-- 9113_report2_client_error_receiver (Report 2 opportunity 5; F4 sender is #3382/#3409)
-- Mirror: db/sql/9113_report2_client_error_receiver.sql (kept byte-identical).
-- The contract already promises POST /client-errors and the web sender (#3409) posts
-- {message, route, stack}, but no receiver existed on main: reports vanished. This adds
-- the receiver store, threshold alerts and full settings doors:
--   client_error_report(message, route, stack)  any signed-in session (app_actor()),
--     sanitised/clipped, fingerprinted, counted in the alert window; crossing the
--     threshold raises one deduplicated alert row + a system_log error line (visible
--     on the existing System Log screen, source 'client_error_alert'). At most 300
--     accepted reports per user per day (definer-door cap, across API instances).
--   client_error_settings_json() / admin_set_client_error_settings(jsonb, reason)
--     enabled, alert_threshold, alert_window_minutes; admin settings view/edit, reason
--     required, audited. Defaults: enabled, 5 reports / 15 minutes.
--   client_error_alerts_json() / client_error_ack_alert(id, reason)  admin ops read/ack.
-- No external activation: alerts stay in-system (no mail/webhook default change).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS client_error_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  user_id uuid,
  fingerprint text NOT NULL,
  message text NOT NULL,
  route text NOT NULL DEFAULT '',
  stack text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS client_error_reports_fp_at ON client_error_reports (fingerprint, at DESC);
CREATE TABLE IF NOT EXISTS client_error_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fingerprint text NOT NULL,
  message text NOT NULL,
  route text NOT NULL DEFAULT '',
  report_count integer NOT NULL,
  window_minutes integer NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged')),
  dedup_key text NOT NULL UNIQUE,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  ack_note text
);
REVOKE ALL ON client_error_reports, client_error_alerts FROM PUBLIC;
ALTER TABLE client_error_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_error_reports FORCE ROW LEVEL SECURITY;
ALTER TABLE client_error_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_error_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS client_error_reports_definer ON client_error_reports;
CREATE POLICY client_error_reports_definer ON client_error_reports FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS client_error_alerts_definer ON client_error_alerts;
CREATE POLICY client_error_alerts_definer ON client_error_alerts FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.client_errors',
  '{"enabled": true, "alert_threshold": 5, "alert_window_minutes": 15}'::jsonb,
  'Client error receiver and alert threshold (Report2 opportunity 5)', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION client_error_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'observability.client_errors';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'alert_threshold', coalesce((v ->> 'alert_threshold')::int, 5),
    'alert_window_minutes', coalesce((v ->> 'alert_window_minutes')::int, 15),
    'badge_en', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'On' ELSE 'Off' END,
    'badge_ar', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'مفعّل' ELSE 'معطّل' END);
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_error_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p -> 'enabled') <> 'boolean'
     OR coalesce((p ->> 'alert_threshold')::int, 0) NOT BETWEEN 1 AND 1000
     OR coalesce((p ->> 'alert_window_minutes')::int, 0) NOT BETWEEN 1 AND 1440 THEN
    RAISE EXCEPTION 'invalid client error settings' USING ERRCODE = 'check_violation'; END IF;
  cur := public.client_error_settings_json();
  nxt := jsonb_build_object('enabled', (p ->> 'enabled')::boolean,
    'alert_threshold', (p ->> 'alert_threshold')::int,
    'alert_window_minutes', (p ->> 'alert_window_minutes')::int);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.client_errors', nxt,
    'Client error receiver and alert threshold (Report2 opportunity 5)', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('client_error_settings_update', 'setting',
    'observability.client_errors', cur, nxt, btrim(p_reason));
  RETURN public.client_error_settings_json();
END $$;

CREATE OR REPLACE FUNCTION client_error_report(p_message text, p_route text, p_stack text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.client_error_settings_json();
  msg text := left(regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g'), 500);
  rte text := left(split_part(split_part(coalesce(p_route, ''), '?', 1), '#', 1), 200);
  stk text := left(coalesce(p_stack, ''), 4000);
  fp text; n integer; d integer; raised boolean := false; bucket text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR btrim(msg) = '' THEN
    RETURN jsonb_build_object('accepted', false, 'alert_raised', false); END IF;
  -- Per-user daily cap (definer-door level, so it holds across API
  -- instances): a flood of accepted reports cannot grow the table without
  -- bound even inside the per-minute controller limits.
  SELECT count(*) INTO d FROM public.client_error_reports
   WHERE user_id = public.app_actor() AND at >= date_trunc('day', clock_timestamp());
  IF d >= 300 THEN
    RETURN jsonb_build_object('accepted', false, 'alert_raised', false); END IF;
  fp := md5(msg || '|' || rte);
  INSERT INTO public.client_error_reports (user_id, fingerprint, message, route, stack)
  VALUES (public.app_actor(), fp, msg, rte, stk);
  SELECT count(*) INTO n FROM public.client_error_reports
   WHERE fingerprint = fp
     AND at >= clock_timestamp() - make_interval(mins => (cfg ->> 'alert_window_minutes')::int);
  IF n >= (cfg ->> 'alert_threshold')::int THEN
    bucket := fp || ':' || floor(extract(epoch FROM clock_timestamp())
      / ((cfg ->> 'alert_window_minutes')::int * 60))::bigint::text;
    INSERT INTO public.client_error_alerts
      (fingerprint, message, route, report_count, window_minutes, dedup_key)
    VALUES (fp, msg, rte, n, (cfg ->> 'alert_window_minutes')::int, bucket)
    ON CONFLICT (dedup_key) DO NOTHING;
    IF FOUND THEN
      raised := true;
      PERFORM public.log_system_write('error', 'client_error_alert',
        'Client error alert: ' || msg,
        jsonb_build_object('code', 'client_error_alert', 'route', rte,
          'report_count', n, 'window_minutes', (cfg ->> 'alert_window_minutes')::int,
          'fingerprint', fp),
        public.app_actor(), NULL);
    END IF;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'alert_raised', raised, 'window_count', n);
END $$;

CREATE OR REPLACE FUNCTION client_error_alerts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
    FROM (SELECT id, created_at, fingerprint, message, route, report_count, window_minutes, status
          FROM public.client_error_alerts ORDER BY created_at DESC LIMIT 200) x), '[]'::jsonb),
    'settings', public.client_error_settings_json());
END $$;

CREATE OR REPLACE FUNCTION client_error_ack_alert(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.client_error_alerts
     SET status = 'acknowledged', acknowledged_at = now(),
         acknowledged_by = public.app_actor(), ack_note = btrim(p_reason)
   WHERE id = p_id AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'alert not found or already acknowledged' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.log_audit_write('client_error_alert_ack', 'client_error_alert', p_id::text,
    NULL, jsonb_build_object('status', 'acknowledged'), btrim(p_reason));
  RETURN public.client_error_alerts_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['client_error_settings_json()',
    'admin_set_client_error_settings(jsonb,text)', 'client_error_report(text,text,text)',
    'client_error_alerts_json()', 'client_error_ack_alert(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE client_error_reports OWNER TO pmis_definer;
  ALTER TABLE client_error_alerts OWNER TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION client_error_settings_json(),
      admin_set_client_error_settings(jsonb, text), client_error_report(text, text, text),
      client_error_alerts_json(), client_error_ack_alert(uuid, text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.client_error_reports, public.client_error_alerts TO pmis_reset_owner;
  END IF;
END $$;

DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('client_error_reports' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' ''client_error_reports'', ''client_error_alerts'',');
  END IF;
END $$;
