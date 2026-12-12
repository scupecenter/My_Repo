-- 3210_ask (contract 0.15.3210): N-140 "Ask" - the read-only query-and-summarization assistant over workspace data,
-- OFF by default behind the guarded setting ask.features (Settings > Ask). Mirror: db/sql/3210_ask.sql (byte-identical).
--
-- Stage A (deterministic, this migration): the guarded switch only. The Ask engine itself is application code over the
-- existing read paths (saved views, the filter catalogue, the KPI catalogue, the alert-rules checks, the report
-- machinery) - every answer is computed as the asking user, so row security and region scope apply literally, and every
-- question with its resolved query and answer is written to the system log. No assistant SQL reaches the database: the
-- engine maps phrasing onto existing engines only. Tier 'local_model' and model_endpoint are carried in the setting
-- shape now (the study's shape, 2026-12-02) and stay inert until Stage B.
--
-- No new table (the audit rides the existing system log), no new permission key, role or grant, no access widening:
-- the settings door follows the 2100/2110/2120 shape (admin.settings edit by a System Admin or an all-regions
-- delegate, reason + If-Match + audit). EXECUTE on the new doors goes to the application role, as for the msg_* and
-- meetings doors (owner decision 2026-12-02).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded setting (the 2100/2110/2120 shape: safe reader, state, admin writer with reason + If-Match + audit)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('ask.features', '{"enabled": false}'::jsonb,
        'N-140 (3210): the Ask assistant and its options. Changed only through admin_set_ask_features.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.ask_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'ask.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'tier', coalesce(NULLIF(v ->> 'tier', ''), 'deterministic'),
    'audit_all', coalesce((v ->> 'audit_all')::boolean, true),
    'confirm_query', coalesce((v ->> 'confirm_query')::boolean, true),
    'model_endpoint', CASE WHEN v ->> 'model_endpoint' ~ '^https://' THEN v ->> 'model_endpoint' ELSE NULL END,
    -- AI/Ask independence (2026-12-12): the single Ask cap/settings set lives here, not in AI or Connect.
    'max_question_chars', least(2000, greatest(50, coalesce((v ->> 'max_question_chars')::integer, 2000))),
    'daily_questions_per_user', least(1000, greatest(0, coalesce((v ->> 'daily_questions_per_user')::integer, 100))),
    'require_citations', coalesce((v ->> 'require_citations')::boolean, true),
    'answer_language', CASE WHEN v ->> 'answer_language' IN ('auto', 'ar', 'en') THEN v ->> 'answer_language' ELSE 'auto' END
  );
END $$;

CREATE OR REPLACE FUNCTION public.ask_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce((public.ask_features() ->> 'enabled')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.ask_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ask.features';
  RETURN public.ask_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ask.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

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
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ask.features';
  PERFORM public.log_audit_write('ask_features_update', 'setting', 'ask.features', before, clean, btrim(p_reason));
  RETURN public.ask_features_state();
END $$;

-- Door block (the 0072/0148 pattern): owned by pmis_definer, PUBLIC revoked, EXECUTE for pmis_definer, and for pmis_app as the API door.
ALTER FUNCTION public.ask_features() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_features() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_features() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_features() TO pmis_app;
ALTER FUNCTION public.ask_open() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_open() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_open() TO pmis_app;
ALTER FUNCTION public.ask_features_state() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_features_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_features_state() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_features_state() TO pmis_app;
ALTER FUNCTION public.admin_set_ask_features(jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.admin_set_ask_features(jsonb, text, integer) TO pmis_app;

-- the key changes only through its audited door (the guarded-settings pattern of 0072/0148); an UPDATE is guarded on the old and the new key
CREATE TRIGGER b_settings_ask_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ask.features') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ask_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ask.features' OR NEW.key = 'ask.features') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ask_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ask.features') EXECUTE FUNCTION settings_guarded_keys();

-- The one Ask daily cap counter: today's answered questions of the caller (the ask_query system-log
-- audit rows; pmis_app reads no log table directly, so the count is a definer door like the others).
CREATE OR REPLACE FUNCTION public.ask_questions_today() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT count(*)::integer FROM public.system_log
          WHERE user_id = public.app_actor() AND message = 'ask_query'
            AND created_at >= date_trunc('day', now()));
END $$;
ALTER FUNCTION public.ask_questions_today() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_questions_today() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_app;

-- the Ask page in the menu catalogue (drawn while ask.features is on; the shell reads the public flags)
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('ask', 'work', 268, '3210')
ON CONFLICT (key) DO NOTHING;
