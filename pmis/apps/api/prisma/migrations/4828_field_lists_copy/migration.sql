-- 4828_field_lists_copy (contract 0.15.4828, U-27 rest, step 3): the list values of the entity fields (field_list_values) copied into the one list store (list_catalogues and list_values), never run by the migration. Mirror: apps/api/prisma/migrations/4828_field_lists_copy/migration.sql (kept identical).
--
-- Additive: three functions and nothing else; no row is copied by the migration, field_list_values stays the store every reader and writer uses, and field permissions are not touched.
--   field_lists_copy(): one catalogue 'FL<field id without dashes>' per list field (description marks it as a copy of field_definitions.id) and one list value per field_list_values row, ON CONFLICT DO NOTHING (idempotent).
--     Returns the number of values added. Run by an administrator who already holds the 'fields' admin right (calc_require_admin).
--   field_lists_uncopy(): removes exactly the copied catalogues and their values. Returns the number of values removed.
--   field_lists_parity(): list values missing in the copy, only in the copy, or with a different label, order or active flag (empty = in step). The readers are switched to the one store only after a run is empty.
-- No new permission key, no role, no access widening. field_lists_uncopy keeps the owner of the list tables (as the 0102 value delete door does): pmis_definer holds no DELETE on them and none is granted.
CREATE OR REPLACE FUNCTION field_lists_copy() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description)
  SELECT 'FL' || replace(d.id::text, '-', ''), d.label_en, d.label_ar, false, 'confirmed', false, 'Copy of field_definitions ' || d.id::text || ' (U-27). field_list_values stays the source of truth.'
  FROM public.field_definitions d WHERE EXISTS (SELECT 1 FROM public.field_list_values v WHERE v.field_id = d.id)
  ON CONFLICT (code) DO NOTHING;
  INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order, is_active)
  SELECT 'FL' || replace(v.field_id::text, '-', ''), v.code, v.label_en, v.label_ar, v.sort_order, v.is_active FROM public.field_list_values v
  ON CONFLICT (catalogue_code, code) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION field_lists_uncopy() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  DELETE FROM public.list_values v WHERE v.catalogue_code LIKE 'FL%' AND EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = v.catalogue_code AND c.description LIKE 'Copy of field_definitions %');
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.list_catalogues c WHERE c.code LIKE 'FL%' AND c.description LIKE 'Copy of field_definitions %';
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION field_lists_parity() RETURNS TABLE (list_ref text, code text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'field:' || v.field_id::text, v.code, 'missing in the copy'::text FROM public.field_list_values v
   WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.list_values l WHERE l.catalogue_code = 'FL' || replace(v.field_id::text, '-', '') AND l.code = v.code)
  UNION ALL
  SELECT 'catalogue:' || l.catalogue_code, l.code, 'only in the copy' FROM public.list_values l JOIN public.list_catalogues c ON c.code = l.catalogue_code
   WHERE public.app_actor() IS NOT NULL AND l.catalogue_code LIKE 'FL%' AND c.description LIKE 'Copy of field_definitions %'
     AND NOT EXISTS (SELECT 1 FROM public.field_list_values v WHERE 'FL' || replace(v.field_id::text, '-', '') = l.catalogue_code AND v.code = l.code)
  UNION ALL
  SELECT 'field:' || v.field_id::text, v.code, 'label, order or active differs' FROM public.field_list_values v
   JOIN public.list_values l ON l.catalogue_code = 'FL' || replace(v.field_id::text, '-', '') AND l.code = v.code
   WHERE public.app_actor() IS NOT NULL AND (l.label_en IS DISTINCT FROM v.label_en OR l.label_ar IS DISTINCT FROM v.label_ar OR l.sort_order <> v.sort_order OR l.is_active <> v.is_active);
$$;
DO $$
BEGIN
  ALTER FUNCTION field_lists_copy() OWNER TO pmis_definer;
  ALTER FUNCTION field_lists_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION field_lists_copy(), field_lists_uncopy(), field_lists_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION field_lists_copy(), field_lists_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION field_lists_copy(), field_lists_uncopy(), field_lists_parity() TO pmis_app;
  END IF;
END $$;
