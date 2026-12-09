-- 3470_wh_discrepancy: warehouse completeness (c), structured discrepancy reason codes on a receipt variance, with a supplier claim status and a report.
-- Mirror: db/sql/3470_wh_discrepancy.sql (kept identical to apps/api/prisma/migrations/3470_wh_discrepancy/migration.sql). Stacked on (b) #1963.
--
--   * Setting warehouse.discrepancy: enabled (false by default), reasons (the code list: Short, Over, Damaged, Wrong item, Other by default, at most 30). Changed only
--     through admin_set_wh_discrepancy.
--   * wh_discrepancies: one row per recorded discrepancy of a shipment: Shipment No., item, reason code (from the list), quantity, note, claim status
--     (open, claimed, resolved). Written only through admin_save_wh_discrepancy (item master right, reason, audited); a claim status change goes through the same call.
--     A discrepancy is entered by hand or taken from the ASN variance of (b) (short, over, unexpected and not received lines are suggested with their quantity).
--   * wh_discrepancy_suggest(shipment): the variance lines that are not matched, with the suggested reason code and quantity. Read only.
--   * wh_discrepancy_report(status, from, to): the discrepancies with the shipment, item and reason, totals per reason code, for supplier claims and KPIs. Read only.
-- Nothing is refused for missing data. Permission: no new key (item master right of the Warehouse).
-- New table wh_discrepancies: closed definer door.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.discrepancy', '{"enabled": false, "reasons": ["Short", "Over", "Damaged", "Wrong item", "Other"]}'::jsonb,
        'Warehouse receipt discrepancy reason codes (off by default): the code list. Changed only through admin_set_wh_discrepancy.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS wh_discrepancies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_no  text NOT NULL,
  ship_norm    text NOT NULL,
  item_id      uuid NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  reason_code  text NOT NULL,
  qty          numeric(14,3) NOT NULL,
  note         text,
  claim_status text NOT NULL DEFAULT 'open',
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_discrepancies_chk CHECK (qty > 0 AND claim_status IN ('open', 'claimed', 'resolved') AND char_length(btrim(shipment_no)) BETWEEN 1 AND 60
    AND ship_norm = lower(btrim(shipment_no)) AND char_length(reason_code) BETWEEN 1 AND 40 AND char_length(coalesce(note, '')) <= 1000)
);
CREATE INDEX IF NOT EXISTS wh_discrepancies_ship_idx ON wh_discrepancies (ship_norm);
ALTER TABLE wh_discrepancies ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_discrepancies FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wh_discrepancies' AND policyname = 'wh_discrepancies_door') THEN
    CREATE POLICY wh_discrepancies_door ON wh_discrepancies FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$
BEGIN
  ALTER TABLE wh_discrepancies OWNER TO pmis_definer;
  REVOKE ALL ON wh_discrepancies FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON wh_discrepancies TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON wh_discrepancies FROM pmis_app; END IF;
END $$;

CREATE OR REPLACE FUNCTION wh_discrepancy_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.discrepancy'), false),
    'reasons', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'reasons') = 'array' THEN s.value -> 'reasons' END FROM public.settings s WHERE s.key = 'warehouse.discrepancy'),
                        '["Short", "Over", "Damaged", "Wrong item", "Other"]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION wh_discrepancy_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.discrepancy';
  RETURN public.wh_discrepancy_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.discrepancy'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, reasons: [text, ...] (at most 30, each 1 to 40 characters, no repeats)}.
