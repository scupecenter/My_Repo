-- Relation scheduling, stage 3 (records review 2026-12-05, gap I-3; docs/plans/2026-12-05-relation-shifts.md). Builds on the typed relations of 4207.
-- When record A blocks record B (a relation of a BLOCKING type) and the date of A that matters (say its end) falls after the date of B that depends on it (say its start),
-- the system PROPOSES moving B's date. It never writes a record: a person makes the new version, as with the link triggers (628).
--   * Setting registers.relation_scheduling = {version, enabled (false), pairs: [{key, enabled, blocker_register, blocker_field, blocked_register, blocked_field}]}; written only
--     through admin_save_relation_scheduling (admin.settings edit, reason, If-Match, validated, audited). Seeded OFF and with no pair, so nothing runs until it is set up.
--   * relation_shift_proposals: the door table (owner sham_definer, no sham_app right, reset plan LOG row, reset_owner grants). One row per pair, relation and proposed date.
--   * relation_shifts_run(): the daily job (jobs.service, job name relation_shifts; refuses any caller whose signed context is not a job) proposes for pairs that are enabled; a notice goes to the entry holders of the blocked register.
--   * relation_shift_proposals_json(status) and relation_shift_proposal_close(id, status, new_record): the person applies by making a new version in entry, as for 628.
--   * record_relation_chain(register, entity): read only. The blockers of a record, followed up to 10 steps, each with its state and whether it is still open (the critical
--     path of what must finish first). Records the caller cannot view are left out.
-- Additive. SAFE TO REPEAT. Mirror: apps/api/prisma/migrations/202701021236_relation_shifts/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_by, updated_at)
VALUES ('registers.relation_scheduling', jsonb_build_object('version', 0, 'enabled', false, 'pairs', '[]'::jsonb),
        'Relation scheduling: pairs of blocker and blocked date fields; the daily run proposes moving the blocked date (migration 4209).', NULL, now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS relation_shift_proposals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_key         text NOT NULL,
  relation_id      uuid NOT NULL REFERENCES record_relations(id) ON DELETE CASCADE,
  blocker_record   uuid NOT NULL,
  blocked_entity   uuid NOT NULL,
  blocked_record   uuid NOT NULL,
  blocked_register text NOT NULL,
  blocked_field    text NOT NULL,
  before_value     text NOT NULL,
  after_value      text NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
  new_record       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  closed_by        uuid REFERENCES users(id),
  UNIQUE (pair_key, relation_id, after_value)
);
CREATE INDEX IF NOT EXISTS relation_shift_proposals_open ON relation_shift_proposals (status, created_at DESC);
ALTER TABLE relation_shift_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE relation_shift_proposals FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'relation_shift_proposals' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON relation_shift_proposals FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;

CREATE OR REPLACE FUNCTION relation_scheduling_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('version', coalesce((s.value ->> 'version')::int, 0), 'enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'pairs', coalesce(s.value -> 'pairs', '[]'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
                    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order), '[]'::jsonb)
                               FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND f.field_type = 'date')) ORDER BY d.register_key), '[]'::jsonb)
                  FROM public.register_definitions d))
  FROM (SELECT 1) one LEFT JOIN public.settings s ON s.key = 'registers.relation_scheduling'
$$;

