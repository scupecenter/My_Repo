-- 0836_claim_pool (contract 0.15.836): the claim pool of My Work (work list N-097). Mirror: apps/api/prisma/migrations/0836_claim_pool/migration.sql (kept byte-identical).
--
-- A task whose type is flagged can be picked out of a pool: the Workflow > Workflow editor task form gains "claim pool"
-- (task_definitions.claim_pool, default false; set through the same task update door, audited `workflow_task_update`), and
-- My Work gains the `pool` bucket (`GET /me/tasks?bucket=pool`): the open tasks at an unclaimed level whose type allows the
-- pool and whose holder list includes the caller (the same eligibility as wf_claim, any_one levels only, region scope).
-- Claiming itself is unchanged (POST /tasks/{id}/claim, wf_claim): the pool only surfaces what may be claimed.
-- Additive: one column, two replaced functions (wf_task_definitions_json and admin_wf_task_update carry claim_pool). No grant, role or permission change.
ALTER TABLE task_definitions ADD COLUMN IF NOT EXISTS claim_pool boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION wf_task_definitions_json(p_version integer, p_include_inactive boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_version IS NULL THEN w := public.active_workflow_id(); ELSE SELECT id INTO w FROM public.workflow_definitions WHERE version = p_version; END IF;
  IF w IS NULL THEN RETURN NULL; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', td.id, 'code', td.code, 'name_en', td.name_en, 'name_ar', td.name_ar, 'stage_code', st.code, 'sort_order', td.sort_order,
      'predecessors', coalesce((SELECT jsonb_agg(pd.code ORDER BY pd.code) FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                 WHERE tp.task_def_id = td.id), '[]'::jsonb),
      'has_documents', td.has_documents, 'is_milestone_task', td.is_milestone_task, 'counts_toward_milestone', td.counts_toward_milestone, 'claim_pool', td.claim_pool,
      'approval_levels', td.approval_levels, 'condition_rule', td.condition_rule, 'default_external_party', td.default_external_party::text,
      'is_active', td.is_active, 'version', td.version) ORDER BY st.seq, td.sort_order, td.code)
    FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE td.workflow_id = w AND (p_include_inactive OR td.is_active)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION admin_wf_task_update(p_version integer, p_etag integer, p_task text, p_patch jsonb, p_reason text, p_confirm text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE; st public.stage_definitions%ROWTYPE; before_ jsonb; nm_en text; nm_ar text; ct boolean; act boolean; cp boolean; sid uuid;
  dep text;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  before_ := jsonb_build_object('name_en', t.name_en, 'name_ar', t.name_ar, 'counts_toward_milestone', t.counts_toward_milestone, 'is_active', t.is_active, 'claim_pool', t.claim_pool, 'stage_id', t.stage_id);
  nm_en := CASE WHEN p_patch ? 'name_en' THEN btrim(p_patch ->> 'name_en') ELSE t.name_en END;
  nm_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(coalesce(p_patch ->> 'name_ar', '')), '') ELSE t.name_ar END;
  ct := CASE WHEN p_patch ? 'counts_toward_milestone' THEN (p_patch ->> 'counts_toward_milestone')::boolean ELSE t.counts_toward_milestone END;
  cp := CASE WHEN p_patch ? 'claim_pool' THEN (p_patch ->> 'claim_pool')::boolean ELSE t.claim_pool END;
  act := CASE WHEN p_patch ? 'is_active' THEN (p_patch ->> 'is_active')::boolean ELSE t.is_active END;
  sid := t.stage_id;
  IF char_length(coalesce(nm_en, '')) NOT BETWEEN 1 AND 200 THEN PERFORM public.wfe_err1('/name_en', 'required', 'The English name is required (up to 200 characters).'); END IF;
  IF nm_ar IS NOT NULL AND char_length(nm_ar) > 200 THEN PERFORM public.wfe_err1('/name_ar', 'too_long', 'Up to 200 characters.'); END IF;
  IF p_patch ? 'stage_code' THEN
    SELECT * INTO st FROM public.stage_definitions WHERE workflow_id = w.id AND code = p_patch ->> 'stage_code';
    IF NOT FOUND THEN PERFORM public.wfe_err1('/stage_code', 'unknown', 'This milestone does not exist in the version.'); END IF;
    IF st.id <> t.stage_id THEN
      IF w.status = 'published' THEN PERFORM public.wfe_err1('/stage_code', 'structural', 'Moving a task to another milestone is a structural change: do it in a draft version.'); END IF;
      PERFORM public.wfe_freeze_guard();
      sid := st.id;
    END IF;
  END IF;
  IF ct IS DISTINCT FROM t.counts_toward_milestone AND ct AND w.status = 'published' THEN PERFORM public.wfe_need_master_confirm(p_confirm); END IF;
  IF NOT act AND t.is_active THEN
    SELECT string_agg(x.code, ', ' ORDER BY x.code) INTO dep FROM public.task_predecessors tp JOIN public.task_definitions x ON x.id = tp.task_def_id
     WHERE tp.predecessor_id = t.id AND x.is_active;
    IF dep IS NOT NULL THEN PERFORM public.wfe_err1('/is_active', 'has_dependents', 'Active tasks still wait for this task: ' || dep || '. Change their predecessors first.'); END IF;
    IF t.is_milestone_task AND w.status = 'published' THEN PERFORM public.wfe_err1('/is_active', 'milestone_task', 'A milestone task cannot be deactivated on a published version.'); END IF;
  END IF;
  IF (nm_en, nm_ar, ct, act, cp, sid) IS NOT DISTINCT FROM (t.name_en, t.name_ar, t.counts_toward_milestone, t.is_active, t.claim_pool, t.stage_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  UPDATE public.task_definitions SET name_en = nm_en, name_ar = nm_ar, counts_toward_milestone = ct, is_active = act, claim_pool = cp, stage_id = sid,
         sort_order = CASE WHEN sid <> t.stage_id THEN coalesce((SELECT max(sort_order) FROM public.task_definitions WHERE stage_id = sid), 0) + 10 ELSE sort_order END,
         reason = btrim(p_reason), changed_by = public.app_actor()
   WHERE id = t.id;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_task_update', 'task_definition', p_task, before_,
    jsonb_build_object('version', w.version, 'status', w.status, 'name_en', nm_en, 'name_ar', nm_ar, 'counts_toward_milestone', ct, 'is_active', act, 'claim_pool', cp, 'stage_id', sid), p_reason);
  RETURN public.wfe_version_json(w.id);
END $$;
