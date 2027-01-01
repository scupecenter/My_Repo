-- 3907_link_rule_notice_upload: the two remaining link rule actions (REG-NEW-TRIG-CHAIN, contract 0.15.3907). Additive.
-- Stacked on 3905 (open_draft) and 3906 (the state event). Mirror: db/sql/3907_link_rule_notice_upload.sql (kept identical to
-- prisma/migrations/3907_link_rule_notice_upload/migration.sql).
--
-- Choice: the chain design of the link rules has three actions. 3905/3906 built open_draft; this adds the two that were left:
--   * notice (notice-only): on the event, the entry holders of the register that holds the link are told (one in_app notice
--     each, at most 20), naming the record that fired. No draft, no record written. Once per rule and record, daily cap.
--   * require_upload: the same entry draft as open_draft (back link, mapped fields), but the draft cannot leave entry until a
--     file is uploaded to its documents (p5_record_rules, patched in place: 422 upload_required). The submit block follows the
--     journal, so switching the rule off later does not unlock drafts already opened; voiding or deleting the draft is untouched.
--   1. link_triggers.action_kind accepts notice and require_upload (its CHECK is re-created); the fields-by-action CHECK treats
--      them like open_draft (no source_field or target_field). One draft-opening rule per link now spans open_draft and
--      require_upload (the partial unique index is re-created); a notice rule is its own one-per-link index. No new table,
--      column, role, policy or permission key.
--   2. link_rule_save (same signature) takes action_kind in params (open_draft default). A notice rule refuses record_type and
--      map. The kind of a rule never changes on update. Loop check and the 5-enabled limit span open_draft and require_upload.
--   3. link_rule_open_drafts and link_rule_state_event run the three actions with the 3905 guards: once per rule and record,
--      daily cap, chain depth 3 (draft kinds), at most 5 rules, its own block so a failure writes one link_rule_failed audit
--      row and never blocks the approval or the change of state. link_rule_depth and link_rule_loops count both draft kinds.
--   4. link_rule_preview (dry run, writes nothing), link_trigger_preview, link_triggers_json (notices_today next to
--      drafts_today and drafts_total) and link_trigger_proposals_json (the journal rows of the three kinds stay off the
--      proposals list) are re-created with those additions.
-- Rollback per rule: switch it off. Notices already sent stay sent; drafts already opened stay ordinary entries (their upload
-- requirement stays, it is a property of the opened draft).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_action_kind_check' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers DROP CONSTRAINT link_triggers_action_kind_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_action_kind_check' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers ADD CONSTRAINT link_triggers_action_kind_check CHECK (action_kind IN ('propose_change', 'open_draft', 'notice', 'require_upload'));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_fields_by_action' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers DROP CONSTRAINT link_triggers_fields_by_action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_fields_by_action' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers ADD CONSTRAINT link_triggers_fields_by_action CHECK (action_kind IN ('open_draft', 'notice', 'require_upload') OR (source_field IS NOT NULL AND target_field IS NOT NULL));
  END IF;
END $$;
DROP INDEX IF EXISTS link_triggers_one_open_draft;
CREATE UNIQUE INDEX IF NOT EXISTS link_triggers_one_open_draft ON link_triggers (register_key, field_code) WHERE action_kind IN ('open_draft', 'require_upload');
CREATE UNIQUE INDEX IF NOT EXISTS link_triggers_one_notice ON link_triggers (register_key, field_code) WHERE action_kind = 'notice';

