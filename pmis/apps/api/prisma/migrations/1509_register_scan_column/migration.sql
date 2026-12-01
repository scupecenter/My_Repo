-- 1509_register_scan_column: a `scan` column type for registers (decision 5 item 2), set in Settings > Register columns.
-- Mirror: db/sql/1509_register_scan_column.sql (kept identical to prisma/migrations/1509_register_scan_column/migration.sql).
--
--   A `scan` column is a text column (options {"format": "scan"}) for a code read from a barcode, QR code or serial label: the record form shows the
--   existing camera scan button next to the input (a hardware scanner or the keyboard still type into it). The value is plain text, edited like any text.
--   Additive: no new table, no permission or grant change. admin_reg_field_save (the currency-code wrapper) is wrapped again: the previous body is renamed, not edited.
--   A scan column keeps its type, like a computed or auto-number column.

-- rcol_eff_type is patched in place (never a whole redefinition), anchored on a marker and idempotent.
DO $$
DECLARE def text; marker text := '''auto_number'')';
BEGIN
  def := pg_get_functiondef('public.rcol_eff_type(text,jsonb)'::regprocedure);
  IF position('''scan''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_eff_type() has no text format list to patch'; END IF;
    EXECUTE replace(def, marker, '''auto_number'', ''scan'')');
  END IF;
END $$;

ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_cur;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; res jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (coalesce(p_patch ->> 'field_type', '') = 'scan'
     OR (NOT p_create AND p_patch ? 'field_type' AND EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_code
                                                              AND public.rcol_eff_type(x.field_type, x.options) = 'scan'))) THEN
    RETURN public.admin_reg_field_save_cur(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_admin('fields', true);
  IF NOT p_create THEN
    old_f := public.rcol_lock(p_register, p_code);
    IF public.rcol_eff_type(old_f.field_type, old_f.options) = 'scan' AND p_patch ->> 'field_type' = 'scan' THEN
      RETURN public.admin_reg_field_save_cur(p_register, p_code, false, p_patch - 'field_type', p_reason, p_version, p_confirm_conversion);
    END IF;
    PERFORM public.rcol_err('/field_type', 'not_convertible', 'A scan column keeps its type: add a new column instead.');
  END IF;
  res := public.admin_reg_field_save_cur(p_register, p_code, true, p_patch || jsonb_build_object('field_type', 'text'), p_reason, NULL, false);
  UPDATE public.register_fields x SET options = jsonb_build_object('format', 'scan') WHERE x.register_key = p_register AND x.code = p_code;
  RETURN res;
END $$;

ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean) TO pmis_app';
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_cur(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
