-- 3240_ask_extensions (contract 0.15.3240): Ask extensions + residual settings unification.
-- Mirror: db/sql/3240_ask_extensions.sql (byte-identical). Stacked on 3210/3220/3230.
-- Extensions (each OFF by default, in ask.features.extensions): multi_step, compare,
-- report_from_chat, convert (task/issue/decision proposal only), Arabic telecom glossary,
-- save_share, research. Unification: ask.features is the single Ask settings set (caps,
-- require_citations, answer_language); the local_model tier reaches a model ONLY through the AI
-- system (AiInterface) -- model_endpoint is dropped from the shape and ask_model_config reports
-- via='ai' with no endpoint. Saved chats persist in ask_saved_chats (owner rows, share token
-- stored only as a SHA-256 hash, expiry from retention_days).

CREATE OR REPLACE FUNCTION public.ask_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"multi_step": {"enabled": false, "max_steps": 5}, "compare": {"enabled": false, "max_items": 4}, "report_from_chat": {"enabled": false, "formats": ["markdown"]}, "convert": {"enabled": false, "targets": ["task", "issue", "decision"]}, "glossary": {"enabled": false, "custom_terms": []}, "save_share": {"enabled": false, "allow_share": false, "retention_days": 90}, "research": {"enabled": false, "max_subquestions": 5, "require_sources": true}}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'ask.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'tier', coalesce(NULLIF(v ->> 'tier', ''), 'deterministic'),
    'audit_all', coalesce((v ->> 'audit_all')::boolean, true),
    'confirm_query', coalesce((v ->> 'confirm_query')::boolean, true),
    'max_question_chars', least(2000, greatest(50, coalesce((v ->> 'max_question_chars')::integer, 2000))),
    'daily_questions_per_user', least(1000, greatest(0, coalesce((v ->> 'daily_questions_per_user')::integer, 100))),
    'require_citations', coalesce((v ->> 'require_citations')::boolean, true),
    'answer_language', CASE WHEN v ->> 'answer_language' IN ('auto', 'ar', 'en') THEN v ->> 'answer_language' ELSE 'auto' END,
    'extensions', d || coalesce(v -> 'extensions', '{}'::jsonb)
  );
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
  clean := cur - 'model_endpoint';
  IF p_value ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_value ->> 'enabled')::boolean, false))); END IF;
  IF p_value ? 'tier' THEN
    IF coalesce(p_value ->> 'tier', '') NOT IN ('deterministic', 'local_model') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tier is deterministic or local_model.'));
    END IF;
    clean := jsonb_set(clean, '{tier}', to_jsonb(p_value ->> 'tier'));
  END IF;
  IF p_value ? 'audit_all' THEN clean := jsonb_set(clean, '{audit_all}', to_jsonb(coalesce((p_value ->> 'audit_all')::boolean, true))); END IF;
  IF p_value ? 'confirm_query' THEN clean := jsonb_set(clean, '{confirm_query}', to_jsonb(coalesce((p_value ->> 'confirm_query')::boolean, true))); END IF;
  -- model_endpoint is ignored/dropped (3240): local_model runs through the AI system only.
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
  IF p_value ? 'extensions' THEN
    IF jsonb_typeof(p_value -> 'extensions') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value -> 'extensions') x
                  WHERE x NOT IN ('multi_step','compare','report_from_chat','convert','glossary','save_share','research'))
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'extensions') e
                  WHERE jsonb_typeof(e.value) <> 'object' OR jsonb_typeof(e.value -> 'enabled') <> 'boolean') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'extensions is {multi_step, compare, report_from_chat, convert, glossary, save_share, research}, each an object with an enabled boolean (all off by default).'));
    END IF;
    clean := jsonb_set(clean, '{extensions}', (cur -> 'extensions') || (p_value -> 'extensions'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ask.features';
  PERFORM public.log_audit_write('ask_features_update', 'setting', 'ask.features', before, clean, btrim(p_reason));
  RETURN public.ask_features_state();
END $$;

-- The model tier's configuration after unification: via the AI system, no Ask-side endpoint.
CREATE OR REPLACE FUNCTION public.ask_model_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  v := public.ask_features();
  IF NOT coalesce((v ->> 'enabled')::boolean, false) OR v ->> 'tier' <> 'local_model' THEN
    RETURN jsonb_build_object('via', NULL, 'endpoint', NULL);
  END IF;
  RETURN jsonb_build_object('via', 'ai', 'endpoint', NULL);
END $$;

CREATE TABLE IF NOT EXISTS public.ask_saved_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text CHECK (title IS NULL OR char_length(title) <= 200),
  question text NOT NULL CHECK (char_length(question) <= 2000),
  answer text NOT NULL DEFAULT '' CHECK (char_length(answer) <= 50000),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  share_hash text CHECK (share_hash IS NULL OR char_length(share_hash) = 64),
  expires_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ask_saved_chats IS 'Ask save/share (3240): owner saved chats; share token stored only as SHA-256 hash.';
CREATE INDEX IF NOT EXISTS ask_saved_chats_user_idx ON public.ask_saved_chats (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ask_saved_chats_share_idx ON public.ask_saved_chats (share_hash) WHERE share_hash IS NOT NULL;
ALTER TABLE public.ask_saved_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ask_saved_chats FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ask_saved_chats' AND policyname = 'ask_saved_chats_door') THEN
    CREATE POLICY ask_saved_chats_door ON public.ask_saved_chats FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
ALTER TABLE public.ask_saved_chats OWNER TO pmis_definer;
REVOKE ALL ON public.ask_saved_chats FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ask_saved_chats TO pmis_definer;

CREATE OR REPLACE FUNCTION public.ask_save_chat(p_title text, p_question text, p_answer text, p_sources jsonb, p_share_hash text, p_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.ask_saved_chats (user_id, title, question, answer, sources, share_hash, expires_at)
  VALUES (a, nullif(btrim(coalesce(p_title, '')), ''), left(p_question, 2000), left(coalesce(p_answer, ''), 50000),
          coalesce(p_sources, '[]'::jsonb), p_share_hash,
          clock_timestamp() + make_interval(days => least(3650, greatest(1, coalesce(p_retention_days, 90)))))
  RETURNING id INTO v;
  RETURN jsonb_build_object('id', v, 'shared', p_share_hash IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.ask_shared_chat(p_share_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.ask_saved_chats%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ask_saved_chats
  WHERE share_hash = p_share_hash AND (expires_at IS NULL OR expires_at > clock_timestamp());
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'title', r.title, 'question', r.question, 'answer', r.answer,
                            'sources', r.sources, 'created_at', r.created_at, 'expires_at', r.expires_at);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ask_features()', 'admin_set_ask_features(jsonb,text,integer)', 'ask_model_config()',
                           'ask_save_chat(text,text,text,jsonb,text,integer)', 'ask_shared_chat(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
