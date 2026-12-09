-- 3550_wh_sscc_scan: warehouse inbound chain, GS1 SSCC pallet labels and scan-to-receive (Shipment > Order > Pallet > Carton > Item).
-- Mirror: db/sql/3550_wh_sscc_scan.sql (kept identical to apps/api/prisma/migrations/3550_wh_sscc_scan/migration.sql). Stacked on 3250 (packs and pallets) and 2450 (asset QR, scan page).
--
--   * A pallet is what the receipt lines already say: the distinct pallet_no of wh_line_packs (3250), a carton is pack_no, an item is the line. Nothing is typed twice:
--     wh_pallets_sync(movement) derives one wh_pallets row per pallet_no. A pallet_no that is already a valid 18-digit SSCC keeps it (manual entry stays a main path).
--   * SSCC: extension digit + GS1 company prefix (7 to 10 digits, from the setting) + serial reference + check digit = 18 digits. The serial reference comes from sequence
--     wh_sscc_serial_seq. A person can also assign a code by hand (an SSCC that a supplier already printed): check digit and uniqueness are checked, the old value is audited.
--   * Label print: wh_pallet_labels(movement, assign) returns the label data of every pallet (SSCC with its human-readable groups, the GS1 element string 00 + SSCC, the
--     pallet type, the receipt, shipment, BOL/AWB numbers, the cartons and items on it). The QR carries the SSCC, so the scan page and any 2D scanner find the pallet.
--   * Scan to receive: wh_pallet_find(code) finds a pallet by SSCC, pallet number, carton number or serial; wh_pallet_scan() logs one scan (pallet, carton or serial) against the
--     expected packs and says ok, duplicate or unknown; wh_pallet_receive() closes the pallet as received or as discrepancy with the missing and unexpected lists. A retro receipt
--     may carry its own received date. Receiving does NOT post stock: posting stays the normal approval of the receipt (no change to wh_create_movement or the approval).
--   * Setting warehouse.sscc (default OFF). Changed only through admin_set_wh_sscc (System Admin, reason, audited).
--   * Tables: wh_pallets, wh_pallet_scans. Closed (row level security, owner pmis_definer, no write grant to pmis_app); read under the movement's region rule.
--   * Permission: no new key. Writes need the warehouse create grant in the movement's region (as the gate log, 0851); reads need the region read right.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.sscc', '{"enabled": false, "company_prefix": "", "extension_digit": "0", "label_size": "a6", "show_contents": true, "scan_receive": false, "scan_serials": true, "scan_cartons": true, "manual_entry": true, "over_scan": "warn", "block_receive_with_gaps": false}'::jsonb,
        'Warehouse inbound chain: GS1 SSCC pallet labels and scan-to-receive (off by default). Changed only through admin_set_wh_sscc.', now())
ON CONFLICT (key) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS wh_sscc_serial_seq AS bigint MINVALUE 1 START 1 NO CYCLE;