CREATE OR REPLACE FUNCTION link_rule_save(p_id uuid, p_register text, p_field text, p_params jsonb, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links%ROWTYPE; tid uuid; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; prm jsonb := coalesce(p_params, '{}'::jsonb);
        m jsonb; ft text; tt text; seen text[] := ARRAY[]::text[]; rt text; ev text; ts text; ak text; ak_old text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  ak := coalesce(nullif(prm ->> 'action_kind', ''), 'open_draft');
  IF p_id IS NOT NULL THEN
    SELECT t.action_kind INTO ak_old FROM public.link_triggers t WHERE t.id = p_id AND t.action_kind IN ('open_draft', 'notice', 'require_upload');
    IF ak_old IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
    IF nullif(prm ->> 'action_kind', '') IS NOT NULL AND nullif(prm ->> 'action_kind', '') <> ak_old THEN errs := errs || jsonb_build_object('path', '/params/action_kind', 'code', 'invalid', 'message', 'The kind of a rule does not change; make a new rule.'); END IF;
    ak := ak_old;
    SELECT x.* INTO k FROM public.register_links x JOIN public.link_triggers t ON t.register_key = x.register_key AND t.field_code = x.field_code
     WHERE t.id = p_id AND t.action_kind IN ('open_draft', 'notice', 'require_upload');
  ELSE
    SELECT * INTO k FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = p_field AND x.is_active;
    IF NOT FOUND THEN errs := errs || jsonb_build_object('path', '/field_code', 'code', 'invalid', 'message', 'A declared, active link of the register that holds the rule.'); END IF;
  END IF;
  IF jsonb_typeof(prm) <> 'object' OR (CASE WHEN jsonb_typeof(prm) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(prm) q WHERE q NOT IN ('action_kind', 'record_type', 'map', 'daily_cap', 'event_kind', 'to_state')) ELSE true END) THEN
    errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'Only action_kind, event_kind, to_state, record_type, map and daily_cap.');
  ELSIF k.register_key IS NOT NULL THEN
    IF ak NOT IN ('open_draft', 'notice', 'require_upload') THEN
      errs := errs || jsonb_build_object('path', '/params/action_kind', 'code', 'invalid', 'message', 'open_draft, notice or require_upload.');
    END IF;
    rt := nullif(prm ->> 'record_type', '');
    ev := coalesce(nullif(prm ->> 'event_kind', ''), 'approved');
    ts := nullif(prm ->> 'to_state', '');
    IF ev NOT IN ('approved', 'target_state_changed') THEN
      errs := errs || jsonb_build_object('path', '/params/event_kind', 'code', 'invalid', 'message', 'approved or target_state_changed.');
    ELSIF ev = 'target_state_changed' AND (ts IS NULL OR ts NOT IN ('entry', 'in_review', 'in_approval', 'voided')) THEN
      errs := errs || jsonb_build_object('path', '/params/to_state', 'code', 'invalid', 'message', 'The state the linked record moves to: entry (returned), in_review, in_approval or voided. For approved use the event approved.');
    ELSIF ev = 'approved' AND ts IS NOT NULL THEN
      errs := errs || jsonb_build_object('path', '/params/to_state', 'code', 'invalid', 'message', 'to_state belongs to the event target_state_changed.');
    END IF;
    IF ak = 'notice' AND (rt IS NOT NULL OR (prm ? 'map' AND jsonb_typeof(prm -> 'map') = 'array' AND jsonb_array_length(prm -> 'map') > 0)) THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'A notice rule opens no draft: record_type and map stay empty.');
    END IF;
    IF rt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.register_key AND rt = ANY (d.record_types)) THEN
      errs := errs || jsonb_build_object('path', '/params/record_type', 'code', 'invalid', 'message', 'A record type of the register that opens the draft.');
    END IF;
    IF prm ? 'daily_cap' THEN
      IF jsonb_typeof(prm -> 'daily_cap') <> 'number' OR (prm ->> 'daily_cap') !~ '^[0-9]{1,3}$' OR (prm ->> 'daily_cap')::integer NOT BETWEEN 1 AND 200 THEN
        errs := errs || jsonb_build_object('path', '/params/daily_cap', 'code', 'invalid', 'message', 'A whole number from 1 to 200.');
      END IF;
    END IF;
    IF ak <> 'notice' AND prm ? 'map' THEN
      IF jsonb_typeof(prm -> 'map') <> 'array' OR jsonb_array_length(prm -> 'map') > 20 THEN
        errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'A list of at most 20 pairs.');
      ELSE
        FOR m IN SELECT e FROM jsonb_array_elements(prm -> 'map') e LOOP
          IF jsonb_typeof(m) <> 'object' OR coalesce(m ->> 'from', '') = '' OR coalesce(m ->> 'to', '') = '' THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'Each pair has from and to.');
            CONTINUE;
          END IF;
          SELECT f.field_type INTO ft FROM public.register_fields f WHERE f.register_key = k.target_register AND f.code = m ->> 'from' AND f.is_active
             AND f.field_type IN ('text', 'number', 'date', 'yes_no');
          SELECT f.field_type INTO tt FROM public.register_fields f WHERE f.register_key = k.register_key AND f.code = m ->> 'to' AND f.is_active AND NOT f.derived
             AND f.field_type IN ('text', 'number', 'date', 'yes_no') AND f.code <> k.field_code;
          IF ft IS NULL OR tt IS NULL THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'From: a text, number, date or yes_no field of the linked register. To: one of the register that opens the draft, not derived, not the link.');
          ELSIF ft <> tt THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'The two fields of a pair must have the same type.');
          ELSIF (m ->> 'to') = ANY (seen) THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'duplicate', 'message', 'A field of the draft is filled by one pair only.');
          END IF;
          seen := seen || (m ->> 'to');
        END LOOP;
      END IF;
    END IF;
    IF ak IN ('open_draft', 'require_upload') AND public.link_rule_loops(k.target_register, k.register_key, p_id) THEN
      errs := errs || jsonb_build_object('path', '/field_code', 'code', 'loop', 'message', 'This rule would close a loop of registers (an approval would open a draft whose approval leads back here).');
    END IF;
  END IF;
  IF jsonb_array_length(errs) = 0 AND k.register_key IS NOT NULL AND coalesce(p_enabled, false) THEN
    IF (SELECT count(*) FROM public.link_triggers x JOIN public.register_links y ON y.register_key = x.register_key AND y.field_code = x.field_code
         WHERE x.action_kind IN ('open_draft', 'notice', 'require_upload') AND x.enabled AND y.target_register = k.target_register AND x.id IS DISTINCT FROM p_id) >= 5 THEN
      errs := errs || jsonb_build_object('path', '/enabled', 'code', 'limit', 'message', 'At most 5 enabled rules per linked register.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  prm := jsonb_strip_nulls(jsonb_build_object('record_type', CASE WHEN ak = 'notice' THEN NULL ELSE rt END, 'to_state', ts, 'map', CASE WHEN ak = 'notice' THEN '[]'::jsonb ELSE coalesce(prm -> 'map', '[]'::jsonb) END, 'daily_cap', coalesce((prm ->> 'daily_cap')::integer, 50)));
  IF p_id IS NULL THEN
    IF ak = 'notice' THEN
      INSERT INTO public.link_triggers (register_key, field_code, source_field, target_field, enabled, created_by, action_kind, event_kind, params)
      VALUES (k.register_key, k.field_code, NULL, NULL, coalesce(p_enabled, false), public.app_actor(), 'notice', ev, prm)
      ON CONFLICT (register_key, field_code) WHERE action_kind = 'notice' DO NOTHING RETURNING id INTO tid;
      IF tid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/field_code', 'code', 'duplicate', 'message', 'This link already has a notice rule.')))); END IF;
    ELSE
      INSERT INTO public.link_triggers (register_key, field_code, source_field, target_field, enabled, created_by, action_kind, event_kind, params)
      VALUES (k.register_key, k.field_code, NULL, NULL, coalesce(p_enabled, false), public.app_actor(), ak, ev, prm)
      ON CONFLICT (register_key, field_code) WHERE action_kind IN ('open_draft', 'require_upload') DO NOTHING RETURNING id INTO tid;
      IF tid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/field_code', 'code', 'duplicate', 'message', 'This link already has a draft rule.')))); END IF;
    END IF;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_rule_create', 'link_trigger', tid::text, NULL, after, btrim(p_reason));
  ELSE
    tid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.link_triggers x WHERE x.id = tid;
    UPDATE public.link_triggers x SET params = prm, event_kind = ev, enabled = coalesce(p_enabled, x.enabled), rev = x.rev + 1, updated_at = now() WHERE x.id = tid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_rule_update', 'link_trigger', tid::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', tid);
