-- 202701021234_register_pick_fills (C3-03): fill on pick. When a person picks a linked record in a register form, the configured fields of this record that are still empty
-- are filled from the linked record (shown as "filled from the linked record", saved only with the form). OFF by default: the rows are empty until a System Admin adds them.
-- Mirror: apps/api/prisma/migrations/202701021234_register_pick_fills/migration.sql (byte-identical).
--
-- Storage: the setting `pick.fills` {version, rows:[{register_key, link_field, field, source_field, enabled}]}, no table (as `derive.rules`).
-- Reader: pick_fill_values(register, link_field, linked record) is a narrow SECURITY DEFINER function. It returns ONLY the configured source fields of the linked record, only when
-- the caller may read that record (app_region_read), never the record, its other fields or its documents. The API also requires the view of the target register (as the picker).
-- Preview (F11): pick_derive_preview() returns the derived values the picked link will show after save, from the same rules as derive_values(), read-only.
-- Writer: admin_save_pick_fills(config, reason, version): System Admin or admin.settings edit, reason, If-Match, validated against register_fields and register_links_of, audited.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pick.fills', '{"version": 0, "rows": []}'::jsonb,
        'Fill on pick: fields of a register record that are filled from the linked record when it is picked in the form (see migration 8013). Off until rows are added.', now())
ON CONFLICT (key) DO NOTHING;

-- Guard: the key is protected by settings_guarded_keys (as every other single-door setting), so no direct INSERT, UPDATE or DELETE by the application role can bypass the writer's validation.
DROP TRIGGER IF EXISTS b_settings_pick_fills ON settings;
DROP TRIGGER IF EXISTS b_settings_pick_fills_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pick_fills_delete ON settings;
CREATE TRIGGER b_settings_pick_fills BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pick.fills') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pick_fills_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pick.fills' OR NEW.key = 'pick.fills') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pick_fills_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pick.fills') EXECUTE FUNCTION settings_guarded_keys();
GRANT INSERT, UPDATE ON settings TO sham_definer;

CREATE OR REPLACE FUNCTION pick_fills_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'rows', coalesce((SELECT s.value -> 'rows' FROM public.settings s WHERE s.key = 'pick.fills'), '[]'::jsonb),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'pick.fills'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pick.fills'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'pick.fills'),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key,
                    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order), '[]'::jsonb)
                               FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active),
                    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('field', l ->> 'field', 'target_register', l ->> 'target_register')), '[]'::jsonb)
                              FROM jsonb_array_elements(coalesce(public.register_links_of(d.register_key::text), '[]'::jsonb)) l WHERE coalesce(l ->> 'target_register', '') <> '')
                  ) ORDER BY d.register_key), '[]'::jsonb)
                  FROM public.register_definitions d)));
END $$;

