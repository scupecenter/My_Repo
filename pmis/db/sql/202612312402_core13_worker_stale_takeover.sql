-- 202612312402_core13_worker_stale_takeover
-- Mirror: db/sql/202612312402_core13_worker_stale_takeover.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- CORE-13: worker liveness is watched, not just displayed. Heartbeat is
-- every 30 s; 3 missed beats (no worker/all row seen for 90 s while a
-- stale worker row exists) raises the worker_stale admin alert once per
-- stale episode. After 5 minutes stale, one API process may take over
-- the governance dispatch + SIEM drain for that tick through an advisory
-- transaction lock, so replicated APIs never run it twice.
DO $$ DECLARE def text; BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
   WHERE c.conrelid='public.security_alerts'::regclass AND c.conname='security_alerts_rule_check';
  IF def IS NOT NULL AND def NOT LIKE '%worker_stale%' THEN
    def := replace(def, '''backup_missing''::text', '''backup_missing''::text, ''worker_stale''::text');
    IF def NOT LIKE '%worker_stale%' THEN RAISE EXCEPTION 'security_alerts_rule_check: unexpected definition'; END IF;
    ALTER TABLE public.security_alerts DROP CONSTRAINT security_alerts_rule_check;
    EXECUTE 'ALTER TABLE public.security_alerts ADD CONSTRAINT security_alerts_rule_check ' || def;
  END IF;
END $$;
DO $$ DECLARE def text; BEGIN
  IF to_regprocedure('public.sec_rule_default_severities()') IS NULL THEN RETURN; END IF;
  SELECT pg_get_functiondef('public.sec_rule_default_severities()'::regprocedure) INTO def;
  IF def NOT LIKE '%worker_stale%' THEN
    def := replace(def, '"backup_missing": "high"', '"backup_missing": "high", "worker_stale": "high"');
    IF def NOT LIKE '%worker_stale%' THEN RAISE EXCEPTION 'sec_rule_default_severities: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.worker_stale_check()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_alive boolean;
  v_newest timestamptz;
  v_alerted boolean := false;
BEGIN
  -- grant-gate: architecture_ops job tick or System Admin only.
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') = 'architecture_ops') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.worker_instances
                 WHERE role IN ('worker','all') AND last_seen>=now()-interval '90 seconds'),
         max(last_seen) FILTER (WHERE role IN ('worker','all'))
    INTO v_alive,v_newest FROM public.worker_instances;
  IF NOT v_alive AND v_newest IS NOT NULL AND v_newest < now()-interval '90 seconds' THEN
    v_alerted := public.sec_alert_raise('worker_stale','high',
      'Background worker heartbeat stale',
      jsonb_build_object('last_seen',v_newest,'missed_beats_at_least',3,'beat_seconds',30),
      'worker_stale:' || extract(epoch FROM v_newest)::bigint::text);
  END IF;
  RETURN jsonb_build_object('worker_alive',v_alive,'last_seen',v_newest,
    'stale',NOT v_alive AND v_newest IS NOT NULL,'alerted',v_alerted);
END $$;

CREATE OR REPLACE FUNCTION public.worker_takeover_claim()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_newest timestamptz; v_claimed boolean := false;
BEGIN
  -- grant-gate: architecture_ops job tick or System Admin only.
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') = 'architecture_ops') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT max(last_seen) INTO v_newest FROM public.worker_instances WHERE role IN ('worker','all');
  IF v_newest IS NOT NULL AND v_newest < now()-interval '5 minutes' THEN
    v_claimed := pg_try_advisory_xact_lock(hashtext('architecture_ops_worker_takeover'));
  END IF;
  RETURN jsonb_build_object('claimed',v_claimed,'last_seen',v_newest,
    'takeover_after_seconds',300);
END $$;

DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['worker_stale_check()','worker_takeover_claim()'] LOOP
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
