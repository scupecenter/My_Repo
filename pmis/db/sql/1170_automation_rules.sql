-- 1170_automation_rules: the rules of the automation rule builder (FR-10, owner approval 2026-11-29). Mirror: db/sql/1170_automation_rules.sql
-- 1170_automation_rules: the rules of the automation rule builder (FR-10). Mirror: db/sql/1170_automation_rules.sql
-- (kept identical to prisma/migrations/1170_automation_rules/migration.sql). Needs 1169 (the three action functions).
--
-- A rule is "when X (a register event) only if (clauses) then (actions)". The rules are configuration edited by a System Admin in Settings with a reason; the
-- log is a journal of what a rule did or, in a dry run, would do. A rule runs INSIDE the request of the person who saves the record, under that person's own
-- rights: the action functions of 1169 check the caller and the region, so a rule never reaches further than the person who triggered it ("the rights of the
-- rule owner only, no acting on behalf of someone else"). A timer or job never applies a write; it may only notify.
--   automation_rules / automation_rule_log      the two tables (KEEP and LOG in the data reset)
--   automation_rules_json, automation_rule_save, automation_rule_delete   Settings (admin.settings, reason, audit)
--   automation_rules_for      the enabled rules of a register and event, for the runner
--   automation_snapshot       the state and data of a record the caller sees, for the event
--   automation_preview_records  up to 200 current records of a register, for the "would fire for N records" preview (admin)
--   automation_log_write, automation_rule_log_json
-- No grant, role or permission is changed.

CREATE TABLE IF NOT EXISTS automation_rules (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  enabled       boolean NOT NULL DEFAULT false,
  register_key  text NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE ON DELETE CASCADE,
  on_kind       text NOT NULL CHECK (on_kind IN ('state_changed', 'field_changed', 'created')),
  when_clauses  jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(when_clauses) = 'array' AND jsonb_array_length(when_clauses) <= 10),
  actions       jsonb NOT NULL CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) BETWEEN 1 AND 5),
  rev           integer NOT NULL DEFAULT 1,
  created_by    uuid REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE automation_rules IS '1170 (FR-10): automation rules. Configuration, edited only by automation_rule_save and automation_rule_delete (System Admin, reason, audit).';
CREATE INDEX IF NOT EXISTS automation_rules_reg_idx ON automation_rules (register_key, on_kind) WHERE enabled;

CREATE TABLE IF NOT EXISTS automation_rule_log (
  id         bigserial PRIMARY KEY,
  rule_id    uuid NOT NULL REFERENCES automation_rules (id) ON DELETE RESTRICT,
  record_id  uuid NOT NULL,
  dry_run    boolean NOT NULL,
  matched    boolean NOT NULL,
  effects    jsonb NOT NULL DEFAULT '[]'::jsonb,
  actor_id   uuid REFERENCES users (id),
  at         timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE automation_rule_log IS '1170 (FR-10): what a rule did, or would do in a dry run. A journal, written only by automation_log_write.';
CREATE INDEX IF NOT EXISTS automation_rule_log_rule_idx ON automation_rule_log (rule_id, at DESC);

ALTER TABLE automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON automation_rules FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE automation_rule_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_rule_log FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON automation_rule_log FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION automation_rule_json(r public.automation_rules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'enabled', r.enabled, 'register_key', r.register_key, 'on', r.on_kind,
    'when', r.when_clauses, 'actions', r.actions, 'version', r.rev, 'updated_at', r.updated_at)
$$;

CREATE OR REPLACE FUNCTION automation_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'rules', (SELECT coalesce(jsonb_agg(public.automation_rule_json(r) || jsonb_build_object('runs', (SELECT count(*) FROM public.automation_rule_log l WHERE l.rule_id = r.id AND NOT l.dry_run),
        'last_run', (SELECT max(l.at) FROM public.automation_rule_log l WHERE l.rule_id = r.id AND NOT l.dry_run)) ORDER BY r.register_key, r.code), '[]'::jsonb) FROM public.automation_rules r),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar) ORDER BY d.register_key), '[]'::jsonb)
                    FROM public.register_definitions d WHERE d.enabled),
    'max_rules', 200);
END $$;

