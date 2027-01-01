-- 202701011815_applied_sql_swallow_log (P1 applied-SQL, forward fix, option A):
-- the 66 file rows of the swallowed-exception pattern in applied migrations
-- and their mirrors (33 sites) are never edited. This one forward migration
-- patches the stored text of the final definition of each live function
-- (the 9487/9998 pattern: pg_get_functiondef, exact anchor, raise when the
-- anchor count differs, idempotent), so the runtime body logs SQLSTATE and
-- SQLERRM through log_system_write and keeps the designed non-blocking
-- behaviour. Two final definitions already carry no swallow and are only
-- verified here: pmo_control_tower_scan() and pmo_milestone_post_ledger(uuid)
-- were redefined without it by 202612311800_core12_plpgsql_fixes, which sorts
-- after the migrations that introduced their three and one sites. The two
-- superseded sites (attendance_notify in 9416, admin_set_sso_settings in
-- 9632) are covered by patching their final definitions (9418, 9633).
-- The seven migration-time DO guards are re-asserted idempotently below with
-- explicit shape checks; nothing is swallowed. Timestamp-named so the
-- ARC-05 two-phase order (lib-migrate.sh: legacy folders in byte order,
-- then timestamp folders) replays it after every defining migration,
-- including the timestamp definitions it patches (for example the
-- three-argument pmo_demand_create_project of 202612310701, which does
-- not exist yet during the legacy phase).
-- A final definition wrapped by 202612282203_definer_caller_wrap carries no
-- swallow in the wrapper: the original body lives in <name>_arc19_core, so
-- the patch and the checks below resolve to that core when the wrapper
-- itself has none of the expected sites (report_calendar_missed_alerts was
-- the first such case: 0 sites in the wrapper, 1 in the core).
-- Mirror: db/sql/202701011815_applied_sql_swallow_log.sql (byte-identical).
-- No table, grant widening or permission change: the one new helper is
-- invoker, PUBLIC execute is revoked, and same-signature CREATE OR REPLACE
-- keeps every patched function's owner and grants.

-- One logging door for a best-effort step that failed: the System Log row
-- carries the function, the step, SQLSTATE and SQLERRM. If the log write
-- itself fails, a WARNING carries the same facts and the caller continues;
-- the primary operation is never blocked by its notice step.
CREATE OR REPLACE FUNCTION public.swallowed_error_log(p_function text, p_step text, p_sqlstate text, p_sqlerrm text)
RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.log_system_write('warn', 'swallowed_error_logged',
    left(p_function || ': ' || p_step || ' failed; primary operation continued', 2000),
    jsonb_build_object('code', 'swallowed_error_logged', 'function', p_function,
      'step', p_step, 'sqlstate', p_sqlstate, 'sqlerrm', left(coalesce(p_sqlerrm, ''), 500)),
    public.app_actor(), NULL);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '%: % failed with %: % (the log write also failed)',
    p_function, p_step, p_sqlstate, left(coalesce(p_sqlerrm, ''), 500);
END $$;
REVOKE ALL ON FUNCTION public.swallowed_error_log(text, text, text, text) FROM PUBLIC;
DO $helper_grants$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer',
      'sham_migrator', 'sham_reset_owner', 'sham_identity_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.swallowed_error_log(text, text, text, text) TO %I', r);
    END IF;
  END LOOP;
END $helper_grants$;

