-- 3250_wh_inbound_packing: warehouse inbound chain P2 + P3. Item variants as aliases of one primary item code, packs and pallets per receipt line, the serial
-- box number written from the pack, retro serials, and the shipment view with the parent / part roll-up.
-- Mirror: db/sql/3250_wh_inbound_packing.sql (kept identical to apps/api/prisma/migrations/3250_wh_inbound_packing/migration.sql). Stacked on P1 (migration 3240).
--
--   * One primary item code per stock (decision Q2). A variant of the item (a supplier or sub-type code) is an ALIAS of that item: warehouse_item_variants, one row
--     per written code, each pointing at one item. Stock, serials and movements stay on the item; a line may name the variant it arrived as (variant_code). A
--     variant code is unique across all items, so one written code never means two items. entity_aliases (0930) is not touched.
--   * Packs and pallets (decision Q4): wh_line_packs, 0..n rows per receipt line (PL / OPEN): pack_no, pallet_no (an 18-digit SSCC is checked, anything else is
--     free text), pallet_type, an optional quantity and optional serials of that pack. All optional. The line keeps its one row per item; a line can sit on
--     several pallets. Supplied in the line of POST /warehouse/movements as `packs: [...]` (or flat pack_no / pallet_no / pallet_type for one pack).
--   * warehouse_serials.box_no (dead column of 0025) is now written from the pack of the serial. warehouse_serials.is_retro marks a serial of a receipt entered
--     as retro (shipment before the system, P1 field is_retro).
--   * Retro serials (decision Q6): while the setting allows it, a retro receipt may carry fewer serials than units (or none); they are added later. Without the
--     retro mark the serial count rule is as before.
--   * Setting warehouse.packing: enabled (true), pallet_types (suggested list), retro_serials (true). Changed only through admin_set_wh_packing.
--   * Shipment view: wh_shipments() groups a parent receipt with its parts and rolls the totals (lines, quantity, packs, pallets, lines without packing) up to
--     the parent. wh_shipment(entity) is one shipment in full. Read only, row-level security applies (SECURITY INVOKER).
-- Nothing a user types is refused for missing data. Only wrong data is: a pack quantity above the line, a serial not on the line, a variant code that already
-- belongs to another item, a text over 60 characters.
-- Permission: no new key. The variants are written by admin_save_wh_item_variant, which needs the same right as the item master (warehouse_items edit). Variants are
-- read through wh_item_variants() (module view). Closed table: row level security, one policy for pmis_definer, no grant to pmis_app. wh_line_packs follows
-- wh_movement_lines exactly (select by the visibility of the movement, written only by the definer functions).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.packing', '{"enabled": true, "pallet_types": ["Wooden", "Plastic", "Metal", "Carton"], "retro_serials": true}'::jsonb,
        'Warehouse inbound chain: packs and pallets on receipt lines (on by default, all optional), the suggested pallet types, retro serials. Changed only through admin_set_wh_packing.', now())
ON CONFLICT (key) DO NOTHING;

-- 1. Variants (aliases of one item).
CREATE TABLE IF NOT EXISTS warehouse_item_variants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id    uuid NOT NULL REFERENCES warehouse_items (id) ON DELETE CASCADE ON UPDATE CASCADE,
  code       text NOT NULL,
  code_norm  text NOT NULL,
  label      text,
  is_active  boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT warehouse_item_variants_code_chk CHECK (char_length(btrim(code)) BETWEEN 1 AND 60 AND code_norm = public.alias_norm(code) AND code_norm <> ''),
  CONSTRAINT warehouse_item_variants_label_chk CHECK (label IS NULL OR char_length(label) <= 120),
  CONSTRAINT warehouse_item_variants_norm_uq UNIQUE (code_norm)
);
CREATE INDEX IF NOT EXISTS warehouse_item_variants_item_idx ON warehouse_item_variants (item_id);
ALTER TABLE warehouse_item_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_item_variants FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'warehouse_item_variants' AND policyname = 'warehouse_item_variants_door') THEN
    CREATE POLICY warehouse_item_variants_door ON warehouse_item_variants FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 2. Packs and pallets of a receipt line.
