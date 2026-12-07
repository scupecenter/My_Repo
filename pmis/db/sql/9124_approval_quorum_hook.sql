-- 9124_approval_quorum_hook (GAP2-06)
-- Mirror: db/sql/9124_approval_quorum_hook.sql (kept byte-identical).
-- GAP2-06 approval quorum hook into the live approval path.
-- Today every approve level is decided by one person, or by all members of the
-- level (rule all_members). With Advanced operations > Approval quorum ON and an
-- active policy (area workflow_task, optionally for one task code and a value
-- range read from the task values) the level is decided by the policy instead:
-- it is satisfied at quorum_n approve votes from the policy's eligible people
-- and returned at reject_n reject votes. With the area OFF, or no policy
-- matching the task, nothing changes: the two levels run as before.
-- Patches wf_complete_hw and wf_reject in place by position splice (one hit each).
-- Votes go to approval_quorum_votes (subject_type workflow_task, round =
-- task_instances.level_round); votes are immutable and go with the task on reset.
-- No new table, no permission key, no new grant: the helper is internal.

CREATE OR REPLACE FUNCTION wf_quorum_policy(p_task uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  -- order independent: the tables come with 9120; before it nothing matches
  IF to_regclass('public.approval_quorum_policies') IS NULL OR to_regprocedure('public.advanced_ops_enabled(text)') IS NULL THEN
    RETURN NULL; END IF;
  IF NOT public.advanced_ops_enabled('approval_quorum') THEN RETURN NULL; END IF;
  SELECT p.id INTO pid
    FROM public.approval_quorum_policies p
    JOIN public.task_instances ti ON ti.id = p_task
    JOIN public.task_definitions d ON d.id = ti.task_def_id
   WHERE p.is_active AND p.area = 'workflow_task' AND p.branch_key = 'main'
     AND (p.register_key IS NULL OR p.register_key = d.code)
     AND (p.value_min IS NULL OR (p.value_field IS NOT NULL
          AND (ti.values ->> p.value_field) ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND (ti.values ->> p.value_field)::numeric >= p.value_min))
     AND (p.value_max IS NULL OR (p.value_field IS NOT NULL
          AND (ti.values ->> p.value_field) ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND (ti.values ->> p.value_field)::numeric <= p.value_max))
   ORDER BY (p.register_key IS NOT NULL) DESC, (p.value_min IS NOT NULL OR p.value_max IS NOT NULL) DESC, p.created_at, p.id
   LIMIT 1;
  RETURN pid;
END $$;

-- Records one vote of the signed-in actor on the task level; returns the counts.
CREATE OR REPLACE FUNCTION wf_quorum_cast(p_task uuid, p_round int, p_decision text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid := public.wf_quorum_policy(p_task); p public.approval_quorum_policies%ROWTYPE;
  actor uuid := public.app_actor(); a int; r int;
BEGIN
  IF pid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.approval_quorum_policies WHERE id = pid;
  IF NOT (actor = ANY (p.eligible_user_ids) OR public.app_user_is_system_admin(actor)) THEN
    PERFORM public.wf_err('not_eligible_holder'); END IF;
  IF coalesce((public.advanced_ops_cfg() -> 'approval_quorum' ->> 'require_reason')::boolean, true)
     AND char_length(btrim(coalesce(p_note, ''))) < 3 THEN
    PERFORM public.wf_err('note_required'); END IF;
  IF EXISTS (SELECT 1 FROM public.approval_quorum_votes v WHERE v.policy_id = p.id
             AND v.subject_type = 'workflow_task' AND v.subject_id = p_task::text AND v.round = p_round AND v.voter_id = actor) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'You have already voted on this level.')); END IF;
  INSERT INTO public.approval_quorum_votes (policy_id, subject_type, subject_id, round, voter_id, decision, note)
  VALUES (p.id, 'workflow_task', p_task::text, p_round, actor, p_decision, nullif(p_note, ''));
  SELECT count(*) FILTER (WHERE decision = 'approve'), count(*) FILTER (WHERE decision = 'reject') INTO a, r
    FROM public.approval_quorum_votes v WHERE v.policy_id = p.id AND v.subject_type = 'workflow_task'
     AND v.subject_id = p_task::text AND v.round = p_round;
  RETURN jsonb_build_object('policy_id', p.id, 'quorum_n', p.quorum_n, 'reject_n', p.reject_n, 'approvals', a, 'rejects', r,
    'met', a >= p.quorum_n, 'rejected', r >= p.reject_n);
END $$;

