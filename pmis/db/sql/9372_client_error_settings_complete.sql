-- 9372_client_error_settings_complete (#3422): full settings for the client
-- error receiver. Admin chooses/activates only: enabled, alert threshold and
-- window (9113), plus daily_quota (was hardcoded 60), per-user/per-address
-- per-minute caps (were hardcoded in the controller), retention_days
-- (NULL = inherit logs.retention system_log_days, floor 90) and
-- notify_admins_on_alert (central notify() pipeline; channels/policy are
-- governed there, never re-implemented here). Defaults preserve behaviour:
-- quota 60, 30/user/min, 60/address/min, retention inherit, notify off
-- (alerts already land in-system + System Log). Mirror identical.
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
    'daily_quota', coalesce((v ->> 'daily_quota')::int, 60),
    'per_user_per_minute', coalesce((v ->> 'per_user_per_minute')::int, 30),
    'per_ip_per_minute', coalesce((v ->> 'per_ip_per_minute')::int, 60),
    'retention_days', CASE WHEN jsonb_typeof(v -> 'retention_days') = 'number' THEN (v ->> 'retention_days')::int ELSE NULL END,
    'notify_admins_on_alert', coalesce((v ->> 'notify_admins_on_alert')::boolean, false),
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'badge_en', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'On' ELSE 'Off' END,
    'badge_ar', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'مفعّل' ELSE 'معطّل' END);
END $$;
CREATE OR REPLACE FUNCTION admin_set_client_error_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid client error settings' USING ERRCODE = 'check_violation'; END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('enabled','alert_threshold','alert_window_minutes','daily_quota','per_user_per_minute','per_ip_per_minute','retention_days','notify_admins_on_alert');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown client error settings: %', bad USING ERRCODE = 'check_violation'; END IF;
  cur := public.client_error_settings_json();
  -- omitted fields keep their current values (a partial save never resets)
  nxt := jsonb_build_object(
    'enabled', coalesce((p ->> 'enabled')::boolean, (cur ->> 'enabled')::boolean),
    'alert_threshold', coalesce((p ->> 'alert_threshold')::int, (cur ->> 'alert_threshold')::int),
    'alert_window_minutes', coalesce((p ->> 'alert_window_minutes')::int, (cur ->> 'alert_window_minutes')::int),
    'daily_quota', coalesce((p ->> 'daily_quota')::int, (cur ->> 'daily_quota')::int),
    'per_user_per_minute', coalesce((p ->> 'per_user_per_minute')::int, (cur ->> 'per_user_per_minute')::int),
    'per_ip_per_minute', coalesce((p ->> 'per_ip_per_minute')::int, (cur ->> 'per_ip_per_minute')::int),
    'retention_days', CASE WHEN p ? 'retention_days' THEN (p ->> 'retention_days')::int ELSE (cur ->> 'retention_days')::int END,
    'notify_admins_on_alert', coalesce((p ->> 'notify_admins_on_alert')::boolean, (cur ->> 'notify_admins_on_alert')::boolean));
  IF jsonb_typeof(nxt -> 'enabled') <> 'boolean'
     OR (nxt ->> 'alert_threshold')::int NOT BETWEEN 1 AND 1000
     OR (nxt ->> 'alert_window_minutes')::int NOT BETWEEN 1 AND 1440
     OR (nxt ->> 'daily_quota')::int NOT BETWEEN 1 AND 1000
     OR (nxt ->> 'per_user_per_minute')::int NOT BETWEEN 1 AND 600
     OR (nxt ->> 'per_ip_per_minute')::int NOT BETWEEN 1 AND 6000
     OR ((nxt ->> 'retention_days') IS NOT NULL AND (nxt ->> 'retention_days')::int NOT BETWEEN 90 AND 3650) THEN
    RAISE EXCEPTION 'invalid client error settings' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.client_errors', nxt,
    'Client error receiver, alert threshold, quotas, retention and admin notification (Report2 opportunity 5)', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('client_error_settings_update', 'setting',
    'observability.client_errors', cur, nxt, btrim(p_reason));
  RETURN public.client_error_settings_json();
END $$;
-- Report door: quota + admin notification from settings (9337 redaction kept).
CREATE OR REPLACE FUNCTION client_error_report(p_message text, p_route text, p_stack text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.client_error_settings_json();
  msg text := left(public.client_error_redact(regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g')), 500);
  rte text := left(split_part(split_part(public.client_error_redact(coalesce(p_route, '')), '?', 1), '#', 1), 200);
  stk text := left(coalesce(public.client_error_redact(p_stack), ''), 4000);
  fp text; n integer; d integer; raised boolean := false; bucket text; alert_id uuid;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR btrim(msg) = '' THEN
    RETURN jsonb_build_object('accepted', false, 'alert_raised', false); END IF;
  SELECT count(*) INTO d FROM public.client_error_reports
   WHERE user_id = public.app_actor() AND at >= date_trunc('day', clock_timestamp());
  IF d >= coalesce((cfg ->> 'daily_quota')::int, 60) THEN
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
    ON CONFLICT (dedup_key) DO NOTHING
    RETURNING id INTO alert_id;
    IF alert_id IS NOT NULL THEN
      raised := true;
      PERFORM public.log_system_write('error', 'client_error_alert',
        'Client error alert',
        jsonb_build_object('code', 'client_error_alert', 'route', rte,
          'report_count', n, 'window_minutes', (cfg ->> 'alert_window_minutes')::int,
          'fingerprint', fp, 'client_message', left(btrim(regexp_replace(msg, '[[:cntrl:]]', ' ', 'g')), 120),
          'untrusted_client_text', true),
        public.app_actor(), NULL);
      IF coalesce((cfg ->> 'notify_admins_on_alert')::boolean, false)
         AND to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
        BEGIN
          PERFORM public.notify_admins('client_error_alert', 'client_error_alert', alert_id,
            'Client error alert', rte, NULL);
        EXCEPTION WHEN OTHERS THEN NULL; END;
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'alert_raised', raised, 'window_count', n);
END $$;
-- Purge: own retention when set, else inherit logs.retention (floor 90); job-only (9364).
CREATE OR REPLACE FUNCTION client_error_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int; n bigint; m bigint;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'client_error_purge' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501', DETAIL = 'The client error purge runs only as its own background job.';
  END IF;
  SELECT coalesce((value ->> 'retention_days')::int,
           greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'system_log_days')::int, 365), 90))
    INTO days FROM public.settings WHERE key = 'observability.client_errors';
  days := greatest(coalesce(days, 365), 90);
  DELETE FROM public.client_error_reports WHERE at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.client_error_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['client_error_settings_json()','admin_set_client_error_settings(jsonb,text)','client_error_report(text,text,text)','client_error_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION client_error_settings_json(), admin_set_client_error_settings(jsonb,text), client_error_report(text,text,text), client_error_purge() TO pmis_app';
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('client_error_settings_complete_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'observability.client_errors',
    'fields', jsonb_build_array('enabled','alert_threshold','alert_window_minutes','daily_quota','per_user_per_minute','per_ip_per_minute','retention_days','notify_admins_on_alert')),
  'Full settings for the client error receiver (migration 9372).');
