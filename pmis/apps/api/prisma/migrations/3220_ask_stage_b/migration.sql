-- 3220_ask_stage_b (contract 0.15.3220): N-140 "Ask" - Stage B, the local model tier. Mirror: db/sql/3220_ask_stage_b.sql
-- (byte-identical). Stage A (3210) is the guarded switch and the deterministic engine.
--
-- Stage B (this migration): the settings door learns that tier 'local_model' needs an https model_endpoint (in the same
-- save or already stored), and a safe reader exposes the model configuration to the engine (the endpoint is operational,
-- not a secret, and only readable while the tier is on). The model itself is called by the API over https: it turns a
-- free-form question into a structured query over the governed semantic layer (the filter catalogue of the list screens),
-- never raw schema SQL; the generated query is shown and confirmed before running while confirm_query is on, executes as
-- the asking user through the existing scoped read paths (the filter compiler only narrows the caller's own lists), and
-- every prompt, query, answer and row count is written to the system log (the 3210 audit, always on for this tier).
--
-- No new table, no new permission key, role or grant, no access widening: the door and the readers keep the 3210 shape.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The door: tier 'local_model' requires an https model_endpoint (merged state)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_ask_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; clean jsonb; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the Ask settings.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ask.features') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The Ask settings changed since they were read.'));
  END IF;
  cur := public.ask_features();
  before := cur;
  -- merge the sent keys into the shape in force (the PUT merges, it does not replace)
  clean := cur;
  IF p_value ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_value ->> 'enabled')::boolean, false))); END IF;
  IF p_value ? 'tier' THEN
    IF coalesce(p_value ->> 'tier', '') NOT IN ('deterministic', 'local_model') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tier is deterministic or local_model.'));
    END IF;
    clean := jsonb_set(clean, '{tier}', to_jsonb(p_value ->> 'tier'));
  END IF;
  IF p_value ? 'audit_all' THEN clean := jsonb_set(clean, '{audit_all}', to_jsonb(coalesce((p_value ->> 'audit_all')::boolean, true))); END IF;
  IF p_value ? 'confirm_query' THEN clean := jsonb_set(clean, '{confirm_query}', to_jsonb(coalesce((p_value ->> 'confirm_query')::boolean, true))); END IF;
  IF p_value ? 'model_endpoint' THEN
    IF p_value ->> 'model_endpoint' IS NOT NULL AND (char_length(p_value ->> 'model_endpoint') > 500 OR p_value ->> 'model_endpoint' !~ '^https://') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'model_endpoint is an https address.'));
    END IF;
    clean := jsonb_set(clean, '{model_endpoint}', to_jsonb(p_value ->> 'model_endpoint'));
  END IF;
  IF p_value ? 'max_question_chars' THEN
    IF coalesce((p_value ->> 'max_question_chars')::integer, 0) NOT BETWEEN 50 AND 2000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'max_question_chars is 50 to 2000 (the one Ask question cap).'));
    END IF;
    clean := jsonb_set(clean, '{max_question_chars}', to_jsonb((p_value ->> 'max_question_chars')::integer));
  END IF;
  IF p_value ? 'daily_questions_per_user' THEN
    IF coalesce((p_value ->> 'daily_questions_per_user')::integer, -1) NOT BETWEEN 0 AND 1000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'daily_questions_per_user is 0 (unlimited) to 1000.'));
    END IF;
    clean := jsonb_set(clean, '{daily_questions_per_user}', to_jsonb((p_value ->> 'daily_questions_per_user')::integer));
  END IF;
  IF p_value ? 'require_citations' THEN clean := jsonb_set(clean, '{require_citations}', to_jsonb(coalesce((p_value ->> 'require_citations')::boolean, true))); END IF;
  IF p_value ? 'answer_language' THEN
    IF coalesce(p_value ->> 'answer_language', '') NOT IN ('auto', 'ar', 'en') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'answer_language is auto, ar or en.'));
    END IF;
    clean := jsonb_set(clean, '{answer_language}', to_jsonb(p_value ->> 'answer_language'));
  END IF;
  -- 3220: the local model tier cannot run without its endpoint
  IF clean ->> 'tier' = 'local_model' AND coalesce(clean ->> 'model_endpoint', '') !~ '^https://' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tier local_model needs an https model_endpoint.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ask.features';
  PERFORM public.log_audit_write('ask_features_update', 'setting', 'ask.features', before, clean, btrim(p_reason));
  RETURN public.ask_features_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The model configuration for the engine: the endpoint while the tier is on, otherwise nothing
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ask_model_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  v := public.ask_features();
  IF NOT coalesce((v ->> 'enabled')::boolean, false) OR v ->> 'tier' <> 'local_model' THEN
    RETURN jsonb_build_object('endpoint', NULL);
  END IF;
  RETURN jsonb_build_object('endpoint', v ->> 'model_endpoint');
END $$;

-- Door block (the 0072/0148 pattern): owned by pmis_definer, PUBLIC revoked, EXECUTE for pmis_definer, and for pmis_app as the API door.
ALTER FUNCTION public.admin_set_ask_features(jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) TO pmis_app;
ALTER FUNCTION public.ask_model_config() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_model_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_model_config() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_model_config() TO pmis_app;