END $$;

-- the action on approval: notice, require_upload or open_draft. Called once per approval of a record (from reg_link_fills_apply).
-- Never raises: a failed rule rolls back its own work and leaves one audit row.
CREATE OR REPLACE FUNCTION link_rule_open_drafts(p_record uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.register_records%ROWTYPE; t record; d public.register_definitions%ROWTYPE; draft uuid; made integer := 0; cap integer; h record;
BEGIN
  SELECT * INTO n FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND OR n.state <> 'approved' THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers x JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
                  WHERE x.enabled AND x.action_kind IN ('open_draft', 'notice', 'require_upload') AND x.event_kind = 'approved' AND k.target_register = n.register_key) THEN RETURN 0; END IF;
  BEGIN
    IF public.link_rule_depth(n.id) >= 3 THEN RETURN 0; END IF;
    FOR t IN SELECT x.id, x.register_key, x.field_code, x.params, x.action_kind FROM public.link_triggers x
               JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
              WHERE x.enabled AND x.action_kind IN ('open_draft', 'notice', 'require_upload') AND x.event_kind = 'approved' AND k.target_register = n.register_key
              ORDER BY x.created_at, x.id LIMIT 5 LOOP
      BEGIN
        cap := least(greatest(coalesce((t.params ->> 'daily_cap')::integer, 50), 1), 200);
        IF EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record WHERE p.trigger_id = t.id AND v.entity_id = n.entity_id) THEN CONTINUE; END IF;
        IF (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())) >= cap THEN CONTINUE; END IF;
        SELECT * INTO d FROM public.register_definitions x WHERE x.register_key = t.register_key;
        IF NOT FOUND OR (d.site_scoped AND n.site_id IS NULL) THEN CONTINUE; END IF;
        IF t.action_kind = 'notice' THEN
          FOR h IN SELECT e.user_id FROM public.reg_entry_holders(t.register_key, CASE WHEN d.site_scoped THEN n.region_id END) e LIMIT 20 LOOP
            PERFORM public.reg_notify(h.user_id, 'link_rule', 'A linked record was approved',
              coalesce(n.data ->> 'code', n.entity_id::text) || ' (' || n.register_key || ') was approved; it is linked to ' || t.register_key || ' through ' || t.field_code || '.', n.id);
          END LOOP;
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, n.entity_id, n.id, t.register_key, t.field_code, NULL, 'notice', 'applied', NULL, now());
        ELSE
          draft := public.fa_new_draft(t.register_key, nullif(t.params ->> 'record_type', ''), n.site_id, n.region_id, public.link_rule_draft_data(t.id, n.id));
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, (SELECT r.entity_id FROM public.register_records r WHERE r.id = draft), draft, t.register_key, t.field_code, NULL, n.entity_id::text, 'applied', draft, now());
        END IF;
        made := made + 1;
      EXCEPTION WHEN OTHERS THEN
        BEGIN
          INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
          VALUES ('link_rule_failed', 'link_trigger', t.id::text, jsonb_build_object('source_record', n.id, 'error', left(SQLERRM, 300)),
                  'A link rule could not run its action; the approval is not affected', 'job', 'link_triggers');
        EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM;
        END;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN made;
  END;
  RETURN made;
