-- 202701021323_shared_record_templates: ENG-9b, shared record templates managed by an administrator (the personal ones of 0741 stay as they are).
-- Mirror: apps/api/prisma/migrations/202701021323_shared_record_templates/migration.sql (kept byte-identical in db/sql/202701021323_shared_record_templates.sql).
--
-- OFF by default. An administrator turns it on in Settings > Screens > Interface (ui.features section shared_templates, switch `enabled`).
--   1. shared_record_templates: name, register, optional record type, plain field values (an object of at most 20 KB), active flag, who saved it. Hidden, never
--      deleted. At most 50 active per register, names unique per register among the active ones. Row security: a row is readable only by a person who can read that register (the module view right of the register, or System Admin),
--      written by nobody directly (only the two routines below, which run as the definer).
--   2. shared_tpl_list(register_key): the active templates of one register; an empty list while the switch is off. An empty list for a person who cannot read the register. A template only fills a form: the normal create still checks every right, field rule and value, so using one widens nothing.
--   3. shared_tpl_save(id, register_key, name, record_type, data, reason) and shared_tpl_archive(id, reason): guarded by the existing admin.settings check
--      (all regions, calc_require_admin), a reason of 3 characters, one audit row each (`shared_tpl_save`, `shared_tpl_archive`).
--   4. ui_features_seed() and ui_features_validate(jsonb) patched in place and idempotently (the 1076 pattern) for the section shared_templates.
--   Grants: sham_app gets SELECT on the table and EXECUTE on exactly shared_tpl_list, shared_tpl_save and shared_tpl_archive. Nothing else.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE shared_record_templates (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key  text NOT NULL CHECK (register_key ~ '^[a-z][a-z0-9_-]{0,80}$'),
  name          text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  record_type   text CHECK (record_type IS NULL OR record_type ~ '^[a-z][a-z0-9_-]{0,80}$'),
  payload       jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 20480),
  is_active     boolean NOT NULL DEFAULT true,
  created_by    uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX shared_record_templates_name_uq ON shared_record_templates (register_key, lower(btrim(name))) WHERE is_active;

ALTER TABLE shared_record_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_record_templates FORCE ROW LEVEL SECURITY;
-- Select only for people who can read that register: the module right of the register (sv_module_ok, 0138: System Admin, or the view right of its module).
CREATE POLICY rls_select ON shared_record_templates FOR SELECT USING (app_is_seeding() OR public.sv_module_ok('register-' || register_key, app_actor()));
CREATE POLICY rls_seed_write ON shared_record_templates FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION shared_tpl_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'shared_templates', 'enabled'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

CREATE OR REPLACE FUNCTION shared_tpl_json(t public.shared_record_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'register_key', t.register_key, 'name', t.name, 'record_type', t.record_type, 'data', t.payload, 'shared', true,
    'updated_at', to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

CREATE OR REPLACE FUNCTION shared_tpl_list(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.sv_actor() IS NULL OR NOT public.shared_tpl_on() OR NOT public.sv_module_ok('register-' || p_register, public.sv_actor()) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.shared_tpl_json(t) ORDER BY lower(t.name)) FROM public.shared_record_templates t WHERE t.is_active AND t.register_key = p_register), '[]'::jsonb);
END $$;