CREATE OR REPLACE FUNCTION admin_set_wh_discrepancy(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; v text; seen text[] := ARRAY[]::text[]; el jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'reasons') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.')); END IF;
  IF jsonb_typeof(p_body -> 'reasons') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'reasons') > 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'reasons is a list of at most 30 names (it can be empty).'));
  END IF;
  FOR el IN SELECT jsonb_array_elements(p_body -> 'reasons') LOOP
    IF jsonb_typeof(el) IS DISTINCT FROM 'string' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each reason is text.')); END IF;
    v := btrim(el #>> '{}');
    IF char_length(v) NOT BETWEEN 1 AND 40 OR lower(v) = ANY (seen) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason is 1 to 40 characters and is listed once.')); END IF;
    seen := seen || lower(v);
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.discrepancy', '{"enabled": false, "reasons": []}'::jsonb, 'Warehouse receipt discrepancy reason codes. Changed only through admin_set_wh_discrepancy.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.discrepancy' FOR UPDATE;
  cur := public.wh_discrepancy_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.discrepancy') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'reasons', (SELECT coalesce(jsonb_agg(to_jsonb(btrim(e #>> '{}'))), '[]'::jsonb) FROM jsonb_array_elements(p_body -> 'reasons') e));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.discrepancy';
  PERFORM public.log_audit_write('wh_discrepancy_setting_update', 'setting', 'warehouse.discrepancy', cur, nxt, btrim(p_reason));
  RETURN public.wh_discrepancy_state();
END $$;

-- Record a discrepancy (p_id NULL) or change one (claim status, note, quantity, code). The reason code must be on the list of the setting when the list is not empty.
CREATE OR REPLACE FUNCTION admin_save_wh_discrepancy(p_id uuid, p_shipment text, p_item uuid, p_code text, p_qty numeric, p_note text, p_claim text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sh text := btrim(coalesce(p_shipment, '')); c text := btrim(coalesce(p_code, '')); o public.wh_discrepancies%ROWTYPE; r public.wh_discrepancies%ROWTYPE; lst jsonb := public.wh_discrepancy_cfg() -> 'reasons';
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(sh) NOT BETWEEN 1 AND 60 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The Shipment No. is 1 to 60 characters.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown item.')); END IF;
  IF coalesce(p_qty, 0) <= 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The quantity is above zero.')); END IF;
  IF char_length(c) NOT BETWEEN 1 AND 40 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reason code is 1 to 40 characters.')); END IF;
  IF jsonb_array_length(lst) > 0 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(lst) e WHERE lower(e) = lower(c)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reason code is not on the list of Settings.'));
  END IF;
  IF coalesce(p_claim, 'open') NOT IN ('open', 'claimed', 'resolved') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The claim status is open, claimed or resolved.')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The note is at most 1000 characters.')); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.wh_discrepancies (shipment_no, ship_norm, item_id, reason_code, qty, note, claim_status, created_by)
    VALUES (sh, lower(sh), p_item, c, p_qty, nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_claim, 'open'), public.app_actor()) RETURNING * INTO r;
  ELSE
    SELECT * INTO o FROM public.wh_discrepancies WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown discrepancy.')); END IF;
    UPDATE public.wh_discrepancies SET shipment_no = sh, ship_norm = lower(sh), item_id = p_item, reason_code = c, qty = p_qty, note = nullif(btrim(coalesce(p_note, '')), ''),
      claim_status = coalesce(p_claim, o.claim_status), updated_at = clock_timestamp() WHERE id = p_id RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('wh_discrepancy_save', 'wh_shipment', sh, CASE WHEN p_id IS NULL THEN NULL ELSE to_jsonb(o) END, to_jsonb(r), btrim(p_reason));
  RETURN jsonb_strip_nulls(jsonb_build_object('id', r.id, 'shipment_no', r.shipment_no, 'item_id', r.item_id, 'reason_code', r.reason_code, 'qty', r.qty, 'claim_status', r.claim_status));
END $$;

-- The variance lines of a shipment that are not matched, with the suggested reason code (short, over, other for unexpected, short for not received). Read only.
CREATE OR REPLACE FUNCTION wh_discrepancy_suggest(p_shipment text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb := public.wh_asn_variance(p_shipment);
BEGIN
  RETURN jsonb_build_object('shipment_no', v ->> 'shipment_no', 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', e ->> 'item_id', 'item_code', e ->> 'item_code', 'qty', abs((e ->> 'diff')::numeric),
      'status', e ->> 'status', 'reason_code', CASE e ->> 'status' WHEN 'short' THEN 'Short' WHEN 'not_received' THEN 'Short' WHEN 'over' THEN 'Over' ELSE 'Other' END))
    FROM jsonb_array_elements(v -> 'items') e WHERE e ->> 'status' <> 'matched' AND abs((e ->> 'diff')::numeric) > 0), '[]'::jsonb));
END $$;

-- The report: recorded discrepancies with totals per reason code. Read only. The rows carry no region, so only a reader without a region limit sees them.
CREATE OR REPLACE FUNCTION wh_discrepancy_report(p_status text DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE flt int[]; lim int := least(greatest(coalesce(p_limit, 500), 1), 2000); rows jsonb; tot jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('open', 'claimed', 'resolved') THEN RAISE EXCEPTION 'status is open, claimed or resolved' USING ERRCODE = '22023'; END IF;
  flt := public.app_actor_region_filter('warehouse', 'view');
  -- the discrepancies carry no region: a region-limited reader sees none (never wider than the warehouse view)
  IF flt IS NOT NULL THEN RETURN jsonb_build_object('items', '[]'::jsonb, 'totals', '[]'::jsonb); END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', d.id, 'shipment_no', d.shipment_no, 'item_id', d.item_id, 'item_code', i.item_code, 'reason_code', d.reason_code,
           'qty', d.qty, 'note', d.note, 'claim_status', d.claim_status, 'created_at', d.created_at)) ORDER BY d.created_at DESC), '[]'::jsonb) INTO rows
    FROM (SELECT * FROM public.wh_discrepancies x WHERE (p_status IS NULL OR x.claim_status = p_status) AND (p_from IS NULL OR x.created_at::date >= p_from) AND (p_to IS NULL OR x.created_at::date <= p_to)
          ORDER BY x.created_at DESC LIMIT lim) d JOIN public.warehouse_items i ON i.id = d.item_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('reason_code', t.reason_code, 'count', t.n, 'qty', t.q) ORDER BY t.reason_code), '[]'::jsonb) INTO tot
    FROM (SELECT x.reason_code, count(*)::int AS n, sum(x.qty) AS q FROM public.wh_discrepancies x
           WHERE (p_status IS NULL OR x.claim_status = p_status) AND (p_from IS NULL OR x.created_at::date >= p_from) AND (p_to IS NULL OR x.created_at::date <= p_to) GROUP BY x.reason_code) t;
  RETURN jsonb_build_object('items', rows, 'totals', tot);
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_discrepancy_state(), admin_set_wh_discrepancy(jsonb, text, integer), admin_save_wh_discrepancy(uuid, text, uuid, text, numeric, text, text, text),
      wh_discrepancy_suggest(text), wh_discrepancy_report(text, date, date, integer) TO pmis_app;
  END IF;
END $$;