CREATE TABLE IF NOT EXISTS wh_line_packs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id     uuid NOT NULL REFERENCES wh_movement_lines (id) ON DELETE CASCADE ON UPDATE CASCADE,
  pack_no     text,
  pallet_no   text,
  pallet_type text,
  qty         numeric(14,3),
  serials     text[] NOT NULL DEFAULT ARRAY[]::text[],
  sort_order  integer NOT NULL DEFAULT 0,
  CONSTRAINT wh_line_packs_text_chk CHECK (char_length(coalesce(pack_no, '')) <= 60 AND char_length(coalesce(pallet_no, '')) <= 60 AND char_length(coalesce(pallet_type, '')) <= 60),
  CONSTRAINT wh_line_packs_qty_chk CHECK (qty IS NULL OR qty > 0)
);
CREATE INDEX IF NOT EXISTS wh_line_packs_line_idx ON wh_line_packs (line_id);
ALTER TABLE wh_line_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_line_packs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wh_line_packs' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON wh_line_packs FOR SELECT USING (EXISTS (SELECT 1 FROM wh_movement_lines l WHERE l.id = line_id));
    CREATE POLICY rls_seed_write ON wh_line_packs FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;
DROP TRIGGER IF EXISTS a_reg_backstop ON wh_line_packs;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON wh_line_packs FOR EACH ROW EXECUTE FUNCTION reg_backstop();

ALTER TABLE wh_movement_lines ADD COLUMN IF NOT EXISTS variant_code text;
ALTER TABLE wh_movement_lines DROP CONSTRAINT IF EXISTS wh_movement_lines_variant_chk;
ALTER TABLE wh_movement_lines ADD CONSTRAINT wh_movement_lines_variant_chk CHECK (variant_code IS NULL OR char_length(variant_code) BETWEEN 1 AND 60);
ALTER TABLE warehouse_serials ADD COLUMN IF NOT EXISTS is_retro boolean NOT NULL DEFAULT false;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_item_variants', 'wh_line_packs'] LOOP
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('REVOKE ALL ON %I FROM pmis_app', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('REVOKE ALL ON %I FROM sham_app', t); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT SELECT ON wh_line_packs TO pmis_app; END IF;
END $$;

-- 3. Settings reader and writer.
CREATE OR REPLACE FUNCTION wh_packing_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.packing'), true),
    'pallet_types', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'pallet_types') = 'array' THEN s.value -> 'pallet_types' END FROM public.settings s WHERE s.key = 'warehouse.packing'),
                             '["Wooden", "Plastic", "Metal", "Carton"]'::jsonb),
    'retro_serials', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'retro_serials') = 'boolean' THEN (s.value ->> 'retro_serials')::boolean END FROM public.settings s WHERE s.key = 'warehouse.packing'), true))
$$;

CREATE OR REPLACE FUNCTION wh_packing_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.packing';
  RETURN public.wh_packing_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.packing'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, pallet_types: [text, ...] (at most 30, each 1 to 40 characters, no repeats), retro_serials}.
