-- 3430_wh_receipt_inspection: warehouse completeness (a), quality inspection on receipt.
-- Mirror: db/sql/3430_wh_receipt_inspection.sql (kept identical to apps/api/prisma/migrations/3430_wh_receipt_inspection/migration.sql). Stacked on #1960 / #1958 / #1956.
--
--   * Setting warehouse.inspection: enabled (false by default), inspect_retro (false: a retro receipt is not asked for inspection), reject_reasons (suggested list).
--     Changed only through admin_set_wh_inspection.
--   * Every line of a posted receipt (PL / OPEN) is "pending" until inspected. This is derived, no row is written when a receipt posts.
--   * wh_line_inspections: one row per inspected line: qty_accepted, qty_rejected, reason, note. Accepted + rejected = the received quantity (partial inspection is
--     saved as more than one call: the rows add up; the total can never exceed the line).
--   * A rejected quantity goes to the QUARANTINE like a Faulty return (out of on_hand and available, into quarantine) and leaves it through the Q270 quarantine
--     exits. Its serials follow (status Returned). While the setting is ON a line not yet inspected is held out of the available stock. wh_stock_levels is patched
--     in place for this (single-line anchor, checked); with the setting OFF nothing is held for pending lines.
--   * wh_inspection_queue(): pending and inspected lines with the receipt, shipment and item (read only, row level security applies).
-- Nothing is refused for missing data. Permission: no new key; inspecting needs the item master right of the Warehouse (warehouse_items edit).
-- New table wh_line_inspections: closed definer door, select by the visibility of the receipt line.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.inspection', '{"enabled": false, "inspect_retro": false, "reject_reasons": ["Damaged", "Wrong item", "Faulty", "Expired", "Other"]}'::jsonb,
        'Warehouse quality inspection on receipt (off by default): the suggested reject reasons and whether retro receipts are inspected. Changed only through admin_set_wh_inspection.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS wh_line_inspections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id       uuid NOT NULL REFERENCES wh_movement_lines (id) ON DELETE CASCADE ON UPDATE CASCADE,
  qty_accepted  numeric(14,3) NOT NULL DEFAULT 0,
  qty_rejected  numeric(14,3) NOT NULL DEFAULT 0,
  reason        text,
  note          text,
  serials       text[] NOT NULL DEFAULT ARRAY[]::text[],
  inspected_by  uuid,
  inspected_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_line_inspections_qty_chk CHECK (qty_accepted >= 0 AND qty_rejected >= 0 AND qty_accepted + qty_rejected > 0),
  CONSTRAINT wh_line_inspections_text_chk CHECK (char_length(coalesce(reason, '')) <= 60 AND char_length(coalesce(note, '')) <= 1000)
);
CREATE INDEX IF NOT EXISTS wh_line_inspections_line_idx ON wh_line_inspections (line_id);
ALTER TABLE wh_line_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_line_inspections FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wh_line_inspections' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON wh_line_inspections FOR SELECT USING (EXISTS (SELECT 1 FROM wh_movement_lines l WHERE l.id = line_id));
    CREATE POLICY rls_seed_write ON wh_line_inspections FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;
DROP TRIGGER IF EXISTS a_reg_backstop ON wh_line_inspections;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON wh_line_inspections FOR EACH ROW EXECUTE FUNCTION reg_backstop();
DO $$
BEGIN
  ALTER TABLE wh_line_inspections OWNER TO pmis_definer;
  REVOKE ALL ON wh_line_inspections FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON wh_line_inspections TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON wh_line_inspections FROM pmis_app;
    GRANT SELECT ON wh_line_inspections TO pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION wh_inspection_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.inspection'), false),
    'inspect_retro', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'inspect_retro') = 'boolean' THEN (s.value ->> 'inspect_retro')::boolean END FROM public.settings s WHERE s.key = 'warehouse.inspection'), false),
    'reject_reasons', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'reject_reasons') = 'array' THEN s.value -> 'reject_reasons' END FROM public.settings s WHERE s.key = 'warehouse.inspection'),
                               '["Damaged", "Wrong item", "Faulty", "Expired", "Other"]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION wh_inspection_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.inspection';
  RETURN public.wh_inspection_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.inspection'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, inspect_retro, reject_reasons: [text, ...] (at most 30, each 1 to 40 characters, no repeats)}.
