-- 3900_wh_site_installed_qty: G-10, the dead warehouse_site_qty.installed column now follows the As-Built record.
-- Mirror: db/sql/3900_wh_site_installed_qty.sql (kept identical to apps/api/prisma/migrations/3900_wh_site_installed_qty/migration.sql).
--
--   * warehouse_site_qty.installed existed since 0001 and nothing ever wrote it: it stayed 0 for every site and item.
--   * It is now set from the approved As-Built record of the site (as_built_records.quantities, keyed by As-Built item code) through the Warehouse link of the
--     item (as_built_items.warehouse_item_id, Q74). Only active items with a link count. Nothing is typed by hand and nothing is stored twice that could drift:
--     the value is recomputed by trigger on every change of the As-Built projection of a site and on every change of an item link.
--   * wh_sync_site_installed(site): recomputes the installed quantity of every linked item of one site; items that no longer have a value (link removed,
--     item inactive, no As-Built record) go back to 0. A row is created for a linked item only when the record has a value for it.
--   * wh_sync_all_installed(): the same for every site. Runs once here to fill the existing data, and again when an item link changes.
-- No new table, role, permission key or grant. The two trigger functions are not granted to any role. Permission is unchanged.

CREATE OR REPLACE FUNCTION wh_sync_site_installed(p_site UUID) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_region INTEGER;
  v_q      JSONB;
BEGIN
  SELECT s.region_id INTO v_region FROM public.sites s WHERE s.id = p_site;
  IF v_region IS NULL THEN RETURN; END IF;
  SELECT ab.quantities INTO v_q FROM public.as_built_records ab WHERE ab.site_id = p_site;

  IF v_q IS NOT NULL THEN
    INSERT INTO public.warehouse_site_qty (site_id, region_id, item_id, installed)
    SELECT p_site, v_region, i.warehouse_item_id, sum((v_q ->> i.code)::numeric)
    FROM public.as_built_items i
    WHERE i.is_active AND i.warehouse_item_id IS NOT NULL AND coalesce(v_q ->> i.code, '') ~ '^[0-9]+(\.[0-9]+)?$'
    GROUP BY i.warehouse_item_id
    ON CONFLICT (site_id, item_id) DO UPDATE SET installed = EXCLUDED.installed;
  END IF;

  -- every other row of the site: no value any more, back to 0
  UPDATE public.warehouse_site_qty q SET installed = 0
  WHERE q.site_id = p_site AND q.installed <> 0
    AND (v_q IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.as_built_items i
      WHERE i.warehouse_item_id = q.item_id AND i.is_active AND coalesce(v_q ->> i.code, '') ~ '^[0-9]+(\.[0-9]+)?$'));
END $$;

CREATE OR REPLACE FUNCTION wh_sync_all_installed() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT site_id FROM (SELECT site_id FROM public.as_built_records UNION SELECT site_id FROM public.warehouse_site_qty WHERE installed <> 0) x LOOP
    PERFORM public.wh_sync_site_installed(r.site_id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION wh_installed_on_as_built() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.wh_sync_site_installed(CASE WHEN TG_OP = 'DELETE' THEN OLD.site_id ELSE NEW.site_id END);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION wh_installed_on_item_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.wh_sync_all_installed();
  RETURN NULL;
END $$;

CREATE TRIGGER wh_installed_on_as_built AFTER INSERT OR UPDATE OF quantities OR DELETE ON as_built_records
  FOR EACH ROW EXECUTE FUNCTION wh_installed_on_as_built();
CREATE TRIGGER wh_installed_on_item_link AFTER INSERT OR UPDATE OF code, warehouse_item_id, is_active ON as_built_items
  FOR EACH STATEMENT EXECUTE FUNCTION wh_installed_on_item_link();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_sync_site_installed(uuid)', 'wh_sync_all_installed()', 'wh_installed_on_as_built()', 'wh_installed_on_item_link()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;

-- Fill the existing data once.
SELECT wh_sync_all_installed();