DO $$
DECLARE def text; pos int; a1 text; a2 text; a3 text; a4 text;
BEGIN
  -- wf_complete_hw: quorum vote before the all_members vote block
  def := pg_get_functiondef('public.wf_complete_hw(uuid,integer,text,text,boolean,uuid)'::regprocedure);
  IF position('wf_quorum_cast' IN def) = 0 THEN
    a1 := '  hw_batch uuid;';
    a2 := E'  -- all_members: record the vote; the level completes with the last vote\n';
    IF (length(def) - length(replace(def, a1, ''))) / length(a1) <> 1
       OR (length(def) - length(replace(def, a2, ''))) / length(a2) <> 1 THEN
      RAISE EXCEPTION '9124: wf_complete_hw anchors not found exactly once'; END IF;
    pos := position(a1 IN def);
    def := substr(def, 1, pos - 1) || E'  q_vote jsonb;   -- 9124: approval quorum\n' || substr(def, pos);
    pos := position(a2 IN def);
    def := substr(def, 1, pos - 1) ||
      E'  -- 9124 (GAP2-06): an active quorum policy decides the approve level\n'
      '  IF p_action = ''approve'' AND k = ''approve'' AND public.wf_quorum_policy(p_task) IS NOT NULL THEN\n'
      '    q_vote := public.wf_quorum_cast(p_task, t.level_round, ''approve'', p_note);\n'
      '    mode := ''quorum'';\n'
      '    IF NOT coalesce((q_vote ->> ''met'')::boolean, false) THEN\n'
      '      sid := public.wf_step(p_task, lvl, p_action, actor, p_note, t.state, t.state, false, false);\n'
      '      UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;\n'
      '      PERFORM public.wf_audit(''task_approve_quorum_vote'', p_task, before, public.wf_snap(p_task), p_note);\n'
      '      RETURN jsonb_build_object(''step_ids'', jsonb_build_array(sid), ''skipped_levels'', ''[]''::jsonb, ''unlocked_task_ids'', ''[]''::jsonb,\n'
      '        ''votes_missing'', (q_vote ->> ''quorum_n'')::int - (q_vote ->> ''approvals'')::int, ''quorum'', q_vote);\n'
      '    END IF;\n'
      '  END IF;\n\n' || substr(def, pos);
    EXECUTE def;
  END IF;

  -- wf_reject: reject votes until reject_n, then the task returns as today
  def := pg_get_functiondef('public.wf_reject(uuid,integer,text,jsonb)'::regprocedure);
  IF position('wf_quorum_cast' IN def) = 0 THEN
    a3 := '  r jsonb; cid uuid; h record;';
    a4 := E'  PERFORM public.wf_require_actor(p_task, k, actor);\n';
    IF (length(def) - length(replace(def, a3, ''))) / length(a3) <> 1
       OR (length(def) - length(replace(def, a4, ''))) / length(a4) <> 1 THEN
      RAISE EXCEPTION '9124: wf_reject anchors not found exactly once'; END IF;
    pos := position(a3 IN def);
    def := substr(def, 1, pos - 1) || E'  q_vote jsonb;   -- 9124: approval quorum\n' || substr(def, pos);
    pos := position(a4 IN def) + length(a4);
    def := substr(def, 1, pos - 1) ||
      E'  -- 9124 (GAP2-06): with a quorum policy the task returns when reject_n people reject\n'
      '  IF k = ''approve'' AND public.wf_quorum_policy(p_task) IS NOT NULL THEN\n'
      '    q_vote := public.wf_quorum_cast(p_task, t.level_round, ''reject'', p_note);\n'
      '    IF NOT coalesce((q_vote ->> ''rejected'')::boolean, false) THEN\n'
      '      sid := public.wf_step(p_task, lvl, ''reject'', actor, p_note, t.state, t.state, false, false);\n'
      '      UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;\n'
      '      PERFORM public.wf_audit(''task_reject_quorum_vote'', p_task, before, public.wf_snap(p_task), p_note);\n'
      '      RETURN jsonb_build_object(''step_ids'', jsonb_build_array(sid), ''skipped_levels'', ''[]''::jsonb, ''unlocked_task_ids'', ''[]''::jsonb,\n'
      '        ''rejects_missing'', (q_vote ->> ''reject_n'')::int - (q_vote ->> ''rejects'')::int, ''quorum'', q_vote);\n'
      '    END IF;\n'
      '  END IF;\n' || substr(def, pos);
    EXECUTE def;
  END IF;
END $$;

-- The settings door also serves the workflow_task policies, so the Settings page can list and edit them
-- (no new function, no new grant: advanced_ops_settings_json() already has its).
DO $$
DECLARE def text; a text; pos int;
BEGIN
  def := pg_get_functiondef('public.advanced_ops_settings_json()'::regprocedure);
  IF position('workflow_task' IN def) = 0 THEN
    a := '''can_edit'', (public.app_actor_is_admin(''settings'', ''edit'')';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION '9124: advanced_ops_settings_json anchor not found exactly once'; END IF;
    pos := position(a IN def);
    def := substr(def, 1, pos - 1) ||
      '''policies'', (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.created_at, p.id), ''[]''::jsonb)' ||
      ' FROM public.approval_quorum_policies p WHERE p.area = ''workflow_task''),' || E'\n    ' || substr(def, pos);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wf_quorum_policy(uuid)', 'wf_quorum_cast(uuid,integer,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
