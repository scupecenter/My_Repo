-- 9539_wf10_admin_override_kinds: WF-10 and WF-09 (ADR 0004 item 10). Contract 0.15.9539.
-- Mirror: db/sql/9539_wf10_admin_override_kinds.sql (kept byte-identical to prisma/migrations/9539_wf10_admin_override_kinds/migration.sql).
--
-- WHY. Migration 0088 built one override kind (edit_date); the other seven kinds of the contract answered 422 not_supported. ADR 0004 item 10 defines them:
-- unlock, skip, mark_na, accept_without_document, accept_without_workflow, reopen, reassign. Each needs a System Admin (never a delegate), a step-up and a reason,
-- writes a history step and an audit row with the before and after values, sets the task flag admin_override (the "Admin override" badge; the KPIs read it and
-- count it in override_flagged_count, WF-09) and can be reverted while the task has not moved on.
--
-- WHAT EACH KIND DOES (task_override_state_create):
--   unlock                    locked -> open (a predecessor or a closed gate no longer holds it).
--   skip                      locked, open, entry, in_review or in_approval -> skipped; the successors whose other predecessors are done open.
--   mark_na                   the same states -> N/A with the reason; the successors open.
--   accept_without_document   open ... in_approval with a mandatory document missing -> approved as it is (the incomplete flag lists missing_documents).
--   accept_without_workflow   open ... in_approval -> approved without the levels that are left (approved as it is, the gaps recorded).
--   reopen                    approved -> entry (level 1), the values kept, the successors stay open; every approved milestone that depends on the task shows
--                             "awaiting confirmation" (task_instances.awaiting_confirmation_of) until the task is approved again, or N/A, or skipped (WF-10).
--   reassign                  pins the task at its current level to another user who is eligible for that level (not for an all-members level).
-- Revert (admin_override_revert, the same door): applies the stored before-image while the task still holds what the override set, else 409 override_not_revertible.
--
-- Every new function: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, owner pmis_definer, PUBLIC revoked; task_override_state_create is the only door
-- (sham_app). No new table.

ALTER TABLE task_instances
  ADD COLUMN awaiting_confirmation_of uuid,
  ADD COLUMN awaiting_confirmation_at timestamptz,
  ADD CONSTRAINT task_instances_awaiting_check CHECK ((awaiting_confirmation_of IS NULL) = (awaiting_confirmation_at IS NULL));
CREATE INDEX task_instances_awaiting_idx ON task_instances (awaiting_confirmation_of) WHERE awaiting_confirmation_of IS NOT NULL;
COMMENT ON COLUMN task_instances.awaiting_confirmation_of IS '9539: this approved milestone depends on the task (id) that an admin reopened; it shows "awaiting confirmation" until that task is approved again (WF-10).';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT (awaiting_confirmation_of, awaiting_confirmation_at), UPDATE (awaiting_confirmation_of, awaiting_confirmation_at) ON task_instances FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT (awaiting_confirmation_of, awaiting_confirmation_at), UPDATE (awaiting_confirmation_of, awaiting_confirmation_at) ON task_instances FROM pmis_app;
  END IF;
END $$;

