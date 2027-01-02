-- 202701021353_register_chain_rules (REG-PROP-8, approved 2026-12-04): on-approval chains. Additive; no grant or role change; nothing is deleted.
-- Mirror: db/sql/202701021353_register_chain_rules.sql (kept identical to prisma/migrations/202701021353_register_chain_rules/migration.sql).
--
-- The gap (triggers review C.2, automation review item 8): on approval, work in another register does not open by itself (NCR closed -> readiness,
-- acceptance approved -> handover, receipt posted -> invoice match). This adds the generic engine, shipped OFF (no rule is seeded, and new rules default
-- to inactive; a rule fires only after the owner switches it on in Settings):
--   register_chain_rules: on approval of a record of `register_key`, open ONE DRAFT (state entry, never an approved record) in `target_register`,
--     prefilled by `prefill` ({target field: source field}, values copied from the approved record). Config in Settings with reason, If-Match and audit.
--   register_chain_log: one row per opened draft; the unique key (rule, source record) makes the chain idempotent (one draft per source record and rule)
--     and is the evidence of what the engine did. Rows go with their record on a data reset (ON DELETE CASCADE; MIXED row of data_reset_plan, cascaded list of data_reset_core).
-- The action is folded into the existing approval trigger function reg_link_fills_apply (0772), as the trigger budget requires (no new record trigger).
-- A failing rule never blocks the approval: the error is audited and the next rule runs. The draft is created through the same lower-level path the
-- official create uses (reg_clean_data + reg_merge_data + reg_step + reg_audit), by the approver, without the interactive holder check: the engine acts
-- as the system at the owner's configured rule, and every opening is audited.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS register_chain_rules (
  register_key    text    NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE,
  target_register text    NOT NULL REFERENCES register_definitions (register_key) ON UPDATE CASCADE,
  record_type     text    NOT NULL DEFAULT '',
  prefill         jsonb   NOT NULL DEFAULT '{}'::jsonb,
  is_active       boolean NOT NULL DEFAULT false,
  sort_order      integer NOT NULL DEFAULT 0,
  rev             integer NOT NULL DEFAULT 0,
  PRIMARY KEY (register_key, target_register, record_type)
);
COMMENT ON TABLE register_chain_rules IS '4116 (REG-PROP-8): on approval, open a prefilled draft in another register. Settings; rules ship inactive.';
ALTER TABLE register_chain_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_chain_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON register_chain_rules;
CREATE POLICY rls_select ON register_chain_rules FOR SELECT TO sham_app, pmis_app
  USING (true);
DROP POLICY IF EXISTS rls_seed_write ON register_chain_rules;
CREATE POLICY rls_seed_write ON register_chain_rules FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE TABLE IF NOT EXISTS register_chain_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key     text NOT NULL,
  target_register  text NOT NULL,
  record_type      text NOT NULL DEFAULT '',
  source_entity_id uuid NOT NULL,
  target_record_id uuid NOT NULL REFERENCES register_records (id) ON DELETE CASCADE,
  target_entity_id uuid NOT NULL,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (register_key, target_register, record_type, source_entity_id)
);
COMMENT ON TABLE register_chain_log IS '4116: one row per chain-opened draft; the idempotency key and the evidence.';
ALTER TABLE register_chain_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_chain_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON register_chain_log;
CREATE POLICY rls_select ON register_chain_log FOR SELECT TO sham_app, pmis_app
  USING (true);
