-- 9550_execution_source: the Internal / External source of the power and fiber registers (owner decision 2026-12-04 13:24-13:28, voice).
-- Mirror: db/sql/9550_execution_source.sql (kept identical to prisma/migrations/9550_execution_source/migration.sql).
--
--   1. New list catalogue ExecSource (Settings > Lists: the names are editable and more sources are addable there, Q104): internal and
--      external. Internal is the default value; a record with no source behaves as internal, so every existing record is unchanged.
--   2. Both registers gain the field `source` (a list of ExecSource, optional, shown in the list views). The template trigger issues new
--      power / fiber import-template versions with the column, so imports can carry it.
--   3. The guard (the only behaviour change): a grid-power or optical-fiber record submitted with source = external is recorded as executed by a provider
--      without workflow tasks: no review or approval level opens, nobody is notified, no step-up is asked. The record is approved at submit
--      by the entry holder, audited as register_record_external_execution. An external record never refuses on a source task that is not
--      open yet (it is recorded unlinked, audited as register_record_task_link_skipped). Everything else is unchanged: validation, the
--      no-future-date rule, the mandatory documents of a linked task, and the automatic closing of the on-site task (C1 / C2 / C4) from
--      the approved record's dates (Q43 / Q91) - on-site power and fiber work completes automatically either way.
--   4. The typed projections the typed power and fiber projection source columns carry the approved value for reads, counts and dashboards.
--
-- Ownership: owner, REVOKE and GRANT of both functions stay (CREATE OR REPLACE keeps them, 9465); no new door and no new grant.
-- The migration is additive; existing records and workflows are untouched.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The source list (Settings > Lists)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('ExecSource', 'Execution source', 'مصدر التنفيذ', true, 'pending', false,
   'Drives the workflow of the power and fiber registers: internal goes through the approval workflow to done, external is recorded as executed by a provider without workflow tasks (owner decision 2026-12-04).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order, is_default) VALUES
  ('ExecSource', 'internal', 'Internal', 'داخلي', 10, true),
  ('ExecSource', 'external', 'External', 'خارجي', 20, false)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The field on both registers (the template trigger of 0037 issues new TPL versions itself)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('gecol', 'source', 'Source', 'المصدر', 'list', false, false, false, NULL, true, 'Request', 5, 'ExecSource'),
  ('hlc',   'source', 'Source', 'المصدر', 'list', false, false, false, NULL, true, 'Purchase request', 0, 'ExecSource')
ON CONFLICT (register_key, code) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Typed projections
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE gecol_records ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE hlc_records ADD COLUMN IF NOT EXISTS source TEXT;
COMMENT ON COLUMN gecol_records.source IS '9550: the ExecSource code of the approved version (internal / external; empty = internal). Owner decision 2026-12-04.';
COMMENT ON COLUMN hlc_records.source IS '9550: the ExecSource code of the approved version (internal / external; empty = internal). Owner decision 2026-12-04.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. reg_apply: project the source
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_apply(p_record uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; d jsonb; hse jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  d := r.data;
  IF r.register_key = 'procurement' THEN
    INSERT INTO public.procurement_records (id, site_id, region_id, scope, delivery, pr_no, pr_date, po_wo_no, po_wo_date, party_id, team_id, order_status, remark, custom, register_record_id, record_version,
      hlc_approval_date)
    VALUES (r.entity_id, r.site_id, r.region_id, d ->> 'scope', d ->> 'delivery', d ->> 'pr_no', (d ->> 'pr_date')::date, d ->> 'po_wo_no', (d ->> 'po_wo_date')::date,
            r.external_party_id, (d ->> 'team_id')::uuid, d ->> 'order_status', d ->> 'remark', r.custom, r.id, r.version_no, (d ->> 'hlc_approval_date')::date)
    ON CONFLICT (id) DO UPDATE SET scope = EXCLUDED.scope, delivery = EXCLUDED.delivery, pr_no = EXCLUDED.pr_no, pr_date = EXCLUDED.pr_date, po_wo_no = EXCLUDED.po_wo_no,
      po_wo_date = EXCLUDED.po_wo_date, party_id = EXCLUDED.party_id, team_id = EXCLUDED.team_id, order_status = EXCLUDED.order_status, remark = EXCLUDED.remark,
      custom = EXCLUDED.custom, register_record_id = EXCLUDED.register_record_id, record_version = EXCLUDED.record_version, hlc_approval_date = EXCLUDED.hlc_approval_date;
  ELSIF r.register_key = 'gecol' THEN
    INSERT INTO public.gecol_records (id, site_id, region_id, pr_no, contractor, request_date, survey_date, layout_received, layout_approved, notice_date, mos_date, installation_finish,
      aat_acceptance_date, docs_approval_date, meter_no, power_on_date, billing_conversion_date, remark, custom, register_record_id, record_version, source)
    VALUES (r.entity_id, r.site_id, r.region_id, d ->> 'pr_no', d ->> 'contractor', (d ->> 'request_date')::date, (d ->> 'survey_date')::date, (d ->> 'layout_received')::date,
            (d ->> 'layout_approved')::date, (d ->> 'notice_date')::date, (d ->> 'mos_date')::date, (d ->> 'installation_finish')::date, (d ->> 'aat_acceptance_date')::date,
            (d ->> 'docs_approval_date')::date, d ->> 'meter_no', (d ->> 'power_on_date')::date, (d ->> 'billing_conversion_date')::date, d ->> 'remark', r.custom, r.id, r.version_no, d ->> 'source')
    ON CONFLICT (id) DO UPDATE SET pr_no = EXCLUDED.pr_no, contractor = EXCLUDED.contractor, request_date = EXCLUDED.request_date, survey_date = EXCLUDED.survey_date,
      layout_received = EXCLUDED.layout_received, layout_approved = EXCLUDED.layout_approved, notice_date = EXCLUDED.notice_date, mos_date = EXCLUDED.mos_date,
      installation_finish = EXCLUDED.installation_finish, aat_acceptance_date = EXCLUDED.aat_acceptance_date, docs_approval_date = EXCLUDED.docs_approval_date,
      meter_no = EXCLUDED.meter_no, power_on_date = EXCLUDED.power_on_date, billing_conversion_date = EXCLUDED.billing_conversion_date, remark = EXCLUDED.remark, source = EXCLUDED.source,
      custom = EXCLUDED.custom, register_record_id = EXCLUDED.register_record_id, record_version = EXCLUDED.record_version;
  ELSIF r.register_key = 'hlc' THEN
    -- request_no / request_date: legacy values that a version carries over from before 0042 (never typed any more)
    INSERT INTO public.hlc_records (id, site_id, region_id, request_no, request_date, fiber_uplink, fiber_status, internal_fiber_team, installation_date, tx_link_tested_date, remark, custom,
      register_record_id, record_version, link_received_date, in_service_date, procurement_record_id, source)
    VALUES (r.entity_id, r.site_id, r.region_id, d ->> 'request_no', (d ->> 'request_date')::date, d ->> 'fiber_uplink', d ->> 'fiber_status', d ->> 'internal_fiber_team',
            (d ->> 'installation_date')::date, (d ->> 'tx_link_tested_date')::date, d ->> 'remark', r.custom, r.id, r.version_no,
            (d ->> 'link_received_date')::date, (d ->> 'in_service_date')::date, (d ->> 'procurement_record_id')::uuid, d ->> 'source')
    ON CONFLICT (id) DO UPDATE SET request_no = EXCLUDED.request_no, request_date = EXCLUDED.request_date, fiber_uplink = EXCLUDED.fiber_uplink, fiber_status = EXCLUDED.fiber_status,
      internal_fiber_team = EXCLUDED.internal_fiber_team, installation_date = EXCLUDED.installation_date, tx_link_tested_date = EXCLUDED.tx_link_tested_date,
      remark = EXCLUDED.remark, custom = EXCLUDED.custom, register_record_id = EXCLUDED.register_record_id, record_version = EXCLUDED.record_version,
      link_received_date = EXCLUDED.link_received_date, in_service_date = EXCLUDED.in_service_date, procurement_record_id = EXCLUDED.procurement_record_id, source = EXCLUDED.source;
  ELSIF r.register_key = 'permits_hse' THEN
    hse := jsonb_strip_nulls(jsonb_build_object('jsa_tra', d -> 'jsa_tra', 'toolbox_talk', d -> 'toolbox_talk', 'work_at_height', d -> 'work_at_height',
                                                'lifting_plan', d -> 'lifting_plan', 'loto', d -> 'loto', 'rescue_plan', d -> 'rescue_plan'));
    INSERT INTO public.permit_records (id, site_id, region_id, permit_type, applied_date, status, valid_from, valid_to, has_expiry, na_reason, na_approved_by, hse_checks,
      stop_work, stop_lifted_date, remark, custom, register_record_id, record_version)
    VALUES (r.entity_id, r.site_id, r.region_id, d ->> 'permit_type', (d ->> 'applied_date')::date, d ->> 'status', (d ->> 'valid_from')::date, (d ->> 'valid_to')::date,
            (d ->> 'has_expiry')::boolean, d ->> 'na_reason', d ->> 'na_approved_by', CASE WHEN hse = '{}'::jsonb THEN NULL ELSE hse END,
            coalesce((d ->> 'stop_work')::boolean, false), (d ->> 'stop_lifted_date')::date, d ->> 'remark', r.custom, r.id, r.version_no)
    ON CONFLICT (id) DO UPDATE SET permit_type = EXCLUDED.permit_type, applied_date = EXCLUDED.applied_date, status = EXCLUDED.status, valid_from = EXCLUDED.valid_from,
      valid_to = EXCLUDED.valid_to, has_expiry = EXCLUDED.has_expiry, na_reason = EXCLUDED.na_reason, na_approved_by = EXCLUDED.na_approved_by, hse_checks = EXCLUDED.hse_checks,
      stop_work = EXCLUDED.stop_work, stop_lifted_date = EXCLUDED.stop_lifted_date, remark = EXCLUDED.remark, custom = EXCLUDED.custom,
      register_record_id = EXCLUDED.register_record_id, record_version = EXCLUDED.record_version;
  END IF;
  -- a registers without a typed table yet keeps its approved data in register_records only
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. reg_complete: the external guard at submit
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_complete(p_record uuid, p_version int, p_action text, p_note text, p_stepup boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); r public.register_records%ROWTYPE; n int; lvl int; k text; mode text; ch record; before jsonb; step_ids uuid[] := ARRAY[]::uuid[];
  sk int; self boolean; after_state text; v_left int; sid uuid; first boolean; errs jsonb; missing_s text[]; tid uuid; unlocked uuid[] := ARRAY[]::uuid[]; aname text; h record;
  td_code text; src_field text;
BEGIN
  r := public.reg_lock(p_record, p_version);
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r.register_key AND d.is_active AND d.enabled) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register is not available.'));
  END IF;
  IF (p_action = 'submit' AND r.state <> 'entry') OR (p_action = 'review' AND r.state <> 'in_review') OR (p_action = 'approve' AND r.state <> 'in_approval') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The record is ' || r.state || ': ' || p_action || ' is not possible now.'));
  END IF;
  before := public.reg_snap(p_record);
  first := r.path_frozen_at IS NULL;
  lvl := r.current_level;
  IF p_action = 'submit' THEN
    k := 'entry';
  ELSE
    n := public.reg_levels(p_record);
    k := public.wf_kind(n, lvl);
    IF p_action = 'review' AND k <> 'review' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The record is at the approve level.')); END IF;
    IF p_action = 'approve' AND k <> 'approve' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The record is not at the approve level.')); END IF;
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, CASE k WHEN 'entry' THEN 'edit' WHEN 'approve' THEN 'approve' ELSE 'view' END::public."PermissionAction");
  mode := public.reg_require_actor(p_record, k, actor);

  IF p_action = 'submit' THEN
    errs := public.reg_validate(p_record);
    IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
    IF first THEN
      IF r.register_key IN ('gecol', 'hlc') AND lower(coalesce(r.data ->> 'source', '')) = 'external' THEN
        BEGIN
          tid := public.reg_link_task(p_record);                                 -- Q43
        EXCEPTION WHEN raise_exception THEN
          -- 9550: an external record documents work a provider already executed; a source task that is not open yet
          -- (the site's stream has not reached it) is skipped instead of refusing the record. Audited below.
          tid := NULL;
          PERFORM public.reg_audit('register_record_task_link_skipped', p_record, NULL, NULL,
            'external source (9550): no source task open now; recorded without a task link');
        END;
      ELSE
        tid := public.reg_link_task(p_record);                                   -- Q43
      END IF;
      UPDATE public.register_records SET task_id = tid WHERE id = p_record;
      UPDATE public.register_records SET levels_required = public.reg_levels_live(p_record), path_frozen_at = now() WHERE id = p_record;   -- B7
    END IF;
    SELECT * INTO r FROM public.register_records WHERE id = p_record;
    IF r.task_id IS NOT NULL THEN
      -- every submit (also after a rejection back to entry): the link stays only while the record matches the task source, and its date is not in the future
      SELECT td.code INTO td_code FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id WHERE ti.id = r.task_id;
      IF NOT public.reg_source_matches(p_record, td_code) THEN
        UPDATE public.register_records SET task_id = NULL WHERE id = p_record;
        PERFORM public.reg_audit('register_record_task_unlinked', p_record, jsonb_build_object('task_id', r.task_id, 'task_code', td_code), jsonb_build_object('task_id', NULL),
          'the record no longer matches the source of task ' || td_code || ' (or its date is empty): it is approved on the register row only');
        r.task_id := NULL;
      ELSE
        SELECT x.date_field INTO src_field FROM public.register_task_sources x WHERE x.register_key = r.register_key AND x.task_code = td_code;
        IF (r.data ->> src_field)::date > public.cal_today() THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/data/' || src_field, 'future_date', 'An actual date cannot be in the future.')));
        END IF;
      END IF;
    END IF;
    IF r.task_id IS NOT NULL THEN
      missing_s := public.wf_missing_slots(r.task_id);
      IF cardinality(missing_s) > 0 THEN PERFORM public.wf_err('mandatory_slots_missing', jsonb_build_object('missing', to_jsonb(missing_s))); END IF;
    END IF;
  END IF;
  n := public.reg_levels(p_record);

  -- 9550 (owner decision 2026-12-04): a power or fiber record whose source is external is recorded as executed by a provider:
  -- no review or approval level opens, nobody is notified, no step-up is asked (recording, not an approval act); the record is
  -- approved at submit by the entry holder. Validation, the no-future-date rule and the mandatory documents of a linked task are
  -- unchanged, and the on-site task still closes automatically from the record's dates (Q43 / Q91). Internal is unchanged.
  IF p_action = 'submit' AND r.register_key IN ('gecol', 'hlc') AND lower(coalesce(r.data ->> 'source', '')) = 'external' THEN
    UPDATE public.register_records SET submitted_at = now() WHERE id = p_record;
    UPDATE public.register_records SET is_current = false WHERE entity_id = r.entity_id AND id <> p_record AND is_current;
    UPDATE public.register_records SET state = 'approved', current_level = n, approved_at = now(), approved_by = actor, is_current = true,
      ball_in_court_user_id = NULL, level_opened_at = NULL, self_approval = false, version = version + 1, updated_at = now() WHERE id = p_record;
    sid := public.reg_step(p_record, lvl, 'submit', actor, coalesce(p_note, 'recorded as executed by a provider (external source)'), r.state, 'approved', false, false);
    PERFORM public.reg_apply(p_record);
    unlocked := public.reg_complete_task(p_record, actor, false, false);
    PERFORM public.reg_audit('register_record_external_execution', p_record, before, public.reg_snap(p_record),
      'External source (9550): recorded as executed by a provider without workflow levels (owner decision 2026-12-04).');
    RETURN jsonb_build_object('step_ids', jsonb_build_array(sid), 'skipped_levels', '[]'::jsonb, 'unlocked_task_ids', to_jsonb(unlocked));
  END IF;

  -- all_members: record the vote; the level completes with the last vote
  IF mode = 'vote' THEN
    UPDATE public.register_level_voters SET voted_at = now() WHERE record_id = p_record AND level = lvl AND round = r.level_round AND user_id = actor;
    SELECT count(*) INTO v_left FROM public.register_level_voters WHERE record_id = p_record AND level = lvl AND round = r.level_round AND voted_at IS NULL;
    IF v_left > 0 THEN
      sid := public.reg_step(p_record, lvl, p_action, actor, p_note, r.state, r.state, false, false);
      UPDATE public.register_records SET version = version + 1, updated_at = now() WHERE id = p_record;
      PERFORM public.reg_audit('register_record_' || p_action || '_vote', p_record, before, public.reg_snap(p_record), p_note);
      RETURN jsonb_build_object('step_ids', jsonb_build_array(sid), 'skipped_levels', '[]'::jsonb, 'unlocked_task_ids', '[]'::jsonb, 'votes_missing', v_left);
    END IF;
  END IF;

  SELECT * INTO ch FROM public.reg_chain(p_record, lvl, actor);
  IF ch.is_final THEN
    IF k <> 'approve' THEN PERFORM public.reg_require_grant(r.register_key, r.region_id, 'approve'); END IF;
    IF NOT coalesce(p_stepup, false) THEN PERFORM public.wf_err('step_up_required'); END IF;   -- B5 and the final approval
  END IF;

  self := ch.is_final AND (n = 1 OR n = ANY (ch.skipped));
  after_state := CASE WHEN ch.is_final THEN 'approved'
                      ELSE CASE public.wf_kind(n, ch.next_level) WHEN 'review' THEN 'in_review' WHEN 'approve' THEN 'in_approval' ELSE 'entry' END END;

  sid := public.reg_step(p_record, lvl, p_action, actor, p_note, r.state, after_state, coalesce(p_stepup, false) AND ch.is_final, self);
  step_ids := step_ids || sid;
  INSERT INTO public.register_level_actors (record_id, level, user_id, how) VALUES (p_record, lvl, actor, 'acted')
    ON CONFLICT (record_id, level) DO UPDATE SET user_id = EXCLUDED.user_id, how = 'acted', acted_at = now();
  FOREACH sk IN ARRAY ch.skipped LOOP
    sid := public.reg_step(p_record, sk, 'auto_skip', actor, 'level skipped: same holder', r.state, after_state, false, self);
    step_ids := step_ids || sid;
    INSERT INTO public.register_level_actors (record_id, level, user_id, how) VALUES (p_record, sk, actor, 'skipped')
      ON CONFLICT (record_id, level) DO UPDATE SET user_id = EXCLUDED.user_id, how = 'skipped', acted_at = now();
  END LOOP;

  IF p_action = 'submit' THEN
    UPDATE public.register_records SET submitted_at = now() WHERE id = p_record;
    IF r.task_id IS NOT NULL THEN
      UPDATE public.document_slots SET status = 'in_review', reject_reason = NULL WHERE task_id = r.task_id AND status = 'uploaded';
    END IF;
  END IF;

  IF ch.is_final THEN
    SELECT u.display_name INTO aname FROM public.users u WHERE u.id = actor;
    -- Q45: the approver and the approval date of the record come from this approval (the N/A approver of a permit is not typed)
    IF r.register_key = 'permits_hse' AND lower(coalesce(r.data ->> 'status', '')) = 'n/a' THEN
      UPDATE public.register_records SET data = data || jsonb_build_object('na_approved_by', aname) WHERE id = p_record;
    END IF;
    UPDATE public.register_records SET is_current = false WHERE entity_id = r.entity_id AND id <> p_record AND is_current;
    UPDATE public.register_records SET state = 'approved', current_level = n, approved_at = now(), approved_by = actor, is_current = true, ball_in_court_user_id = NULL,
      level_opened_at = NULL, self_approval = self WHERE id = p_record;
    PERFORM public.reg_apply(p_record);                                         -- the typed table first: the task's calculations read it
    unlocked := public.reg_complete_task(p_record, actor, coalesce(p_stepup, false), self);
  ELSE
    PERFORM public.reg_open_level(p_record, ch.next_level, NULL);
    FOR h IN SELECT e.user_id FROM public.reg_eligible(p_record, public.wf_kind(n, ch.next_level)) e WHERE e.user_id <> actor LIMIT 20 LOOP
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'A register record waits for you', public.reg_label(p_record), p_record);
    END LOOP;
  END IF;
  UPDATE public.register_records SET version = version + 1, updated_at = now() WHERE id = p_record;

  PERFORM public.reg_audit('register_record_' || p_action, p_record, before,
    public.reg_snap(p_record) || jsonb_build_object('skipped_levels', to_jsonb(ch.skipped), 'self_approval_flag', self), p_note);
  FOREACH sk IN ARRAY ch.skipped LOOP
    PERFORM public.reg_audit('register_record_auto_skip', p_record, jsonb_build_object('level', sk, 'holder', actor),
      jsonb_build_object('level', sk, 'skipped', true, 'reason', 'same holder', 'self_approval', self), 'level skipped: same holder');
  END LOOP;

  RETURN jsonb_build_object('step_ids', to_jsonb(step_ids), 'skipped_levels', to_jsonb(ch.skipped), 'unlocked_task_ids', to_jsonb(unlocked));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The application audit row (owner, REVOKE and GRANT of both functions stay: CREATE OR REPLACE keeps them, 9465)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('execution_source_applied', 'register', NULL,
        jsonb_build_object('catalogue', 'ExecSource', 'registers', ARRAY['gecol', 'hlc'], 'guard', 'external skips the workflow levels at submit'),
        'Owner decision 2026-12-04: Internal / External source of the power and fiber registers (migration 9550).');