CREATE TABLE IF NOT EXISTS wh_pallets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_id uuid NOT NULL REFERENCES wh_movements (id) ON DELETE CASCADE ON UPDATE CASCADE,
  site_id     uuid,
  region_id   integer NOT NULL,
  pallet_no   text NOT NULL,
  sscc        text,
  sscc_source text,
  status      text NOT NULL DEFAULT 'expected',
  label_count integer NOT NULL DEFAULT 0,
  last_label_at timestamptz,
  received_at timestamptz,
  received_by uuid,
  note        text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_pallets_no_chk CHECK (char_length(btrim(pallet_no)) BETWEEN 1 AND 60),
  CONSTRAINT wh_pallets_sscc_chk CHECK (sscc IS NULL OR (sscc ~ '^[0-9]{18}$' AND public.wh_sscc_ok(sscc))),
  CONSTRAINT wh_pallets_source_chk CHECK (sscc_source IS NULL OR sscc_source IN ('generated', 'entered', 'manual')),
  CONSTRAINT wh_pallets_status_chk CHECK (status IN ('expected', 'received', 'discrepancy')),
  CONSTRAINT wh_pallets_note_chk CHECK (note IS NULL OR char_length(note) <= 500),
  CONSTRAINT wh_pallets_movement_no_uq UNIQUE (movement_id, pallet_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS wh_pallets_sscc_uq ON wh_pallets (sscc) WHERE sscc IS NOT NULL;
CREATE INDEX IF NOT EXISTS wh_pallets_movement_idx ON wh_pallets (movement_id);

CREATE TABLE IF NOT EXISTS wh_pallet_scans (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pallet_id  uuid NOT NULL REFERENCES wh_pallets (id) ON DELETE CASCADE ON UPDATE CASCADE,
  region_id  integer NOT NULL,
  kind       text NOT NULL,
  value      text NOT NULL,
  result     text NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wh_pallet_scans_kind_chk CHECK (kind IN ('pallet', 'carton', 'serial')),
  CONSTRAINT wh_pallet_scans_result_chk CHECK (result IN ('ok', 'duplicate', 'unknown')),
  CONSTRAINT wh_pallet_scans_value_chk CHECK (char_length(btrim(value)) BETWEEN 1 AND 200)
);
CREATE INDEX IF NOT EXISTS wh_pallet_scans_pallet_idx ON wh_pallet_scans (pallet_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wh_pallets', 'wh_pallet_scans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (app_region_read(false, region_id))', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON %I', t);
    EXECUTE format('CREATE POLICY rls_definer ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON %I FROM pmis_app', t);
      EXECUTE format('GRANT SELECT ON %I TO pmis_app', t);
    END IF;
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE wh_sscc_serial_seq TO pmis_definer;

-- 1. Setting reader and writer.
CREATE OR REPLACE FUNCTION wh_sscc_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH v AS (SELECT coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'warehouse.sscc'), '{}'::jsonb) AS j)
  SELECT jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(v.j -> 'enabled') = 'boolean' THEN (v.j ->> 'enabled')::boolean END, false),
    'company_prefix', coalesce(CASE WHEN jsonb_typeof(v.j -> 'company_prefix') = 'string' THEN v.j ->> 'company_prefix' END, ''),
    'extension_digit', coalesce(CASE WHEN jsonb_typeof(v.j -> 'extension_digit') = 'string' THEN v.j ->> 'extension_digit' END, '0'),
    'label_size', coalesce(CASE WHEN jsonb_typeof(v.j -> 'label_size') = 'string' THEN v.j ->> 'label_size' END, 'a6'),
    'show_contents', coalesce(CASE WHEN jsonb_typeof(v.j -> 'show_contents') = 'boolean' THEN (v.j ->> 'show_contents')::boolean END, true),
    'scan_receive', coalesce(CASE WHEN jsonb_typeof(v.j -> 'scan_receive') = 'boolean' THEN (v.j ->> 'scan_receive')::boolean END, false),
    'scan_serials', coalesce(CASE WHEN jsonb_typeof(v.j -> 'scan_serials') = 'boolean' THEN (v.j ->> 'scan_serials')::boolean END, true),
    'scan_cartons', coalesce(CASE WHEN jsonb_typeof(v.j -> 'scan_cartons') = 'boolean' THEN (v.j ->> 'scan_cartons')::boolean END, true),
    'manual_entry', coalesce(CASE WHEN jsonb_typeof(v.j -> 'manual_entry') = 'boolean' THEN (v.j ->> 'manual_entry')::boolean END, true),
    'over_scan', coalesce(CASE WHEN jsonb_typeof(v.j -> 'over_scan') = 'string' THEN v.j ->> 'over_scan' END, 'warn'),
    'block_receive_with_gaps', coalesce(CASE WHEN jsonb_typeof(v.j -> 'block_receive_with_gaps') = 'boolean' THEN (v.j ->> 'block_receive_with_gaps')::boolean END, false))
  FROM v
$$;

CREATE OR REPLACE FUNCTION wh_sscc_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.sscc';
  RETURN public.wh_sscc_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.sscc'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: every field of the setting (see the header). company_prefix is empty or 7 to 10 digits; extension_digit is one digit; label_size a6 | a5 | a4 | l100x150;
