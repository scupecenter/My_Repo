-- 1518_wh_reorder_max_level (WH-10, part 1; contract 0.15.1518): an optional maximum level on the reorder limit of an item.
-- Mirror: db/sql/1518_wh_reorder_max_level.sql (kept identical).
--   The suggested order quantity becomes (max level - available stock, never below zero) when a maximum is set; without a maximum it stays the reorder quantity
--   (0413), so nothing changes until an admin sets a maximum. The low-stock alert draft purchase request (0631) reads the same suggested quantity. No stock effect.
--   Written only by admin_save_reorder_max (System Admin or a delegate of warehouse_items.edit for all regions, a reason, audited), the same door as
--   admin_save_reorder_limit. alert_rules_run() is patched in place and idempotently (the anchor check raises when missing).

ALTER TABLE warehouse_reorder_limits ADD COLUMN IF NOT EXISTS max_level NUMERIC(14,3) CHECK (max_level IS NULL OR max_level > 0);
COMMENT ON COLUMN warehouse_reorder_limits.max_level IS 'Optional maximum level (1518): the suggested order quantity is this minus the available stock. Empty = the reorder quantity is used.';

CREATE OR REPLACE FUNCTION admin_save_reorder_max(p_item uuid, p_max numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.warehouse_reorder_limits%ROWTYPE; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.warehouse_reorder_limits WHERE item_id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Set the reorder limit of the item first.')); END IF;
  IF p_max IS NOT NULL AND p_max <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_level', 'out_of_range', 'Above zero, or empty.')));
  END IF;
  IF p_max IS NOT NULL AND p_max < v.reorder_level THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_level', 'below_level', 'The maximum cannot be under the reorder level.')));
  END IF;
  before := jsonb_build_object('item_id', v.item_id, 'max_level', v.max_level);
  UPDATE public.warehouse_reorder_limits SET max_level = p_max, updated_at = now(), updated_by = public.app_actor() WHERE item_id = p_item RETURNING * INTO v;
  after := jsonb_build_object('item_id', v.item_id, 'max_level', v.max_level);
  PERFORM public.log_audit_write('warehouse_reorder_max_save', 'warehouse_reorder_limit', p_item::text, before, after, p_reason);
  RETURN after;
END $$;

-- the draft purchase request of the low-stock alert suggests the quantity up to the maximum
DO $$
DECLARE def text; old text := 'l.reorder_level, l.reorder_qty, coalesce(s.available, 0) AS available';
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('l.max_level' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the stock_below_reorder query anchor was not found'; END IF;
    EXECUTE replace(def, old, 'l.reorder_level, CASE WHEN l.max_level IS NOT NULL THEN greatest(l.max_level - coalesce(s.available, 0), 0) ELSE l.reorder_qty END AS reorder_qty, coalesce(s.available, 0) AS available');
  END IF;
END $$;

DO $$
DECLARE f text := 'admin_save_reorder_max(uuid,numeric,text)';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
END $$;