-- The mark goes when the reopened task is closed again (approved, N/A or skipped).
CREATE OR REPLACE FUNCTION awc_clear() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.task_instances SET awaiting_confirmation_of = NULL, awaiting_confirmation_at = NULL, updated_at = now() WHERE awaiting_confirmation_of = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER z_awc_clear AFTER UPDATE OF state ON task_instances FOR EACH ROW
  WHEN (NEW.state IN ('approved', 'na', 'skipped') AND OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION awc_clear();

-- What the task holds now, to compare with the after-image of a state override.
CREATE OR REPLACE FUNCTION ao_state_kind_current(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.admin_overrides%ROWTYPE; t public.task_instances%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.admin_overrides WHERE id = p_id;
  IF NOT FOUND OR o.reverted_at IS NOT NULL THEN RETURN false; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = o.task_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF o.kind = 'unlock' THEN RETURN t.state = 'open' AND t.actual_start IS NULL; END IF;
  IF o.kind = 'skip' THEN RETURN t.state = 'skipped'; END IF;
  IF o.kind = 'mark_na' THEN RETURN t.state = 'na' AND t.is_na AND NOT t.master_na AND NOT t.no_microwave_na AND NOT t.historical_no_source; END IF;
  IF o.kind IN ('accept_without_document', 'accept_without_workflow') THEN RETURN t.state = 'approved' AND t.admin_approved_as_is; END IF;
  IF o.kind = 'reopen' THEN
    RETURN t.state = 'entry' AND t.current_level = 1 AND t.approved_date IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.workflow_steps w WHERE w.task_id = o.task_id AND w.created_at > o.created_at AND w.action IN ('submit', 'approve', 'reject', 'auto_skip'));
  END IF;
  IF o.kind = 'reassign' THEN RETURN t.state IN ('open', 'entry', 'in_review', 'in_approval') AND t.ball_in_court_user_id IS NOT DISTINCT FROM nullif(o.after ->> 'ball_in_court_user_id', '')::uuid; END IF;
  RETURN false;
END $$;

-- The admin override of a task by state (internal checks first, then the step-up, then the change). p_user is for reassign only.
CREATE OR REPLACE FUNCTION task_override_state_create(p_task uuid, p_version integer, p_kind text, p_reason text, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid; t public.task_instances%ROWTYPE; rs text; oid uuid; before_snap jsonb; bef jsonb; aft jsonb := '{}'::jsonb; unlocked uuid[] := ARRAY[]::uuid[];
  marked uuid[] := ARRAY[]::uuid[]; miss text[]; k text; slots jsonb; files jsonb; step text := 'admin_override'; res jsonb;
BEGIN
  actor := public.ao_require_admin();
  t := public.wf_lock_task(p_task, p_version);
  IF p_kind IS NULL OR p_kind NOT IN ('unlock', 'skip', 'mark_na', 'accept_without_document', 'accept_without_workflow', 'reopen', 'reassign') THEN
    PERFORM public.ao_fail('/kind', 'not_supported', 'The kind is unlock, skip, mark_na, accept_without_document, accept_without_workflow, reopen, reassign or edit_date.');
  END IF;
  rs := public.ao_reason(p_reason);
  IF p_kind <> 'reassign' AND p_user IS NOT NULL THEN PERFORM public.ao_fail('/reassign_to_user_id', 'not_allowed', 'reassign_to_user_id is only for the kind reassign.'); END IF;

  IF p_kind = 'unlock' THEN
    IF t.state <> 'locked' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a locked task can be unlocked; this one is ' || t.state::text || '.')); END IF;
  ELSIF p_kind IN ('skip', 'mark_na') THEN
    IF t.state::text NOT IN ('locked', 'open', 'entry', 'in_review', 'in_approval') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A task that is ' || t.state::text || ' cannot be ' || CASE p_kind WHEN 'skip' THEN 'skipped' ELSE 'marked N/A' END || '.'));
    END IF;
  ELSIF p_kind IN ('accept_without_document', 'accept_without_workflow') THEN
    IF t.state::text NOT IN ('open', 'entry', 'in_review', 'in_approval') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A task that is ' || t.state::text || ' cannot be accepted: it must be open or at a level.'));
    END IF;
    IF p_kind = 'accept_without_document' THEN
      miss := public.wf_missing_slots(p_task);
      IF cardinality(miss) = 0 THEN PERFORM public.ao_fail('/kind', 'nothing_missing', 'The task has no mandatory document missing; use accept_without_workflow or approve it in the workflow.'); END IF;
    END IF;
  ELSIF p_kind = 'reopen' THEN
    IF t.state <> 'approved' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved task can be reopened; this one is ' || t.state::text || '.')); END IF;
  ELSE   -- reassign
    IF p_user IS NULL THEN PERFORM public.ao_fail('/reassign_to_user_id', 'required', 'reassign_to_user_id is the user who takes the task.'); END IF;
    IF t.state::text NOT IN ('open', 'entry', 'in_review', 'in_approval') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A task that is ' || t.state::text || ' has no level to reassign.'));
    END IF;
    k := public.wf_kind(t.levels_required, greatest(t.current_level, 1));
    IF public.wf_rule(p_task, k) = 'all_members' THEN PERFORM public.ao_fail('/kind', 'not_allowed', 'This level needs all members to approve; it has no single holder to reassign.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active' AND NOT u.is_break_glass AND u.deleted_at IS NULL) THEN
      PERFORM public.ao_fail('/reassign_to_user_id', 'invalid', 'The user does not exist or is not active.');
    END IF;
    IF NOT public.wf_is_eligible(p_task, k, p_user) THEN PERFORM public.ao_fail('/reassign_to_user_id', 'not_eligible', 'The user cannot act on the ' || k || ' level of this task.'); END IF;
    IF t.ball_in_court_user_id IS NOT DISTINCT FROM p_user THEN PERFORM public.ao_fail('/reassign_to_user_id', 'unchanged', 'The task is with this user already.'); END IF;
  END IF;
  PERFORM public.ao_require_stepup();

  before_snap := public.wf_snap(p_task);
  bef := jsonb_build_object('state', t.state::text, 'current_level', t.current_level, 'lock_reason', t.lock_reason, 'ball_in_court_user_id', t.ball_in_court_user_id,
    'approved_date', t.approved_date, 'submitted_date', t.submitted_date, 'levels_required', t.levels_required, 'path_frozen_at', t.path_frozen_at,
    'is_na', t.is_na, 'na_reason', t.na_reason, 'admin_override', t.admin_override);

  IF p_kind = 'unlock' THEN
    PERFORM public.wf_open_locked(p_task, rs);
    UPDATE public.task_instances SET admin_override = true, version = version + 1, updated_at = now() WHERE id = p_task;
    aft := jsonb_build_object('state', 'open', 'current_level', 1);
  ELSIF p_kind = 'skip' THEN
    UPDATE public.task_instances SET state = 'skipped', current_level = 0, lock_reason = NULL, ball_in_court_user_id = NULL, level_opened_at = NULL,
      admin_override = true, version = version + 1, updated_at = now() WHERE id = p_task;
    unlocked := public.wf_unlock_successors(p_task);
    aft := jsonb_build_object('state', 'skipped', 'unlocked_task_ids', to_jsonb(unlocked));
  ELSIF p_kind = 'mark_na' THEN
    UPDATE public.task_instances SET state = 'na', is_na = true, na_reason = rs, current_level = 0, lock_reason = NULL, ball_in_court_user_id = NULL, level_opened_at = NULL,
      admin_override = true, version = version + 1, updated_at = now() WHERE id = p_task;
    unlocked := public.wf_unlock_successors(p_task);
    aft := jsonb_build_object('state', 'na', 'na_reason', rs, 'unlocked_task_ids', to_jsonb(unlocked));
  ELSIF p_kind IN ('accept_without_document', 'accept_without_workflow') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status::text, 'reject_reason', s.reject_reason)), '[]'::jsonb) INTO slots
      FROM public.document_slots s WHERE s.task_id = p_task AND s.status IN ('uploaded', 'in_review');
    SELECT coalesce(jsonb_agg(f.id), '[]'::jsonb) INTO files
      FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id WHERE s.task_id = p_task AND f.is_current AND f.approved_date IS NULL;
    bef := bef || jsonb_build_object('slots', slots, 'file_ids', files);
    res := public.aap_approve_task(p_task, NULL, rs);
    step := NULL;   -- aap_approve_task wrote the history step and the audit row of the approval
    aft := jsonb_build_object('state', 'approved', 'admin_approved_as_is', true, 'incomplete_reasons', res -> 'reasons', 'missing_documents', to_jsonb(coalesce(miss, public.wf_missing_slots(p_task))));
  ELSIF p_kind = 'reopen' THEN
    UPDATE public.task_instances SET approved_date = NULL, admin_override = true, version = version + 1, updated_at = now() WHERE id = p_task;
    PERFORM public.wf_open_level(p_task, 1, NULL);
    WITH RECURSIVE dep(def_id) AS (
      SELECT tp.task_def_id FROM public.task_predecessors tp WHERE tp.predecessor_id = t.task_def_id
      UNION
      SELECT tp.task_def_id FROM public.task_predecessors tp JOIN dep d ON tp.predecessor_id = d.def_id
    ), upd AS (
      UPDATE public.task_instances m SET awaiting_confirmation_of = p_task, awaiting_confirmation_at = now(), version = m.version + 1, updated_at = now()
      FROM dep d JOIN public.task_definitions md ON md.id = d.def_id AND md.is_milestone_task
      WHERE m.site_id = t.site_id AND m.task_def_id = d.def_id AND m.state = 'approved' AND m.id <> p_task RETURNING m.id
    ) SELECT coalesce(array_agg(id), ARRAY[]::uuid[]) INTO marked FROM upd;
    step := 'reopen';
    aft := jsonb_build_object('state', 'entry', 'current_level', 1, 'awaiting_confirmation_task_ids', to_jsonb(marked));
  ELSE   -- reassign
    UPDATE public.task_instances SET ball_in_court_user_id = p_user, admin_override = true, version = version + 1, updated_at = now() WHERE id = p_task;
    PERFORM public.wf_notify(p_user, 'task_assigned', 'A task was assigned to you', public.wf_label(p_task), p_task);
    step := 'reassign';
    aft := jsonb_build_object('ball_in_court_user_id', p_user);
  END IF;

  INSERT INTO public.admin_overrides (entity, site_id, task_id, kind, reason, before, after, acted_by)
  VALUES ('task', t.site_id, p_task, p_kind, rs, bef, aft, actor) RETURNING id INTO oid;
  IF step IS NOT NULL THEN PERFORM public.ao_task_step(p_task, step, rs); END IF;
  PERFORM public.log_audit_write('task_override_' || p_kind, 'task', p_task::text, before_snap,
    public.wf_snap(p_task) || jsonb_build_object('override_id', oid, 'kind', p_kind, 'admin_override', true) || aft, rs, t.site_id, t.region_id, NULL, true);
  PERFORM public.calc_refresh_site(t.site_id);
  RETURN public.ao_override_json(oid);
