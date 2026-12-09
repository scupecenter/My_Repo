-- 9567_status_leader_questions (features review 2026-11-14, item C5): recurring leader questions on the
-- weekly status update. The questions are the critical list StatusUpdateQuestion (Settings > Registers > Lists,
-- exactly like the teams of 1501), so a new question needs no deploy; a deactivated question keeps the answers
-- already saved. Each update carries the answers it was given (status_updates.answers, a list of {code, answer});
-- answering is optional and an empty list is today's behaviour. The answers travel with the row: reads, edits
-- and the audit lines show them. No new table, no permission change; the writes stay behind the same doors.
--   1. StatusUpdateQuestion seeds three questions; the list is critical (no free text) but its codes are not
--      fixed: no logic branches on a particular question.
--   2. status_updates gains answers jsonb NOT NULL DEFAULT '[]'.
--   3. x_status_post gains p_answers jsonb DEFAULT '[]' and x_status_edit gains p_answers jsonb DEFAULT NULL
--      (NULL keeps the saved answers). Both validate through x_status_answers_check: every code is an active
--      question of the list (list_pick resolves a deactivated one, so only an active code may be written),
--      the answer is 1..2000 characters, each question once, at most 20 answers.
-- Mirror: db/sql/9567_status_leader_questions.sql (kept byte-identical).

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('StatusUpdateQuestion', 'Status update question', 'سؤال تحديث الحالة', true, 'confirmed', false, 'The optional leader questions of the weekly status update. The answers are saved with the update; a deactivated question keeps its saved answers readable.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.cat, v.code, v.en, v.ar, v.ord * 10
FROM (VALUES
  ('StatusUpdateQuestion', 'next_priority',  'Top priority next week', 'أولوية الأسبوع القادم',  1),
  ('StatusUpdateQuestion', 'blockers',       'Expected blockers',      'العوائق المتوقعة',       2),
  ('StatusUpdateQuestion', 'support_needed', 'Support needed',         'الدعم المطلوب',          3)
) AS v(cat, code, en, ar, ord)
ON CONFLICT (catalogue_code, code) DO NOTHING;

ALTER TABLE public.status_updates ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION x_status_answers_check(p_answers jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; out jsonb := '[]'::jsonb; item jsonb; v_code text; v_answer text; n int := 0; seen text[] := '{}';
BEGIN
  IF p_answers IS NULL THEN RETURN '[]'::jsonb; END IF;
  IF jsonb_typeof(p_answers) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'invalid', 'message', 'answers is a list of {code, answer}.'))));
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_answers) LOOP
    n := n + 1;
    IF jsonb_typeof(item) <> 'object' OR jsonb_typeof(item -> 'code') IS DISTINCT FROM 'string' OR jsonb_typeof(item -> 'answer') IS DISTINCT FROM 'string' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'invalid', 'message', 'Each answer is {code, answer}.')); CONTINUE;
    END IF;
    v_code := public.reg_list_value('StatusUpdateQuestion', item ->> 'code');
    -- list_pick also resolves a deactivated value, so only an active question of the list may be written
    IF v_code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'StatusUpdateQuestion' AND lv.code = v_code AND lv.is_active) THEN v_code := NULL; END IF;
    IF v_code IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'not_in_list', 'message', 'Not a question of the Status update questions list.')); CONTINUE; END IF;
    v_answer := btrim(item ->> 'answer');
    IF length(v_answer) < 1 OR length(v_answer) > 2000 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'invalid', 'message', 'An answer is 1 to 2000 characters.')); CONTINUE; END IF;
    IF v_code = ANY (seen) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'duplicate', 'message', 'Each question is answered once.')); CONTINUE; END IF;
    seen := seen || v_code;
    out := out || jsonb_build_array(jsonb_build_object('code', v_code, 'answer', v_answer));
  END LOOP;
  IF n > 20 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/answers', 'code', 'too_long', 'message', 'At most 20 answers.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN out;
END $$;

