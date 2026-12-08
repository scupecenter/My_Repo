-- 3520_warehouse_cycle_counts (WH-CNT): count sheets for the central stock, with an optional freeze, and a variance that becomes a DRAFT adjustment.
-- Mirror: db/sql/3520_warehouse_cycle_counts.sql (kept byte-identical).
-- Builds on 3490 (locations, a count can be scoped to a store location) and on the adjustment document of 0026 (record type adj, signed quantities, the register approval).
--   1. warehouse_count_sheets(doc_no, site_id null, location_id null, status open|closed|cancelled, freeze, note, adjustment_movement_id, ...) and
--      warehouse_count_lines(sheet, item, location, snapshot_qty, counted_qty, reason_code, note, counted_by, counted_at). RLS enabled and forced, read by region
--      (a sheet without a store is global, like wh_movements). Written only by definer functions; the app role has SELECT only.
--   2. setting warehouse.counts.enabled {"enabled", "freeze", "require_reason", "version"}, default OFF: System Admin, reason, If-Match, audit.
--      freeze: while a sheet is open, no document line (issue, return, receipt, adjustment) can be created for its items.
--      require_reason: a variance line needs a reason code (damaged, lost, found, miscount, other) before the sheet closes.
--   3. warehouse_count_open / enter / add_item / close / cancel: the existing warehouse edit right (reg_require_grant warehouse, edit), reason, audit. No new permission key.
--      Closing creates ONE draft adjustment through wh_create_movement (variance = counted minus the posted central quantity at close), so the existing approval
--      of the warehouse register decides the stock change; the sheet keeps the movement id and the record id.
--   4. warehouse_counts_list, warehouse_count_get: reads.
-- Additive. Data reset: KEEP (they are history of the stock).
SELECT set_config('app.region_ids', '*', true);

CREATE SEQUENCE IF NOT EXISTS warehouse_count_seq;

CREATE TABLE warehouse_count_sheets (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_no                 text        NOT NULL UNIQUE,
  site_id                uuid,
  region_id              integer,
  is_global              boolean     NOT NULL DEFAULT true,
  location_id            uuid        REFERENCES warehouse_locations (id) ON DELETE RESTRICT,
  status                 text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  freeze                 boolean     NOT NULL DEFAULT false,
  note                   text        CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 1000),
  adjustment_movement_id uuid        REFERENCES wh_movements (id) ON DELETE RESTRICT,
  adjustment_record_id   uuid,
  close_reason           text,
  created_by             uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  closed_at              timestamptz,
  version                integer     NOT NULL DEFAULT 1,
  CONSTRAINT warehouse_count_sheets_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE RESTRICT,
  CONSTRAINT warehouse_count_sheets_global_xor_site CHECK ((is_global AND site_id IS NULL AND region_id IS NULL) OR (NOT is_global AND site_id IS NOT NULL AND region_id IS NOT NULL))
);
COMMENT ON TABLE warehouse_count_sheets IS '3520: one cycle count of the central stock; written only by the warehouse_count_* definer functions.';
CREATE INDEX warehouse_count_sheets_status_idx ON warehouse_count_sheets (status, created_at DESC);

CREATE TABLE warehouse_count_lines (
  id           uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id     uuid          NOT NULL REFERENCES warehouse_count_sheets (id) ON DELETE CASCADE,
  item_id      uuid          NOT NULL REFERENCES warehouse_items (id) ON DELETE RESTRICT,
  location_id  uuid          REFERENCES warehouse_locations (id) ON DELETE SET NULL,
  snapshot_qty numeric(14,3) NOT NULL,
  counted_qty  numeric(14,3) CHECK (counted_qty IS NULL OR counted_qty >= 0),
  book_qty     numeric(14,3),
  reason_code  text          CHECK (reason_code IS NULL OR reason_code IN ('damaged', 'lost', 'found', 'miscount', 'other')),
  note         text          CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  counted_by   uuid,
  counted_at   timestamptz,
  UNIQUE (sheet_id, item_id)
);
CREATE INDEX warehouse_count_lines_item_idx ON warehouse_count_lines (item_id);

