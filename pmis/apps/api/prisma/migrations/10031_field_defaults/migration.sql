-- Per-user field defaults E11 and per-project defaults for PMO registers (M5-3).
--
-- A person can mark one of their own record templates as the default for a register: the
-- default fills a new form of that register (form fill only, never a stored value). An
-- explicit template always wins over the default, and the default never overwrites what
-- the person already typed. One active default per person and register, enforced by a
-- partial unique index. Hiding a template revokes its default; asking for a default on
-- someone else's template answers 404; every default switch is audited.
--
-- Project-level defaults (P5-2): one program-level default per register, set by a System
-- Admin (or an all-regions delegate of settings edit) from a template's values, stored as
-- a payload snapshot. There is no project entity on main yet, so the default is keyed by
-- register_key alone; per-project scoping by project_id is the named follow-up when the
-- PMO projects table lands (see pmis/docs/spec/field-defaults.md). Fill precedence:
-- explicit template > personal default > project default > empty.
--
-- Spec migration 0949 renumbered to 10031: wave-0 migration block 10030-10039 (collision
-- guard, Dec 2026). Contract 0.15.10031 (openapi changelog). Mirror:
-- pmis/db/sql/10031_field_defaults.sql (byte-identical; check-mirrors.sh enforces it).

ALTER TABLE public.user_record_templates ADD COLUMN is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX user_record_templates_default_uq ON public.user_record_templates (user_id, register_key) WHERE is_active AND is_default;

CREATE TABLE public.project_record_defaults (
  register_key text PRIMARY KEY CHECK (register_key ~ '^[a-z][a-z0-9_-]{0,80}$'),
  payload      jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 20480),
  record_type  text CHECK (record_type IS NULL OR record_type ~ '^[a-z][a-z0-9_-]{0,80}$'),
  set_by       uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  reason       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.project_record_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_record_defaults FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.project_record_defaults FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- record_tpl_json gains the default flag. Patched in place (anchor: the created_at pair) so
-- a later migration that changed the shape is never silently overwritten.
DO $$
DECLARE def text; anchor text := $a$'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))$a$;
  replacement text := $a$'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'is_default', t.is_default)$a$;
  hits int;
