-- 2070_dispatch_suggest: the dispatch suggestion (contract 0.15.827, work list N-098, stacked on the assignment rules of 1495).
-- Additive. Mirror: apps/api/prisma/migrations/2070_dispatch_suggest/migration.sql (kept byte-identical).
--
-- WHAT. The assignment rules (0622) pin a person the matrix already allows, chosen by region, task or register and level.
-- This adds the SUGGESTION half of the dispatch work item: who would be a good person for this level, ranked by
-- skill and load, read-only, no state change, no new holder. It never assigns: the rule pick of 0622 stays the only
-- automatic pin, and a level opened by hand still takes the person the holder picks.
--   1. A guarded setting `dispatch.skills` = {"user_skills": {user_id: [skill_code, ...]}}: the skills a person has,
--      using the skill codes of the capacity plan (0666) when that catalogue exists, free codes otherwise. Up to 200
--      people, up to 30 codes each, a code is 1..40 characters. System Admin only through admin_set_dispatch_skills
--      (reason, If-Match, audit dispatch_skills_update), same guard as the assignment rules themselves.
--   2. assign_suggest_task(p_task, p_kind) and assign_suggest_record(p_record, p_kind): the people eligible for that
--      level RIGHT NOW (wf_eligible / reg_eligible of 0014/0018, so region, matrix and grants already apply), each
--      with skill_match (the person lists the skill the task's effort row names in the capacity plan; null when no
--      skill is known for the item - records never carry one) and open_load (open balls pinned to the person:
--      task_instances not approved/na/skipped plus register_records not approved/voided). Ranked skill first, then
--      lightest load, then name; the first carries suggested = true. At most 5. The caller must be eligible for the
--      level or a System Admin: a suggestion never widens who may see a level.
-- No table, no permission or grant change beyond the two setting doors and the two read doors.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('dispatch.skills',
        '{"user_skills": {}}'::jsonb,
        'Dispatch suggestion (2070): {"user_skills": {user_id: [skill_code, ...]}}. Changed only through admin_set_dispatch_skills.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_dispatch_skills ON settings;
DROP TRIGGER IF EXISTS b_settings_dispatch_skills_update ON settings;
DROP TRIGGER IF EXISTS b_settings_dispatch_skills_delete ON settings;
CREATE TRIGGER b_settings_dispatch_skills BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'dispatch.skills') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dispatch_skills_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dispatch.skills' OR NEW.key = 'dispatch.skills') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dispatch_skills_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'dispatch.skills') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.dispatch_skills_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"user_skills": {}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'dispatch.skills';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR jsonb_typeof(v -> 'user_skills') <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.dispatch_skills_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.dispatch_skills_cfg(); actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL OR NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages dispatch skills.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'dispatch.skills';
  RETURN c || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('dispatch.skills'));
END $$;

-- Set the whole skills map at once. Keys: user_skills only. reason, If-Match, audit.
CREATE OR REPLACE FUNCTION public.admin_set_dispatch_skills(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cur jsonb; k text; errs jsonb := '[]'::jsonb; us jsonb; uid text; codes jsonb; c text; n int; sk text;
BEGIN
  IF actor IS NULL OR NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages dispatch skills.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'Give the reason for the change.'))));
  END IF;
  cur := to_jsonb(public.settings_etag('dispatch.skills'));
  IF p_version IS NULL THEN
    PERFORM public.wf_err('precondition_required', jsonb_build_object('detail', 'Send the version you last read in If-Match.'));
  END IF;
  IF p_version <> public.settings_etag('dispatch.skills') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The skills changed since you read them. Reload and try again.'));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'A JSON object.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('user_skills') THEN errs := errs || jsonb_build_object('path', '/' || k, 'code', 'unknown_key', 'message', 'Unknown key.'); END IF;
  END LOOP;
  us := coalesce(p_body -> 'user_skills', '{}'::jsonb);
  IF jsonb_typeof(us) <> 'object' THEN errs := errs || jsonb_build_object('path', '/user_skills', 'code', 'invalid', 'message', 'An object of user id to skill codes.'); END IF;
  IF jsonb_typeof(us) = 'object' THEN
    SELECT count(*) INTO n FROM jsonb_object_keys(us);
    IF n > 200 THEN errs := errs || jsonb_build_object('path', '/user_skills', 'code', 'too_many', 'message', 'At most 200 people.'); END IF;
    FOR uid, codes IN SELECT * FROM jsonb_each(us) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid::uuid AND NOT u.is_break_glass) THEN
        errs := errs || jsonb_build_object('path', '/user_skills/' || uid, 'code', 'unknown', 'message', 'Unknown user.');
      ELSIF jsonb_typeof(codes) <> 'array' OR jsonb_array_length(codes) > 30 THEN
        errs := errs || jsonb_build_object('path', '/user_skills/' || uid, 'code', 'invalid', 'message', 'A list of at most 30 skill codes.');
      ELSE
        FOR c IN SELECT * FROM jsonb_array_elements_text(codes) LOOP
          IF char_length(btrim(c)) < 1 OR char_length(c) > 40 THEN
            errs := errs || jsonb_build_object('path', '/user_skills/' || uid, 'code', 'invalid', 'message', 'A skill code is 1 to 40 characters.');
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.settings SET value = jsonb_build_object('user_skills', us), updated_at = now(), updated_by = actor WHERE key = 'dispatch.skills';
  PERFORM public.log_audit_write('dispatch_skills_update', 'setting', 'dispatch.skills', cur, us, p_reason, NULL, NULL);
  RETURN public.dispatch_skills_state();
END $$;