DROP FUNCTION public.x_status_post(text, int, text, text, text);
CREATE OR REPLACE FUNCTION x_status_post(p_scope text, p_region int, p_team text, p_health text, p_summary text, p_answers jsonb DEFAULT '[]'::jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); lead int[]; seen int[]; sid uuid; errs jsonb := '[]'::jsonb; v_team text; v_answers jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope = 'region' AND p_region IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/region_id', 'code', 'required', 'message', 'A region update needs region_id.')); END IF;
  IF p_scope = 'region' AND p_team IS NOT NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid', 'message', 'A region update has no team.')); END IF;
  IF p_scope = 'team' AND p_team IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'required', 'message', 'A team update needs team.')); END IF;
  -- 1501 (audit B7): the team is a code of the StatusUpdateTeam list (Settings > Registers > Lists), resolved like a register list field
  IF p_scope = 'team' AND p_team IS NOT NULL THEN
    v_team := public.reg_list_value('StatusUpdateTeam', p_team);
    -- list_pick also resolves a deactivated value, so only an active team of the list may be written for
    IF v_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'StatusUpdateTeam' AND lv.code = v_team AND lv.is_active) THEN v_team := NULL; END IF;
    IF v_team IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'not_in_list', 'message', 'Not a team of the Status update teams list.')); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  v_answers := public.x_status_answers_check(p_answers);
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  seen := public.wf_actor_regions('sites', 'view');
  IF (lead IS NOT NULL AND (cardinality(lead) = 0 OR p_region IS NULL OR NOT (p_region = ANY (lead))))
     OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (p_region IS NOT NULL AND NOT (p_region = ANY (seen))) OR (p_region IS NULL))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, writes its status update.'));
  END IF;
  INSERT INTO public.status_updates (scope, region_id, team, week_start, health, summary, answers, author_id)
  VALUES (p_scope, p_region, v_team, public.cal_today() - extract(dow FROM public.cal_today())::int, p_health, btrim(p_summary), v_answers, actor) RETURNING id INTO sid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, after, actor_id)
  VALUES ('status_update_post', 'status_update', sid::text, p_region, jsonb_build_object('scope', p_scope, 'team', v_team, 'health', p_health, 'summary', btrim(p_summary), 'answers', v_answers), actor);
  RETURN sid;
END $$;

DROP FUNCTION public.x_status_edit(uuid, int, text, text);
CREATE OR REPLACE FUNCTION x_status_edit(p_id uuid, p_version int, p_health text, p_summary text, p_answers jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); u public.status_updates%ROWTYPE; seen int[]; lead int[]; b jsonb; v_answers jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.status_updates WHERE id = p_id FOR UPDATE;
  seen := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (seen IS NOT NULL AND (cardinality(seen) = 0 OR (u.region_id IS NOT NULL AND NOT (u.region_id = ANY (seen))))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The status update does not exist or is not visible to you.'));
  END IF;
  IF u.author_id <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author edits a status update.')); END IF;
  lead := public.wf_actor_regions('overrides.reassign', 'administer');
  IF lead IS NOT NULL AND (cardinality(lead) = 0 OR u.region_id IS NULL OR NOT (u.region_id = ANY (lead))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) of this region, or a System Admin, edits its status update.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> u.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The status update changed since you read it.')); END IF;
  IF public.cal_today() > u.week_start + 6 THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The week of this update has ended; it can no longer be edited.')); END IF;
  -- 9567 (C5): NULL keeps the saved answers; a sent list replaces them (validated like on the post)
  v_answers := CASE WHEN p_answers IS NULL THEN u.answers ELSE public.x_status_answers_check(p_answers) END;
  b := jsonb_build_object('health', u.health, 'summary', u.summary, 'answers', u.answers);
  UPDATE public.status_updates SET health = coalesce(p_health, health), summary = coalesce(btrim(p_summary), summary), answers = v_answers, version = version + 1, updated_at = now() WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, before, after, actor_id)
  VALUES ('status_update_edit', 'status_update', p_id::text, u.region_id, b,
          (SELECT jsonb_build_object('health', s.health, 'summary', s.summary, 'answers', s.answers) FROM public.status_updates s WHERE s.id = p_id), actor);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'x_status_answers_check(jsonb)', 'x_status_post(text,int,text,text,text,jsonb)', 'x_status_edit(uuid,int,text,text,jsonb)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['x_status_post(text,int,text,text,text,jsonb)', 'x_status_edit(uuid,int,text,text,jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['x_status_post(text,int,text,text,text,jsonb)', 'x_status_edit(uuid,int,text,text,jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