END $$;

-- The revert of a state override (internal; admin_override_revert checked the System Admin, the step-up, the reason and that the task still holds the after-image).
CREATE OR REPLACE FUNCTION ao_revert_state_kind(p_override uuid, p_actor uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.admin_overrides%ROWTYPE; t public.task_instances%ROWTYPE; bef jsonb; before_snap jsonb; st public."TaskState";
BEGIN
  SELECT * INTO o FROM public.admin_overrides WHERE id = p_override FOR UPDATE;
  t := public.wf_lock_task(o.task_id, NULL);
  bef := o.before;
  before_snap := public.wf_snap(o.task_id);
  UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = p_actor, revert_reason = p_reason WHERE id = o.id;
  st := (bef ->> 'state')::public."TaskState";
  IF o.kind = 'unlock' THEN
    UPDATE public.task_instances SET state = 'locked', current_level = coalesce((bef ->> 'current_level')::int, 0), lock_reason = bef ->> 'lock_reason', level_opened_at = NULL,
      version = version + 1, updated_at = now() WHERE id = o.task_id;
  ELSIF o.kind IN ('skip', 'mark_na') THEN
    UPDATE public.task_instances SET state = st, current_level = coalesce((bef ->> 'current_level')::int, 0), lock_reason = bef ->> 'lock_reason',
      ball_in_court_user_id = nullif(bef ->> 'ball_in_court_user_id', '')::uuid, is_na = coalesce((bef ->> 'is_na')::boolean, false), na_reason = bef ->> 'na_reason',
      level_opened_at = CASE WHEN st IN ('open', 'entry', 'in_review', 'in_approval') THEN now() END, version = version + 1, updated_at = now() WHERE id = o.task_id;
  ELSIF o.kind IN ('accept_without_document', 'accept_without_workflow') THEN
    UPDATE public.task_instances SET state = st, current_level = coalesce((bef ->> 'current_level')::int, 0), levels_required = coalesce((bef ->> 'levels_required')::int, levels_required),
      path_frozen_at = nullif(bef ->> 'path_frozen_at', '')::timestamptz, submitted_date = nullif(bef ->> 'submitted_date', '')::date, approved_date = nullif(bef ->> 'approved_date', '')::date,
      ball_in_court_user_id = nullif(bef ->> 'ball_in_court_user_id', '')::uuid, level_opened_at = now(), version = version + 1, updated_at = now() WHERE id = o.task_id;
    UPDATE public.document_slots s SET status = x.status::public."DocStatus", reject_reason = x.reject_reason
      FROM jsonb_to_recordset(coalesce(bef -> 'slots', '[]'::jsonb)) AS x(id uuid, status text, reject_reason text) WHERE s.id = x.id;
    UPDATE public.document_files f SET approved_date = NULL
      WHERE f.id IN (SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(coalesce(bef -> 'file_ids', '[]'::jsonb)) e);
    DELETE FROM public.task_level_actors WHERE task_id = o.task_id AND user_id = o.acted_by AND level = t.current_level AND how = 'acted';
  ELSIF o.kind = 'reopen' THEN
    UPDATE public.task_instances SET state = 'approved', current_level = coalesce((bef ->> 'current_level')::int, current_level), approved_date = nullif(bef ->> 'approved_date', '')::date,
      ball_in_court_user_id = NULL, level_opened_at = NULL, version = version + 1, updated_at = now() WHERE id = o.task_id;
  ELSE   -- reassign
    UPDATE public.task_instances SET ball_in_court_user_id = nullif(bef ->> 'ball_in_court_user_id', '')::uuid, version = version + 1, updated_at = now() WHERE id = o.task_id;
  END IF;
  -- the badge stays while another override of the task is left (the same rule as the revert of a date)
  UPDATE public.task_instances SET admin_override = EXISTS (SELECT 1 FROM public.admin_overrides x WHERE x.task_id = o.task_id AND x.reverted_at IS NULL AND x.id <> o.id)
    OR coalesce((bef ->> 'admin_override')::boolean, false), updated_at = now() WHERE id = o.task_id;
  PERFORM public.ao_task_step(o.task_id, 'override_revert', p_reason);
  PERFORM public.log_audit_write('task_override_reverted', 'task', o.task_id::text, before_snap,
    public.wf_snap(o.task_id) || jsonb_build_object('override_id', o.id, 'kind', o.kind), p_reason, t.site_id, t.region_id, NULL, true);
  PERFORM public.calc_refresh_site(t.site_id);
END $$;

-- The comparison of an override with the task now: the state kinds look at the state (ao_state_kind_current).
CREATE OR REPLACE FUNCTION ao_current_matches(p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.admin_overrides%ROWTYPE; k text; ok boolean := true;
BEGIN
  SELECT * INTO o FROM public.admin_overrides WHERE id = p_id;
  IF NOT FOUND OR o.reverted_at IS NOT NULL THEN RETURN false; END IF;
  IF o.kind = 'historical_no_source_na' THEN   -- 0126: the task is still N/A from the mark
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'na' AND t.historical_no_source);
  END IF;
  IF o.kind = 'historical_gate_open' THEN   -- 0127: the gate is still open by this override
    RETURN EXISTS (SELECT 1 FROM public.site_gate_state g WHERE g.site_id = o.site_id AND g.gate_code = o.after ->> 'gate' AND g.historical_open_override = o.id);
  END IF;
  IF o.kind = 'historical_inferred_date' THEN   -- 0127: the milestone is still approved with the inferred date
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'approved' AND t.historical_inferred_date
                   AND t.actual_date::text IS NOT DISTINCT FROM o.after ->> 'actual_date');
  END IF;
  IF o.kind = 'historical_manual_ms_approved' THEN   -- 0129: the manual milestone is still approved directly with that date
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'approved' AND t.historical_manual_ms
                   AND t.actual_date::text IS NOT DISTINCT FROM o.after ->> 'actual_date');
  END IF;
  IF o.kind = 'gate_moved_past_open' THEN   -- 0134: the gate is still open by this override
    RETURN EXISTS (SELECT 1 FROM public.site_gate_state g WHERE g.site_id = o.site_id AND g.gate_code = o.after ->> 'gate' AND g.historical_open_override = o.id);
  END IF;
  IF o.kind = 'no_microwave_na' THEN   -- 0134: the task is still N/A from the mark
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'na' AND t.no_microwave_na);
  END IF;
  IF o.kind = 'manual_ms_moved_past' THEN   -- 0136: the manual milestone is still approved by the rule with that date
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'approved' AND t.manual_ms_moved_past
                   AND t.actual_date::text IS NOT DISTINCT FROM o.after ->> 'actual_date');
  END IF;
  IF o.kind = 'master_na' THEN   -- 0144: the task is still N/A from the Master file
    RETURN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = o.task_id AND t.state = 'na' AND t.master_na);
  END IF;
  IF o.kind IN ('unlock', 'skip', 'mark_na', 'accept_without_document', 'accept_without_workflow', 'reopen', 'reassign') THEN   -- 9539: the task still holds what the override set
    RETURN public.ao_state_kind_current(o.id);
  END IF;
  FOR k IN SELECT jsonb_object_keys(o.after) LOOP
    IF o.entity = 'task' THEN
      ok := ok AND coalesce(public.ao_task_date(o.task_id, k)::text, '(none)') = coalesce(o.after ->> k, '(none)');
    ELSE
      ok := ok AND coalesce(public.p4a_site_current(o.site_id, k), '(none)') = coalesce(o.after ->> k, '(none)');
    END IF;
  END LOOP;
  RETURN ok;
