-- 12114_ask_initiation_assistant: project-initiation assistant settings inside
-- the one ask.features set (3210/9939), off by default. Mirror:
-- db/sql/12114_ask_initiation_assistant.sql (byte-identical). Extends the two
-- existing doors only (ask_features / admin_set_ask_features): initiation
-- {enabled, topics_enabled (the twelve initiation topics), require_evidence,
-- require_diff_preview, separate_copied_inferred, review_required,
-- approver_roles, reviewer_roles, idempotency_required,
-- undo_before_approval, audit_enabled, max_proposals}; also lets the
-- experience.visibility object the Ask settings screen already saves pass
-- the door. No new table, settings key, permission key or grant; reason +
-- If-Match + audit stay with admin_set_ask_features.
-- RESET: configuration (KEEP).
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
    'experience', e || coalesce(v -> 'experience', '{}'::jsonb),
    'initiation', '{"enabled": false, "topics_enabled": [], "require_evidence": true, "require_diff_preview": true, "separate_copied_inferred": true, "review_required": true, "approver_roles": ["pmo"], "reviewer_roles": ["pmo"], "idempotency_required": true, "undo_before_approval": true, "audit_enabled": true, "max_proposals": 50}'::jsonb
      || coalesce(v -> 'initiation', '{}'::jsonb)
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
                  WHERE x NOT IN ('header','command_palette','contextual','connect','reports','records','tables','centres','mobile_entry','quick_actions','feedback','visibility'))
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'experience') e
                  WHERE e.key <> 'visibility' AND jsonb_typeof(e.value) <> 'boolean')
       OR (p_value -> 'experience' ? 'visibility'
           AND jsonb_typeof(p_value #> ARRAY['experience','visibility']) <> 'object') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'experience is {header, command_palette, contextual, connect, reports, records, tables, centres, mobile_entry, quick_actions, feedback} booleans plus the visibility object (all on by default once Ask is on).'));
    END IF;
    clean := jsonb_set(clean, '{experience}', (cur -> 'experience') || (p_value -> 'experience'));
  END IF;
  IF p_value ? 'initiation' THEN
    IF jsonb_typeof(p_value -> 'initiation') <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value -> 'initiation') x
                  WHERE x NOT IN ('enabled','topics_enabled','require_evidence','require_diff_preview','separate_copied_inferred','review_required','approver_roles','reviewer_roles','idempotency_required','undo_before_approval','audit_enabled','max_proposals'))
       OR (p_value -> 'initiation' ? 'enabled' AND jsonb_typeof(p_value #> ARRAY['initiation','enabled']) <> 'boolean')
       OR (p_value -> 'initiation' ? 'topics_enabled' AND jsonb_typeof(p_value #> ARRAY['initiation','topics_enabled']) <> 'array')
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
                  WHERE e.key IN ('require_evidence','require_diff_preview','separate_copied_inferred','review_required','idempotency_required','undo_before_approval','audit_enabled')
                    AND jsonb_typeof(e.value) <> 'boolean')
       OR EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
                  WHERE e.key IN ('approver_roles','reviewer_roles')
                    AND (jsonb_typeof(e.value) <> 'array' OR jsonb_array_length(e.value) NOT BETWEEN 1 AND 20
                         OR EXISTS (SELECT 1 FROM jsonb_array_elements(e.value) r WHERE jsonb_typeof(r) <> 'string')))
       OR (p_value -> 'initiation' ? 'max_proposals'
           AND coalesce((p_value #>> ARRAY['initiation','max_proposals'])::integer, 0) NOT BETWEEN 1 AND 500)
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p_value #> ARRAY['initiation','topics_enabled'], '[]'::jsonb)) t
                  WHERE t NOT IN ('business_case','document','plan','task','milestone','workflow','wbs','sequence','risk','resource','quality','communications','finance','contracts','stakeholder','steering_committee')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'initiation is the project-initiation assistant settings inside ask.features (off by default; topics are the initiation topics).'));
    END IF;
    clean := jsonb_set(clean, '{initiation}', (cur -> 'initiation') || (p_value -> 'initiation'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ask.features';
  PERFORM public.log_audit_write('ask_features_update', 'setting', 'ask.features', before, clean, btrim(p_reason));
  RETURN public.ask_features_state();
END $$;


DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['ask_features()', 'admin_set_ask_features(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
