-- 4119_link_trigger_state_watch: TRG-PROP-1 (triggers review gap C.1, decision E.1): a link trigger can also watch the state of the records its link
-- points to. When the current version of a linked target is voided (a void, reject or cancel of the target), the daily run writes one proposal
-- (kind target_state, before approved, after voided) and tells the entry holders of the target row. Notify and propose only; nothing is written
-- to any record. Per trigger, OFF by default (watch_state false). Additive.
-- Mirror: db/sql/4119_link_trigger_state_watch.sql (kept identical to prisma/migrations/4119_link_trigger_state_watch/migration.sql).
--
--   1. link_triggers.watch_state (default false) and link_trigger_proposals.kind ('value' as before, or 'target_state').
--   2. link_trigger_state_pending(p_trigger): approved current source rows whose link points at a target whose current version is voided, with no
--      proposal yet (the proposal is unique per trigger and source version). Mirrors link_trigger_pending (0628).
--   3. link_triggers_run (0628 text plus the second loop): for every enabled trigger with watch_state, the state proposals and one in-app notice per
--      entry holder of the target row ('A linked record was voided or cancelled'). The value loop is unchanged.
--   4. link_trigger_save gains p_watch_state (8th parameter, the old 7-parameter signature is dropped; the API passes it). link_triggers_json and
--      link_trigger_proposals_json carry watch_state and kind. A state proposal is dismissed, never applied (a voided target takes no new version).
-- No grant, role or permission change (the functions keep their owners and grants). data_reset_plan() is unchanged (triggers KEEP, proposals LOG).
-- Idempotent.

ALTER TABLE public.link_triggers ADD COLUMN IF NOT EXISTS watch_state boolean NOT NULL DEFAULT false;
ALTER TABLE public.link_trigger_proposals ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'value';
ALTER TABLE public.link_trigger_proposals DROP CONSTRAINT IF EXISTS link_trigger_proposals_kind_check;
ALTER TABLE public.link_trigger_proposals ADD CONSTRAINT link_trigger_proposals_kind_check CHECK (kind IN ('value', 'target_state'));

-- the state pendings of one trigger: approved current source rows whose linked target is voided in its current version, nothing proposed yet
CREATE OR REPLACE FUNCTION link_trigger_state_pending(p_trigger uuid)
RETURNS TABLE (source_record uuid, source_code text, target_entity uuid, target_record uuid, target_register text, target_code text, target_region integer, before_value text, after_value text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.id, s.data ->> 'code', g.entity_id, g.id, k.target_register, g.data ->> 'code', g.region_id, 'approved'::text, g.state::text
    FROM public.link_triggers t
    JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code AND k.is_active
    JOIN public.register_records s ON s.register_key = t.register_key AND s.is_current AND s.state = 'approved' AND coalesce(s.data ->> t.field_code, '') <> ''
    JOIN public.register_records g ON g.register_key = k.target_register AND g.is_current AND g.state = 'voided'
         AND (g.entity_id::text = s.data ->> t.field_code OR g.id::text = s.data ->> t.field_code)
   WHERE t.id = p_trigger AND t.watch_state
     AND NOT EXISTS (SELECT 1 FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.source_record = s.id)
   ORDER BY s.id
$$;

CREATE OR REPLACE FUNCTION link_triggers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', k.register_key, 'field_code', k.field_code, 'target_register', k.target_register,
        'source_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.register_key AND NOT f.derived AND f.field_type IN ('date', 'list', 'list_code')),
        'target_fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb) FROM public.register_fields f
                           WHERE f.register_key = k.target_register AND NOT f.derived AND f.field_type IN ('date', 'list', 'list_code'))
      ) ORDER BY k.sort_order, k.register_key, k.field_code), '[]'::jsonb) FROM public.register_links k WHERE k.is_active),
    'triggers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'register_key', t.register_key, 'field_code', t.field_code, 'target_register', k.target_register,
        'source_field', t.source_field, 'target_field', t.target_field, 'enabled', t.enabled, 'watch_state', t.watch_state, 'rev', t.rev,
        'open_proposals', (SELECT count(*) FROM public.link_trigger_proposals p WHERE p.trigger_id = t.id AND p.status = 'open'))
        ORDER BY t.register_key, t.field_code, t.target_field), '[]'::jsonb)
      FROM public.link_triggers t JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code));
END $$;

