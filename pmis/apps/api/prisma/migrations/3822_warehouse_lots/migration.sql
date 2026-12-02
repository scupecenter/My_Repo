-- 3822: lots with expiry per lot and first-expiry-first (FEFO), an option in Settings > Warehouse, OFF by default.
--
-- WHAT THIS ADDS (all additive; with the option off nothing changes anywhere).
--   1. The setting warehouse.lots = {"enabled": false}, guarded by settings_guarded_keys like security.locks (0290): it changes only through admin_set_wh_lots.
--   2. wh_movement_lots: the lots of a movement line (lot number, optional expiry date, quantity). One line of a receipt (PL, OPEN) or a delivery note may carry
--      several lots; the lots add up to at most the line quantity, the rest stays unlotted. Project data: row level security (visible when its movement is), no
--      insert, update or delete policy, written only by wh_create_movement (definer).
--   3. wh_lots_enabled(): the setting as a boolean (missing or wrong type = off). Internal, no grant to the app role.
--   4. wh_lots_state() and admin_set_wh_lots(): the read door and the write door of the setting (System Admin, reason, If-Match, audit row wh_lots_update).
--   5. wh_create_movement: 0053 text plus the optional `lots` of a line. Refused with lots_off while the option is off. A delivery note may name lots only
--      from what a posted receipt brought, and not more than the lot holds (posted receipts minus deliveries, pending ones included).
--   6. expiry_radar_notify: 1367 text plus a branch: with the option on, lots with stock left are noticed like items (same steps, holders and dedupe).
--   The stock per lot and the first-expiry-first suggestion are read by the API from wh_movement_lots (no new function). wh_stock_levels is not changed: the item totals stay as before.
-- Mirror: db/sql/3822_warehouse_lots.sql (same number, byte-identical). Idempotent where it can be.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.lots', '{"enabled": false}'::jsonb, 'Lots with expiry per lot and first-expiry-first (3822), off by default. Changed only through admin_set_wh_lots.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_wh_lots ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_lots_update ON settings;
DROP TRIGGER IF EXISTS b_settings_wh_lots_delete ON settings;
CREATE TRIGGER b_settings_wh_lots BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.lots') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_lots_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.lots' OR NEW.key = 'warehouse.lots') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_wh_lots_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.lots') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE IF NOT EXISTS wh_movement_lots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id     uuid NOT NULL REFERENCES wh_movement_lines (id) ON DELETE CASCADE,
  movement_id uuid NOT NULL REFERENCES wh_movements (id) ON DELETE CASCADE,
  item_id     uuid NOT NULL REFERENCES warehouse_items (id) ON DELETE RESTRICT,
  lot_no      text NOT NULL CHECK (btrim(lot_no) <> '' AND char_length(lot_no) <= 60),
  expiry_date date,
  qty         numeric(14,3) NOT NULL CHECK (qty > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE wh_movement_lots IS '3822: the lots of a movement line (receipt or delivery note). Written only by wh_create_movement; read per lot by the stock screen and the expiry radar.';
CREATE UNIQUE INDEX IF NOT EXISTS wh_movement_lots_line_lot ON wh_movement_lots (line_id, lower(lot_no), (coalesce(expiry_date, 'infinity'::date)));
CREATE INDEX IF NOT EXISTS wh_movement_lots_item_idx ON wh_movement_lots (item_id, expiry_date);
CREATE INDEX IF NOT EXISTS wh_movement_lots_movement_idx ON wh_movement_lots (movement_id);
ALTER TABLE wh_movement_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_movement_lots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON wh_movement_lots;
CREATE POLICY rls_select ON wh_movement_lots FOR SELECT USING (EXISTS (SELECT 1 FROM wh_movements m WHERE m.id = movement_id));
DROP POLICY IF EXISTS rls_seed_write ON wh_movement_lots;
CREATE POLICY rls_seed_write ON wh_movement_lots FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION wh_lots_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'warehouse.lots';
  RETURN coalesce(jsonb_typeof(v) = 'object' AND jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION wh_lots_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.lots';
  RETURN jsonb_build_object(
    'enabled', public.wh_lots_enabled(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.lots'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_wh_lots(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the warehouse lots option.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether lots are on.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.lots', '{"enabled": false}'::jsonb, 'Lots with expiry per lot and first-expiry-first (3822), off by default. Changed only through admin_set_wh_lots.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.lots' FOR UPDATE;
  cur := public.wh_lots_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the option in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.lots';
  res := public.wh_lots_state();
  PERFORM public.log_audit_write('wh_lots_update', 'setting', 'warehouse.lots', jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION wh_create_movement(p_record_type text, p_site uuid, p_data jsonb, p_lines jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  lid uuid; lots jsonb; lot jsonb; lot_no_ text; lexp date; lq numeric; lsum numeric; lavail numeric; lkeys text[]; lots_on boolean := public.wh_lots_enabled();
  rid uuid; rec public.register_records%ROWTYPE; mid uuid; kind_ text; ln jsonb; i int := 0; it public.warehouse_items%ROWTYPE; q numeric; qa numeric; errs jsonb := '[]'::jsonb;
  sers text[]; sn text; st record; net numeric; ser_row public.warehouse_serials%ROWTYPE; dup uuid; docno text; seen uuid[] := ARRAY[]::uuid[]; iid uuid; seq text;
BEGIN
  kind_ := CASE WHEN p_record_type IN ('te_dn', 'cw_dn') THEN 'issue' WHEN p_record_type IN ('te_rn', 'cw_rn') THEN 'return' WHEN p_record_type IN ('pl', 'open') THEN 'receipt' WHEN p_record_type = 'adj' THEN 'adjustment' END;
  IF kind_ IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/record_type', 'not_in_list', 'Not a warehouse document type.')));
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lines', 'required', 'At least one line is required.')));
  END IF;
  -- the register checks who may create (grant, entry holder, region of the site) and the header fields
  rid := public.reg_save_record('warehouse', NULL, NULL, p_site, p_record_type, coalesce(p_data, '{}'::jsonb), NULL, NULL, false);
  SELECT * INTO rec FROM public.register_records WHERE id = rid;
  docno := btrim(coalesce(rec.data ->> 'doc_no', ''));
  IF docno <> '' THEN
    -- duplicate Doc No. only after authorization; the existing id is not returned (it may be outside the caller's regions)
    SELECT x.id INTO dup FROM public.register_records x WHERE x.register_key = 'warehouse' AND x.id <> rid AND x.state <> 'voided' AND lower(x.data ->> 'doc_no') = lower(docno) LIMIT 1;
    IF dup IS NOT NULL OR EXISTS (SELECT 1 FROM public.doc_number_issues x WHERE lower(x.number) = lower(docno)) THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Duplicate Doc No.: ' || docno));
    END IF;
  ELSE
    SELECT k.key INTO seq FROM public.doc_sequences k WHERE k.is_active AND k.record_type = p_record_type AND k.region_id IS NOT DISTINCT FROM rec.region_id;
    IF seq IS NOT NULL THEN
      docno := public.doc_next_number(seq, CASE WHEN rec.data ->> 'doc_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (rec.data ->> 'doc_date')::date END, 'wh_movement', rec.entity_id);
      UPDATE public.register_records SET data = data || jsonb_build_object('doc_no', docno) WHERE id = rid;
      PERFORM public.log_audit_write('doc_number_issue', 'register_record', rid::text, NULL, jsonb_build_object('doc_no', docno, 'sequence_key', seq), NULL, rec.site_id, rec.region_id);
    END IF;
  END IF;
  INSERT INTO public.wh_movements (entity_id, record_id, record_type, kind, site_id, region_id, is_global, created_by, sequence_key)
  VALUES (rec.entity_id, rid, p_record_type, kind_, rec.site_id, rec.region_id, rec.is_global, public.app_actor(), seq) RETURNING id INTO mid;

  -- lock the items in a fixed order: two documents cannot both take the last quantity
  PERFORM 1 FROM public.warehouse_items w WHERE w.id IN (SELECT (e ->> 'item_id')::uuid FROM jsonb_array_elements(p_lines) e WHERE e ->> 'item_id' ~* '^[0-9a-f-]{36}$') ORDER BY w.id FOR UPDATE;

  FOR ln IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    i := i + 1;
    IF coalesce(ln ->> 'item_id', '') !~* '^[0-9a-f-]{36}$' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/item_id', 'required', 'The item is required.'); CONTINUE; END IF;
    iid := (ln ->> 'item_id')::uuid;
    SELECT * INTO it FROM public.warehouse_items w WHERE w.id = iid AND w.is_active;
    IF NOT FOUND THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/item_id', 'unknown_item', 'Unknown or inactive item.'); CONTINUE; END IF;
    IF iid = ANY (seen) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/item_id', 'duplicate', 'The item appears twice: use one line per item.'); CONTINUE; END IF;
    seen := seen || iid;
    IF coalesce(ln ->> 'qty', '') !~ '^-?[0-9]+(\.[0-9]{1,3})?$' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty', 'invalid', 'A number.'); CONTINUE; END IF;
    q := (ln ->> 'qty')::numeric;
    IF (kind_ <> 'adjustment' AND q <= 0) OR q = 0 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty', 'not_positive', CASE WHEN kind_ = 'adjustment' THEN 'The quantity cannot be zero.' ELSE 'The quantity must be above zero (only an adjustment may be negative).' END); CONTINUE; END IF;
    IF lower(coalesce(it.unit, '')) IN ('pcs', 'set') AND q <> trunc(q) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty', 'whole_units', 'No fraction in whole units (pieces and sets).'); CONTINUE; END IF;
    qa := NULL;
    IF ln ? 'qty_approved' AND jsonb_typeof(ln -> 'qty_approved') <> 'null' THEN
      IF kind_ <> 'issue' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty_approved', 'not_applicable', 'Qty Approved belongs to a delivery note.'); CONTINUE; END IF;
      IF coalesce(ln ->> 'qty_approved', '') !~ '^[0-9]+(\.[0-9]{1,3})?$' OR (ln ->> 'qty_approved')::numeric < q THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty_approved', 'below_dispatched', 'Qty Approved is a number not below the dispatched quantity.'); CONTINUE; END IF;
      qa := (ln ->> 'qty_approved')::numeric;
    END IF;
    IF ln ? 'condition' AND jsonb_typeof(ln -> 'condition') <> 'null' AND (kind_ <> 'return' OR ln ->> 'condition' NOT IN ('Good', 'Faulty', 'Damaged')) THEN
      errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/condition', 'invalid', 'Condition (Good, Faulty, Damaged) belongs to a return note.'); CONTINUE;
    END IF;

    -- serials: PL, DN and RN rows of a serial-tracked item carry exactly one serial per unit (WH Serials, DQ19)
    sers := CASE WHEN ln ? 'serials' AND jsonb_typeof(ln -> 'serials') = 'array' THEN ARRAY(SELECT btrim(x) FROM jsonb_array_elements_text(ln -> 'serials') x) ELSE ARRAY[]::text[] END;
    IF cardinality(sers) <> (SELECT count(DISTINCT s) FROM unnest(sers) s) OR '' = ANY (sers) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'duplicate_serial', 'A serial appears twice or is empty.'); CONTINUE; END IF;
    IF NOT it.serialised AND cardinality(sers) > 0 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'not_serial_tracked', 'This item is not serial-tracked.'); CONTINUE; END IF;
    IF it.serialised AND kind_ = 'adjustment' AND cardinality(sers) > 0 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'not_applicable', 'An adjustment carries no serials.'); CONTINUE; END IF;
    IF it.serialised AND p_record_type <> 'open' AND kind_ <> 'adjustment' AND cardinality(sers) <> q THEN
      errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'serial_count', 'The serial count must equal the quantity (' || q || ').'); CONTINUE;
    END IF;
    IF it.serialised AND kind_ = 'adjustment' AND q < 0 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/qty', 'serial_adjustment', 'A serial-tracked item cannot be adjusted down: return or correct the serials.'); CONTINUE; END IF;
    FOREACH sn IN ARRAY sers LOOP
      SELECT * INTO ser_row FROM public.warehouse_serials w WHERE w.serial_no = sn;
      IF kind_ = 'receipt' THEN
        IF FOUND OR EXISTS (SELECT 1 FROM public.wh_movement_lines o JOIN public.wh_movements om ON om.id = o.movement_id WHERE om.status = 'pending' AND om.kind = 'receipt' AND sn = ANY (o.serials) AND om.id <> mid) THEN
          errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'duplicate_serial', 'Duplicate serial: ' || sn);
        END IF;
      ELSIF kind_ = 'issue' THEN
        IF NOT FOUND OR ser_row.item_id <> iid THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'unknown_serial', 'Unknown serial for this item: ' || sn);
        ELSIF ser_row.status IS DISTINCT FROM 'In Stock' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'serial_not_in_stock', 'Serial not in stock: ' || sn);
        ELSIF EXISTS (SELECT 1 FROM public.wh_movement_lines o JOIN public.wh_movements om ON om.id = o.movement_id WHERE om.status = 'pending' AND om.kind = 'issue' AND sn = ANY (o.serials) AND om.id <> mid) THEN
          errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'serial_reserved', 'Serial reserved by another pending delivery note: ' || sn);
        END IF;
      ELSIF kind_ = 'return' THEN
        IF NOT FOUND OR ser_row.item_id <> iid THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'unknown_serial', 'Unknown serial for this item: ' || sn);
        ELSIF ser_row.site_id IS DISTINCT FROM rec.site_id OR ser_row.status IS DISTINCT FROM 'Dispatched' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'rn_without_dn', 'Return without a delivery note to this site: ' || sn);
        ELSIF EXISTS (SELECT 1 FROM public.wh_movement_lines o JOIN public.wh_movements om ON om.id = o.movement_id WHERE om.status = 'pending' AND om.kind = 'return' AND sn = ANY (o.serials) AND om.id <> mid) THEN
          errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/serials', 'serial_reserved', 'Serial in another pending return note: ' || sn);
        END IF;
      END IF;
    END LOOP;

    -- stock rules: an issue (or a negative adjustment) cannot take more than is available; a return cannot exceed what the site holds
    IF kind_ = 'issue' OR (kind_ = 'adjustment' AND q < 0) THEN
      SELECT * INTO st FROM public.wh_stock_levels(iid, NULL);
      IF st.available < abs(q) THEN
        PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'Not enough stock of ' || it.name || ': ' || st.available || ' available (' || st.on_hand || ' on hand, ' || st.reserved || ' reserved).',
          'errors', public.reg_err_item('/lines/' || (i - 1) || '/qty', 'insufficient_stock', 'Available: ' || st.available)));
      END IF;
    ELSIF kind_ = 'return' THEN
      SELECT * INTO st FROM public.wh_stock_levels(iid, rec.site_id);
      net := coalesce(st.on_hand, 0) - coalesce(st.pending_return, 0);
      IF q > net THEN
        PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'The site holds ' || net || ' of ' || it.name || ' (delivered minus returned): it cannot return ' || q || '.',
          'errors', public.reg_err_item('/lines/' || (i - 1) || '/qty', 'insufficient_on_site', 'The site holds ' || net)));
      END IF;
    END IF;
    INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order)
    VALUES (mid, iid, q, qa, ln ->> 'condition', sers, i) RETURNING id INTO lid;

    -- 3822: optional lots of the line (receipt: lot and expiry as received; delivery note: which lots leave). Only while the setting warehouse.lots is on.
    lots := CASE WHEN ln ? 'lots' AND jsonb_typeof(ln -> 'lots') <> 'null' THEN ln -> 'lots' END;
    IF lots IS NOT NULL THEN
      IF NOT lots_on THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'lots_off', 'Lots are switched off in Settings > Warehouse.'); CONTINUE; END IF;
      IF kind_ NOT IN ('receipt', 'issue') THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'not_applicable', 'Lots belong to a packing list, an opening stock or a delivery note.'); CONTINUE; END IF;
      IF jsonb_typeof(lots) <> 'array' OR jsonb_array_length(lots) = 0 OR jsonb_array_length(lots) > 200 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'invalid', 'A list of 1 to 200 lots.'); CONTINUE; END IF;
      lsum := 0; lkeys := ARRAY[]::text[];
      FOR lot IN SELECT * FROM jsonb_array_elements(lots) LOOP
        lot_no_ := btrim(coalesce(lot ->> 'lot_no', ''));
        IF lot_no_ = '' OR char_length(lot_no_) > 60 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'lot_no_required', 'Each lot has a lot number of 1 to 60 characters.'); lsum := NULL; EXIT; END IF;
        IF coalesce(lot ->> 'qty', '') !~ '^[0-9]+(\.[0-9]{1,3})?$' OR (lot ->> 'qty')::numeric <= 0 THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'invalid', 'Each lot quantity is a number above zero.'); lsum := NULL; EXIT; END IF;
        lq := (lot ->> 'qty')::numeric;
        IF lot ? 'expiry_date' AND jsonb_typeof(lot -> 'expiry_date') <> 'null' THEN
          IF coalesce(lot ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'invalid', 'The expiry date is YYYY-MM-DD.'); lsum := NULL; EXIT; END IF;
          lexp := (lot ->> 'expiry_date')::date;
        ELSE lexp := NULL; END IF;
        IF lower(lot_no_) || '|' || coalesce(lexp::text, '') = ANY (lkeys) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'duplicate', 'A lot and expiry appears twice: join them.'); lsum := NULL; EXIT; END IF;
        lkeys := lkeys || (lower(lot_no_) || '|' || coalesce(lexp::text, ''));
        IF kind_ = 'issue' THEN
          SELECT coalesce(sum(CASE WHEN x.kind = 'receipt' AND x.status = 'posted' THEN x.qty WHEN x.kind = 'issue' THEN -x.qty ELSE 0 END), 0) INTO lavail
            FROM (SELECT lo.qty, m2.kind, m2.status FROM public.wh_movement_lots lo JOIN public.wh_movements m2 ON m2.id = lo.movement_id
                  WHERE lo.item_id = iid AND lower(lo.lot_no) = lower(lot_no_) AND lo.expiry_date IS NOT DISTINCT FROM lexp AND m2.status <> 'cancelled' AND m2.kind IN ('receipt', 'issue') AND m2.id <> mid) x;
          IF lavail < lq THEN
            PERFORM public.wf_err('insufficient_stock', jsonb_build_object('detail', 'Not enough of lot ' || lot_no_ || ' of ' || it.name || ': ' || lavail || ' available.',
              'errors', public.reg_err_item('/lines/' || (i - 1) || '/lots', 'insufficient_lot', 'Lot ' || lot_no_ || ' available: ' || lavail)));
          END IF;
        END IF;
        lsum := lsum + lq;
        INSERT INTO public.wh_movement_lots (line_id, movement_id, item_id, lot_no, expiry_date, qty) VALUES (lid, mid, iid, lot_no_, lexp, lq);
      END LOOP;
      IF lsum IS NOT NULL AND lsum > q THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/lots', 'lots_exceed_qty', 'The lots add up to ' || lsum || ', more than the line quantity ' || q || '.'); END IF;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN mid;
