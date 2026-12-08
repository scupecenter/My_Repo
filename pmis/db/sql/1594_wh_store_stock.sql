-- 1594_wh_store_stock (WH-10, per-store stock, step 2 of the stores spec; contract 0.15.1594). Additive.
-- Mirror: db/sql/1594_wh_store_stock.sql (kept identical).
--   1. wh_movements.store_id uuid NULL REFERENCES wh_stores (1540). NULL = the movement names no store (it counts only in the central stock, as today).
--   2. wh_movement_store(): reads the optional store of the document being created (transaction setting app.wh_store_id, set by the API just before wh_create_movement),
--      refuses an unknown, switched-off or not visible store, returns the id or NULL.
--   3. wh_create_movement(text,uuid,jsonb,jsonb): its stored text is patched in place and idempotently (marker wh_movement_store), never rebuilt, so every earlier patch
--      (1497 valuation, 1510 lots) stays. Only the header insert of wh_movements gains store_id. The signature does not change.
--   4. wh_line_store_check(): BEFORE INSERT trigger on wh_movement_lines. A line of an issue, or of a negative adjustment, of a document with a store cannot take more
--      than the available stock of that store (insufficient_stock). The central check of wh_create_movement stays as it is.
--   5. wh_store_stock_levels(item, store): on hand, reserved and available per item and store, with the same rules as wh_stock_levels(item, NULL) (posted counts,
--      pending issues and negative adjustments reserve, a faulty or damaged return is not stock, a repaired quarantine exit is). Movements without a store are one
--      row with store_id NULL. Stores outside the caller's regions are left out.
--   No setting: the store choice shows only once an admin has created a store (Warehouse > Stores), so nothing changes before that.
-- GRANT BLOCK (nothing else is granted): EXECUTE on wh_store_stock_levels(uuid, uuid) for pmis_app, a read function like
-- wh_stock_levels. wh_movement_store() and wh_line_store_check() are internal (definer only).

ALTER TABLE wh_movements ADD COLUMN IF NOT EXISTS store_id uuid REFERENCES wh_stores (id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS wh_movements_store_idx ON wh_movements (store_id, status) WHERE store_id IS NOT NULL;
COMMENT ON COLUMN wh_movements.store_id IS '1594: the store the document moves stock in or out of. NULL = no store named. Written only by wh_create_movement.';

CREATE OR REPLACE FUNCTION wh_movement_store() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(btrim(coalesce(current_setting('app.wh_store_id', true), '')), ''); sid uuid;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/store_id', 'invalid', 'The store is a uuid.')));
  END IF;
  SELECT s.id INTO sid FROM public.wh_stores s WHERE s.id = v::uuid AND s.is_active AND public.app_region_check(s.region_id);
  IF sid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/store_id', 'unknown_store', 'Unknown, switched off or not visible store.')));
  END IF;
  RETURN sid;
END $$;

DO $m$
DECLARE def text;
  old1 text := $a$is_global, created_by, sequence_key)$a$;
  new1 text := $a$is_global, created_by, sequence_key, store_id)$a$;
  old2 text := $a$rec.is_global, public.app_actor(), seq) RETURNING id INTO mid;$a$;
  new2 text := $a$rec.is_global, public.app_actor(), seq, public.wh_movement_store()) RETURNING id INTO mid;$a$;
BEGIN
  def := pg_get_functiondef('public.wh_create_movement(text,uuid,jsonb,jsonb)'::regprocedure);
  IF position('wh_movement_store' IN def) = 0 THEN
    IF position(old1 IN def) = 0 OR position(old2 IN def) = 0 THEN RAISE EXCEPTION 'wh_create_movement(): the header insert of wh_movements was not found'; END IF;
    EXECUTE replace(replace(def, old1, new1), old2, new2);
  END IF;
END $m$;

