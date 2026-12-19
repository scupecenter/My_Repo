-- 3241_wh_inbound_shipment: warehouse inbound chain P1. A receipt (PL / OPEN) carries its shipment identity: Shipment No., Invoice No., B/L or AWB No., Ship date,
-- and the parent shipment when one shipment arrives in several parts.
-- Mirror: db/sql/3241_wh_inbound_shipment.sql (kept identical to apps/api/prisma/migrations/3241_wh_inbound_shipment/migration.sql).
--
-- Pattern of 0181 (procurement link): optional register fields, one row trigger, readers. No new table. No permission, role or grant of a table changes.
--   * Fields are optional. A receipt with empty fields still saves, submits and enters stock: incomplete data must be able to enter. The derived field
--     inbound_status says 'complete' or 'incomplete' (which of the required fields are empty is set in Settings) and the report lists the gaps.
--   * Retro entry (Ahmed, Dec 2): most data is from before the system. is_retro marks a receipt entered for a shipment that arrived before the system; it changes no rule,
--     blocks nothing and the import of the register fills it like any field.
--   * Split shipments (decision Q3): a parent shipment is a receipt; each part is another receipt that names it in parent_receipt_id. Totals roll up to the parent
--     in the shipment view of P2 (migration 3250). One level only: a part cannot be a parent, a parent cannot become a part.
--   * Setting warehouse.inbound: enabled (true: the feature is on by default, warehouse exception) and required (the field codes that count for 'complete').
--     Changed only through admin_set_wh_inbound (System Admin, reason, audit). Turning it off removes inbound_status; stored values stay.
--   * Numbering: shipment_no is typed text today. It can follow the shared numbering engine (ENG-20) once that is on main; nothing here depends on it.
-- EXECUTE to pmis_app only for wh_inbound_state(), admin_set_wh_inbound() and wh_inbound_report() (the admin_set_* convention).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.inbound', '{"enabled": true, "required": ["shipment_no", "invoice_no", "bol_awb_no"]}'::jsonb,
        'Warehouse inbound chain: shipment fields on a receipt (on by default, all optional) and which ones count as complete. Changed only through admin_set_wh_inbound.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('warehouse', 'shipment_no',       'Shipment No.',               'رقم الشحنة',                    'text', false, false, false, NULL, true,  'Shipment', 80),
  ('warehouse', 'invoice_no',        'Invoice No.',                'رقم الفاتورة',                  'text', false, false, false, NULL, true,  'Shipment', 82),
  ('warehouse', 'bol_awb_no',        'B/L or AWB No.',             'رقم بوليصة الشحن (بحري أو جوي)', 'text', false, false, false, NULL, false, 'Shipment', 84),
  ('warehouse', 'ship_date',         'Ship date',                  'تاريخ الشحن',                   'date', false, false, false, NULL, false, 'Shipment', 86),
  ('warehouse', 'parent_receipt_id', 'Parent shipment (receipt)',  'الشحنة الأم (الاستلام)',        'text', false, false, false, NULL, false, 'Shipment', 88),
  ('warehouse', 'is_retro',          'Retro entry (shipment before the system)', 'إدخال بأثر رجعي (شحنة قبل النظام)', 'yes_no', false, false, false, NULL, false, 'Shipment', 89),
  ('warehouse', 'inbound_status',    'Inbound data',               'بيانات الشحنة',                 'text', false, false, true,  NULL, true,  'Shipment', 90)
ON CONFLICT (register_key, code) DO NOTHING;

-- The setting with its defaults filled in. Never raises: a missing or damaged row reads as the default.
CREATE OR REPLACE FUNCTION wh_inbound_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.inbound'), true),
    'required', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'required') = 'array' THEN s.value -> 'required' END FROM public.settings s WHERE s.key = 'warehouse.inbound'),
                         '["shipment_no", "invoice_no", "bol_awb_no"]'::jsonb))
$$;

-- The required codes of a data object that are empty.
CREATE OR REPLACE FUNCTION wh_inbound_missing(p_data jsonb, p_required jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) FROM jsonb_array_elements_text(coalesce(p_required, '[]'::jsonb)) c
   WHERE btrim(coalesce(p_data ->> c, '')) = ''
$$;

