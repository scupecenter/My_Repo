-- 9995_deviation_alerts: DIRECT-ACT-49 on the existing engines only.
-- Mirror: pmis/db/sql/9995_deviation_alerts.sql (kept identical).
--
-- Deviation/exception alerts already evaluate in the one alert-rules engine
-- (0342 + 0900 report/PMO kinds, pending + cooldown + hit log) and deliver
-- through the one notifications engine. This migration closes the
-- activation gaps without a parallel engine: every deviation rule carries
-- an explicit project scope (enforced server/database side, never a free
-- text scope), a link to the exception report in the Report Center, and a
-- central notification-matrix type (channels are chosen only by the
-- matrix; channel credentials stay sealed in the matrix/channel store and
-- are never entered on, or returned by, the alert rule). Test-alert
-- outcome is recorded, and a rule can be deleted from Settings (audited).
-- Activation is admin data entry only: no server environment, no extra code.
-- Additive. SAFE TO REPEAT.

ALTER TABLE public.alert_rules
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS exception_report_key text NOT NULL DEFAULT 'exception',
  ADD COLUMN IF NOT EXISTS notification_type text NOT NULL DEFAULT 'alert_rule',
  ADD COLUMN IF NOT EXISTS last_test_status text,
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_detail text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_exception_key_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_exception_key_ck
      CHECK (exception_report_key ~ '^[a-z][a-z0-9_-]{1,60}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_notification_type_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_notification_type_ck
      CHECK (notification_type ~ '^[a-z][a-z0-9_.-]{1,80}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_last_test_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_last_test_ck
      CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'blocked', 'failed'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS alert_rules_project_idx
  ON public.alert_rules (project_id) WHERE project_id IS NOT NULL;

-- True for the deviation kinds whose scope must be one explicit project.
CREATE OR REPLACE FUNCTION public.deviation_alert_kind(p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT p_kind IN ('report_threshold', 'pmo_evm_variance', 'pmo_risk_threshold',
                    'pmo_gate_due', 'pmo_benefits_review_due',
                    'pmo_budget_overrun', 'pmo_capacity_crisis')
$$;

-- Admin save of the explicit project scope + exception-report link +
-- central-matrix type for one deviation rule. The project must exist;
-- the exception report key is the Report Center exception template.
CREATE OR REPLACE FUNCTION public.deviation_alert_settings_save(p_rule_id uuid,
  p_project_id uuid, p_exception_report_key text, p_notification_type text,
  p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE; v_exists boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.deviation_alert_kind(r.kind) AND p_project_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A deviation alert needs one explicit project scope.'));
  END IF;
  IF p_project_id IS NOT NULL AND to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.projects WHERE id = $1)'
      INTO v_exists USING p_project_id;
    IF NOT v_exists THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'The project scope does not exist.'));
    END IF;
  END IF;
  IF COALESCE(p_exception_report_key, '') !~ '^[a-z][a-z0-9_-]{1,60}$'
     OR COALESCE(p_notification_type, '') !~ '^[a-z][a-z0-9_.-]{1,80}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'exception_report_key and notification_type are required keys.'));
  END IF;
  UPDATE public.alert_rules SET
    project_id = p_project_id,
    exception_report_key = p_exception_report_key,
    notification_type = p_notification_type,
    link = '/reports/library?report=' || p_exception_report_key
           || CASE WHEN p_project_id IS NULL THEN ''
                   ELSE '&project_id=' || p_project_id::text END,
    version = version + 1, updated_at = now(), updated_by = public.app_actor()
  WHERE id = p_rule_id RETURNING * INTO r;
  PERFORM public.log_audit_write('deviation_alert_settings_save', 'alert_rule', r.id::text,
    NULL, jsonb_build_object('code', r.code, 'kind', r.kind, 'project_id', r.project_id,
      'exception_report_key', r.exception_report_key,
      'notification_type', r.notification_type, 'link', r.link), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'kind', r.kind,
    'project_id', r.project_id, 'exception_report_key', r.exception_report_key,
    'notification_type', r.notification_type, 'link', r.link, 'enabled', r.enabled,
    'version', r.version);
END $$;

-- Scope read for the screen/test: explicit project, exception link and the
-- matrix type only. No channel credential is ever returned.
CREATE OR REPLACE FUNCTION public.deviation_alert_scope_json(p_rule_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'kind', r.kind,
    'enabled', r.enabled, 'project_id', r.project_id,
    'exception_report_key', r.exception_report_key,
    'notification_type', r.notification_type, 'link', r.link,
    'last_test_status', r.last_test_status, 'last_test_at', r.last_test_at,
    'last_test_detail', r.last_test_detail, 'version', r.version);
END $$;

-- Test-alert outcome record (the API routes through the central matrix
-- only and passes the classified result; no secret in the detail).
CREATE OR REPLACE FUNCTION public.deviation_alert_test_record(p_rule_id uuid,
  p_status text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok', 'blocked', 'failed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.alert_rules SET
    last_test_status = p_status, last_test_at = now(),
    last_test_detail = left(p_detail, 500),
    updated_at = now(), updated_by = public.app_actor()
  WHERE id = p_rule_id RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('deviation_alert_tested', 'alert_rule', r.id::text, NULL,
    jsonb_build_object('code', r.code, 'test_status', p_status), btrim(p_reason));
  RETURN public.deviation_alert_scope_json(p_rule_id);
END $$;

-- Delete button: removes the rule (its fire dedupe rows cascade), audited.
CREATE OR REPLACE FUNCTION public.deviation_alert_delete(p_rule_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.alert_rules WHERE id = p_rule_id;
  PERFORM public.log_audit_write('deviation_alert_delete', 'alert_rule', r.id::text,
    jsonb_build_object('code', r.code, 'kind', r.kind, 'project_id', r.project_id),
    NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'deleted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'deviation_alert_kind(text)',
      'deviation_alert_settings_save(uuid,uuid,text,text,text)',
      'deviation_alert_scope_json(uuid)',
      'deviation_alert_test_record(uuid,text,text,text)',
      'deviation_alert_delete(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION
      deviation_alert_settings_save(uuid, uuid, text, text, text),
      deviation_alert_scope_json(uuid),
      deviation_alert_test_record(uuid, text, text, text),
      deviation_alert_delete(uuid, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('deviation_alerts_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'deviation_alerts',
          'tables', jsonb_build_array('alert_rules')),
        'Deviation alerts: explicit project scope, exception-report link, central notification matrix type, test record and delete (migration 9995).');