DROP POLICY IF EXISTS rls_seed_write ON register_chain_log;
CREATE POLICY rls_seed_write ON register_chain_log FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION reg_link_fills_apply() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record; tid text; tgt record; sv jsonb; nd jsonb; sd boolean; sal integer; ent uuid; rid uuid;
BEGIN
  IF NOT NEW.is_current OR NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NEW; END IF;
  FOR k IN SELECT f.link_field, f.source_field, f.target_field, l.target_register
             FROM public.register_link_fills f JOIN public.register_links l ON l.register_key = f.register_key AND l.field_code = f.link_field AND l.is_active
            WHERE f.register_key = NEW.register_key AND f.is_active ORDER BY f.sort_order, f.link_field, f.target_field LOOP
    sv := NEW.data -> k.source_field;
    tid := NEW.data ->> k.link_field;
    IF sv IS NULL OR sv = 'null'::jsonb OR coalesce(NEW.data ->> k.source_field, '') = '' OR tid IS NULL
       OR tid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    FOR tgt IN SELECT t.id, t.data FROM public.register_records t
                WHERE t.register_key = k.target_register AND (t.entity_id = tid::uuid OR t.id = tid::uuid) AND t.is_current AND t.state = 'entry'
                  AND t.id <> NEW.id AND coalesce(t.data ->> k.target_field, '') = '' LOOP
      nd := tgt.data || jsonb_build_object(k.target_field, sv);
      UPDATE public.register_records SET data = nd WHERE id = tgt.id;
      IF public.app_actor() IS NOT NULL THEN
        PERFORM public.log_audit_write('register_link_fill', 'register_record', tgt.id::text, jsonb_build_object(k.target_field, tgt.data -> k.target_field),
                  jsonb_build_object(k.target_field, sv), 'filled from the approved record ' || NEW.id::text, NEW.site_id, NEW.region_id);
      END IF;
    END LOOP;
  END LOOP;
  -- 4116 (REG-PROP-8): on-approval chains. An active rule opens ONE draft (entry) in the target register, prefilled from the approved
  -- record (never an approved record; one per source record and rule; audited). A failing rule never blocks the approval.
  FOR k IN SELECT c.target_register, c.record_type, c.prefill FROM public.register_chain_rules c
            WHERE c.register_key = NEW.register_key AND c.is_active ORDER BY c.sort_order, c.target_register, c.record_type LOOP
    BEGIN
      IF EXISTS (SELECT 1 FROM public.register_chain_log g WHERE g.register_key = NEW.register_key AND g.target_register = k.target_register
                  AND g.record_type = k.record_type AND g.source_entity_id = NEW.entity_id) THEN CONTINUE; END IF;
      SELECT d.site_scoped, d.approval_levels INTO sd, sal FROM public.register_definitions d
       WHERE d.register_key = k.target_register AND d.is_active AND d.enabled;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF sd AND NEW.site_id IS NULL THEN CONTINUE; END IF;
      SELECT coalesce(jsonb_object_agg(v.key, NEW.data -> v.val), '{}'::jsonb) INTO nd
        FROM jsonb_each_text(k.prefill) v(key, val)
       WHERE jsonb_typeof(NEW.data -> v.val) IS NOT NULL AND NEW.data ->> v.val <> '';
      ent := gen_random_uuid();
      INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
      VALUES (ent, k.target_register, nullif(k.record_type, ''), CASE WHEN sd THEN NEW.site_id END, CASE WHEN sd THEN NEW.region_id END,
              NOT sd, sal, public.reg_merge_data('{}'::jsonb, public.reg_clean_data(k.target_register, nd)),
              coalesce(public.app_actor(), NEW.created_by), now())
      RETURNING id INTO rid;
      INSERT INTO public.register_chain_log (register_key, target_register, record_type, source_entity_id, target_record_id, target_entity_id, created_by)
      VALUES (NEW.register_key, k.target_register, k.record_type, NEW.entity_id, rid, ent, coalesce(public.app_actor(), NEW.created_by));
      PERFORM public.reg_step(rid, 1, 'create', coalesce(public.app_actor(), NEW.created_by), NULL, NULL, 'entry', false, false);
      PERFORM public.reg_audit('register_chain_draft', rid, NULL, public.reg_snap(rid),
              'Opened by the chain rule from the approved ' || NEW.register_key || ' record ' || NEW.entity_id::text || '.');
    EXCEPTION WHEN OTHERS THEN
      -- a bad rule must never block the approval; the failure is audited and the next rule runs
      BEGIN
        PERFORM public.log_audit_write('register_chain_error', 'register_record', NEW.id::text, NULL,
                  jsonb_build_object('target_register', k.target_register, 'error', SQLERRM), 'chain rule failed', NEW.site_id, NEW.region_id);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING 'register_chain_error_audit failed: %', SQLERRM;
      END;
    END;
  END LOOP;
  RETURN NEW;