BEGIN
  def := public.pg_get_functiondef('public.record_tpl_json(public.user_record_templates)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'record_tpl_json not found'; END IF;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'record_tpl_json: expected one created_at pair to patch, found %', hits; END IF;
  def := replace(def, anchor, replacement);
  EXECUTE def;
END $$;

-- Set one of the caller's own active templates as the default for its register. The previous
-- default (if a different template) is cleared in the same write; the switch is audited with
-- the previous default named, so every switch leaves a row, not only the first set.
-- A template that is not the caller's own (or not active) answers not_found: 404, never 403.
CREATE OR REPLACE FUNCTION public.record_tpl_set_default(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE; old_id uuid; old_name text;
BEGIN
  SELECT * INTO t FROM public.user_record_templates WHERE id = p_id AND user_id = a AND is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  SELECT id, name INTO old_id, old_name FROM public.user_record_templates
    WHERE user_id = a AND register_key = t.register_key AND is_active AND is_default AND id <> t.id;
  UPDATE public.user_record_templates SET is_default = false
    WHERE user_id = a AND register_key = t.register_key AND is_active AND is_default AND id <> t.id;
  IF NOT t.is_default THEN
    UPDATE public.user_record_templates SET is_default = true WHERE id = t.id;
    PERFORM public.log_audit_write('field_default_set', 'user_record_template', p_id::text,
      jsonb_build_object('is_default', false, 'register_key', t.register_key, 'name', t.name,
        'previous_default', CASE WHEN old_id IS NULL THEN NULL ELSE jsonb_build_object('id', old_id, 'name', old_name) END),
      jsonb_build_object('is_default', true, 'register_key', t.register_key, 'name', t.name),
      'Set as the default template for this register.');
  END IF;
  SELECT * INTO t FROM public.user_record_templates WHERE id = p_id;
  RETURN public.record_tpl_json(t);
END $$;

-- Clear the caller's default for a register. A no-op when none is set (still 200); audited
-- only when a default was actually cleared.
CREATE OR REPLACE FUNCTION public.record_tpl_clear_default(p_register text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.user_record_templates WHERE user_id = a AND register_key = p_register AND is_active AND is_default;
  IF t.id IS NOT NULL THEN
    UPDATE public.user_record_templates SET is_default = false WHERE id = t.id;
    PERFORM public.log_audit_write('field_default_cleared', 'user_record_template', t.id::text,
      jsonb_build_object('is_default', true, 'register_key', t.register_key, 'name', t.name),
      jsonb_build_object('is_default', false, 'register_key', t.register_key, 'name', t.name),
      'Cleared the default template for this register.');
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'is_default', false, 'template_id', t.id);
END $$;

-- Hiding a template revokes its default (R5-06). Patched in place: the UPDATE also clears
-- is_default, and the revocation is audited when the hidden template was the default.
DO $$
DECLARE def text;
  anchor_a text := 'UPDATE public.user_record_templates x SET is_active = false WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;';
  replace_a text := 'SELECT is_default INTO was_default FROM public.user_record_templates WHERE id = p_id AND user_id = a AND is_active;
  UPDATE public.user_record_templates x SET is_active = false, is_default = false WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;';
  anchor_b text := '  IF t.id IS NULL THEN PERFORM public.sv_fail(''not_found'', ''The template does not exist.''); END IF;';
  replace_b text := '  IF t.id IS NULL THEN PERFORM public.sv_fail(''not_found'', ''The template does not exist.''); END IF;
  IF coalesce(was_default, false) THEN PERFORM public.log_audit_write(''field_default_cleared'', ''user_record_template'', p_id::text,
      jsonb_build_object(''is_default'', true, ''register_key'', t.register_key, ''name'', t.name),
      jsonb_build_object(''is_default'', false, ''register_key'', t.register_key, ''name'', t.name),
      ''Hiding the template revokes its default.''); END IF;';
  anchor_c text := 'DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;';
  replace_c text := 'DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE; was_default boolean := false;';
  hits int;
BEGIN
  def := public.pg_get_functiondef('public.record_tpl_archive(uuid)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'record_tpl_archive not found'; END IF;
  hits := (length(def) - length(replace(def, anchor_a, ''))) / length(anchor_a);
  IF hits <> 1 THEN RAISE EXCEPTION 'record_tpl_archive: expected one UPDATE to patch, found %', hits; END IF;
  def := replace(def, anchor_a, replace_a);
  hits := (length(def) - length(replace(def, anchor_b, ''))) / length(anchor_b);
  IF hits <> 1 THEN RAISE EXCEPTION 'record_tpl_archive: expected one not_found check to patch, found %', hits; END IF;
  def := replace(def, anchor_b, replace_b);
  hits := (length(def) - length(replace(def, anchor_c, ''))) / length(anchor_c);
  IF hits <> 1 THEN RAISE EXCEPTION 'record_tpl_archive: expected one DECLARE to patch, found %', hits; END IF;
  def := replace(def, anchor_c, replace_c);
  EXECUTE def;
END $$;

-- The program-level default of a register, if one is set (null when none).
CREATE OR REPLACE FUNCTION public.project_record_default_json(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('register_key', d.register_key, 'record_type', d.record_type, 'data', d.payload,
      'set_by', d.set_by, 'updated_at', to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
  FROM public.project_record_defaults d WHERE d.register_key = p_register;
$$;

-- Set (or replace) the program-level default of a register from a template's values.
-- System Admin, or an all-regions delegate of settings edit, with a reason; audited.
CREATE OR REPLACE FUNCTION public.admin_set_project_record_default(p_register text, p_type text, p_data jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before_ jsonb; a uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR pg_column_size(p_data) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object of at most 20 KB.'); END IF;
  a := public.app_actor();
  before_ := public.project_record_default_json(p_register);
  INSERT INTO public.project_record_defaults (register_key, payload, record_type, set_by, reason)
    VALUES (p_register, p_data, p_type, a, btrim(p_reason))
    ON CONFLICT (register_key) DO UPDATE SET payload = EXCLUDED.payload, record_type = EXCLUDED.record_type,
      set_by = EXCLUDED.set_by, reason = EXCLUDED.reason, updated_at = clock_timestamp();
  PERFORM public.log_audit_write('project_record_default_set', 'project_record_default', p_register,
    before_, public.project_record_default_json(p_register), btrim(p_reason));
  RETURN public.project_record_default_json(p_register);
END $$;

-- Clear the program-level default of a register. A no-op when none is set; audited only
-- when one was actually cleared.
CREATE OR REPLACE FUNCTION public.admin_clear_project_record_default(p_register text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  before_ := public.project_record_default_json(p_register);
  IF before_ IS NOT NULL THEN
    DELETE FROM public.project_record_defaults WHERE register_key = p_register;
    PERFORM public.log_audit_write('project_record_default_cleared', 'project_record_default', p_register,
      before_, NULL, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('register_key', p_register, 'data', NULL);
END $$;

-- Ownership and grants (0166 pattern, as in 0741)
DO $$
BEGIN
  ALTER TABLE public.project_record_defaults OWNER TO pmis_definer;
  ALTER FUNCTION public.record_tpl_set_default(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_tpl_clear_default(text) OWNER TO pmis_definer;
  ALTER FUNCTION public.project_record_default_json(text) OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_set_project_record_default(text, text, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_clear_project_record_default(text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.record_tpl_set_default(uuid), public.record_tpl_clear_default(text),
    public.project_record_default_json(text), public.admin_set_project_record_default(text, text, jsonb, text),
    public.admin_clear_project_record_default(text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.record_tpl_set_default(uuid), public.record_tpl_clear_default(text),
    public.project_record_default_json(text), public.admin_set_project_record_default(text, text, jsonb, text),
    public.admin_clear_project_record_default(text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.project_record_defaults TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_tpl_set_default(uuid), public.record_tpl_clear_default(text),
      public.project_record_default_json(text), public.admin_set_project_record_default(text, text, jsonb, text),
      public.admin_clear_project_record_default(text, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the project defaults are configuration, KEPT with the personal
-- templates. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''project_record_defaults''' IN def) = 0 THEN
    IF position('''user_record_templates''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_record_templates''', '''user_record_templates'', ''project_record_defaults''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.project_record_defaults TO pmis_reset_owner;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_defaults_applied', 'migration', '10031_field_defaults',
        jsonb_build_object('migration', '10031_field_defaults', 'spec_migration', 949,
          'adds', ARRAY['user_record_templates.is_default', 'project_record_defaults'],
          'functions', ARRAY['record_tpl_set_default', 'record_tpl_clear_default', 'project_record_default_json', 'admin_set_project_record_default', 'admin_clear_project_record_default']),
        'Migration 10031: per-user field defaults E11 and per-project defaults for PMO registers (M5-3).');