CREATE OR REPLACE FUNCTION admin_set_wh_packing(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; v text; seen text[] := ARRAY[]::text[]; el jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'pallet_types', 'retro_serials') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_body -> 'retro_serials') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled and retro_serials are true or false.'));
  END IF;
  IF jsonb_typeof(p_body -> 'pallet_types') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'pallet_types') > 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'pallet_types is a list of at most 30 names (it can be empty).'));
  END IF;
  FOR el IN SELECT jsonb_array_elements(p_body -> 'pallet_types') LOOP
    IF jsonb_typeof(el) IS DISTINCT FROM 'string' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Each pallet type is text.')); END IF;
    v := btrim(el #>> '{}');
    IF char_length(v) NOT BETWEEN 1 AND 40 OR lower(v) = ANY (seen) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A pallet type is 1 to 40 characters and is listed once.')); END IF;
    seen := seen || lower(v);
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.packing', '{"enabled": true, "pallet_types": [], "retro_serials": true}'::jsonb, 'Warehouse inbound packing. Changed only through admin_set_wh_packing.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.packing' FOR UPDATE;
  cur := public.wh_packing_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.packing') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'retro_serials', (p_body ->> 'retro_serials')::boolean,
                            'pallet_types', (SELECT coalesce(jsonb_agg(to_jsonb(btrim(e #>> '{}'))), '[]'::jsonb) FROM jsonb_array_elements(p_body -> 'pallet_types') e));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.packing';
  PERFORM public.log_audit_write('wh_packing_update', 'setting', 'warehouse.packing', cur, nxt, btrim(p_reason));
  RETURN public.wh_packing_state();
END $$;

-- 4. Small helpers.
-- SSCC (GS1): 18 digits, the last is the mod-10 check digit. Anything that is not 18 digits is free text and passes.
CREATE OR REPLACE FUNCTION wh_sscc_ok(p text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE s int := 0; i int;
BEGIN
  IF p IS NULL OR p !~ '^[0-9]{18}$' THEN RETURN true; END IF;
  FOR i IN 1..17 LOOP s := s + substr(p, i, 1)::int * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END; END LOOP;
  RETURN (10 - s % 10) % 10 = substr(p, 18, 1)::int;
END $$;

-- True for a retro receipt while the setting allows retro serials.
CREATE OR REPLACE FUNCTION wh_retro_ok(p_data jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(p_data ->> 'is_retro', '') = 'true' AND (public.wh_packing_cfg() ->> 'retro_serials')::boolean
$$;

-- The box of a serial: its pack when a pack of the line lists it, else the one pack number of the line, else none.
CREATE OR REPLACE FUNCTION wh_serial_box(p_line uuid, p_serial text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT nullif(btrim(k.pack_no), '') FROM public.wh_line_packs k WHERE k.line_id = p_line AND p_serial = ANY (k.serials) ORDER BY k.sort_order LIMIT 1),
    (SELECT min(nullif(btrim(k.pack_no), '')) FROM public.wh_line_packs k WHERE k.line_id = p_line HAVING count(DISTINCT nullif(btrim(k.pack_no), '')) = 1))
$$;

-- 5. Packs and the variant of one line, called by wh_create_movement after the line row is inserted. ln is the line object of POST /warehouse/movements.
CREATE OR REPLACE FUNCTION wh_save_line_packing(p_movement uuid, p_item uuid, ln jsonb, p_idx integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  lid uuid; lq numeric; lsers text[]; kind_ text; cfg jsonb := public.wh_packing_cfg(); packs jsonb; pk jsonb; j int := 0; errs jsonb := '[]'::jsonb; f text; v text; tot numeric := 0;
  sers text[]; pq numeric; base text := '/lines/' || (p_idx - 1); other uuid;
BEGIN
  -- grant-gate: internal helper, called only by wh_save_movement (PERFORM) after that door's actor and right checks; not granted to pmis_app.
  v := btrim(coalesce(ln ->> 'variant_code', ''));
  IF NOT (ln ? 'packs' OR ln ? 'pack_no' OR ln ? 'pallet_no' OR ln ? 'pallet_type' OR v <> '') THEN RETURN; END IF;
  SELECT l.id, l.qty, l.serials, m.kind INTO lid, lq, lsers, kind_ FROM public.wh_movement_lines l JOIN public.wh_movements m ON m.id = l.movement_id WHERE l.movement_id = p_movement AND l.item_id = p_item;
  IF v <> '' THEN
    IF char_length(v) > 60 THEN errs := errs || public.reg_err_item(base || '/variant_code', 'too_long', 'At most 60 characters.');
    ELSE
      SELECT x.item_id INTO other FROM public.warehouse_item_variants x WHERE x.code_norm = public.alias_norm(v) AND x.is_active;
      IF other IS NOT NULL AND other <> p_item THEN errs := errs || public.reg_err_item(base || '/variant_code', 'variant_other_item', 'That variant code belongs to another item.'); END IF;
    END IF;
  END IF;
  IF (ln ? 'packs' OR ln ? 'pack_no' OR ln ? 'pallet_no' OR ln ? 'pallet_type') AND kind_ <> 'receipt' THEN
    errs := errs || public.reg_err_item(base || '/packs', 'receipt_only', 'Packs and pallets belong to a receipt (PL or OPEN).');
  END IF;
  IF jsonb_array_length(errs) = 0 AND (cfg ->> 'enabled')::boolean AND kind_ = 'receipt' THEN
    IF ln ? 'packs' AND jsonb_typeof(ln -> 'packs') <> 'null' THEN packs := ln -> 'packs';
    ELSIF ln ? 'pack_no' OR ln ? 'pallet_no' OR ln ? 'pallet_type' THEN
      packs := jsonb_build_array(jsonb_build_object('pack_no', ln -> 'pack_no', 'pallet_no', ln -> 'pallet_no', 'pallet_type', ln -> 'pallet_type'));
    ELSE packs := '[]'::jsonb;
    END IF;
    IF jsonb_typeof(packs) <> 'array' OR jsonb_array_length(packs) > 200 THEN errs := errs || public.reg_err_item(base || '/packs', 'invalid', 'A list of at most 200 packs.');
    ELSE
      FOR pk IN SELECT * FROM jsonb_array_elements(packs) LOOP
        IF jsonb_typeof(pk) <> 'object' THEN errs := errs || public.reg_err_item(base || '/packs/' || j, 'invalid', 'A pack is an object.'); j := j + 1; CONTINUE; END IF;
        FOREACH f IN ARRAY ARRAY['pack_no', 'pallet_no', 'pallet_type'] LOOP
          IF pk ? f AND jsonb_typeof(pk -> f) NOT IN ('string', 'null') THEN errs := errs || public.reg_err_item(base || '/packs/' || j || '/' || f, 'invalid', 'Text.');
          ELSIF char_length(btrim(coalesce(pk ->> f, ''))) > 60 THEN errs := errs || public.reg_err_item(base || '/packs/' || j || '/' || f, 'too_long', 'At most 60 characters.');
          END IF;
        END LOOP;
        pq := NULL;
        IF pk ? 'qty' AND jsonb_typeof(pk -> 'qty') <> 'null' THEN
          IF coalesce(pk ->> 'qty', '') !~ '^[0-9]+(\.[0-9]{1,3})?$' OR (pk ->> 'qty')::numeric <= 0 THEN errs := errs || public.reg_err_item(base || '/packs/' || j || '/qty', 'invalid', 'A number above zero.');
          ELSE pq := (pk ->> 'qty')::numeric; tot := tot + pq; END IF;
        END IF;
        sers := CASE WHEN pk ? 'serials' AND jsonb_typeof(pk -> 'serials') = 'array' THEN ARRAY(SELECT btrim(x) FROM jsonb_array_elements_text(pk -> 'serials') x) ELSE ARRAY[]::text[] END;
        IF EXISTS (SELECT 1 FROM unnest(sers) s WHERE NOT (s = ANY (lsers))) THEN errs := errs || public.reg_err_item(base || '/packs/' || j || '/serials', 'serial_not_on_line', 'A serial of the pack is not a serial of the line.'); END IF;
        IF jsonb_array_length(errs) = 0 THEN
          INSERT INTO public.wh_line_packs (line_id, pack_no, pallet_no, pallet_type, qty, serials, sort_order)
          VALUES (lid, nullif(btrim(coalesce(pk ->> 'pack_no', '')), ''), nullif(btrim(coalesce(pk ->> 'pallet_no', '')), ''), nullif(btrim(coalesce(pk ->> 'pallet_type', '')), ''), pq, sers, j + 1);
        END IF;
        j := j + 1;
      END LOOP;
      IF tot > lq THEN errs := errs || public.reg_err_item(base || '/packs', 'pack_qty_above_line', 'The pack quantities add up to more than the line quantity (' || lq || ').'); END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
END $$;

-- 6. Patch wh_create_movement (variant_code on the line, packs after it, retro serial rule) and wh_on_state (box_no and is_retro on the serial) in place.
-- Single-line anchors, each checked: a missing anchor stops the migration.
DO $$
DECLARE def text; a1 text; a2 text; a3 text; a4 text; r text; a text;
BEGIN
  def := pg_get_functiondef('public.wh_create_movement(text, uuid, jsonb, jsonb)'::regprocedure);
  IF position('wh_save_line_packing' IN def) = 0 THEN
    a1 := 'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order)';
    a2 := 'VALUES (mid, iid, q, qa, ln ->> ''condition'', sers, i);';
    a3 := 'IF it.serialised AND p_record_type <> ''open'' AND kind_ <> ''adjustment'' AND cardinality(sers) <> q THEN';
    FOREACH a IN ARRAY ARRAY[a1, a2, a3] LOOP
      IF position(a IN def) = 0 THEN RAISE EXCEPTION 'wh_create_movement: anchor not found: %', left(a, 60); END IF;
    END LOOP;
    def := replace(def, a1, 'INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, serials, sort_order, variant_code)');
    def := replace(def, a2, 'VALUES (mid, iid, q, qa, ln ->> ''condition'', sers, i, nullif(btrim(coalesce(ln ->> ''variant_code'', '''')), ''''));' || E'\n    PERFORM public.wh_save_line_packing(mid, iid, ln, i);');
    def := replace(def, a3, 'IF it.serialised AND p_record_type <> ''open'' AND kind_ <> ''adjustment'' AND cardinality(sers) <> q AND NOT public.wh_retro_ok(rec.data) THEN');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.wh_on_state()'::regprocedure);
  IF position('wh_serial_box' IN def) = 0 THEN
    a4 := 'INSERT INTO public.warehouse_serials (item_id, serial_no, pl_invoice_no, status, is_global) SELECT ln.item_id, s, doc, ''In Stock'', true FROM unnest(ln.serials) s;';
    IF position(a4 IN def) = 0 THEN RAISE EXCEPTION 'wh_on_state: anchor not found'; END IF;
    def := replace(def, a4, 'INSERT INTO public.warehouse_serials (item_id, serial_no, pl_invoice_no, box_no, is_retro, status, is_global) SELECT ln.item_id, s, doc, public.wh_serial_box(ln.id, s), coalesce(NEW.data ->> ''is_retro'', '''') = ''true'', ''In Stock'', true FROM unnest(ln.serials) s;');
    EXECUTE def;
  END IF;
END $$;

-- 7. Variants: read, save, find.
CREATE OR REPLACE FUNCTION wh_item_variants(p_item uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE flt int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  flt := public.app_actor_region_filter('warehouse', 'view');
  IF flt IS NOT NULL AND cardinality(flt) = 0 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', v.id, 'item_id', v.item_id, 'item_code', i.item_code, 'code', v.code, 'label', v.label, 'is_active', v.is_active))
                          ORDER BY i.item_code, v.code) FROM public.warehouse_item_variants v JOIN public.warehouse_items i ON i.id = v.item_id WHERE p_item IS NULL OR v.item_id = p_item), '[]'::jsonb);
END $$;

-- Add or change one variant of an item. Hide, never delete: is_active = false switches it off. The same right as the item master.
CREATE OR REPLACE FUNCTION admin_save_wh_item_variant(p_item uuid, p_code text, p_label text, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c text := btrim(coalesce(p_code, '')); n text; o public.warehouse_item_variants%ROWTYPE; r public.warehouse_item_variants%ROWTYPE; clash uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown item.')); END IF;
  IF char_length(c) NOT BETWEEN 1 AND 60 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The variant code is 1 to 60 characters.')); END IF;
  IF p_label IS NOT NULL AND char_length(p_label) > 120 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The label is at most 120 characters.')); END IF;
  n := public.alias_norm(c);
  IF n = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The variant code needs letters or digits.')); END IF;
  SELECT i.id INTO clash FROM public.warehouse_items i WHERE public.alias_norm(i.item_code) = n AND i.id <> p_item;
  IF clash IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That code is the primary code of another item.')); END IF;
  SELECT * INTO o FROM public.warehouse_item_variants WHERE code_norm = n FOR UPDATE;
  IF FOUND AND o.item_id <> p_item THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That variant code already belongs to another item.')); END IF;
  IF FOUND THEN
    UPDATE public.warehouse_item_variants SET code = c, label = nullif(btrim(coalesce(p_label, '')), ''), is_active = coalesce(p_active, true), updated_by = public.app_actor(), updated_at = clock_timestamp()
      WHERE id = o.id RETURNING * INTO r;
  ELSE
    INSERT INTO public.warehouse_item_variants (item_id, code, code_norm, label, is_active, updated_by) VALUES (p_item, c, n, nullif(btrim(coalesce(p_label, '')), ''), coalesce(p_active, true), public.app_actor()) RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('wh_item_variant_save', 'warehouse_item', p_item::text, CASE WHEN o.id IS NULL THEN NULL ELSE to_jsonb(o) END, to_jsonb(r), btrim(p_reason));
  RETURN jsonb_strip_nulls(jsonb_build_object('id', r.id, 'item_id', r.item_id, 'code', r.code, 'label', r.label, 'is_active', r.is_active));
END $$;

-- The item a written code means: the primary item code first, then an active variant. NULL when unknown. For the import and the receipt form.
CREATE OR REPLACE FUNCTION wh_item_find(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n text := public.alias_norm(coalesce(p_code, '')); r jsonb; flt int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  flt := public.app_actor_region_filter('warehouse', 'view');
  IF (flt IS NOT NULL AND cardinality(flt) = 0) OR n = '' THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('item_id', i.id, 'item_code', i.item_code, 'via', 'code') INTO r FROM public.warehouse_items i WHERE public.alias_norm(i.item_code) = n LIMIT 1;
  IF r IS NULL THEN
    SELECT jsonb_build_object('item_id', i.id, 'item_code', i.item_code, 'via', 'variant', 'variant_code', v.code) INTO r
      FROM public.warehouse_item_variants v JOIN public.warehouse_items i ON i.id = v.item_id WHERE v.code_norm = n AND v.is_active;
  END IF;
  RETURN r;
END $$;

-- 8. The shipment view (P3). A shipment is a parent receipt plus the receipts that name it. A receipt with no parent and no parts is a shipment of one.
-- Totals per member and rolled up to the parent. Read only; row-level security of the register and the movements applies to the caller.
CREATE OR REPLACE FUNCTION wh_shipments(p_site uuid DEFAULT NULL, p_q text DEFAULT NULL, p_entity uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 500); q text := nullif(btrim(coalesce(p_q, '')), ''); rows jsonb;
BEGIN
  WITH rc AS (
    SELECT r.entity_id, r.id AS record_id, r.record_type, r.state, r.site_id, r.data,
           CASE WHEN r.data ->> 'parent_receipt_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r.data ->> 'parent_receipt_id')::uuid END AS parent
      FROM public.register_records r
     WHERE r.register_key = 'warehouse' AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open') AND (p_site IS NULL OR r.site_id = p_site)),
  grp AS (SELECT c.entity_id AS root, c.entity_id AS member FROM rc c WHERE c.parent IS NULL OR NOT EXISTS (SELECT 1 FROM rc p WHERE p.entity_id = c.parent)
          UNION ALL SELECT c.parent, c.entity_id FROM rc c WHERE c.parent IS NOT NULL AND EXISTS (SELECT 1 FROM rc p WHERE p.entity_id = c.parent)),
  ml AS (SELECT m.entity_id, count(l.id)::int AS lines, coalesce(sum(l.qty), 0) AS qty,
                (count(l.id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.wh_line_packs k WHERE k.line_id = l.id)))::int AS lines_no_packing
           FROM public.wh_movements m LEFT JOIN public.wh_movement_lines l ON l.movement_id = m.id WHERE m.entity_id IN (SELECT entity_id FROM rc) GROUP BY m.entity_id),
  mp AS (SELECT m.entity_id, count(DISTINCT nullif(k.pack_no, ''))::int AS packs, count(DISTINCT nullif(k.pallet_no, ''))::int AS pallets
           FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id JOIN public.wh_line_packs k ON k.line_id = l.id WHERE m.entity_id IN (SELECT entity_id FROM rc) GROUP BY m.entity_id),
  rl AS (SELECT g.root, coalesce(sum(ml.lines), 0)::int AS lines, coalesce(sum(ml.qty), 0) AS qty, coalesce(sum(ml.lines_no_packing), 0)::int AS lines_no_packing
           FROM grp g LEFT JOIN ml ON ml.entity_id = g.member GROUP BY g.root),
  rp AS (SELECT g.root, count(DISTINCT nullif(k.pack_no, ''))::int AS packs, count(DISTINCT nullif(k.pallet_no, ''))::int AS pallets
           FROM grp g JOIN public.wh_movements m ON m.entity_id = g.member JOIN public.wh_movement_lines l ON l.movement_id = m.id JOIN public.wh_line_packs k ON k.line_id = l.id GROUP BY g.root),
  sel AS (SELECT c.* FROM rc c WHERE c.entity_id IN (SELECT root FROM grp)
            AND (p_entity IS NULL OR c.entity_id = p_entity)
            AND (q IS NULL OR c.data ->> 'doc_no' ILIKE '%' || q || '%' OR c.data ->> 'shipment_no' ILIKE '%' || q || '%' OR c.data ->> 'invoice_no' ILIKE '%' || q || '%' OR c.data ->> 'bol_awb_no' ILIKE '%' || q || '%')
          ORDER BY c.data ->> 'doc_date' DESC NULLS LAST, c.entity_id LIMIT lim)
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'entity_id', s.entity_id, 'record_id', s.record_id, 'record_type', s.record_type, 'state', s.state, 'site_id', s.site_id,
      'doc_no', s.data ->> 'doc_no', 'doc_date', s.data ->> 'doc_date', 'shipment_no', s.data ->> 'shipment_no', 'invoice_no', s.data ->> 'invoice_no',
      'bol_awb_no', s.data ->> 'bol_awb_no', 'ship_date', s.data ->> 'ship_date', 'is_retro', (s.data ->> 'is_retro') = 'true', 'inbound_status', s.data ->> 'inbound_status',
      'own', jsonb_build_object('lines', coalesce(o.lines, 0), 'qty', coalesce(o.qty, 0), 'packs', coalesce(op.packs, 0), 'pallets', coalesce(op.pallets, 0), 'lines_no_packing', coalesce(o.lines_no_packing, 0)),
      'total', jsonb_build_object('lines', coalesce(t.lines, 0), 'qty', coalesce(t.qty, 0), 'packs', coalesce(tp.packs, 0), 'pallets', coalesce(tp.pallets, 0), 'lines_no_packing', coalesce(t.lines_no_packing, 0)),
      'parts', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', c.entity_id, 'record_id', c.record_id, 'state', c.state, 'doc_no', c.data ->> 'doc_no', 'doc_date', c.data ->> 'doc_date',
                   'shipment_no', c.data ->> 'shipment_no', 'invoice_no', c.data ->> 'invoice_no', 'bol_awb_no', c.data ->> 'bol_awb_no', 'inbound_status', c.data ->> 'inbound_status',
                   'lines', coalesce(cm.lines, 0), 'qty', coalesce(cm.qty, 0), 'packs', coalesce(cp.packs, 0), 'pallets', coalesce(cp.pallets, 0), 'lines_no_packing', coalesce(cm.lines_no_packing, 0)))
                   ORDER BY c.data ->> 'doc_date', c.entity_id)
                   FROM grp g JOIN rc c ON c.entity_id = g.member LEFT JOIN ml cm ON cm.entity_id = c.entity_id LEFT JOIN mp cp ON cp.entity_id = c.entity_id
                  WHERE g.root = s.entity_id AND g.member <> s.entity_id), '[]'::jsonb)))
      ORDER BY s.data ->> 'doc_date' DESC NULLS LAST, s.entity_id), '[]'::jsonb) INTO rows
    FROM sel s LEFT JOIN ml o ON o.entity_id = s.entity_id LEFT JOIN mp op ON op.entity_id = s.entity_id LEFT JOIN rl t ON t.root = s.entity_id LEFT JOIN rp tp ON tp.root = s.entity_id;
  RETURN jsonb_build_object('items', rows);
END $$;

-- 9. The packing report of one receipt line set: pallet numbers with a wrong SSCC check digit, for the completeness screens.
CREATE OR REPLACE FUNCTION wh_packing_problems(p_site uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(x.j ORDER BY x.d DESC NULLS LAST, x.pallet_no), '[]'::jsonb)) FROM (
    SELECT jsonb_build_object('entity_id', m.entity_id, 'doc_no', m.doc_no, 'item_id', l.item_id, 'pallet_no', k.pallet_no, 'problem', 'sscc_check_digit') AS j, m.doc_date::text AS d, k.pallet_no
      FROM public.wh_line_packs k JOIN public.wh_movement_lines l ON l.id = k.line_id JOIN public.wh_movements m ON m.id = l.movement_id
     WHERE NOT public.wh_sscc_ok(k.pallet_no) AND (p_site IS NULL OR m.site_id = p_site) ORDER BY m.doc_date DESC NULLS LAST LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) x
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_packing_cfg()', 'wh_packing_state()', 'admin_set_wh_packing(jsonb, text, integer)', 'wh_sscc_ok(text)', 'wh_retro_ok(jsonb)', 'wh_serial_box(uuid, text)',
    'wh_save_line_packing(uuid, uuid, jsonb, integer)', 'wh_item_variants(uuid)', 'admin_save_wh_item_variant(uuid, text, text, boolean, text)', 'wh_item_find(text)',
    'wh_shipments(uuid, text, uuid, integer)', 'wh_packing_problems(uuid, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_packing_state(), admin_set_wh_packing(jsonb, text, integer), wh_item_variants(uuid), admin_save_wh_item_variant(uuid, text, text, boolean, text),
      wh_item_find(text), wh_shipments(uuid, text, uuid, integer), wh_packing_problems(uuid, integer) TO pmis_app;
  END IF;
END $$;
-- ---------------------------------------------------------------------------------------------------------------------
-- wh_line_packs is a delete table of the warehouse part: the reset role reads it and empties it (SELECT and DELETE, the same
-- two privileges the reset framework gives every delete table), like wh_movement_lots before it (3822). Patched in place,
-- idempotent; the row text drifts through the deparse of every in-place patch, so the row is matched by its table name.
DO $$
DECLARE def text; row text; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_line_packs''' IN def) = 0 THEN
    SELECT count(*) INTO hits FROM regexp_matches(def, '\(''wh_movement_lines''[^)]*\)', 'g');
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one wh_movement_lines row to patch, found %', hits; END IF;
    SELECT (regexp_matches(def, '\(''wh_movement_lines''[^)]*\)'))[1] INTO row;
    def := replace(def, row, row || $q$, ('wh_line_packs', 'delete', 'warehouse', 'ARRAY[''warehouse'']')$q$);
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.wh_line_packs TO pmis_reset_owner;

-- warehouse_item_variants is KEEP: variant codes are aliases of the item master and stay with it (like
-- warehouse_item_suppliers, 1541).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''warehouse_item_variants''' IN def) = 0 THEN
    IF position('''warehouse_region_vendors''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_region_vendors''', '''warehouse_region_vendors'', ''warehouse_item_variants''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.warehouse_item_variants TO pmis_reset_owner;

-- The delete order of data_reset_core lists every table once, children before parents. wh_line_packs points at
-- wh_movement_lines (line_id), so it goes before it (the 3822 pattern; only the overload with the table list carries the anchor).
DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_line_packs''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_line_packs'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;