CREATE OR REPLACE FUNCTION automation_rule_save(p_id uuid, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; c jsonb; a jsonb; before jsonb; after jsonb; rid uuid; cur public.automation_rules%ROWTYPE;
  v_code text := p_rule ->> 'code'; v_name text := btrim(coalesce(p_rule ->> 'name', '')); v_reg text := p_rule ->> 'register_key'; v_on text := p_rule ->> 'on';
  v_when jsonb := coalesce(p_rule -> 'when', '[]'::jsonb); v_act jsonb := p_rule -> 'actions'; v_en boolean := coalesce((p_rule ->> 'enabled')::boolean, false);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF v_code IS NULL OR v_code !~ '^[a-z][a-z0-9_]{1,40}$' THEN errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Lower case letters, digits and underscores, 2 to 41 characters.'); END IF;
  IF v_name = '' OR char_length(v_name) > 120 THEN errs := errs || jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v_reg AND d.enabled) THEN errs := errs || jsonb_build_object('path', '/register_key', 'code', 'invalid', 'message', 'An enabled register.'); END IF;
  IF v_on IS NULL OR v_on NOT IN ('state_changed', 'field_changed', 'created') THEN errs := errs || jsonb_build_object('path', '/on', 'code', 'invalid', 'message', 'state_changed, field_changed or created.'); END IF;
  IF jsonb_typeof(v_when) <> 'array' OR jsonb_array_length(v_when) > 10 THEN errs := errs || jsonb_build_object('path', '/when', 'code', 'invalid', 'message', 'A list of at most 10 clauses.');
  ELSE
    FOR c IN SELECT * FROM jsonb_array_elements(v_when) LOOP
      IF jsonb_typeof(c) <> 'object' OR coalesce(c ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' OR coalesce(c ->> 'op', '') NOT IN ('eq', 'ne', 'in', 'gt', 'lt', 'filled', 'empty', 'changed') THEN
        errs := errs || jsonb_build_object('path', '/when', 'code', 'invalid', 'message', 'Each clause has a field and one of eq, ne, in, gt, lt, filled, empty, changed.');
      END IF;
    END LOOP;
  END IF;
  IF v_act IS NULL OR jsonb_typeof(v_act) <> 'array' OR jsonb_array_length(v_act) NOT BETWEEN 1 AND 5 THEN errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', '1 to 5 actions.');
  ELSE
    FOR a IN SELECT * FROM jsonb_array_elements(v_act) LOOP
      IF jsonb_typeof(a) <> 'object' OR coalesce(a ->> 'kind', '') NOT IN ('notify', 'set_field', 'propose_version') OR jsonb_typeof(a -> 'params') IS DISTINCT FROM 'object' THEN
        errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'Each action is notify, set_field or propose_version with its params.');
      END IF;
    END LOOP;
  END IF;
  IF p_id IS NULL AND (SELECT count(*) FROM public.automation_rules) >= 200 THEN errs := errs || jsonb_build_object('path', '/', 'code', 'limit', 'message', 'At most 200 rules.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    BEGIN
      INSERT INTO public.automation_rules (code, name, enabled, register_key, on_kind, when_clauses, actions, created_by)
      VALUES (v_code, v_name, v_en, v_reg, v_on, v_when, v_act, public.app_actor()) RETURNING id INTO rid;
    EXCEPTION WHEN unique_violation THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'duplicate', 'message', 'Another rule has this code.'))));
    END;
    SELECT public.automation_rule_json(x) INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_create', 'automation_rule', rid::text, NULL, after, btrim(p_reason));
  ELSE
    SELECT * INTO cur FROM public.automation_rules WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
    IF p_version IS NULL OR p_version <> cur.rev THEN PERFORM public.wf_err('version_conflict', jsonb_build_object('detail', 'The rule changed meanwhile.')); END IF;
    before := public.automation_rule_json(cur);
    BEGIN
      UPDATE public.automation_rules SET code = v_code, name = v_name, enabled = v_en, register_key = v_reg, on_kind = v_on, when_clauses = v_when, actions = v_act, rev = rev + 1, updated_at = now() WHERE id = p_id;
    EXCEPTION WHEN unique_violation THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'duplicate', 'message', 'Another rule has this code.'))));
    END;
    rid := p_id;
    SELECT public.automation_rule_json(x) INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_update', 'automation_rule', rid::text, before, after, btrim(p_reason));
  END IF;
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION automation_rule_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.automation_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.')))); END IF;
  SELECT * INTO cur FROM public.automation_rules WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
  -- Rules with history are retained, disabled; their journal is never cascaded away.
  IF EXISTS (SELECT 1 FROM public.automation_rule_log WHERE rule_id = p_id) THEN
    UPDATE public.automation_rules SET enabled = false, rev = rev + 1, updated_at = now() WHERE id = p_id;
  ELSE
    DELETE FROM public.automation_rules WHERE id = p_id;
  END IF;
  PERFORM public.log_audit_write('automation_rule_delete', 'automation_rule', p_id::text, public.automation_rule_json(cur), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

CREATE OR REPLACE FUNCTION automation_rules_for(p_register text, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'enabled', true, 'register_key', r.register_key, 'on', r.on_kind, 'when', r.when_clauses, 'actions', r.actions) ORDER BY r.code), '[]'::jsonb)
            FROM public.automation_rules r WHERE r.enabled AND r.register_key = p_register AND r.on_kind = p_kind);