END $$;

-- 1497 (warehouse valuation, unit cost per receipt line) patches the line insert of wh_create_movement in place. This migration rewrites that function, so when
-- wh_line_cost() exists the same patch is applied again to the new text (idempotent; skipped on a database without 1497).
DO $$
DECLARE
  def text;
  old_ text := E'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order)\n    VALUES (mid, iid, q, qa, ln ->> \'condition\', sers, i) RETURNING id INTO lid;';
  new_ text := E'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order, unit_cost)\n    VALUES (mid, iid, q, qa, ln ->> \'condition\', sers, i, public.wh_line_cost(kind_, ln)) RETURNING id INTO lid;';
BEGIN
  IF to_regprocedure('public.wh_line_cost(text,jsonb)') IS NOT NULL THEN
    def := pg_get_functiondef('public.wh_create_movement(text,uuid,jsonb,jsonb)'::regprocedure);
    IF position('wh_line_cost' IN def) = 0 THEN
      IF position(old_ IN def) = 0 THEN RAISE EXCEPTION 'wh_create_movement() has no line insert to patch'; END IF;
      EXECUTE replace(def, old_, new_);
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION expiry_radar_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; reg record; rec record; lead integer; leads integer[]; tier integer; days_left integer;
  v_title text; v_rule text; v_rep integer; v_over integer; v_on boolean; n integer := 0; u record; cell uuid; lvl text; rows_n integer; wrec record; rg record;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE OR jsonb_typeof(cfg -> 'registers') <> 'object' THEN RETURN 0; END IF;
  -- 1450: an entry key is the register key, or `<register key>#<field>` for a second date field of the same register.
  FOR reg IN SELECT split_part(e.key, '#', 1) AS register_key, e.value AS v FROM jsonb_each(cfg -> 'registers') e LOOP
    IF jsonb_typeof(reg.v) <> 'object' OR jsonb_typeof(reg.v -> 'lead_days') <> 'array' OR coalesce(reg.v ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads
      FROM jsonb_array_elements_text(reg.v -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) = 0 THEN CONTINUE; END IF;
    -- 1450 (REN-1): per-source options of the entry. `enabled` (default true, so the entries that exist keep working), `recipients` (matrix, responsible or both; default matrix,
    -- the behaviour before 1450) and `repeat_days` (0 = off, the default: a record gets one notice per lead step; N = also a new notice every N days once inside the smallest lead).
    v_on := CASE WHEN jsonb_typeof(reg.v -> 'enabled') = 'boolean' THEN (reg.v ->> 'enabled')::boolean ELSE true END;
    IF v_on IS NOT TRUE THEN CONTINUE; END IF;
    v_rule := CASE WHEN reg.v ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN reg.v ->> 'recipients' ELSE 'matrix' END;
    v_rep := CASE WHEN reg.v ->> 'repeat_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'repeat_days')::integer ELSE 0 END;
    v_over := CASE WHEN reg.v ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (reg.v ->> 'overdue_days')::integer ELSE 0 END;
    -- 1367: warehouse items. The entry `warehouse` reads warehouse_items.expiry_date (central stock, no region); the holders are those of the Matrix row of the
    -- `warehouse` register in each region. Active items only. Same one-notice-per-step rule and the same title form as the register branch.
    IF reg.register_key = 'warehouse' THEN
      IF reg.v ->> 'field' IS DISTINCT FROM 'expiry_date' THEN CONTINUE; END IF;
      FOR wrec IN
        SELECT i.id, i.item_code, i.expiry_date AS dt FROM public.warehouse_items i
        WHERE i.is_active AND i.expiry_date BETWEEN d AND d + leads[array_length(leads, 1)]
      LOOP
        days_left := wrec.dt - d;
        tier := NULL;
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        v_title := 'Expiry in ' || tier::text || ' days or less: Warehouse item ' || wrec.item_code || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
        FOR rg IN SELECT x.id FROM public.regions x ORDER BY x.id LOOP
          FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
            cell := public.reg_cell_row('warehouse', rg.id, lvl);
            IF cell IS NULL THEN CONTINUE; END IF;
            FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rg.id, public.reg_module('warehouse'), 'entry') e LOOP
              INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
              SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                     days_left::text || ' day(s) left (expiry_date ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the item to check the stock or update the date.',
                     '/warehouse'
              WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
              GET DIAGNOSTICS rows_n = ROW_COUNT;
              n := n + rows_n;
            END LOOP;
          END LOOP;
        END LOOP;
      END LOOP;
      -- 3822: lots with stock left, when the setting warehouse.lots is on: one notice per lot, date and step, same dedupe and the same holders.
      IF public.wh_lots_enabled() THEN
        FOR wrec IN
          SELECT t.item_id AS id, i.item_code, t.lot_no, t.expiry_date AS dt FROM (
            SELECT lo.item_id, lo.lot_no, lo.expiry_date,
                   sum(CASE WHEN m.kind = 'receipt' AND m.status = 'posted' THEN lo.qty WHEN m.kind = 'issue' THEN -lo.qty ELSE 0 END) AS left_qty
              FROM public.wh_movement_lots lo JOIN public.wh_movements m ON m.id = lo.movement_id
             WHERE m.status <> 'cancelled' AND m.kind IN ('receipt', 'issue') AND lo.expiry_date BETWEEN d AND d + leads[array_length(leads, 1)]
             GROUP BY lo.item_id, lo.lot_no, lo.expiry_date) t JOIN public.warehouse_items i ON i.id = t.item_id
          WHERE i.is_active AND t.left_qty > 0
        LOOP
          days_left := wrec.dt - d;
          tier := NULL;
          FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
          IF tier IS NULL THEN CONTINUE; END IF;
          v_title := 'Expiry in ' || tier::text || ' days or less: Warehouse item ' || wrec.item_code || ' lot ' || wrec.lot_no || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
          FOR rg IN SELECT x.id FROM public.regions x ORDER BY x.id LOOP
            FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
              cell := public.reg_cell_row('warehouse', rg.id, lvl);
              IF cell IS NULL THEN CONTINUE; END IF;
              FOR u IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, rg.id, public.reg_module('warehouse'), 'entry') e LOOP
                INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
                SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                       days_left::text || ' day(s) left for lot ' || wrec.lot_no || ' (expiry ' || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the stock to check it.',
                       '/warehouse'
                WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
                GET DIAGNOSTICS rows_n = ROW_COUNT;
                n := n + rows_n;
              END LOOP;
            END LOOP;
          END LOOP;
        END LOOP;
      END IF;
      CONTINUE;
    END IF;
    FOR rec IN
      SELECT r.id, r.register_key, r.region_id, (r.data ->> (reg.v ->> 'field'))::date AS dt, public.reg_label(r.id) AS label, r.created_by
      FROM public.register_records r
      WHERE r.register_key = reg.register_key AND r.is_current AND r.state = 'approved'
        AND (r.data ->> (reg.v ->> 'field')) ~ '^\d{4}-\d{2}-\d{2}$'
        AND (r.data ->> (reg.v ->> 'field'))::date BETWEEN d - v_over AND d + leads[array_length(leads, 1)]
    LOOP
      days_left := rec.dt - d;
      tier := NULL;
      IF days_left >= 0 THEN
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        v_title := 'Expiry in ' || tier::text || ' days or less: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
        IF v_rep > 0 AND days_left <= leads[1] THEN v_title := v_title || ' [reminder ' || (days_left / v_rep)::text || ']'; END IF;
      ELSE
        -- the optional overdue step: one notice per record and date, up to overdue_days after the date
        v_title := 'Expired: ' || rec.label || ' (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
      END IF;
      FOR u IN SELECT x.user_id FROM public.reminder_recipients_checked(rec.register_key, rec.region_id, rec.created_by, v_rule) x LOOP
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
               CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left (' ELSE (-days_left)::text || ' day(s) ago (' END || (reg.v ->> 'field') || ' ' || to_char(rec.dt, 'YYYY-MM-DD') || '). Open the record to renew or update it.',
               '/registers/' || rec.register_key || '/records/' || rec.id::text
        WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
        GET DIAGNOSTICS rows_n = ROW_COUNT;
        n := n + rows_n;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;


DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_lots_enabled()', 'wh_lots_state()', 'admin_set_wh_lots(boolean,text,integer)', 'wh_create_movement(text,uuid,jsonb,jsonb)', 'expiry_radar_notify(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['wh_lots_enabled()', 'wh_lots_state()', 'admin_set_wh_lots(boolean,text,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE wh_movement_lots OWNER TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- the settings door only (read and write of the option); wh_lots_enabled stays internal. wh_create_movement keeps the grant it has.
    GRANT EXECUTE ON FUNCTION wh_lots_state(), admin_set_wh_lots(boolean, text, integer) TO pmis_app;
    GRANT SELECT ON wh_movement_lots TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON wh_movement_lots FROM pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The data reset plan (redefined from its latest definition, 0171): wh_movement_lots empties with the warehouse part, like wh_movements
-- and wh_movement_lines (Settings reset refuses a table without a decision). The reset role reads every table.
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS data_reset_plan();
CREATE FUNCTION data_reset_plan() RETURNS TABLE (tbl text, action text, part text, parts_expr text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t, 'keep', NULL::text, '''{}''::text[]' FROM unnest(ARRAY[
    -- identity and access (the optional identity tables are below)
    'local_credentials', 'user_totp', 'user_recovery_codes', 'auth_pending', 'user_sessions', 'email_change_requests', 'phone_change_requests',
    'user_invitations', 'roles', 'role_default_regions', 'role_default_modules', 'role_aliases', 'permission_profiles', 'permission_grants', 'field_permissions',
    'departments', 'pmis_context_keys',
    'staff_registry_visibility_state', 'staff_registry_visibility_fields', 'staff_registry_visibility_entries',
    'user_mfa_exemptions', 'me_admin_requests',
    -- configuration
    'workflow_definitions', 'workflow_streams', 'workflow_views', 'workflow_view_members', 'stage_definitions', 'task_definitions', 'task_predecessors',
    'phase_gate_rules', 'scenario_task_rules', 'scenario_rule_state', 'sla_rules', 'sla_rule_sets', 'sla_rule_set_items', 'sla_master_columns',
    'work_calendars', 'holidays', 'dlp_versions', 'weight_sets', 'weight_activities', 'weight_items', 'list_catalogues', 'list_values', 'field_definitions',
    'field_list_values', 'field_set_versions', 'document_types', 'document_type_versions', 'document_type_drafts', 'document_type_placements',
    'document_blank_forms', 'library_form_templates', 'template_definitions', 'template_versions', 'template_parts', 'template_task_fields', 'template_task_rules',
    'matrix_cells', 'matrix_cell_assignees', 'matrix_state', 'settings', 'nav_item_catalogue', 'master_columns', 'master_header_aliases', 'regions', 'region_aliases',
    'register_definitions', 'register_fields', 'register_sections', 'register_task_sources', 'register_column_locks', 'task_field_sources',
    'permit_types', 'snag_types', 'snag_severities', 'doc_sequences', 'doc_sequence_counters', 'doc_number_issues', 'warehouse_items',
    'warehouse_item_need_rules', 'warehouse_region_vendors', 'as_built_items', 'as_built_type_sources', 'contractor_rules', 'external_party_type_map',
    'team_specializations', 'team_scope_match', 'team_scope_match_groups', 'team_scope_match_meta', 'team_scope_match_scopes',
    -- master data of companies and their contracts and teams
    'external_parties', 'external_party_contracts', 'external_teams', 'external_team_specializations', 'contractor_alerts_sent',
    'task_sla_choices',
    'issue_task_map',
    -- between users, and personal preferences
    'messages', 'message_threads', 'message_participants', 'announcements', 'announcement_targets', 'announcement_recipients',
    'announcement_responses', 'saved_views', 'saved_view_versions', 'saved_view_targets', 'saved_view_region_targets', 'document_grid_views',
    -- the reset itself (0146): the transaction marker (empty outside a running reset)
    'data_reset_marker'
  ]) t
  UNION ALL
  SELECT t, 'log', NULL::text, '''{}''::text[]' FROM unnest(ARRAY[
    'audit_log', 'audit_log_chain', 'audit_field_changes', 'security_log', 'security_log_chain', 'log_chain_heads', 'log_integrity_runs', 'system_log',
    'security_alerts', 'security_alert_state', 'job_runs', 'deployments', 'mail_outbox', 'status_transitions', 'status_updates',
    'data_reset_requests', 'data_reset_request_files'
  ]) t
  UNION ALL
  -- optional identity parts: KEEP unless chosen; users are deactivated (never deleted), the others deleted
  SELECT * FROM (VALUES
    ('users', 'optional', 'users',
     'CASE WHEN public.data_reset_user_kept(t.id) OR t.id IN (SELECT k.id FROM pg_temp.reset_keep_users k) THEN ''{}''::text[] ELSE ARRAY[''users''] END'),
    ('user_role_assignments',         'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_regions',  'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_modules',  'optional', 'roles', 'ARRAY[''roles'']'),
    ('user_role_assignment_profiles', 'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegations',                   'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegation_grants',             'optional', 'roles', 'ARRAY[''roles'']'),
    ('delegation_regions',            'optional', 'roles', 'ARRAY[''roles'']'),
    ('groups',                        'optional', 'roles', 'CASE WHEN public.data_reset_group_kept(t.id) THEN ''{}''::text[] ELSE ARRAY[''roles''] END'),
    ('group_members',                 'optional', 'roles',
     'CASE WHEN EXISTS (SELECT 1 FROM public.groups g WHERE g.id = t.group_id AND g.is_system_admins) THEN ''{}''::text[] ELSE ARRAY[''roles''] END'),
    ('staff_registry',                'optional', 'staff', 'ARRAY[''staff'']'),
    ('absences',                      'optional', 'staff', 'ARRAY[''staff'']')
  ) o(tbl, action, part, parts_expr)
  UNION ALL
  -- MIXED: rows of several parts, or kept master data (the Contractors register, the vehicles)
  SELECT * FROM (VALUES
    ('register_records',          'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.id)'),
    ('register_steps',            'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_level_actors',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_level_voters',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('register_record_locks',     'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('team_scope_checks',         'mixed', '*', '(SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.record_id)'),
    ('document_slots',            'mixed', '*', '(SELECT s.parts FROM pg_temp.reset_slot s WHERE s.id = t.id)'),
    ('document_files',            'mixed', '*', '(SELECT s.parts FROM pg_temp.reset_slot s WHERE s.id = t.slot_id)'),
    ('document_record_snapshots', 'mixed', '*',
     'CASE WHEN EXISTS (SELECT 1 FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id AND e.kept) THEN ''{}''::text[]'
     ' ELSE coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id), ''{}''::text[]) || ARRAY[''documents''] END'),
    ('comments',                  'mixed', '*', '(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.id)'),
    ('comment_mentions',          'mixed', '*', '(SELECT c.parts FROM pg_temp.reset_comment c WHERE c.id = t.comment_id)'),
    ('levels_conversions',        'mixed', '*',
     'CASE WHEN t.entity_type = ''register_record'' THEN coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.entity_id),'
     ' (SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id), ARRAY[''sites'']) ELSE ARRAY[''sites''] END'),
    ('import_batches',            'mixed', '*', '(SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.id)'),
    ('import_batch_rows',         'mixed', '*', '(SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.batch_id)'),
    ('user_drafts',               'mixed', '*',
     'CASE WHEN t.draft_key LIKE ''task.%'' THEN ARRAY[''sites''] WHEN t.draft_key LIKE ''record.%'' THEN'
     ' CASE WHEN t.draft_key = ''record.contractors.new'' OR substr(t.draft_key, length(split_part(t.draft_key, ''.'', 1) || split_part(t.draft_key, ''.'', 2)) + 3)'
     ' IN (SELECT e.entity_id::text FROM pg_temp.reset_ent e WHERE e.kept UNION ALL SELECT r.id::text FROM pg_temp.reset_rec r WHERE r.parts = ''{}'')'
     ' THEN ''{}''::text[] ELSE ARRAY[coalesce(public.data_reset_register_part(split_part(t.draft_key, ''.'', 2)), ''sites'')] END ELSE ''{}''::text[] END'),
    ('stored_object_meta',        'mixed', '*', 'coalesce((SELECT f.parts FROM pg_temp.reset_files f WHERE f.storage_key = t.storage_key), ''{}''::text[])')
  ) m(tbl, action, part, parts_expr)
  UNION ALL
  -- DELETE: every row of the table belongs to the parts named (a few tables to several)
  SELECT * FROM (VALUES
    ('sites', 'delete', 'sites', 'ARRAY[''sites'']'), ('clusters', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('task_instances', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_cover_decisions', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('workflow_steps', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_level_actors', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('task_level_voters', 'delete', 'sites', 'ARRAY[''sites'']'), ('task_delay_periods', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('admin_overrides', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_gate_state', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('site_gate_events', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_snapshots', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('site_workflow_migrations', 'delete', 'sites', 'ARRAY[''sites'']'), ('site_drafts', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('baseline_versions', 'delete', 'sites', 'ARRAY[''sites'']'), ('baseline_entries', 'delete', 'sites', 'ARRAY[''sites'']'),
    ('watches', 'delete', '*', 'ARRAY[''notifications'', ''sites''] || CASE WHEN t.register_key IS NULL THEN ''{}''::text[]'
                               ' ELSE ARRAY[coalesce(public.data_reset_register_part(t.register_key), ''sites'')] END'),
    ('change_requests', 'delete', 'change_control', 'ARRAY[''change_control'']'), ('site_scope_exceptions', 'delete', 'change_control', 'ARRAY[''change_control'']'),
    ('rf_design_records', 'delete', 'rf_design', 'ARRAY[''rf_design'']'), ('acquisition_candidates', 'delete', 'acquisition', 'ARRAY[''acquisition'']'),
    ('procurement_records', 'delete', 'procurement', 'ARRAY[''procurement'']'), ('assignment_readiness', 'delete', 'procurement', 'ARRAY[''procurement'']'),
    ('gecol_records', 'delete', 'gecol', 'ARRAY[''gecol'']'),
    ('hlc_records', 'delete', 'hlc', 'ARRAY[''hlc'']'), ('hlc_legacy_migrations', 'delete', 'hlc', 'ARRAY[''hlc'']'),
    ('hlc_pr_links', 'delete', '*', 'coalesce((SELECT r.parts FROM pg_temp.reset_rec r WHERE r.id = t.hlc_record_id), ARRAY[''hlc'']) || ARRAY[''procurement'']'),
    ('permit_records', 'delete', 'permits', 'ARRAY[''permits'']'),
    ('quality_inspections', 'delete', 'quality', 'ARRAY[''quality'']'), ('snags', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('snag_photos', 'delete', 'quality', 'ARRAY[''quality'']'), ('snag_level_voters', 'delete', 'quality', 'ARRAY[''quality'']'),
    ('issues', 'delete', 'issues', 'ARRAY[''issues'']'), ('risks', 'delete', 'risks', 'ARRAY[''risks'']'),
    ('readiness_handover', 'delete', 'readiness', 'ARRAY[''readiness'']'), ('as_built_records', 'delete', 'as_built', 'ARRAY[''as_built'']'),
    ('meetings', 'delete', 'meetings', 'ARRAY[''meetings'']'), ('meeting_actions', 'delete', 'meetings', 'ARRAY[''meetings'']'),
    ('warehouse_serials', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('warehouse_site_qty', 'delete', 'warehouse', 'ARRAY[''warehouse'']'),
    ('wh_movements', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_movement_lines', 'delete', 'warehouse', 'ARRAY[''warehouse'']'), ('wh_movement_lots', 'delete', 'warehouse', 'ARRAY[''warehouse'']'),
    ('vehicle_reservations', 'delete', 'car_dispatcher', 'ARRAY[''car_dispatcher'']'),
    ('document_site_overrides', 'delete', 'documents', 'ARRAY[''documents'']'), ('document_task_snapshots', 'delete', 'documents', 'ARRAY[''documents'']'),
    ('library_generated_docs', 'delete', 'documents', 'ARRAY[''documents'']'),
    ('document_export_jobs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('import_batch_jobs', 'delete', 'imports', 'coalesce((SELECT b.parts FROM pg_temp.reset_batch b WHERE b.id = t.batch_id), ''{}''::text[]) || ARRAY[''imports'']'),
    ('import_uploads', 'delete', 'imports', 'ARRAY[''imports'']'), ('master_reconciliation_runs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('master_reconciliation_rows', 'delete', 'imports', 'ARRAY[''imports'']'), ('master_reconciliation_diffs', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('mi_apply_jobs', 'delete', 'imports', 'ARRAY[''imports'']'), ('hrf_stage_marks', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('hgd_marks', 'delete', 'imports', 'ARRAY[''imports'']'),
    ('notifications', 'delete', 'notifications', 'ARRAY[''notifications'']'),
    ('daily_plans', 'delete', 'daily_plan', 'ARRAY[''daily_plan'']'), ('daily_plan_rows', 'delete', 'daily_plan', 'ARRAY[''daily_plan'']'),
    ('progress_snapshots', 'delete', 'kpi', 'ARRAY[''kpi'']'), ('dash_snapshot_runs', 'delete', 'kpi', 'ARRAY[''kpi'']'),
    ('ps_manual_values', 'delete', 'kpi', 'ARRAY[''kpi'']'), ('ps_manual_plans', 'delete', 'kpi', 'ARRAY[''kpi'']')
  ) d(tbl, action, part, parts_expr)
$$;


DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION data_reset_plan() OWNER TO pmis_reset_owner';
  EXECUTE 'REVOKE ALL ON FUNCTION data_reset_plan() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION data_reset_plan() TO pmis_reset_owner, pmis_definer';
END $$;

-- the reset role reads every table and takes the share lock of a KEEP table (UPDATE)
GRANT SELECT, UPDATE ON public.wh_movement_lots TO pmis_reset_owner;