DROP FUNCTION IF EXISTS link_trigger_save(uuid, text, text, text, text, boolean, text);
CREATE OR REPLACE FUNCTION link_trigger_save(p_id uuid, p_register text, p_field text, p_source_field text, p_target_field text, p_enabled boolean, p_reason text, p_watch_state boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k public.register_links%ROWTYPE; st text; tt text; tid uuid; before jsonb; after jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF p_id IS NOT NULL THEN
    SELECT x.* INTO k FROM public.register_links x JOIN public.link_triggers t ON t.register_key = x.register_key AND t.field_code = x.field_code WHERE t.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such trigger.')); END IF;
  ELSE
    SELECT * INTO k FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = p_field AND x.is_active;
    IF NOT FOUND THEN errs := errs || jsonb_build_object('path', '/field_code', 'code', 'invalid', 'message', 'A declared, active link of the register.'); END IF;
  END IF;
  IF k.register_key IS NOT NULL THEN
    st := public.link_trigger_field_type(k.register_key, p_source_field);
    tt := public.link_trigger_field_type(k.target_register, p_target_field);
    IF st IS NULL THEN errs := errs || jsonb_build_object('path', '/source_field', 'code', 'invalid', 'message', 'A date or list field of the register, not derived.'); END IF;
    IF tt IS NULL THEN errs := errs || jsonb_build_object('path', '/target_field', 'code', 'invalid', 'message', 'A date or list field of the linked register, not derived.'); END IF;
    IF st IS NOT NULL AND tt IS NOT NULL AND st <> tt THEN errs := errs || jsonb_build_object('path', '/target_field', 'code', 'invalid', 'message', 'The two fields must have the same type.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.link_triggers (register_key, field_code, source_field, target_field, enabled, watch_state, created_by)
    VALUES (k.register_key, k.field_code, p_source_field, p_target_field, coalesce(p_enabled, false), coalesce(p_watch_state, false), public.app_actor())
    ON CONFLICT (register_key, field_code, target_field) DO NOTHING RETURNING id INTO tid;
    IF tid IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/target_field', 'code', 'duplicate', 'message', 'This link already has a trigger for that field.')))); END IF;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_trigger_create', 'link_trigger', tid::text, NULL, after, btrim(p_reason));
  ELSE
    tid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.link_triggers x WHERE x.id = tid;
    UPDATE public.link_triggers x SET source_field = p_source_field, enabled = coalesce(p_enabled, x.enabled), watch_state = coalesce(p_watch_state, x.watch_state), rev = x.rev + 1, updated_at = now()
     WHERE x.id = tid AND p_target_field = x.target_field;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/target_field', 'code', 'immutable', 'message', 'The target field of a trigger does not change.')))); END IF;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.link_triggers x WHERE x.id = tid;
    PERFORM public.log_audit_write('link_trigger_update', 'link_trigger', tid::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', tid, 'watch_state', coalesce((after ->> 'watch_state')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION link_triggers_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t record; r record; n integer; total integer := 0; h record; tr text;
BEGIN
  -- grant-gate: job runner only. The caller must carry the signed job context (via = job, job_name = link_triggers, set by JobRunsService) or be a superuser session.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'link_triggers' THEN
    IF coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN RAISE EXCEPTION 'link_triggers_run: job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  FOR t IN SELECT x.id, x.register_key, x.field_code, x.target_field, x.watch_state, k.target_register FROM public.link_triggers x
           JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.enabled ORDER BY x.register_key, x.field_code, x.target_field LOOP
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
    -- 4119 (TRG-PROP-1): the state watch of the trigger (off unless watch_state): a linked target whose current version is voided proposes
    -- once per source version (kind target_state); the entry holders of the target row are told. Propose and notify only.
    IF t.watch_state THEN
      FOR r IN SELECT * FROM public.link_trigger_state_pending(t.id) LIMIT 500 LOOP
        INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, kind)
        VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, '(state)', r.before_value, r.after_value, 'target_state')
        ON CONFLICT (trigger_id, source_record) DO NOTHING;
        IF FOUND THEN
          n := n + 1;
          FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
            IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                             AND x.title = 'A linked record was voided or cancelled') THEN
              INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
              VALUES (h.user_id, 'in_app', 'alert_rule', 'A linked record was voided or cancelled',
                      'The current version of ' || coalesce(r.target_code, r.target_register) || ' is voided. Review what hangs on it under Link proposals.', '/link-proposals',
                      (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
            END IF;
          END LOOP;
        END IF;
      END LOOP;
    END IF;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('link_trigger_run', 'link_trigger', t.id::text, jsonb_build_object('register', t.register_key, 'field', t.field_code, 'target_field', t.target_field, 'proposals', n),
              'Automatic run of a link trigger: proposals only, no record changed', 'job', 'link_triggers');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION link_trigger_proposals_json(p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status, 'kind', q.kind, 'target_register', q.target_register, 'target_record', q.target_record,
        'target_version', q.version_no, 'target_code', q.tcode, 'target_field', q.target_field, 'before', q.before_value, 'after', q.after_value, 'created_at', q.created_at,
        'closed_at', q.closed_at, 'new_record', q.new_record) ORDER BY q.created_at DESC, q.id)
    FROM (SELECT p.*, g.version AS version_no, g.data ->> 'code' AS tcode FROM public.link_trigger_proposals p JOIN public.register_records g ON g.id = p.target_record
           WHERE (p_status = 'all' OR p.status = coalesce(p_status, 'open'))
             AND (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a))
           ORDER BY p.created_at DESC LIMIT 200) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION link_trigger_proposal_close(p_id uuid, p_status text, p_new_record uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); p public.link_trigger_proposals%ROWTYPE; g public.register_records%ROWTYPE; n public.register_records%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('applied', 'dismissed') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'applied or dismissed')))); END IF;
  SELECT * INTO p FROM public.link_trigger_proposals x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.')); END IF;
  SELECT * INTO g FROM public.register_records x WHERE x.id = p.target_record;
  IF NOT (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.target_register, g.region_id) e WHERE e.user_id = a)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.'));
  END IF;
  IF p.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The proposal is closed already.')); END IF;
  -- 4119: a state proposal (a voided target) takes no new version: it is dismissed, never applied
  IF p_status = 'applied' AND p.kind = 'target_state' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid',
      'message', 'A state notice is dismissed, not applied: a voided record takes no new version.'))));
  END IF;
  IF p_status = 'applied' THEN
    SELECT * INTO n FROM public.register_records x WHERE x.id = p_new_record;
    IF NOT FOUND OR n.entity_id <> p.target_entity OR n.supersedes_id IS DISTINCT FROM p.target_record OR n.state <> 'entry' OR n.created_by IS DISTINCT FROM a
       OR coalesce(n.data ->> p.target_field, '') <> p.after_value THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/new_record', 'code', 'invalid',
        'message', 'The new version must be yours, in entry, made from the target record and carry the proposed value.'))));
    END IF;
  END IF;
  UPDATE public.link_trigger_proposals x SET status = p_status, new_record = CASE WHEN p_status = 'applied' THEN p_new_record END, closed_at = now(), closed_by = a WHERE x.id = p_id;
  PERFORM public.log_audit_write('link_trigger_proposal_' || p_status, 'link_trigger_proposal', p_id::text,
    jsonb_build_object('field', p.target_field, 'value', p.before_value), jsonb_build_object('field', p.target_field, 'value', p.after_value, 'new_record', p_new_record), 'Proposal of a link trigger');
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_trigger_state_pending(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_triggers_json() OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_save(uuid, text, text, text, text, boolean, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION link_triggers_run() OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_proposals_json(text) OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_proposal_close(uuid, text, uuid) OWNER TO pmis_definer;
END $$;

-- The 8-parameter link_trigger_save is a new function (the 7-parameter one was dropped), so it carries the grants of the old one again: no PUBLIC,
-- the definer role and the API role. link_trigger_state_pending is internal: no PUBLIC, the definer role only (as link_trigger_pending of 0629).
DO $$
BEGIN
  REVOKE ALL ON FUNCTION link_trigger_save(uuid, text, text, text, text, boolean, text, boolean), link_trigger_state_pending(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_trigger_save(uuid, text, text, text, text, boolean, text, boolean), link_trigger_state_pending(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION link_trigger_save(uuid, text, text, text, text, boolean, text, boolean) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('link_trigger_state_watch_applied', 'setting', 'link_triggers',
        jsonb_build_object('watch_state', 'link_triggers gains the per-trigger state watch (off)', 'kind', 'proposals gain kind value or target_state'),
        'TRG-PROP-1 (migration 4119): a link trigger can watch the state of its linked targets; a voided target proposes and notifies, never writes. (migration 4119, contract 0.15.4119).');
