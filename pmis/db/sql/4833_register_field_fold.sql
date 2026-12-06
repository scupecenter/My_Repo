-- 4833_register_field_fold (contract 0.15.4833, U-27 step 4): the register field store folded into the one field definition table, behind the off-by-default
-- setting fields.register_fold. Mirror: db/sql/4833_register_field_fold.sql (kept identical).
--
-- Additive and reversible. The migration moves no row: it widens the two field enums, adds the register-only columns to field_definitions, seeds the setting
-- off, and installs the fold, unfold, parity, state and door functions. register_fields stays the store every reader and writer uses until an administrator
-- turns the setting on; turning it on runs the fold and refuses while a parity run is not empty. The table itself is dropped in a later reviewed change (the
-- U-27 spec), never here. Field permissions are not part of register fields and are not touched. No new permission key, no role, no access widening.
--   field_definitions gains: entity_type value 'register', register_key (the owner key of a register row), is_actual, derived, options, in_list and
--     list_catalogue, and the data_type values the register store uses (long_text, email, phone, link, datetime, currency, percentage, yes_no, multi_user,
--     site, multi_site, warehouse_item, document, child_list, computed). A register row is exactly a row with entity_type 'register' and register_key set;
--     (register_key, code) is unique there, as in register_fields.
--   register_fields_fold(): one field_definitions row per register_fields row, ON CONFLICT (register_key, code) DO UPDATE only where a value differs (idempotent: a second run writes 0). Returns rows written.
--   register_fields_unfold(): removes exactly the folded rows (entity_type 'register'). Returns rows removed.
--   register_fields_fold_parity(): rows missing in the fold, only in the fold, or with a different label, type, flag, section, order, options or list
--     (empty = in step).
--   register_fold_state(): the read door: the switch, row counts, open parity rows, version and can_edit.
--   admin_set_register_fold(p_enabled, p_reason, p_version): the write door. 'fields' admin right, reason, version, audit row register_fold_update with
--     before and after. ON runs the fold and refuses when a parity run is not empty; OFF only flips the switch (the folded rows stay for the next ON).
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owned by pmis_definer.
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'register';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'long_text';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'email';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'phone';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'link';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'datetime';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'currency';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'percentage';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'yes_no';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'multi_user';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'site';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'multi_site';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'warehouse_item';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'document';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'child_list';
ALTER TYPE "FieldDataType" ADD VALUE IF NOT EXISTS 'computed';

ALTER TABLE field_definitions
  ADD COLUMN IF NOT EXISTS register_key text,
  ADD COLUMN IF NOT EXISTS is_actual boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS derived boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS options jsonb,
  ADD COLUMN IF NOT EXISTS in_list boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS list_catalogue text;