END $$;

-- the action on a move to the chosen state (from doc_record_state_moved): same actions and guards as on approval.
CREATE OR REPLACE FUNCTION link_rule_state_event(p_record uuid, p_old text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.register_records%ROWTYPE; t record; d public.register_definitions%ROWTYPE; draft uuid; made integer := 0; cap integer; h record;
BEGIN
  SELECT * INTO n FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND OR n.state = p_old OR n.state NOT IN ('entry', 'in_review', 'in_approval', 'voided') THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers x JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
                  WHERE x.enabled AND x.action_kind IN ('open_draft', 'notice', 'require_upload') AND x.event_kind = 'target_state_changed' AND x.params ->> 'to_state' = n.state AND k.target_register = n.register_key) THEN RETURN 0; END IF;
  BEGIN
    IF public.link_rule_depth(n.id) >= 3 THEN RETURN 0; END IF;
    FOR t IN SELECT x.id, x.register_key, x.field_code, x.params, x.action_kind FROM public.link_triggers x
               JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
              WHERE x.enabled AND x.action_kind IN ('open_draft', 'notice', 'require_upload') AND x.event_kind = 'target_state_changed' AND x.params ->> 'to_state' = n.state AND k.target_register = n.register_key
              ORDER BY x.created_at, x.id LIMIT 5 LOOP
      BEGIN
        cap := least(greatest(coalesce((t.params ->> 'daily_cap')::integer, 50), 1), 200);
        IF EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record WHERE p.trigger_id = t.id AND v.entity_id = n.entity_id) THEN CONTINUE; END IF;
        IF (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())) >= cap THEN CONTINUE; END IF;
        SELECT * INTO d FROM public.register_definitions x WHERE x.register_key = t.register_key;
        IF NOT FOUND OR (d.site_scoped AND n.site_id IS NULL) THEN CONTINUE; END IF;
        IF t.action_kind = 'notice' THEN
          FOR h IN SELECT e.user_id FROM public.reg_entry_holders(t.register_key, CASE WHEN d.site_scoped THEN n.region_id END) e LIMIT 20 LOOP
            PERFORM public.reg_notify(h.user_id, 'link_rule', 'A linked record moved to ' || n.state,
              coalesce(n.data ->> 'code', n.entity_id::text) || ' (' || n.register_key || ') moved to ' || n.state || '; it is linked to ' || t.register_key || ' through ' || t.field_code || '.', n.id);
          END LOOP;
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, n.entity_id, n.id, t.register_key, t.field_code, NULL, 'notice', 'applied', NULL, now());
        ELSE
          draft := public.fa_new_draft(t.register_key, nullif(t.params ->> 'record_type', ''), n.site_id, n.region_id, public.link_rule_draft_data(t.id, n.id));
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, (SELECT r.entity_id FROM public.register_records r WHERE r.id = draft), draft, t.register_key, t.field_code, NULL, n.entity_id::text, 'applied', draft, now());
        END IF;
        made := made + 1;
      EXCEPTION WHEN OTHERS THEN
        BEGIN
          INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
          VALUES ('link_rule_failed', 'link_trigger', t.id::text, jsonb_build_object('source_record', n.id, 'error', left(SQLERRM, 300)),
                  'A link rule could not run its action; the change of state is not affected', 'job', 'link_triggers');
        EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM;
        END;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN made;
  END;
  RETURN made;
