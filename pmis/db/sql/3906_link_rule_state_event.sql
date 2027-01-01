-- 3906_link_rule_state_event: Q6, the link rule event "target state changed" (contract 0.15.3906). Additive. Stacked on 3905 (the same columns).
-- Mirror: db/sql/3906_link_rule_state_event.sql (kept identical to prisma/migrations/3906_link_rule_state_event/migration.sql).
--
-- Choice: the draft rule of 3905 fires when a record of the linked register is approved. This adds the second event: when that record MOVES to a chosen state
-- (entry = returned for correction, in_review, in_approval or voided), the same action opens the same kind of entry draft in the register that holds the link.
--   1. link_triggers.event_kind accepts 'target_state_changed' (its CHECK is re-created); params.to_state names the state. No new column, table, role, policy or key.
--   2. link_rule_save is re-created (same signature) to take event_kind and to_state in params; link_rule_preview samples the records in that state.
--   3. link_rule_state_event(record, old state) is called from doc_record_state_moved, the existing generic AFTER UPDATE OF state trigger on register_records
--      (patched in place from its live text, idempotent): no new row trigger, the budget is unchanged. Same guards as 3905: one draft per rule and record, daily
--      cap, depth 3, 5 rules, its own block so a failure never blocks the change of state, off by default.
-- One draft rule per link still holds: a link has the approved event or the state event, not both. Rollback: switch the rule off.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_event_kind_check' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers DROP CONSTRAINT link_triggers_event_kind_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_event_kind_check' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE public.link_triggers ADD CONSTRAINT link_triggers_event_kind_check CHECK (event_kind IN ('approved', 'target_state_changed'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION link_rule_save(p_id uuid, p_register text, p_field text, p_params jsonb, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links%ROWTYPE; tid uuid; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; prm jsonb := coalesce(p_params, '{}'::jsonb);
        m jsonb; ft text; tt text; seen text[] := ARRAY[]::text[]; rt text; ev text; ts text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF p_id IS NOT NULL THEN
    SELECT x.* INTO k FROM public.register_links x JOIN public.link_triggers t ON t.register_key = x.register_key AND t.field_code = x.field_code
     WHERE t.id = p_id AND t.action_kind = 'open_draft';
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  ELSE
    SELECT * INTO k FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = p_field AND x.is_active;
    IF NOT FOUND THEN errs := errs || jsonb_build_object('path', '/field_code', 'code', 'invalid', 'message', 'A declared, active link of the register that opens the draft.'); END IF;
  END IF;
  IF jsonb_typeof(prm) <> 'object' OR (CASE WHEN jsonb_typeof(prm) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(prm) q WHERE q NOT IN ('record_type', 'map', 'daily_cap', 'event_kind', 'to_state', 'notice_only')) ELSE true END) THEN
    errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'Only event_kind, to_state, record_type, map and daily_cap.');
  ELSIF k.register_key IS NOT NULL THEN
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
    IF rt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.register_key AND rt = ANY (d.record_types)) THEN
      errs := errs || jsonb_build_object('path', '/params/record_type', 'code', 'invalid', 'message', 'A record type of the register that opens the draft.');
    END IF;
    IF prm ? 'notice_only' AND jsonb_typeof(prm -> 'notice_only') <> 'boolean' THEN
      errs := errs || jsonb_build_object('path', '/params/notice_only', 'code', 'invalid', 'message', 'true or false: true sends a notice and opens no draft.');
    END IF;
    IF prm ? 'daily_cap' THEN
      IF jsonb_typeof(prm -> 'daily_cap') <> 'number' OR (prm ->> 'daily_cap') !~ '^[0-9]{1,3}$' OR (prm ->> 'daily_cap')::integer NOT BETWEEN 1 AND 200 THEN
        errs := errs || jsonb_build_object('path', '/params/daily_cap', 'code', 'invalid', 'message', 'A whole number from 1 to 200.');
      END IF;
    END IF;
    IF prm ? 'map' THEN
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
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'From: a text, number, date or yes_no field of the approved register. To: one of the register that opens the draft, not derived, not the link.');
          ELSIF ft <> tt THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'invalid', 'message', 'The two fields of a pair must have the same type.');
          ELSIF (m ->> 'to') = ANY (seen) THEN
            errs := errs || jsonb_build_object('path', '/params/map', 'code', 'duplicate', 'message', 'A field of the draft is filled by one pair only.');
          END IF;
          seen := seen || (m ->> 'to');
        END LOOP;
      END IF;
    END IF;
    IF public.link_rule_loops(k.target_register, k.register_key, p_id) THEN
      errs := errs || jsonb_build_object('path', '/field_code', 'code', 'loop', 'message', 'This rule would close a loop of registers (an approval would open a draft whose approval leads back here).');
    END IF;
  END IF;
  IF jsonb_array_length(errs) = 0 AND k.register_key IS NOT NULL AND coalesce(p_enabled, false) THEN
    IF (SELECT count(*) FROM public.link_triggers x JOIN public.register_links y ON y.register_key = x.register_key AND y.field_code = x.field_code
         WHERE x.action_kind = 'open_draft' AND x.enabled AND y.target_register = k.target_register AND x.id IS DISTINCT FROM p_id) >= 5 THEN
      errs := errs || jsonb_build_object('path', '/enabled', 'code', 'limit', 'message', 'At most 5 enabled rules per approved register.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  prm := jsonb_strip_nulls(jsonb_build_object('record_type', rt, 'to_state', ts, 'notice_only', CASE WHEN (prm ->> 'notice_only') = 'true' THEN true END, 'map', coalesce(prm -> 'map', '[]'::jsonb), 'daily_cap', coalesce((prm ->> 'daily_cap')::integer, 50)));
  IF p_id IS NULL THEN
    INSERT INTO public.link_triggers (register_key, field_code, source_field, target_field, enabled, created_by, action_kind, event_kind, params)
    VALUES (k.register_key, k.field_code, NULL, NULL, coalesce(p_enabled, false), public.app_actor(), 'open_draft', ev, prm)
    ON CONFLICT (register_key, field_code) WHERE action_kind = 'open_draft' DO NOTHING RETURNING id INTO tid;
    IF tid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/field_code', 'code', 'duplicate', 'message', 'This link already has a draft rule.')))); END IF;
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

CREATE OR REPLACE FUNCTION link_rule_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.link_triggers%ROWTYPE; k public.register_links%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO t FROM public.link_triggers x WHERE x.id = p_id AND x.action_kind = 'open_draft';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  SELECT * INTO k FROM public.register_links x WHERE x.register_key = t.register_key AND x.field_code = t.field_code;
  RETURN jsonb_build_object('dry_run', true, 'kind', 'open_draft', 'event_kind', t.event_kind, 'to_state', t.params ->> 'to_state', 'notice_only', coalesce((t.params ->> 'notice_only')::boolean, false), 'draft_register', t.register_key, 'origin_register', k.target_register,
    'daily_cap', coalesce((t.params ->> 'daily_cap')::integer, 50),
    'drafts_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())),
    'total', (SELECT count(*) FROM public.register_records s WHERE s.register_key = k.target_register AND (CASE WHEN t.event_kind = 'approved' THEN s.is_current AND s.state = 'approved' ELSE s.state = t.params ->> 'to_state' END)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_code', q.code, 'already_opened', q.opened, 'draft_data', public.link_rule_draft_data(t.id, q.id)) ORDER BY q.approved_at DESC), '[]'::jsonb)
                FROM (SELECT s.id, s.data ->> 'code' AS code, s.approved_at,
                             EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record
                                      WHERE p.trigger_id = t.id AND v.entity_id = s.entity_id) AS opened
                        FROM public.register_records s WHERE s.register_key = k.target_register AND (CASE WHEN t.event_kind = 'approved' THEN s.is_current AND s.state = 'approved' ELSE s.state = t.params ->> 'to_state' END)
                        ORDER BY s.approved_at DESC NULLS LAST LIMIT 10) q));