ALTER TABLE field_definitions DROP CONSTRAINT IF EXISTS field_definitions_register_owner_check;
ALTER TABLE field_definitions ADD CONSTRAINT field_definitions_register_owner_check
  CHECK ((entity_type = 'register') = (register_key IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS field_definitions_register_code_key ON field_definitions (register_key, code) WHERE entity_type = 'register';

GRANT SELECT, INSERT, UPDATE, DELETE ON field_definitions TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('fields.register_fold', '{"enabled": false}'::jsonb,
        'U-27 step 4 (4833): off by default. On: register fields are read from field_definitions (the fold), not register_fields. Changed only through admin_set_register_fold.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_register_fold ON settings;
DROP TRIGGER IF EXISTS b_settings_register_fold_update ON settings;
DROP TRIGGER IF EXISTS b_settings_register_fold_delete ON settings;
CREATE TRIGGER b_settings_register_fold BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'fields.register_fold') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_register_fold_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'fields.register_fold' OR NEW.key = 'fields.register_fold') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_register_fold_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'fields.register_fold') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION register_fields_fold() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  INSERT INTO public.field_definitions (entity_type, register_key, code, label_en, label_ar, data_type, required, section, sort_order, is_active,
                                        is_actual, derived, options, in_list, list_catalogue)
  SELECT 'register', f.register_key, f.code, f.label_en, f.label_ar, f.field_type::text::"FieldDataType", f.required, f.section, f.sort_order, f.is_active,
         f.is_actual, f.derived, f.options, f.in_list, f.list_catalogue
  FROM public.register_fields f
  ON CONFLICT (register_key, code) WHERE entity_type = 'register' DO UPDATE SET
    label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, data_type = EXCLUDED.data_type, required = EXCLUDED.required,
    section = EXCLUDED.section, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active, is_actual = EXCLUDED.is_actual,
    derived = EXCLUDED.derived, options = EXCLUDED.options, in_list = EXCLUDED.in_list, list_catalogue = EXCLUDED.list_catalogue
  WHERE (field_definitions.label_en, field_definitions.label_ar, field_definitions.data_type, field_definitions.required, field_definitions.section,
         field_definitions.sort_order, field_definitions.is_active, field_definitions.is_actual, field_definitions.derived, field_definitions.options,
         field_definitions.in_list, field_definitions.list_catalogue)
    IS DISTINCT FROM (EXCLUDED.label_en, EXCLUDED.label_ar, EXCLUDED.data_type, EXCLUDED.required, EXCLUDED.section, EXCLUDED.sort_order,
         EXCLUDED.is_active, EXCLUDED.is_actual, EXCLUDED.derived, EXCLUDED.options, EXCLUDED.in_list, EXCLUDED.list_catalogue);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION register_fields_unfold() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  DELETE FROM public.field_definitions d WHERE d.entity_type = 'register';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION register_fields_fold_parity() RETURNS TABLE (register_key text, code text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.register_key, f.code, 'missing in the fold'::text FROM public.register_fields f
   WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.field_definitions d WHERE d.entity_type = 'register' AND d.register_key = f.register_key AND d.code = f.code)
  UNION ALL
  SELECT d.register_key, d.code, 'only in the fold' FROM public.field_definitions d
   WHERE public.app_actor() IS NOT NULL AND d.entity_type = 'register'
     AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = d.register_key AND f.code = d.code)
  UNION ALL
  SELECT f.register_key, f.code, 'label, type, flags, section, order, options or list differs' FROM public.register_fields f
   JOIN public.field_definitions d ON d.entity_type = 'register' AND d.register_key = f.register_key AND d.code = f.code
   WHERE public.app_actor() IS NOT NULL AND (d.label_en IS DISTINCT FROM f.label_en OR d.label_ar IS DISTINCT FROM f.label_ar
     OR d.data_type::text <> f.field_type OR d.required <> f.required OR d.section IS DISTINCT FROM f.section OR d.sort_order <> f.sort_order
     OR d.is_active <> f.is_active OR d.is_actual <> f.is_actual OR d.derived <> f.derived OR d.options IS DISTINCT FROM f.options
     OR d.in_list <> f.in_list OR d.list_catalogue IS DISTINCT FROM f.list_catalogue);
$$;

CREATE OR REPLACE FUNCTION register_fold_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; en boolean := false; src integer; dst integer; open integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'fields.register_fold';
  IF s.key IS NOT NULL AND jsonb_typeof(s.value) = 'object' AND jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN en := (s.value ->> 'enabled')::boolean; END IF;
  SELECT count(*) INTO src FROM public.register_fields;
  SELECT count(*) INTO dst FROM public.field_definitions d WHERE d.entity_type = 'register';
  SELECT count(*) INTO open FROM public.register_fields_fold_parity() p;
  RETURN jsonb_build_object('enabled', en, 'register_rows', src, 'folded_rows', dst, 'parity_open', open,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('fields.register_fold'),
    'can_edit', (public.app_actor_is_admin('fields', 'edit') AND public.app_actor_region_filter('fields', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_register_fold(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the register field fold is on.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('fields.register_fold', '{"enabled": false}'::jsonb,
          'U-27 step 4 (4833): off by default. On: register fields are read from field_definitions (the fold), not register_fields. Changed only through admin_set_register_fold.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'fields.register_fold' FOR UPDATE;
  cur := public.register_fold_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The register field fold is already in that state.'));
  END IF;
  IF p_enabled THEN
    PERFORM public.register_fields_fold();
    IF (SELECT count(*) FROM public.register_fields_fold_parity() p) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'not_in_step', 'The fold does not match register_fields; see the parity list.')));
    END IF;
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'fields.register_fold';
  res := public.register_fold_state();
  PERFORM public.log_audit_write('register_fold_update', 'setting', 'fields.register_fold',
    jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION register_fields_fold() OWNER TO pmis_definer;
  ALTER FUNCTION register_fields_unfold() OWNER TO pmis_definer;
  ALTER FUNCTION register_fields_fold_parity() OWNER TO pmis_definer;
  ALTER FUNCTION register_fold_state() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_register_fold(boolean, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_fields_fold(), register_fields_unfold(), register_fields_fold_parity(), register_fold_state(), admin_set_register_fold(boolean, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION register_fields_fold(), register_fields_unfold(), register_fields_fold_parity(), register_fold_state(), admin_set_register_fold(boolean, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_fields_fold(), register_fields_unfold(), register_fields_fold_parity(), register_fold_state(), admin_set_register_fold(boolean, text, integer) TO pmis_app;
  END IF;
END $$;