-- over_scan warn | block (a carton or serial that is not on the pallet is only noted, or refused).
CREATE OR REPLACE FUNCTION admin_set_wh_sscc(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; b text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'company_prefix', 'extension_digit', 'label_size', 'show_contents', 'scan_receive', 'scan_serials', 'scan_cartons', 'manual_entry', 'over_scan', 'block_receive_with_gaps') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40)));
    END IF;
  END LOOP;
  FOREACH b IN ARRAY ARRAY['enabled', 'show_contents', 'scan_receive', 'scan_serials', 'scan_cartons', 'manual_entry', 'block_receive_with_gaps'] LOOP
    IF jsonb_typeof(p_body -> b) IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', b || ' is true or false.')); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'company_prefix') IS DISTINCT FROM 'string' OR (p_body ->> 'company_prefix') !~ '^([0-9]{7,10})?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The company prefix is empty or 7 to 10 digits.'));
  END IF;
  IF jsonb_typeof(p_body -> 'extension_digit') IS DISTINCT FROM 'string' OR (p_body ->> 'extension_digit') !~ '^[0-9]$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The extension digit is one digit.'));
  END IF;
  IF (p_body ->> 'label_size') IS NULL OR (p_body ->> 'label_size') NOT IN ('a6', 'a5', 'a4', 'l100x150') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'label_size is a6, a5, a4 or l100x150.'));
  END IF;
  IF (p_body ->> 'over_scan') IS NULL OR (p_body ->> 'over_scan') NOT IN ('warn', 'block') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'over_scan is warn or block.'));
  END IF;
  IF (p_body ->> 'enabled')::boolean AND (p_body ->> 'company_prefix') = '' THEN
    -- labels with a code printed by the supplier need no prefix, but a generated code does: allowed, generating is refused until a prefix is set.
    NULL;
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.sscc', '{"enabled": false}'::jsonb, 'Warehouse SSCC pallet labels and scan-to-receive. Changed only through admin_set_wh_sscc.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.sscc' FOR UPDATE;
  cur := public.wh_sscc_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.sscc') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'company_prefix', p_body ->> 'company_prefix', 'extension_digit', p_body ->> 'extension_digit',
    'label_size', p_body ->> 'label_size', 'show_contents', (p_body ->> 'show_contents')::boolean, 'scan_receive', (p_body ->> 'scan_receive')::boolean,
    'scan_serials', (p_body ->> 'scan_serials')::boolean, 'scan_cartons', (p_body ->> 'scan_cartons')::boolean, 'manual_entry', (p_body ->> 'manual_entry')::boolean,
    'over_scan', p_body ->> 'over_scan', 'block_receive_with_gaps', (p_body ->> 'block_receive_with_gaps')::boolean);
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.sscc';
  PERFORM public.log_audit_write('wh_sscc_update', 'setting', 'warehouse.sscc', cur, nxt, btrim(p_reason));
  RETURN public.wh_sscc_state();
END $$;

-- 2. SSCC helpers. The check digit is the GS1 mod-10 of the first 17 digits.
CREATE OR REPLACE FUNCTION wh_sscc_check(p17 text) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE s int := 0; i int;
BEGIN
  IF p17 IS NULL OR p17 !~ '^[0-9]{17}$' THEN RETURN NULL; END IF;
  FOR i IN 1..17 LOOP s := s + substr(p17, i, 1)::int * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END; END LOOP;
  RETURN (10 - s % 10) % 10;
END $$;

-- The code a scanner or a person gives, reduced to the bare 18 digits when it is an SSCC: "(00) 1 2345678 ...", "00" + 18 digits, or the address on the QR.
CREATE OR REPLACE FUNCTION wh_sscc_clean(p text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE d text;
BEGIN
  IF p IS NULL THEN RETURN NULL; END IF;
  d := regexp_replace(regexp_replace(p, '^.*/warehouse/pallet/', ''), '[^0-9]', '', 'g');
  IF d ~ '^00[0-9]{18}$' THEN d := substr(d, 3); END IF;
  IF d ~ '^[0-9]{18}$' AND public.wh_sscc_ok(d) THEN RETURN d; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION wh_sscc_human(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p ~ '^[0-9]{18}$' THEN '(00) ' || substr(p, 1, 1) || ' ' || substr(p, 2, 7) || ' ' || substr(p, 9, 9) || ' ' || substr(p, 18, 1) ELSE p END
$$;

-- Next generated SSCC from the setting. Refused while the company prefix is empty.
CREATE OR REPLACE FUNCTION wh_sscc_next() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.wh_sscc_cfg(); pre text := cfg ->> 'company_prefix'; w int; n bigint; base text;
BEGIN
  IF pre = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Set the GS1 company prefix in Settings before codes are generated.')); END IF;
  w := 16 - char_length(pre);
  LOOP
    n := nextval('public.wh_sscc_serial_seq');
    IF char_length(n::text) > w THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The serial range of this company prefix is used up.')); END IF;
    base := (cfg ->> 'extension_digit') || pre || lpad(n::text, w, '0');
    base := base || public.wh_sscc_check(base)::text;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.wh_pallets p WHERE p.sscc = base);
  END LOOP;
  RETURN base;
END $$;

CREATE OR REPLACE FUNCTION wh_sscc_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.wh_sscc_cfg() ->> 'enabled')::boolean THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Pallet labels and scanning are off (Settings > Warehouse).')); END IF;
END $$;

