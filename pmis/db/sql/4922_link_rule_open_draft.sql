-- 4922_link_rule_open_draft: Q7, a link trigger that opens a draft in another register (contract 0.15.3905). Additive.
-- Mirror: db/sql/4922_link_rule_open_draft.sql (kept identical to prisma/migrations/4922_link_rule_open_draft/migration.sql).
--
-- Choice: the link triggers of 0629 only propose a new version of a linked record. This adds a second action on the same table (no new table, role, policy or
-- permission key): when a record of register S is APPROVED, a rule on a declared link of register D to S opens ONE entry draft in D (an ordinary entry, made with
-- fa_new_draft, which tells the entry holders of D), carrying the back link to the approved record and the mapped fields. A draft is never submitted or approved.
--   1. link_triggers gains action_kind ('propose_change' today's behaviour, or 'open_draft'), event_kind ('approved'; Q6 widens it) and params (record_type,
--      map [{from,to}] of up to 20 text, number, date or yes_no pairs of the same type, daily_cap 1..200, default 50). source_field and target_field become
--      nullable for open_draft only (a CHECK keeps them required for propose_change). One open_draft rule per link (partial unique index). Off by default.
--   2. link_rule_save (System Admin, reason, audit): the static loop check refuses a rule that closes a loop of registers (S to D to ... to S, or S = D), at most
--      5 enabled rules per source register.
--   3. link_rule_open_drafts(record) runs from reg_link_fills_apply (the existing AFTER UPDATE OF state trigger on register_records, patched in place: no new row
--      trigger, the budget is unchanged). It costs one EXISTS when no rule is on. Per rule it writes at most one draft per source record (the journal
--      link_trigger_proposals, unique per rule and version, checked per record), stops at the daily cap, at chain depth 3 and at 5 rules, and runs in its own
--      block: any failure rolls its draft back, writes one audit row and NEVER blocks the approval.
--   4. link_rule_preview is the dry run (writes nothing). link_triggers_json, link_trigger_preview, link_triggers_run (propose_change only) and
--      link_trigger_proposals_json (hides open_draft journal rows) are re-created from 0629 with those additions.
-- Rollback: turn the rule off (nothing else changes). Drafts already opened stay ordinary entries.

ALTER TABLE link_triggers ADD COLUMN IF NOT EXISTS action_kind text NOT NULL DEFAULT 'propose_change' CHECK (action_kind IN ('propose_change', 'open_draft'));
ALTER TABLE link_triggers ADD COLUMN IF NOT EXISTS event_kind text NOT NULL DEFAULT 'approved' CHECK (event_kind IN ('approved'));
ALTER TABLE link_triggers ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE link_triggers ALTER COLUMN source_field DROP NOT NULL;
ALTER TABLE link_triggers ALTER COLUMN target_field DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'link_triggers_fields_by_action' AND conrelid = 'public.link_triggers'::regclass) THEN
    ALTER TABLE link_triggers ADD CONSTRAINT link_triggers_fields_by_action CHECK (action_kind = 'open_draft' OR (source_field IS NOT NULL AND target_field IS NOT NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS link_triggers_one_open_draft ON link_triggers (register_key, field_code) WHERE action_kind = 'open_draft';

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
        'drafts_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND t.action_kind = 'open_draft' AND p.created_at >= date_trunc('day', now())),
        'drafts_total', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND t.action_kind = 'open_draft'),
        'open_proposals', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.status = 'open'))
        ORDER BY t.register_key, t.field_code, t.target_field), '[]'::jsonb)
      FROM public.link_triggers t JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code));
END $$;

