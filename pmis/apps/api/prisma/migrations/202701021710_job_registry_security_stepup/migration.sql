-- 202701021710_job_registry_security_stepup (P-L18): stopping a security loop (security_alerts, integrity_chain, malware_rescan, log_purge) from the job registry needs the
-- step-up, not the admin right alone. CREATE OR REPLACE of admin_save_job_registry only (1097 is not edited); the rest of the door is unchanged.
-- Mirror: db/sql/202701021710_job_registry_security_stepup.sql (identical).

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
    UPDATE public.job_registry j SET is_active = coalesce((e ->> 'is_active')::boolean, j.is_active), rev = j.rev + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE j.code = e ->> 'code';
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/code', 'invalid', 'A tick of the registry; a tick is never added or deleted here.'))); END IF;
    seen := seen + 1;
  END LOOP;
  PERFORM public.log_audit_write('job_registry_update', 'setting', 'job_registry', before, public.job_registry_json(), btrim(p_reason));
  RETURN public.job_registry_json();
END $$;
DO $$
BEGIN
  ALTER FUNCTION admin_save_job_registry(jsonb, text, integer) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION admin_save_job_registry(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_save_job_registry(jsonb, text, integer) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_job_registry(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