ALTER TABLE warehouse_count_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_count_sheets FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_count_sheets FOR SELECT USING (app_region_read(is_global, region_id));
CREATE POLICY rls_seed_write ON warehouse_count_sheets FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE warehouse_count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_count_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON warehouse_count_lines FOR SELECT USING (EXISTS (SELECT 1 FROM warehouse_count_sheets s WHERE s.id = sheet_id));
CREATE POLICY rls_seed_write ON warehouse_count_lines FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 2. the setting
CREATE OR REPLACE FUNCTION wh_counts_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'), false),
    'freeze', coalesce((SELECT (s.value ->> 'freeze')::boolean FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'), false),
    'require_reason', coalesce((SELECT (s.value ->> 'require_reason')::boolean FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'), false),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'warehouse.counts.enabled'))
$$;

CREATE OR REPLACE FUNCTION admin_save_wh_counts_setting(p_enabled boolean, p_freeze boolean, p_require_reason boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'warehouse counts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.counts.enabled' FOR UPDATE;
  before := public.wh_counts_cfg();
  v := (before ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  after := jsonb_build_object('enabled', coalesce(p_enabled, (before ->> 'enabled')::boolean), 'freeze', coalesce(p_freeze, (before ->> 'freeze')::boolean),
                              'require_reason', coalesce(p_require_reason, (before ->> 'require_reason')::boolean));
  IF after = jsonb_build_object('enabled', before -> 'enabled', 'freeze', before -> 'freeze', 'require_reason', before -> 'require_reason') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.counts.enabled', after || jsonb_build_object('version', v + 1), 'Cycle counting of the central stock (migration 3520). Off by default.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('warehouse_counts_setting_update', 'setting', 'warehouse.counts.enabled',
    jsonb_build_object('enabled', before -> 'enabled', 'freeze', before -> 'freeze', 'require_reason', before -> 'require_reason'), after, btrim(p_reason));
  RETURN public.wh_counts_cfg();
END $$;

CREATE OR REPLACE FUNCTION wh_counts_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.wh_counts_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Cycle counting is switched off in Settings.'));
  END IF;
END $$;

-- 3. the freeze: no document line for an item on an open frozen sheet
CREATE OR REPLACE FUNCTION wh_count_freeze_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh text;
BEGIN
  SELECT s.doc_no INTO sh FROM public.warehouse_count_lines l JOIN public.warehouse_count_sheets s ON s.id = l.sheet_id
   WHERE l.item_id = NEW.item_id AND s.status = 'open' AND s.freeze LIMIT 1;
  IF sh IS NOT NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The item is being counted (' || sh || '): stock documents for it wait until the count is closed or cancelled.',
      'errors', public.reg_err_item('/lines', 'item_frozen', 'Frozen by count ' || sh)));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER z_wh_count_freeze BEFORE INSERT ON wh_movement_lines FOR EACH ROW EXECUTE FUNCTION wh_count_freeze_guard();

-- 4. writers
CREATE OR REPLACE FUNCTION warehouse_count_open(p_site uuid, p_location uuid, p_items uuid[], p_all boolean, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.wh_counts_cfg(); s_region integer; loc public.warehouse_locations%ROWTYPE; sid uuid; n int; docno text;
BEGIN
  PERFORM public.wh_counts_require_on();
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_site IS NOT NULL THEN
    SELECT region_id INTO s_region FROM public.sites WHERE id = p_site;
    IF NOT FOUND OR NOT public.app_region_check(s_region) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The store does not exist or is not visible to you.')); END IF;
  END IF;
  IF p_location IS NOT NULL THEN
    SELECT * INTO loc FROM public.warehouse_locations WHERE id = p_location;
    IF NOT FOUND OR p_site IS NULL OR loc.site_id <> p_site THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The location is not in this store.')); END IF;
  END IF;
  docno := 'CC-' || lpad(nextval('public.warehouse_count_seq')::text, 5, '0');
  INSERT INTO public.warehouse_count_sheets (doc_no, site_id, region_id, is_global, location_id, freeze, note, created_by)
  VALUES (docno, p_site, s_region, p_site IS NULL, p_location, (cfg ->> 'freeze')::boolean, nullif(btrim(coalesce(p_note, '')), ''), public.app_actor()) RETURNING id INTO sid;
  -- the items: placed in the store (inside the location, with its inner locations), the ones named, or every item with stock
  INSERT INTO public.warehouse_count_lines (sheet_id, item_id, location_id, snapshot_qty)
  SELECT sid, i.id, b.location_id, coalesce(st.on_hand, 0)
  FROM public.warehouse_items i
  LEFT JOIN public.warehouse_item_bins b ON b.item_id = i.id AND b.site_id = p_site
  LEFT JOIN LATERAL (SELECT * FROM public.wh_stock_levels(i.id, NULL)) st ON true
  WHERE i.is_active AND (
    (p_site IS NOT NULL AND b.item_id IS NOT NULL AND (p_location IS NULL OR b.location_id IN (SELECT l.id FROM public.warehouse_locations l WHERE l.id = p_location OR l.path LIKE loc.path || '/%' AND l.site_id = p_site)))
    OR (p_items IS NOT NULL AND i.id = ANY (p_items))
    OR (coalesce(p_all, false) AND coalesce(st.on_hand, 0) <> 0))
  ON CONFLICT (sheet_id, item_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/items', 'required', 'No item matches: name items, choose a store or location with placed items, or count all items with stock.')))); END IF;
  PERFORM public.log_audit_write('warehouse_count_open', 'warehouse_count', sid::text, NULL, jsonb_build_object('doc_no', docno, 'items', n, 'freeze', (cfg ->> 'freeze')::boolean), btrim(p_reason), p_site, s_region);
  RETURN public.warehouse_count_get(sid);
END $$;

CREATE OR REPLACE FUNCTION warehouse_count_add_item(p_sheet uuid, p_item uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh public.warehouse_count_sheets%ROWTYPE; oh numeric;
BEGIN
  PERFORM public.wh_counts_require_on();
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sh FROM public.warehouse_count_sheets WHERE id = p_sheet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The count does not exist or is not visible to you.')); END IF;
  IF sh.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The count is not open.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items WHERE id = p_item AND is_active) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown or inactive item.')); END IF;
  SELECT st.on_hand INTO oh FROM public.wh_stock_levels(p_item, NULL) st;
  INSERT INTO public.warehouse_count_lines (sheet_id, item_id, location_id, snapshot_qty)
  VALUES (p_sheet, p_item, (SELECT b.location_id FROM public.warehouse_item_bins b WHERE b.item_id = p_item AND b.site_id = sh.site_id), coalesce(oh, 0))
  ON CONFLICT (sheet_id, item_id) DO NOTHING;
  IF NOT FOUND THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The item is already on the sheet.')); END IF;
  PERFORM public.log_audit_write('warehouse_count_add_item', 'warehouse_count', p_sheet::text, NULL, jsonb_build_object('item_id', p_item), btrim(p_reason), sh.site_id, sh.region_id);
  RETURN public.warehouse_count_get(p_sheet);
END $$;

-- lines: [{item_id, counted_qty (null clears), reason_code, note}]
CREATE OR REPLACE FUNCTION warehouse_count_enter(p_sheet uuid, p_lines jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh public.warehouse_count_sheets%ROWTYPE; ln jsonb; i int := 0; iid uuid; q numeric; it public.warehouse_items%ROWTYPE; errs jsonb := '[]'::jsonb; rc text; changed int := 0;
BEGIN
  PERFORM public.wh_counts_require_on();
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sh FROM public.warehouse_count_sheets WHERE id = p_sheet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The count does not exist or is not visible to you.')); END IF;
  IF p_version IS NOT NULL AND p_version <> sh.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF sh.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The count is not open.')); END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lines', 'required', 'At least one line is required.'))));
  END IF;
  FOR ln IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    i := i + 1;
    IF coalesce(ln ->> 'item_id', '') !~* '^[0-9a-f-]{36}$' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/item_id', 'required', 'The item is required.'); CONTINUE; END IF;
    iid := (ln ->> 'item_id')::uuid;
    SELECT * INTO it FROM public.warehouse_items WHERE id = iid;
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_count_lines WHERE sheet_id = p_sheet AND item_id = iid) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/item_id', 'not_on_sheet', 'The item is not on this sheet.'); CONTINUE; END IF;
    q := NULL;
    IF ln ? 'counted_qty' AND jsonb_typeof(ln -> 'counted_qty') <> 'null' THEN
      IF coalesce(ln ->> 'counted_qty', '') !~ '^[0-9]+(\.[0-9]{1,3})?$' THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/counted_qty', 'invalid', 'A number, zero or more.'); CONTINUE; END IF;
      q := (ln ->> 'counted_qty')::numeric;
      IF lower(coalesce(it.unit, '')) IN ('pcs', 'set') AND q <> trunc(q) THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/counted_qty', 'whole_units', 'No fraction in whole units (pieces and sets).'); CONTINUE; END IF;
    END IF;
    rc := nullif(btrim(coalesce(ln ->> 'reason_code', '')), '');
    IF rc IS NOT NULL AND rc NOT IN ('damaged', 'lost', 'found', 'miscount', 'other') THEN errs := errs || public.reg_err_item('/lines/' || (i - 1) || '/reason_code', 'not_in_list', 'damaged, lost, found, miscount or other.'); CONTINUE; END IF;
    UPDATE public.warehouse_count_lines SET counted_qty = q, reason_code = rc, note = nullif(btrim(coalesce(ln ->> 'note', '')), ''),
      counted_by = CASE WHEN q IS NULL THEN NULL ELSE public.app_actor() END, counted_at = CASE WHEN q IS NULL THEN NULL ELSE now() END
     WHERE sheet_id = p_sheet AND item_id = iid;
    changed := changed + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.warehouse_count_sheets SET version = version + 1 WHERE id = p_sheet;
  PERFORM public.log_audit_write('warehouse_count_enter', 'warehouse_count', p_sheet::text, NULL, jsonb_build_object('lines', changed), btrim(p_reason), sh.site_id, sh.region_id);
  RETURN public.warehouse_count_get(p_sheet);
END $$;

CREATE OR REPLACE FUNCTION warehouse_count_close(p_sheet uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh public.warehouse_count_sheets%ROWTYPE; cfg jsonb := public.wh_counts_cfg(); ln record; vlines jsonb := '[]'::jsonb; mid uuid; rid uuid; n_counted int := 0; n_var int := 0; oh numeric; errs jsonb := '[]'::jsonb; k int := 0;
BEGIN
  PERFORM public.wh_counts_require_on();
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sh FROM public.warehouse_count_sheets WHERE id = p_sheet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The count does not exist or is not visible to you.')); END IF;
  IF p_version IS NOT NULL AND p_version <> sh.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF sh.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The count is not open.')); END IF;
  FOR ln IN SELECT l.*, it.item_code FROM public.warehouse_count_lines l JOIN public.warehouse_items it ON it.id = l.item_id WHERE l.sheet_id = p_sheet AND l.counted_qty IS NOT NULL ORDER BY it.item_code LOOP
    n_counted := n_counted + 1;
    SELECT st.on_hand INTO oh FROM public.wh_stock_levels(ln.item_id, NULL) st;
    oh := coalesce(oh, 0);
    UPDATE public.warehouse_count_lines SET book_qty = oh WHERE id = ln.id;
    IF ln.counted_qty <> oh THEN
      n_var := n_var + 1;
      IF coalesce((cfg ->> 'require_reason')::boolean, false) AND ln.reason_code IS NULL THEN
        errs := errs || public.reg_err_item('/lines/' || k || '/reason_code', 'required', 'A reason code is required for ' || ln.item_code || '.');
      END IF;
      vlines := vlines || jsonb_build_array(jsonb_build_object('item_id', ln.item_id, 'qty', ln.counted_qty - oh));
    END IF;
    k := k + 1;
  END LOOP;
  IF n_counted = 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lines', 'required', 'Enter at least one counted quantity.')))); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  -- the sheet closes first, so its own freeze does not stop the adjustment
  UPDATE public.warehouse_count_sheets SET status = 'closed', closed_at = now(), close_reason = btrim(p_reason), version = version + 1 WHERE id = p_sheet;
  IF jsonb_array_length(vlines) > 0 THEN
    mid := public.wh_create_movement('adj', NULL, jsonb_build_object('doc_date', current_date, 'reason', 'Cycle count ' || sh.doc_no, 'remark', 'Variance of count ' || sh.doc_no), vlines);
    SELECT record_id INTO rid FROM public.wh_movements WHERE id = mid;
    UPDATE public.warehouse_count_sheets SET adjustment_movement_id = mid, adjustment_record_id = rid WHERE id = p_sheet;
  END IF;
  PERFORM public.log_audit_write('warehouse_count_close', 'warehouse_count', p_sheet::text, jsonb_build_object('status', 'open'),
    jsonb_build_object('status', 'closed', 'counted', n_counted, 'variances', n_var, 'adjustment_record_id', rid), btrim(p_reason), sh.site_id, sh.region_id);
  RETURN public.warehouse_count_get(p_sheet);
END $$;

CREATE OR REPLACE FUNCTION warehouse_count_cancel(p_sheet uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh public.warehouse_count_sheets%ROWTYPE;
BEGIN
  PERFORM public.wh_counts_require_on();
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sh FROM public.warehouse_count_sheets WHERE id = p_sheet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The count does not exist or is not visible to you.')); END IF;
  IF p_version IS NOT NULL AND p_version <> sh.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF sh.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The count is not open.')); END IF;
  UPDATE public.warehouse_count_sheets SET status = 'cancelled', closed_at = now(), close_reason = btrim(p_reason), version = version + 1 WHERE id = p_sheet;
  PERFORM public.log_audit_write('warehouse_count_cancel', 'warehouse_count', p_sheet::text, jsonb_build_object('status', 'open'), jsonb_build_object('status', 'cancelled'), btrim(p_reason), sh.site_id, sh.region_id);
  RETURN public.warehouse_count_get(p_sheet);
END $$;

-- 5. reads
CREATE OR REPLACE FUNCTION warehouse_count_get(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', s.id, 'doc_no', s.doc_no, 'site_id', s.site_id, 'site_code', st.site_code, 'location_id', s.location_id, 'location_path', lp.path, 'status', s.status,
    'freeze', s.freeze, 'note', s.note, 'adjustment_movement_id', s.adjustment_movement_id, 'adjustment_record_id', s.adjustment_record_id, 'close_reason', s.close_reason,
    'created_at', s.created_at, 'closed_at', s.closed_at, 'version', s.version,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'item_code', it.item_code, 'item_name', it.name, 'unit', it.unit, 'location_id', l.location_id, 'location_path', ll.path,
        'snapshot_qty', l.snapshot_qty, 'counted_qty', l.counted_qty, 'book_qty', l.book_qty,
        'variance', CASE WHEN l.counted_qty IS NULL THEN NULL ELSE l.counted_qty - coalesce(l.book_qty, (SELECT x.on_hand FROM public.wh_stock_levels(l.item_id, NULL) x)) END,
        'reason_code', l.reason_code, 'note', l.note, 'counted_at', l.counted_at) ORDER BY coalesce(ll.path, '~'), it.item_code)
      FROM public.warehouse_count_lines l JOIN public.warehouse_items it ON it.id = l.item_id LEFT JOIN public.warehouse_locations ll ON ll.id = l.location_id WHERE l.sheet_id = s.id), '[]'::jsonb))
  FROM public.warehouse_count_sheets s LEFT JOIN public.sites st ON st.id = s.site_id LEFT JOIN public.warehouse_locations lp ON lp.id = s.location_id
  WHERE s.id = p_id AND public.app_region_read(s.is_global, s.region_id)
