-- 12226_site_sign_logistics (ISDP-04, contract 0.15.12226). Site Sign and site logistics: the signed receipt (POD) of a delivery note (DN)
-- at the site. The DN itself stays the existing warehouse issue movement (record_type te_dn/cw_dn, kind issue) - no parallel stock engine:
-- this migration only records what the site actually received against that DN, line by line (barcode/QR scan or typed item code),
-- with photos, the signer and signature, GPS with a geofence result against the site point, packaging condition, and the contract /
-- project / work-order references of the delivery. A short, damaged or over receipt, or a signing outside the geofence, is recorded
-- (never silently dropped) and notified through the one central notification engine (notify_emit).
-- Mirror: db/sql/12226_site_sign_logistics.sql (kept byte-identical).
--
--   1. Setting `warehouse.site_sign` (guarded key): enabled (default true), geofence_radius_m (300, 50..5000), require_signature
--      (true), require_photo (false), require_gps (false), allow_partial (true), allow_over_receipt (false), notify_discrepancy
--      (true), notify_outside_geofence (true), packaging_required (false). System Admin only, reason, step-up, If-Match, audited
--      (`site_sign_settings_update`); readable by every signed-in user (switches, no secret).
--   2. Tables site_sign_receipts + site_sign_lines (RLS: region read; writes only through site_sign_create, SECURITY DEFINER).
--      client_op_id is unique: an offline phone re-sending the same signing gets the same POD back, never a duplicate.
--   3. site_sign_create(jsonb): warehouse create right; the movement must be a posted DN of a site the caller can reach; lines must
--      belong to the DN; received quantities are checked against the DN (over-receipt refused unless the setting allows it, then
--      recorded as a discrepancy); status derived: signed | partial | discrepancy. Geofence: haversine distance to sites.latitude/
--      longitude, result inside | outside | no_gps (the qc_geofence precedent, radius from this setting). Audited
--      (`site_sign_create`). The after-insert trigger is the automation: central notifications on discrepancy / outside geofence /
--      signed POD, to the DN creator and the system admins, deduped by title.
--   4. Reads: site_sign_list(status, site) and site_sign_dn(movement) and site_sign_summary() (dashboard/report counts: pending
--      DNs, signed today, partial, discrepancy, outside geofence), SECURITY INVOKER so RLS and region rules apply to the caller.
-- No stock effect: quantities on hand keep moving through wh_movements only. No new permission key: the warehouse grant governs.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.site_sign',
        '{"version": 0, "enabled": true, "geofence_radius_m": 300, "require_signature": true, "require_photo": false, "require_gps": false, "allow_partial": true, "allow_over_receipt": false, "notify_discrepancy": true, "notify_outside_geofence": true, "packaging_required": false}'::jsonb,
        'Site Sign (ISDP-04): signed site receipt (POD) of a DN - switches, geofence radius, photo/signature/GPS requirements (see migration 12226).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DROP TRIGGER IF EXISTS b_settings_site_sign ON settings;
