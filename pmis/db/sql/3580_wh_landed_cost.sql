-- 3580_wh_landed_cost: landed cost of an inbound shipment (warehouse completeness, gap 5). Stacked on 3240 (shipment fields) and 3250 (packs, pallets).
-- Mirror: db/sql/3580_wh_landed_cost.sql (kept identical to apps/api/prisma/migrations/3580_wh_landed_cost/migration.sql).
--
-- WHAT. Freight, customs, insurance and other costs of a shipment are listed on the shipment (one cost line each: kind, amount, optional link to the invoice register
-- record that bills it, note) and are allocated to the receipt lines of the shipment and of all its parts (parent and child receipts, 3240) by value, quantity or weight.
-- The allocation is DERIVED and stored on the line: landed_alloc and landed_unit_cost = (base value + allocation) / qty. A manual override per line is kept apart
-- (landed_override) and wins for landed_unit_cost; nothing typed is overwritten by a recompute.
-- LINKS (nothing isolated). Base value of a line = qty x the unit price of the Contract Quantities line of the receipt's order (procurement_order_id) for that item,
-- the same source the 3-way match uses. A cost line may name the invoice (invoices register entity) that bills it; the reader lists the invoices of the same order as
-- candidates. The receipt, its parts, the order and the item are the existing records.
-- SWITCH. Setting warehouse.landed_cost {enabled, method, kinds, currency, post_valuation}: OFF by default; post_valuation (also off) makes the item cost and the stock value use the landed unit cost. OFF: no cost line can be saved and no recompute runs; stored values stay.
-- Changed only through admin_set_wh_landed (System Admin, reason, audit).
-- POSTING: wh_item_cost, wh_stock_valuation and wh_landed_finance are derived readers (stock value, item cost, BOQ and finance view); no stored copy.
-- NEW OBJECTS (report to the owner): table wh_shipment_costs (row security, door pattern of warehouse_item_variants); columns wh_movement_lines.{landed_alloc,
-- landed_unit_cost,landed_override,landed_at} and warehouse_items.unit_weight_kg. No role, no permission key. EXECUTE to pmis_app on the doors (admin_set_* convention).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.landed_cost', '{"enabled": false, "method": "value", "kinds": ["freight", "customs", "insurance", "other"], "currency": "LYD", "post_valuation": false}'::jsonb,
        'Landed cost allocation of an inbound shipment (off by default). Changed only through admin_set_wh_landed.', now())
ON CONFLICT (key) DO NOTHING;

ALTER TABLE warehouse_items ADD COLUMN IF NOT EXISTS unit_weight_kg numeric(12,3);
ALTER TABLE warehouse_items DROP CONSTRAINT IF EXISTS warehouse_items_weight_chk;
ALTER TABLE warehouse_items ADD CONSTRAINT warehouse_items_weight_chk CHECK (unit_weight_kg IS NULL OR unit_weight_kg > 0);
ALTER TABLE wh_movement_lines
  ADD COLUMN IF NOT EXISTS landed_alloc numeric(16,4), ADD COLUMN IF NOT EXISTS landed_unit_cost numeric(16,4),
  ADD COLUMN IF NOT EXISTS landed_override numeric(16,4), ADD COLUMN IF NOT EXISTS landed_at timestamptz;
ALTER TABLE wh_movement_lines DROP CONSTRAINT IF EXISTS wh_movement_lines_landed_chk;
ALTER TABLE wh_movement_lines ADD CONSTRAINT wh_movement_lines_landed_chk CHECK (landed_override IS NULL OR landed_override >= 0);

CREATE TABLE IF NOT EXISTS wh_shipment_costs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_entity_id uuid NOT NULL,
  kind              text NOT NULL,
  amount            numeric(16,2) NOT NULL CHECK (amount >= 0),
  invoice_entity_id uuid,
  note              text,
  incurred_on       date,
  sort_order        integer NOT NULL DEFAULT 0,
  updated_by        uuid,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_shipment_costs_text_chk CHECK (char_length(btrim(kind)) BETWEEN 1 AND 40 AND char_length(coalesce(note, '')) <= 300)
);
CREATE INDEX IF NOT EXISTS wh_shipment_costs_ship_idx ON wh_shipment_costs (shipment_entity_id);
ALTER TABLE wh_shipment_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_shipment_costs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wh_shipment_costs' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON wh_shipment_costs FOR SELECT USING (EXISTS (SELECT 1 FROM register_records r WHERE r.register_key = 'warehouse' AND r.entity_id = shipment_entity_id AND r.is_current));
    CREATE POLICY rls_seed_write ON wh_shipment_costs FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;
