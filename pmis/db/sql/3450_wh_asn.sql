-- 3450_wh_asn: warehouse completeness (b), true ASN: expected item lines of a shipment before it arrives, receipt pre-fill, automatic variance.
-- Mirror: db/sql/3450_wh_asn.sql (kept identical to apps/api/prisma/migrations/3450_wh_asn/migration.sql). Stacked on (a) #1961.
--
--   * Setting warehouse.asn: enabled (false by default), tolerance_pct (0: any difference is a variance). Changed only through admin_set_wh_asn.
--   * wh_asn_lines: the expected lines of a shipment, keyed by the Shipment No. (the receipt field of P1, matched without case or spaces): item, optional variant code,
--     expected quantity, optional pack / pallet. Written only through admin_save_wh_asn (replaces the lines of one shipment; item master right, reason, audited).
--     Manual or CSV entry; no EDI.
--   * wh_asn_prefill(shipment_no): the expected lines in the shape of a receipt line, for the receipt form and the import.
--   * wh_asn_variance(shipment_no): per item, expected against received (all receipts of that Shipment No. and their parts, not cancelled), difference, and a
--     status: matched, short, over, unexpected (received, not expected), not_received. A difference inside tolerance_pct counts as matched. Derived on read, so it is
--     always current and nothing is written when a receipt posts. The stock rules are not changed.
-- Nothing is refused for missing data. Permission: no new key (item master right of the Warehouse).
-- New table wh_asn_lines: closed definer door, readable by anyone who may see warehouse items.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.asn', '{"enabled": false, "tolerance_pct": 0}'::jsonb,
        'Warehouse advance shipping notice (off by default): expected lines before arrival and the variance tolerance. Changed only through admin_set_wh_asn.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS wh_asn_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_no text NOT NULL,
  ship_norm   text NOT NULL,
  item_id     uuid NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  variant_code text,
  qty         numeric(14,3) NOT NULL,
  pack_no     text,
  pallet_no   text,
  sort_order  integer NOT NULL DEFAULT 0,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_asn_lines_qty_chk CHECK (qty > 0),
  CONSTRAINT wh_asn_lines_text_chk CHECK (char_length(btrim(shipment_no)) BETWEEN 1 AND 60 AND ship_norm = lower(btrim(shipment_no))
    AND char_length(coalesce(variant_code, '')) <= 60 AND char_length(coalesce(pack_no, '')) <= 60 AND char_length(coalesce(pallet_no, '')) <= 60)
);
CREATE INDEX IF NOT EXISTS wh_asn_lines_ship_idx ON wh_asn_lines (ship_norm);
ALTER TABLE wh_asn_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_asn_lines FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wh_asn_lines' AND policyname = 'wh_asn_lines_door') THEN
    CREATE POLICY wh_asn_lines_door ON wh_asn_lines FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$
BEGIN
  ALTER TABLE wh_asn_lines OWNER TO pmis_definer;
  REVOKE ALL ON wh_asn_lines FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON wh_asn_lines TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON wh_asn_lines FROM pmis_app; END IF;
END $$;

-- The setting as a plain value. Actor proof: a signed-in person (state, set and variance call it for one); no session, no read.
CREATE OR REPLACE FUNCTION wh_asn_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.asn'), false),
    'tolerance_pct', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'tolerance_pct') = 'number' THEN (s.value ->> 'tolerance_pct')::numeric END FROM public.settings s WHERE s.key = 'warehouse.asn'), 0));
END $$;

CREATE OR REPLACE FUNCTION wh_asn_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.asn';
  RETURN public.wh_asn_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.asn'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, tolerance_pct: 0 to 100}.
CREATE OR REPLACE FUNCTION admin_set_wh_asn(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; tol numeric;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'tolerance_pct') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_body -> 'tolerance_pct') IS DISTINCT FROM 'number' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false and tolerance_pct is a number.'));
  END IF;
  tol := (p_body ->> 'tolerance_pct')::numeric;
  IF tol < 0 OR tol > 100 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tolerance_pct is from 0 to 100.')); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.asn', '{"enabled": false, "tolerance_pct": 0}'::jsonb, 'Warehouse advance shipping notice. Changed only through admin_set_wh_asn.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.asn' FOR UPDATE;
  cur := public.wh_asn_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.asn') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'tolerance_pct', tol);
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.asn';
  PERFORM public.log_audit_write('wh_asn_setting_update', 'setting', 'warehouse.asn', cur, nxt, btrim(p_reason));
  RETURN public.wh_asn_state();
