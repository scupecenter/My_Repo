-- 4874_field_lists_follow (contract 0.15.4874, U-27 rest, step 4): once the copy of the field lists exists (field_lists_copy, 4828), saving a field keeps the copy of that field
-- in step with field_list_values. field_list_values stays the store every reader uses, so nothing a reader sees changes; the parity check stays empty and a later reader switch
-- is a reviewed, reversible change.
--
-- Additive. No table, no column, no trigger, no permission key, no role, no widening, no change to field permissions.
--   field_list_follow(field id): when the copy catalogue of the field exists, upserts its values from field_list_values and removes copied values the source no longer has.
--     When the copy was never run (no catalogue) it does nothing, so a system that has not started the move is unchanged. Returns the number of values written.
--   admin_save_field: the existing door is renamed admin_save_field_core and wrapped. The wrapper calls it (right check, reason, version, audit run unchanged inside)
--     and then calls field_list_follow for the saved field. The wrapper has the same signature and result.
CREATE OR REPLACE FUNCTION field_list_follow(p_field uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cat text := 'FL' || replace(p_field::text, '-', ''); n integer := 0;
BEGIN
  IF p_field IS NULL OR NOT EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = cat AND c.description LIKE 'Copy of field_definitions %') THEN RETURN 0; END IF;
  INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order, is_active)
  SELECT cat, v.code, v.label_en, v.label_ar, v.sort_order, v.is_active FROM public.field_list_values v WHERE v.field_id = p_field
  ON CONFLICT (catalogue_code, code) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active
    WHERE (public.list_values.label_en, public.list_values.label_ar, public.list_values.sort_order, public.list_values.is_active) IS DISTINCT FROM (EXCLUDED.label_en, EXCLUDED.label_ar, EXCLUDED.sort_order, EXCLUDED.is_active);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.list_values l WHERE l.catalogue_code = cat AND NOT EXISTS (SELECT 1 FROM public.field_list_values v WHERE v.field_id = p_field AND v.code = l.code);
  RETURN n;
END $$;

ALTER FUNCTION admin_save_field(uuid, jsonb, text, integer) RENAME TO admin_save_field_core;

CREATE OR REPLACE FUNCTION admin_save_field(p_id uuid, p_input jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  r := public.admin_save_field_core(p_id, p_input, p_reason, p_version);
  PERFORM public.field_list_follow(coalesce((r ->> 'id')::uuid, p_id));
  RETURN r;
END $$;

DO $$
BEGIN
  ALTER FUNCTION field_list_follow(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_field(uuid, jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION field_list_follow(uuid), admin_save_field(uuid, jsonb, text, integer), admin_save_field_core(uuid, jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION field_list_follow(uuid), admin_save_field(uuid, jsonb, text, integer), admin_save_field_core(uuid, jsonb, text, integer) TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE, DELETE ON list_values TO pmis_definer;
  GRANT SELECT ON list_catalogues, field_list_values TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE EXECUTE ON FUNCTION admin_save_field_core(uuid, jsonb, text, integer), field_list_follow(uuid) FROM pmis_app;
    GRANT EXECUTE ON FUNCTION admin_save_field(uuid, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
