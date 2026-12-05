-- 4254_rating_duration_columns: `rating` and `duration` register column types (FT-23).
-- Mirror: db/sql/4254_rating_duration_columns.sql (kept identical to prisma/migrations/4254_rating_duration_columns/migration.sql).
--
--   A `rating` column is a number column (options {"format": "rating"}) holding a whole number from 1 to 10, no zero; the record form shows
--   stars. A `duration` column is a number column (options {"format": "duration"}) holding whole seconds, at least 0; the record form takes
--   h:mm:ss and shows h:mm:ss. Values stay plain numbers, so sums, averages and the chart/pivot aggregates keep working.
--   Additive: no new table, no permission or grant change. admin_reg_field_save (the 0956 wrapper) is wrapped again: the 0956 body is renamed,
--   not edited. A rating or duration column keeps its type, like a scan or computed column.

-- rcol_eff_type, rcol_storage, rcol_format_error and rcol_convert are patched in place (never a whole redefinition), anchored on markers and idempotent.
DO $$
DECLARE def text; marker text := '''currency'', ''percentage'')';
BEGIN
  def := pg_get_functiondef('public.rcol_eff_type(text,jsonb)'::regprocedure);
  IF position('''rating''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_eff_type() has no number format list to patch'; END IF;
    EXECUTE replace(def, marker, '''currency'', ''percentage'', ''rating'', ''duration'')');
  END IF;
END $$;

DO $$
DECLARE def text; marker text := 'WHEN ''currency'', ''percentage'' THEN o_type := ''number''; o_options := jsonb_build_object(''format'', p_type);';
BEGIN
  def := pg_get_functiondef('public.rcol_storage(text,text,jsonb,jsonb)'::regprocedure);
  IF position('''rating'', ''duration'' THEN' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_storage() has no currency/percentage line to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' WHEN ''rating'', ''duration'' THEN o_type := ''number''; o_options := jsonb_build_object(''format'', p_type);');
  END IF;
END $$;

DO $$
DECLARE def text; marker text := 'WHEN ''percentage'' THEN IF jsonb_typeof(v) <> ''number'' OR (v #>> ''{}'')::numeric NOT BETWEEN 0 AND 100 THEN RETURN ''A percentage from 0 to 100.''; END IF;';
BEGIN
  def := pg_get_functiondef('public.rcol_format_error(text,jsonb)'::regprocedure);
  IF position('''rating'' THEN' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_format_error() has no percentage line to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' WHEN ''rating'' THEN IF jsonb_typeof(v) <> ''number'' OR (v #>> ''{}'')::numeric <> trunc((v #>> ''{}'')::numeric) OR (v #>> ''{}'')::numeric NOT BETWEEN 1 AND 10 THEN RETURN ''A rating from 1 to 10.''; END IF;'
      || ' WHEN ''duration'' THEN IF jsonb_typeof(v) <> ''number'' OR (v #>> ''{}'')::numeric <> trunc((v #>> ''{}'')::numeric) OR (v #>> ''{}'')::numeric < 0 THEN RETURN ''A duration in whole seconds, at least 0.''; END IF;');
  END IF;
END $$;

DO $$
DECLARE def text; marker text := 'WHEN ''number'', ''currency'', ''percentage'' THEN';
BEGIN
  def := pg_get_functiondef('public.rcol_convert(jsonb,text,text)'::regprocedure);
  IF position('''rating'', ''duration'' THEN' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'rcol_convert() has no number line to patch'; END IF;
    EXECUTE replace(def, marker, 'WHEN ''number'', ''currency'', ''percentage'', ''rating'', ''duration'' THEN');
  END IF;
END $$;

-- The 0956 wrapper keeps its body under a new name; the new door handles `rating` and `duration` and hands everything else on unchanged.
ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) RENAME TO admin_reg_field_save_scan;
CREATE OR REPLACE FUNCTION admin_reg_field_save(p_register text, p_code text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL,
                                                 p_confirm_conversion boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE old_f public.register_fields%ROWTYPE; res jsonb;
BEGIN
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR NOT (coalesce(p_patch ->> 'field_type', '') IN ('rating', 'duration')
     OR (NOT p_create AND p_patch ? 'field_type' AND EXISTS (SELECT 1 FROM public.register_fields x WHERE x.register_key = p_register AND x.code = p_code
                                                              AND public.rcol_eff_type(x.field_type, x.options) IN ('rating', 'duration')))) THEN
    RETURN public.admin_reg_field_save_scan(p_register, p_code, p_create, p_patch, p_reason, p_version, p_confirm_conversion);
  END IF;
  PERFORM public.calc_require_admin('fields', true);
  IF NOT p_create THEN
    old_f := public.rcol_lock(p_register, p_code);
    IF public.rcol_eff_type(old_f.field_type, old_f.options) IN ('rating', 'duration') AND p_patch ->> 'field_type' IN ('rating', 'duration') THEN
      RETURN public.admin_reg_field_save_scan(p_register, p_code, false, p_patch - 'field_type', p_reason, p_version, p_confirm_conversion);
    END IF;
    PERFORM public.rcol_err('/field_type', 'not_convertible', 'A rating or duration column keeps its type: add a new column instead.');
  END IF;
  res := public.admin_reg_field_save_scan(p_register, p_code, true, p_patch || jsonb_build_object('field_type', 'number'), p_reason, NULL, false);
  UPDATE public.register_fields x SET options = jsonb_build_object('format', p_patch ->> 'field_type') WHERE x.register_key = p_register AND x.code = p_code;
  RETURN res;
END $$;

ALTER FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_reg_field_save(text, text, boolean, jsonb, text, integer, boolean) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_reg_field_save(text,text,boolean,jsonb,text,integer,boolean) TO pmis_app';
    EXECUTE 'REVOKE ALL ON FUNCTION admin_reg_field_save_scan(text,text,boolean,jsonb,text,integer,boolean) FROM pmis_app';
  END IF;
END $$;
