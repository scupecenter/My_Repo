-- 99984_loop_activation_guard: safe activation for the four fail-closed
-- scheduler loops (sales_readiness 9968, ext_sync / jira_sync /
-- approval_escalation 9920). They stay seeded OFF and jobEnabled fails
-- closed for them; this migration removes the blind toggle: the generic
-- job_registry save can no longer switch one of the four ON. Activation
-- goes through one guarded door per loop from Settings > Logs > Job runs:
-- the screen shows each loop with its prerequisites, an admin runs the
-- activation test first (checks computed live, result recorded in
-- loop_activation_tests and audited loop_activation_test, nothing is
-- switched), and only then may activate with a reason, the registry
-- version (If-Match) and a fresh step-up. Activation re-checks every
-- prerequisite at that moment and refuses safely (validation_failed,
-- naming each missing condition, no state change) when a condition is
-- missing or no successful test ran in the last 24 hours. Deactivation
-- is always allowed with a reason (the safe direction) and audited
-- loop_activation_update. Prerequisites are real configuration, never a
-- secret value: sales readiness needs protection on, a license that is
-- not revoked/expired/superseded and valid seal/retention settings;
-- ERP sync needs the erp integration enabled with an https base URL, a
-- stored secret and a company code; Jira sync needs the jira integration
-- enabled with an https base URL, a stored secret and a project key;
-- approval escalation needs the approval engine on, escalate_workdays
-- in 1-365 and the approval areas present. No new permission, no new
-- settings key, no loop is switched by this migration.
-- Mirror: db/sql/99984_loop_activation_guard.sql (byte-identical).
-- Additive, SAFE TO REPEAT. Sorts after 9920/9968 and before the 9998 definer patch in
-- lexicographic migration order, so every object it binds exists and the
-- definer-door patch stays final. Renumbered from 99990 on 2026-12-23:
-- 99990 is calendar_sync_google_outlook in #4319, 99984 was free on main.

-- The four rows exist and default OFF (a missing row is recreated OFF,
-- never ON); an admin decision already recorded is left untouched.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('sales_readiness', 'Sales readiness (license expiry, audit seal, retention)', 'جاهزية البيع (انتهاء الترخيص وختم التدقيق والاحتفاظ)', 'hourly', false),
  ('ext_sync', 'External system sync (ERP)', 'مزامنة النظام الخارجي', 'hourly', false),
  ('jira_sync', 'Jira sync', 'مزامنة Jira', 'hourly', false),
  ('approval_escalation', 'Approval escalation', 'تصعيد الاعتمادات المنتظرة', 'hourly', false)
ON CONFLICT (code) DO NOTHING;

-- Activation test evidence: one row per test run, kept like other logs.
CREATE TABLE IF NOT EXISTS public.loop_activation_tests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL CHECK (code IN ('sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation')),
  ok         boolean NOT NULL,
  checks     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checks) = 'array'),
  tested_by  uuid REFERENCES public.users (id),
  reason     text NOT NULL DEFAULT '',
  tested_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loop_activation_tests_code_idx
  ON public.loop_activation_tests (code, tested_at DESC);
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON public.loop_activation_tests FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.loop_activation_tests TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.loop_activation_tests TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.loop_activation_tests ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.loop_activation_tests FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.loop_activation_tests';
  EXECUTE 'CREATE POLICY rls_definer ON public.loop_activation_tests '
    || 'TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.loop_activation_tests FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.loop_activation_codes() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['sales_readiness', 'ext_sync', 'jira_sync', 'approval_escalation']
$$;

