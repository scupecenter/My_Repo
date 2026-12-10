-- Migration 1255 (item 10 part 2, optional top stock level per reorder limit). Split out of 1491, which now holds the bin/shelf per item per store only.
-- Additive. warehouse_reorder_limits.max_level numeric NULL (plain column) for the suggested order quantity (max minus available), written by admin_save_reorder_max(item, max, reason, version):
-- Warehouse items admin right, reason, If-Match version, region/entity-lock checks, audited. Grants: pmis_definer owns and executes; pmis_app EXECUTE only.
ALTER TABLE warehouse_reorder_limits ADD COLUMN IF NOT EXISTS max_level numeric(14,3) CHECK (max_level IS NULL OR max_level >= 0);
COMMENT ON COLUMN warehouse_reorder_limits.max_level IS '1491: optional top stock level; the suggested order quantity is max_level minus the available stock (a suggestion only).';

-- 5. max level
CREATE OR REPLACE FUNCTION admin_save_reorder_max(p_item uuid, p_max numeric, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.warehouse_reorder_limits%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.warehouse_reorder_limits WHERE item_id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Set a reorder level for the item first.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_max IS NOT NULL AND (p_max < 0 OR p_max < cur.reorder_level) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/max_level', 'out_of_range', 'The top level cannot be below the reorder level.'))));
  END IF;
  PERFORM public.ent_lock_check('wh_item', p_item, NULL);
  UPDATE public.warehouse_reorder_limits SET max_level = p_max, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE item_id = p_item;
  PERFORM public.log_audit_write('warehouse_reorder_max_save', 'warehouse_reorder_limit', p_item::text, jsonb_build_object('max_level', cur.max_level), jsonb_build_object('max_level', p_max), btrim(p_reason));
  RETURN jsonb_build_object('item_id', p_item, 'max_level', p_max, 'version', cur.version + 1);
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_save_reorder_max(uuid, numeric, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_save_reorder_max(uuid, numeric, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_save_reorder_max(uuid, numeric, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_save_reorder_max(uuid, numeric, text, integer) TO pmis_app;
  END IF;
END $$;