DROP TRIGGER IF EXISTS a_reg_backstop ON wh_shipment_costs;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON wh_shipment_costs FOR EACH ROW EXECUTE FUNCTION reg_backstop();
ALTER TABLE wh_shipment_costs OWNER TO pmis_definer;
REVOKE ALL ON wh_shipment_costs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON wh_shipment_costs TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON wh_shipment_costs FROM pmis_app;
    GRANT SELECT ON wh_shipment_costs TO pmis_app;
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('REVOKE ALL ON %I FROM sham_app', 'wh_shipment_costs'); END IF;
END $$;

CREATE OR REPLACE FUNCTION wh_landed_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.landed_cost'), false),
    'method', coalesce((SELECT CASE WHEN s.value ->> 'method' IN ('value', 'qty', 'weight') THEN s.value ->> 'method' END FROM public.settings s WHERE s.key = 'warehouse.landed_cost'), 'value'),
    'kinds', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'kinds') = 'array' THEN s.value -> 'kinds' END FROM public.settings s WHERE s.key = 'warehouse.landed_cost'),
                      '["freight", "customs", "insurance", "other"]'::jsonb),
    'currency', coalesce((SELECT nullif(s.value ->> 'currency', '') FROM public.settings s WHERE s.key = 'warehouse.landed_cost'), 'LYD'),
    'post_valuation', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'post_valuation') = 'boolean' THEN (s.value ->> 'post_valuation')::boolean END FROM public.settings s WHERE s.key = 'warehouse.landed_cost'), false))
$$;

CREATE OR REPLACE FUNCTION wh_landed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.landed_cost';
  RETURN public.wh_landed_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.landed_cost'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- The cost lines of one shipment are recomputed onto its receipt lines. Derived: landed_alloc and landed_unit_cost are rewritten, landed_override never is.