$$;

CREATE OR REPLACE FUNCTION warehouse_counts_list(p_status text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('settings', public.wh_counts_cfg(), 'items', CASE WHEN (public.wh_counts_cfg() ->> 'enabled')::boolean THEN coalesce((SELECT jsonb_agg(x.j ORDER BY x.created_at DESC) FROM (
    SELECT s.created_at, jsonb_build_object('id', s.id, 'doc_no', s.doc_no, 'site_id', s.site_id, 'site_code', st.site_code, 'location_path', lp.path, 'status', s.status, 'freeze', s.freeze, 'note', s.note,
      'lines', (SELECT count(*) FROM public.warehouse_count_lines l WHERE l.sheet_id = s.id),
      'counted', (SELECT count(*) FROM public.warehouse_count_lines l WHERE l.sheet_id = s.id AND l.counted_qty IS NOT NULL),
      'adjustment_record_id', s.adjustment_record_id, 'created_at', s.created_at, 'closed_at', s.closed_at, 'version', s.version) AS j
    FROM public.warehouse_count_sheets s LEFT JOIN public.sites st ON st.id = s.site_id LEFT JOIN public.warehouse_locations lp ON lp.id = s.location_id
    WHERE (p_status IS NULL OR s.status = p_status) AND public.app_region_read(s.is_global, s.region_id) ORDER BY s.created_at DESC LIMIT 500) x), '[]'::jsonb) ELSE '[]'::jsonb END)
$$;

DO $$
BEGIN
  ALTER TABLE warehouse_count_sheets OWNER TO pmis_definer;
  ALTER TABLE warehouse_count_lines OWNER TO pmis_definer;
  ALTER SEQUENCE warehouse_count_seq OWNER TO pmis_definer;
  ALTER FUNCTION wh_counts_cfg() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_wh_counts_setting(boolean, boolean, boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION wh_counts_require_on() OWNER TO pmis_definer;
  ALTER FUNCTION wh_count_freeze_guard() OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_open(uuid, uuid, uuid[], boolean, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_add_item(uuid, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_enter(uuid, jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_close(uuid, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_cancel(uuid, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_count_get(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION warehouse_counts_list(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION wh_counts_cfg(), admin_save_wh_counts_setting(boolean, boolean, boolean, text, integer), wh_counts_require_on(), wh_count_freeze_guard(),
    warehouse_count_open(uuid, uuid, uuid[], boolean, text, text), warehouse_count_add_item(uuid, uuid, text), warehouse_count_enter(uuid, jsonb, text, integer),
    warehouse_count_close(uuid, text, integer), warehouse_count_cancel(uuid, text, integer), warehouse_count_get(uuid), warehouse_counts_list(text) FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON warehouse_count_sheets, warehouse_count_lines TO pmis_definer;
  GRANT USAGE ON SEQUENCE warehouse_count_seq TO pmis_definer;
  GRANT SELECT ON warehouse_locations, warehouse_item_bins, sites TO pmis_definer;
  GRANT EXECUTE ON FUNCTION wh_counts_cfg(), admin_save_wh_counts_setting(boolean, boolean, boolean, text, integer), wh_counts_require_on(), wh_count_freeze_guard(),
    warehouse_count_open(uuid, uuid, uuid[], boolean, text, text), warehouse_count_add_item(uuid, uuid, text), warehouse_count_enter(uuid, jsonb, text, integer),
    warehouse_count_close(uuid, text, integer), warehouse_count_cancel(uuid, text, integer), warehouse_count_get(uuid), warehouse_counts_list(text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON warehouse_count_sheets, warehouse_count_lines FROM pmis_app;
    GRANT SELECT ON warehouse_count_sheets, warehouse_count_lines TO pmis_app;
    GRANT EXECUTE ON FUNCTION wh_counts_cfg(), admin_save_wh_counts_setting(boolean, boolean, boolean, text, integer), warehouse_count_open(uuid, uuid, uuid[], boolean, text, text),
      warehouse_count_add_item(uuid, uuid, text), warehouse_count_enter(uuid, jsonb, text, integer), warehouse_count_close(uuid, text, integer), warehouse_count_cancel(uuid, text, integer),
      warehouse_count_get(uuid), warehouse_counts_list(text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP. Patched in place (1491 and 3490 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_count_sheets''' IN def) = 0 THEN
    IF position('''warehouse_locations''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_locations''', '''warehouse_locations'', ''warehouse_count_sheets'', ''warehouse_count_lines''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_count_sheets, public.warehouse_count_lines TO pmis_reset_owner;
