-- 9518_tick_doors_proof: eleven scheduled-producer doors need their signed job context (door rule; closure of the security review, 2026-12-09).
--
-- WHY. backup_missing_check (0240), media_notify_tick (effective 3032), notif_policy_tick (3150, patched in place by 3035) and the eight producers
-- alert_rules_run, alert_rules_kpi_run, approval_digest_notify, daily_digest_notify, modules_no_grants_notify, sla_escalation_notify,
-- template_change_notify and weekly_digest_notify are executable by the application role with no check in the body: an anonymous session could fire the
-- backup alert, the media-minimum notices, the whole notification-policy step, the alert rules, the digests and the escalations out of schedule.
-- alert_rule_notify is NOT here on purpose: 9487 (PR #3669) already doors it (a signed-in person or the signed job), which covers both of its real
-- callers (the alert_rules job and the admin dry run).
--
-- WHAT THIS CHANGES. One guard at the top of each body; nothing else. The live definitions are patched in place with pg_get_functiondef (notif_policy_tick
-- was already patched in place by 3035, so a copy of an old text would drop that). Refusal is 42501. Owners, REVOKE and GRANT stay. Every real caller was
-- confirmed to sign the context first: JobRunsService.run/context marks every job transaction (applyContext(jobContext(name))). The chains stay closed:
-- alert_rules_run and alert_rules_kpi_run call alert_rule_notify inside the same 'alert_rules' job, and the admin dry run (alert_rule_dry_run_json,
-- System Admin or a settings delegation) reaches alert_rules_run with an actor, so that door accepts the settings admin exactly as the dry-run entry
-- does (calc_require_admin, the same refusal). The db-grants baseline line function:notif_policy_tick stays (the static check reads the defining body; the
-- live door is the patched one), as function:push_mark does for 9470.
-- Mirror: db/sql/9518_tick_doors_proof.sql (kept identical to prisma/migrations/9518_tick_doors_proof/migration.sql).

DO $$
DECLARE
  spec text[][] := ARRAY[
    ARRAY['public.backup_missing_check()',           'job', 'backup_check'],
    ARRAY['public.media_notify_tick()',              'job', 'notification_policy'],
    ARRAY['public.notif_policy_tick(timestamptz)',   'job', 'notification_policy'],
    ARRAY['public.alert_rules_run(date)',            'job_or_admin', 'alert_rules'],
    ARRAY['public.alert_rules_kpi_run(jsonb,date)',  'job', 'alert_rules'],
    ARRAY['public.approval_digest_notify(date)',     'job', 'approval_digest'],
    ARRAY['public.daily_digest_notify(date)',        'job', 'daily_digest'],
    ARRAY['public.weekly_digest_notify(date)',       'job', 'weekly_digest'],
    ARRAY['public.modules_no_grants_notify()',       'job', 'module_no_grants'],
    ARRAY['public.sla_escalation_notify()',          'job', 'sla_escalation'],
    ARRAY['public.template_change_notify()',         'job', 'template_change_notice']
  ];
  i integer; def text; guard text; fn text; mark text;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    def := pg_get_functiondef(spec[i][1]::regprocedure);
    IF def IS NULL THEN RAISE EXCEPTION '9518: % not found', spec[i][1]; END IF;
    IF position('-- grant-gate: 9518' IN def) > 0 THEN CONTINUE; END IF; -- already guarded
    IF def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9518: % is not plpgsql', spec[i][1]; END IF;
    fn := split_part(spec[i][1], '(', 1) || '()';
    IF spec[i][2] = 'job' THEN
      guard := format(E'  -- grant-gate: 9518 the signed %s job context is required (JobRunsService signs it for every run).\n  IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''%s'' THEN\n    RAISE EXCEPTION ''%s: the signed %s job context is required'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;', spec[i][3], spec[i][3], fn, spec[i][3]);
    ELSE
      -- the dry run (alert_rule_dry_run_json) reaches this door with the settings admin actor; calc_require_admin refuses anyone else with the same 42501
      guard := format(E'  -- grant-gate: 9518 the signed %s job context (the scheduled run) or the settings admin of the dry run.\n  IF public.app_ctx_get(''job_name'') IS DISTINCT FROM ''%s'' THEN\n    PERFORM public.calc_require_admin(''admin.settings'', false);\n  END IF;', spec[i][3], spec[i][3]);
    END IF;
    def := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n' || replace(guard, '\', '\\') || E'\n');
    EXECUTE def;
  END LOOP;
END $$;
