-- 9463_job_runner_doors_proof: the scheduled-job doors need a signed job context (door rule).
--
-- WHY. alert_rules_run, alert_rules_runs_record, notif_escalation_tick, daily_digest_notify, dash_snapshot_weekly, hw_waiver_expire,
-- doc_job_fail_stale, weather_due_json and weather_store were executable by the application role with no check in the body: any session could
-- run the daily jobs (notifications to every user, audit rows, waiver close, stale-export failing) or write the weather cache.
--
-- WHAT THIS CHANGES. One guard at the top of each body; nothing else. The functions are patched in place with pg_get_functiondef (the 0361
-- pattern), because several of them were already patched in place by later migrations (alert_rules_run by about fifteen of them): copying the
-- original CREATE text would silently drop those patches. dash_snapshot_weekly is the one LANGUAGE sql body; it is redefined as plpgsql with
-- the same single statement. Owners, REVOKE and GRANT stay as they are. Refusal is 42501.
--   alert_rules_run, alert_rules_runs_record   signed job 'alert_rules'        (JobsService.alertRules, runs.run('alert_rules'))
--   notif_escalation_tick                      signed job 'notification_policy' (JobsService.policyStep, runs.run('notification_policy'))
--   daily_digest_notify                        signed job 'daily_digest'        (JobsService.dailyDigest)
--   dash_snapshot_weekly                       signed job 'dashboard_snapshot'  (JobsService.snapshot, runs.context(tx,'dashboard_snapshot'))
--   hw_waiver_expire                           signed job 'historical_waiver_expire', or a System Admin (hw_waiver_set calls it after its own admin and step-up check)
--   doc_job_fail_stale                         signed job 'doc_export'          (ZipService start-up now opens it in a transaction)
--   weather_due_json, weather_store            signed job 'weather_refresh'     (WeatherService.drain already opens it)
-- Mirror: db/sql/9463_job_runner_doors_proof.sql (kept identical to prisma/migrations/9463_job_runner_doors_proof/migration.sql).

CREATE OR REPLACE FUNCTION dash_snapshot_weekly() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.dash_snapshot_scheduled(public.cal_today());
END $$;

DO $$
DECLARE
  spec text[][] := ARRAY[
    ARRAY['public.alert_rules_run(date)',          'coalesce(public.app_ctx_get(''job_name''), '''') = ''alert_rules''',               'alert_rules_run: the signed alert_rules job context is required'],
    ARRAY['public.alert_rules_runs_record()',      'coalesce(public.app_ctx_get(''job_name''), '''') = ''alert_rules''',               'alert_rules_runs_record: the signed alert_rules job context is required'],
    ARRAY['public.notif_escalation_tick(timestamptz)', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''notification_policy''',  'notif_escalation_tick: the signed notification_policy job context is required'],
    ARRAY['public.daily_digest_notify(date)',      'coalesce(public.app_ctx_get(''job_name''), '''') = ''daily_digest''',              'daily_digest_notify: the signed daily_digest job context is required'],
    ARRAY['public.dash_snapshot_weekly()',         'coalesce(public.app_ctx_get(''job_name''), '''') = ''dashboard_snapshot''',        'dash_snapshot_weekly: the signed dashboard_snapshot job context is required'],
    ARRAY['public.hw_waiver_expire()',             '(coalesce(public.app_ctx_get(''job_name''), '''') = ''historical_waiver_expire'' OR coalesce(public.app_actor_is_system_admin(), false))', 'hw_waiver_expire: the signed historical_waiver_expire job context or a System Admin is required'],
    ARRAY['public.doc_job_fail_stale()',           'coalesce(public.app_ctx_get(''job_name''), '''') = ''doc_export''',                'doc_job_fail_stale: the signed doc_export job context is required'],
    ARRAY['public.weather_due_json(integer)',      'coalesce(public.app_ctx_get(''job_name''), '''') = ''weather_refresh''',           'weather_due_json: the signed weather_refresh job context is required'],
    ARRAY['public.weather_store(uuid,text,numeric,numeric,jsonb)', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''weather_refresh''', 'weather_store: the signed weather_refresh job context is required']
  ];
  i integer; def text; guard text; nd text;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    def := pg_get_functiondef(spec[i][1]::regprocedure);
    IF def IS NULL OR def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9463: % is not a plpgsql function', spec[i][1]; END IF;
    guard := format(E'\n  IF NOT (%s) THEN\n    RAISE EXCEPTION ''%s'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;', spec[i][2], spec[i][3]);
    IF position('the signed ' IN def) > 0 AND position(spec[i][3] IN def) > 0 THEN CONTINUE; END IF; -- already guarded
    nd := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN' || replace(guard, '\', '\\') || E'\n');
    IF nd = def THEN RAISE EXCEPTION '9463: anchor BEGIN not found in %', spec[i][1]; END IF;
    EXECUTE nd;
  END LOOP;
END $$;