CREATE OR REPLACE FUNCTION link_triggers_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t record; r record; n integer; total integer := 0; h record; tr text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'link_triggers' THEN RAISE EXCEPTION 'link_triggers_run: runs only as the link_triggers background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR t IN SELECT x.id, x.register_key, x.field_code, x.target_field, k.target_register FROM public.link_triggers x
           JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.enabled AND x.action_kind = 'propose_change' ORDER BY x.register_key, x.field_code, x.target_field LOOP
    n := 0;
    FOR r IN SELECT * FROM public.link_trigger_pending(t.id) LIMIT 500 LOOP
      INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
      VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, t.target_field, r.before_value, r.after_value)
      ON CONFLICT (trigger_id, source_record) DO NOTHING;
      IF FOUND THEN
        n := n + 1;
        FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
          IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                           AND x.title = 'Proposed update from a linked record') THEN
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
            VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                    'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                    (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('link_trigger_run', 'link_trigger', t.id::text, jsonb_build_object('register', t.register_key, 'field', t.field_code, 'target_field', t.target_field, 'proposals', n),
              'Automatic run of a link trigger: proposals only, no record changed', 'job', 'link_triggers');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION link_trigger_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers t WHERE t.id = p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such trigger.')); END IF;
  IF EXISTS (SELECT 1 FROM public.link_triggers t WHERE t.id = p_id AND t.action_kind = 'open_draft') THEN RETURN public.link_rule_preview(p_id); END IF;
  SELECT count(*) INTO total FROM public.link_trigger_pending(p_id);
  RETURN jsonb_build_object('dry_run', true, 'total', total, 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_code', q.source_code, 'target_register', q.target_register,
      'target_code', q.target_code, 'before', q.before_value, 'after', q.after_value)), '[]'::jsonb) FROM (SELECT * FROM public.link_trigger_pending(p_id) LIMIT 200) q));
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
           WHERE NOT EXISTS (SELECT 1 FROM public.link_triggers lt WHERE lt.id = p.trigger_id AND lt.action_kind = 'open_draft') AND (p_status = 'all' OR p.status = coalesce(p_status, 'open'))
             AND (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a))
           ORDER BY p.created_at DESC LIMIT 200) q), '[]'::jsonb);
END $$;

-- the chain depth of a record: how many open_draft rules led to it (a draft opened by a rule, whose approval opened another, ...)
CREATE OR REPLACE FUNCTION link_rule_depth(p_record uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE ch (rec, d) AS (
    SELECT p_record, 0
    UNION ALL
    SELECT p.source_record, ch.d + 1
      FROM ch JOIN public.link_trigger_proposals p ON p.new_record = ch.rec
      JOIN public.link_triggers x ON x.id = p.trigger_id AND x.action_kind = 'open_draft'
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
        JOIN public.link_triggers x ON x.register_key = k.register_key AND x.field_code = k.field_code AND x.action_kind = 'open_draft' AND x.id IS DISTINCT FROM p_skip)
    SELECT 1 FROM reach WHERE reg = p_origin)
$$;

CREATE OR REPLACE FUNCTION link_rule_save(p_id uuid, p_register text, p_field text, p_params jsonb, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links%ROWTYPE; tid uuid; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; prm jsonb := coalesce(p_params, '{}'::jsonb);
        m jsonb; ft text; tt text; seen text[] := ARRAY[]::text[]; rt text; cap integer; en boolean;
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
  IF jsonb_typeof(prm) <> 'object' OR (CASE WHEN jsonb_typeof(prm) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(prm) q WHERE q NOT IN ('record_type', 'map', 'daily_cap')) ELSE true END) THEN
    errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'Only record_type, map and daily_cap.');
  ELSIF k.register_key IS NOT NULL THEN
    rt := nullif(prm ->> 'record_type', '');
    IF rt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.register_key AND rt = ANY (d.record_types)) THEN
      errs := errs || jsonb_build_object('path', '/params/record_type', 'code', 'invalid', 'message', 'A record type of the register that opens the draft.');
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
  prm := jsonb_strip_nulls(jsonb_build_object('record_type', rt, 'map', coalesce(prm -> 'map', '[]'::jsonb), 'daily_cap', coalesce((prm ->> 'daily_cap')::integer, 50)));
  IF p_id IS NULL THEN
    INSERT INTO public.link_triggers (register_key, field_code, source_field, target_field, enabled, created_by, action_kind, event_kind, params)
    VALUES (k.register_key, k.field_code, NULL, NULL, coalesce(p_enabled, false), public.app_actor(), 'open_draft', 'approved', prm)
    ON CONFLICT (register_key, field_code) WHERE action_kind = 'open_draft' DO NOTHING RETURNING id INTO tid;
    IF tid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/field_code', 'code', 'duplicate', 'message', 'This link already has a draft rule.')))); END IF;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_rule_create', 'link_trigger', tid::text, NULL, after, btrim(p_reason));
  ELSE
    tid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.link_triggers x WHERE x.id = tid;
    UPDATE public.link_triggers x SET params = prm, enabled = coalesce(p_enabled, x.enabled), rev = x.rev + 1, updated_at = now() WHERE x.id = tid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_rule_update', 'link_trigger', tid::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', tid);
