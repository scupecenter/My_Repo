-- 202701021250_po_receipt_check (WH-2, contract 0.15.1484). Goods receipt checked against the Procurement order: ordered, received and open quantities on the receipt, a
-- warning on over-receipt, and the order's received status. DRAFT: off by default.
-- Mirror: db/sql/202701021250_po_receipt_check.sql (kept byte-identical).
--
--   1. Setting `warehouse.po_receipt_check` = {"version": 0, "enabled": false}. While `enabled` is false the receipt form and the order show nothing new. The receipt
--      already names its order (migration 180); this switch adds the quantity check on top.
--   2. Order lines: a register_fields row ('procurement', 'order_lines') (field_type 'text'; the framework CHECK allows no lines type and is untouched). The value is a
--      JSON array string in data.order_lines, at most 40 lines; a line is {item_code, qty, unit?, name?}; extra keys are kept (a later unit cost joins additively).
--   3. proc_save_order_lines(): the only writer (procurement edit right, reason, If-Match, audited), only while the order is in entry: an approved order is never
--      rewritten (migration 180 principle). proc_order_line_status(): per line ordered / received (posted) / pending / open, plus the derived read-only status
--      (not_received | partially_received | received | over_received); order_status is never written by this change.
--   4. po_receipt_check_json(): the setting, readable by any signed-in user (a switch, no secret).
--   5. admin_save_po_receipt_check(): System Admin only, reason, step-up, If-Match version, audited.
--   6. The settings key is guarded (settings_guarded_keys): it changes only through admin_save_po_receipt_check.
-- No table, no constraint change, no new permission action. New rights: EXECUTE on the settings-door functions (the standing rule) and on
-- proc_save_order_lines / proc_order_line_status (flagged for the owner, the proc_order_receipts precedent).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.po_receipt_check', '{"version": 0, "enabled": false}'::jsonb,
        'Receipt vs order check: the switch (off by default); ordered, received and open quantities on the receipt (see migration 1484).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('procurement', 'order_lines', 'Order lines', 'بنود الأمر', 'text', false, false, false, NULL, false, 'Order', 55)
ON CONFLICT (register_key, code) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_po_receipt_check ON settings;
DROP TRIGGER IF EXISTS b_settings_po_receipt_check_update ON settings;
DROP TRIGGER IF EXISTS b_settings_po_receipt_check_delete ON settings;
CREATE TRIGGER b_settings_po_receipt_check BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.po_receipt_check') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_po_receipt_check_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.po_receipt_check' OR NEW.key = 'warehouse.po_receipt_check') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_po_receipt_check_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.po_receipt_check') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION po_receipt_check_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'po_receipt_check_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'warehouse.po_receipt_check'
  );
END $$;

