-- 9125_gap2_ops_door_checks (#3427, P-M17 + P-L14): the three doors added by 9121 that had no check of their
-- own now refuse a caller who is not a System Admin or an admin.settings delegate. Before this, any signed-in
-- user (pmis_app can execute every door) could write the run journal, read a run result and read the
-- operations settings through them. Additive: CREATE OR REPLACE only, same signatures, same owner and grants
-- (re-asserted below); no new permission key, table or grant. 9121 is already applied, so it is not edited.
--
--   gap2_ops_json()          read: admin.settings view (the same level the GET /settings/gap2-ops API needs).
--   gap2_record_run(...)     write: admin.settings edit (every API caller already passes requireAdmin edit).
--   gap2_run_lookup(text)    read of a journal row: admin.settings edit, as its only caller is the run path.
--   gap2_sandbox_create(...) proposed value is shape-checked at the door too: an object whose keys are the
--     stored envelope only ({version, config} for gap2.ops, {version, schedules} for pm.schedules) or the bare
--     config the setter takes, at most 200 kB, so a draft cannot carry arbitrary keys into the promote step.
-- No job path exists in this tree (the only callers are the admin API methods), so no job exception is added.

CREATE OR REPLACE FUNCTION public.gap2_ops_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'view') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering admin.settings.view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'gap2.ops'), 0),
    'config', coalesce((SELECT s.value -> 'config' FROM public.settings s WHERE s.key = 'gap2.ops'), public.gap2_ops_default()),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'gap2.ops'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'gap2.ops'));
END $$;

CREATE OR REPLACE FUNCTION public.gap2_record_run(p_kind text, p_dedupe text, p_payload jsonb, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_runs%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  -- the kind becomes part of the audit label ('gap2_run_' || p_kind): a short lowercase word only (auto_po, auto_wo, report_delivery)
  IF p_kind IS NULL OR p_kind !~ '^[a-z][a-z0-9_]{0,63}$' THEN RAISE EXCEPTION 'gap2_record_run: bad kind' USING ERRCODE = 'invalid_parameter_value'; END IF;
  INSERT INTO public.gap2_runs (kind, dedupe_key, payload, result, actor)
    VALUES (p_kind, p_dedupe, coalesce(p_payload, '{}'::jsonb), coalesce(p_result, '{}'::jsonb), public.app_actor())
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING * INTO r;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.gap2_runs WHERE dedupe_key = p_dedupe;
    RETURN jsonb_build_object('id', r.id, 'created', false, 'result', r.result);
  END IF;
  PERFORM public.log_audit_write('gap2_run_' || p_kind, 'gap2_run', r.id::text, NULL, p_result, p_dedupe);
  RETURN jsonb_build_object('id', r.id, 'created', true, 'result', r.result);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_run_lookup(p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN (SELECT result FROM public.gap2_runs WHERE dedupe_key = p_dedupe);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_sandbox_create(p_key text, p_proposed jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_sandbox_drafts%ROWTYPE; base int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('gap2.ops', 'pm.schedules') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only gap2.ops and pm.schedules can be sandboxed.'));
  END IF;
  IF jsonb_typeof(p_proposed) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/proposed', 'required', 'A proposed settings object is required.')));
  END IF;
  IF octet_length(p_proposed::text) > 200000 THEN
    errs := errs || public.reg_err_item('/proposed', 'too_large', 'At most 200 kB.');
  END IF;
  IF p_key = 'gap2.ops' THEN
    IF p_proposed ? 'config' THEN
      FOR k IN SELECT jsonb_object_keys(p_proposed) LOOP
        IF k NOT IN ('version', 'config') THEN errs := errs || public.reg_err_item('/proposed/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF jsonb_typeof(p_proposed -> 'config') IS DISTINCT FROM 'object' THEN
        errs := errs || public.reg_err_item('/proposed/config', 'invalid', 'A config object.');
      END IF;
    ELSE
      FOR k IN SELECT jsonb_object_keys(p_proposed) LOOP
        IF k NOT IN ('warehouse_auto_po','pm_auto_wo','pm_profiles','report_subscriptions','settings_sandbox','retention') THEN
          errs := errs || public.reg_err_item('/proposed/' || k, 'unknown_key', 'Unknown key.');
        END IF;
      END LOOP;
    END IF;
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_proposed) LOOP
      IF k NOT IN ('version', 'schedules') THEN errs := errs || public.reg_err_item('/proposed/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    IF jsonb_typeof(p_proposed -> 'schedules') IS DISTINCT FROM 'array' OR jsonb_array_length(p_proposed -> 'schedules') > 100 THEN
      errs := errs || public.reg_err_item('/proposed/schedules', 'invalid', 'A list of at most 100 schedules.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF NOT coalesce((public.gap2_ops_json() #>> '{config,settings_sandbox,enabled}')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The settings sandbox is switched off.'));
  END IF;
  SELECT coalesce((value ->> 'version')::int, 0) INTO base FROM public.settings WHERE key = p_key;
  INSERT INTO public.gap2_sandbox_drafts (setting_key, proposed, base_version, reason, created_by)
    VALUES (p_key, p_proposed, coalesce(base, 0), btrim(p_reason), public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('gap2_sandbox_create', 'gap2_sandbox', r.id::text, NULL,
    jsonb_build_object('setting_key', r.setting_key, 'base_version', r.base_version), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gap2_ops_json()','gap2_record_run(text,text,jsonb,jsonb)','gap2_run_lookup(text)',
    'gap2_sandbox_create(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