-- 3. Derive the pallets of a receipt from its packs (no double entry). Safe to call again: it only adds what is missing and fills a pallet type.
CREATE OR REPLACE FUNCTION wh_pallets_sync(p_movement uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.wh_movements%ROWTYPE; n int := 0; r record;
BEGIN
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = p_movement;
  IF NOT FOUND OR m.kind <> 'receipt' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Pallets belong to a receipt.')); END IF;
  FOR r IN SELECT DISTINCT btrim(k.pallet_no) AS pn FROM public.wh_movement_lines l JOIN public.wh_line_packs k ON k.line_id = l.id
            WHERE l.movement_id = m.id AND nullif(btrim(coalesce(k.pallet_no, '')), '') IS NOT NULL LOOP
    INSERT INTO public.wh_pallets (movement_id, site_id, region_id, pallet_no, sscc, sscc_source, created_by)
    VALUES (m.id, m.site_id, m.region_id, r.pn, public.wh_sscc_clean(r.pn), CASE WHEN public.wh_sscc_clean(r.pn) IS NOT NULL THEN 'entered' END, public.app_actor())
    ON CONFLICT (movement_id, pallet_no) DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- 4. Assign a code to one pallet: generated (p_sscc null) or by hand. Write grant of the movement's region, audited.
CREATE OR REPLACE FUNCTION wh_pallet_assign_sscc(p_pallet uuid, p_sscc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.wh_pallets%ROWTYPE; r public.wh_pallets%ROWTYPE; c text; clash uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.wh_sscc_require_on();
  SELECT * INTO o FROM public.wh_pallets WHERE id = p_pallet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown pallet.')); END IF;
  PERFORM public.reg_require_grant('warehouse', o.region_id, 'create');
  IF p_sscc IS NULL OR btrim(p_sscc) = '' THEN
    IF o.sscc IS NOT NULL THEN RETURN public.wh_pallet_json(o.id); END IF;
    c := public.wh_sscc_next();
    UPDATE public.wh_pallets SET sscc = c, sscc_source = 'generated' WHERE id = o.id RETURNING * INTO r;
  ELSE
    PERFORM public.calc_require_reason(p_reason);
    c := public.wh_sscc_clean(p_sscc);
    IF c IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An SSCC is 18 digits and the last one is the check digit.')); END IF;
    SELECT x.id INTO clash FROM public.wh_pallets x WHERE x.sscc = c AND x.id <> o.id;
    IF clash IS NOT NULL THEN PERFORM public.wf_err('duplicate', jsonb_build_object('existing_id', clash, 'detail', 'That SSCC is already on another pallet.')); END IF;
    UPDATE public.wh_pallets SET sscc = c, sscc_source = 'manual' WHERE id = o.id RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('wh_pallet_sscc', 'wh_pallet', o.id::text, jsonb_build_object('sscc', o.sscc), jsonb_build_object('sscc', r.sscc, 'source', r.sscc_source), nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN public.wh_pallet_json(r.id);
END $$;

-- 5. One pallet as JSON: its identity, its status, its cartons and items (from the packs), and how many scans are in.
CREATE OR REPLACE FUNCTION wh_pallet_json(p_pallet uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: a signed-in actor (the door is granted to pmis_app); the region read right below still decides which pallet is shown.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', p.id, 'movement_id', p.movement_id, 'entity_id', m.entity_id, 'record_type', m.record_type, 'doc_no', m.doc_no, 'site_id', p.site_id, 'pallet_no', p.pallet_no,
    'sscc', p.sscc, 'sscc_human', public.wh_sscc_human(p.sscc), 'gs1', CASE WHEN p.sscc IS NULL THEN NULL ELSE '(00)' || p.sscc END, 'sscc_source', p.sscc_source,
    'status', p.status, 'label_count', p.label_count, 'received_at', p.received_at, 'note', p.note,
    'pallet_type', (SELECT max(k.pallet_type) FROM public.wh_movement_lines l JOIN public.wh_line_packs k ON k.line_id = l.id WHERE l.movement_id = p.movement_id AND btrim(k.pallet_no) = p.pallet_no),
    'shipment_no', r.data ->> 'shipment_no', 'bol_awb_no', r.data ->> 'bol_awb_no', 'invoice_no', r.data ->> 'invoice_no', 'is_retro', (r.data ->> 'is_retro') = 'true',
    'cartons', (SELECT coalesce(jsonb_agg(DISTINCT nullif(btrim(coalesce(k.pack_no, '')), '')) FILTER (WHERE nullif(btrim(coalesce(k.pack_no, '')), '') IS NOT NULL), '[]'::jsonb)
                  FROM public.wh_movement_lines l JOIN public.wh_line_packs k ON k.line_id = l.id WHERE l.movement_id = p.movement_id AND btrim(k.pallet_no) = p.pallet_no),
    'items', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('item_id', i.id, 'item_code', i.item_code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                'qty', x.q, 'cartons', x.cartons, 'serial_count', x.sn))), '[]'::jsonb)
                FROM (SELECT l.item_id, coalesce(sum(coalesce(k.qty, CASE WHEN l.packs_n = 1 THEN l.qty END)), 0) AS q,
                             count(DISTINCT nullif(btrim(coalesce(k.pack_no, '')), ''))::int AS cartons, coalesce(sum(cardinality(k.serials)), 0)::int AS sn
                        FROM (SELECT ll.*, (SELECT count(*) FROM public.wh_line_packs z WHERE z.line_id = ll.id) AS packs_n FROM public.wh_movement_lines ll WHERE ll.movement_id = p.movement_id) l
                        JOIN public.wh_line_packs k ON k.line_id = l.id WHERE btrim(k.pallet_no) = p.pallet_no GROUP BY l.item_id) x
                JOIN public.warehouse_items i ON i.id = x.item_id),
    'scans', (SELECT jsonb_build_object('ok', count(*) FILTER (WHERE s.result = 'ok'), 'duplicate', count(*) FILTER (WHERE s.result = 'duplicate'), 'unknown', count(*) FILTER (WHERE s.result = 'unknown'))
                FROM public.wh_pallet_scans s WHERE s.pallet_id = p.id)))
    FROM public.wh_pallets p JOIN public.wh_movements m ON m.id = p.movement_id LEFT JOIN public.register_records r ON r.id = m.record_id
   WHERE p.id = p_pallet AND public.app_region_read(false, p.region_id));