END $$;

-- Replace the expected lines of one shipment. p_lines: [{item_id, qty (> 0), variant_code, pack_no, pallet_no}] (at most 500; an empty list clears the ASN).
CREATE OR REPLACE FUNCTION admin_save_wh_asn(p_shipment text, p_lines jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh text := btrim(coalesce(p_shipment, '')); n int := 0; el jsonb; q numeric; it uuid; old jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(sh) NOT BETWEEN 1 AND 60 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The Shipment No. is 1 to 60 characters.')); END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) > 500 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'lines is a list of at most 500.')); END IF;
  FOR el IN SELECT jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(el -> 'qty') IS DISTINCT FROM 'number' OR (el ->> 'qty')::numeric <= 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each expected quantity is above zero.')); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id::text = el ->> 'item_id') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown item in the lines.')); END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', item_id, 'qty', qty) ORDER BY sort_order), '[]'::jsonb) INTO old FROM public.wh_asn_lines WHERE ship_norm = lower(sh);
  DELETE FROM public.wh_asn_lines WHERE ship_norm = lower(sh);
  FOR el IN SELECT jsonb_array_elements(p_lines) LOOP
    n := n + 1;
    INSERT INTO public.wh_asn_lines (shipment_no, ship_norm, item_id, variant_code, qty, pack_no, pallet_no, sort_order, updated_by)
    VALUES (sh, lower(sh), (el ->> 'item_id')::uuid, nullif(btrim(coalesce(el ->> 'variant_code', '')), ''), (el ->> 'qty')::numeric,
            nullif(btrim(coalesce(el ->> 'pack_no', '')), ''), nullif(btrim(coalesce(el ->> 'pallet_no', '')), ''), n, public.app_actor());
  END LOOP;
  PERFORM public.log_audit_write('wh_asn_save', 'wh_shipment', sh, old, p_lines, btrim(p_reason));
  RETURN jsonb_build_object('shipment_no', sh, 'lines', n);
END $$;

-- The expected lines of a shipment in the shape of a receipt line. Read only.
CREATE OR REPLACE FUNCTION wh_asn_prefill(p_shipment text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE flt int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  flt := public.app_actor_region_filter('warehouse', 'view');
  IF flt IS NOT NULL AND cardinality(flt) = 0 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('item_id', a.item_id, 'item_code', i.item_code, 'variant_code', a.variant_code, 'qty', a.qty,
           'pack_no', a.pack_no, 'pallet_no', a.pallet_no)) ORDER BY a.sort_order)
     FROM public.wh_asn_lines a JOIN public.warehouse_items i ON i.id = a.item_id WHERE a.ship_norm = lower(btrim(coalesce(p_shipment, '')))), '[]'::jsonb);
END $$;

