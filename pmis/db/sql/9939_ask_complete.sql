-- 9939_ask_complete (contract 0.15.9939): the complete Ask experience on the
-- one Ask module (3210/3220/3230/3240/11986) and the one Connect Ask surface
-- (8080). Mirror: db/sql/9939_ask_complete.sql (kept byte-identical).
-- Number 9939 keeps lexical migration order after 8080 (Connect surface),
-- 9639-9938 (settings registry) and the Ask doors, so every dependency
-- exists when this replays on a fresh database.
--
-- ask.features stays the SINGLE Ask settings set: switch, tier, caps,
-- citations, language, extensions (now also writing + voice, each OFF by
-- default) and experience — where the one Ask entry is clearly visible
-- (header, command palette, contextual bar, Connect, reports, records,
-- tables, centres, mobile entry, quick actions, feedback; every surface ON
-- by default once Ask is on, an admin may hide a surface only here).
-- connect.features.ask keeps only the surface's retention/share/scope (and
-- its pre-Ask fallback switch/cap, governed by ask.features whenever the
-- Ask module is present, per 8080). No new table, permission key or grant;
-- the ask.features key is declared once in the central settings registry
-- with its owner door and the one Ask settings screen.

SELECT set_config('app.region_ids', '*', true);


CREATE OR REPLACE FUNCTION public.ask_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"multi_step": {"enabled": false, "max_steps": 5, "pause_after_steps": 0, "require_confirm_before_write": true}, "compare": {"enabled": false, "max_items": 4, "allow_export": true, "delta_threshold_pct": 0}, "report_from_chat": {"enabled": false, "formats": ["markdown"]}, "convert": {"enabled": false, "targets": ["task", "issue", "decision"], "duplicate_check": true, "default_due_days": 7}, "glossary": {"enabled": false, "version": 1, "custom_terms": []}, "save_share": {"enabled": false, "allow_share": false, "allow_external_share": false, "retention_days": 90, "share_expiry_days": 30, "max_shares_per_chat": 20}, "research": {"enabled": false, "max_subquestions": 5, "require_sources": true, "allow_external": false, "max_sources": 20}, "writing": {"enabled": false, "modes": ["draft", "rewrite", "summarize", "translate"], "max_chars": 20000}, "voice": {"enabled": false, "input": true, "output": true}}'::jsonb;
  e jsonb := '{"header": true, "command_palette": true, "contextual": true, "connect": true, "reports": true, "records": true, "tables": true, "centres": true, "mobile_entry": true, "quick_actions": true, "feedback": true}'::jsonb;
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
    'extensions', d || coalesce(v -> 'extensions', '{}'::jsonb),
    'experience', e || coalesce(v -> 'experience', '{}'::jsonb)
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
                  WHERE x NOT IN ('multi_step','compare','report_from_chat','convert','glossary','save_share','research','writing','voice'))
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'extensions') e
                  WHERE jsonb_typeof(e.value) <> 'object' OR jsonb_typeof(e.value -> 'enabled') <> 'boolean') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'extensions is {multi_step, compare, report_from_chat, convert, glossary, save_share, research, writing, voice}, each an object with an enabled boolean (all off by default).'));
    END IF;
    clean := jsonb_set(clean, '{extensions}', (cur -> 'extensions') || (p_value -> 'extensions'));
  END IF;
  IF p_value ? 'experience' THEN
    IF jsonb_typeof(p_value -> 'experience') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value -> 'experience') x
                  WHERE x NOT IN ('header','command_palette','contextual','connect','reports','records','tables','centres','mobile_entry','quick_actions','feedback'))
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'experience') e
                  WHERE jsonb_typeof(e.value) <> 'boolean') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'experience is {header, command_palette, contextual, connect, reports, records, tables, centres, mobile_entry, quick_actions, feedback}, each a boolean (all on by default once Ask is on).'));
    END IF;
    clean := jsonb_set(clean, '{experience}', (cur -> 'experience') || (p_value -> 'experience'));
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ask_features()', 'admin_set_ask_features(jsonb,text,integer)', 'ask_model_config()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- The one Ask settings key declared in the central registry (9639), so the
-- completeness check stays empty and an admin finds Ask in one place.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ask.features', 'ask', 'object', '{"enabled": false}'::jsonb, 'admin_set_ask_features', '/settings/connect/ask',
   'Ask (3210/9939): the single Ask settings set — switch, tier, caps, citations, answer language, extensions (multi-step, compare, report, convert, glossary, save/share, research, writing, voice; each off by default) and experience visibility per surface (all on by default once Ask is on). Off by default; changed only through admin_set_ask_features with a reason and If-Match, audited ask_features_update.',
   'ask complete (9939): key seeded by migration 3210, declared with its seed default and owner door', now(), ARRAY['global'],
   '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"connect/ask","label_en":"Ask","label_ar":"اسأل Ask","order":90}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/connect/ask","en":"Settings: Ask","ar":"الإعدادات: اسأل Ask"},{"surface":"web","route":"/ask","en":"Ask page","ar":"صفحة اسأل Ask"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ask_complete_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9939, 'settings_key', 'ask.features'),
        'The complete Ask experience: experience visibility, writing and voice extensions, registry declaration (migration 9939, contract 0.15.9939).');

-- Data reset plan (house pattern 0370): saved Ask chats and their shares are
-- KEEP like ask_threads/ask_messages (3240/11986 tables, declared here
-- because 9939 replays after every Ask table exists).
DO $$
DECLARE def text; anchor text := $q$'ask_threads', 'ask_messages',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('ask_saved_chats' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: ask anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'ask_threads', 'ask_messages', 'ask_saved_chats', 'ask_chat_shares',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.ask_saved_chats TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.ask_chat_shares TO pmis_reset_owner;
  END IF;
END $$;

-- The daily-cap counter on the current system_log shape (column `at`).
CREATE OR REPLACE FUNCTION public.ask_questions_today() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT count(*)::integer FROM public.system_log
          WHERE user_id = public.app_actor() AND message = 'ask_query'
            AND at >= date_trunc('day', now()));
END $$;
ALTER FUNCTION public.ask_questions_today() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_questions_today() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ask_questions_today() FROM sham_app;
GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_app;

-- Question and its engine answer are written in one transaction, so now()
-- would give both rows the same timestamp and scramble conversation order;
-- clock_timestamp() keeps insertion order (9939).
ALTER TABLE public.ask_messages ALTER COLUMN created_at SET DEFAULT clock_timestamp();