END $$;

-- 6. The labels of a receipt. p_assign true: give every pallet without a code one (write grant) and count one print. p_assign false: read only.
CREATE OR REPLACE FUNCTION wh_pallet_labels(p_movement uuid, p_assign boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.wh_movements%ROWTYPE; p record; out_ jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.wh_sscc_require_on();
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = p_movement;
  IF NOT FOUND OR NOT public.app_region_read(false, m.region_id) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown receipt.')); END IF;
  IF p_assign THEN PERFORM public.reg_require_grant('warehouse', m.region_id, 'create'); END IF;
  PERFORM public.wh_pallets_sync(m.id);
  FOR p IN SELECT * FROM public.wh_pallets WHERE movement_id = m.id ORDER BY pallet_no LOOP
    IF p_assign THEN
      IF p.sscc IS NULL THEN PERFORM public.wh_pallet_assign_sscc(p.id, NULL, NULL); END IF;
      UPDATE public.wh_pallets SET label_count = label_count + 1, last_label_at = clock_timestamp() WHERE id = p.id;
    END IF;
    out_ := out_ || public.wh_pallet_json(p.id);
  END LOOP;
  IF p_assign AND jsonb_array_length(out_) > 0 THEN
    PERFORM public.log_audit_write('wh_pallet_labels', 'wh_movement', m.id::text, NULL, jsonb_build_object('pallets', jsonb_array_length(out_)), NULL);
  END IF;
  RETURN jsonb_build_object('movement_id', m.id, 'doc_no', m.doc_no, 'size', public.wh_sscc_cfg() ->> 'label_size', 'show_contents', (public.wh_sscc_cfg() ->> 'show_contents')::boolean, 'items', out_);
END $$;

-- 7. Find a pallet by what a scanner reads: an SSCC (bare, with the (00) group or as the label address), a pallet number, a carton number or a serial.
CREATE OR REPLACE FUNCTION wh_pallet_find(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c text := btrim(coalesce(p_code, '')); s text; pid uuid; via text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.wh_sscc_require_on();
  IF c = '' OR char_length(c) > 200 THEN RETURN NULL; END IF;
  s := public.wh_sscc_clean(c);
  IF s IS NOT NULL THEN SELECT p.id INTO pid FROM public.wh_pallets p WHERE p.sscc = s AND public.app_region_read(false, p.region_id); via := 'sscc'; END IF;
  IF pid IS NULL THEN
    SELECT p.id INTO pid FROM public.wh_pallets p WHERE lower(p.pallet_no) = lower(c) AND public.app_region_read(false, p.region_id) ORDER BY p.created_at DESC LIMIT 1; via := 'pallet_no';
  END IF;
  IF pid IS NULL THEN
    SELECT p.id INTO pid FROM public.wh_pallets p JOIN public.wh_movement_lines l ON l.movement_id = p.movement_id JOIN public.wh_line_packs k ON k.line_id = l.id AND btrim(k.pallet_no) = p.pallet_no
     WHERE public.app_region_read(false, p.region_id) AND (lower(btrim(coalesce(k.pack_no, ''))) = lower(c) OR EXISTS (SELECT 1 FROM unnest(k.serials) z WHERE lower(z) = lower(c)))
     ORDER BY p.created_at DESC LIMIT 1;
    via := 'carton_or_serial';
  END IF;
  IF pid IS NULL THEN RETURN NULL; END IF;
  RETURN public.wh_pallet_json(pid) || jsonb_build_object('found_by', via);
END $$;

-- 8. Expected and scanned lists of one pallet (cartons and serials), for the receive screen.
CREATE OR REPLACE FUNCTION wh_pallet_expected(p_pallet uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'cartons', (SELECT coalesce(jsonb_agg(DISTINCT nullif(btrim(coalesce(k.pack_no, '')), '')) FILTER (WHERE nullif(btrim(coalesce(k.pack_no, '')), '') IS NOT NULL), '[]'::jsonb)
                  FROM public.wh_pallets p JOIN public.wh_movement_lines l ON l.movement_id = p.movement_id JOIN public.wh_line_packs k ON k.line_id = l.id AND btrim(k.pallet_no) = p.pallet_no WHERE p.id = p_pallet),
    'serials', (SELECT coalesce(jsonb_agg(DISTINCT z), '[]'::jsonb) FROM public.wh_pallets p JOIN public.wh_movement_lines l ON l.movement_id = p.movement_id
                  JOIN public.wh_line_packs k ON k.line_id = l.id AND btrim(k.pallet_no) = p.pallet_no CROSS JOIN LATERAL unnest(k.serials) z WHERE p.id = p_pallet),
    'scanned', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'value', s.value, 'result', s.result, 'at', s.created_at) ORDER BY s.created_at), '[]'::jsonb) FROM public.wh_pallet_scans s WHERE s.pallet_id = p_pallet))
   WHERE EXISTS (SELECT 1 FROM public.wh_pallets p WHERE p.id = p_pallet AND public.app_region_read(false, p.region_id))
