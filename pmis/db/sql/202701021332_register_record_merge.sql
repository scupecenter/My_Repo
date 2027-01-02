-- 202701021332_register_record_merge (contract 0.15.9557): merge a duplicate register record into the record that stays, with its links moved (E6 of the
-- 2026-11-28 companies / Report Center / automation plan; companies and sites merge through their own doors).
-- Mirror: db/sql/202701021332_register_record_merge.sql (kept byte-identical).
--
-- Two live records of one register (for example entered twice, or a record and its re-entry) become one. Nothing is deleted and nothing is widened:
--   * register_records.merged_into_entity_id / merged_at / merged_by: the duplicate is voided (its state is kept in the merge row) and points at the
--     record that stays; the row and its history stay, so the audit trail and every old link keeps resolving.
--   * The links that MOVE to the record that stays, in one transaction: the inbound declared links of register_links (a data field of another current
--     record that holds the duplicate's entity id is rewritten to the id of the record that stays), the comments on the duplicate
--     (entity_type 'register_record'), and triage_duplicate_of pointers of other records. Field-level values, approvals, steps and labels of the
--     duplicate stay on it as its own history.
--   * reg_record_merge_preview(keep, duplicate): read only. The counts of what would move and the conflicts that make the merge refuse.
--   * reg_record_merge(keep, keep_version, duplicate, reason, stepup): who may is exactly the triage rule (0339): the L2 (approve) holders of the
--     register's matrix row for the record, or a System Admin when the row has no holder. Reason and step-up are required; both records are locked,
--     the keep record's version is checked (precondition_failed on drift), both need the caller's region read. The move list is stored in
--     register_record_merges so the merge can be undone.
--   * reg_record_merge_undo(merge, reason, stepup): the same holders can undo while the merge stands: the moved links, comments and triage pointers go
--     back (only where they still point at the record that stayed), the duplicate is un-voided back to its kept state, and the merge row is marked undone.
--   * reg_record_merge_log(register, limit): who merged which duplicate into which record, and when (view right of the register).
-- Rights: the functions are owned by sham_definer; the new table is definer-only (REVOKE in db/sql/app_grants.sql). No user permission changes.
ALTER TABLE register_records ADD COLUMN IF NOT EXISTS merged_into_entity_id uuid;
ALTER TABLE register_records ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE register_records ADD COLUMN IF NOT EXISTS merged_by uuid;
COMMENT ON COLUMN register_records.merged_into_entity_id IS '9557: the entity id of the record this duplicate was merged into (the row is voided, never deleted).';

CREATE TABLE IF NOT EXISTS register_record_merges (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key     text NOT NULL,
  keep_entity      uuid NOT NULL,
  duplicate_entity uuid NOT NULL,
  actor            uuid NOT NULL,
  reason           text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  dup_state        text NOT NULL,              -- the duplicate's state before the void, restored by the undo
  moved            jsonb NOT NULL DEFAULT '[]'::jsonb,  -- the rows that moved: {tbl:'link', record, field} / {tbl:'comment', id} / {tbl:'triage_ref', record}
  undone_at        timestamptz,
  undone_by        uuid,
  undo_reason      text
);
REVOKE ALL ON register_record_merges FROM PUBLIC;

-- the table is definer-only behind row-level security (1406 form); the data reset reads it through pmis_reset_owner (9401 pattern)
ALTER TABLE register_record_merges ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_record_merges FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS register_record_merges_definer ON register_record_merges;
CREATE POLICY register_record_merges_definer ON register_record_merges TO sham_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON register_record_merges TO sham_definer;

-- Data reset coverage: the merge history is KEEP (append-only like the audit log, classified in docs/ops/data-reset.md).
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_record_merges''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''register_record_merges''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.register_record_merges TO sham_reset_owner;

-- read only: the counts of what a merge of p_duplicate into p_keep would move, and the conflicts that make it refuse
CREATE OR REPLACE FUNCTION reg_record_merge_preview(p_keep uuid, p_duplicate uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_records%ROWTYPE; d public.register_records%ROWTYPE; regs int[];
  conflicts jsonb := '[]'::jsonb; links jsonb := '[]'::jsonb; l record; n bigint; comments_n bigint; triage_n bigint;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO k FROM public.register_records x WHERE x.id = p_keep AND x.is_current;
  SELECT * INTO d FROM public.register_records x WHERE x.id = p_duplicate AND x.is_current;
  IF k.id IS NULL OR d.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  regs := public.wf_actor_regions(public.reg_module(k.register_key), 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (NOT k.is_global AND NOT (k.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  IF k.entity_id = d.entity_id THEN conflicts := conflicts || jsonb_build_array('same_record'); END IF;
  IF k.register_key <> d.register_key THEN conflicts := conflicts || jsonb_build_array('different_register'); END IF;
  IF k.state = 'voided' OR d.state = 'voided' THEN conflicts := conflicts || jsonb_build_array('voided'); END IF;
  IF k.merged_into_entity_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_array('keep_already_merged'); END IF;
  IF d.merged_into_entity_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_array('duplicate_already_merged'); END IF;
  IF NOT public.app_region_read(d.is_global, d.region_id) THEN conflicts := conflicts || jsonb_build_array('duplicate_not_in_region'); END IF;
  FOR l IN SELECT x.register_key, x.field_code FROM public.register_links x WHERE x.target_register = k.register_key AND x.is_active LOOP
    SELECT count(*) INTO n FROM public.register_records r
     WHERE r.register_key = l.register_key AND r.is_current AND r.state <> 'voided' AND r.data ->> l.field_code = d.entity_id::text;
    IF n > 0 THEN links := links || jsonb_build_array(jsonb_build_object('register_key', l.register_key, 'field_code', l.field_code, 'rows', n)); END IF;
  END LOOP;
  SELECT count(*) INTO comments_n FROM public.comments c WHERE c.entity_type = 'register_record' AND c.entity_id = d.entity_id;
  SELECT count(*) INTO triage_n FROM public.register_records r WHERE r.is_current AND r.triage_duplicate_of = d.entity_id;
  RETURN jsonb_build_object('keep', public.reg_label(k.id), 'duplicate', public.reg_label(d.id), 'keep_version', k.version,
    'links', links, 'comments', comments_n, 'triage_refs', triage_n, 'conflicts', conflicts);
END $$;

-- the merge: the triage holder rule, a reason, step-up, the keep record's version; moves the links and voids the duplicate
CREATE OR REPLACE FUNCTION reg_record_merge(p_keep uuid, p_keep_version int, p_duplicate uuid, p_reason text, p_stepup boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); k public.register_records%ROWTYPE; d public.register_records%ROWTYPE;
  is_admin boolean; has_holder boolean; l record; moved jsonb := '[]'::jsonb; rid uuid; merge_id uuid;
  before_k jsonb; before_d jsonb; k_lbl text; d_lbl text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required for a merge.')));
  END IF;
  k := public.reg_lock(p_keep, p_keep_version);
  d := public.reg_lock(p_duplicate, NULL);
  IF k.entity_id = d.entity_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'invalid', 'Pick another live record of this register.')));
  END IF;
  IF k.register_key <> d.register_key THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'invalid', 'Only two records of the same register can merge.')));
  END IF;
  IF k.state = 'voided' OR d.state = 'voided' OR k.merged_into_entity_id IS NOT NULL OR d.merged_into_entity_id IS NOT NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only two live, unmerged records can merge.'));
  END IF;
  IF NOT public.app_region_read(d.is_global, d.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
  END IF;
  is_admin := public.app_user_is_system_admin(actor);
  has_holder := public.reg_has_holder(k.id, 'approve');
  IF NOT (public.reg_is_eligible(k.id, 'approve', actor) OR (is_admin AND NOT has_holder)) THEN
    PERFORM public.wf_err('not_eligible_holder');
  END IF;
  IF NOT p_stepup THEN PERFORM public.wf_err('step_up_required'); END IF;
  before_k := public.reg_snap(k.id); before_d := public.reg_snap(d.id);
  k_lbl := public.reg_label(k.id); d_lbl := public.reg_label(d.id);
  -- 1. the inbound declared links of other records point at the record that stays
  FOR l IN SELECT x.register_key, x.field_code FROM public.register_links x WHERE x.target_register = k.register_key AND x.is_active LOOP
    FOR rid IN SELECT r.id FROM public.register_records r
                WHERE r.register_key = l.register_key AND r.is_current AND r.data ->> l.field_code = d.entity_id::text FOR UPDATE LOOP
      UPDATE public.register_records SET data = jsonb_set(data, ARRAY[l.field_code], to_jsonb(k.entity_id::text)), updated_at = now() WHERE id = rid;
      moved := moved || jsonb_build_array(jsonb_build_object('tbl', 'link', 'record', rid, 'field', l.field_code));
    END LOOP;
  END LOOP;
  -- 2. the comments move to the thread of the record that stays
  FOR rid IN SELECT c.id FROM public.comments c WHERE c.entity_type = 'register_record' AND c.entity_id = d.entity_id FOR UPDATE LOOP
    UPDATE public.comments SET entity_id = k.entity_id WHERE id = rid;
    moved := moved || jsonb_build_array(jsonb_build_object('tbl', 'comment', 'id', rid));
  END LOOP;
  -- 3. triage pointers of other records point at the record that stays
  FOR rid IN SELECT r.id FROM public.register_records r WHERE r.is_current AND r.triage_duplicate_of = d.entity_id FOR UPDATE LOOP
    UPDATE public.register_records SET triage_duplicate_of = k.entity_id, updated_at = now() WHERE id = rid;
    moved := moved || jsonb_build_array(jsonb_build_object('tbl', 'triage_ref', 'record', rid));
  END LOOP;
  -- 4. the duplicate is voided and points at the record that stays; nothing is deleted
  UPDATE public.register_records SET state = 'voided', voided_at = now(), voided_by = actor,
    void_reason = 'Merged into ' || k_lbl || ': ' || p_reason,
    merged_into_entity_id = k.entity_id, merged_at = now(), merged_by = actor,
    ball_in_court_user_id = NULL, level_opened_at = NULL, version = version + 1, updated_at = now()
  WHERE id = d.id;
  UPDATE public.register_records SET version = version + 1, updated_at = now() WHERE id = k.id;
  INSERT INTO public.register_record_merges (register_key, keep_entity, duplicate_entity, actor, reason, dup_state, moved)
  VALUES (k.register_key, k.entity_id, d.entity_id, actor, btrim(p_reason), d.state, moved) RETURNING id INTO merge_id;
  PERFORM public.reg_step(d.id, d.current_level, 'merged_duplicate', actor, p_reason, d.state, 'voided', p_stepup, false);
  PERFORM public.reg_audit('register_record_merge', d.id, before_d, public.reg_snap(d.id), p_reason);
  PERFORM public.reg_audit('register_record_merge', k.id, before_k, public.reg_snap(k.id), p_reason);
  IF k.region_id IS NOT NULL THEN
    INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
    VALUES (k.region_id, 'register_record', k.entity_id, actor, 'Merged duplicate: ' || d_lbl || ' - ' || p_reason);
  END IF;
  IF d.created_by IS NOT NULL AND d.created_by <> actor THEN
    PERFORM public.reg_notify(d.created_by, 'register_record_merged', 'A record was merged as a duplicate', d_lbl || ': ' || left(p_reason, 200), d.id);
  END IF;
  RETURN jsonb_build_object('merge_id', merge_id, 'keep', k.id, 'duplicate', d.id, 'moved', jsonb_array_length(moved));
END $$;

-- the undo, while the merge stands: the moved rows go back and the duplicate returns to its kept state
CREATE OR REPLACE FUNCTION reg_record_merge_undo(p_merge uuid, p_reason text, p_stepup boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); m public.register_record_merges%ROWTYPE;
  k public.register_records%ROWTYPE; d public.register_records%ROWTYPE; e jsonb; n int := 0;
  is_admin boolean; has_holder boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required to undo a merge.')));
  END IF;
  SELECT * INTO m FROM public.register_record_merges x WHERE x.id = p_merge FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The merge does not exist.')); END IF;
  IF m.undone_at IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This merge is already undone.')); END IF;
  SELECT * INTO k FROM public.register_records x WHERE x.register_key = m.register_key AND x.entity_id = m.keep_entity AND x.is_current FOR UPDATE;
  SELECT * INTO d FROM public.register_records x WHERE x.register_key = m.register_key AND x.entity_id = m.duplicate_entity AND x.is_current FOR UPDATE;
  IF k.id IS NULL OR d.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  IF d.merged_into_entity_id IS DISTINCT FROM m.keep_entity THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The duplicate no longer points at this merge.'));
  END IF;
  is_admin := public.app_user_is_system_admin(actor);
  has_holder := public.reg_has_holder(k.id, 'approve');
  IF NOT (public.reg_is_eligible(k.id, 'approve', actor) OR (is_admin AND NOT has_holder)) THEN
    PERFORM public.wf_err('not_eligible_holder');
  END IF;
  IF NOT p_stepup THEN PERFORM public.wf_err('step_up_required'); END IF;
  UPDATE public.register_records SET state = m.dup_state, voided_at = NULL, voided_by = NULL, void_reason = NULL,
    merged_into_entity_id = NULL, merged_at = NULL, merged_by = NULL, version = version + 1, updated_at = now()
  WHERE id = d.id;
  -- (the duplicate is back first: a link field of a record in entry checks its target is live)
  FOR e IN SELECT * FROM jsonb_array_elements(m.moved) LOOP
    IF e ->> 'tbl' = 'link' THEN
      UPDATE public.register_records SET data = jsonb_set(data, ARRAY[e ->> 'field'], to_jsonb(m.duplicate_entity::text)), updated_at = now()
       WHERE id = (e ->> 'record')::uuid AND data ->> (e ->> 'field') = m.keep_entity::text;
    ELSIF e ->> 'tbl' = 'comment' THEN
      UPDATE public.comments SET entity_id = m.duplicate_entity WHERE id = (e ->> 'id')::uuid AND entity_id = m.keep_entity;
    ELSIF e ->> 'tbl' = 'triage_ref' THEN
      UPDATE public.register_records SET triage_duplicate_of = m.duplicate_entity, updated_at = now()
       WHERE id = (e ->> 'record')::uuid AND triage_duplicate_of = m.keep_entity;
    END IF;
    n := n + 1;
  END LOOP;
  UPDATE public.register_record_merges SET undone_at = now(), undone_by = actor, undo_reason = btrim(p_reason) WHERE id = m.id;
  PERFORM public.reg_audit('register_record_merge_undo', d.id, public.reg_snap(d.id), public.reg_snap(d.id), p_reason);
  PERFORM public.reg_audit('register_record_merge_undo', k.id, public.reg_snap(k.id), public.reg_snap(k.id), p_reason);
  IF k.region_id IS NOT NULL THEN
    INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
    VALUES (k.region_id, 'register_record', k.entity_id, actor, 'Merge undone: ' || public.reg_label(d.id) || ' is its own record again - ' || p_reason);
  END IF;
  IF d.created_by IS NOT NULL AND d.created_by <> actor THEN
    PERFORM public.reg_notify(d.created_by, 'register_record_merge_undone', 'A merge was undone', public.reg_label(d.id) || ': ' || left(p_reason, 200), d.id);
  END IF;
  RETURN jsonb_build_object('merge_id', m.id, 'restored', n);
END $$;

-- who merged which duplicate into which record, and when (view right of the register, like the record list)
CREATE OR REPLACE FUNCTION reg_record_merge_log(p_register text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions(public.reg_module(p_register), 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'keep', m.keep_entity, 'duplicate', m.duplicate_entity, 'actor', m.actor,
           'reason', m.reason, 'at', m.created_at, 'undone_at', m.undone_at, 'undone_by', m.undone_by) ORDER BY m.created_at DESC)
    FROM (SELECT * FROM public.register_record_merges x WHERE x.register_key = p_register ORDER BY x.created_at DESC LIMIT least(greatest(p_limit, 1), 200)) m), '[]'::jsonb);
