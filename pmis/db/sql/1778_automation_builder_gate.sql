-- 1778_automation_builder_gate: the automation rule builder is off by default, with caps and a log keep time (T3). Mirror: db/sql/1778_automation_builder_gate.sql
-- (kept identical to prisma/migrations/1778_automation_builder_gate/migration.sql). Needs 1169 and 1170.
-- Data only: one settings row `automation.builder` = { enabled false, max_rules_per_register 50, max_clauses 10, log_keep_days 90 }. No new table, RLS, policy,
-- role or permission key. Functions: automation_builder_state / _set (System Admin, reason, audit), automation_builder_on / _int (internal readers),
-- automation_log_purge (deletes log rows older than the keep time), and redefinitions of automation_rule_save (switch and caps), automation_rules_for (no rules
-- while off) and automation_rule_log_json (keep window). EXECUTE: pmis_definer and pmis_app, revoked from PUBLIC. The log keeps its append-only writer; purge is
-- the only delete.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('automation.builder', '{"enabled": false, "max_rules_per_register": 50, "max_clauses": 10, "log_keep_days": 90}'::jsonb,
        'T3: automation rule builder switch (off by default), rules per register, clauses per rule, days the run log is kept. Written only by automation_builder_set.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION automation_builder_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled": false, "max_rules_per_register": 50, "max_clauses": 10, "log_keep_days": 90}'::jsonb || coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'automation.builder'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION automation_builder_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.automation_builder_cfg() ->> 'enabled')::boolean, false)
$$;

CREATE OR REPLACE FUNCTION automation_builder_int(p_key text, p_default integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.automation_builder_cfg() ->> p_key)::integer, p_default)
$$;

CREATE OR REPLACE FUNCTION automation_builder_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN public.automation_builder_cfg();
END $$;

CREATE OR REPLACE FUNCTION automation_builder_set(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF jsonb_typeof(p_cfg -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || jsonb_build_object('path', '/enabled', 'code', 'invalid', 'message', 'true or false.'); END IF;
  IF coalesce((p_cfg ->> 'max_rules_per_register') !~ '^[0-9]+$', true) OR (p_cfg ->> 'max_rules_per_register')::integer NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/max_rules_per_register', 'code', 'invalid', 'message', '1 to 200.'); END IF;
  IF coalesce((p_cfg ->> 'max_clauses') !~ '^[0-9]+$', true) OR (p_cfg ->> 'max_clauses')::integer NOT BETWEEN 1 AND 10 THEN errs := errs || jsonb_build_object('path', '/max_clauses', 'code', 'invalid', 'message', '1 to 10.'); END IF;
  IF coalesce((p_cfg ->> 'log_keep_days') !~ '^[0-9]+$', true) OR (p_cfg ->> 'log_keep_days')::integer NOT BETWEEN 1 AND 3650 THEN errs := errs || jsonb_build_object('path', '/log_keep_days', 'code', 'invalid', 'message', '1 to 3650 days.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.automation_builder_cfg();
  after := jsonb_build_object('enabled', (p_cfg ->> 'enabled')::boolean, 'max_rules_per_register', (p_cfg ->> 'max_rules_per_register')::integer, 'max_clauses', (p_cfg ->> 'max_clauses')::integer, 'log_keep_days', (p_cfg ->> 'log_keep_days')::integer);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('automation.builder', after, 'T3: automation rule builder switch and caps.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('automation_builder_set', 'setting', 'automation.builder', before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION automation_log_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  DELETE FROM public.automation_rule_log WHERE at < now() - make_interval(days => public.automation_builder_int('log_keep_days', 90));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION automation_rule_save(p_id uuid, p_rule jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; c jsonb; a jsonb; before jsonb; after jsonb; rid uuid; cur public.automation_rules%ROWTYPE;
  v_code text := p_rule ->> 'code'; v_name text := btrim(coalesce(p_rule ->> 'name', '')); v_reg text := p_rule ->> 'register_key'; v_on text := p_rule ->> 'on';
  v_when jsonb := coalesce(p_rule -> 'when', '[]'::jsonb); v_act jsonb := p_rule -> 'actions'; v_en boolean := coalesce((p_rule ->> 'enabled')::boolean, false);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.automation_builder_on() THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The automation rule builder is switched off.')); END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF v_code IS NULL OR v_code !~ '^[a-z][a-z0-9_]{1,40}$' THEN errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Lower case letters, digits and underscores, 2 to 41 characters.'); END IF;
  IF v_name = '' OR char_length(v_name) > 120 THEN errs := errs || jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v_reg AND d.enabled) THEN errs := errs || jsonb_build_object('path', '/register_key', 'code', 'invalid', 'message', 'An enabled register.'); END IF;
  IF v_on IS NULL OR v_on NOT IN ('state_changed', 'field_changed', 'created') THEN errs := errs || jsonb_build_object('path', '/on', 'code', 'invalid', 'message', 'state_changed, field_changed or created.'); END IF;
  IF jsonb_typeof(v_when) <> 'array' OR jsonb_array_length(v_when) > public.automation_builder_int('max_clauses', 10) THEN errs := errs || jsonb_build_object('path', '/when', 'code', 'invalid', 'message', 'A list of at most the clause cap of the builder setting.');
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
  IF p_id IS NULL AND (SELECT count(*) FROM public.automation_rules r WHERE r.register_key = v_reg) >= public.automation_builder_int('max_rules_per_register', 50) THEN errs := errs || jsonb_build_object('path', '/', 'code', 'limit', 'message', 'The rule cap per register is reached.'); END IF;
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

CREATE OR REPLACE FUNCTION automation_rules_for(p_register text, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.automation_builder_on() THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'enabled', true, 'register_key', r.register_key, 'on', r.on_kind, 'when', r.when_clauses, 'actions', r.actions) ORDER BY r.code), '[]'::jsonb)
            FROM public.automation_rules r WHERE r.enabled AND r.register_key = p_register AND r.on_kind = p_kind);
END $$;

CREATE OR REPLACE FUNCTION automation_rule_log_json(p_rule uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('rule_id', p_rule, 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'record_id', q.record_id, 'dry_run', q.dry_run, 'matched', q.matched, 'effects', q.effects, 'actor', public.wfe_user_ref(q.actor_id), 'at', q.at) ORDER BY q.at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.automation_rule_log l WHERE l.rule_id = p_rule AND l.at >= now() - make_interval(days => public.automation_builder_int('log_keep_days', 90)) ORDER BY l.at DESC LIMIT 50) q));
END $$;

GRANT DELETE ON automation_rule_log TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_builder_cfg()', 'automation_builder_on()', 'automation_builder_int(text,integer)', 'automation_builder_state()', 'automation_builder_set(jsonb,text)', 'automation_log_purge()',
    'automation_rule_save(uuid,jsonb,text,integer)', 'automation_rules_for(text,text)', 'automation_rule_log_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') AND f NOT IN ('automation_builder_cfg()') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