CREATE OR REPLACE FUNCTION wh_landed_apply(p_shipment uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.wh_landed_cfg(); m text := cfg ->> 'method'; total numeric; wsum numeric; n int;
BEGIN
  -- grant-gate: internal helper, called only by admin_save_wh_shipment_costs and admin_recompute_wh_landed_costs (PERFORM) after those doors' actor and right checks; not granted to pmis_app.
  SELECT coalesce(sum(amount), 0) INTO total FROM public.wh_shipment_costs WHERE shipment_entity_id = p_shipment;
  CREATE TEMP TABLE IF NOT EXISTS _wh_landed (line_id uuid PRIMARY KEY, qty numeric, price numeric, w numeric) ON COMMIT DROP;
  DELETE FROM _wh_landed;
  INSERT INTO _wh_landed (line_id, qty, price, w)
  SELECT wl.id, wl.qty,
         (SELECT nullif(b.data ->> 'unit_price', '')::numeric FROM public.register_records b
           WHERE b.register_key = 'contract_boq' AND b.is_current AND b.data ->> 'procurement_record_id' = r.data ->> 'procurement_order_id'
             AND b.data ->> 'warehouse_item_id' = wl.item_id::text ORDER BY b.version_no DESC LIMIT 1),
         CASE m WHEN 'qty' THEN wl.qty WHEN 'weight' THEN wl.qty * coalesce(i.unit_weight_kg, 0) ELSE 0 END
  FROM public.register_records r
  JOIN public.wh_movements mv ON mv.entity_id = r.entity_id
  JOIN public.wh_movement_lines wl ON wl.movement_id = mv.id
  JOIN public.warehouse_items i ON i.id = wl.item_id
  WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open') AND wl.qty > 0
    AND (r.entity_id = p_shipment OR r.data ->> 'parent_receipt_id' = p_shipment::text);
  IF m = 'value' THEN UPDATE _wh_landed SET w = qty * coalesce(price, 0); END IF;
  SELECT coalesce(sum(w), 0) INTO wsum FROM _wh_landed;
  UPDATE public.wh_movement_lines wl SET
    landed_alloc = CASE WHEN total = 0 THEN 0 WHEN wsum = 0 THEN NULL ELSE round(total * x.w / wsum, 4) END,
    landed_unit_cost = CASE WHEN x.price IS NULL THEN NULL
                            WHEN total = 0 THEN x.price
                            WHEN wsum = 0 THEN NULL
                            ELSE round((x.qty * x.price + total * x.w / wsum) / x.qty, 4) END,
    landed_at = now()
  FROM _wh_landed x WHERE wl.id = x.line_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Replace the cost lines of a shipment (the root receipt: a part has no costs of its own) and recompute. items: [{kind, amount, invoice_entity_id?, note?, incurred_on?}].
CREATE OR REPLACE FUNCTION admin_save_wh_shipment_costs(p_shipment uuid, p_items jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.wh_landed_cfg(); rec public.register_records%ROWTYPE; it jsonb; i int := 0; k text; amt numeric; inv uuid; before jsonb; n int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (cfg ->> 'enabled')::boolean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Landed cost is switched off in Settings.')); END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 30 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'items is a list of at most 30 cost lines.')); END IF;
  SELECT * INTO rec FROM public.register_records x WHERE x.register_key = 'warehouse' AND x.entity_id = p_shipment AND x.is_current AND x.state <> 'voided'
     AND x.record_type IN ('pl', 'open') AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Not a receipt (PL or OPEN) that you can see.')); END IF;
  IF coalesce(rec.data ->> 'parent_receipt_id', '') <> '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This receipt is a part of a shipment. Costs belong to the parent receipt.')); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(c) - 'id' - 'shipment_entity_id' - 'updated_by' - 'updated_at' ORDER BY c.sort_order), '[]'::jsonb) INTO before FROM public.wh_shipment_costs c WHERE c.shipment_entity_id = p_shipment;
  DELETE FROM public.wh_shipment_costs WHERE shipment_entity_id = p_shipment;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    k := btrim(coalesce(it ->> 'kind', ''));
    IF NOT (cfg -> 'kinds') ? k THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Cost kind ' || left(k, 40) || ' is not in the list of Settings.')); END IF;
    IF jsonb_typeof(it -> 'amount') IS DISTINCT FROM 'number' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each cost line needs an amount.')); END IF;
    amt := (it ->> 'amount')::numeric;
    IF amt < 0 OR amt > 1000000000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The amount is 0 or more.')); END IF;
    inv := NULL;
    IF coalesce(it ->> 'invoice_entity_id', '') <> '' THEN
      inv := (it ->> 'invoice_entity_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'invoices' AND x.entity_id = inv AND x.is_current AND public.app_region_read(x.is_global, x.region_id)) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The invoice is not an invoice record that you can see.'));
      END IF;
    END IF;
    INSERT INTO public.wh_shipment_costs (shipment_entity_id, kind, amount, invoice_entity_id, note, incurred_on, sort_order, updated_by)
    VALUES (p_shipment, k, amt, inv, nullif(btrim(coalesce(it ->> 'note', '')), ''), nullif(it ->> 'incurred_on', '')::date, i, public.app_actor());
    i := i + 1;
  END LOOP;
  n := public.wh_landed_apply(p_shipment);
  PERFORM public.log_audit_write('wh_shipment_costs_save', 'warehouse_shipment', p_shipment::text, before, p_items, btrim(p_reason));
  RETURN public.wh_landed_view(p_shipment);
END $$;

-- Recompute one shipment (after the order prices, the parts or the weights changed).
CREATE OR REPLACE FUNCTION admin_recompute_wh_landed(p_shipment uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.wh_landed_cfg() ->> 'enabled')::boolean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Landed cost is switched off in Settings.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'warehouse' AND x.entity_id = p_shipment AND x.is_current AND public.app_region_read(x.is_global, x.region_id)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Not a receipt that you can see.'));
  END IF;
  PERFORM public.wh_landed_apply(p_shipment);
  PERFORM public.log_audit_write('wh_landed_recompute', 'warehouse_shipment', p_shipment::text, NULL::jsonb, NULL::jsonb, btrim(p_reason));
  RETURN public.wh_landed_view(p_shipment);
END $$;