CREATE OR REPLACE FUNCTION admin_save_relation_scheduling(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; r jsonb; i int := 0; kk text; keys text[] := ARRAY[]::text[]; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'registers.relation_scheduling' FOR UPDATE;
  cur := public.relation_scheduling_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' OR jsonb_typeof(p_config -> 'pairs') IS DISTINCT FROM 'array' OR jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with enabled (true or false) and a list of pairs.')));
  END IF;
  IF jsonb_array_length(p_config -> 'pairs') > 20 THEN errs := errs || public.reg_err_item('/pairs', 'too_many', 'At most 20 pairs.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'pairs') LOOP
    IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/pairs/' || i, 'invalid', 'A pair is an object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(r) LOOP
        IF kk NOT IN ('key', 'enabled', 'blocker_register', 'blocker_field', 'blocked_register', 'blocked_field') THEN errs := errs || public.reg_err_item('/pairs/' || i || '/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF coalesce(r ->> 'key', '') !~ '^[a-z][a-z0-9_]{0,59}$' THEN errs := errs || public.reg_err_item('/pairs/' || i || '/key', 'invalid', 'A lower-case code.');
      ELSIF (r ->> 'key') = ANY (keys) THEN errs := errs || public.reg_err_item('/pairs/' || i || '/key', 'duplicate', 'Pair keys are unique.');
      ELSE keys := keys || (r ->> 'key'); END IF;
      IF jsonb_typeof(r -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/pairs/' || i || '/enabled', 'required', 'true or false.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'blocker_register') THEN errs := errs || public.reg_err_item('/pairs/' || i || '/blocker_register', 'unknown_register', 'Not a register.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'blocked_register') THEN errs := errs || public.reg_err_item('/pairs/' || i || '/blocked_register', 'unknown_register', 'Not a register.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'blocker_register' AND f.code = r ->> 'blocker_field' AND f.is_active AND f.field_type = 'date') THEN
        errs := errs || public.reg_err_item('/pairs/' || i || '/blocker_field', 'unknown_field', 'An active date field of the blocker register.');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'blocked_register' AND f.code = r ->> 'blocked_field' AND f.is_active AND f.field_type = 'date' AND NOT f.derived) THEN
        errs := errs || public.reg_err_item('/pairs/' || i || '/blocked_field', 'unknown_field', 'An active date field of the blocked register that people type in.');
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := cur - 'registers' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('registers.relation_scheduling', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'pairs', p_config -> 'pairs'),
          'Relation scheduling: pairs of blocker and blocked date fields; the daily run proposes moving the blocked date (migration 4209).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.relation_scheduling_json();
  PERFORM public.log_audit_write('relation_scheduling_update', 'setting', 'registers.relation_scheduling', before, after - 'registers' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- a valid ISO date or NULL
CREATE OR REPLACE FUNCTION relation_shift_date(p text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
BEGIN
  IF p IS NULL OR p !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  IF to_char(p::date, 'YYYY-MM-DD') <> p THEN RETURN NULL; END IF;
  RETURN p::date;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION relation_shifts_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; pr jsonb; x record; n integer; total integer := 0; h record; blocking text[];
BEGIN
  PERFORM public.arc19_caller_check('relation_shifts_run');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'relation_shifts_run' THEN RAISE EXCEPTION 'relation_shifts_run runs only as the signed relation_shifts_run job' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'registers.relation_scheduling';
  IF cfg IS NULL OR coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE OR jsonb_typeof(cfg -> 'pairs') <> 'array' THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(t ->> 'key'), ARRAY[]::text[]) INTO blocking FROM jsonb_array_elements(coalesce((SELECT value -> 'types' FROM public.settings WHERE key = 'registers.relation_types'), '[]'::jsonb)) t
    WHERE coalesce((t ->> 'blocking')::boolean, false);
  FOR pr IN SELECT * FROM jsonb_array_elements(cfg -> 'pairs') LOOP
    IF coalesce((pr ->> 'enabled')::boolean, false) IS NOT TRUE THEN CONTINUE; END IF;
    n := 0;
    FOR x IN
      SELECT q.id AS relation_id, a.id AS blocker_record, b.id AS blocked_record, b.entity_id AS blocked_entity, b.region_id, b.data ->> (pr ->> 'blocked_field') AS before_value,
             a.data ->> (pr ->> 'blocker_field') AS after_value, coalesce(b.data ->> 'code', pr ->> 'blocked_register') AS code
      FROM public.record_relations q
      JOIN public.register_records a ON a.entity_id = q.from_entity AND a.register_key = q.from_register AND a.is_current AND a.state <> 'voided'
      JOIN public.register_records b ON b.entity_id = q.to_entity AND b.register_key = q.to_register AND b.is_current AND b.state NOT IN ('voided', 'approved')
      WHERE q.from_register = pr ->> 'blocker_register' AND q.to_register = pr ->> 'blocked_register' AND q.relation_type = ANY (blocking)
        AND public.relation_shift_date(a.data ->> (pr ->> 'blocker_field')) IS NOT NULL AND public.relation_shift_date(b.data ->> (pr ->> 'blocked_field')) IS NOT NULL
        AND public.relation_shift_date(b.data ->> (pr ->> 'blocked_field')) < public.relation_shift_date(a.data ->> (pr ->> 'blocker_field'))
      ORDER BY q.created_at, q.id LIMIT 500
    LOOP
      INSERT INTO public.relation_shift_proposals (pair_key, relation_id, blocker_record, blocked_entity, blocked_record, blocked_register, blocked_field, before_value, after_value)
      VALUES (pr ->> 'key', x.relation_id, x.blocker_record, x.blocked_entity, x.blocked_record, pr ->> 'blocked_register', pr ->> 'blocked_field', x.before_value, x.after_value)
      ON CONFLICT (pair_key, relation_id, after_value) DO NOTHING;
      IF FOUND THEN
        n := n + 1;
        FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(pr ->> 'blocked_register', x.region_id) e LOOP
          IF NOT EXISTS (SELECT 1 FROM public.notifications y WHERE y.user_id = h.user_id AND y.kind = 'alert_rule' AND y.link = '/relation-shifts' AND y.read_at IS NULL
                           AND y.title = 'A blocking record finishes later than planned') THEN
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
            VALUES (h.user_id, 'in_app', 'alert_rule', 'A blocking record finishes later than planned',
                    'A record that blocks ' || x.code || ' ends after the date it needs. Review the proposed new date (' || (pr ->> 'blocked_field') || ').', '/relation-shifts',
                    (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = pr ->> 'blocked_register'));
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('relation_shift_run', 'setting', pr ->> 'key', jsonb_build_object('blocker', pr ->> 'blocker_register', 'blocked', pr ->> 'blocked_register', 'proposals', n),
              'Automatic run of relation scheduling: proposals only, no record changed', 'job', 'relation_shifts');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION relation_shift_proposals_json(p_status text DEFAULT 'open') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status, 'pair_key', q.pair_key, 'blocked_register', q.blocked_register, 'blocked_record', q.blocked_record,
        'blocked_version', q.version_no, 'blocked_code', q.tcode, 'blocked_field', q.blocked_field, 'before', q.before_value, 'after', q.after_value, 'blocker_record', q.blocker_record,
        'created_at', q.created_at, 'closed_at', q.closed_at, 'new_record', q.new_record) ORDER BY q.created_at DESC, q.id)
    FROM (SELECT p.*, g.version AS version_no, g.data ->> 'code' AS tcode FROM public.relation_shift_proposals p JOIN public.register_records g ON g.id = p.blocked_record
           WHERE (p_status = 'all' OR p.status = coalesce(p_status, 'open'))
             AND (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.blocked_register, g.region_id) e WHERE e.user_id = a))
           ORDER BY p.created_at DESC LIMIT 200) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION relation_shift_proposal_close(p_id uuid, p_status text, p_new_record uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); p public.relation_shift_proposals%ROWTYPE; g public.register_records%ROWTYPE; n public.register_records%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('applied', 'dismissed') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'applied or dismissed.')))); END IF;
  SELECT * INTO p FROM public.relation_shift_proposals x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.')); END IF;
  SELECT * INTO g FROM public.register_records x WHERE x.id = p.blocked_record;
  IF NOT (public.app_actor_is_admin('settings', 'edit') OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p.blocked_register, g.region_id) e WHERE e.user_id = a)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such proposal.'));
  END IF;
  IF p.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The proposal is closed already.')); END IF;
  IF p_status = 'applied' THEN
    SELECT * INTO n FROM public.register_records x WHERE x.id = p_new_record;
    IF NOT FOUND OR n.entity_id <> p.blocked_entity OR n.supersedes_id IS DISTINCT FROM p.blocked_record OR n.state <> 'entry' OR n.created_by IS DISTINCT FROM a
       OR coalesce(n.data ->> p.blocked_field, '') <> p.after_value THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/new_record', 'code', 'invalid',
        'message', 'The new version must be yours, in entry, made from the blocked record and carry the proposed date.'))));
    END IF;
  END IF;
  UPDATE public.relation_shift_proposals x SET status = p_status, new_record = CASE WHEN p_status = 'applied' THEN p_new_record END, closed_at = now(), closed_by = a WHERE x.id = p_id;
  PERFORM public.log_audit_write('relation_shift_proposal_' || p_status, 'relation_shift_proposal', p_id::text,
    jsonb_build_object('field', p.blocked_field, 'value', p.before_value), jsonb_build_object('field', p.blocked_field, 'value', p.after_value, 'new_record', p_new_record), 'Proposal of relation scheduling');
  RETURN jsonb_build_object('id', p_id, 'status', p_status);
