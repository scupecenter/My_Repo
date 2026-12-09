-- 3904_register_lookup_column: a `lookup` column type for registers, set in Settings > Register columns.
-- Mirror: db/sql/3904_register_lookup_column.sql (kept identical to prisma/migrations/3904_register_lookup_column/migration.sql).
--
--   A `lookup` column shows a value of the record that one of the register's declared links points to (for example the PO number of the linked procurement order).
--   It is a text column (derived, so it is read-only for people) with options {"format": "lookup", "link_field": <a declared link of this register>, "source_field": <a column of the target register>}.
--   Nothing is copied: the value is read when the record is read (no stored copy, no trigger, no table), so it never goes stale. reg_data_for, the one projection the list, the record,
--   the export, the saved views, the filter and the list search already read, adds it. The reader needs the view right of the target register in the record's region
--   (the same test as the link picker); a target the reader cannot see, a removed link or a link that points at nothing shows an empty value.
--   A lookup does not read another lookup, and a link to Financial Advances is refused (its amounts are hidden by rule).
--   Additive: no new table, no new column, no permission or grant change. Off by default (a register has no lookup column until an admin adds one).
--   admin_reg_field_save (the 0957 door) is wrapped again: its body is renamed, not edited. A lookup column keeps its type, like a scan or a computed column.

-- rcol_eff_type and rcol_json are patched in place (never a whole redefinition), anchored on a marker and idempotent.
DO $$
DECLARE def text; marker text;
BEGIN
  def := pg_get_functiondef('public.rcol_eff_type(text,jsonb)'::regprocedure);
  IF position('''lookup''' IN def) = 0 THEN
    marker := '''scan'')';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_eff_type() has no text format list to patch'; END IF;
    EXECUTE replace(def, marker, '''scan'', ''lookup'')');
  END IF;
  def := pg_get_functiondef('public.rcol_json(public.register_fields)'::regprocedure);
  IF position('''lookup'', f.options' IN def) = 0 THEN
    marker := '''version'', f.version)';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_json() has no version key to patch'; END IF;
    EXECUTE replace(def, marker, marker || E'\n    || CASE WHEN f.field_type = ''text'' AND jsonb_typeof(f.options) = ''object'' AND f.options ->> ''format'' = ''lookup''\n            THEN jsonb_build_object(''lookup'', f.options - ''format'') ELSE ''{}''::jsonb END');
  END IF;
END $$;