END $$;

CREATE OR REPLACE FUNCTION automation_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_id;
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN RETURN NULL; END IF;
  PERFORM public.reg_require_grant(rec.register_key, rec.region_id, 'view');
  RETURN jsonb_build_object('register_key', rec.register_key, 'state', rec.state, 'data', rec.data);
END $$;

CREATE OR REPLACE FUNCTION automation_preview_records(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'state', q.state, 'data', q.data)), '[]'::jsonb)
            FROM (SELECT r.id, r.state, r.data FROM public.register_records r WHERE r.register_key = p_register AND r.state <> 'voided' AND NOT EXISTS (SELECT 1 FROM public.register_records newer WHERE newer.entity_id = r.entity_id AND newer.version_no > r.version_no) ORDER BY r.updated_at DESC LIMIT 200) q);
END $$;

CREATE OR REPLACE FUNCTION automation_log_write(p_rule uuid, p_record uuid, p_dry boolean, p_matched boolean, p_effects jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_dry THEN PERFORM public.calc_require_admin('admin.settings', false); END IF;
  INSERT INTO public.automation_rule_log (rule_id, record_id, dry_run, matched, effects, actor_id) VALUES (p_rule, p_record, p_dry, p_matched, coalesce(p_effects, '[]'::jsonb), public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION automation_rule_log_json(p_rule uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('rule_id', p_rule, 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'record_id', q.record_id, 'dry_run', q.dry_run, 'matched', q.matched, 'effects', q.effects, 'actor', public.wfe_user_ref(q.actor_id), 'at', q.at) ORDER BY q.at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.automation_rule_log l WHERE l.rule_id = p_rule ORDER BY l.at DESC LIMIT 50) q));
END $$;

ALTER TABLE automation_rules OWNER TO pmis_definer;
ALTER TABLE automation_rule_log OWNER TO pmis_definer;
ALTER SEQUENCE automation_rule_log_id_seq OWNER TO pmis_definer;
REVOKE ALL ON automation_rules, automation_rule_log FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_rules TO pmis_definer;
GRANT SELECT, INSERT ON automation_rule_log TO pmis_definer;
GRANT USAGE ON SEQUENCE automation_rule_log_id_seq TO pmis_definer;
GRANT SELECT ON public.register_definitions, public.register_records, public.users TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_rule_json(automation_rules)', 'automation_rules_json()', 'automation_rule_save(uuid,jsonb,text,integer)', 'automation_rule_delete(uuid,text)', 'automation_rules_for(text,text)',
    'automation_snapshot(uuid)', 'automation_preview_records(text)', 'automation_log_write(uuid,uuid,boolean,boolean,jsonb)', 'automation_rule_log_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') AND f <> 'automation_rule_json(automation_rules)' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON automation_rules, automation_rule_log FROM pmis_app; END IF;
END $$;

-- data reset (0152): the rules are configuration (KEEP), the log a journal (LOG). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_rules''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''automation_rules''');
  END IF;
  IF position('''automation_rule_log''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''job_runs''', '''job_runs'', ''automation_rule_log''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.automation_rules, public.automation_rule_log TO pmis_reset_owner;