-- A manual landed unit cost of one line (NULL clears it). It wins over the derived value and is kept by every recompute.
CREATE OR REPLACE FUNCTION admin_set_wh_landed_override(p_line uuid, p_value numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.wh_movement_lines%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NOT NULL AND (p_value < 0 OR p_value > 1000000000) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The unit cost is 0 or more.')); END IF;
  SELECT wl.* INTO l FROM public.wh_movement_lines wl JOIN public.wh_movements mv ON mv.id = wl.movement_id
    JOIN public.register_records r ON r.register_key = 'warehouse' AND r.entity_id = mv.entity_id AND r.is_current AND public.app_region_read(r.is_global, r.region_id)
   WHERE wl.id = p_line;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown line.')); END IF;
  UPDATE public.wh_movement_lines SET landed_override = p_value WHERE id = p_line;
  PERFORM public.log_audit_write('wh_landed_override', 'wh_movement_line', p_line::text, jsonb_build_object('landed_override', l.landed_override), jsonb_build_object('landed_override', p_value), btrim(p_reason));
  RETURN jsonb_build_object('line_id', p_line, 'landed_override', p_value, 'landed_unit_cost', coalesce(p_value, l.landed_unit_cost));
END $$;

-- The unit weight of an item (the weight basis). The same right as the item master.
CREATE OR REPLACE FUNCTION admin_set_wh_item_weight(p_item uuid, p_kg numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o numeric;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kg IS NOT NULL AND (p_kg <= 0 OR p_kg > 100000) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The weight is above 0 kg.')); END IF;
  SELECT unit_weight_kg INTO o FROM public.warehouse_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown item.')); END IF;
  UPDATE public.warehouse_items SET unit_weight_kg = p_kg WHERE id = p_item;
  PERFORM public.log_audit_write('wh_item_weight', 'warehouse_item', p_item::text, jsonb_build_object('unit_weight_kg', o), jsonb_build_object('unit_weight_kg', p_kg), btrim(p_reason));
  RETURN jsonb_build_object('item_id', p_item, 'unit_weight_kg', p_kg);
END $$;

-- The landed cost of one shipment: cost lines, the receipt lines with base value, allocation and landed unit cost, and the invoices of the same order. SECURITY INVOKER:
-- row security shows only the receipts, costs and lines of the regions the caller already sees.
CREATE OR REPLACE FUNCTION wh_landed_view(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.wh_landed_cfg(); costs jsonb; lines jsonb; invs jsonb; total numeric; orders text[];
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', c.id, 'kind', c.kind, 'amount', c.amount, 'invoice_entity_id', c.invoice_entity_id, 'note', c.note,
           'incurred_on', c.incurred_on)) ORDER BY c.sort_order), '[]'::jsonb), coalesce(sum(c.amount), 0)
    INTO costs, total FROM public.wh_shipment_costs c WHERE c.shipment_entity_id = p_shipment;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('line_id', wl.id, 'receipt_entity_id', r.entity_id, 'doc_no', r.data ->> 'doc_no', 'item_id', wl.item_id, 'item_code', i.item_code,
           'qty', wl.qty, 'unit_weight_kg', i.unit_weight_kg,
           'unit_price', (SELECT nullif(b.data ->> 'unit_price', '')::numeric FROM public.register_records b WHERE b.register_key = 'contract_boq' AND b.is_current
                           AND b.data ->> 'procurement_record_id' = r.data ->> 'procurement_order_id' AND b.data ->> 'warehouse_item_id' = wl.item_id::text ORDER BY b.version_no DESC LIMIT 1),
           'landed_alloc', wl.landed_alloc, 'derived_unit_cost', wl.landed_unit_cost, 'landed_override', wl.landed_override,
           'landed_unit_cost', coalesce(wl.landed_override, wl.landed_unit_cost)) ) ORDER BY r.data ->> 'doc_no', i.item_code), '[]'::jsonb),
         coalesce(array_agg(DISTINCT r.data ->> 'procurement_order_id') FILTER (WHERE coalesce(r.data ->> 'procurement_order_id', '') <> ''), ARRAY[]::text[])
    INTO lines, orders
    FROM public.register_records r JOIN public.wh_movements mv ON mv.entity_id = r.entity_id JOIN public.wh_movement_lines wl ON wl.movement_id = mv.id
    JOIN public.warehouse_items i ON i.id = wl.item_id
   WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open') AND wl.qty > 0
     AND (r.entity_id = p_shipment OR r.data ->> 'parent_receipt_id' = p_shipment::text);
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', x.entity_id, 'invoice_no', x.data ->> 'invoice_no', 'amount', nullif(x.data ->> 'amount', '')::numeric,
           'order_id', x.data ->> 'procurement_record_id')) ORDER BY x.data ->> 'invoice_no'), '[]'::jsonb) INTO invs
    FROM public.register_records x WHERE x.register_key = 'invoices' AND x.is_current AND x.data ->> 'procurement_record_id' = ANY (orders) AND coalesce(x.data ->> 'invoice_state', '') <> 'Cancelled';
  RETURN jsonb_build_object('enabled', (cfg ->> 'enabled')::boolean, 'method', cfg ->> 'method', 'currency', cfg ->> 'currency', 'kinds', cfg -> 'kinds', 'shipment_id', p_shipment,
    'total_costs', total, 'costs', costs, 'lines', lines, 'invoice_candidates', invs);