DROP TRIGGER IF EXISTS b_settings_site_sign_update ON settings;
DROP TRIGGER IF EXISTS b_settings_site_sign_delete ON settings;
CREATE TRIGGER b_settings_site_sign BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.site_sign') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_sign_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.site_sign' OR NEW.key = 'warehouse.site_sign') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_sign_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.site_sign') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE site_sign_receipts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pod_no            TEXT NOT NULL UNIQUE,
  movement_id       UUID NOT NULL REFERENCES wh_movements (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  site_id           UUID NOT NULL,
  region_id         INTEGER NOT NULL,
  dn_no             TEXT,
  procurement_order_id TEXT,
  contract_ref      TEXT CHECK (contract_ref IS NULL OR char_length(contract_ref) <= 120),
  project_ref       TEXT CHECK (project_ref IS NULL OR char_length(project_ref) <= 120),
  work_order_ref    TEXT CHECK (work_order_ref IS NULL OR char_length(work_order_ref) <= 120),
  status            TEXT NOT NULL CHECK (status IN ('signed', 'partial', 'discrepancy')),
  signer_name       TEXT NOT NULL CHECK (char_length(btrim(signer_name)) BETWEEN 1 AND 200),
  signer_role       TEXT CHECK (signer_role IS NULL OR char_length(signer_role) <= 120),
  signature_hash    TEXT CHECK (signature_hash IS NULL OR char_length(signature_hash) <= 128),
  signed_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  gps_lat           NUMERIC(10,7) CHECK (gps_lat IS NULL OR gps_lat BETWEEN -90 AND 90),
  gps_lon           NUMERIC(11,7) CHECK (gps_lon IS NULL OR gps_lon BETWEEN -180 AND 180),
  distance_m        NUMERIC(12,1),
  geofence_result   TEXT NOT NULL DEFAULT 'no_gps' CHECK (geofence_result IN ('inside', 'outside', 'no_gps')),
  geofence_radius_m INTEGER NOT NULL,
  packaging_condition TEXT CHECK (packaging_condition IS NULL OR packaging_condition IN ('good', 'damaged', 'opened', 'wet', 'missing')),
  packaging_note    TEXT CHECK (packaging_note IS NULL OR char_length(packaging_note) <= 1000),
  vehicle           TEXT CHECK (vehicle IS NULL OR char_length(vehicle) <= 80),
  driver            TEXT CHECK (driver IS NULL OR char_length(driver) <= 200),
  photos            JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(photos) = 'array' AND jsonb_array_length(photos) <= 20),
  note              TEXT CHECK (note IS NULL OR char_length(note) <= 2000),
  client_op_id      TEXT UNIQUE CHECK (client_op_id IS NULL OR char_length(client_op_id) BETWEEN 8 AND 80),
  offline_captured  BOOLEAN NOT NULL DEFAULT false,
  version           INTEGER NOT NULL DEFAULT 1,
  created_by        UUID,
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT site_sign_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
COMMENT ON TABLE site_sign_receipts IS 'Site Sign POD (ISDP-04, contract 0.15.12226): the signed receipt of a DN (wh_movements te_dn/cw_dn) at its site, with GPS geofence, packaging and contract/project/work-order references. No stock effect.';
CREATE INDEX site_sign_movement_idx ON site_sign_receipts (movement_id);
CREATE INDEX site_sign_site_idx ON site_sign_receipts (site_id, signed_at DESC);
CREATE INDEX site_sign_status_idx ON site_sign_receipts (status, signed_at DESC);
CREATE SEQUENCE site_sign_pod_seq;