$$;

-- 9. One scan against a pallet. kind: pallet (the SSCC itself), carton, serial. Result: ok (expected, first time), duplicate (already scanned), unknown (not on this pallet;
-- refused when over_scan is block). Only while the pallet is not yet received. Write grant of the region.
CREATE OR REPLACE FUNCTION wh_pallet_scan(p_pallet uuid, p_kind text, p_value text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.wh_pallets%ROWTYPE; cfg jsonb := public.wh_sscc_cfg(); v text := btrim(coalesce(p_value, '')); res text; exp jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.wh_sscc_require_on();
  IF NOT (cfg ->> 'scan_receive')::boolean THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Scan to receive is off (Settings > Warehouse).')); END IF;
  IF p_kind NOT IN ('pallet', 'carton', 'serial') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'kind is pallet, carton or serial.')); END IF;
  IF p_kind = 'carton' AND NOT (cfg ->> 'scan_cartons')::boolean THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Carton scanning is off.')); END IF;
  IF p_kind = 'serial' AND NOT (cfg ->> 'scan_serials')::boolean THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Serial scanning is off.')); END IF;
  IF char_length(v) NOT BETWEEN 1 AND 200 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The scanned value is 1 to 200 characters.')); END IF;
  SELECT * INTO p FROM public.wh_pallets WHERE id = p_pallet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown pallet.')); END IF;
  PERFORM public.reg_require_grant('warehouse', p.region_id, 'create');
  IF p.status <> 'expected' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This pallet is already closed as ' || p.status || '.')); END IF;
  exp := public.wh_pallet_expected(p.id);
  IF p_kind = 'pallet' THEN
    res := CASE WHEN public.wh_sscc_clean(v) = p.sscc OR lower(v) = lower(p.pallet_no) THEN 'ok' ELSE 'unknown' END;
  ELSIF p_kind = 'carton' THEN
    res := CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(exp -> 'cartons') e WHERE lower(e) = lower(v)) THEN 'ok' ELSE 'unknown' END;
  ELSE
    res := CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(exp -> 'serials') e WHERE lower(e) = lower(v)) THEN 'ok' ELSE 'unknown' END;
  END IF;
  IF res = 'ok' AND EXISTS (SELECT 1 FROM public.wh_pallet_scans s WHERE s.pallet_id = p.id AND s.kind = p_kind AND lower(s.value) = lower(v) AND s.result = 'ok') THEN res := 'duplicate'; END IF;
  IF res = 'unknown' AND cfg ->> 'over_scan' = 'block' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'That ' || p_kind || ' is not on this pallet.'));
  END IF;
  INSERT INTO public.wh_pallet_scans (pallet_id, region_id, kind, value, result, created_by) VALUES (p.id, p.region_id, p_kind, v, res, public.app_actor());
  RETURN jsonb_build_object('result', res, 'pallet', public.wh_pallet_json(p.id), 'expected', public.wh_pallet_expected(p.id));