END $$;

-- Body: {enabled, method: value | qty | weight, kinds: [text, ...] (1 to 12), currency, post_valuation}. Turning it on recomputes every shipment that has cost lines.
CREATE OR REPLACE FUNCTION admin_set_wh_landed(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; kk text; seen text[] := ARRAY[]::text[]; sh uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'method', 'kinds', 'currency', 'post_valuation') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.')); END IF;
  IF jsonb_typeof(p_body -> 'post_valuation') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'post_valuation is true or false.')); END IF;
  IF p_body ->> 'method' IS NULL OR p_body ->> 'method' NOT IN ('value', 'qty', 'weight') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'method is value, qty or weight.')); END IF;
  IF jsonb_typeof(p_body -> 'kinds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'kinds') NOT BETWEEN 1 AND 12 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'kinds is a list of 1 to 12 cost kinds.'));
  END IF;
  FOR kk IN SELECT jsonb_array_elements_text(p_body -> 'kinds') LOOP
    kk := btrim(kk);
    IF char_length(kk) NOT BETWEEN 1 AND 40 OR kk = ANY (seen) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each cost kind is 1 to 40 characters and appears once.')); END IF;
    seen := seen || kk;
  END LOOP;
  IF coalesce(p_body ->> 'currency', '') !~ '^[A-Z]{3}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'currency is a 3-letter code.')); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.landed_cost', '{"enabled": false, "method": "value", "kinds": ["freight", "customs", "insurance", "other"], "currency": "LYD", "post_valuation": false}'::jsonb, 'Landed cost. Changed only through admin_set_wh_landed.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.landed_cost' FOR UPDATE;
  cur := public.wh_landed_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.landed_cost') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'method', p_body ->> 'method', 'kinds', to_jsonb(seen), 'currency', p_body ->> 'currency', 'post_valuation', (p_body ->> 'post_valuation')::boolean);
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.landed_cost';
  PERFORM public.log_audit_write('wh_landed_update', 'setting', 'warehouse.landed_cost', cur, nxt, btrim(p_reason));
  IF (nxt ->> 'enabled')::boolean THEN
    FOR sh IN SELECT DISTINCT shipment_entity_id FROM public.wh_shipment_costs LOOP PERFORM public.wh_landed_apply(sh); END LOOP;
  END IF;
  RETURN public.wh_landed_state();
END $$;

-- POSTING. Derived readers, nothing stored twice. The unit cost of a line is: landed_override, else the derived landed unit cost, else the order price. It is used for the
-- item cost and the stock value only while post_valuation is on; otherwise they use the order price and the landed figures are shown beside them.
-- Item cost = quantity weighted average over the posted receipt lines of the item. A line with no cost is counted in no_cost_lines, never guessed.
CREATE OR REPLACE FUNCTION wh_item_cost(p_item uuid DEFAULT NULL) RETURNS TABLE (item_id uuid, received_qty numeric, base_unit_cost numeric, landed_unit_cost numeric, no_cost_lines integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  WITH x AS (
    SELECT wl.item_id AS iid, wl.qty,
           (SELECT nullif(b.data ->> 'unit_price', '')::numeric FROM public.register_records b WHERE b.register_key = 'contract_boq' AND b.is_current
              AND b.data ->> 'procurement_record_id' = r.data ->> 'procurement_order_id' AND b.data ->> 'warehouse_item_id' = wl.item_id::text ORDER BY b.version_no DESC LIMIT 1) AS price,
           coalesce(wl.landed_override, wl.landed_unit_cost) AS landed
    FROM public.wh_movements mv JOIN public.wh_movement_lines wl ON wl.movement_id = mv.id
    JOIN public.register_records r ON r.register_key = 'warehouse' AND r.entity_id = mv.entity_id AND r.is_current AND r.state <> 'voided'
    WHERE mv.kind = 'receipt' AND mv.status = 'posted' AND wl.qty > 0 AND (p_item IS NULL OR wl.item_id = p_item)
  )
  SELECT x.iid, sum(x.qty),
         round(sum(x.qty * x.price) FILTER (WHERE x.price IS NOT NULL) / nullif(sum(x.qty) FILTER (WHERE x.price IS NOT NULL), 0), 4),
         round(sum(x.qty * coalesce(x.landed, x.price)) FILTER (WHERE coalesce(x.landed, x.price) IS NOT NULL) / nullif(sum(x.qty) FILTER (WHERE coalesce(x.landed, x.price) IS NOT NULL), 0), 4),
         (count(*) FILTER (WHERE coalesce(x.landed, x.price) IS NULL))::int
  FROM x GROUP BY x.iid
$$;

-- Stock value of the central store: on hand x item cost. unit_cost is the landed cost when post_valuation is on, else the order price.
CREATE OR REPLACE FUNCTION wh_stock_valuation(p_item uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.wh_landed_cfg(); post boolean := (cfg ->> 'enabled')::boolean AND (cfg ->> 'post_valuation')::boolean; items jsonb; total numeric;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('item_id', t.item_id, 'item_code', t.code, 'on_hand', t.on_hand, 'base_unit_cost', t.base_unit_cost,
           'landed_unit_cost', CASE WHEN (cfg ->> 'enabled')::boolean THEN t.landed_unit_cost END, 'unit_cost', t.uc, 'value', round(t.on_hand * t.uc, 2), 'no_cost_lines', t.no_cost_lines)) ORDER BY t.code), '[]'::jsonb),
         coalesce(sum(round(t.on_hand * t.uc, 2)), 0)
    INTO items, total
  FROM (SELECT s.item_id, i.item_code AS code, s.on_hand, c.base_unit_cost, c.landed_unit_cost, c.no_cost_lines,
               CASE WHEN post THEN c.landed_unit_cost ELSE c.base_unit_cost END AS uc
        FROM public.wh_stock_levels(p_item, NULL::uuid) s JOIN public.warehouse_items i ON i.id = s.item_id
        LEFT JOIN public.wh_item_cost(p_item) c ON c.item_id = s.item_id WHERE s.on_hand > 0) t;
  RETURN jsonb_build_object('enabled', (cfg ->> 'enabled')::boolean, 'post_valuation', post, 'currency', cfg ->> 'currency', 'items', items, 'total_value', total);