CREATE TABLE site_sign_lines (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id    UUID NOT NULL REFERENCES site_sign_receipts (id) ON DELETE CASCADE ON UPDATE CASCADE,
  item_id       UUID NOT NULL REFERENCES warehouse_items (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  expected_qty  NUMERIC(14,3) NOT NULL CHECK (expected_qty > 0),
  received_qty  NUMERIC(14,3) NOT NULL CHECK (received_qty >= 0),
  damaged_qty   NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  barcode       TEXT CHECK (barcode IS NULL OR char_length(barcode) <= 120),
  serials       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  condition     TEXT CHECK (condition IS NULL OR condition IN ('good', 'damaged', 'faulty', 'missing')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (receipt_id, item_id)
);
CREATE INDEX site_sign_lines_receipt_idx ON site_sign_lines (receipt_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_sign_receipts', 'site_sign_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY rls_select ON site_sign_receipts FOR SELECT USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON site_sign_receipts FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY rls_select ON site_sign_lines FOR SELECT USING (EXISTS (SELECT 1 FROM site_sign_receipts r WHERE r.id = receipt_id));
CREATE POLICY rls_seed_write ON site_sign_lines FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

GRANT SELECT, INSERT, UPDATE, DELETE ON site_sign_receipts, site_sign_lines TO pmis_definer;
GRANT USAGE, SELECT ON SEQUENCE site_sign_pod_seq TO pmis_definer;
GRANT SELECT ON wh_movements, wh_movement_lines, warehouse_items, sites, register_records TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_sign_receipts, site_sign_lines FROM pmis_app;
    GRANT SELECT ON site_sign_receipts, site_sign_lines TO pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION site_sign_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
DECLARE v jsonb; upd timestamptz; by_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'site_sign_settings_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.value, s.updated_at, s.updated_by INTO v, upd, by_id FROM public.settings s WHERE s.key = 'warehouse.site_sign';
  v := coalesce(v, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'geofence_radius_m', greatest(50, least(5000, coalesce((v ->> 'geofence_radius_m')::int, 300))),
    'require_signature', coalesce((v ->> 'require_signature')::boolean, true),
    'require_photo', coalesce((v ->> 'require_photo')::boolean, false),
    'require_gps', coalesce((v ->> 'require_gps')::boolean, false),
    'allow_partial', coalesce((v ->> 'allow_partial')::boolean, true),
    'allow_over_receipt', coalesce((v ->> 'allow_over_receipt')::boolean, false),
    'notify_discrepancy', coalesce((v ->> 'notify_discrepancy')::boolean, true),
    'notify_outside_geofence', coalesce((v ->> 'notify_outside_geofence')::boolean, true),
    'packaging_required', coalesce((v ->> 'packaging_required')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0), 'updated_at', upd, 'updated_by', by_id);
END $$;

CREATE OR REPLACE FUNCTION admin_save_site_sign_settings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb; merged jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'site sign settings: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.site_sign' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'warehouse.site_sign';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled','geofence_radius_m','require_signature','require_photo','require_gps','allow_partial','allow_over_receipt','notify_discrepancy','notify_outside_geofence','packaging_required')
      THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
    IF kk <> 'geofence_radius_m' AND kk IN ('enabled','require_signature','require_photo','require_gps','allow_partial','allow_over_receipt','notify_discrepancy','notify_outside_geofence','packaging_required')
       AND jsonb_typeof(p_config -> kk) <> 'boolean'
      THEN errs := errs || public.reg_err_item('/' || kk, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF p_config ? 'geofence_radius_m' AND (jsonb_typeof(p_config -> 'geofence_radius_m') <> 'number'
      OR (p_config ->> 'geofence_radius_m')::numeric NOT BETWEEN 50 AND 5000
      OR (p_config ->> 'geofence_radius_m')::numeric <> trunc((p_config ->> 'geofence_radius_m')::numeric))
    THEN errs := errs || public.reg_err_item('/geofence_radius_m', 'out_of_range', 'A whole number of metres from 50 to 5000.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.site_sign_settings_json() - 'updated_at' - 'updated_by';
  merged := coalesce(cur, '{}'::jsonb) || p_config || jsonb_build_object('version', v + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.site_sign', merged,
          'Site Sign (ISDP-04): signed site receipt (POD) of a DN - switches, geofence radius, photo/signature/GPS requirements (see migration 12226).',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  after := public.site_sign_settings_json();
  PERFORM public.log_audit_write('site_sign_settings_update', 'setting', 'warehouse.site_sign', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- The automation: every signed POD notifies through the one central engine. Discrepancy and outside-geofence have their own kinds
-- (and their own switches); a clean signing notifies the DN creator. Title dedupe: one notice per POD and kind per recipient.
CREATE OR REPLACE FUNCTION site_sign_after_insert() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.site_sign_settings_json(); rcpts uuid[]; dn_creator uuid; site_code text;
BEGIN
  SELECT m.created_by INTO dn_creator FROM public.wh_movements m WHERE m.id = NEW.movement_id;
  SELECT s.site_code INTO site_code FROM public.sites s WHERE s.id = NEW.site_id;
  SELECT array_agg(DISTINCT u) INTO rcpts FROM (
    SELECT dn_creator AS u UNION SELECT x FROM public.notify_admin_ids() x
  ) z WHERE u IS NOT NULL AND u IS DISTINCT FROM NEW.created_by;
  IF rcpts IS NULL OR cardinality(rcpts) = 0 THEN RETURN NEW; END IF;
  IF NEW.status = 'discrepancy' AND (cfg ->> 'notify_discrepancy')::boolean THEN
    PERFORM public.notify_emit(rcpts, 'site_sign_discrepancy',
      'Site receipt discrepancy ' || NEW.pod_no || ' at ' || coalesce(site_code, 'site'),
      'DN ' || coalesce(NEW.dn_no, '-') || ' was signed with a quantity or condition difference. Open the Site Sign tab to review.',
      '/warehouse?tab=sitesign', NULL, NEW.region_id, 'warehouse', 'title', NULL);
  ELSIF NEW.status = 'partial' AND (cfg ->> 'notify_discrepancy')::boolean THEN
    PERFORM public.notify_emit(rcpts, 'site_sign_partial',
      'Partial site receipt ' || NEW.pod_no || ' at ' || coalesce(site_code, 'site'),
      'DN ' || coalesce(NEW.dn_no, '-') || ' was signed for part of its quantity; the rest is still open.',
      '/warehouse?tab=sitesign', NULL, NEW.region_id, 'warehouse', 'title', NULL);
  END IF;
  IF NEW.geofence_result = 'outside' AND (cfg ->> 'notify_outside_geofence')::boolean THEN
    PERFORM public.notify_emit(rcpts, 'site_sign_outside_geofence',
      'Site signing outside the site area ' || NEW.pod_no || ' at ' || coalesce(site_code, 'site'),
      'The POD for DN ' || coalesce(NEW.dn_no, '-') || ' was signed ' || coalesce(NEW.distance_m::text, '?') ||
      ' m from the site point (allowed ' || NEW.geofence_radius_m || ' m). The receipt is recorded; review it.',
      '/warehouse?tab=sitesign', NULL, NEW.region_id, 'warehouse', 'title', NULL);
  END IF;
  IF NEW.status = 'signed' AND NEW.geofence_result <> 'outside' AND dn_creator IS NOT NULL AND dn_creator IS DISTINCT FROM NEW.created_by THEN
    PERFORM public.notify_emit(ARRAY[dn_creator], 'site_sign_signed',
      'DN signed at site ' || NEW.pod_no || ' at ' || coalesce(site_code, 'site'),
      'DN ' || coalesce(NEW.dn_no, '-') || ' was received in full and signed by ' || NEW.signer_name || '.',
      '/warehouse?tab=sitesign', NULL, NEW.region_id, 'warehouse', 'title', NULL);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_site_sign_after_insert ON site_sign_receipts;
CREATE TRIGGER a_site_sign_after_insert AFTER INSERT ON site_sign_receipts
  FOR EACH ROW EXECUTE FUNCTION site_sign_after_insert();

-- Sign the receipt of one DN at its site. Payload: movement_id, signer_name, signer_role?, signature_hash?, signed_at?, gps_lat?,
-- gps_lon?, packaging_condition?, packaging_note?, vehicle?, driver?, contract_ref?, project_ref?, work_order_ref?, photos?
-- (array of {name, document_id?, hash?}, at most 20), note?, client_op_id? (offline idempotency), offline_captured?, lines:
-- [{item_id | barcode (item code), received_qty, damaged_qty?, serials?, condition?}]. Lines not named are received as zero
-- (a partial signing); every DN line is stored so the POD shows expected against received for the whole DN.
CREATE OR REPLACE FUNCTION site_sign_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.site_sign_settings_json(); m public.wh_movements%ROWTYPE; errs jsonb := '[]'::jsonb;
  existing public.site_sign_receipts%ROWTYPE; r public.site_sign_receipts%ROWTYPE;
  ln jsonb; i int := 0; item uuid; exp_qty numeric; rcv numeric; dmg numeric; seen uuid[] := ARRAY[]::uuid[];
  any_short boolean := false; any_over boolean := false; any_damage boolean := false; st text;
  slat numeric; slon numeric; dist numeric; geo text; radius int := (cfg ->> 'geofence_radius_m')::int;
  lat numeric := CASE WHEN jsonb_typeof(p -> 'gps_lat') = 'number' THEN (p ->> 'gps_lat')::numeric END;
  lon numeric := CASE WHEN jsonb_typeof(p -> 'gps_lon') = 'number' THEN (p ->> 'gps_lon')::numeric END;
  photos jsonb := coalesce(p -> 'photos', '[]'::jsonb);
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'create');
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'site_sign_disabled', 'Site Sign is switched off in Settings.')));
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  -- offline idempotency: the same client operation returns the POD it already made
  IF nullif(btrim(coalesce(p ->> 'client_op_id', '')), '') IS NOT NULL THEN
    SELECT * INTO existing FROM public.site_sign_receipts WHERE client_op_id = btrim(p ->> 'client_op_id');
    IF FOUND THEN RETURN public.site_sign_receipt_json(existing.id); END IF;
  END IF;
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = nullif(p ->> 'movement_id', '')::uuid;
  IF NOT FOUND OR m.record_type NOT IN ('te_dn', 'cw_dn') OR m.kind <> 'issue' OR m.site_id IS NULL THEN
    errs := errs || public.reg_err_item('/movement_id', 'not_a_dn', 'Not a delivery note (DN) to a site.');
  ELSIF m.status <> 'posted' THEN
    errs := errs || public.reg_err_item('/movement_id', 'dn_not_posted', 'The DN is not posted yet; only a dispatched DN can be signed at the site.');
  ELSIF NOT public.app_region_read(false, m.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('errors', public.reg_err_item('/movement_id', 'not_found', 'Not a DN you can see.')));
  END IF;
  IF char_length(btrim(coalesce(p ->> 'signer_name', ''))) NOT BETWEEN 1 AND 200 THEN
    errs := errs || public.reg_err_item('/signer_name', 'required', 'The signer name is required.'); END IF;
  IF (cfg ->> 'require_signature')::boolean AND nullif(btrim(coalesce(p ->> 'signature_hash', '')), '') IS NULL THEN
    errs := errs || public.reg_err_item('/signature_hash', 'required', 'A signature is required to sign the receipt.'); END IF;
  IF jsonb_typeof(photos) <> 'array' OR jsonb_array_length(photos) > 20 THEN
    errs := errs || public.reg_err_item('/photos', 'invalid', 'Up to 20 photos.');
  ELSIF (cfg ->> 'require_photo')::boolean AND jsonb_array_length(photos) = 0 THEN
    errs := errs || public.reg_err_item('/photos', 'required', 'At least one photo of the received material is required.'); END IF;
  IF (cfg ->> 'require_gps')::boolean AND (lat IS NULL OR lon IS NULL) THEN
    errs := errs || public.reg_err_item('/gps_lat', 'required', 'The device location is required to sign at the site.'); END IF;
  IF (cfg ->> 'packaging_required')::boolean AND nullif(p ->> 'packaging_condition', '') IS NULL THEN
    errs := errs || public.reg_err_item('/packaging_condition', 'required', 'The packaging condition is required.'); END IF;
  IF nullif(p ->> 'packaging_condition', '') IS NOT NULL
     AND p ->> 'packaging_condition' NOT IN ('good', 'damaged', 'opened', 'wet', 'missing') THEN
    errs := errs || public.reg_err_item('/packaging_condition', 'invalid', 'good, damaged, opened, wet or missing.'); END IF;
  IF jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') = 0 OR jsonb_array_length(p -> 'lines') > 200 THEN
    errs := errs || public.reg_err_item('/lines', 'invalid', 'Between 1 and 200 received lines.');
  ELSE
    FOR ln IN SELECT * FROM jsonb_array_elements(p -> 'lines') LOOP
      item := NULL;
      IF nullif(ln ->> 'item_id', '') IS NOT NULL THEN item := (ln ->> 'item_id')::uuid;
      ELSIF nullif(btrim(coalesce(ln ->> 'barcode', '')), '') IS NOT NULL THEN
        SELECT wi.id INTO item FROM public.warehouse_items wi WHERE wi.item_code = btrim(ln ->> 'barcode');
      END IF;
      IF item IS NULL OR NOT EXISTS (SELECT 1 FROM public.wh_movement_lines wl WHERE wl.movement_id = m.id AND wl.item_id = item) THEN
        errs := errs || public.reg_err_item('/lines/' || i, 'not_on_dn', 'This item is not on the DN (check the scanned code).');
      ELSIF item = ANY (seen) THEN
        errs := errs || public.reg_err_item('/lines/' || i, 'duplicate', 'The item is listed twice.');
      ELSE
        seen := seen || item;
        SELECT abs(wl.qty) INTO exp_qty FROM public.wh_movement_lines wl WHERE wl.movement_id = m.id AND wl.item_id = item;
        rcv := CASE WHEN jsonb_typeof(ln -> 'received_qty') = 'number' THEN (ln ->> 'received_qty')::numeric END;
        dmg := coalesce(CASE WHEN jsonb_typeof(ln -> 'damaged_qty') = 'number' THEN (ln ->> 'damaged_qty')::numeric END, 0);
        IF rcv IS NULL OR rcv < 0 OR dmg < 0 OR dmg > rcv THEN
          errs := errs || public.reg_err_item('/lines/' || i || '/received_qty', 'invalid', 'Received quantity is zero or more, damaged not above received.');
        ELSE
          IF rcv > exp_qty THEN
            any_over := true;
            IF NOT (cfg ->> 'allow_over_receipt')::boolean THEN
              errs := errs || public.reg_err_item('/lines/' || i || '/received_qty', 'over_receipt', 'More than the DN quantity; over-receipt is switched off in Settings.');
            END IF;
          END IF;
          IF rcv < exp_qty THEN any_short := true; END IF;
          IF dmg > 0 OR coalesce(ln ->> 'condition', 'good') IN ('damaged', 'faulty') THEN any_damage := true; END IF;
        END IF;
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM public.wh_movement_lines wl WHERE wl.movement_id = m.id AND NOT (wl.item_id = ANY (seen))) THEN any_short := true; END IF;
  IF any_short AND NOT (cfg ->> 'allow_partial')::boolean THEN
    errs := errs || public.reg_err_item('/lines', 'partial_not_allowed', 'A partial signing is switched off in Settings; sign the whole DN or wait for the rest.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  st := CASE WHEN any_over OR any_damage THEN 'discrepancy' WHEN any_short THEN 'partial' ELSE 'signed' END;
  SELECT s.latitude, s.longitude INTO slat, slon FROM public.sites s WHERE s.id = m.site_id;
  IF lat IS NULL OR lon IS NULL OR slat IS NULL OR slon IS NULL THEN geo := 'no_gps'; dist := NULL;
  ELSE
    dist := round((2 * 6371000 * asin(least(1, sqrt(power(sin(radians(slat - lat) / 2), 2)
      + cos(radians(lat)) * cos(radians(slat)) * power(sin(radians(slon - lon) / 2), 2)))))::numeric, 1);
    geo := CASE WHEN dist > radius THEN 'outside' ELSE 'inside' END;
  END IF;
  INSERT INTO public.site_sign_receipts (pod_no, movement_id, site_id, region_id, dn_no, procurement_order_id,
      contract_ref, project_ref, work_order_ref, status, signer_name, signer_role, signature_hash, signed_at,
      gps_lat, gps_lon, distance_m, geofence_result, geofence_radius_m, packaging_condition, packaging_note,
      vehicle, driver, photos, note, client_op_id, offline_captured, created_by)
  VALUES ('POD-' || lpad(nextval('public.site_sign_pod_seq')::text, 5, '0'), m.id, m.site_id, m.region_id,
      coalesce(m.doc_no, (SELECT rr.data ->> 'doc_no' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1)),
      (SELECT rr.data ->> 'procurement_order_id' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1),
      nullif(btrim(coalesce(p ->> 'contract_ref', '')), ''), nullif(btrim(coalesce(p ->> 'project_ref', '')), ''),
      nullif(btrim(coalesce(p ->> 'work_order_ref', '')), ''), st, btrim(p ->> 'signer_name'),
      nullif(btrim(coalesce(p ->> 'signer_role', '')), ''), nullif(btrim(coalesce(p ->> 'signature_hash', '')), ''),
      coalesce(nullif(p ->> 'signed_at', '')::timestamptz, now()), lat, lon, dist, geo, radius,
      nullif(p ->> 'packaging_condition', ''), nullif(btrim(coalesce(p ->> 'packaging_note', '')), ''),
      nullif(btrim(coalesce(p ->> 'vehicle', '')), ''), nullif(btrim(coalesce(p ->> 'driver', '')), ''),
      photos, nullif(btrim(coalesce(p ->> 'note', '')), ''),
      nullif(btrim(coalesce(p ->> 'client_op_id', '')), ''), coalesce((p ->> 'offline_captured')::boolean, false),
      public.app_actor())
  RETURNING * INTO r;
  INSERT INTO public.site_sign_lines (receipt_id, item_id, expected_qty, received_qty, damaged_qty, barcode, serials, condition, sort_order)
  SELECT r.id, wl.item_id, abs(wl.qty),
         coalesce((x.ln ->> 'received_qty')::numeric, 0), coalesce((x.ln ->> 'damaged_qty')::numeric, 0),
         nullif(btrim(coalesce(x.ln ->> 'barcode', '')), ''),
         coalesce((SELECT array_agg(s) FROM jsonb_array_elements_text(coalesce(x.ln -> 'serials', '[]'::jsonb)) s), ARRAY[]::TEXT[]),
         nullif(x.ln ->> 'condition', ''), wl.sort_order
  FROM public.wh_movement_lines wl
  LEFT JOIN LATERAL (
    SELECT e AS ln FROM jsonb_array_elements(p -> 'lines') e
    WHERE (nullif(e ->> 'item_id', '')::uuid = wl.item_id)
       OR EXISTS (SELECT 1 FROM public.warehouse_items wi WHERE wi.id = wl.item_id AND wi.item_code = btrim(e ->> 'barcode'))
    LIMIT 1) x ON true
  WHERE wl.movement_id = m.id;
  PERFORM public.log_audit_write('site_sign_create', 'site_sign_receipt', r.id::text, NULL,
    jsonb_build_object('pod_no', r.pod_no, 'movement_id', r.movement_id, 'site_id', r.site_id, 'status', r.status,
                       'geofence_result', r.geofence_result, 'distance_m', r.distance_m),
    'Site receipt signed (POD ' || r.pod_no || ')');
  RETURN public.site_sign_receipt_json(r.id);
END $$;

CREATE OR REPLACE FUNCTION site_sign_receipt_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT to_jsonb(r) || jsonb_build_object(
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = r.site_id),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'item_id', l.item_id, 'item_code', wi.item_code, 'item_name', wi.name,
        'expected_qty', l.expected_qty, 'received_qty', l.received_qty, 'damaged_qty', l.damaged_qty,
        'barcode', l.barcode, 'serials', l.serials, 'condition', l.condition) ORDER BY l.sort_order)
      FROM public.site_sign_lines l JOIN public.warehouse_items wi ON wi.id = l.item_id WHERE l.receipt_id = r.id), '[]'::jsonb))
  FROM public.site_sign_receipts r WHERE r.id = p_id