-- Patch the final definition of each of the 19 live functions that still
-- swallow (20 sites; export_schedule_mark_attempt has two, replaced in
-- occurrence order with distinct step labels). The two STABLE functions get
-- a narrowed handler instead of a log write: log_ip_trusted only tolerates
-- a malformed CIDR entry, attendance_read_scope only tolerates the
-- not-an-admin refusal of calc_require_admin (insufficient_privilege);
-- every other error now propagates.
DO $patch$
DECLARE
  t record;
  fn oid;
  def text;
  token constant text := 'exception when others then ' || 'null;';
  found_count int;
  pos int;
  h text;
  core_sig text;
  core_fn oid;
  core_def text;
  core_count int;
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('public.log_ip_trusted(text)', ARRAY[
        $h$EXCEPTION WHEN invalid_text_representation THEN RAISE WARNING 'log_ip_trusted: malformed trusted_networks entry % skipped', n; /*202701011815*/$h$]),
      ('public.export_schedule_mark_attempt(uuid,uuid,text,boolean)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('export_schedule_mark_attempt', 'report_schedule_notify_owner', SQLSTATE, SQLERRM); /*202701011815*/$h$,
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('export_schedule_mark_attempt', 'report_schedule_delivery_note', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.report_calendar_missed_alerts()', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('report_calendar_missed_alerts', 'missed-alert item ' || coalesce(item ->> 'id', '?'), SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.perf_raise_alert(text,text,text,text,integer,integer,jsonb,integer)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('perf_raise_alert', 'notify_admins fan-out', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.auto_sla_alert_record(text,text,text,timestamptz,integer,text,uuid,text)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('auto_sla_alert_record', 'reg_notify in-app notice', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.pmo_demand_create_project(uuid,uuid,boolean)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('pmo_demand_create_project', 'copy column ' || col, SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.settings_health_run()', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('settings_health_run', 'notify_emit settings-health alert', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.itsm_ticket_enqueue()', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('itsm_ticket_enqueue', 'automation_event_outbox enqueue for ticket ' || NEW.id::text, SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.ai_visual_enqueue_run()', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('ai_visual_enqueue_run', 'durable_job_enqueue for inspection ' || NEW.id::text, SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.client_error_report(text,text,text)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('client_error_report', 'notify_admins client-error alert', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.attendance_read_scope()', ARRAY[
        $h$EXCEPTION WHEN insufficient_privilege THEN NULL /*202701011815: not an admin, fall through to the region scope; other errors propagate*/;$h$]),
      ('public.attendance_notify(jsonb,text,uuid,uuid[],text)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('attendance_notify', 'notify ' || p_event, SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.admin_delete_sso_settings(text,integer)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('admin_delete_sso_settings', 'notify_admins sso_settings_changed', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.admin_set_sso_settings(jsonb,text,integer)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('admin_set_sso_settings', 'notify_admins sso_settings_changed', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.saml_idp_save(uuid,jsonb,text,integer)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('saml_idp_save', 'notify_admins SAML IdP saved and certificate-expiry notice', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.saml_idp_delete(uuid,text,integer)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('saml_idp_delete', 'notify_admins SAML IdP deleted', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.admin_allow_sso_link(uuid,text,boolean,text)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('admin_allow_sso_link', 'notify_admins SSO link consent changed', SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.pmo_monte_carlo_run_create(uuid,integer,integer,bigint,jsonb,jsonb,text)', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('pmo_monte_carlo_run_create', 'optional scenario link insert for run ' || nid::text, SQLSTATE, SQLERRM); /*202701011815*/$h$]),
      ('public.attendance_field_link_on_insert()', ARRAY[
        $h$EXCEPTION WHEN OTHERS THEN PERFORM public.swallowed_error_log('attendance_field_link_on_insert', 'delivery loop for link ' || NEW.id::text, SQLSTATE, SQLERRM); /*202701011815*/$h$])
    ) AS v(sig, handlers)
  LOOP
    fn := to_regprocedure(t.sig);
    IF fn IS NULL THEN
      RAISE EXCEPTION '202701011815: % does not exist; the final definition was not found', t.sig;
    END IF;
    def := pg_get_functiondef(fn);
    IF position('202701011815' IN def) > 0 THEN
      CONTINUE; -- already patched: running twice changes nothing
    END IF;
    found_count := (length(def) - length(replace(lower(def), token, ''))) / length(token);
    IF found_count <> array_length(t.handlers, 1) THEN
      core_sig := regexp_replace(t.sig, '^public\.([a-z0-9_]+)\(', 'public.\1_arc19_core(');
      core_fn := to_regprocedure(core_sig);
      IF core_fn IS NOT NULL THEN
        core_def := pg_get_functiondef(core_fn);
        IF position('202701011815' IN core_def) > 0 THEN
          CONTINUE; -- core already patched: running twice changes nothing
        END IF;
        core_count := (length(core_def) - length(replace(lower(core_def), token, ''))) / length(token);
        IF core_count = array_length(t.handlers, 1) THEN
          def := core_def;
          found_count := core_count;
        END IF;
      END IF;
    END IF;
    IF found_count <> array_length(t.handlers, 1) THEN
      RAISE EXCEPTION '202701011815: % carries % swallow sites, expected %; refusing to guess',
        t.sig, found_count, array_length(t.handlers, 1);
    END IF;
    FOREACH h IN ARRAY t.handlers LOOP
      pos := position(token IN lower(def));
      def := left(def, pos - 1) || h || substr(def, pos + length(token));
    END LOOP;
    -- log_ip_trusted also tolerated every error of the address parse itself;
    -- only a malformed address means no match now.
    IF t.sig = 'public.log_ip_trusted(text)' THEN
      IF position('exception when others then return false;' IN lower(def)) = 0 THEN
        RAISE EXCEPTION '202701011815: log_ip_trusted address-parse anchor was not found';
      END IF;
      pos := position('exception when others then return false;' IN lower(def));
      def := left(def, pos - 1)
        || 'EXCEPTION WHEN invalid_text_representation THEN RETURN false; /*202701011815*/'
        || substr(def, pos + length('exception when others then return false;'));
    END IF;
    EXECUTE def;
  END LOOP;
END $patch$;

-- Verify-only: the two final definitions that 202612311800 already freed of
-- the swallow. A swallow here means a later definition changed the facts;
-- fail loudly instead of patching a body this migration did not measure.
DO $verify_clean$
DECLARE sig text; check_sig text; fn oid; src text;
BEGIN
  FOREACH sig IN ARRAY ARRAY['public.pmo_control_tower_scan()',
      'public.pmo_milestone_post_ledger(uuid)'] LOOP
    FOREACH check_sig IN ARRAY ARRAY[sig,
        regexp_replace(sig, '^public\.([a-z0-9_]+)\(', 'public.\1_arc19_core(')] LOOP
      fn := to_regprocedure(check_sig);
      IF fn IS NULL THEN
        IF check_sig = sig THEN
          RAISE EXCEPTION '202701011815: % does not exist', sig;
        END IF;
        CONTINUE;
      END IF;
      SELECT prosrc INTO src FROM pg_proc WHERE oid = fn;
      IF lower(src) LIKE '%exception when others then ' || 'null;%' THEN
        RAISE EXCEPTION '202701011815: % final definition swallows again; re-measure before patching', check_sig;
      END IF;
    END LOOP;
  END LOOP;
END $verify_clean$;

-- G3 re-assert 1 of 4 (12711): qa_assurance_escalate_critical must not run
-- as a superuser. The current posture after 99999993 is a definer owner,
-- so only a superuser owner is moved, to sham_definer, and the result
-- is checked. An already definer-owned function is left exactly as it is.
DO $g3_owner$
DECLARE fn oid; owner_name text; owner_super boolean; target text;
BEGIN
  fn := to_regprocedure('public.qa_assurance_escalate_critical(uuid,jsonb,text)');
  IF fn IS NULL THEN
    RAISE EXCEPTION '202701011815: qa_assurance_escalate_critical(uuid,jsonb,text) does not exist';
  END IF;
  SELECT r.rolname, r.rolsuper INTO owner_name, owner_super
    FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = fn;
  IF owner_super THEN
    target := 'sham_definer';
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
      RAISE EXCEPTION '202701011815: no definer role exists to own qa_assurance_escalate_critical';
    END IF;
    EXECUTE format('ALTER FUNCTION public.qa_assurance_escalate_critical(uuid, jsonb, text) OWNER TO %I', target);
    SELECT r.rolname, r.rolsuper INTO owner_name, owner_super
      FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.oid = fn;
    IF owner_super THEN
      RAISE EXCEPTION '202701011815: qa_assurance_escalate_critical is still superuser-owned (%)', owner_name;
    END IF;
  END IF;
END $g3_owner$;

-- G3 re-assert 2 of 4 (202612310604, four sites): the PMO registry screens,
-- validation and editor control. Later declarations own these rows now, so
-- only a missing value is filled; a declared screen, required_keys or
-- control is never overwritten. Column shape is checked explicitly; the
-- 604 control update named a column that never existed (control lives in
-- the editor declaration), so it is re-asserted there.
DO $g3_registry$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN
    RAISE WARNING '202701011815: settings_registry does not exist; registry re-assert skipped';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry'
               AND column_name = 'screen') THEN
    UPDATE public.settings_registry SET screen = '/admin/settings/pmo/overview'
     WHERE key IN ('pmo.project_orchestration', 'pmo.assignment.settings',
                   'pmo.assignment.hub.settings')
       AND (screen IS NULL OR screen = 'no screen');
    UPDATE public.settings_registry SET screen = '/steering-committee'
     WHERE key LIKE 'governance.project_board%'
       AND (screen IS NULL OR screen = 'no screen');
  ELSE
    RAISE WARNING '202701011815: settings_registry.screen does not exist; screen re-assert skipped';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry'
               AND column_name = 'validation') THEN
    UPDATE public.settings_registry
       SET validation = coalesce(validation, '{}'::jsonb)
             || '{"required_keys":["enabled"]}'::jsonb
     WHERE key IN ('pmo.project_orchestration', 'pmo.assignment.settings',
                   'pmo.assignment.hub.settings', 'pmo.gate_assurance',
                   'pmo.telecom_metrics')
       AND coalesce(validation, '{}'::jsonb) -> 'required_keys' IS NULL;
  ELSE
    RAISE WARNING '202701011815: settings_registry.validation does not exist; validation re-assert skipped';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry'
               AND column_name = 'editor') THEN
    UPDATE public.settings_registry
       SET editor = coalesce(editor, '{}'::jsonb) || '{"control":"card"}'::jsonb
     WHERE key IN ('pmo.gate_assurance', 'pmo.telecom_metrics', 'pmo.value_control',
                   'pmo.project_orchestration', 'pmo.assignment.settings',
                   'pmo.assignment.hub.settings', 'governance.authority_matrix')
       AND coalesce(editor, '{}'::jsonb) ->> 'control' IS NULL;
  ELSE
    RAISE WARNING '202701011815: settings_registry.editor does not exist; editor re-assert skipped';
  END IF;
