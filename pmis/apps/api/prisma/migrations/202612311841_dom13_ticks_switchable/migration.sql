-- 202612311841_dom13_ticks_switchable (DOM-13, depends DOM-12): every
-- tick row in pmo_ticks can be switched on (API validates against the
-- table, not a fixed list); enabling the first tick activates the
-- pmo_ticks daily job in the same transaction and says so;
-- control_tower_scan leaves the ticks (its own hourly job
-- pmo_control_tower runs the scan). Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);
DELETE FROM public.pmo_tick_runs WHERE tick_code = 'control_tower_scan';
DELETE FROM public.pmo_ticks WHERE code = 'control_tower_scan';
INSERT INTO public.pmo_ticks (code, name_en, name_ar) VALUES
  ('telecom_metrics', 'Telecom metrics compute', 'حساب مؤشرات الاتصالات'),
  ('delegation_expiry', 'Delegation expiry notices', 'تنبيهات انتهاء التفويض')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('pmo_ticks', 'PMO scheduled ticks', 'تكتات مكتب إدارة المشاريع المجدولة', 'daily', false)
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_tick_set_enabled(p_code text, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  t public.pmo_ticks%ROWTYPE; job_was boolean; job_now boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.pmo_ticks WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid',
        'message', 'Unknown tick: ' || p_code || '. Valid ticks are the rows of pmo_ticks.'))));
  END IF;
  UPDATE public.pmo_ticks SET enabled = p_enabled, updated_at = now() WHERE code = p_code;
  SELECT is_active INTO job_was FROM public.job_registry WHERE code = 'pmo_ticks' FOR UPDATE;
  job_now := coalesce(job_was, false);
  IF p_enabled AND NOT job_now THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('pmo_ticks', 'PMO scheduled ticks', 'تكتات مكتب إدارة المشاريع المجدولة', 'daily', true)
    ON CONFLICT (code) DO UPDATE SET is_active = true;
    job_now := true;
  END IF;
  PERFORM public.log_audit_write('pmo_tick_toggle', 'pmo_tick', p_code,
    jsonb_build_object('enabled', t.enabled, 'job_active', coalesce(job_was, false)),
    jsonb_build_object('enabled', p_enabled, 'job_active', job_now), why);
  RETURN jsonb_build_object('code', p_code, 'enabled', p_enabled,
    'job_code', 'pmo_ticks', 'job_active', job_now,
    'job_activated', p_enabled AND NOT coalesce(job_was, false));
END $$;

-- The Settings button: switch the daily job itself on/off (admin,
-- reason, audited). Turning it off never disables the ticks.
CREATE OR REPLACE FUNCTION public.pmo_ticks_job_set_enabled(p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE why text := nullif(btrim(coalesce(p_reason, '')), ''); was boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT is_active INTO was FROM public.job_registry WHERE code = 'pmo_ticks' FOR UPDATE;
  INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
    ('pmo_ticks', 'PMO scheduled ticks', 'تكتات مكتب إدارة المشاريع المجدولة', 'daily', p_enabled)
  ON CONFLICT (code) DO UPDATE SET is_active = EXCLUDED.is_active;
  PERFORM public.log_audit_write('pmo_ticks_job_toggle', 'job', 'pmo_ticks',
    jsonb_build_object('is_active', coalesce(was, false)),
    jsonb_build_object('is_active', p_enabled), why);
  RETURN jsonb_build_object('job_code', 'pmo_ticks', 'job_active', p_enabled,
    'enabled_ticks', (SELECT count(*) FROM public.pmo_ticks WHERE enabled));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ticks_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('ticks', coalesce(jsonb_agg(jsonb_build_object(
      'code', x.code, 'name_en', x.name_en, 'name_ar', x.name_ar, 'enabled', x.enabled,
      'schedule', x.schedule, 'last_run_at', x.last_run_at, 'last_result', x.last_result) ORDER BY x.code), '[]'::jsonb),
    'job_code', 'pmo_ticks',
    'job_active', coalesce((SELECT j.is_active FROM public.job_registry j WHERE j.code = 'pmo_ticks'), false),
    'runs_24h', (SELECT count(*) FROM public.pmo_tick_runs WHERE started_at >= now() - interval '24 hours'))
  FROM public.pmo_ticks x $$;

-- pmo_tick_run without control_tower_scan (hourly job owns the scan);
-- telecom_metrics and delegation_expiry stay runnable here.
CREATE OR REPLACE FUNCTION public.pmo_tick_run(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.pmo_ticks%ROWTYPE; run_id uuid;
  tick_result jsonb; run_status text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF a IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo tick run: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.pmo_ticks WHERE code = p_code;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Unknown tick.'))));
  END IF;
  IF NOT t.enabled THEN
    INSERT INTO public.pmo_tick_runs (tick_code, status, finished_at, result, run_by)
    VALUES (p_code, 'skipped', now(), jsonb_build_object('status', 'skipped', 'reason', 'tick_disabled'), a);
    RETURN jsonb_build_object('tick', p_code, 'status', 'skipped', 'reason', 'tick_disabled');
  END IF;
  INSERT INTO public.pmo_tick_runs (tick_code, run_by) VALUES (p_code, a) RETURNING id INTO run_id;
  BEGIN
    tick_result := CASE p_code
      WHEN 'risk_snapshot' THEN public.pmo_tick_risk_snapshot()
      WHEN 'contract_expiry' THEN public.pmo_tick_contract_expiry()
      WHEN 'allocation_expiry' THEN public.pmo_tick_allocation_expiry()
      WHEN 'finance_overrun' THEN public.pmo_tick_finance_overrun()
      WHEN 'benefit_review_due' THEN public.pmo_tick_benefit_review_due()
      WHEN 'gate_due' THEN public.pmo_tick_gate_due()
      WHEN 'portfolio_review' THEN public.pmo_tick_portfolio_review()
      WHEN 'telecom_metrics' THEN public.pmo_telecom_metrics_tick()
      WHEN 'delegation_expiry' THEN public.pmo_delegation_expiry_tick()
    END;
    IF tick_result IS NULL THEN RAISE EXCEPTION 'pmo tick run: no implementation for tick %', p_code; END IF;
    run_status := CASE WHEN tick_result ->> 'status' = 'skipped' THEN 'skipped' ELSE 'done' END;
    UPDATE public.pmo_tick_runs SET status = run_status, finished_at = now(), result = tick_result WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(), last_result = tick_result, updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', run_status, 'result', tick_result);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.pmo_tick_runs SET status = 'error', finished_at = now(), error = left(SQLERRM, 1000) WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(),
      last_result = jsonb_build_object('status', 'error', 'error', left(SQLERRM, 500)), updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', 'error', 'error', left(SQLERRM, 500));
  END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_tick_set_enabled(text,boolean,text)',
    'pmo_ticks_job_set_enabled(boolean,text)','pmo_ticks_json()','pmo_tick_run(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;

-- DOM-13 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_tick_run','pmo_tick_set_enabled','pmo_ticks_job_set_enabled','pmo_ticks_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_ticks_json','pmo_tick_set_enabled','pmo_ticks_job_set_enabled','pmo_tick_run'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