END $$;

-- the data a draft would carry for an approved record of the origin register
CREATE OR REPLACE FUNCTION link_rule_draft_data(p_trigger uuid, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.link_triggers%ROWTYPE; s public.register_records%ROWTYPE; dt jsonb; mp record;
BEGIN
  SELECT * INTO t FROM public.link_triggers WHERE id = p_trigger;
  SELECT * INTO s FROM public.register_records WHERE id = p_record;
  dt := jsonb_build_object(t.field_code, s.entity_id::text);
  FOR mp IN SELECT e ->> 'from' AS f, e ->> 'to' AS tf FROM jsonb_array_elements(coalesce(t.params -> 'map', '[]'::jsonb)) e LOOP
    IF s.data -> mp.f IS NOT NULL AND s.data -> mp.f <> 'null'::jsonb AND coalesce(s.data ->> mp.f, '') <> '' THEN dt := dt || jsonb_build_object(mp.tf, s.data -> mp.f); END IF;
  END LOOP;
  RETURN dt;
END $$;

-- the dry run: today's count against the cap, and what the rule would open for the latest approved records of the origin register (nothing is written; a rule
-- acts on approvals made after it is on, never on records approved before)
CREATE OR REPLACE FUNCTION link_rule_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.link_triggers%ROWTYPE; k public.register_links%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO t FROM public.link_triggers x WHERE x.id = p_id AND x.action_kind = 'open_draft';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  SELECT * INTO k FROM public.register_links x WHERE x.register_key = t.register_key AND x.field_code = t.field_code;
  RETURN jsonb_build_object('dry_run', true, 'kind', 'open_draft', 'draft_register', t.register_key, 'origin_register', k.target_register,
    'daily_cap', coalesce((t.params ->> 'daily_cap')::integer, 50),
    'drafts_today', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.created_at >= date_trunc('day', now())),
    'total', (SELECT count(*) FROM public.register_records s WHERE s.register_key = k.target_register AND s.is_current AND s.state = 'approved'),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_code', q.code, 'already_opened', q.opened, 'draft_data', public.link_rule_draft_data(t.id, q.id)) ORDER BY q.approved_at DESC), '[]'::jsonb)
                FROM (SELECT s.id, s.data ->> 'code' AS code, s.approved_at,
                             EXISTS (SELECT 1 FROM public.link_trigger_proposals p JOIN public.register_records v ON v.id = p.source_record
                                      WHERE p.trigger_id = t.id AND v.entity_id = s.entity_id) AS opened
                        FROM public.register_records s WHERE s.register_key = k.target_register AND s.is_current AND s.state = 'approved'
                        ORDER BY s.approved_at DESC NULLS LAST LIMIT 10) q));
END $$;

