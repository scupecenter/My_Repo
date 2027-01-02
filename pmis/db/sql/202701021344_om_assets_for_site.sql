-- 202701021344_om_assets_for_site: REL-10 tail. The fault form picked region and
-- site but never the asset, so tickets opened without asset_id. This door
-- lists the assets of one site for the picker; absent asset table (other
-- carrier not merged) reports an empty list, never an error. Label columns
-- are chosen from the live shape (relkind IN ('r', 'p') tables only).
-- Mirror: db/sql/202701021344_om_assets_for_site.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.om_assets_for_site_json(p_site uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cols text[]; label_expr text; type_expr text; items jsonb;
BEGIN
  IF p_site IS NULL OR to_regclass('public.asset_lifecycle') IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'can_execute', false);
  END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'asset_lifecycle'
     AND pc.relkind IN ('r', 'p');
  IF NOT ('site_id' = ANY (cols)) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'can_execute', false);
  END IF;
  label_expr := CASE
    WHEN 'asset_code' = ANY (cols) THEN 'a.asset_code'
    WHEN 'code' = ANY (cols) THEN 'a.code'
    WHEN 'name_en' = ANY (cols) THEN 'a.name_en'
    ELSE 'a.id::text' END;
  type_expr := CASE WHEN 'asset_type' = ANY (cols) THEN 'a.asset_type' ELSE 'NULL' END;
  EXECUTE format(
    'SELECT coalesce(jsonb_agg(jsonb_build_object(''id'', a.id, ''label'', %s, '
    || '''asset_type'', %s) ORDER BY a.id), ''[]''::jsonb) '
    || 'FROM (SELECT * FROM public.asset_lifecycle WHERE site_id = $1 LIMIT 500) a',
    label_expr, type_expr)
    INTO items USING p_site;
  RETURN jsonb_build_object('items', items, 'can_execute', false);
END $$;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.om_assets_for_site_json(uuid) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.om_assets_for_site_json(uuid) TO sham_app';
  END IF;
END $$;
