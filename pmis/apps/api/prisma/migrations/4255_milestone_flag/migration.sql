-- 4255_milestone_flag (FT-12, contract 0.15.4255): a user-defined milestone flag on a task instance and on a register record.
--
-- A milestone here is a key date the user marks (for example "permit granted" or "client acceptance walkthrough"); it is NOT one of the
-- computed site-workflow milestones MS1–MS10, NOT the workflow milestone task (task_definitions.is_milestone_task), and NOT the milestone
-- weight of open PR #2100 (D53b), which this does not touch. The flag is light display state, like a checklist tick or a comment reaction:
-- it does not bump the If-Match version, it changes no progress, gate or approval rule, and no workflow or register trigger reads it.
-- The rollup (GET /milestones) reads it. Setting it is audited (task_milestone_set / record_milestone_set).
-- Additive. SAFE TO REPEAT.

ALTER TABLE public.task_instances ADD COLUMN IF NOT EXISTS is_milestone boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.task_instances.is_milestone IS 'FT-12: a user-defined milestone on this task instance — a key date the user marks. Not the workflow milestone task (task_definitions.is_milestone_task) and not one of the computed site-workflow milestones MS1–MS10.';
ALTER TABLE public.register_records ADD COLUMN IF NOT EXISTS is_milestone boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.register_records.is_milestone IS 'FT-12: a user-defined milestone on the logical record; set on every version of the entity so it survives a new version.';
CREATE INDEX IF NOT EXISTS task_instances_milestone_idx ON public.task_instances (is_milestone) WHERE is_milestone;
CREATE INDEX IF NOT EXISTS register_records_milestone_idx ON public.register_records (is_milestone) WHERE is_milestone AND is_current;

-- The task of a flag, checked for the caller: unknown or out of the read scope is not_found; a write also needs the sites edit right in its
-- region (the task_checklist_task pattern of migration 0887).
CREATE OR REPLACE FUNCTION public.task_milestone_can_edit(p_task uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN false; END IF;
  regs := public.wf_actor_regions('sites', 'edit');
  RETURN regs IS NULL OR t.region_id = ANY (regs);
END $$;

CREATE OR REPLACE FUNCTION public.task_set_milestone(p_task uuid, p_flag boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; regs int[]; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'edit');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF t.is_milestone IS NOT DISTINCT FROM p_flag THEN RETURN; END IF;
  before := jsonb_build_object('is_milestone', t.is_milestone);
  UPDATE public.task_instances SET is_milestone = p_flag WHERE id = p_task;
  PERFORM public.log_audit_write('task_milestone_set', 'task', p_task::text, before, jsonb_build_object('is_milestone', p_flag), NULL);
END $$;

-- The record of a flag, checked for the caller: the edit right on the register's module in the record's region (a global record, with no
-- region, needs the edit right in any region). The API checks the read scope first (404 outside it); this door answers action_forbidden
-- to a reader without the edit right.
CREATE OR REPLACE FUNCTION public.record_milestone_can_edit(p_record uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; mod text; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN RETURN false; END IF;
  mod := public.reg_module(r.register_key);
  regs := public.wf_actor_regions(mod, 'edit');
  IF regs IS NULL THEN RETURN true; END IF;
  IF r.region_id IS NULL THEN RETURN cardinality(regs) > 0; END IF;
  RETURN r.region_id = ANY (regs);
END $$;

CREATE OR REPLACE FUNCTION public.record_set_milestone(p_record uuid, p_flag boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.record_milestone_can_edit(p_record) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  -- The flag is a property of the logical record: every version adopts it, so it survives a new version. Nothing changes when all do already.
  IF r.is_milestone IS NOT DISTINCT FROM p_flag
     AND NOT EXISTS (SELECT 1 FROM public.register_records WHERE entity_id = r.entity_id AND is_milestone IS DISTINCT FROM p_flag) THEN RETURN; END IF;
  before := jsonb_build_object('is_milestone', r.is_milestone);
  UPDATE public.register_records SET is_milestone = p_flag WHERE entity_id = r.entity_id;
  PERFORM public.reg_audit('record_milestone_set', p_record, before, jsonb_build_object('is_milestone', p_flag), NULL);
END $$;

-- A new version of a flagged record keeps the flag: reg_new_version (018) copies the row, and without this the flag would be lost the
-- moment the new version becomes current. The rest of the function is unchanged from 018_registers_core.sql; CREATE OR REPLACE keeps
-- its owner and grants.
CREATE OR REPLACE FUNCTION reg_new_version(p_record uuid, p_version int) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; rid uuid; d public.register_definitions%ROWTYPE; cnt int; derived text[];
BEGIN
  r := public.reg_lock(p_record, p_version);
  SELECT * INTO d FROM public.register_definitions WHERE register_key = r.register_key AND is_active AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register is not available.')); END IF;
  IF r.state <> 'approved' OR NOT r.is_current THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A new version is made from the approved version that is in force.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_records o WHERE o.entity_id = r.entity_id AND o.state IN ('entry', 'in_review', 'in_approval')) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'An open version of this record exists already.'));
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'edit');
  IF NOT (EXISTS (SELECT 1 FROM public.reg_entry_holders(r.register_key, r.region_id) h WHERE h.user_id = actor)
          OR (public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(r.register_key, r.region_id)))) THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'You are not an entry holder of the ' || d.name_en || ' row of the Matrix.'));
  END IF;
  SELECT coalesce(array_agg(f.code), ARRAY[]::text[]) INTO derived FROM public.register_fields f WHERE f.register_key = r.register_key AND f.derived;
  SELECT count(*) INTO cnt FROM public.reg_entry_holders(r.register_key, r.region_id);
  INSERT INTO public.register_records (entity_id, version_no, supersedes_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, external_party_id,
    ball_in_court_user_id, created_by, level_opened_at, is_milestone)
  VALUES (r.entity_id, (SELECT max(o.version_no) + 1 FROM public.register_records o WHERE o.entity_id = r.entity_id), r.id, r.register_key, r.record_type, r.site_id, r.region_id, r.is_global,
    d.approval_levels, r.data - derived, r.custom, r.external_party_id, CASE WHEN cnt > 1 THEN actor END, actor, now(), r.is_milestone)
  RETURNING id INTO rid;
  PERFORM public.reg_step(rid, 1, 'new_version', actor, NULL, NULL, 'entry', false, false);
  PERFORM public.reg_audit('register_record_new_version', rid, public.reg_snap(p_record), public.reg_snap(rid), NULL);
  RETURN rid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['task_milestone_can_edit(uuid)', 'task_set_milestone(uuid,boolean)', 'record_milestone_can_edit(uuid)', 'record_set_milestone(uuid,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_milestone_can_edit(uuid), public.task_set_milestone(uuid, boolean),
      public.record_milestone_can_edit(uuid), public.record_set_milestone(uuid, boolean) TO pmis_app;
  END IF;
END $$;