-- The check of the settings of a lookup column of a register; returns the options to store.
CREATE OR REPLACE FUNCTION rcol_check_lookup(p_register text, p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text; lf text; sf text; l public.register_links%ROWTYPE; s public.register_fields%ROWTYPE;
BEGIN
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN PERFORM public.rcol_err('/lookup', 'invalid', 'An object with link_field and source_field.'); END IF;
  FOR k IN SELECT jsonb_object_keys(p_cfg) LOOP
    IF k NOT IN ('link_field', 'source_field') THEN PERFORM public.rcol_err('/lookup/' || k, 'unknown_field', 'This key cannot be set.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_cfg -> 'link_field') IS DISTINCT FROM 'string' OR jsonb_typeof(p_cfg -> 'source_field') IS DISTINCT FROM 'string' THEN
    PERFORM public.rcol_err('/lookup', 'invalid', 'link_field and source_field are both needed (column codes).');
  END IF;
  lf := p_cfg ->> 'link_field';
  sf := p_cfg ->> 'source_field';
  SELECT * INTO l FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = lf AND x.is_active;
  IF NOT FOUND THEN PERFORM public.rcol_err('/lookup/link_field', 'invalid', 'Not a declared link of this register (Settings > Register links).'); END IF;
  IF l.target_register = 'financial_advances' THEN
    PERFORM public.rcol_err('/lookup/link_field', 'invalid', 'A lookup cannot read Financial Advances (its amounts are hidden by rule).');
  END IF;
  SELECT * INTO s FROM public.register_fields x WHERE x.register_key = l.target_register AND x.code = sf AND x.is_active;
  IF NOT FOUND THEN PERFORM public.rcol_err('/lookup/source_field', 'invalid', 'Not an active column of the linked register (' || l.target_register || ').'); END IF;
  IF s.field_type IN ('child_list', 'file') OR public.rcol_eff_type(s.field_type, s.options) = 'lookup' THEN
    PERFORM public.rcol_err('/lookup/source_field', 'invalid', 'A lookup reads a plain value: not a table, a file or another lookup.');
  END IF;
  RETURN jsonb_build_object('format', 'lookup', 'link_field', lf, 'source_field', sf);
END $$;

-- The lookup values of a record of a register: one key per active lookup column, empty when the link, the target or the right to see it is missing.
CREATE OR REPLACE FUNCTION reg_lookup_apply(p_key text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; out jsonb := p_data; l public.register_links%ROWTYPE; t public.register_records%ROWTYPE; v text; regs int[];
BEGIN
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' THEN RETURN p_data; END IF;
  FOR f IN SELECT x.code, x.options ->> 'link_field' AS lf, x.options ->> 'source_field' AS sf
             FROM public.register_fields x
            WHERE x.register_key = p_key AND x.is_active AND x.field_type = 'text' AND jsonb_typeof(x.options) = 'object' AND x.options ->> 'format' = 'lookup'
            ORDER BY x.code LOOP
    out := out - f.code;
    v := p_data ->> f.lf;
    IF coalesce(v, '') = '' OR v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    SELECT * INTO l FROM public.register_links x WHERE x.register_key = p_key AND x.field_code = f.lf AND x.is_active;
    IF NOT FOUND OR l.target_register = 'financial_advances' THEN CONTINUE; END IF;
    regs := public.wf_actor_regions((SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = l.target_register), 'view');
    SELECT * INTO t FROM public.register_records x
     WHERE x.register_key = l.target_register AND x.entity_id = v::uuid AND x.is_current AND x.state = l.target_state
       AND (l.target_record_type IS NULL OR x.record_type = l.target_record_type)
       AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF FOUND AND (t.data -> f.sf) IS NOT NULL AND jsonb_typeof(t.data -> f.sf) <> 'null' THEN
      out := out || jsonb_build_object(f.code, t.data -> f.sf);
    END IF;
  END LOOP;
  RETURN out;
END $$;

-- reg_data_for is patched in place: the projection ends with the lookup values (anchored on its last statement, idempotent).
DO $$
DECLARE def text; marker text := 'RETURN out;';
BEGIN
  def := pg_get_functiondef('public.reg_data_for(uuid,text,text,uuid,jsonb)'::regprocedure);
  IF position('reg_lookup_apply' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'reg_data_for() has no final RETURN to patch'; END IF;
    EXECUTE replace(def, marker, 'out := public.reg_lookup_apply(p_key, out);' || E'\n  ' || marker);
  END IF;
END $$;

-- The 0957 door keeps its body under a new name; the wrapper handles the lookup type and key, and hands everything else on unchanged.
ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_lookup;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; new_f public.register_fields%ROWTYPE; from_t text; opts jsonb; core jsonb; res jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (p_patch ? 'lookup' OR coalesce(p_patch ->> 'field_type', '') = 'lookup'
     OR (NOT p_create AND p_patch ? 'field_type' AND EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_code
                                                              AND public.rcol_eff_type(x.field_type, x.options) = 'lookup'))) THEN
    RETURN public.admin_reg_field_save_lookup(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rcol_need_register(p_register);
  IF coalesce((p_patch ->> 'required')::boolean, false) THEN PERFORM public.rcol_err('/required', 'invalid', 'A lookup column is filled by the system and is never required.'); END IF;
  core := p_patch - 'lookup';
  IF p_create THEN
    IF p_patch ->> 'field_type' IS DISTINCT FROM 'lookup' THEN PERFORM public.rcol_err('/lookup', 'invalid', 'Only a lookup column has this setting.'); END IF;
    opts := public.rcol_check_lookup(p_register, p_patch -> 'lookup');
    core := core || jsonb_build_object('field_type', 'text');
    res := public.admin_reg_field_save_lookup(p_register, p_code, true, core, p_reason, NULL, false);
    UPDATE public.register_fields x SET options = opts, derived = true WHERE x.register_key = p_register AND x.code = p_code;
    RETURN res;
  END IF;
  old_f := public.rcol_lock(p_register, p_code);
  from_t := public.rcol_eff_type(old_f.field_type, old_f.options);
  IF (p_patch ->> 'field_type' = 'lookup' AND from_t <> 'lookup') OR (p_patch ? 'field_type' AND from_t = 'lookup' AND p_patch ->> 'field_type' <> 'lookup') THEN
    PERFORM public.rcol_err('/field_type', 'not_convertible', 'A lookup column keeps its type: add a new column instead.');
  END IF;
  IF p_patch ? 'lookup' AND from_t <> 'lookup' THEN PERFORM public.rcol_err('/lookup', 'invalid', 'Only a lookup column has this setting.'); END IF;
  IF p_version IS NOT NULL AND p_version <> old_f.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The column changed since you read it. Reload and try again.')); END IF;
  core := core - 'field_type';
  IF p_patch ? 'lookup' THEN
    opts := public.rcol_check_lookup(p_register, p_patch -> 'lookup');
    UPDATE public.register_fields x SET options = opts, version = x.version + 1 WHERE x.register_key = p_register AND x.code = p_code RETURNING * INTO new_f;
    PERFORM public.log_audit_write('register_field_update', 'register_field', p_register || ':' || p_code, public.rcol_json(old_f), public.rcol_json(new_f), p_reason);
    IF core = '{}'::jsonb THEN RETURN jsonb_build_object('code', new_f.code, 'version', new_f.version, 'converted', 0, 'records_missing_value', NULL); END IF;
    RETURN public.admin_reg_field_save_lookup(p_register, p_code, false, core, p_reason, new_f.version, false);
  END IF;
  RETURN public.admin_reg_field_save_lookup(p_register, p_code, false, core, p_reason, p_version, false);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rcol_check_lookup(text,jsonb)', 'reg_lookup_apply(text,jsonb)', 'admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean) TO pmis_app';
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_lookup(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
