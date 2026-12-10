-- 9126_client_error_daily_quota (#3422, P-L17): the per-user daily cap of accepted client-error reports in
-- client_error_report() goes from 300 to 60. Any signed-in session can call the door, and every distinct
-- message raises its own deduplicated alert and System Log line once its threshold is crossed, so the
-- cap is what bounds how many System Log alert lines one user can generate (60 reports a day, at most
-- 60 alerts, in practice far fewer because a fingerprint alerts once per window). Alert generation itself
-- is unchanged. Additive: CREATE OR REPLACE with the same signature, owner and grants (re-asserted).
-- 9113 is not edited (it may be applied).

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
        'Client error alert: ' || msg,
        jsonb_build_object('code', 'client_error_alert', 'route', rte,
          'report_count', n, 'window_minutes', (cfg ->> 'alert_window_minutes')::int,
          'fingerprint', fp),
        public.app_actor(), NULL);
    END IF;
  END IF;
  RETURN jsonb_build_object('accepted', true, 'alert_raised', raised, 'window_count', n);
END $$;

DO $$
BEGIN
  ALTER FUNCTION client_error_report(text, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION client_error_report(text, text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION client_error_report(text, text, text) TO pmis_app;
  END IF;
END $$;