-- the action: called once per approval of a record (from reg_link_fills_apply). Never raises: a failed rule rolls back its own draft and leaves one audit row.
CREATE OR REPLACE FUNCTION link_rule_open_drafts(p_record uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.register_records%ROWTYPE; t record; d public.register_definitions%ROWTYPE; draft uuid; made integer := 0; cap integer;
BEGIN
  SELECT * INTO n FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND OR n.state <> 'approved' THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.link_triggers x JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
                  WHERE x.enabled AND x.action_kind = 'open_draft' AND x.event_kind = 'approved' AND k.target_register = n.register_key) THEN RETURN 0; END IF;
  BEGIN
    IF public.link_rule_depth(n.id) >= 3 THEN RETURN 0; END IF;
    FOR t IN SELECT x.id, x.register_key, x.field_code, x.params FROM public.link_triggers x
               JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active
              WHERE x.enabled AND x.action_kind = 'open_draft' AND x.event_kind = 'approved' AND k.target_register = n.register_key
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
          -- the draft is opened by the rule, not typed by the approver: the approver need not hold the entry level of the draft's register, so the actor is paused
          -- for this one call (app_ctx_pause, 0069; the same way the legacy HLC migration opens its drafts) and the entry guard of the scope rows is not asked.
          -- The guard and every grant are unchanged; the draft goes to the entry holders as before.
          PERFORM public.app_ctx_pause(true);
          draft := public.fa_new_draft(t.register_key, nullif(t.params ->> 'record_type', ''), n.site_id, n.region_id, public.link_rule_draft_data(t.id, n.id));
          PERFORM public.app_ctx_pause(false);
          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)
          VALUES (t.id, n.id, (SELECT r.entity_id FROM public.register_records r WHERE r.id = draft), draft, t.register_key, t.field_code, NULL, n.entity_id::text, 'applied', draft, now());
        END IF;
        made := made + 1;
      EXCEPTION WHEN OTHERS THEN
        PERFORM public.app_ctx_pause(false);  -- the pause is transaction-local: a failure inside the paused call must not leave the actor paused for the next rule
        BEGIN
          INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
          VALUES ('link_rule_failed', 'link_trigger', t.id::text, jsonb_build_object('source_record', n.id, 'error', left(SQLERRM, 300)),
                  'A link rule could not open its draft; the approval is not affected', 'job', 'link_triggers');
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.app_ctx_pause(false);
    RETURN made;
  END;
  RETURN made;
END $$;

-- the host: the existing approval trigger function calls the action after its fills (patched in place from its live text, idempotent)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.reg_link_fills_apply()'::regprocedure);
  IF position('link_rule_open_drafts' IN def) = 0 THEN
    IF position(E'  END LOOP;\n  RETURN NEW;\nEND' IN def) = 0 THEN RAISE EXCEPTION 'reg_link_fills_apply: the end of the function was not found'; END IF;
    def := replace(def, E'  END LOOP;\n  RETURN NEW;\nEND', E'  END LOOP;\n  PERFORM public.link_rule_open_drafts(NEW.id);\n  RETURN NEW;\nEND');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_rule_depth(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_loops(text, text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_save(uuid, text, text, jsonb, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_draft_data(uuid, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_rule_open_drafts(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_triggers_json() OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_triggers_run() OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_proposals_json(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION link_rule_depth(uuid), link_rule_loops(text, text, uuid), link_rule_save(uuid, text, text, jsonb, boolean, text), link_rule_draft_data(uuid, uuid),
    link_rule_preview(uuid), link_rule_open_drafts(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_rule_depth(uuid), link_rule_loops(text, text, uuid), link_rule_save(uuid, text, text, jsonb, boolean, text), link_rule_draft_data(uuid, uuid),
    link_rule_preview(uuid), link_rule_open_drafts(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION link_rule_save(uuid, text, text, jsonb, boolean, text), link_rule_preview(uuid) TO pmis_app;
  END IF;
END $$;
GRANT SELECT ON public.register_definitions, public.register_fields TO pmis_definer;