END $$;

-- the chain depth of a record: how many draft-opening rules led to it (both draft kinds count)
CREATE OR REPLACE FUNCTION link_rule_depth(p_record uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE ch (rec, d) AS (
    SELECT p_record, 0
    UNION ALL
    SELECT p.source_record, ch.d + 1
      FROM ch JOIN public.link_trigger_proposals p ON p.new_record = ch.rec
      JOIN public.link_triggers x ON x.id = p.trigger_id AND x.action_kind IN ('open_draft', 'require_upload')
     WHERE ch.d < 6)
  SELECT max(d) FROM ch
$$;

-- the static loop check: would a rule that opens drafts in p_draft_register from approvals of p_origin_register close a loop?
CREATE OR REPLACE FUNCTION link_rule_loops(p_origin text, p_draft text, p_skip uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_origin = p_draft OR EXISTS (
    WITH RECURSIVE reach (reg) AS (
      SELECT p_draft
      UNION
      SELECT x.register_key FROM reach r
        JOIN public.register_links k ON k.target_register = r.reg AND k.is_active
        JOIN public.link_triggers x ON x.register_key = k.register_key AND x.field_code = k.field_code AND x.action_kind IN ('open_draft', 'require_upload') AND x.id IS DISTINCT FROM p_skip)
    SELECT 1 FROM reach WHERE reg = p_origin)
$$;

-- the dry run: today's count against the cap, and what the rule would do for the latest records of the linked register (nothing is written)
CREATE OR REPLACE FUNCTION link_rule_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.link_triggers%ROWTYPE; k public.register_links%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO t FROM public.link_triggers x WHERE x.id = p_id AND x.action_kind IN ('open_draft', 'notice', 'require_upload');
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  SELECT * INTO k FROM public.register_links x WHERE x.register_key = t.register_key AND x.field_code = t.field_code;
  RETURN jsonb_build_object('dry_run', true, 'kind', t.action_kind, 'event_kind', t.event_kind, 'to_state', t.params ->> 'to_state', 'draft_register', t.register_key, 'origin_register', k.target_register,
    'daily_cap', coalesce((t.params ->> 'daily_cap')::integer, 50),
    'drafts_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())),
    'total', (SELECT count(*) FROM public.register_records s WHERE s.register_key = k.target_register AND (CASE WHEN t.event_kind = 'approved' THEN s.is_current AND s.state = 'approved' ELSE s.state = t.params ->> 'to_state' END)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_code', q.code, 'already_opened', q.opened, 'draft_data', CASE WHEN t.action_kind = 'notice' THEN NULL::jsonb ELSE public.link_rule_draft_data(t.id, q.id) END) ORDER BY q.approved_at DESC), '[]'::jsonb)
                FROM (SELECT s.id, s.data ->> 'code' AS code, s.approved_at,
                             EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record
                                      WHERE p.trigger_id = t.id AND v.entity_id = s.entity_id) AS opened
                        FROM public.register_records s WHERE s.register_key = k.target_register AND (CASE WHEN t.event_kind = 'approved' THEN s.is_current AND s.state = 'approved' ELSE s.state = t.params ->> 'to_state' END)
                        ORDER BY s.approved_at DESC NULLS LAST LIMIT 10) q));
END $$;

CREATE OR REPLACE FUNCTION link_trigger_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers t WHERE t.id = p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such trigger.')); END IF;
  IF EXISTS (SELECT 1 FROM public.link_triggers t WHERE t.id = p_id AND t.action_kind IN ('open_draft', 'notice', 'require_upload')) THEN RETURN public.link_rule_preview(p_id); END IF;
  SELECT count(*) INTO total FROM public.link_trigger_pending(p_id);
  RETURN jsonb_build_object('dry_run', true, 'total', total, 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_code', q.source_code, 'target_register', q.target_register,
      'target_code', q.target_code, 'before', q.before_value, 'after', q.after_value)), '[]'::jsonb) FROM (SELECT * FROM public.link_trigger_pending(p_id) LIMIT 200) q));
