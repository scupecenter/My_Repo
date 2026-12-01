-- 1541_wh_item_suppliers (WH-10, suppliers per item; contract 0.15.1541): a preferred supplier per warehouse item and an optional list of other suppliers.
-- Mirror: db/sql/1541_wh_item_suppliers.sql (kept identical).
--   Table warehouse_item_suppliers (item, supplier party of type supplier, is_preferred). At most one preferred supplier per item (partial unique index).
--   RLS: readable by everyone who reads the item master (configuration, like warehouse_reorder_limits); written only by admin_save_item_supplier (System Admin or a
--   delegate of warehouse_items.edit for all regions, a reason, audited). The draft purchase request step reads it later. data_reset_plan() is patched in place (KEEP).
-- GRANT BLOCK (marked for the owner's approval): one new function, admin_save_item_supplier, EXECUTE for pmis_app only: the same settings door and role as
-- admin_save_reorder_limit. No other grant to any role.

CREATE TABLE warehouse_item_suppliers (
  item_id           UUID NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  supplier_party_id UUID NOT NULL REFERENCES external_parties (id) ON DELETE CASCADE ON UPDATE CASCADE,
  is_preferred      BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_by        UUID,
  PRIMARY KEY (item_id, supplier_party_id)
);
CREATE UNIQUE INDEX warehouse_item_suppliers_one_preferred ON warehouse_item_suppliers (item_id) WHERE is_preferred;
CREATE INDEX warehouse_item_suppliers_party_idx ON warehouse_item_suppliers (supplier_party_id);
COMMENT ON TABLE warehouse_item_suppliers IS 'Suppliers of a warehouse item (WH-10, 1541): at most one preferred, the others optional. Configuration: written only by admin_save_item_supplier.';

ALTER TABLE warehouse_item_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_item_suppliers FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_item_suppliers FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON warehouse_item_suppliers FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON warehouse_item_suppliers TO pmis_definer;
GRANT SELECT ON external_parties TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_item_suppliers FROM pmis_app;
    GRANT SELECT ON warehouse_item_suppliers TO pmis_app;
  END IF;
END $$;

-- p_state: 'listed' (one of the suppliers), 'preferred' (the preferred one; the old one becomes listed) or 'removed'.
CREATE OR REPLACE FUNCTION admin_save_item_supplier(p_item uuid, p_party uuid, p_state text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.warehouse_item_suppliers%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown item.')); END IF;
  IF p_state IS NULL OR p_state NOT IN ('listed', 'preferred', 'removed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/state', 'invalid', 'listed, preferred or removed.')));
  END IF;
  SELECT * INTO v FROM public.warehouse_item_suppliers WHERE item_id = p_item AND supplier_party_id = p_party FOR UPDATE;
  IF FOUND THEN before := to_jsonb(v); END IF;
  IF p_state = 'removed' THEN
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This supplier is not listed for the item.')); END IF;
    DELETE FROM public.warehouse_item_suppliers WHERE item_id = p_item AND supplier_party_id = p_party;
    PERFORM public.log_audit_write('wh_item_supplier_remove', 'warehouse_item', p_item::text, before, NULL, p_reason);
    RETURN jsonb_build_object('item_id', p_item, 'supplier_party_id', p_party, 'state', 'removed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties e WHERE e.id = p_party AND e.type = 'supplier' AND e.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/supplier_party_id', 'unknown_supplier', 'Choose an active supplier party.')));
  END IF;
  IF p_state = 'preferred' THEN
    UPDATE public.warehouse_item_suppliers SET is_preferred = false, updated_at = now(), updated_by = public.app_actor() WHERE item_id = p_item AND is_preferred AND supplier_party_id <> p_party;
  END IF;
  INSERT INTO public.warehouse_item_suppliers (item_id, supplier_party_id, is_preferred, updated_by) VALUES (p_item, p_party, p_state = 'preferred', public.app_actor())
  ON CONFLICT (item_id, supplier_party_id) DO UPDATE SET is_preferred = EXCLUDED.is_preferred, updated_at = now(), updated_by = EXCLUDED.updated_by
  RETURNING * INTO v;
  PERFORM public.log_audit_write('wh_item_supplier_save', 'warehouse_item', p_item::text, before, to_jsonb(v), p_reason);
  RETURN jsonb_build_object('item_id', p_item, 'supplier_party_id', p_party, 'state', p_state);
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_suppliers''' IN def) = 0 THEN
    IF position('''warehouse_region_vendors''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_region_vendors''', '''warehouse_region_vendors'', ''warehouse_item_suppliers''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_item_suppliers TO pmis_reset_owner;

-- GRANT BLOCK (for the owner's approval)
DO $$
DECLARE f text := 'admin_save_item_supplier(uuid,uuid,text,text)';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
END $$;