-- The skill a task needs, from the capacity plan efforts (0666) when that catalogue exists. NULL when unknown.
CREATE OR REPLACE FUNCTION public.dispatch_task_skill(p_task uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e ->> 'skill' FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.settings s ON s.key = 'capacity.plan' AND jsonb_typeof(s.value -> 'efforts') = 'array'
    CROSS JOIN LATERAL jsonb_array_elements(s.value -> 'efforts') e
   WHERE t.id = p_task AND e ->> 'task_code' = td.code
   ORDER BY e ->> 'task_code' LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.assign_suggest_task(p_task uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); sk text; cfg jsonb := public.dispatch_skills_cfg();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('entry', 'review', 'approve') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'entry, review or approve.'))));
  END IF;
  IF NOT public.app_user_is_system_admin(actor) AND NOT public.wf_is_eligible(p_task, p_kind, actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only someone eligible for this level sees its suggestions.'));
  END IF;
  sk := public.dispatch_task_skill(p_task);
  RETURN jsonb_build_object('task_skill', sk, 'candidates', coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', q.user_id, 'user_name', q.user_name, 'skill_match', q.skill_match, 'open_load', q.open_load, 'suggested', q.rn = 1) ORDER BY q.rn)
    FROM (
      SELECT e.user_id, u.display_name AS user_name,
             CASE WHEN sk IS NULL THEN NULL ELSE coalesce(cfg -> 'user_skills' -> e.user_id::text ? sk, false) END AS skill_match,
             ((SELECT count(*) FROM public.task_instances ti WHERE ti.ball_in_court_user_id = e.user_id AND ti.state NOT IN ('approved', 'na', 'skipped'))
            + (SELECT count(*) FROM public.register_records rr WHERE rr.ball_in_court_user_id = e.user_id AND rr.state NOT IN ('approved', 'voided'))) AS open_load,
             row_number() OVER (ORDER BY (CASE WHEN sk IS NULL THEN NULL ELSE coalesce(cfg -> 'user_skills' -> e.user_id::text ? sk, false) END) DESC NULLS LAST,
                                         ((SELECT count(*) FROM public.task_instances ti WHERE ti.ball_in_court_user_id = e.user_id AND ti.state NOT IN ('approved', 'na', 'skipped'))
                                        + (SELECT count(*) FROM public.register_records rr WHERE rr.ball_in_court_user_id = e.user_id AND rr.state NOT IN ('approved', 'voided'))) ASC,
                                         u.display_name ASC, e.user_id ASC) AS rn
      FROM public.wf_eligible(p_task, p_kind) e JOIN public.users u ON u.id = e.user_id
      ORDER BY 4 LIMIT 5) q), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.assign_suggest_record(p_record uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.dispatch_skills_cfg();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('entry', 'review', 'approve') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'entry, review or approve.'))));
  END IF;
  IF NOT public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_eligible(p_record, p_kind) e WHERE e.user_id = actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only someone eligible for this level sees its suggestions.'));
  END IF;
  RETURN jsonb_build_object('task_skill', NULL, 'candidates', coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', q.user_id, 'user_name', q.user_name, 'skill_match', NULL, 'open_load', q.open_load, 'suggested', q.rn = 1) ORDER BY q.rn)
    FROM (
      SELECT e.user_id, u.display_name AS user_name,
             ((SELECT count(*) FROM public.task_instances ti WHERE ti.ball_in_court_user_id = e.user_id AND ti.state NOT IN ('approved', 'na', 'skipped'))
            + (SELECT count(*) FROM public.register_records rr WHERE rr.ball_in_court_user_id = e.user_id AND rr.state NOT IN ('approved', 'voided'))) AS open_load,
             row_number() OVER (ORDER BY ((SELECT count(*) FROM public.task_instances ti WHERE ti.ball_in_court_user_id = e.user_id AND ti.state NOT IN ('approved', 'na', 'skipped'))
                                        + (SELECT count(*) FROM public.register_records rr WHERE rr.ball_in_court_user_id = e.user_id AND rr.state NOT IN ('approved', 'voided'))) ASC,
                                         u.display_name ASC, e.user_id ASC) AS rn
      FROM public.reg_eligible(p_record, p_kind) e JOIN public.users u ON u.id = e.user_id
      ORDER BY 3 LIMIT 5) q), '[]'::jsonb));
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.dispatch_skills_cfg() OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.dispatch_skills_state() OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.admin_set_dispatch_skills(jsonb,text,integer) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.dispatch_task_skill(uuid) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.assign_suggest_task(uuid,text) OWNER TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.assign_suggest_record(uuid,text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.dispatch_skills_cfg() FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.dispatch_skills_state() FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_set_dispatch_skills(jsonb,text,integer) FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.dispatch_task_skill(uuid) FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.assign_suggest_task(uuid,text) FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON FUNCTION public.assign_suggest_record(uuid,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dispatch_skills_cfg() TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dispatch_skills_state() TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_set_dispatch_skills(jsonb,text,integer) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dispatch_task_skill(uuid) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.assign_suggest_task(uuid,text) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.assign_suggest_record(uuid,text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.dispatch_skills_state(), public.admin_set_dispatch_skills(jsonb,text,integer),
      public.assign_suggest_task(uuid,text), public.assign_suggest_record(uuid,text) TO pmis_app;
    REVOKE ALL ON FUNCTION public.dispatch_skills_cfg(), public.dispatch_task_skill(uuid) FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      REVOKE ALL ON FUNCTION public.dispatch_skills_cfg(), public.dispatch_task_skill(uuid) FROM sham_app;
    END IF;
  END IF;
END $$;