END $$;

-- 10. Close a pallet: received (everything expected was scanned, or nothing was expected) or discrepancy (missing or unexpected items, listed). A retro receipt may pass the
-- received date. block_receive_with_gaps refuses a close with missing serials unless p_accept_gaps is true (then it is a discrepancy). Does not post stock.
CREATE OR REPLACE FUNCTION wh_pallet_receive(p_pallet uuid, p_note text DEFAULT NULL, p_accept_gaps boolean DEFAULT false, p_received_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.wh_pallets%ROWTYPE; cfg jsonb := public.wh_sscc_cfg(); exp jsonb; miss_s jsonb; miss_c jsonb; extra int; st text; retro boolean; at_ timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.wh_sscc_require_on();
  IF NOT (cfg ->> 'scan_receive')::boolean THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Scan to receive is off (Settings > Warehouse).')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The note is at most 500 characters.')); END IF;
  SELECT * INTO p FROM public.wh_pallets WHERE id = p_pallet FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown pallet.')); END IF;
  PERFORM public.reg_require_grant('warehouse', p.region_id, 'create');
  IF p.status <> 'expected' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This pallet is already closed as ' || p.status || '.')); END IF;
  SELECT coalesce((r.data ->> 'is_retro') = 'true', false) INTO retro FROM public.wh_movements m LEFT JOIN public.register_records r ON r.id = m.record_id WHERE m.id = p.movement_id;
  IF p_received_at IS NOT NULL AND NOT retro THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A past received date is for a retro receipt only.')); END IF;
  IF p_received_at IS NOT NULL AND p_received_at > now() THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The received date cannot be in the future.')); END IF;
  at_ := coalesce(p_received_at, clock_timestamp());
  exp := public.wh_pallet_expected(p.id);
  miss_s := (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM jsonb_array_elements_text(exp -> 'serials') e
              WHERE (cfg ->> 'scan_serials')::boolean AND NOT EXISTS (SELECT 1 FROM public.wh_pallet_scans s WHERE s.pallet_id = p.id AND s.kind = 'serial' AND s.result = 'ok' AND lower(s.value) = lower(e)));
  miss_c := (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM jsonb_array_elements_text(exp -> 'cartons') e
              WHERE (cfg ->> 'scan_cartons')::boolean AND NOT EXISTS (SELECT 1 FROM public.wh_pallet_scans s WHERE s.pallet_id = p.id AND s.kind = 'carton' AND s.result = 'ok' AND lower(s.value) = lower(e)));
  extra := (SELECT count(*) FROM public.wh_pallet_scans s WHERE s.pallet_id = p.id AND s.result = 'unknown');
  st := CASE WHEN jsonb_array_length(miss_s) + jsonb_array_length(miss_c) + extra = 0 THEN 'received' ELSE 'discrepancy' END;
  IF st = 'discrepancy' AND (cfg ->> 'block_receive_with_gaps')::boolean AND NOT coalesce(p_accept_gaps, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Items are missing or unexpected. Close it with the gaps accepted, or scan the rest.',
      'missing_serials', miss_s, 'missing_cartons', miss_c, 'unexpected', extra));
  END IF;
  UPDATE public.wh_pallets SET status = st, received_at = at_, received_by = public.app_actor(), note = nullif(btrim(coalesce(p_note, '')), '') WHERE id = p.id;
  PERFORM public.log_audit_write('wh_pallet_receive', 'wh_pallet', p.id::text, jsonb_build_object('status', p.status),
    jsonb_build_object('status', st, 'sscc', p.sscc, 'pallet_no', p.pallet_no, 'missing_serials', miss_s, 'missing_cartons', miss_c, 'unexpected', extra, 'received_at', at_), nullif(btrim(coalesce(p_note, '')), ''));
  RETURN jsonb_build_object('pallet', public.wh_pallet_json(p.id), 'missing_serials', miss_s, 'missing_cartons', miss_c, 'unexpected', extra,
    'receipt', public.wh_receive_progress(p.movement_id));