$$;

CREATE OR REPLACE FUNCTION site_sign_list(p_status text DEFAULT NULL, p_site uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY x.signed_at DESC), '[]'::jsonb) FROM (
    SELECT r.id, r.pod_no, r.movement_id, r.site_id, s.site_code, r.dn_no, r.status, r.signer_name, r.signed_at,
           r.geofence_result, r.distance_m, r.packaging_condition, r.contract_ref, r.project_ref, r.work_order_ref,
           jsonb_array_length(r.photos) AS photo_count
    FROM public.site_sign_receipts r JOIN public.sites s ON s.id = r.site_id
    WHERE (p_status IS NULL OR r.status = p_status) AND (p_site IS NULL OR r.site_id = p_site)
    ORDER BY r.signed_at DESC LIMIT greatest(1, least(500, coalesce(p_limit, 100)))) x
$$;

-- What the signing screen needs for one DN: header, expected lines (with the item code the barcode/QR scan matches), and the
-- PODs already signed against it, so a second delivery against the same DN is visible before signing again.
CREATE OR REPLACE FUNCTION site_sign_dn(p_movement uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE m public.wh_movements%ROWTYPE;
BEGIN
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = p_movement AND x.record_type IN ('te_dn', 'cw_dn');
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'movement_id', m.id, 'record_type', m.record_type, 'status', m.status, 'site_id', m.site_id,
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = m.site_id),
    'dn_no', coalesce(m.doc_no, (SELECT rr.data ->> 'doc_no' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1)),
    'procurement_order_id', (SELECT rr.data ->> 'procurement_order_id' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', wl.item_id, 'item_code', wi.item_code,
        'item_name', wi.name, 'expected_qty', abs(wl.qty), 'serials', wl.serials) ORDER BY wl.sort_order)
      FROM public.wh_movement_lines wl JOIN public.warehouse_items wi ON wi.id = wl.item_id WHERE wl.movement_id = m.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'pod_no', r.pod_no, 'status', r.status,
        'signer_name', r.signer_name, 'signed_at', r.signed_at, 'geofence_result', r.geofence_result) ORDER BY r.signed_at DESC)
      FROM public.site_sign_receipts r WHERE r.movement_id = m.id), '[]'::jsonb));