END $$;

CREATE OR REPLACE FUNCTION link_rule_state_event(p_record uuid, p_old text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.register_records%ROWTYPE; t record; d public.register_definitions%ROWTYPE; draft uuid; made integer := 0; cap integer;
BEGIN
  SELECT * INTO n FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND OR n.state = p_old OR n.state NOT IN ('entry', 'in_review', 'in_approval', 'voided') THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers x JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
                  WHERE x.enabled AND x.action_kind = 'open_draft' AND x.event_kind = 'target_state_changed' AND x.params ->> 'to_state' = n.state AND k.target_register = n.register_key) THEN RETURN 0; END IF;
  BEGIN
    IF public.link_rule_depth(n.id) >= 3 THEN RETURN 0; END IF;
    FOR t IN SELECT x.id, x.register_key, x.field_code, x.params FROM public.link_triggers x
               JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
              WHERE x.enabled AND x.action_kind = 'open_draft' AND x.event_kind = 'target_state_changed' AND x.params ->> 'to_state' = n.state AND k.target_register = n.register_key
              ORDER BY x.created_at, x.id LIMIT 5 LOOP
      BEGIN
        cap := least(greatest(coalesce((t.params ->> 'daily_cap')::integer, 50), 1), 200);
        IF EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record WHERE p.trigger_id = t.id AND v.entity_id = n.entity_id) THEN CONTINUE; END IF;
        IF (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())) >= cap THEN CONTINUE; END IF;
        SELECT * INTO d FROM public.register_definitions x WHERE x.register_key = t.register_key;
        IF NOT FOUND OR (d.site_scoped AND n.site_id IS NULL) THEN CONTINUE; END IF;
        IF coalesce((t.params ->> 'notice_only')::boolean, false) THEN
          -- notice only: no draft; the entry holders of the register that holds the link get one in-app notice. The journal row (no new record) keeps once per rule and record and the daily cap.
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, n.entity_id, n.id, t.register_key, t.field_code, NULL, n.entity_id::text, 'applied', NULL, now());
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
          SELECT DISTINCT h.user_id, 'in_app', 'alert_rule', 'A linked record needs your attention',
                 'A linked record in ' || n.register_key || ' (' || coalesce(n.data ->> 'code', n.register_key) || ') reached the event of a link rule of ' || t.register_key || '. Nothing was created.', '/link-proposals',
                 (SELECT x.module_key FROM public.register_definitions x WHERE x.register_key = t.register_key)
            FROM public.reg_entry_holders(t.register_key, n.region_id) h;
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
                  'A link rule could not open its draft; the change of state is not affected', 'job', 'link_triggers');
        EXCEPTION WHEN OTHERS THEN RAISE WARNING 'p1 swallowed-error audit: %', SQLERRM;
        END;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN made;
  END;
  RETURN made;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.doc_record_state_moved()'::regprocedure);
  IF position('link_rule_state_event' IN def) = 0 THEN
    IF position('  RETURN NULL;' || chr(10) || 'END' IN def) = 0 THEN RAISE EXCEPTION 'doc_record_state_moved: the end of the function was not found'; END IF;
    def := regexp_replace(def, '(.*)' || chr(10) || '  RETURN NULL;' || chr(10) || 'END', '\1' || chr(10) || '  PERFORM public.link_rule_state_event(NEW.id, OLD.state);' || chr(10) || '  RETURN NULL;' || chr(10) || 'END');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_rule_state_event(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION link_rule_state_event(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_rule_state_event(uuid, text) TO pmis_definer;
END $$;
