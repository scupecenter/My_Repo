-- 0949_field_defaults (review backlog E11): per-user field defaults, on the personal record templates of 0741. A person marks one of their own templates as "my
-- default" for a register; a new record of that register opens filled with it. It only fills the form: the normal create still checks every right, field rule and value.
-- Mirror: apps/api/prisma/migrations/0949_field_defaults/migration.sql (kept byte-identical).
--   1. user_record_templates.is_default (at most one active default per person and register).
--   2. record_tpl_json shows it; record_tpl_archive clears it; record_tpl_set_default(id, on) sets or clears it.
--   3. Setting: the section "field_defaults" of ui.features (switch, on by default).
-- Additive and idempotent.

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE user_record_templates ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS user_record_templates_default_uq ON user_record_templates (user_id, register_key) WHERE is_active AND is_default;

CREATE OR REPLACE FUNCTION record_tpl_json(t public.user_record_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'register_key', t.register_key, 'name', t.name, 'record_type', t.record_type, 'data', t.payload, 'is_default', t.is_default, 'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

CREATE OR REPLACE FUNCTION record_tpl_archive(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
BEGIN
  UPDATE public.user_record_templates x SET is_active = false, is_default = false WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  RETURN public.record_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_set_default(p_id uuid, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.user_record_templates x WHERE x.id = p_id AND x.user_id = a AND x.is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF p_on IS NULL THEN PERFORM public.sv_fail('validation_failed', 'Say whether it is your default.'); END IF;
  IF p_on THEN
    UPDATE public.user_record_templates x SET is_default = false WHERE x.user_id = a AND x.register_key = t.register_key AND x.is_active AND x.is_default AND x.id <> t.id;
  END IF;
  UPDATE public.user_record_templates x SET is_default = p_on WHERE x.id = t.id RETURNING * INTO t;
  RETURN public.record_tpl_json(t);
END $$;

DO $$
BEGIN
  ALTER FUNCTION record_tpl_json(public.user_record_templates) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_archive(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_set_default(uuid, boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_tpl_json(public.user_record_templates), record_tpl_archive(uuid), record_tpl_set_default(uuid, boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_tpl_json(public.user_record_templates), record_tpl_archive(uuid), record_tpl_set_default(uuid, boolean) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_tpl_archive(uuid), record_tpl_set_default(uuid, boolean) TO pmis_app;
  END IF;
END $$;

-- Setting: the section field_defaults of ui.features. Anchors that survive other sections being added after unsaved_guard.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"field_defaults": {"enabled": true}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ''finance_hub''';
  list_add text := '''unsaved_guard'', ''finance_hub'', ''field_defaults''';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'field_defaults';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_defaults', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'enabled' THEN
          errs := errs || public.reg_err_item('/sections/field_defaults/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'enabled') IS NOT NULL AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_defaults/enabled', 'invalid', 'true or false.'); END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_defaults"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('field_defaults' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_defaults_applied', 'workflow', NULL,
        jsonb_build_object('record_templates', 'is_default added', 'ui_features', 'section field_defaults added to ui.features', 'enabled', true),
        'Per-user field defaults on personal record templates (migration 0949).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