-- Expected against received per item. The expected lines come through wh_asn_prefill (the closed table is not readable by the caller; the actor and region proof are there). Received = lines of the not cancelled receipts of that Shipment No. and of their parts (parent_receipt_id). Read only.
CREATE OR REPLACE FUNCTION wh_asn_variance(p_shipment text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k text := lower(btrim(coalesce(p_shipment, ''))); tol numeric := (public.wh_asn_cfg() ->> 'tolerance_pct')::numeric; rows jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  WITH roots AS (SELECT r.entity_id FROM public.register_records r WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND lower(btrim(coalesce(r.data ->> 'shipment_no', ''))) = k),
  recs AS (SELECT entity_id FROM roots
           UNION SELECT r.entity_id FROM public.register_records r WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided'
                    AND r.data ->> 'parent_receipt_id' IN (SELECT entity_id::text FROM roots)),
  got AS (SELECT l.item_id, sum(l.qty) AS qty FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id
           WHERE m.kind = 'receipt' AND m.status <> 'cancelled' AND m.entity_id IN (SELECT entity_id FROM recs) GROUP BY l.item_id),
  exp AS (SELECT (e ->> 'item_id')::uuid AS item_id, sum((e ->> 'qty')::numeric) AS qty FROM jsonb_array_elements(public.wh_asn_prefill(p_shipment)) e GROUP BY 1),
  j AS (SELECT coalesce(e.item_id, g.item_id) AS item_id, coalesce(e.qty, 0) AS expected, coalesce(g.qty, 0) AS received FROM exp e FULL JOIN got g ON g.item_id = e.item_id),
  s AS (SELECT j.*, j.received - j.expected AS diff,
               CASE WHEN j.expected = 0 THEN 'unexpected' WHEN j.received = 0 THEN 'not_received'
                    WHEN abs(j.received - j.expected) <= j.expected * tol / 100 THEN 'matched' WHEN j.received < j.expected THEN 'short' ELSE 'over' END AS status FROM j)
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', s.item_id, 'item_code', i.item_code, 'expected', s.expected, 'received', s.received, 'diff', s.diff, 'status', s.status) ORDER BY i.item_code), '[]'::jsonb)
    INTO rows FROM s JOIN public.warehouse_items i ON i.id = s.item_id;
  RETURN jsonb_build_object('shipment_no', btrim(coalesce(p_shipment, '')), 'items', rows,
    'variances', (SELECT count(*) FROM jsonb_array_elements(rows) e WHERE e ->> 'status' <> 'matched'));
END $$;

-- Door hardening: the five definer functions are owned by pmis_definer and closed to PUBLIC; only pmis_app may call them (wh_asn_cfg too, because the invoker function wh_asn_variance reads it).
-- ---------------------------------------------------------------------------------------------------------------------
-- The data reset plan for the warehouse completeness chain (3250, 3430, 3450). Patched in place (the 3822 pattern): a table without a decision stops the reset.
--   wh_line_packs, wh_line_inspections (children of wh_movement_lines) and wh_asn_lines (the expected lines of a shipment) are project data: they empty with the
--   warehouse part. warehouse_item_variants (aliases of an item) is configuration like warehouse_items: KEEP.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; row text; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_asn_lines''' IN def) = 0 THEN
    SELECT count(*) INTO hits FROM regexp_matches(def, '\(''wh_movement_lines''[^)]*\)', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one wh_movement_lines row to patch, found %', hits; END IF;
    SELECT (regexp_matches(def, '\(''wh_movement_lines''[^)]*\)'))[1] INTO row;
    def := replace(def, row, row || $q$, ('wh_line_packs', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_line_inspections', 'delete', 'warehouse', 'ARRAY[''warehouse'']'),
      ('wh_asn_lines', 'delete', 'warehouse', 'ARRAY[''warehouse'']')$q$);
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_variants''' IN def) = 0 THEN
    SELECT count(*) INTO hits FROM regexp_matches(def, '''warehouse_item_need_rules''', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one warehouse_item_need_rules keep entry, found %', hits; END IF;
    EXECUTE replace(def, '''warehouse_item_need_rules''', '''warehouse_item_need_rules'', ''warehouse_item_variants''');
  END IF;
END $$;

-- The reset role reads and empties the delete tables and reads and locks the keep table (the same privileges the reset framework gives each class).
GRANT SELECT, DELETE ON public.wh_line_packs, public.wh_line_inspections, public.wh_asn_lines TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.warehouse_item_variants TO pmis_reset_owner;

-- The delete order of data_reset_core lists every table once, children before parents: the three go before wh_movement_lines (wh_asn_lines has no parent but the
-- items, which are kept). Patched in place on the stored function text, idempotent, like 3822.
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_asn_lines''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_asn_lines'', ''wh_line_inspections'', ''wh_line_packs'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_asn_cfg()', 'wh_asn_state()', 'admin_set_wh_asn(jsonb, text, integer)', 'admin_save_wh_asn(text, jsonb, text)', 'wh_asn_prefill(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  EXECUTE 'REVOKE ALL ON FUNCTION wh_asn_variance(text) FROM PUBLIC';
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_asn_cfg(), wh_asn_state(), admin_set_wh_asn(jsonb, text, integer), admin_save_wh_asn(text, jsonb, text), wh_asn_prefill(text), wh_asn_variance(text) TO pmis_app;
  END IF;
END $$;