END $$;

-- 11. Progress of one receipt: pallets expected / received / discrepancy, for the receipt and the shipment views.
CREATE OR REPLACE FUNCTION wh_receive_progress(p_movement uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('movement_id', p_movement, 'pallets', count(*)::int,
    'expected', (count(*) FILTER (WHERE p.status = 'expected'))::int, 'received', (count(*) FILTER (WHERE p.status = 'received'))::int,
    'discrepancy', (count(*) FILTER (WHERE p.status = 'discrepancy'))::int, 'complete', count(*) > 0 AND count(*) FILTER (WHERE p.status = 'expected') = 0)
    FROM public.wh_pallets p WHERE p.movement_id = p_movement AND public.app_region_read(false, p.region_id)
$$;

-- 12. The receipts that still wait for scanning (any pallet expected), newest first, for the mobile worklist. Read only.
CREATE OR REPLACE FUNCTION wh_receive_worklist(p_site uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(x.j ORDER BY x.d DESC NULLS LAST, x.mid), '[]'::jsonb)) FROM (
    SELECT jsonb_strip_nulls(jsonb_build_object('movement_id', m.id, 'entity_id', m.entity_id, 'doc_no', m.doc_no, 'site_id', m.site_id, 'shipment_no', r.data ->> 'shipment_no',
             'bol_awb_no', r.data ->> 'bol_awb_no', 'state', r.state, 'progress', public.wh_receive_progress(m.id))) AS j, m.doc_date::text AS d, m.id AS mid
      FROM public.wh_movements m LEFT JOIN public.register_records r ON r.id = m.record_id
     WHERE m.kind = 'receipt' AND (p_site IS NULL OR m.site_id = p_site) AND public.app_region_read(false, m.region_id)
       AND EXISTS (SELECT 1 FROM public.wh_pallets p WHERE p.movement_id = m.id AND p.status = 'expected')
     ORDER BY m.doc_date DESC NULLS LAST LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) x
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wh_sscc_cfg()', 'wh_sscc_state()', 'admin_set_wh_sscc(jsonb, text, integer)', 'wh_sscc_check(text)', 'wh_sscc_clean(text)', 'wh_sscc_human(text)', 'wh_sscc_next()',
    'wh_sscc_require_on()', 'wh_pallets_sync(uuid)', 'wh_pallet_assign_sscc(uuid, text, text)', 'wh_pallet_json(uuid)', 'wh_pallet_labels(uuid, boolean)', 'wh_pallet_find(text)',
    'wh_pallet_expected(uuid)', 'wh_pallet_scan(uuid, text, text)', 'wh_pallet_receive(uuid, text, boolean, timestamptz)', 'wh_receive_progress(uuid)', 'wh_receive_worklist(uuid, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_sscc_state(), admin_set_wh_sscc(jsonb, text, integer), wh_pallet_assign_sscc(uuid, text, text), wh_pallet_labels(uuid, boolean), wh_pallet_find(text),
      wh_pallet_scan(uuid, text, text), wh_pallet_receive(uuid, text, boolean, timestamptz), wh_receive_progress(uuid), wh_receive_worklist(uuid, integer), wh_pallet_json(uuid),
      wh_pallet_expected(uuid) TO pmis_app;
  END IF;
END $$;

-- 13. Data reset coverage (0152 pattern, as 0851): both tables go with the warehouse project data, before wh_movements, patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_pallet_scans''' IN def) = 0 THEN
    IF position('(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the wh_movements row was not found'; END IF;
    def := replace(def, '(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')',
      '(''wh_pallet_scans'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''wh_pallets'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']'')');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.wh_pallet_scans TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.wh_pallets TO pmis_reset_owner;

DO $$
DECLARE r record; def text; marker text := '''wh_movement_lines'', ''wh_movements'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''wh_pallet_scans''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''wh_pallet_scans'', ''wh_pallets'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the wh_movement_lines delete-order anchor was not found'; END IF;
END $$;