CREATE OR REPLACE FUNCTION admin_set_wh_inspection(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; v text; seen text[] := ARRAY[]::text[]; el jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'inspect_retro', 'reject_reasons') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_body -> 'inspect_retro') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled and inspect_retro are true or false.'));
  END IF;
  IF jsonb_typeof(p_body -> 'reject_reasons') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'reject_reasons') > 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'reject_reasons is a list of at most 30 names (it can be empty).'));
  END IF;
  FOR el IN SELECT jsonb_array_elements(p_body -> 'reject_reasons') LOOP
    IF jsonb_typeof(el) IS DISTINCT FROM 'string' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each reject reason is text.')); END IF;
    v := btrim(el #>> '{}');
    IF char_length(v) NOT BETWEEN 1 AND 40 OR lower(v) = ANY (seen) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reject reason is 1 to 40 characters and is listed once.')); END IF;
    seen := seen || lower(v);
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.inspection', '{"enabled": false, "inspect_retro": false, "reject_reasons": []}'::jsonb, 'Warehouse quality inspection. Changed only through admin_set_wh_inspection.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.inspection' FOR UPDATE;
  cur := public.wh_inspection_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.inspection') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'inspect_retro', (p_body ->> 'inspect_retro')::boolean,
                            'reject_reasons', (SELECT coalesce(jsonb_agg(to_jsonb(btrim(e #>> '{}'))), '[]'::jsonb) FROM jsonb_array_elements(p_body -> 'reject_reasons') e));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.inspection';
  PERFORM public.log_audit_write('wh_inspection_update', 'setting', 'warehouse.inspection', cur, nxt, btrim(p_reason));
  RETURN public.wh_inspection_state();
END $$;

-- The queue: the lines of posted receipts with what was inspected so far. status: pending (nothing inspected), partial, done. Retro receipts are left out unless
-- inspect_retro. Read only; the visibility of the receipt applies.
CREATE OR REPLACE FUNCTION wh_inspection_queue(p_status text DEFAULT NULL, p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 200), 1), 1000); retro boolean := (public.wh_inspection_cfg() ->> 'inspect_retro')::boolean; rows jsonb;
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'partial', 'done') THEN RAISE EXCEPTION 'status is pending, partial or done' USING ERRCODE = '22023'; END IF;
  WITH q AS (
    SELECT l.id AS line_id, m.entity_id, m.doc_no, m.doc_date, r.data ->> 'shipment_no' AS shipment_no, i.id AS item_id, i.item_code, l.qty,
           coalesce(sum(n.qty_accepted), 0) AS accepted, coalesce(sum(n.qty_rejected), 0) AS rejected
      FROM public.wh_movement_lines l
      JOIN public.wh_movements m ON m.id = l.movement_id AND m.kind = 'receipt' AND m.status = 'posted'
      JOIN public.warehouse_items i ON i.id = l.item_id
      LEFT JOIN public.register_records r ON r.entity_id = m.entity_id AND r.register_key = 'warehouse' AND r.is_current
      LEFT JOIN public.wh_line_inspections n ON n.line_id = l.id
     WHERE retro OR coalesce(r.data ->> 'is_retro', '') <> 'true'
     GROUP BY l.id, m.entity_id, m.doc_no, m.doc_date, r.data, i.id, i.item_code, l.qty, l.sort_order),
  s AS (SELECT q.*, CASE WHEN q.accepted + q.rejected = 0 THEN 'pending' WHEN q.accepted + q.rejected < q.qty THEN 'partial' ELSE 'done' END AS status FROM q)
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('line_id', s.line_id, 'entity_id', s.entity_id, 'doc_no', s.doc_no, 'doc_date', s.doc_date, 'shipment_no', s.shipment_no,
           'item_id', s.item_id, 'item_code', s.item_code, 'qty', s.qty, 'accepted', s.accepted, 'rejected', s.rejected, 'status', s.status)) ORDER BY s.doc_date DESC NULLS LAST, s.line_id), '[]'::jsonb)
    INTO rows FROM (SELECT * FROM s WHERE p_status IS NULL OR s.status = p_status ORDER BY s.doc_date DESC NULLS LAST, s.line_id LIMIT lim) s;
  RETURN jsonb_build_object('enabled', (public.wh_inspection_cfg() ->> 'enabled')::boolean, 'items', rows);
