-- 8025_tpl_sync_lock_order: the As-Built item list no longer deadlocks with a Warehouse item insert.
-- Mirror: db/sql/8025_tpl_sync_lock_order.sql (kept byte-identical to prisma/migrations/8025_tpl_sync_lock_order/migration.sql).
--
-- Why: CI saw "deadlock detected" (500 on POST /as-built/items). Two sessions took the same two kinds of rows in opposite order.
--   admin_save_as_built_item: the register_fields row of the item (as_built_item_sync) first, then the template_definitions rows (tpl_sync_all).
--   INSERT INTO warehouse_items: p4a_sync_as_built_types updated the as_built register_fields rows ONE STATEMENT PER ROW, and every statement fired the template check
--   (tpl_fields_changed -> tpl_sync_all) at its end, so it held template rows before it asked for the next register_fields row.
-- What: p4a_sync_as_built_types takes the as_built register_fields rows it may change first, in one fixed order (code), then changes them in ONE statement, so the template
--   check runs once, after all the field rows are taken. Every path now takes field rows before template rows. Same result as before: options = the active Warehouse
--   item codes of the group, only where they differ. No table, no grant change (the function keeps its owner and has no EXECUTE grant, it is a trigger function).
CREATE OR REPLACE FUNCTION p4a_sync_as_built_types() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM public.register_fields f
   WHERE f.register_key = 'as_built' AND f.code IN (SELECT s.field_code FROM public.as_built_type_sources s)
   ORDER BY f.code COLLATE "C" FOR UPDATE;
  UPDATE public.register_fields f SET options = x.opts
    FROM (SELECT s.field_code, (SELECT jsonb_agg(w.item_code ORDER BY w.item_code) FROM public.warehouse_items w WHERE w.item_group = s.item_group AND w.is_active) AS opts
            FROM public.as_built_type_sources s) x
   WHERE f.register_key = 'as_built' AND f.code = x.field_code AND f.options IS DISTINCT FROM x.opts;
  RETURN NULL;
END $$;
ALTER FUNCTION p4a_sync_as_built_types() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION p4a_sync_as_built_types() FROM PUBLIC;