-- The prerequisites of one loop, computed live. Only presence/state is
-- reported, never a secret or a configured value.
CREATE OR REPLACE FUNCTION public.loop_activation_checks(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb; ls jsonb; cfg jsonb; s public.ext_integration_settings%ROWTYPE;
        seal text; backup text; export_d text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_code = 'sales_readiness' THEN
    st := public.sales_protection_settings();
    ls := public.license_signed_state();
    seal := (SELECT value #>> '{}' FROM public.settings WHERE key = 'sales.audit.seal_interval_hours');
    backup := (SELECT value #>> '{}' FROM public.settings WHERE key = 'sales.backup.retention_days');
    export_d := (SELECT value #>> '{}' FROM public.settings WHERE key = 'sales.audit.export_retention_days');
    RETURN jsonb_build_array(
      jsonb_build_object('key', 'protection_enabled',
        'ok', coalesce((st ->> 'enabled')::boolean, false)),
      jsonb_build_object('key', 'license_not_blocked',
        'ok', coalesce(ls ->> 'status', 'not_activated') NOT IN ('revoked', 'expired', 'superseded')),
      jsonb_build_object('key', 'seal_and_retention_valid',
        'ok', (seal IS NULL OR (seal ~ '^[0-9]{1,5}$' AND seal::int BETWEEN 1 AND 8760))
          AND (backup IS NULL OR (backup ~ '^[0-9]{1,6}$' AND backup::int >= 30))
          AND (export_d IS NULL OR (export_d ~ '^[0-9]{1,6}$' AND export_d::int >= 30))));
  ELSIF p_code IN ('ext_sync', 'jira_sync') THEN
    SELECT * INTO s FROM public.ext_integration_settings
     WHERE kind = CASE WHEN p_code = 'ext_sync' THEN 'erp' ELSE 'jira' END;
    RETURN jsonb_build_array(
      jsonb_build_object('key', 'integration_enabled', 'ok', coalesce(s.enabled, false)),
      jsonb_build_object('key', 'base_url_https',
        'ok', coalesce(s.config ->> 'base_url', '') ~ '^https://[^/\s]+'),
      jsonb_build_object('key', 'secret_present', 'ok', s.secret_enc IS NOT NULL),
      jsonb_build_object('key', CASE WHEN p_code = 'ext_sync' THEN 'company_code_present' ELSE 'project_key_present' END,
        'ok', coalesce(btrim(s.config ->> CASE WHEN p_code = 'ext_sync' THEN 'company_code' ELSE 'project_key' END), '') <> ''));
  ELSIF p_code = 'approval_escalation' THEN
    cfg := coalesce((SELECT value FROM public.settings WHERE key = 'approvals.engine'), '{}'::jsonb);
    RETURN jsonb_build_array(
      jsonb_build_object('key', 'approval_engine_enabled',
        'ok', coalesce((cfg ->> 'enabled')::boolean, false)),
      jsonb_build_object('key', 'escalate_workdays_valid',
        'ok', coalesce(cfg ->> 'escalate_workdays', '') ~ '^[0-9]{1,3}$'
          AND (cfg ->> 'escalate_workdays')::int BETWEEN 1 AND 365),
      jsonb_build_object('key', 'approval_areas_present',
        'ok', jsonb_typeof(public.approval_areas()) = 'array'
          AND jsonb_array_length(public.approval_areas()) > 0));
  END IF;
  PERFORM public.wf_err('validation_failed',
    jsonb_build_object('errors', public.reg_err_item('/code', 'invalid',
      'A fail-closed loop code: sales_readiness, ext_sync, jira_sync or approval_escalation.')));
  RETURN '[]'::jsonb;
END $$;

-- One loop as the screen shows it: state, prerequisites, missing keys,
-- the latest test and whether activation may proceed right now.
CREATE OR REPLACE FUNCTION public.loop_activation_item(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE j public.job_registry%ROWTYPE; checks jsonb; missing jsonb; last_test jsonb; fresh_ok boolean;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO j FROM public.job_registry WHERE code = p_code;
  checks := public.loop_activation_checks(p_code);
  SELECT coalesce(jsonb_agg(c ->> 'key' ORDER BY c ->> 'key'), '[]'::jsonb) INTO missing
    FROM jsonb_array_elements(checks) c WHERE NOT coalesce((c ->> 'ok')::boolean, false);
  SELECT jsonb_build_object('ok', t.ok, 'tested_at', t.tested_at, 'tested_by_name', u.display_name, 'checks', t.checks)
    INTO last_test
    FROM public.loop_activation_tests t LEFT JOIN public.users u ON u.id = t.tested_by
   WHERE t.code = p_code ORDER BY t.tested_at DESC, t.id DESC LIMIT 1;
  SELECT EXISTS (SELECT 1 FROM public.loop_activation_tests t
                  WHERE t.code = p_code AND t.ok AND t.tested_at >= now() - interval '24 hours'
                    AND t.tested_at = (SELECT max(t2.tested_at) FROM public.loop_activation_tests t2 WHERE t2.code = p_code))
    INTO fresh_ok;
  RETURN jsonb_build_object(
    'code', p_code, 'label_en', j.label_en, 'label_ar', j.label_ar, 'cadence', j.cadence,
    'is_active', coalesce(j.is_active, false),
    'checks', checks, 'missing', missing,
    'last_test', last_test,
    'can_activate', jsonb_array_length(missing) = 0 AND fresh_ok AND NOT coalesce(j.is_active, false));
END $$;

CREATE OR REPLACE FUNCTION public.loop_activation_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', (SELECT jsonb_agg(public.loop_activation_item(c) ORDER BY ord)
                FROM unnest(public.loop_activation_codes()) WITH ORDINALITY AS t(c, ord)),
    'version', (SELECT coalesce(sum(j.rev), 0)::integer + count(*)::integer FROM public.job_registry j),
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Test before activation: computes the prerequisites, records the
-- result and audits it. Switches nothing.
CREATE OR REPLACE FUNCTION public.admin_test_loop_activation(p_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE checks jsonb; ok boolean; board jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  checks := public.loop_activation_checks(p_code);
  ok := NOT EXISTS (SELECT 1 FROM jsonb_array_elements(checks) c
                     WHERE NOT coalesce((c ->> 'ok')::boolean, false));
  INSERT INTO public.loop_activation_tests (code, ok, checks, tested_by, reason)
  VALUES (p_code, ok, checks, public.app_actor(), btrim(p_reason));
  PERFORM public.log_audit_write('loop_activation_test', 'setting', p_code, NULL,
    jsonb_build_object('code', p_code, 'ok', ok, 'checks', checks), btrim(p_reason));
  board := public.loop_activation_json();
  RETURN board || jsonb_build_object('tested', jsonb_build_object('code', p_code, 'ok', ok, 'checks', checks));
END $$;

-- Activate or deactivate one fail-closed loop. Activation is refused
-- safely (no state change) unless every prerequisite holds right now,
-- the latest activation test passed within 24 hours, the registry
-- version matches and the admin stepped up. Deactivation always works.
CREATE OR REPLACE FUNCTION public.admin_set_loop_activation(p_code text, p_active boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE j public.job_registry%ROWTYPE; checks jsonb; missing text; fresh_ok boolean; before jsonb; cur_version integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code <> ALL (public.loop_activation_codes()) OR p_active IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('errors', public.reg_err_item('/code', 'invalid',
        'A fail-closed loop code and the requested state are required.')));
  END IF;
  LOCK TABLE public.job_registry IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(sum(rev), 0)::integer + count(*)::integer INTO cur_version FROM public.job_registry;
  IF p_version IS NOT NULL AND p_version <> cur_version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  SELECT * INTO j FROM public.job_registry WHERE code = p_code FOR UPDATE;
  IF j.code IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('errors', public.reg_err_item('/code', 'invalid',
        'The loop has no registry row; it stays off.')));
  END IF;
  IF j.is_active = p_active THEN
    RETURN public.loop_activation_json();
  END IF;
  before := public.loop_activation_item(p_code);
  IF p_active THEN
    IF NOT public.app_ctx_stepup() THEN
      PERFORM public.wf_err('step_up_required');
    END IF;
    checks := public.loop_activation_checks(p_code);
    SELECT string_agg(c ->> 'key', ', ' ORDER BY c ->> 'key') INTO missing
      FROM jsonb_array_elements(checks) c
     WHERE NOT coalesce((c ->> 'ok')::boolean, false);
    IF missing IS NOT NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Loop activation refused: missing ' || missing || '. The loop stays off.'));
    END IF;
    SELECT EXISTS (SELECT 1 FROM public.loop_activation_tests t
                    WHERE t.code = p_code AND t.ok AND t.tested_at >= now() - interval '24 hours'
                      AND t.tested_at = (SELECT max(t2.tested_at) FROM public.loop_activation_tests t2 WHERE t2.code = p_code))
      INTO fresh_ok;
    IF NOT fresh_ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Loop activation refused: run the activation test first and let it pass. The loop stays off.'));
    END IF;
  END IF;
  UPDATE public.job_registry
     SET is_active = p_active, rev = rev + 1, updated_at = now(), updated_by = public.app_actor()
   WHERE code = p_code;
  PERFORM public.log_audit_write('loop_activation_update', 'setting', p_code, before,
    public.loop_activation_item(p_code), btrim(p_reason));
  RETURN public.loop_activation_json();
END $$;

-- The generic registry save (1097, step-up rule 9131) can no longer
-- switch a fail-closed loop ON blindly; turning one off there stays
-- allowed, and every other tick is unchanged.
CREATE OR REPLACE FUNCTION admin_save_job_registry(p_rows jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; e jsonb; i int := 0; seen int := 0;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 100 rows.')));
  END IF;
  LOCK TABLE public.job_registry IN SHARE ROW EXCLUSIVE MODE;
  before := public.job_registry_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    -- 9131 (P-L18): switching a security loop off needs the step-up (the API asks first; the database checks again). Switching it on, or any other tick, does not.
    IF coalesce((e ->> 'is_active')::boolean, true) = false AND (e ->> 'code') IN ('security_alerts', 'integrity_chain', 'malware_rescan', 'log_purge')
       AND EXISTS (SELECT 1 FROM public.job_registry j WHERE j.code = e ->> 'code' AND j.is_active)
       AND NOT public.app_ctx_stepup() THEN
      PERFORM public.wf_err('step_up_required');
    END IF;
    -- 99984: a fail-closed loop is never switched on from the generic
    -- panel; its activation test and prerequisites decide in the loop
    -- activation door. Switching it off here stays allowed.
    IF coalesce((e ->> 'is_active')::boolean, false) = true
       AND (e ->> 'code') = ANY (public.loop_activation_codes())
       AND EXISTS (SELECT 1 FROM public.job_registry j WHERE j.code = e ->> 'code' AND NOT j.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Loop activation refused: ' || (e ->> 'code')
        || ' activates only through its activation test and prerequisites. The loop stays off.'));
    END IF;
    UPDATE public.job_registry j SET is_active = coalesce((e ->> 'is_active')::boolean, j.is_active), rev = j.rev + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE j.code = e ->> 'code';
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/code', 'invalid', 'A tick of the registry; a tick is never added or deleted here.'))); END IF;
    seen := seen + 1;
  END LOOP;
  PERFORM public.log_audit_write('job_registry_update', 'setting', 'job_registry', before, public.job_registry_json(), btrim(p_reason));
  RETURN public.job_registry_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'loop_activation_codes()', 'loop_activation_checks(text)', 'loop_activation_item(text)',
    'loop_activation_json()', 'admin_test_loop_activation(text,text)',
    'admin_set_loop_activation(text,boolean,text,integer)',
    'admin_save_job_registry(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'loop_activation_json()', 'admin_test_loop_activation(text,text)',
      'admin_set_loop_activation(text,boolean,text,integer)',
      'admin_save_job_registry(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'loop_activation_json()', 'admin_test_loop_activation(text,text)',
      'admin_set_loop_activation(text,boolean,text,integer)',
      'admin_save_job_registry(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END LOOP;
  END IF;
  GRANT SELECT ON public.ext_integration_settings, public.settings, public.job_registry, public.users TO pmis_definer;
  GRANT SELECT, INSERT ON public.loop_activation_tests TO pmis_definer;
  GRANT UPDATE ON public.job_registry TO pmis_definer;
END $$;

-- Data reset: activation test evidence is kept, like other logs.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''loop_activation_tests''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: log anchor was not found'; END IF;
    def := replace(def, '''mail_outbox'', ', '''mail_outbox'', ''loop_activation_tests'', ');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('loop_activation_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99984, 'note', 'Safe activation for sales_readiness, ext_sync, jira_sync and approval_escalation: prerequisites, activation test, step-up, audit, safe refusal; no loop switched.'),
        'Loop activation guard (migration 99984): the four fail-closed loops activate only through their test and prerequisites; no loop switched.');