-- p_id NULL creates; otherwise renames or replaces the values of an active shared template.
CREATE OR REPLACE FUNCTION shared_tpl_save(p_id uuid, p_register text, p_name text, p_type text, p_data jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_name, '')); t public.shared_record_templates%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR pg_column_size(p_data) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object of at most 20 KB.'); END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.shared_record_templates x WHERE x.is_active AND x.register_key = p_register) >= 50 THEN PERFORM public.sv_fail('validation_failed', 'At most 50 shared templates per register. Hide one that is no longer used.'); END IF;
    IF EXISTS (SELECT 1 FROM public.shared_record_templates x WHERE x.is_active AND x.register_key = p_register AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'A shared template with this name already exists.'); END IF;
    INSERT INTO public.shared_record_templates (register_key, name, record_type, payload, created_by) VALUES (p_register, n, p_type, p_data, a) RETURNING * INTO t;
  ELSE
    SELECT * INTO t FROM public.shared_record_templates x WHERE x.id = p_id AND x.is_active;
    IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
    before := public.shared_tpl_json(t);
    IF EXISTS (SELECT 1 FROM public.shared_record_templates x WHERE x.is_active AND x.register_key = t.register_key AND x.id <> t.id AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'A shared template with this name already exists.'); END IF;
    UPDATE public.shared_record_templates x SET name = n, record_type = p_type, payload = p_data, updated_at = now() WHERE x.id = t.id RETURNING * INTO t;
  END IF;
  PERFORM public.calc_audit('shared_tpl_save', 'shared_record_template', t.id::text, before, public.shared_tpl_json(t), btrim(p_reason));
  RETURN public.shared_tpl_json(t);
END $$;

-- Hide (never delete).
CREATE OR REPLACE FUNCTION shared_tpl_archive(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.shared_record_templates%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.shared_record_templates x WHERE x.id = p_id AND x.is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  before := public.shared_tpl_json(t);
  UPDATE public.shared_record_templates x SET is_active = false, updated_at = now() WHERE x.id = t.id RETURNING * INTO t;
  PERFORM public.calc_audit('shared_tpl_archive', 'shared_record_template', t.id::text, before, public.shared_tpl_json(t), btrim(p_reason));
  RETURN public.shared_tpl_json(t);
END $$;

-- ui.features section shared_templates (1076 pattern): patched in place, idempotent, an error when an anchor is missing.
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"shared_templates": {"enabled": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''shared_templates'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'shared_templates';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/shared_templates', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'enabled' THEN errs := errs || public.reg_err_item('/sections/shared_templates/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/shared_templates/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"shared_templates"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/shared_templates' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Ownership and grants (0166 pattern). The application role gets exactly the three routines and read access to the table.
DO $$
BEGIN
  ALTER TABLE shared_record_templates OWNER TO sham_definer;
  ALTER FUNCTION shared_tpl_on() OWNER TO sham_definer;
  ALTER FUNCTION shared_tpl_json(public.shared_record_templates) OWNER TO sham_definer;
  ALTER FUNCTION shared_tpl_list(text) OWNER TO sham_definer;
  ALTER FUNCTION shared_tpl_save(uuid, text, text, text, jsonb, text) OWNER TO sham_definer;
  ALTER FUNCTION shared_tpl_archive(uuid, text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION shared_tpl_on(), shared_tpl_json(public.shared_record_templates), shared_tpl_list(text), shared_tpl_save(uuid, text, text, text, jsonb, text), shared_tpl_archive(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION shared_tpl_on(), shared_tpl_json(public.shared_record_templates), shared_tpl_list(text), shared_tpl_save(uuid, text, text, text, jsonb, text), shared_tpl_archive(uuid, text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON shared_record_templates TO sham_app;
    GRANT EXECUTE ON FUNCTION shared_tpl_list(text), shared_tpl_save(uuid, text, text, text, jsonb, text), shared_tpl_archive(uuid, text) TO sham_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON shared_record_templates FROM sham_app, sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): administrator configuration, KEPT with saved_views (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''shared_record_templates''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''shared_record_templates''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.shared_record_templates TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('shared_record_templates_applied', 'workflow', NULL,
        jsonb_build_object('table', 'shared_record_templates', 'routines', jsonb_build_array('shared_tpl_list', 'shared_tpl_save', 'shared_tpl_archive'), 'ui_features', 'section shared_templates added, off by default'),
        'ENG-9b (migration 1457): shared record templates, administrator-managed, off by default. (migration 1457, contract 0.15.1457).');
