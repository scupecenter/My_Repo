-- 4838_snag_types_record_types (contract 0.15.4838, U-17 rest, step 5): snag types as the record types of the register 'snags', and the photo rules of a type as photo slots. Mirror: apps/api/prisma/migrations/4838_snag_types_record_types/migration.sql (kept identical).
--
-- Additive. Nothing runs by itself and the register 'snags' stays switched off; snag_types stays the source of truth (admin_save_snag_type is unchanged).
--   1. snag_register_photo_slots (view, security invoker): one row per snag type and required shot (type_code, slot, required, min_photos, formats, max_size_mb, blocks_preliminary_acceptance).
--      A type with no named shot gets one row with slot 'photo' so its minimum is still shown. This is the slot list the register photo field reads.
--   2. snag_register_sync_types(): sets register_definitions.record_types of 'snags' to 'snag' plus the code of every active snag type (idempotent; returns the number of types now listed).
--      Same right as the other register definition changes: calc_require_admin('fields'). No new key, role or widening.
--   3. snag_register_copy() is patched in place so a copied row carries its snag type code as record_type (the plain 'snag' when the type is gone); refuses to patch if the anchor moved.
--   4. snag_type_parity(): record types missing from the register, and copied rows whose record_type differs from their snag type (empty = in step).
CREATE OR REPLACE VIEW snag_register_photo_slots WITH (security_invoker = true) AS
  SELECT st.code AS type_code, sh.slot, (sh.slot <> 'photo') OR st.min_photos > 0 AS required, st.min_photos, st.formats, st.max_size_mb, st.blocks_preliminary_acceptance
  FROM snag_types st
  CROSS JOIN LATERAL (
    SELECT s.slot FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(st.required_shots) = 'array' THEN st.required_shots ELSE '[]'::jsonb END) AS s(slot)
    UNION ALL
    SELECT 'photo' WHERE NOT (jsonb_typeof(st.required_shots) = 'array' AND jsonb_array_length(st.required_shots) > 0)
  ) sh
  WHERE st.is_active;

CREATE OR REPLACE FUNCTION snag_register_sync_types() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE codes text[]; n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  SELECT ARRAY['snag']::text[] || coalesce(array_agg(DISTINCT st.code ORDER BY st.code) FILTER (WHERE st.code <> 'snag'), '{}'::text[]) INTO codes FROM public.snag_types st WHERE st.is_active;
  UPDATE public.register_definitions d SET record_types = codes WHERE d.register_key = 'snags' AND d.record_types IS DISTINCT FROM codes;
  n := cardinality(codes) - 1;
  RETURN n;
END $$;

DO $$
DECLARE def text; anchor text := '''snags'', ''snag'', s.site_id';
BEGIN
  def := pg_get_functiondef('public.snag_register_copy()'::regprocedure);
  IF position('snag_types' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'snag_register_copy: the record type anchor was not found'; END IF;
    EXECUTE replace(def, anchor, '''snags'', coalesce((SELECT st.code FROM public.snag_types st WHERE st.id = s.snag_type_id), ''snag''), s.site_id');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION snag_type_parity() RETURNS TABLE (target text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT st.code, 'type not listed in the register record types'::text FROM public.snag_types st
   WHERE public.app_actor() IS NOT NULL AND st.is_active AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'snags' AND st.code = ANY (d.record_types))
  UNION ALL
  SELECT r.entity_id::text, 'copied row record type differs from its snag type' FROM public.register_records r JOIN public.snags s ON s.id = r.entity_id
   WHERE public.app_actor() IS NOT NULL AND r.register_key = 'snags' AND r.data ? 'snag_id'
     AND r.record_type IS DISTINCT FROM coalesce((SELECT st.code FROM public.snag_types st WHERE st.id = s.snag_type_id), 'snag');
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_register_sync_types() OWNER TO pmis_definer;
  ALTER FUNCTION snag_type_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_sync_types(), snag_type_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_sync_types(), snag_type_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_sync_types(), snag_type_parity() TO pmis_app;
    GRANT SELECT ON snag_register_photo_slots TO pmis_app;
  END IF;
END $$;
