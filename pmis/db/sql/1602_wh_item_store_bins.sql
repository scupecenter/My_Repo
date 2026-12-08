-- 1602_wh_item_store_bins (WH-10, bin per store): where an item sits in one store (wh_stores, migration 1540). Additive. Mirror: apps/api/prisma/migrations/1602_wh_item_store_bins/migration.sql (kept identical).
-- The site bin table warehouse_item_bins (1491) and its writer warehouse_item_bin_save are NOT changed. The pick list reads the store bin first, then the site bin.
--   1. Table warehouse_item_store_bins(item_id, store_id, region_id, bin_location, version, updated_at, updated_by), one text per item per store. RLS enabled and forced, region rules (app_region_check) for read.
--      Written only by warehouse_item_store_bin_save (definer).
--   2. warehouse_item_store_bin_save(item, store, bin, reason): Warehouse items admin right, reason, audit, setting warehouse.bins.enabled must be on, entity lock check, an empty bin clears the row.
--   3. data_reset_plan() keep list patched in place (KEEP), like warehouse_item_bins.
-- GRANT BLOCK: EXECUTE on warehouse_item_store_bin_save(uuid, uuid, text, text) for pmis_app. pmis_app gets SELECT on the table.
-- Nothing else is granted.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE warehouse_item_store_bins (
  item_id      uuid        NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  store_id     uuid        NOT NULL REFERENCES wh_stores (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  region_id    integer     NOT NULL,
  bin_location text        NOT NULL CHECK (char_length(btrim(bin_location)) BETWEEN 1 AND 60),
  version      integer     NOT NULL DEFAULT 1,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid,
  PRIMARY KEY (item_id, store_id)
);
COMMENT ON TABLE warehouse_item_store_bins IS '1602: where an item sits in one store (bin or shelf text), per item per wh_stores store. Written only by warehouse_item_store_bin_save (definer).';
CREATE INDEX warehouse_item_store_bins_store_idx ON warehouse_item_store_bins (store_id);

ALTER TABLE warehouse_item_store_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_item_store_bins FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_item_store_bins FOR SELECT USING (app_region_check(region_id));
CREATE POLICY rls_insert ON warehouse_item_store_bins FOR INSERT WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_update ON warehouse_item_store_bins FOR UPDATE USING (app_region_check(region_id)) WITH CHECK (app_region_check(region_id));
CREATE POLICY rls_delete ON warehouse_item_store_bins FOR DELETE USING (app_region_check(region_id));

CREATE OR REPLACE FUNCTION warehouse_item_store_bin_save(p_item uuid, p_store uuid, p_bin text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s_region integer; s_active boolean; old_bin text; b text := btrim(coalesce(p_bin, '')); newv integer;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items');
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.wh_bins_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Bin locations are switched off in Settings.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
  SELECT st.region_id, st.is_active INTO s_region, s_active FROM public.wh_stores st WHERE st.id = p_store;
  IF NOT FOUND OR NOT public.app_region_check(s_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The store does not exist or is not visible to you.')); END IF;
  IF char_length(b) > 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/bin_location', 'too_long', 'At most 60 characters.'))));
  END IF;
  PERFORM public.ent_lock_check('wh_item', p_item, NULL);
  SELECT bin_location INTO old_bin FROM public.warehouse_item_store_bins WHERE item_id = p_item AND store_id = p_store FOR UPDATE;
  IF b = '' THEN
    DELETE FROM public.warehouse_item_store_bins WHERE item_id = p_item AND store_id = p_store;
    PERFORM public.log_audit_write('warehouse_item_store_bin_clear', 'warehouse_item_store_bin', p_item::text || ':' || p_store::text, jsonb_build_object('bin_location', old_bin), NULL, btrim(p_reason), NULL, s_region);
    RETURN jsonb_build_object('item_id', p_item, 'store_id', p_store, 'bin_location', NULL);
  END IF;
  IF NOT s_active AND old_bin IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The store is switched off.'));
  END IF;
  IF old_bin IS NOT DISTINCT FROM b THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  INSERT INTO public.warehouse_item_store_bins (item_id, store_id, region_id, bin_location, updated_by) VALUES (p_item, p_store, s_region, b, public.app_actor())
  ON CONFLICT (item_id, store_id) DO UPDATE SET bin_location = EXCLUDED.bin_location, version = public.warehouse_item_store_bins.version + 1, updated_at = now(), updated_by = EXCLUDED.updated_by
  RETURNING version INTO newv;
  PERFORM public.log_audit_write('warehouse_item_store_bin_save', 'warehouse_item_store_bin', p_item::text || ':' || p_store::text, jsonb_build_object('bin_location', old_bin), jsonb_build_object('bin_location', b), btrim(p_reason), NULL, s_region);
  RETURN jsonb_build_object('item_id', p_item, 'store_id', p_store, 'bin_location', b, 'version', newv);
END $$;

DO $$
BEGIN
  ALTER TABLE warehouse_item_store_bins OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_item_store_bin_save(uuid, uuid, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION warehouse_item_store_bin_save(uuid, uuid, text, text) FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON warehouse_item_store_bins TO pmis_definer;
  GRANT EXECUTE ON FUNCTION warehouse_item_store_bin_save(uuid, uuid, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_store_bins FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_store_bins FROM sham_app; END IF;
    GRANT SELECT ON warehouse_item_store_bins TO pmis_app;
    -- GRANT BLOCK: the writer for the app role.
    GRANT EXECUTE ON FUNCTION warehouse_item_store_bin_save(uuid, uuid, text, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like warehouse_item_bins. Patched in place.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_store_bins''' IN def) = 0 THEN
    IF position('''warehouse_item_bins''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_item_bins''', '''warehouse_item_bins'', ''warehouse_item_store_bins''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_item_store_bins TO pmis_reset_owner;