CREATE OR REPLACE FUNCTION pick_fill_values(p_register text, p_link_field text, p_target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; row_ jsonb; src record; res jsonb := '{}'::jsonb; v jsonb; actor uuid := public.app_actor();
BEGIN
  IF p_target IS NULL THEN RETURN res; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pick.fills';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rows') <> 'array' THEN RETURN res; END IF;
  FOR row_ IN SELECT * FROM jsonb_array_elements(cfg -> 'rows') LOOP
    IF coalesce((row_ ->> 'enabled')::boolean, false) IS NOT TRUE OR row_ ->> 'register_key' <> p_register OR row_ ->> 'link_field' <> p_link_field THEN CONTINUE; END IF;
    SELECT s.data -> (row_ ->> 'source_field') AS v INTO src
      FROM public.register_records s
      WHERE (s.id = p_target OR s.entity_id = p_target)
        AND s.register_key = (SELECT l ->> 'target_register' FROM jsonb_array_elements(coalesce(public.register_links_of(p_register), '[]'::jsonb)) l WHERE l ->> 'field' = p_link_field LIMIT 1)
        AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL AND public.app_region_read(s.is_global, s.region_id)
      ORDER BY s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    v := src.v;
    IF v IS NOT NULL AND jsonb_typeof(v) <> 'null' AND v <> '""'::jsonb THEN res := res || jsonb_build_object(row_ ->> 'field', v); END IF;
  END LOOP;
  IF actor IS NOT NULL AND res <> '{}'::jsonb THEN
    PERFORM public.log_audit_write('pick_fill_read', 'setting', 'pick.fills', NULL,
      jsonb_build_object('register', p_register, 'link_field', p_link_field, 'fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(res) k)), 'values filled from the linked record on pick');
  END IF;
  RETURN res;
END $$;

-- F11 (area 4): the preview of the derived values of a picked link. For each enabled derive rule of this register that reads this link field from the register of the picked
-- record, the value the record will show after save, from the same rule and the same source as derive_values(); read-only in the form, the server save stays the source of truth.
CREATE OR REPLACE FUNCTION pick_derive_preview(p_register text, p_link_field text, p_target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; rule jsonb; src record; val jsonb; res jsonb := '{}'::jsonb; actor uuid := public.app_actor();
BEGIN
  IF p_target IS NULL THEN RETURN res; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN res; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
    IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'target_register' <> p_register OR coalesce(rule ->> 'link_field', '') <> p_link_field THEN CONTINUE; END IF;
    val := NULL;
    IF rule ->> 'source' = 'external_party' THEN
      SELECT p.id AS pid, p.name, p.type::text AS ptype INTO src
        FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
        WHERE s.register_key = rule ->> 'source_register' AND (s.id = p_target OR s.entity_id = p_target) AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
          AND public.app_region_read(s.is_global, s.region_id)
        ORDER BY s.approved_at DESC NULLS LAST, s.id LIMIT 1;
      IF src.pid IS NOT NULL THEN val := jsonb_build_object('id', src.pid::text, 'name', src.name, 'type', src.ptype); END IF;
    ELSE
      SELECT s.data -> (rule ->> 'source') AS v INTO src
        FROM public.register_records s
        WHERE s.register_key = rule ->> 'source_register' AND (s.id = p_target OR s.entity_id = p_target) AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
          AND coalesce(s.data ->> (rule ->> 'source'), '') <> '' AND public.app_region_read(s.is_global, s.region_id)
        ORDER BY s.approved_at DESC NULLS LAST, s.id LIMIT 1;
      val := src.v;
    END IF;
    IF val IS NOT NULL THEN res := res || jsonb_build_object(rule ->> 'output', val); END IF;
  END LOOP;
  IF actor IS NOT NULL AND res <> '{}'::jsonb THEN
    PERFORM public.log_audit_write('pick_fill_read', 'setting', 'derive.rules', NULL,
      jsonb_build_object('register', p_register, 'link_field', p_link_field, 'preview', (SELECT jsonb_agg(k) FROM jsonb_object_keys(res) k)), 'derived values previewed on pick');
  END IF;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION admin_save_pick_fills(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; r jsonb; i int := 0; kk text; tgt text; seen text[] := ARRAY[]::text[]; id text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'pick.fills' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'pick.fills';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' OR jsonb_typeof(p_config -> 'rows') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with the list of rows.')));
  END IF;
  IF jsonb_array_length(p_config -> 'rows') > 100 THEN errs := errs || public.reg_err_item('/rows', 'too_many', 'At most 100 rows.'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'rows') LOOP
    IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/rows/' || i, 'invalid', 'A row is an object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(r) LOOP
        IF kk NOT IN ('register_key', 'link_field', 'field', 'source_field', 'enabled') THEN errs := errs || public.reg_err_item('/rows/' || i || '/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF jsonb_typeof(r -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/rows/' || i || '/enabled', 'required', 'true or false.'); END IF;
      SELECT l ->> 'target_register' INTO tgt FROM jsonb_array_elements(coalesce(public.register_links_of(coalesce(r ->> 'register_key', '')), '[]'::jsonb)) l WHERE l ->> 'field' = r ->> 'link_field' LIMIT 1;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'register_key') THEN errs := errs || public.reg_err_item('/rows/' || i || '/register_key', 'unknown_register', 'Not a register.');
      ELSIF tgt IS NULL OR tgt = '' THEN errs := errs || public.reg_err_item('/rows/' || i || '/link_field', 'unknown_link', 'A link field of this register.');
      ELSE
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'register_key' AND f.code = r ->> 'field' AND f.is_active) OR r ->> 'field' = r ->> 'link_field' THEN
          errs := errs || public.reg_err_item('/rows/' || i || '/field', 'unknown_field', 'A field of this register other than the link.');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = tgt AND f.code = r ->> 'source_field' AND f.is_active) THEN
          errs := errs || public.reg_err_item('/rows/' || i || '/source_field', 'unknown_field', 'A field of the linked register.');
        END IF;
        id := (r ->> 'register_key') || '.' || (r ->> 'link_field') || '.' || coalesce(r ->> 'field', '');
        IF id = ANY (seen) THEN errs := errs || public.reg_err_item('/rows/' || i || '/field', 'duplicate', 'One row per link and field.'); ELSE seen := seen || id; END IF;
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.pick_fills_json() - 'registers' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pick.fills', jsonb_build_object('rows', p_config -> 'rows', 'version', v + 1),
          'Fill on pick: fields of a register record that are filled from the linked record when it is picked in the form (see migration 8013). Off until rows are added.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.pick_fills_json();
  PERFORM public.log_audit_write('pick_fills_update', 'setting', 'pick.fills', before, after - 'registers' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

GRANT SELECT ON settings, register_records, external_parties, register_definitions, register_fields, audit_log TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pick_fills_json()', 'pick_fill_values(text,text,uuid)', 'pick_derive_preview(text,text,uuid)', 'admin_save_pick_fills(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
END $$;
