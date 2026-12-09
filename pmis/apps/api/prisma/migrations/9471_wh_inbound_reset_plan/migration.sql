-- 9471: the inbound warehouse chain (3240/3250/3430/3450/3470) joins the data reset plan. Patched in place (1629/3822
-- pattern), idempotent, never redefined from an old base. Decisions: warehouse_item_variants is configuration of the item
-- master (KEEP, like warehouse_items); wh_line_packs, wh_line_inspections, wh_asn_lines and wh_discrepancies are inbound
-- receipt data and empty with the warehouse part.
DO $$
DECLARE def text; row text; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_variants''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''warehouse_item_variants''');
    EXECUTE def;
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  END IF;
  IF position('''wh_line_packs''' IN def) = 0 THEN
    -- the row text drifts through the deparse of every in-place patch (casts, spacing); match the row by its table name and verify it is unique.
    SELECT count(*) INTO hits FROM regexp_matches(def, '\(''wh_movement_lines''[^)]*\)', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one wh_movement_lines row to patch, found %', hits; END IF;
    SELECT (regexp_matches(def, '\(''wh_movement_lines''[^)]*\)'))[1] INTO row;
    def := replace(def, row, row || $q$, ('wh_line_packs', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_line_inspections', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_asn_lines', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_discrepancies', 'delete', 'warehouse', 'ARRAY[''warehouse'']')$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset role (pmis_reset_owner) is the only grantee, and only for what the plan rows above say: the four delete tables are read
-- (SELECT) and emptied (DELETE); warehouse_item_variants is a keep table, so the role reads it (SELECT) and may stamp it (UPDATE), the
-- same two privileges the reset framework gives every keep table. No other role. The reset itself is audited.
GRANT SELECT, DELETE ON public.wh_line_packs TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.wh_line_inspections TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.wh_asn_lines TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.wh_discrepancies TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.warehouse_item_variants TO pmis_reset_owner;

-- The delete order of data_reset_core lists every table once, children before parents. wh_line_packs and wh_line_inspections point at
-- wh_movement_lines (line_id, ON DELETE CASCADE), so they go before it; wh_asn_lines and wh_discrepancies point only at warehouse_items
-- (a keep table) and ride along. Patched in place on the stored function text, idempotent; data_reset_core has two overloads and only
-- the one with the table list carries the anchor.
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_line_packs''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_line_packs'', ''wh_line_inspections'', ''wh_asn_lines'', ''wh_discrepancies'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;