END $$;

-- read only: the blockers of a record, followed upstream up to 10 steps, with state and whether they are still open
CREATE OR REPLACE FUNCTION record_relation_chain(p_register text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE src public.register_records; blocking text[]; out jsonb := '[]'::jsonb; x record; regs int[];
BEGIN
  SELECT * INTO src FROM public.register_records r WHERE r.register_key = p_register AND r.entity_id = p_entity AND r.is_current AND r.state <> 'voided';
  IF NOT FOUND OR NOT public.app_region_read(src.is_global, src.region_id) THEN RETURN out; END IF;
  SELECT coalesce(array_agg(t ->> 'key'), ARRAY[]::text[]) INTO blocking FROM jsonb_array_elements(coalesce((SELECT value -> 'types' FROM public.settings WHERE key = 'registers.relation_types'), '[]'::jsonb)) t
    WHERE coalesce((t ->> 'blocking')::boolean, false);
  FOR x IN
    WITH RECURSIVE up(register_key, entity_id, depth, path) AS (
      SELECT p_register, p_entity, 0, ARRAY[p_entity]
      UNION ALL
      SELECT q.from_register, q.from_entity, up.depth + 1, up.path || q.from_entity
      FROM up JOIN public.record_relations q ON q.to_entity = up.entity_id AND q.relation_type = ANY (blocking)
      WHERE up.depth < 10 AND NOT (q.from_entity = ANY (up.path))
    )
    SELECT DISTINCT ON (u.entity_id) u.register_key, u.entity_id, u.depth, r.id AS record_id, r.state, r.is_global, r.region_id, r.site_id
    FROM up u JOIN public.register_records r ON r.entity_id = u.entity_id AND r.register_key = u.register_key AND r.is_current AND r.state <> 'voided'
    WHERE u.depth > 0 ORDER BY u.entity_id, u.depth LIMIT 50
  LOOP
    regs := public.wf_actor_regions(x.register_key, 'view');
    CONTINUE WHEN regs IS NOT NULL AND NOT (x.is_global OR x.region_id = ANY (regs));
    out := out || jsonb_build_array(jsonb_build_object('register_key', x.register_key, 'entity_id', x.entity_id, 'record_id', x.record_id, 'depth', x.depth, 'state', x.state,
      'open', x.state <> 'approved', 'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = x.site_id)));
  END LOOP;
  RETURN out;
END $$;

-- data reset (0152): the proposals are a journal (LOG), patched in place; the table is owned by the definer and closed to sham_app
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021236_relation_shifts).
SELECT public.cat_reset_table_upsert('relation_shift_proposals', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021236_relation_shifts)');
GRANT SELECT, UPDATE ON public.relation_shift_proposals TO sham_reset_owner;
ALTER TABLE public.relation_shift_proposals OWNER TO sham_definer;
REVOKE ALL ON public.relation_shift_proposals FROM PUBLIC;
REVOKE ALL ON public.relation_shift_proposals FROM sham_app;
GRANT INSERT ON public.audit_log TO sham_definer;
GRANT SELECT ON public.register_records, public.register_fields, public.register_definitions, public.record_relations, public.sites TO sham_definer;
GRANT SELECT, INSERT ON public.notifications TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['relation_scheduling_json()', 'admin_save_relation_scheduling(jsonb,text,integer)', 'relation_shift_date(text)', 'relation_shifts_run()',
                           'relation_shift_proposals_json(text)', 'relation_shift_proposal_close(uuid,text,uuid)', 'record_relation_chain(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF f <> 'relation_shift_date(text)' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
END $$;

-- the setting changes only through admin_save_relation_scheduling (audited): the generic settings door refuses it (guarded key)
DROP TRIGGER IF EXISTS b_settings_relation_sched ON settings;
DROP TRIGGER IF EXISTS b_settings_relation_sched_update ON settings;
DROP TRIGGER IF EXISTS b_settings_relation_sched_delete ON settings;
CREATE TRIGGER b_settings_relation_sched BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.relation_scheduling') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_relation_sched_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.relation_scheduling' OR NEW.key = 'registers.relation_scheduling') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_relation_sched_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.relation_scheduling') EXECUTE FUNCTION settings_guarded_keys();