END $$;

CREATE OR REPLACE FUNCTION link_triggers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', k.register_key, 'field_code', k.field_code, 'target_register', k.target_register,
        'source_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.register_key AND NOT f.derived AND f.field_type IN ('date', 'list', 'list_code')),
        'draft_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.register_key AND NOT f.derived AND f.is_active AND f.field_type IN ('text', 'number', 'date', 'yes_no')),
        'origin_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.target_register AND f.is_active AND f.field_type IN ('text', 'number', 'date', 'yes_no')),
        'draft_types', (SELECT coalesce(to_jsonb(d.record_types), '[]'::jsonb) FROM public.register_definitions d WHERE d.register_key = k.register_key),
        'target_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.target_register AND NOT f.derived AND f.field_type IN ('date', 'list', 'list_code'))
      ) ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k WHERE k.is_active),
    'triggers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'register_key', t.register_key, 'field_code', t.field_code, 'target_register', k.target_register,
        'source_field', t.source_field, 'target_field', t.target_field, 'enabled', t.enabled, 'rev', t.rev,
        'action_kind', t.action_kind, 'event_kind', t.event_kind, 'params', t.params, 'source_register', k.target_register,
        'drafts_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND t.action_kind IN ('open_draft', 'require_upload') AND p.created_at >= date_trunc('day', now())),
        'drafts_total', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND t.action_kind IN ('open_draft', 'require_upload')),
        'notices_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND t.action_kind = 'notice' AND p.created_at >= date_trunc('day', now())),
        'open_proposals', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.status = 'open'))
        ORDER BY t.register_key, t.field_code, t.target_field), '[]'::jsonb)
      FROM public.link_triggers t JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code));