CREATE OR REPLACE FUNCTION admin_save_po_receipt_check(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'receipt check: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.po_receipt_check' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'warehouse.po_receipt_check';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.po_receipt_check_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.po_receipt_check', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled'),
          'Receipt vs order check: the switch (off by default); ordered, received and open quantities on the receipt (see migration 1484).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.po_receipt_check_json();
  PERFORM public.log_audit_write('po_receipt_check_update', 'setting', 'warehouse.po_receipt_check', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;


-- The only writer of the order lines: the procurement edit right, a reason, If-Match, audited; only while the order is in entry (an approved order is never rewritten).
CREATE OR REPLACE FUNCTION proc_save_order_lines(p_entity uuid, p_lines jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; regs int[]; ln jsonb; i int := 0; errs jsonb := '[]'::jsonb; before text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  regs := public.wf_actor_regions('procurement', 'edit');
  SELECT * INTO r FROM public.register_records x
    WHERE x.register_key = 'procurement' AND x.entity_id = p_entity AND x.is_current AND x.state <> 'voided' AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'not_found', 'Not a Procurement order you can see.')))); END IF;
  -- NULL-safe: a global order (region_id NULL) is editable only by an all-regions procurement editor (regs NULL);
  -- a scoped or grant-less editor is refused explicitly instead of the comparison collapsing to NULL.
  IF regs IS NOT NULL AND (r.region_id IS NULL OR NOT (r.region_id = ANY (regs))) THEN RAISE EXCEPTION 'order lines: the Procurement edit right is needed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF r.state <> 'entry' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'order_approved', 'The lines of an approved order are history and cannot change.')))); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 40 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lines', 'invalid', 'A list of up to 40 order lines.')))); END IF;
  FOR ln IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(ln) <> 'object' OR jsonb_typeof(ln -> 'item_code') <> 'string' OR btrim(ln ->> 'item_code') = '' OR length(ln ->> 'item_code') > 60
       OR NOT EXISTS (SELECT 1 FROM public.warehouse_items wi WHERE wi.item_code = btrim(ln ->> 'item_code')) THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/item_code', 'unknown_item', 'Not a warehouse item code.'); END IF;
    IF jsonb_typeof(ln -> 'qty') <> 'number' OR (ln ->> 'qty')::numeric <= 0 OR (ln ->> 'qty')::numeric > 1000000000 THEN
      errs := errs || public.reg_err_item('/lines/' || i || '/qty', 'not_positive', 'The quantity must be above zero.'); END IF;
    IF ln ? 'unit' AND jsonb_typeof(ln -> 'unit') <> 'string' THEN errs := errs || public.reg_err_item('/lines/' || i || '/unit', 'invalid', 'Text.'); END IF;
    IF ln ? 'name' AND jsonb_typeof(ln -> 'name') <> 'string' THEN errs := errs || public.reg_err_item('/lines/' || i || '/name', 'invalid', 'Text.'); END IF;
    i := i + 1;
  END LOOP;
  IF (SELECT count(*) FROM (SELECT btrim(x ->> 'item_code') AS c, count(*) FROM jsonb_array_elements(p_lines) x GROUP BY 1 HAVING count(*) > 1) d) > 0
    THEN errs := errs || public.reg_err_item('/lines', 'duplicate', 'An item is listed twice.'); END IF;
  IF length(p_lines::text) > 20000 THEN errs := errs || public.reg_err_item('/lines', 'too_long', 'The order lines are too long.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := r.data ->> 'order_lines';
  UPDATE public.register_records x SET data = x.data || jsonb_build_object('order_lines', p_lines::text), version = x.version + 1 WHERE x.id = r.id;
  PERFORM public.log_audit_write('proc_order_lines_update', 'register_record', r.id::text, jsonb_build_object('order_lines', before), jsonb_build_object('order_lines', p_lines::text), btrim(p_reason));
  RETURN p_lines;
END $$;

-- Per order line: ordered, received (posted receipts), pending (receipts waiting for approval) and open; plus the derived read-only status.
-- The order's own order_status is never written here. SECURITY INVOKER: row-level security applies to the caller (the proc_order_receipts precedent).
CREATE OR REPLACE FUNCTION proc_order_line_status(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE raw text; lines jsonb := '[]'::jsonb; ln jsonb; out jsonb := '[]'::jsonb; ord numeric; rcv numeric; pnd numeric; st text;
BEGIN
  SELECT r.data ->> 'order_lines' INTO raw FROM public.register_records r
    WHERE r.register_key = 'procurement' AND r.entity_id = p_order AND r.is_current AND r.state <> 'voided' AND public.app_region_read(r.is_global, r.region_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF raw IS NOT NULL AND btrim(raw) <> '' THEN
    BEGIN lines := raw::jsonb; EXCEPTION WHEN others THEN lines := '[]'::jsonb; END;
    IF jsonb_typeof(lines) <> 'array' THEN lines := '[]'::jsonb; END IF;
  END IF;
  FOR ln IN SELECT * FROM jsonb_array_elements(lines) LOOP
    ord := coalesce((ln ->> 'qty')::numeric, 0);
    SELECT coalesce(sum(CASE WHEN m.status = 'posted' THEN wl.qty ELSE 0 END), 0), coalesce(sum(CASE WHEN m.status = 'pending' THEN wl.qty ELSE 0 END), 0)
      INTO rcv, pnd
      FROM public.register_records rr
      JOIN public.wh_movements m ON m.entity_id = rr.entity_id AND m.status IN ('posted', 'pending')
      JOIN public.wh_movement_lines wl ON wl.movement_id = m.id
      JOIN public.warehouse_items wi ON wi.id = wl.item_id
      WHERE rr.register_key = 'warehouse' AND rr.is_current AND rr.state <> 'voided' AND rr.record_type IN ('pl', 'open')
        AND rr.data ->> 'procurement_order_id' = p_order::text AND wi.item_code = btrim(ln ->> 'item_code');
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'item_code', btrim(ln ->> 'item_code'), 'name', ln ->> 'name', 'unit', ln ->> 'unit',
      'ordered', ord, 'received', rcv, 'pending', pnd, 'open', ord - rcv)));
  END LOOP;
  st := CASE
    WHEN jsonb_array_length(out) = 0 OR (SELECT bool_and((x ->> 'received')::numeric = 0 AND (x ->> 'pending')::numeric = 0) FROM jsonb_array_elements(out) x) THEN 'not_received'
    WHEN (SELECT bool_or((x ->> 'received')::numeric > (x ->> 'ordered')::numeric) FROM jsonb_array_elements(out) x) THEN 'over_received'
    WHEN (SELECT bool_and((x ->> 'received')::numeric >= (x ->> 'ordered')::numeric) FROM jsonb_array_elements(out) x) THEN 'received'
    ELSE 'partially_received' END;
  RETURN jsonb_build_object('lines', out, 'status', st);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['po_receipt_check_json()', 'admin_save_po_receipt_check(jsonb, text, integer)', 'proc_save_order_lines(uuid, jsonb, integer, text)', 'proc_order_line_status(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION po_receipt_check_json(), admin_save_po_receipt_check(jsonb, text, integer), proc_save_order_lines(uuid, jsonb, integer, text), proc_order_line_status(uuid) TO %I', f);
    END IF;
  END LOOP;
END $$;
