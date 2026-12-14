-- 9940_settings_registry_ai_reader (contract 0.15.9940): the ONE Ask entry,
-- panel and shortcut, governed once by ask.features.experience.visibility,
-- plus the ai.reader key (9587) registered in the central registry (9639).
-- Mirror: db/sql/9940_settings_registry_ai_reader.sql (kept byte-identical).
--
-- Ahmed's visibility criterion, unified with the Ask experience already on
-- main (9939): there is exactly one Ask entry and one Ask panel. Wide
-- screens: a fixed header entry (position header_start|header_end) opening
-- the contextual Ask panel, never a floating button over tables, forms or
-- maps. Mobile, Connect and field: a restricted navigation entry (bottom
-- tab bar, or the menu drawer while no tab bar shows) opening the same
-- panel as a bottom sheet. visibility {show, position, size sm|md|lg,
-- shortcut ctrl+shift+k|ctrl+.|ctrl+/|alt+a|none, excluded_surfaces subset
-- of tables|forms|maps|connect|field|reports|settings|records|centres}
-- lives inside ask.features.experience beside the per-surface switches --
-- the single Ask settings set; ai.config.ask holds model tuning only and
-- refuses a visibility key (9937). Defaults: shown, header end, medium,
-- Ctrl+Shift+K, nothing excluded. No new table, permission key or grant.

SELECT set_config('app.region_ids', '*', true);

-- ask_features(): as 9939, with experience.visibility deep-merged over its
-- defaults so a stored setting from before 9940 reads the unified defaults.
CREATE OR REPLACE FUNCTION public.ask_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"multi_step": {"enabled": false, "max_steps": 5, "pause_after_steps": 0, "require_confirm_before_write": true}, "compare": {"enabled": false, "max_items": 4, "allow_export": true, "delta_threshold_pct": 0}, "report_from_chat": {"enabled": false, "formats": ["markdown"]}, "convert": {"enabled": false, "targets": ["task", "issue", "decision"], "duplicate_check": true, "default_due_days": 7}, "glossary": {"enabled": false, "version": 1, "custom_terms": []}, "save_share": {"enabled": false, "allow_share": false, "allow_external_share": false, "retention_days": 90, "share_expiry_days": 30, "max_shares_per_chat": 20}, "research": {"enabled": false, "max_subquestions": 5, "require_sources": true, "allow_external": false, "max_sources": 20}, "writing": {"enabled": false, "modes": ["draft", "rewrite", "summarize", "translate"], "max_chars": 20000}, "voice": {"enabled": false, "input": true, "output": true}}'::jsonb;
  e jsonb := '{"header": true, "command_palette": true, "contextual": true, "connect": true, "reports": true, "records": true, "tables": true, "centres": true, "mobile_entry": true, "quick_actions": true, "feedback": true}'::jsonb;
  vis jsonb := '{"show": true, "position": "header_end", "size": "md", "shortcut": "ctrl+shift+k", "excluded_surfaces": []}'::jsonb;
  exp jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'ask.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  exp := e || coalesce(v -> 'experience', '{}'::jsonb);
  exp := jsonb_set(exp, '{visibility}', vis || coalesce(v #> ARRAY['experience','visibility'], '{}'::jsonb));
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
    'experience', exp
  );
END $$;

-- admin_set_ask_features(): as 9939, with experience.visibility validated as
-- one object; a save without visibility keeps the stored one (older clients
-- saving only the surface switches never reset the entry settings).
CREATE OR REPLACE FUNCTION public.admin_set_ask_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; clean jsonb; before jsonb; exp jsonb;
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
                  WHERE x NOT IN ('header','command_palette','contextual','connect','reports','records','tables','centres','mobile_entry','quick_actions','feedback','visibility'))
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'experience') e
                  WHERE e.key <> 'visibility' AND jsonb_typeof(e.value) <> 'boolean')
       OR (p_value -> 'experience' ? 'visibility' AND (
            jsonb_typeof(p_value #> ARRAY['experience','visibility']) <> 'object'
            OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value #> ARRAY['experience','visibility']) x
                       WHERE x NOT IN ('show','position','size','shortcut','excluded_surfaces'))
            OR jsonb_typeof(p_value #> ARRAY['experience','visibility','show']) <> 'boolean'
            OR (p_value #>> ARRAY['experience','visibility','position']) NOT IN ('header_start','header_end')
            OR (p_value #>> ARRAY['experience','visibility','size']) NOT IN ('sm','md','lg')
            OR (p_value #>> ARRAY['experience','visibility','shortcut']) NOT IN ('ctrl+shift+k','ctrl+.','ctrl+/','alt+a','none')
            OR jsonb_typeof(p_value #> ARRAY['experience','visibility','excluded_surfaces']) <> 'array'
            OR jsonb_array_length(p_value #> ARRAY['experience','visibility','excluded_surfaces']) > 9
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value #> ARRAY['experience','visibility','excluded_surfaces']) e
                       WHERE jsonb_typeof(e.value) <> 'string'
                          OR (e.value #>> '{}') NOT IN ('tables','forms','maps','connect','field','reports','settings','records','centres')))) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'experience is {header, command_palette, contextual, connect, reports, records, tables, centres, mobile_entry, quick_actions, feedback} each a boolean (all on by default once Ask is on), plus visibility {show, position header_start|header_end, size sm|md|lg, shortcut ctrl+shift+k|ctrl+.|ctrl+/|alt+a|none, excluded_surfaces subset of tables|forms|maps|connect|field|reports|settings|records|centres} for the one Ask entry, panel and shortcut.'));
    END IF;
    exp := (cur -> 'experience') || (p_value -> 'experience');
    IF NOT (p_value -> 'experience' ? 'visibility') THEN
      exp := jsonb_set(exp, '{visibility}', cur #> ARRAY['experience','visibility']);
    END IF;
    clean := jsonb_set(clean, '{experience}', exp);
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ask.features';
  PERFORM public.log_audit_write('ask_features_update', 'setting', 'ask.features', before, clean, btrim(p_reason));
  RETURN public.ask_features_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ask_features()', 'admin_set_ask_features(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- The registry declaration follows the unified settings set (9939 row).
UPDATE public.settings_registry
   SET description = 'Ask (3210/9939/9940): the single Ask settings set — switch, tier, caps, citations, answer language, extensions (multi-step, compare, report, convert, glossary, save/share, research, writing, voice; each off by default), experience visibility per surface (all on by default once Ask is on) and experience.visibility {show, position, size, shortcut, excluded_surfaces} governing the one Ask entry, panel and shortcut. Off by default; changed only through admin_set_ask_features with a reason and If-Match, audited ask_features_update.',
       updated_at = now()
 WHERE key = 'ask.features';

SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.reader', 'ai', 'object', '{"max_records": 20}'::jsonb, 'admin_set_ai_reader', '/settings/ai', 'AI reader (migration 9587): the per-call record cap of the multi-record path.',
   'settings registry ai reader (9940): key seeded by 9587, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["max_records"]}'::jsonb, '{"control":"json","section":"ai","label_en":"AI reader record cap","label_ar":"حد سجلات قارئ الذكاء الاصطناعي","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/ai/records/list","en":"AI multi-record list","ar":"قائمة السجلات المتعددة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