END $$;
ALTER FUNCTION reg_link_fills_apply() OWNER TO sham_definer;
REVOKE ALL ON FUNCTION reg_link_fills_apply() FROM PUBLIC;

CREATE OR REPLACE FUNCTION register_chain_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', c.register_key, 'target_register', c.target_register, 'record_type', nullif(c.record_type, ''),
                'prefill', c.prefill, 'sort_order', c.sort_order, 'is_active', c.is_active) ORDER BY c.sort_order, c.register_key, c.target_register, c.record_type), '[]'::jsonb)
             FROM public.register_chain_rules c),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'record_types', d.record_types,
                'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar, 'field_type', f.field_type) ORDER BY f.sort_order, f.code), '[]'::jsonb)
                           FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND NOT f.derived)) ORDER BY d.sort_order, d.register_key), '[]'::jsonb)
             FROM public.register_definitions d WHERE d.is_active AND d.enabled),
    'version', (SELECT coalesce(sum(c.rev), 0)::integer + count(*)::integer FROM public.register_chain_rules c),
    'can_edit', (public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_register_chain_rules(p_rows jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; e jsonb; pe jsonb; i int := 0; o public.register_chain_rules%ROWTYPE; seen text[] := ARRAY[]::text[]; nxt integer;
        src record; tgt record; st text; tt text; act boolean; rt text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 60 rows.')));
  END IF;
  LOCK TABLE public.register_chain_rules IN SHARE ROW EXCLUSIVE MODE;
  before := public.register_chain_rules_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    IF jsonb_typeof(e) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i, 'invalid', 'An object.'))); END IF;
    SELECT d.register_key, d.record_types INTO src FROM public.register_definitions d WHERE d.register_key = e ->> 'register_key' AND d.is_active AND d.enabled;
    IF src IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/register_key', 'unknown_register', 'An enabled register.')));
    END IF;
    SELECT d.register_key, d.record_types INTO tgt FROM public.register_definitions d WHERE d.register_key = e ->> 'target_register' AND d.is_active AND d.enabled;
    IF tgt IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/target_register', 'unknown_register', 'An enabled register.')));
    END IF;
    rt := coalesce(e ->> 'record_type', '');
    IF coalesce(array_length(tgt.record_types, 1), 0) > 0 AND NOT (rt = ANY (tgt.record_types)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/record_type', 'unknown_type', 'A record type of the target register.')));
    END IF;
    IF coalesce(array_length(tgt.record_types, 1), 0) = 0 AND rt <> '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/record_type', 'unknown_type', 'The target register has no record types.')));
    END IF;
    IF jsonb_typeof(e -> 'prefill') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(e -> 'prefill')) > 40 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/prefill', 'invalid', 'An object of at most 40 target-field: source-field entries.')));
    END IF;
    FOR pe IN SELECT * FROM jsonb_each_text(coalesce(e -> 'prefill', '{}'::jsonb)) LOOP
      SELECT f.field_type INTO tt FROM public.register_fields f WHERE f.register_key = e ->> 'target_register' AND f.code = pe.key AND f.is_active AND NOT f.derived;
      IF tt IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/prefill', 'unknown_field', pe.key || ' is not a field of the target register.')));
      END IF;
      SELECT f.field_type INTO st FROM public.register_fields f WHERE f.register_key = e ->> 'register_key' AND f.code = pe.value AND f.is_active AND NOT f.derived;
      IF st IS NULL THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/prefill', 'unknown_field', pe.value || ' is not a field of the approved register.')));
      END IF;
      IF st <> tt THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/prefill', 'type_mismatch', pe.key || ' and ' || pe.value || ' must have the same type.')));
      END IF;
    END LOOP;
    IF (e ->> 'register_key') || '/' || (e ->> 'target_register') || '/' || rt = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i, 'duplicate', 'One row per register, target register and record type.')));
    END IF;
    seen := seen || ((e ->> 'register_key') || '/' || (e ->> 'target_register') || '/' || rt);
  END LOOP;
  SELECT coalesce(max(sort_order), 0) + 10 INTO nxt FROM public.register_chain_rules;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    SELECT * INTO o FROM public.register_chain_rules t WHERE t.register_key = e ->> 'register_key' AND t.target_register = e ->> 'target_register' AND t.record_type = coalesce(e ->> 'record_type', '');
    IF FOUND THEN
      act := coalesce((e ->> 'is_active')::boolean, o.is_active);
      UPDATE public.register_chain_rules SET prefill = coalesce(e -> 'prefill', o.prefill), is_active = act, rev = o.rev + 1
       WHERE register_key = o.register_key AND target_register = o.target_register AND record_type = o.record_type
         AND (prefill, is_active) IS DISTINCT FROM (coalesce(e -> 'prefill', o.prefill), act);
    ELSE
      INSERT INTO public.register_chain_rules (register_key, target_register, record_type, prefill, sort_order, is_active)
      VALUES (e ->> 'register_key', e ->> 'target_register', coalesce(e ->> 'record_type', ''), coalesce(e -> 'prefill', '{}'::jsonb),
              coalesce((e ->> 'sort_order')::integer, nxt), coalesce((e ->> 'is_active')::boolean, false));
      nxt := nxt + 10;
    END IF;
  END LOOP;
  IF (public.register_chain_rules_json() -> 'rows') IS DISTINCT FROM (before -> 'rows') THEN
    PERFORM public.log_audit_write('register_chain_rules_update', 'setting', 'register_chain_rules', before -> 'rows', public.register_chain_rules_json() -> 'rows', p_reason);
  END IF;
  RETURN public.register_chain_rules_json();