CREATE OR REPLACE FUNCTION wh_store_stock_levels_worker(p_item uuid DEFAULT NULL, p_store uuid DEFAULT NULL)
RETURNS TABLE (item_id uuid, store_id uuid, on_hand numeric, reserved numeric, available numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH l AS (
    SELECT li.item_id AS iid, m.store_id AS sid, li.qty, m.kind, m.status, m.exit_kind, (m.kind = 'return' AND li.condition IN ('Faulty', 'Damaged')) AS quar
    FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id
    WHERE m.status <> 'cancelled' AND (p_item IS NULL OR li.item_id = p_item)
      AND (p_store IS NULL OR m.store_id = p_store)
      AND (m.store_id IS NULL OR EXISTS (SELECT 1 FROM public.wh_stores s WHERE s.id = m.store_id AND public.app_region_check(s.region_id)))
  )
  SELECT l.iid, l.sid,
    coalesce(sum(CASE WHEN l.status = 'posted' THEN CASE WHEN l.kind = 'issue' THEN -l.qty
                                                          WHEN l.kind = 'quarantine_exit' THEN CASE WHEN l.exit_kind = 'repaired' THEN l.qty ELSE 0 END
                                                          WHEN l.quar THEN 0 ELSE l.qty END ELSE 0 END), 0),
    coalesce(sum(CASE WHEN l.status = 'pending' AND (l.kind = 'issue' OR (l.kind = 'adjustment' AND l.qty < 0)) THEN abs(l.qty) ELSE 0 END), 0),
    coalesce(sum(CASE WHEN l.status = 'posted' THEN CASE WHEN l.kind = 'issue' THEN -l.qty
                                                          WHEN l.kind = 'quarantine_exit' THEN CASE WHEN l.exit_kind = 'repaired' THEN l.qty ELSE 0 END
                                                          WHEN l.quar THEN 0 ELSE l.qty END ELSE 0 END), 0)
      - coalesce(sum(CASE WHEN l.status = 'pending' AND (l.kind = 'issue' OR (l.kind = 'adjustment' AND l.qty < 0)) THEN abs(l.qty) ELSE 0 END), 0)
  FROM l GROUP BY l.iid, l.sid
$$;
-- The app-facing door: a signed-in person or a signed job. Internal callers use the worker above (not granted to app roles).
CREATE OR REPLACE FUNCTION wh_store_stock_levels(p_item uuid DEFAULT NULL, p_store uuid DEFAULT NULL) RETURNS TABLE (item_id uuid, store_id uuid, on_hand numeric, reserved numeric, available numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN QUERY SELECT * FROM public.wh_store_stock_levels_worker(p_item, p_store);
END $$;


CREATE OR REPLACE FUNCTION wh_line_store_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record; av numeric;
BEGIN
  SELECT x.kind, x.store_id INTO m FROM public.wh_movements x WHERE x.id = NEW.movement_id;
  IF m.store_id IS NOT NULL AND (m.kind = 'issue' OR (m.kind = 'adjustment' AND NEW.qty < 0)) THEN
    SELECT coalesce(sum(s.available), 0) INTO av FROM public.wh_store_stock_levels_worker(NEW.item_id, m.store_id) s;
    IF av < abs(NEW.qty) THEN
      PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'Not enough stock in this store: ' || av || ' available.',
        'errors', public.reg_err_item('/store_id', 'insufficient_store_stock', 'Available in the store: ' || av)));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wh_line_store_check ON wh_movement_lines;
CREATE TRIGGER wh_line_store_check BEFORE INSERT ON wh_movement_lines FOR EACH ROW EXECUTE FUNCTION wh_line_store_check();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_movement_store()', 'wh_store_stock_levels(uuid,uuid)', 'wh_store_stock_levels_worker(uuid,uuid)', 'wh_line_store_check()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON wh_stores TO pmis_definer;
END $$;

-- GRANT BLOCK: the read function for the app role.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION wh_store_stock_levels(uuid, uuid) TO pmis_app; END IF;
END $$;