END $g3_registry$;

-- G3 re-assert 3 of 4 (202612310703): the three disabled example report
-- schedules seed only when empty, exactly as 703 intended; its whole-DO
-- swallow also rolled this seed back when the pack insert failed, so it is
-- re-asserted on its own. report_packs requires an owner (owner_id is NOT
-- NULL with no default), so the ownerless pack seed can never land: the
-- shape is checked and a WARNING records that instead of silence. Packs
-- are seeded only when the shape allows it and the table is empty.
DO $g3_packs$
DECLARE cur jsonb; owner_nullable text; owner_default text;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.report_schedules';
  IF cur IS NULL OR coalesce(jsonb_array_length(cur -> 'items'), 0) = 0 THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('pmo.report_schedules', '{"items":[
        {"id":"seed-weekly-pmo","name_en":"Weekly PMO status","name_ar":"حالة مكتب المشاريع الأسبوعية","cadence":"weekly","enabled":false,"recipients":[]},
        {"id":"seed-monthly-portfolio","name_en":"Monthly portfolio","name_ar":"المحفظة الشهرية","cadence":"monthly","enabled":false,"recipients":[]},
        {"id":"seed-quarterly-steering","name_en":"Quarterly steering pack","name_ar":"حزمة اللجنة التوجيهية ربع السنوية","cadence":"quarterly","enabled":false,"recipients":[]}]}'::jsonb,
       'PMO-16 example schedules (disabled).', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      WHERE coalesce(jsonb_array_length(public.settings.value -> 'items'), 0) = 0;
  END IF;
  IF to_regclass('public.report_packs') IS NULL THEN
    RAISE WARNING '202701011815: report_packs does not exist; pack seed skipped';
    RETURN;
  END IF;
  SELECT is_nullable, column_default INTO owner_nullable, owner_default
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'report_packs'
     AND column_name = 'owner_id';
  IF owner_nullable = 'NO' AND owner_default IS NULL THEN
    RAISE WARNING '202701011815: report_packs.owner_id is required, so the ownerless example packs of 202612310703 cannot seed; the disabled example schedules above are the seed';
  ELSIF NOT EXISTS (SELECT 1 FROM public.report_packs) THEN
    INSERT INTO public.report_packs (name)
    SELECT v FROM (VALUES ('Weekly PMO status'), ('Monthly portfolio'),
                          ('Quarterly steering pack')) s(v);
  END IF;
