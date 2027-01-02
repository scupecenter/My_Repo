-- 9337_client_error_log_text (#3422, P-L17): the System Log line raised by client_error_report() no longer carries text chosen by the reporting user.
-- The line text is now fixed ('Client error alert'); the reported message goes only into the detail json as client_message (control characters
-- stripped, cut to 120) with untrusted_client_text = true so readers treat it as client text. Same signature, owner and grants (re-asserted); no table,
-- key or grant change. Two more changes in the same migration: (1) client_error_redact() strips email addresses, bearer and JWT-like tokens, key=value
-- secrets and long token-like strings from the message, route and stack before they are stored or fingerprinted; (2) client_error_purge() deletes
-- reports and alerts older than the System Log retention (logs.retention system_log_days, at least 90), called by the log purge job. 9113 and 9126 are not edited. Mirror: db/sql/9337_client_error_log_text.sql (identical).

CREATE OR REPLACE FUNCTION client_error_redact(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''),
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
    'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*', '[token]', 'g'),
    'bearer\s+[A-Za-z0-9._~+/=-]+', 'bearer [token]', 'gi'),
    '(token|key|secret|password|passwd|pwd|auth|session|sig)=[^&\s]+', '\1=[redacted]', 'gi'),
    '[A-Za-z0-9_-]{32,}', '[token]', 'g')
$$;

CREATE OR REPLACE FUNCTION client_error_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'system_log_days')::int, 365), 90); n bigint; m bigint;
BEGIN
  DELETE FROM public.client_error_reports WHERE at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.client_error_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;

CREATE OR REPLACE FUNCTION client_error_report(p_message text, p_route text, p_stack text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.client_error_settings_json();
  msg text := left(public.client_error_redact(regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g')), 500);
  rte text := left(public.client_error_redact(split_part(split_part(coalesce(p_route, ''), '?', 1), '#', 1)), 200);
  stk text := left(public.client_error_redact(p_stack), 4000);
  fp text; n integer; d integer; raised boolean := false; bucket text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR btrim(msg) = '' THEN
    RETURN jsonb_build_object('accepted', false, 'alert_raised', false); END IF;
  -- Per-user daily cap, 60 (definer-door level, so it holds across API
  -- instances): a flood of accepted reports cannot grow the table without
  -- bound even inside the per-minute controller limits.
  SELECT count(*) INTO d FROM public.client_error_reports
   WHERE user_id = public.app_actor() AND at >= date_trunc('day', clock_timestamp());
  IF d >= 60 THEN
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
        'Client error alert',
        jsonb_build_object('code', 'client_error_alert', 'route', rte,
          'client_message', left(btrim(regexp_replace(msg, '[[:cntrl:]]', ' ', 'g')), 120),
          'untrusted_client_text', true,
          'report_count', n, 'window_minutes', (cfg ->> 'alert_window_minutes')::int,
          'fingerprint', fp),
        public.app_actor(), NULL);
    END IF;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'alert_raised', raised, 'window_count', n);
END $$;

DO $$
BEGIN
  ALTER FUNCTION client_error_redact(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION client_error_redact(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION client_error_redact(text) TO pmis_definer;
  ALTER FUNCTION client_error_purge() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION client_error_purge() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION client_error_purge() TO pmis_definer;
  ALTER FUNCTION client_error_report(text, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION client_error_report(text, text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION client_error_report(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION client_error_purge() TO pmis_app;
  END IF;
END $$;