END $$;

-- Quarantine semantics. A rejected quantity is held like a Faulty return: out of on_hand and available, in the quarantine, so it leaves the stock the same way
-- (the quarantine exits of Q270: repaired, written off, returned to the supplier). While the setting is ON a line not yet inspected is held out of the available
-- stock too. While it is OFF nothing is held for pending lines (a rejection already made stays, it is a fact of the goods). Central stock only (p_site NULL).
CREATE OR REPLACE FUNCTION wh_insp_rejected(p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(sum(n.qty_rejected), 0) FROM public.wh_line_inspections n JOIN public.wh_movement_lines l ON l.id = n.line_id
   JOIN public.wh_movements m ON m.id = l.movement_id WHERE l.item_id = p_item AND m.status = 'posted'
$$;
CREATE OR REPLACE FUNCTION wh_insp_pending(p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT (public.wh_inspection_cfg() ->> 'enabled')::boolean THEN 0 ELSE
    coalesce((SELECT sum(greatest(l.qty - coalesce((SELECT sum(n.qty_accepted + n.qty_rejected) FROM public.wh_line_inspections n WHERE n.line_id = l.id), 0), 0))
                FROM public.wh_movement_lines l JOIN public.wh_movements m ON m.id = l.movement_id AND m.kind = 'receipt' AND m.status = 'posted'
                LEFT JOIN public.register_records r ON r.entity_id = m.entity_id AND r.register_key = 'warehouse' AND r.is_current
               WHERE l.item_id = p_item AND ((public.wh_inspection_cfg() ->> 'inspect_retro')::boolean OR coalesce(r.data ->> 'is_retro', '') <> 'true')), 0) END
$$;

-- wh_stock_levels (central stock): on_hand and available lose the rejected quantity, available also loses the pending lines, the quarantine gains the rejected.
-- Patched in place, single-line anchor, checked: a missing anchor stops the migration.
DO $$
DECLARE def text; a1 text;
BEGIN
  def := pg_get_functiondef('public.wh_stock_levels(uuid, uuid)'::regprocedure);
  IF position('wh_insp_rejected' IN def) = 0 THEN
    a1 := 'SELECT i.id, coalesce(s.oh, 0), coalesce(s.rs, 0), coalesce(s.pi, 0), coalesce(s.pr, 0), coalesce(s.oh, 0) - coalesce(s.rs, 0), coalesce(s.qu, 0), coalesce(s.qp, 0)';
    IF position(a1 IN def) = 0 THEN RAISE EXCEPTION 'wh_stock_levels: anchor not found'; END IF;
    def := replace(def, a1, 'SELECT i.id, coalesce(s.oh, 0) - (CASE WHEN p_site IS NULL THEN public.wh_insp_rejected(i.id) ELSE 0 END), coalesce(s.rs, 0), coalesce(s.pi, 0), coalesce(s.pr, 0), '
      || 'coalesce(s.oh, 0) - coalesce(s.rs, 0) - (CASE WHEN p_site IS NULL THEN public.wh_insp_rejected(i.id) + public.wh_insp_pending(i.id) ELSE 0 END), '
      || 'coalesce(s.qu, 0) + (CASE WHEN p_site IS NULL THEN public.wh_insp_rejected(i.id) ELSE 0 END), coalesce(s.qp, 0)');
    EXECUTE def;
  END IF;
END $$;

-- Inspect (part of) a receipt line: accepted and rejected quantities (together above zero, never above what is left on the line). The rejected quantity goes to
-- the quarantine (see above). Its serials follow: p_serials names the rejected serials of the line (they must be on the line and In Stock); they take the status
-- 'Returned' (= quarantined, as a Faulty return), so the quarantine exits move them on. A line with serials needs exactly as many serials as the rejected
-- quantity, except for a retro receipt (fewer or none are allowed there, they are added later).
CREATE OR REPLACE FUNCTION admin_wh_inspect_line(p_line uuid, p_accepted numeric, p_rejected numeric, p_reason text, p_note text, p_serials text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ln public.wh_movement_lines%ROWTYPE; m public.wh_movements%ROWTYPE; done_q numeric; why text := nullif(btrim(coalesce(p_reason, '')), ''); r public.wh_line_inspections%ROWTYPE;
        sers text[] := coalesce(p_serials, ARRAY[]::text[]); sn text; retro boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse_items', true);
  IF coalesce(p_accepted, 0) < 0 OR coalesce(p_rejected, 0) < 0 OR coalesce(p_accepted, 0) + coalesce(p_rejected, 0) <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Accepted and rejected are not negative and together above zero.'));
  END IF;
  IF why IS NOT NULL AND char_length(why) > 60 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reason is at most 60 characters.')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The note is at most 1000 characters.')); END IF;
  SELECT * INTO ln FROM public.wh_movement_lines WHERE id = p_line FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown receipt line.')); END IF;
  SELECT * INTO m FROM public.wh_movements WHERE id = ln.movement_id;
  IF m.kind <> 'receipt' OR m.status <> 'posted' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a line of a posted receipt is inspected.')); END IF;
  SELECT coalesce(sum(qty_accepted + qty_rejected), 0) INTO done_q FROM public.wh_line_inspections WHERE line_id = p_line;
  IF done_q + p_accepted + p_rejected > ln.qty THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'More than the line: ' || trim_scale(ln.qty) || ' received, ' || trim_scale(done_q) || ' already inspected.'));
  END IF;
  SELECT coalesce(rr.data ->> 'is_retro', '') = 'true' INTO retro FROM public.register_records rr WHERE rr.entity_id = m.entity_id AND rr.register_key = 'warehouse' AND rr.is_current;
  IF cardinality(sers) > 0 AND p_rejected = 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Serials are named only with a rejected quantity.')); END IF;
  IF p_rejected > 0 AND cardinality(ln.serials) > 0 THEN
    IF cardinality(sers) > p_rejected OR (cardinality(sers) <> p_rejected AND NOT coalesce(retro, false)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Name the ' || trim_scale(p_rejected) || ' rejected serials of this line.'));
    END IF;
  END IF;
  FOREACH sn IN ARRAY sers LOOP
    IF NOT (sn = ANY (ln.serials)) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The serial is not on this line: ' || left(sn, 80))); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_serials w WHERE w.item_id = ln.item_id AND w.serial_no = sn AND w.status = 'In Stock') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The serial is not In Stock: ' || left(sn, 80)));
    END IF;
  END LOOP;
  IF cardinality(sers) > 0 THEN
    UPDATE public.warehouse_serials SET status = 'Returned' WHERE item_id = ln.item_id AND serial_no = ANY (sers) AND status = 'In Stock';
  END IF;
  INSERT INTO public.wh_line_inspections (line_id, qty_accepted, qty_rejected, reason, note, serials, inspected_by)
  VALUES (p_line, p_accepted, p_rejected, why, nullif(btrim(coalesce(p_note, '')), ''), sers, public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('wh_receipt_inspect', 'wh_movement', m.id::text, NULL, to_jsonb(r), why);
  RETURN jsonb_strip_nulls(jsonb_build_object('id', r.id, 'line_id', r.line_id, 'accepted', r.qty_accepted, 'rejected', r.qty_rejected, 'reason', r.reason, 'serials', to_jsonb(r.serials)));
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_inspection_state(), admin_set_wh_inspection(jsonb, text, integer), wh_inspection_queue(text, integer),
      admin_wh_inspect_line(uuid, numeric, numeric, text, text, text[]) TO pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Data reset (the new-table rule): wh_line_inspections goes with the warehouse part.
-- ---------------------------------------------------------------------------------------------------------------------
-- A delete table of the warehouse part: the reset role reads it and empties it (SELECT and DELETE), like wh_movement_lots
-- (3822) and wh_line_packs (3250). Patched in place, idempotent.
DO $$
DECLARE def text; row text; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_line_inspections''' IN def) = 0 THEN
    SELECT count(*) INTO hits FROM regexp_matches(def, '\(''wh_movement_lines''[^)]*\)', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one wh_movement_lines row to patch, found %', hits; END IF;
    SELECT (regexp_matches(def, '\(''wh_movement_lines''[^)]*\)'))[1] INTO row;
    def := replace(def, row, row || $q$, ('wh_line_inspections', 'delete', 'warehouse', 'ARRAY[''warehouse'']')$q$);
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.wh_line_inspections TO pmis_reset_owner;

-- Delete order in data_reset_core: wh_line_inspections points at wh_movement_lines (line_id), so it goes before it.
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_line_inspections''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_line_inspections'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;