END $g3_packs$;

-- G3 re-assert 4 of 4 (202612310705): the settings-health nightly job. The
-- 705 insert named columns job_registry never had (name_en, schedule,
-- is_enabled), so it always failed silently; the real shape is label_en,
-- label_ar, cadence and is_active, and the seed lands with it, once.
DO $g3_job$
BEGIN
  IF to_regclass('public.job_registry') IS NULL THEN
    RAISE WARNING '202701011815: job_registry does not exist; settings-health job seed skipped';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'job_registry'
                   AND column_name IN ('code', 'label_en', 'cadence')
                 GROUP BY table_name HAVING count(*) = 3) THEN
    RAISE WARNING '202701011815: job_registry shape is not code/label_en/cadence; settings-health job seed skipped';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'job_registry'
               AND column_name = 'is_active') THEN
    EXECUTE 'INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
             VALUES (''settings_health_nightly'', ''Settings health'', ''صحة الإعدادات'', ''daily'', true)
             ON CONFLICT (code) DO NOTHING';
  ELSE
    EXECUTE 'INSERT INTO public.job_registry (code, label_en, label_ar, cadence)
             VALUES (''settings_health_nightly'', ''Settings health'', ''صحة الإعدادات'', ''daily'')
             ON CONFLICT (code) DO NOTHING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.job_registry WHERE code = 'settings_health_nightly') THEN
    RAISE EXCEPTION '202701011815: settings_health_nightly job row was not seeded';
  END IF;