END $$;

-- Data reset coverage (0152). data_reset_plan() and data_reset_core() are accumulating functions: the stored text is patched in place and idempotently
-- (0361 / 0887 / 5067 pattern), never redefined from an old base, and every anchor must hit exactly once.
--   register_chain_rules: configuration (KEEP), next to register_link_fills of 0772.
--   register_chain_log: cascades from register_records (ON DELETE CASCADE), so it is a MIXED row that follows its target record's parts (like register_steps),
--   and it is on the cascaded list of data_reset_core, so the reset never deletes it by itself and never leaves a decision missing.
DO $$
DECLARE def text; n integer; pat text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_chain_rules''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, '''register_link_fills''', ''))) / length('''register_link_fills''');
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: the register_link_fills anchor of 0772 matched % times, expected exactly 1', n; END IF;
    def := replace(def, '''register_link_fills''', '''register_link_fills'', ''register_chain_rules''');
  END IF;
  IF position('''register_chain_log''' IN def) = 0 THEN
    pat := '(\(''register_steps'',\s+''mixed'',\s+''\*'',\s+''\(SELECT r\.parts FROM pg_temp\.reset_rec r WHERE r\.id = t\.record_id\)''\),)';
    SELECT count(*) INTO n FROM regexp_matches(def, pat, 'g');
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: the register_steps row matched % times, expected exactly 1', n; END IF;
    def := regexp_replace(def, pat,
      '\1 (''register_chain_log'', ''mixed'', ''*'', ''(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.target_record_id)''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text; n integer;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''register_chain_log''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, '''team_scope_checks'', ''comment_mentions'', ', ''))) / length('''team_scope_checks'', ''comment_mentions'', ');
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor matched % times, expected exactly 1', n; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ', '''team_scope_checks'', ''comment_mentions'', ''register_chain_log'', ');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER TABLE public.register_chain_rules OWNER TO sham_definer;
  ALTER TABLE public.register_chain_log OWNER TO sham_definer;
  ALTER FUNCTION register_chain_rules_json() OWNER TO sham_definer;
  ALTER FUNCTION admin_save_register_chain_rules(jsonb, text, integer) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION register_chain_rules_json(), admin_save_register_chain_rules(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION register_chain_rules_json(), admin_save_register_chain_rules(jsonb, text, integer) TO sham_definer;
  GRANT SELECT, UPDATE ON public.register_chain_rules TO sham_reset_owner;
  GRANT SELECT, DELETE ON public.register_chain_log TO sham_reset_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION register_chain_rules_json(), admin_save_register_chain_rules(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