END $$;

-- The revert door: the state kinds go to ao_revert_state_kind, the rest is unchanged.
CREATE OR REPLACE FUNCTION admin_override_revert(p_override uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid; o public.admin_overrides%ROWTYPE; rs text; t public.task_instances%ROWTYPE; s public.sites%ROWTYPE; fld text; k text; items jsonb := '[]'::jsonb; applied jsonb;
  before_snap jsonb; moved_region int;
BEGIN
  actor := public.ao_require_admin();
  SELECT * INTO o FROM public.admin_overrides WHERE id = p_override FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.sites x WHERE x.id = o.site_id AND public.app_region_check(x.region_id)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The override does not exist or is not visible to you.'));
  END IF;
  rs := public.ao_reason(p_reason);
  IF o.reverted_at IS NOT NULL THEN
    PERFORM public.wf_err('override_not_revertible', jsonb_build_object('detail', 'This override was reverted already.'));
  END IF;
  IF NOT public.ao_current_matches(o.id) THEN
    PERFORM public.wf_err('override_not_revertible', jsonb_build_object('detail', CASE o.entity WHEN 'task' THEN 'The task date changed since this override.' ELSE 'The site changed since this edit.' END));
  END IF;
  PERFORM public.ao_require_stepup();
  IF o.kind = 'historical_no_source_na' THEN   -- 0126: the N/A "historical load: no source" is restored (the task locked again, opened when it can be)
    PERFORM public.hns_restore_task(o.task_id, rs, 'restored from N/A "historical load: no source" by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'historical_gate_open' THEN   -- 0127: the gate is closed again by its conditions (never opened by the rule again)
    PERFORM public.hgd_restore_gate(o.id, actor, rs, 'the gate opened by the historical load is closed again by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'historical_inferred_date' THEN   -- 0127: the milestone goes back to open without a date (never inferred again)
    PERFORM public.hgd_restore_milestone(o.task_id, actor, rs, 'the inferred date of the historical load is taken back by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'historical_manual_ms_approved' THEN   -- 0129: the manual milestone is open again with its pre-filled date (never approved by the rule again)
    PERFORM public.hmm_restore_task(o.task_id, actor, rs, 'the direct approval of the historical load is taken back by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'gate_moved_past_open' THEN   -- 0134: the gate follows its conditions again (never opened by the rule again)
    PERFORM public.hgd_restore_gate(o.id, actor, rs, 'the gate opened because the site moved past it is closed again by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'no_microwave_na' THEN   -- 0134: MW alignment is restored from N/A (locked again, opened when it can be; never marked by the rule again)
    PERFORM public.nmw_restore_task(o.task_id, actor, rs, 'restored from N/A "no microwave on site" by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'manual_ms_moved_past' THEN   -- 0136: the manual milestone is open again with its pre-filled date (never approved by either rule again)
    PERFORM public.mmp_restore_task(o.task_id, actor, rs, 'the direct approval of a manual milestone the site moved past is taken back by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind = 'master_na' THEN   -- 0144: the task is restored from the N/A of the Master file (locked again, opened when it can be; never marked by the rule again)
    PERFORM public.mina_restore_task(o.task_id, actor, rs, 'restored from N/A "N/A in the Master file" by a System Admin (revert of the override)', true);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.kind IN ('unlock', 'skip', 'mark_na', 'accept_without_document', 'accept_without_workflow', 'reopen', 'reassign') THEN   -- 9539: the state overrides of a task (WF-10)
    PERFORM public.ao_revert_state_kind(o.id, actor, rs);
    RETURN public.ao_override_json(o.id);
  END IF;
  IF o.entity = 'task' THEN
    t := public.wf_lock_task(o.task_id, NULL);
    SELECT jsonb_object_keys(o.before) INTO fld LIMIT 1;
    before_snap := public.wf_snap(o.task_id);
    UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = actor, revert_reason = rs WHERE id = o.id;
    PERFORM public.ao_task_write(o.task_id, fld, nullif(o.before ->> fld, '')::date,
      EXISTS (SELECT 1 FROM public.admin_overrides x WHERE x.task_id = o.task_id AND x.reverted_at IS NULL));
    PERFORM public.ao_task_step(o.task_id, 'override_revert', rs);
    PERFORM public.log_audit_write('task_override_reverted', 'task', o.task_id::text, before_snap,
      public.wf_snap(o.task_id) || jsonb_build_object('override_id', o.id, 'date_field', fld), rs, t.site_id, t.region_id, NULL, true);
    PERFORM public.ao_task_recalc(o.task_id, fld);
  ELSE
    FOR k IN SELECT jsonb_object_keys(o.before) LOOP
      items := items || jsonb_build_array(jsonb_build_object('item', k, 'text', coalesce(o.before ->> k, '(none)')));
    END LOOP;
    SELECT * INTO s FROM public.sites WHERE id = o.site_id FOR UPDATE;
    applied := public.ao_site_apply(o.site_id, items);
    UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = actor, revert_reason = rs WHERE id = o.id;
    PERFORM public.log_audit_write('site_admin_edit_reverted', 'site', o.site_id::text,
      jsonb_build_object('fields', applied -> 'before', 'columns', applied -> 'columns_before'),
      jsonb_build_object('fields', applied -> 'after', 'columns', applied -> 'columns_after', 'override_id', o.id), rs, o.site_id,
      (SELECT x.region_id FROM public.sites x WHERE x.id = o.site_id), NULL, true);
    moved_region := nullif(applied ->> 'moved_from', '')::int;
    IF moved_region IS NOT NULL THEN
      PERFORM public.log_audit_write('site_region_moved_out', 'site', o.site_id::text, jsonb_build_object('fields', applied -> 'before'),
        jsonb_build_object('fields', applied -> 'after', 'override_id', o.id), rs, o.site_id, moved_region, NULL, true);
    END IF;
  END IF;
  RETURN public.ao_override_json(o.id);
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['awc_clear()', 'ao_state_kind_current(uuid)', 'task_override_state_create(uuid,integer,text,text,uuid)', 'ao_revert_state_kind(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF f <> 'awc_clear()' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION task_override_state_create(uuid,integer,text,text,uuid) TO sham_app;
  END IF;
END $$;