END $g3_job$;

-- Closing self-check: none of the 21 final definitions carries the swallow
-- in pg_proc any more. The 66 historical file rows stay in the applied
-- migrations and mirrors, untouched, by design.
DO $self_check$
DECLARE sig text; check_sig text; fn oid; src text; bad int := 0;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
      'public.log_ip_trusted(text)',
      'public.export_schedule_mark_attempt(uuid,uuid,text,boolean)',
      'public.report_calendar_missed_alerts()',
      'public.perf_raise_alert(text,text,text,text,integer,integer,jsonb,integer)',
      'public.auto_sla_alert_record(text,text,text,timestamptz,integer,text,uuid,text)',
      'public.pmo_control_tower_scan()',
      'public.pmo_demand_create_project(uuid,uuid,boolean)',
      'public.pmo_milestone_post_ledger(uuid)',
      'public.settings_health_run()',
      'public.itsm_ticket_enqueue()',
      'public.ai_visual_enqueue_run()',
      'public.client_error_report(text,text,text)',
      'public.attendance_read_scope()',
      'public.attendance_notify(jsonb,text,uuid,uuid[],text)',
      'public.admin_delete_sso_settings(text,integer)',
      'public.admin_set_sso_settings(jsonb,text,integer)',
      'public.saml_idp_save(uuid,jsonb,text,integer)',
      'public.saml_idp_delete(uuid,text,integer)',
      'public.admin_allow_sso_link(uuid,text,boolean,text)',
      'public.pmo_monte_carlo_run_create(uuid,integer,integer,bigint,jsonb,jsonb,text)',
      'public.attendance_field_link_on_insert()'] LOOP
    FOREACH check_sig IN ARRAY ARRAY[sig,
        regexp_replace(sig, '^public\.([a-z0-9_]+)\(', 'public.\1_arc19_core(')] LOOP
      fn := to_regprocedure(check_sig);
      IF fn IS NULL THEN
        IF check_sig = sig THEN
          RAISE EXCEPTION '202701011815 self-check: % does not exist', sig;
        END IF;
        CONTINUE;
      END IF;
      SELECT prosrc INTO src FROM pg_proc WHERE oid = fn;
      IF lower(src) LIKE '%exception when others then ' || 'null;%' THEN
        bad := bad + 1;
        RAISE WARNING '202701011815 self-check: % still swallows', check_sig;
      END IF;
    END LOOP;
  END LOOP;
  IF bad > 0 THEN
    RAISE EXCEPTION '202701011815 self-check: % final definition(s) still swallow', bad;
  END IF;
END $self_check$;