CREATE OR REPLACE FUNCTION wh_inbound_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb; cfg jsonb; c text; v text; par uuid; p public.register_records%ROWTYPE;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  d := d - 'inbound_status';                                                 -- derived: never typed
  FOREACH c IN ARRAY ARRAY['shipment_no', 'invoice_no', 'bol_awb_no'] LOOP
    IF d ? c THEN
      v := btrim(coalesce(d ->> c, ''));
      IF jsonb_typeof(d -> c) IS DISTINCT FROM 'string' AND jsonb_typeof(d -> c) <> 'null' THEN
        errs := errs || public.reg_err_item('/data/' || c, 'invalid', 'Text.');
      ELSIF char_length(v) > 60 THEN
        errs := errs || public.reg_err_item('/data/' || c, 'too_long', 'At most 60 characters.');
      ELSIF v = '' THEN d := d - c;
      ELSE d := jsonb_set(d, ARRAY[c], to_jsonb(v));
      END IF;
    END IF;
  END LOOP;
  IF d ? 'ship_date' AND (jsonb_typeof(d -> 'ship_date') = 'null' OR btrim(coalesce(d ->> 'ship_date', '')) = '') THEN d := d - 'ship_date'; END IF;
  IF d ? 'parent_receipt_id' AND (jsonb_typeof(d -> 'parent_receipt_id') = 'null' OR btrim(coalesce(d ->> 'parent_receipt_id', '')) = '') THEN d := d - 'parent_receipt_id'; END IF;
  IF (d ? 'shipment_no' OR d ? 'invoice_no' OR d ? 'bol_awb_no' OR d ? 'ship_date' OR d ? 'parent_receipt_id' OR d ? 'is_retro') AND (NEW.record_type IS NULL OR NEW.record_type NOT IN ('pl', 'open')) THEN
    errs := errs || public.reg_err_item('/data/shipment_no', 'receipt_only', 'Only a receipt (PL or OPEN) carries shipment data.');
  END IF;
  IF d ? 'parent_receipt_id' AND NEW.record_type IN ('pl', 'open') THEN
    IF d ->> 'parent_receipt_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/parent_receipt_id', 'invalid', 'A receipt id.');
    ELSE
      par := (d ->> 'parent_receipt_id')::uuid;
      IF par = NEW.entity_id THEN
        errs := errs || public.reg_err_item('/data/parent_receipt_id', 'self_parent', 'A receipt cannot be its own parent.');
      ELSE
        SELECT * INTO p FROM public.register_records x
          WHERE x.register_key = 'warehouse' AND x.entity_id = par AND x.is_current AND x.state <> 'voided' AND x.record_type IN ('pl', 'open') AND public.app_region_read(x.is_global, x.region_id);
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/data/parent_receipt_id', 'parent_not_found', 'Not a receipt (PL or OPEN) that you can see.');
        ELSIF coalesce(p.data ->> 'parent_receipt_id', '') <> '' THEN
          errs := errs || public.reg_err_item('/data/parent_receipt_id', 'parent_is_part', 'That receipt is itself a part of another shipment. One level only.');
        ELSIF EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'warehouse' AND x.is_current AND x.state <> 'voided' AND x.data ->> 'parent_receipt_id' = NEW.entity_id::text) THEN
          errs := errs || public.reg_err_item('/data/parent_receipt_id', 'has_parts', 'This receipt already has parts, so it cannot be a part itself.');
        END IF;
      END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  cfg := public.wh_inbound_cfg();
  IF NEW.record_type IN ('pl', 'open') AND (cfg ->> 'enabled')::boolean THEN
    d := d || jsonb_build_object('inbound_status', CASE WHEN cardinality(public.wh_inbound_missing(d, cfg -> 'required')) = 0 THEN 'complete' ELSE 'incomplete' END);
  END IF;
  NEW.data := d;
  RETURN NEW;
END $$;
CREATE TRIGGER b_wh_inbound_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'warehouse') EXECUTE FUNCTION wh_inbound_rules();