END $$;

-- Dashboard / report card: live counts only, under the caller's regions (RLS on both tables).
CREATE OR REPLACE FUNCTION site_sign_summary() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'pending_dns', (SELECT count(*) FROM public.wh_movements m WHERE m.record_type IN ('te_dn', 'cw_dn') AND m.status = 'posted'
        AND NOT EXISTS (SELECT 1 FROM public.site_sign_receipts r WHERE r.movement_id = m.id AND r.status = 'signed')),
    'signed_today', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.signed_at >= date_trunc('day', now())),
    'partial', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.status = 'partial'),
    'discrepancy', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.status = 'discrepancy'),
    'outside_geofence', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.geofence_result = 'outside'),
    'no_gps', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.geofence_result = 'no_gps'))
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_sign_settings_json()', 'admin_save_site_sign_settings(jsonb, text, integer)',
                           'site_sign_create(jsonb)', 'site_sign_receipt_json(uuid)',
                           'site_sign_list(text, uuid, integer)', 'site_sign_dn(uuid)', 'site_sign_summary()',
                           'site_sign_after_insert()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION site_sign_settings_json(), admin_save_site_sign_settings(jsonb, text, integer),
      site_sign_create(jsonb), site_sign_receipt_json(uuid), site_sign_list(text, uuid, integer),
      site_sign_dn(uuid), site_sign_summary() TO pmis_app;
  END IF;
END $$;