END $$;

-- Q441: the mail notification kinds are edited in Settings; the catalogue must hold every kind a migration writes (0824's list + those of 9557).
DO $$
BEGIN
  EXECUTE $sql$
    CREATE OR REPLACE FUNCTION mail_kind_catalogue() RETURNS jsonb
    LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
      SELECT jsonb_agg(jsonb_build_object('kind', k, 'recommended', ord <= 6) ORDER BY ord)
      FROM unnest(ARRAY[
        'task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected',
        'email_change_decided', 'email_change_requested', 'followed_change', 'gate_closed_again', 'holiday_tentative', 'import_batch', 'levels_converted', 'mention',
        'no_eligible_holder', 'order_team_mismatch', 'party_type_review', 'permit_transferred', 'phone_change_decided', 'phone_change_requested', 'site_draft_approved',
        'site_draft_assigned', 'site_draft_returned', 'site_region_moved', 'sla_negative_duration', 'snag_closed', 'snag_raised', 'team_safety_cert',
        'absence_alert', 'reassigned',
        'mfa_exemption', 'assignment_request',
        'daily_plan_reminder',
        'triage_decision',
        'trip_request', 'trip_assigned', 'trip_vehicle_issued', 'trip_advance_issued', 'trip_letter_issued', 'trip_escalation',
        'expiry_radar', 'approval_digest', 'weekly_digest',
        'structure_proposal', 'structure_decision', 'export_ready', 'daily_digest', 'company_document',
        'register_record_merged', 'register_record_merge_undone'
      ]) WITH ORDINALITY AS t(k, ord)
    $f$
  $sql$;
  EXECUTE 'ALTER FUNCTION mail_kind_catalogue() OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION mail_kind_catalogue() FROM PUBLIC';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_record_merge_preview(uuid)', 'reg_record_merge(uuid,integer,uuid,text,boolean)', 'reg_record_merge_undo(uuid,text,boolean)', 'reg_record_merge_log(text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_record_merge_applied', 'workflow', NULL,
        jsonb_build_object('functions', 'reg_record_merge_preview / reg_record_merge / reg_record_merge_undo / reg_record_merge_log', 'table', 'register_record_merges',
          'columns', 'register_records.merged_into_entity_id, merged_at, merged_by', 'notifications', 'register_record_merged, register_record_merge_undone'),
        'E6: merge a duplicate register record into the record that stays, with its links moved and an undo path (migration 9557, contract 0.15.9557).');