END $$;

-- Finance / BOQ view of one order (p_order = the procurement record id as text), or, with NULL, one row per order that has shipment costs. Per BOQ line: contract qty and
-- price, received quantity, average landed unit cost and the difference to the price. Per order: shipment costs by kind, how much of them is linked to an invoice, the invoices.
CREATE OR REPLACE FUNCTION wh_landed_finance(p_order text DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.wh_landed_cfg(); on_ boolean := (cfg ->> 'enabled')::boolean; boq jsonb := '[]'::jsonb; costs jsonb; invs jsonb; orders jsonb; ctot numeric; clinked numeric;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN p_limit := 200; END IF;
  IF p_order IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('order_id', o.oid, 'costs_total', o.total, 'shipments', o.n, 'invoiced', (SELECT coalesce(sum(nullif(x.data ->> 'amount', '')::numeric), 0)
             FROM public.register_records x WHERE x.register_key = 'invoices' AND x.is_current AND x.data ->> 'procurement_record_id' = o.oid AND coalesce(x.data ->> 'invoice_state', '') <> 'Cancelled')) ORDER BY o.oid), '[]'::jsonb)
      INTO orders
    FROM (SELECT r.data ->> 'procurement_order_id' AS oid, sum(c.amount) AS total, count(DISTINCT r.entity_id)::int AS n
          FROM public.wh_shipment_costs c JOIN public.register_records r ON r.register_key = 'warehouse' AND r.entity_id = c.shipment_entity_id AND r.is_current
          WHERE coalesce(r.data ->> 'procurement_order_id', '') <> '' GROUP BY 1 ORDER BY 1 LIMIT p_limit) o;
    RETURN jsonb_build_object('enabled', on_, 'currency', cfg ->> 'currency', 'orders', orders);
  END IF;
  SELECT coalesce(jsonb_agg(rw ORDER BY rw ->> 'item_code'), '[]'::jsonb) INTO boq FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object('item_id', b.data ->> 'warehouse_item_id', 'item_code', i.item_code, 'contract_qty', nullif(b.data ->> 'contract_qty', '')::numeric,
             'unit_price', nullif(b.data ->> 'unit_price', '')::numeric, 'received_qty', rc.q,
             'landed_unit_cost', CASE WHEN on_ THEN rc.landed END,
             'difference', CASE WHEN on_ AND rc.landed IS NOT NULL AND nullif(b.data ->> 'unit_price', '') IS NOT NULL THEN round(rc.landed - (b.data ->> 'unit_price')::numeric, 4) END)) AS rw
    FROM public.register_records b LEFT JOIN public.warehouse_items i ON i.id::text = b.data ->> 'warehouse_item_id'
    LEFT JOIN LATERAL (SELECT sum(wl.qty) AS q, round(sum(wl.qty * coalesce(wl.landed_override, wl.landed_unit_cost)) FILTER (WHERE coalesce(wl.landed_override, wl.landed_unit_cost) IS NOT NULL)
                         / nullif(sum(wl.qty) FILTER (WHERE coalesce(wl.landed_override, wl.landed_unit_cost) IS NOT NULL), 0), 4) AS landed
                       FROM public.wh_movements mv JOIN public.wh_movement_lines wl ON wl.movement_id = mv.id AND wl.item_id::text = b.data ->> 'warehouse_item_id'
                       JOIN public.register_records r ON r.register_key = 'warehouse' AND r.entity_id = mv.entity_id AND r.is_current AND r.state <> 'voided'
                            AND r.data ->> 'procurement_order_id' = p_order
                       WHERE mv.kind = 'receipt' AND mv.status = 'posted' AND wl.qty > 0) rc ON true
    WHERE b.register_key = 'contract_boq' AND b.is_current AND b.data ->> 'procurement_record_id' = p_order AND coalesce(b.data ->> 'warehouse_item_id', '') <> '') q;
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', k.kind, 'amount', k.amount) ORDER BY k.kind), '[]'::jsonb), coalesce(sum(k.amount), 0), coalesce(sum(k.linked), 0) INTO costs, ctot, clinked FROM (
    SELECT c.kind, sum(c.amount) AS amount, sum(c.amount) FILTER (WHERE c.invoice_entity_id IS NOT NULL) AS linked
    FROM public.wh_shipment_costs c JOIN public.register_records r ON r.register_key = 'warehouse' AND r.entity_id = c.shipment_entity_id AND r.is_current AND r.data ->> 'procurement_order_id' = p_order
    GROUP BY c.kind) k;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', x.entity_id, 'invoice_no', x.data ->> 'invoice_no', 'amount', nullif(x.data ->> 'amount', '')::numeric,
           'linked_costs', (SELECT sum(c.amount) FROM public.wh_shipment_costs c WHERE c.invoice_entity_id = x.entity_id))) ORDER BY x.data ->> 'invoice_no'), '[]'::jsonb) INTO invs
    FROM public.register_records x WHERE x.register_key = 'invoices' AND x.is_current AND x.data ->> 'procurement_record_id' = p_order AND coalesce(x.data ->> 'invoice_state', '') <> 'Cancelled';
  RETURN jsonb_build_object('enabled', on_, 'currency', cfg ->> 'currency', 'order_id', p_order, 'boq', boq, 'costs_by_kind', costs, 'costs_total', ctot, 'costs_linked_to_invoice', clinked,
    'costs_not_linked', ctot - clinked, 'invoices', invs);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_landed_cfg()', 'wh_landed_state()', 'wh_landed_apply(uuid)', 'admin_save_wh_shipment_costs(uuid, jsonb, text)', 'admin_recompute_wh_landed(uuid, text)',
                           'admin_set_wh_landed_override(uuid, numeric, text)', 'admin_set_wh_item_weight(uuid, numeric, text)', 'wh_landed_view(uuid)', 'admin_set_wh_landed(jsonb, text, integer)', 'wh_item_cost(uuid)', 'wh_stock_valuation(uuid)', 'wh_landed_finance(text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_landed_cfg(), wh_landed_state(), admin_save_wh_shipment_costs(uuid, jsonb, text), admin_recompute_wh_landed(uuid, text), admin_set_wh_landed_override(uuid, numeric, text),
      admin_set_wh_item_weight(uuid, numeric, text), wh_landed_view(uuid), admin_set_wh_landed(jsonb, text, integer), wh_item_cost(uuid),
      wh_stock_valuation(uuid), wh_landed_finance(text, integer) TO pmis_app;
  END IF;
END $$;
