-- 202612312401_core09_siem_streams
-- Mirror: db/sql/202612312401_core09_siem_streams.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- CORE-09: SIEM export actually sends. The old drain selected created_at,
-- actor_email and entity from audit_log (columns that do not exist) and
-- swallowed the error, so every stream stayed silent. This door reads the
-- real columns, joins users for the actor, and gives each stream one
-- disjoint filter: sign_in and security come from security_log, audit and
-- admin from audit_log split by the admin class. A failed sign-in therefore
-- reaches exactly one stream. Severity is derived per row and the
-- min_severity setting filters in the door; scanned_up_to still advances
-- past filtered rows so the cursor never re-scans them.
CREATE OR REPLACE FUNCTION public.siem_events_json(p_stream text,p_after_id bigint,p_min_severity text,p_limit int)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_min int := CASE coalesce(p_min_severity,'info') WHEN 'critical' THEN 3 WHEN 'warning' THEN 2 ELSE 1 END;
  v_limit int := least(greatest(coalesce(p_limit,200),1),1000);
  v_sign_in text[] := ARRAY['sign_in_started','sign_in_succeeded','sign_in_failed','sign_in_locked',
    'sign_in_rate_limited','callback_account_mismatch','signed_out','session_expired','session_ended'];
  v_result jsonb;
BEGIN
  -- grant-gate: System Admin screen or the architecture_ops drain job only;
  -- audit/security rows never leave through an anonymous sham_app call.
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') = 'architecture_ops') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_stream NOT IN ('audit','security','sign_in','admin') THEN
    RAISE EXCEPTION 'unknown siem stream %',p_stream USING ERRCODE='check_violation';
  END IF;
  IF p_stream IN ('sign_in','security') THEN
    WITH raw AS (
      SELECT s.id,s.event AS kind,s.at,u.email AS actor,
        s.outcome || coalesce(' ip='||s.ip,'') AS detail,
        CASE WHEN s.event IN ('break_glass_used','project_data_reset','sign_in_locked') THEN 'critical'
             WHEN s.outcome='failure' THEN 'warning' ELSE 'info' END AS severity
      FROM public.security_log s
      LEFT JOIN public.users u ON u.id=coalesce(s.user_id,s.actor_id)
      WHERE s.id>coalesce(p_after_id,0)
        AND CASE WHEN p_stream='sign_in' THEN s.event=ANY(v_sign_in) ELSE NOT (s.event=ANY(v_sign_in)) END
      ORDER BY s.id LIMIT v_limit)
    SELECT jsonb_build_object(
      'items',coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id) FILTER (
        WHERE (CASE r.severity WHEN 'critical' THEN 3 WHEN 'warning' THEN 2 ELSE 1 END)>=v_min),'[]'::jsonb),
      'scanned_up_to',coalesce(max(r.id),coalesce(p_after_id,0)),
      'oldest_at',min(r.at))
    INTO v_result FROM raw r;
  ELSE
    WITH raw AS (
      SELECT a.id,a.action AS kind,a.at,u.email AS actor,
        a.entity_type || coalesce(':'||a.entity_id,'') || coalesce(' reason='||a.reason,'') AS detail,
        CASE WHEN a.is_admin_override AND a.action LIKE '%delete%' THEN 'critical'
             WHEN a.is_admin_override OR a.action LIKE '%delete%' OR a.action LIKE '%reject%'
               OR a.action LIKE '%override%' THEN 'warning' ELSE 'info' END AS severity
      FROM public.audit_log a
      LEFT JOIN public.users u ON u.id=a.actor_id
      WHERE a.id>coalesce(p_after_id,0)
        AND CASE WHEN p_stream='admin'
          THEN (a.is_admin_override OR a.action LIKE 'admin.%' OR a.action LIKE 'settings.%'
                OR a.entity_type='settings')
          ELSE NOT (a.is_admin_override OR a.action LIKE 'admin.%' OR a.action LIKE 'settings.%'
                OR a.entity_type='settings') END
      ORDER BY a.id LIMIT v_limit)
    SELECT jsonb_build_object(
      'items',coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id) FILTER (
        WHERE (CASE r.severity WHEN 'critical' THEN 3 WHEN 'warning' THEN 2 ELSE 1 END)>=v_min),'[]'::jsonb),
      'scanned_up_to',coalesce(max(r.id),coalesce(p_after_id,0)),
      'oldest_at',min(r.at))
    INTO v_result FROM raw r;
  END IF;
  RETURN v_result;
END $$;

-- Replay: rewind one stream cursor so events from p_from_id are resent.
-- The API demands System Admin, step-up and a reason before calling this.
CREATE OR REPLACE FUNCTION public.siem_cursor_replay(p_stream text,p_from_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.siem_cursor;
BEGIN
  -- grant-gate: System Admin replay only (API also demands step-up + reason).
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.siem_cursor
     SET last_id=greatest(coalesce(p_from_id,1)-1,0),failures=0,last_error=NULL
   WHERE stream=p_stream RETURNING * INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown siem stream %',p_stream USING ERRCODE='check_violation'; END IF;
  RETURN to_jsonb(r);
END $$;

-- Lag alert: oldest unsent event older than lag_alert_seconds raises the
-- admin security alert once per stream per 6 hours (sec_alert_raise dedup).
DO $$ DECLARE def text; BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
   WHERE c.conrelid='public.security_alerts'::regclass AND c.conname='security_alerts_rule_check';
  IF def IS NOT NULL AND def NOT LIKE '%siem_lag%' THEN
    def := replace(def, '''backup_missing''::text', '''backup_missing''::text, ''siem_lag''::text');
    IF def NOT LIKE '%siem_lag%' THEN RAISE EXCEPTION 'security_alerts_rule_check: unexpected definition'; END IF;
    ALTER TABLE public.security_alerts DROP CONSTRAINT security_alerts_rule_check;
    EXECUTE 'ALTER TABLE public.security_alerts ADD CONSTRAINT security_alerts_rule_check ' || def;
  END IF;
END $$;
DO $$ DECLARE def text; BEGIN
  IF to_regprocedure('public.sec_rule_default_severities()') IS NULL THEN RETURN; END IF;
  SELECT pg_get_functiondef('public.sec_rule_default_severities()'::regprocedure) INTO def;
  IF def NOT LIKE '%siem_lag%' THEN
    def := replace(def, '"backup_missing": "high"', '"backup_missing": "high", "siem_lag": "high"');
    IF def NOT LIKE '%siem_lag%' THEN RAISE EXCEPTION 'sec_rule_default_severities: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.siem_lag_alert(p_stream text,p_lag_seconds bigint,p_threshold_seconds bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE bucket text := to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') || '-'
  || (extract(hour FROM clock_timestamp() AT TIME ZONE 'UTC')::int/6)::text;
BEGIN
  -- grant-gate: architecture_ops drain job or System Admin only.
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') = 'architecture_ops') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_lag_seconds IS NULL OR p_threshold_seconds IS NULL OR p_lag_seconds<=p_threshold_seconds THEN
    RETURN false;
  END IF;
  RETURN public.sec_alert_raise('siem_lag','high',
    'SIEM export lagging on stream ' || p_stream,
    jsonb_build_object('stream',p_stream,'lag_seconds',p_lag_seconds,'threshold_seconds',p_threshold_seconds),
    'siem_lag:' || p_stream || ':' || bucket);
END $$;

DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['siem_events_json(text,bigint,text,integer)','siem_cursor_replay(text,bigint)',
      'siem_lag_alert(text,bigint,bigint)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