CREATE OR REPLACE FUNCTION wh_inbound_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.inbound';
  RETURN public.wh_inbound_cfg() || jsonb_build_object(
    'fields', jsonb_build_array('shipment_no', 'invoice_no', 'bol_awb_no', 'ship_date'),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.inbound'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, required: [shipment_no | invoice_no | bol_awb_no | ship_date, ...]}.
CREATE OR REPLACE FUNCTION admin_set_wh_inbound(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; nxt jsonb; k text; c text; seen text[] := ARRAY[]::text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'required') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.')); END IF;
  IF jsonb_typeof(p_body -> 'required') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'required') > 4 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'required is a list of at most 4 field codes (it can be empty).'));
  END IF;
  FOR c IN SELECT jsonb_array_elements(p_body -> 'required')::text LOOP
    c := btrim(c, '"');
    IF c NOT IN ('shipment_no', 'invoice_no', 'bol_awb_no', 'ship_date') OR c = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'required holds each of shipment_no, invoice_no, bol_awb_no, ship_date at most once.'));
    END IF;
    seen := seen || c;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.inbound', '{"enabled": true, "required": ["shipment_no", "invoice_no", "bol_awb_no"]}'::jsonb, 'Warehouse inbound chain. Changed only through admin_set_wh_inbound.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.inbound' FOR UPDATE;
  cur := public.wh_inbound_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.inbound') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'required', p_body -> 'required');
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.inbound';
  PERFORM public.log_audit_write('wh_inbound_update', 'setting', 'warehouse.inbound', cur, nxt, btrim(p_reason));
  RETURN public.wh_inbound_state();
END $$;

-- The completeness report: current receipts (not voided) that miss a required field, newest first. Computed from the setting now, so a change of the setting shows
-- at once. Row-level security applies to the caller (SECURITY INVOKER): a user sees the receipts of the regions the register already shows.
CREATE OR REPLACE FUNCTION wh_inbound_report(p_site uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.wh_inbound_cfg(); lim int := least(greatest(coalesce(p_limit, 100), 1), 500); tot int; inc int; rows jsonb;
BEGIN
  SELECT count(*)::int, (count(*) FILTER (WHERE cardinality(public.wh_inbound_missing(r.data, cfg -> 'required')) > 0))::int INTO tot, inc
    FROM public.register_records r
   WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open') AND (p_site IS NULL OR r.site_id = p_site);
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.d DESC NULLS LAST, x.id), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id, 'record_type', r.record_type, 'state', r.state, 'site_id', r.site_id,
             'doc_no', r.data ->> 'doc_no', 'doc_date', r.data ->> 'doc_date', 'shipment_no', r.data ->> 'shipment_no', 'invoice_no', r.data ->> 'invoice_no',
             'bol_awb_no', r.data ->> 'bol_awb_no', 'parent_receipt_id', r.data ->> 'parent_receipt_id',
             'missing', to_jsonb(public.wh_inbound_missing(r.data, cfg -> 'required')))) AS j, r.data ->> 'doc_date' AS d, r.id
      FROM public.register_records r
     WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open') AND (p_site IS NULL OR r.site_id = p_site)
       AND cardinality(public.wh_inbound_missing(r.data, cfg -> 'required')) > 0
     ORDER BY r.data ->> 'doc_date' DESC NULLS LAST, r.id LIMIT lim) x;
  RETURN jsonb_build_object('enabled', (cfg ->> 'enabled')::boolean, 'required', cfg -> 'required', 'total', tot, 'incomplete', inc, 'items', rows);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_inbound_cfg()', 'wh_inbound_missing(jsonb, jsonb)', 'wh_inbound_rules()', 'wh_inbound_state()', 'admin_set_wh_inbound(jsonb, text, integer)', 'wh_inbound_report(uuid, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_inbound_state(), admin_set_wh_inbound(jsonb, text, integer), wh_inbound_report(uuid, integer) TO pmis_app;
  END IF;
END $$;

-- The key is declared in the central settings registry (9639), so completeness stays empty.
-- Guarded: on a fresh install this migration runs before the registry (9639) in lexical
-- order, so 9990_wh_inbound_registry_guard declares the key there; on an existing
-- install the insert below runs. Same row, same default; ON CONFLICT keeps the first.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.inbound', 'warehouse', 'object', '{"enabled": true, "required": ["shipment_no", "invoice_no", "bol_awb_no"]}'::jsonb, 'admin_set_wh_inbound', '/settings/registry', 'Warehouse inbound chain: shipment fields on a receipt (on by default, all optional) and which ones count as complete. Changed only through admin_set_wh_inbound (migration 3241).',
   'warehouse inbound shipment fields (3241): key seeded by its own migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","required"]}'::jsonb, '{"control":"json","section":"warehouse/inbound","label_en":"Warehouse inbound shipment fields","label_ar":"حقول شحنة الاستلام بالمخزن","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
$reg$;
  END IF;
END $$;