END $$;

CREATE OR REPLACE FUNCTION link_trigger_proposals_json(p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status, 'target_register', q.target_register, 'target_record', q.target_record,
        'target_version', q.version_no, 'target_code', q.tcode, 'target_field', q.target_field, 'before', q.before_value, 'after', q.after_value, 'created_at', q.created_at,
        'closed_at', q.closed_at, 'new_record', q.new_record) ORDER BY q.created_at DESC, q.id)
    FROM (SELECT p.*, g.version AS version_no, g.data ->> 'code' AS tcode FROM public.link_trigger_proposals p JOIN public.register_records g ON g.id = p.target_record
           WHERE NOT EXISTS (SELECT 1 FROM public.link_triggers lt WHERE lt.id = p.trigger_id AND lt.action_kind IN ('open_draft', 'notice', 'require_upload')) AND (p_status = 'all' OR p.status = coalesce(p_status, 'open'))
             AND (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a))
           ORDER BY p.created_at DESC LIMIT 200) q), '[]'::jsonb);
END $$;

-- the require_upload submit block: a draft opened by such a rule does not leave entry until a file is uploaded to its documents
-- (p5_record_rules, the house submit validation of 0056, patched in place from its live text, anchored, idempotent)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.p5_record_rules()'::regprocedure);
  IF position('link_rule_upload_required' IN def) = 0 THEN
    IF position('IF OLD.state = ''entry'' THEN' IN def) = 0 THEN RAISE EXCEPTION 'p5_record_rules: the entry block was not found'; END IF;
    def := replace(def, 'IF OLD.state = ''entry'' THEN',
      E'IF OLD.state = ''entry'' THEN\n    -- link_rule_upload_required (3907): a draft opened by a require_upload link rule is submitted only with an uploaded file\n    IF EXISTS (SELECT 1 FROM public.link_trigger_proposals jp JOIN public.link_triggers jt ON jt.id = jp.trigger_id WHERE jp.new_record = NEW.id AND jt.action_kind = ''require_upload'')\n       AND NOT EXISTS (SELECT 1 FROM public.document_slots ds JOIN public.document_files df ON df.slot_id = ds.id WHERE ds.register_entity_id = NEW.entity_id AND df.is_current AND df.withdrawn_at IS NULL AND df.superseded_by IS NULL) THEN\n      errs := errs || public.reg_err_item(''/data'', ''upload_required'', ''A link rule opened this record and requires an upload: attach a file to its documents before submitting.'');\n    END IF;');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_rule_depth(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_loops(text, text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_save(uuid, text, text, jsonb, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_open_drafts(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_state_event(uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION link_triggers_json() OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_proposals_json(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION link_rule_depth(uuid), link_rule_loops(text, text, uuid), link_rule_save(uuid, text, text, jsonb, boolean, text),
    link_rule_preview(uuid), link_rule_open_drafts(uuid), link_rule_state_event(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_rule_depth(uuid), link_rule_loops(text, text, uuid), link_rule_save(uuid, text, text, jsonb, boolean, text),
    link_rule_preview(uuid), link_rule_open_drafts(uuid), link_rule_state_event(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION link_rule_save(uuid, text, text, jsonb, boolean, text), link_rule_preview(uuid) TO pmis_app;
  END IF;
END $$;
