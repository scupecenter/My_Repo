-- 202701021247_site_sign_logistics (ISDP-04, contract 0.15.12233). Site Sign and site logistics: the signed receipt (POD) of a delivery note (DN)
-- at the site. The DN itself stays the existing warehouse issue movement (record_type te_dn/cw_dn, kind issue) - no parallel stock engine:
-- this migration only records what the site actually received against that DN, line by line (barcode/QR scan or typed item code),
-- with photos, the signer and signature, GPS with a geofence result against the site point, packaging condition, and the contract /
-- project / work-order references of the delivery. A short, damaged or over receipt, or a signing outside the geofence, is recorded
-- (never silently dropped) and notified through the one central notification engine (notify_emit).
-- Mirror: db/sql/202701021247_site_sign_logistics.sql (kept byte-identical).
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
--      DNs, signed today, partial, discrepancy, outside geofence) and site_sign_claims_list(status) need the warehouse view
--      grant (site_sign_require_view, repeated in the API service), SECURITY INVOKER so RLS and region rules also apply to the caller.
--      Table SELECT and door EXECUTE are granted to both application roles (sham_app and sham_app) alike.
--   5. Completion (same carrier): BOQ matching per line against the contract_boq register (warehouse_item_id + contract_ref),
--      explicit claims (site_sign_claims: auto-opened on short/damaged/over/BOQ-over when the setting is on, or raised by hand;
--      status door with warehouse edit right, central notification, due date from settings), and typed logistics links
--      (site_sign_links: shipment = the DN movement, reservation consumed/remaining, task consumption by task/work-order ref,
--      return = a validated RN movement of the same site). No parallel stock, claim or task engine.
-- No stock effect: quantities on hand keep moving through wh_movements only. No new permission key: the warehouse grant governs.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.site_sign',
        '{"version": 0, "enabled": true, "geofence_radius_m": 300, "require_signature": true, "require_photo": false, "require_gps": false, "allow_partial": true, "allow_over_receipt": false, "notify_discrepancy": true, "notify_outside_geofence": true, "packaging_required": false, "boq_check": true, "auto_claim": true, "notify_claim": true, "claim_due_days": 7}'::jsonb,
        'Site Sign (ISDP-04): signed site receipt (POD) of a DN - switches, geofence radius, photo/signature/GPS requirements (see migration 12233).', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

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
  shipment_ref      TEXT CHECK (shipment_ref IS NULL OR char_length(shipment_ref) <= 120),
  task_ref          TEXT CHECK (task_ref IS NULL OR char_length(task_ref) <= 120),
  return_movement_id UUID REFERENCES wh_movements (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  boq_status        TEXT NOT NULL DEFAULT 'not_checked' CHECK (boq_status IN ('matched', 'over', 'no_boq', 'not_checked')),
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
COMMENT ON TABLE site_sign_receipts IS 'Site Sign POD (ISDP-04, contract 0.15.12233): the signed receipt of a DN (wh_movements te_dn/cw_dn) at its site, with GPS geofence, packaging and contract/project/work-order references. No stock effect.';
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
  boq_contract_qty NUMERIC(14,3) CHECK (boq_contract_qty IS NULL OR boq_contract_qty >= 0),
  boq_received_before NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (boq_received_before >= 0),
  boq_match     TEXT NOT NULL DEFAULT 'not_checked' CHECK (boq_match IN ('matched', 'over', 'no_boq', 'not_checked')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (receipt_id, item_id)
);
CREATE INDEX site_sign_lines_receipt_idx ON site_sign_lines (receipt_id);

CREATE SEQUENCE site_sign_claim_seq;
CREATE TABLE site_sign_claims (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_no      TEXT NOT NULL UNIQUE,
  receipt_id    UUID NOT NULL REFERENCES site_sign_receipts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  movement_id   UUID NOT NULL REFERENCES wh_movements (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  site_id       UUID NOT NULL,
  region_id     INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('short', 'damaged', 'over', 'boq_over', 'discrepancy', 'other')),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved', 'rejected')),
  qty_claimed   NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (qty_claimed >= 0),
  description   TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 3 AND 2000),
  due_at        TIMESTAMPTZ(6),
  auto_opened   BOOLEAN NOT NULL DEFAULT false,
  client_op_id  TEXT UNIQUE CHECK (client_op_id IS NULL OR char_length(client_op_id) BETWEEN 8 AND 80),
  resolution_note TEXT CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 2000),
  resolved_at   TIMESTAMPTZ(6),
  resolved_by   UUID,
  version       INTEGER NOT NULL DEFAULT 1,
  created_by    UUID,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT site_sign_claim_site_fkey FOREIGN KEY (site_id, region_id) REFERENCES sites (id, region_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
COMMENT ON TABLE site_sign_claims IS 'Explicit site-receipt claim (ISDP-04): short, damaged, over or BOQ-over quantity on a POD, auto-opened or raised by hand; follow-up only, no stock effect.';
CREATE INDEX site_sign_claims_receipt_idx ON site_sign_claims (receipt_id);
CREATE INDEX site_sign_claims_status_idx ON site_sign_claims (status, due_at);
CREATE TABLE site_sign_links (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id    UUID NOT NULL REFERENCES site_sign_receipts (id) ON DELETE CASCADE ON UPDATE CASCADE,
  link_type     TEXT NOT NULL CHECK (link_type IN ('shipment', 'reservation', 'task_consumption', 'return', 'boq')),
  target_id     UUID,
  target_ref    TEXT CHECK (target_ref IS NULL OR char_length(target_ref) <= 160),
  item_id       UUID REFERENCES warehouse_items (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  qty           NUMERIC(14,3) CHECK (qty IS NULL OR qty >= 0),
  status        TEXT NOT NULL CHECK (status IN ('recorded', 'consumed', 'partially_consumed', 'open', 'matched', 'over', 'no_boq')),
  note          TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, link_type, target_ref, item_id)
);
COMMENT ON TABLE site_sign_links IS 'Typed logistics links of a POD (ISDP-04): shipment (DN movement), reservation consumed, task consumption, return (RN movement), BOQ match per item.';
CREATE INDEX site_sign_links_receipt_idx ON site_sign_links (receipt_id, link_type);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_sign_receipts', 'site_sign_lines', 'site_sign_claims', 'site_sign_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY rls_select ON site_sign_receipts FOR SELECT TO sham_app, pmis_app
  USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON site_sign_receipts FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY rls_select ON site_sign_lines FOR SELECT TO sham_app, pmis_app
  USING (EXISTS (SELECT 1 FROM site_sign_receipts r WHERE r.id = receipt_id));
CREATE POLICY rls_seed_write ON site_sign_lines FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY rls_select ON site_sign_claims FOR SELECT TO sham_app, pmis_app
  USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON site_sign_claims FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY rls_select ON site_sign_links FOR SELECT TO sham_app, pmis_app
  USING (EXISTS (SELECT 1 FROM site_sign_receipts r WHERE r.id = receipt_id));
CREATE POLICY rls_seed_write ON site_sign_links FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

GRANT SELECT, INSERT, UPDATE, DELETE ON site_sign_receipts, site_sign_lines, site_sign_claims, site_sign_links TO sham_definer;
GRANT USAGE, SELECT ON SEQUENCE site_sign_pod_seq, site_sign_claim_seq TO sham_definer;
GRANT SELECT ON wh_movements, wh_movement_lines, warehouse_items, sites, register_records TO sham_definer;
DO $$
DECLARE r text;
BEGIN
  -- Both application roles alike (the GIS doors precedent): read-only tables, writes only through the definer doors.
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON site_sign_receipts, site_sign_lines, site_sign_claims, site_sign_links FROM %I', r);
      EXECUTE format('GRANT SELECT ON site_sign_receipts, site_sign_lines, site_sign_claims, site_sign_links TO %I', r);
    END IF;
  END LOOP;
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
    'boq_check', coalesce((v ->> 'boq_check')::boolean, true),
    'auto_claim', coalesce((v ->> 'auto_claim')::boolean, true),
    'notify_claim', coalesce((v ->> 'notify_claim')::boolean, true),
    'claim_due_days', greatest(1, least(90, coalesce((v ->> 'claim_due_days')::int, 7))),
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
    IF kk NOT IN ('enabled','geofence_radius_m','require_signature','require_photo','require_gps','allow_partial','allow_over_receipt','notify_discrepancy','notify_outside_geofence','packaging_required','boq_check','auto_claim','notify_claim','claim_due_days')
      THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
    IF kk IN ('enabled','require_signature','require_photo','require_gps','allow_partial','allow_over_receipt','notify_discrepancy','notify_outside_geofence','packaging_required','boq_check','auto_claim','notify_claim')
       AND jsonb_typeof(p_config -> kk) <> 'boolean'
      THEN errs := errs || public.reg_err_item('/' || kk, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF p_config ? 'geofence_radius_m' AND (jsonb_typeof(p_config -> 'geofence_radius_m') <> 'number'
      OR (p_config ->> 'geofence_radius_m')::numeric NOT BETWEEN 50 AND 5000
      OR (p_config ->> 'geofence_radius_m')::numeric <> trunc((p_config ->> 'geofence_radius_m')::numeric))
    THEN errs := errs || public.reg_err_item('/geofence_radius_m', 'out_of_range', 'A whole number of metres from 50 to 5000.'); END IF;
  IF p_config ? 'claim_due_days' AND (jsonb_typeof(p_config -> 'claim_due_days') <> 'number'
      OR (p_config ->> 'claim_due_days')::numeric NOT BETWEEN 1 AND 90
      OR (p_config ->> 'claim_due_days')::numeric <> trunc((p_config ->> 'claim_due_days')::numeric))
    THEN errs := errs || public.reg_err_item('/claim_due_days', 'out_of_range', 'A whole number of days from 1 to 90.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.site_sign_settings_json() - 'updated_at' - 'updated_by';
  merged := coalesce(cur, '{}'::jsonb) || p_config || jsonb_build_object('version', v + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('warehouse.site_sign', merged,
          'Site Sign (ISDP-04): signed site receipt (POD) of a DN - switches, geofence radius, photo/signature/GPS requirements (see migration 12233).',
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

-- BOQ contract quantity for one warehouse item: latest version of each contract_boq register record naming the item
-- (and the contract reference, when the POD carries one). NULL when no BOQ line names the item.
CREATE OR REPLACE FUNCTION site_sign_boq_qty(p_item uuid, p_contract_ref text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- A read door: warehouse view, or warehouse create for the signing that matches BOQ while it writes.
  IF public.wf_actor_regions('warehouse', 'view') IS NOT NULL AND cardinality(public.wf_actor_regions('warehouse', 'view')) = 0
     AND public.wf_actor_regions('warehouse', 'create') IS NOT NULL AND cardinality(public.wf_actor_regions('warehouse', 'create')) = 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need view on warehouse in this region.'));
  END IF;
  RETURN (SELECT sum((x.data ->> 'contract_qty')::numeric) FROM (
    SELECT DISTINCT ON (rr.entity_id) rr.data FROM public.register_records rr
    WHERE rr.register_key = 'contract_boq' AND rr.state <> 'voided'
      AND rr.data ->> 'warehouse_item_id' = p_item::text
      AND (nullif(btrim(coalesce(p_contract_ref, '')), '') IS NULL OR rr.data ->> 'contract_ref' = btrim(p_contract_ref))
      AND (rr.data ->> 'contract_qty') ~ '^[0-9]+(\.[0-9]+)?$'
    ORDER BY rr.entity_id, rr.version_no DESC) x);
END $$;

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
  boq_qty numeric; boq_before numeric; any_boq_over boolean := false; any_boq boolean := false;
  short_qty numeric := 0; dmg_qty numeric := 0; over_qty numeric := 0; boq_st text; ret public.wh_movements%ROWTYPE;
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
          IF rcv < exp_qty THEN any_short := true; short_qty := short_qty + (exp_qty - rcv); END IF;
          IF rcv > exp_qty THEN over_qty := over_qty + (rcv - exp_qty); END IF;
          dmg_qty := dmg_qty + dmg;
          IF dmg > 0 OR coalesce(ln ->> 'condition', 'good') IN ('damaged', 'faulty') THEN any_damage := true; END IF;
          IF (cfg ->> 'boq_check')::boolean THEN
            boq_qty := public.site_sign_boq_qty(item, p ->> 'contract_ref');
            IF boq_qty IS NOT NULL THEN
              any_boq := true;
              SELECT coalesce(sum(l.received_qty), 0) INTO boq_before FROM public.site_sign_lines l
                JOIN public.site_sign_receipts r2 ON r2.id = l.receipt_id
                WHERE r2.site_id = m.site_id AND l.item_id = item;
              IF boq_before + rcv > boq_qty THEN any_boq_over := true; END IF;
            END IF;
          END IF;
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
  IF nullif(p ->> 'return_movement_id', '') IS NOT NULL THEN
    SELECT * INTO ret FROM public.wh_movements x WHERE x.id = (p ->> 'return_movement_id')::uuid;
    IF NOT FOUND OR ret.kind <> 'return' OR ret.site_id IS DISTINCT FROM m.site_id THEN
      errs := errs || public.reg_err_item('/return_movement_id', 'not_a_return', 'Not a return note (RN) of this site.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  st := CASE WHEN any_over OR any_damage OR any_boq_over THEN 'discrepancy' WHEN any_short THEN 'partial' ELSE 'signed' END;
  boq_st := CASE WHEN NOT (cfg ->> 'boq_check')::boolean THEN 'not_checked' WHEN any_boq_over THEN 'over'
                 WHEN any_boq THEN 'matched' ELSE 'no_boq' END;
  SELECT s.latitude, s.longitude INTO slat, slon FROM public.sites s WHERE s.id = m.site_id;
  IF lat IS NULL OR lon IS NULL OR slat IS NULL OR slon IS NULL THEN geo := 'no_gps'; dist := NULL;
  ELSE
    dist := round((2 * 6371000 * asin(least(1, sqrt(power(sin(radians(slat - lat) / 2), 2)
      + cos(radians(lat)) * cos(radians(slat)) * power(sin(radians(slon - lon) / 2), 2)))))::numeric, 1);
    geo := CASE WHEN dist > radius THEN 'outside' ELSE 'inside' END;
  END IF;
  INSERT INTO public.site_sign_receipts (pod_no, movement_id, site_id, region_id, dn_no, procurement_order_id,
      contract_ref, project_ref, work_order_ref, shipment_ref, task_ref, return_movement_id, boq_status,
      status, signer_name, signer_role, signature_hash, signed_at,
      gps_lat, gps_lon, distance_m, geofence_result, geofence_radius_m, packaging_condition, packaging_note,
      vehicle, driver, photos, note, client_op_id, offline_captured, created_by)
  VALUES ('POD-' || lpad(nextval('public.site_sign_pod_seq')::text, 5, '0'), m.id, m.site_id, m.region_id,
      coalesce(m.doc_no, (SELECT rr.data ->> 'doc_no' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1)),
      (SELECT rr.data ->> 'procurement_order_id' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1),
      nullif(btrim(coalesce(p ->> 'contract_ref', '')), ''), nullif(btrim(coalesce(p ->> 'project_ref', '')), ''),
      nullif(btrim(coalesce(p ->> 'work_order_ref', '')), ''),
      nullif(btrim(coalesce(p ->> 'shipment_ref', '')), ''), nullif(btrim(coalesce(p ->> 'task_ref', '')), ''),
      nullif(p ->> 'return_movement_id', '')::uuid, boq_st, st, btrim(p ->> 'signer_name'),
      nullif(btrim(coalesce(p ->> 'signer_role', '')), ''), nullif(btrim(coalesce(p ->> 'signature_hash', '')), ''),
      coalesce(nullif(p ->> 'signed_at', '')::timestamptz, now()), lat, lon, dist, geo, radius,
      nullif(p ->> 'packaging_condition', ''), nullif(btrim(coalesce(p ->> 'packaging_note', '')), ''),
      nullif(btrim(coalesce(p ->> 'vehicle', '')), ''), nullif(btrim(coalesce(p ->> 'driver', '')), ''),
      photos, nullif(btrim(coalesce(p ->> 'note', '')), ''),
      nullif(btrim(coalesce(p ->> 'client_op_id', '')), ''), coalesce((p ->> 'offline_captured')::boolean, false),
      public.app_actor())
  RETURNING * INTO r;
  INSERT INTO public.site_sign_lines (receipt_id, item_id, expected_qty, received_qty, damaged_qty, barcode, serials, condition, sort_order,
      boq_contract_qty, boq_received_before, boq_match)
  SELECT r.id, wl.item_id, abs(wl.qty),
         coalesce((x.ln ->> 'received_qty')::numeric, 0), coalesce((x.ln ->> 'damaged_qty')::numeric, 0),
         nullif(btrim(coalesce(x.ln ->> 'barcode', '')), ''),
         coalesce((SELECT array_agg(s) FROM jsonb_array_elements_text(coalesce(x.ln -> 'serials', '[]'::jsonb)) s), ARRAY[]::TEXT[]),
         nullif(x.ln ->> 'condition', ''), wl.sort_order,
         CASE WHEN (cfg ->> 'boq_check')::boolean THEN public.site_sign_boq_qty(wl.item_id, p ->> 'contract_ref') END,
         coalesce((SELECT sum(l2.received_qty) FROM public.site_sign_lines l2
                     JOIN public.site_sign_receipts r2 ON r2.id = l2.receipt_id
                     WHERE r2.site_id = m.site_id AND l2.item_id = wl.item_id AND r2.id <> r.id), 0),
         CASE WHEN NOT (cfg ->> 'boq_check')::boolean THEN 'not_checked'
              WHEN public.site_sign_boq_qty(wl.item_id, p ->> 'contract_ref') IS NULL THEN 'no_boq'
              WHEN coalesce((SELECT sum(l2.received_qty) FROM public.site_sign_lines l2
                               JOIN public.site_sign_receipts r2 ON r2.id = l2.receipt_id
                               WHERE r2.site_id = m.site_id AND l2.item_id = wl.item_id AND r2.id <> r.id), 0)
                   + coalesce((x.ln ->> 'received_qty')::numeric, 0)
                   > public.site_sign_boq_qty(wl.item_id, p ->> 'contract_ref') THEN 'over'
              ELSE 'matched' END
  FROM public.wh_movement_lines wl
  LEFT JOIN LATERAL (
    SELECT e AS ln FROM jsonb_array_elements(p -> 'lines') e
    WHERE (nullif(e ->> 'item_id', '')::uuid = wl.item_id)
       OR EXISTS (SELECT 1 FROM public.warehouse_items wi WHERE wi.id = wl.item_id AND wi.item_code = btrim(e ->> 'barcode'))
    LIMIT 1) x ON true
  WHERE wl.movement_id = m.id;
  INSERT INTO public.site_sign_links (receipt_id, link_type, target_id, target_ref, qty, status, note) VALUES
    (r.id, 'shipment', m.id, coalesce(r.shipment_ref, r.dn_no),
     (SELECT sum(expected_qty) FROM public.site_sign_lines WHERE receipt_id = r.id), 'recorded', 'DN shipment signed at site'),
    (r.id, 'reservation', m.id, r.dn_no,
     (SELECT sum(received_qty) FROM public.site_sign_lines WHERE receipt_id = r.id),
     CASE WHEN any_short THEN 'partially_consumed' ELSE 'consumed' END,
     'DN reservation consumed by this POD; remainder stays open on the DN')
  ON CONFLICT (receipt_id, link_type, target_ref, item_id) DO NOTHING;
  IF coalesce(r.task_ref, r.work_order_ref) IS NOT NULL THEN
    INSERT INTO public.site_sign_links (receipt_id, link_type, target_ref, qty, status, note)
    VALUES (r.id, 'task_consumption', coalesce(r.task_ref, r.work_order_ref),
      (SELECT sum(received_qty - damaged_qty) FROM public.site_sign_lines WHERE receipt_id = r.id),
      'recorded', 'Good quantity consumed by the task / work order')
    ON CONFLICT (receipt_id, link_type, target_ref, item_id) DO NOTHING;
  END IF;
  IF r.return_movement_id IS NOT NULL THEN
    INSERT INTO public.site_sign_links (receipt_id, link_type, target_id, target_ref, qty, status, note)
    VALUES (r.id, 'return', r.return_movement_id, ret.doc_no,
      (SELECT coalesce(sum(abs(qty)), 0) FROM public.wh_movement_lines WHERE movement_id = r.return_movement_id),
      'recorded', 'Return note (RN) of this site linked to the POD')
    ON CONFLICT (receipt_id, link_type, target_ref, item_id) DO NOTHING;
  END IF;
  INSERT INTO public.site_sign_links (receipt_id, link_type, target_ref, item_id, qty, status, note)
  SELECT r.id, 'boq', r.contract_ref, l.item_id, l.boq_contract_qty,
         CASE l.boq_match WHEN 'matched' THEN 'matched' WHEN 'over' THEN 'over' ELSE 'no_boq' END,
         'BOQ contract quantity against cumulative site receipt'
  FROM public.site_sign_lines l WHERE l.receipt_id = r.id AND l.boq_match <> 'not_checked'
  ON CONFLICT (receipt_id, link_type, target_ref, item_id) DO NOTHING;
  IF (cfg ->> 'auto_claim')::boolean AND (any_short OR any_damage OR any_over OR any_boq_over) THEN
    INSERT INTO public.site_sign_claims (claim_no, receipt_id, movement_id, site_id, region_id, kind, qty_claimed,
        description, due_at, auto_opened, created_by)
    VALUES ('CLM-' || lpad(nextval('public.site_sign_claim_seq')::text, 5, '0'), r.id, m.id, m.site_id, m.region_id,
      CASE WHEN any_boq_over THEN 'boq_over' WHEN any_damage THEN 'damaged' WHEN any_over THEN 'over' ELSE 'short' END,
      short_qty + dmg_qty + over_qty,
      'Auto-opened from POD ' || r.pod_no || ' (DN ' || coalesce(r.dn_no, '-') || '): short ' || short_qty ||
      ', damaged ' || dmg_qty || ', over ' || over_qty || CASE WHEN any_boq_over THEN ', above BOQ contract quantity' ELSE '' END || '.',
      now() + make_interval(days => (cfg ->> 'claim_due_days')::int), true, public.app_actor());
  END IF;
  PERFORM public.log_audit_write('site_sign_create', 'site_sign_receipt', r.id::text, NULL,
    jsonb_build_object('pod_no', r.pod_no, 'movement_id', r.movement_id, 'site_id', r.site_id, 'status', r.status,
                       'geofence_result', r.geofence_result, 'distance_m', r.distance_m, 'boq_status', r.boq_status,
                       'shipment_ref', r.shipment_ref, 'task_ref', r.task_ref, 'return_movement_id', r.return_movement_id),
    'Site receipt signed (POD ' || r.pod_no || ')');
  RETURN public.site_sign_receipt_json(r.id);
END $$;

-- The one warehouse-view check of the read doors. SECURITY DEFINER because reg_require_grant itself is not
-- executable by the application roles (only definer doors call it); the invoker read doors call this instead.
CREATE OR REPLACE FUNCTION site_sign_require_view() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'view');
END $$;

CREATE OR REPLACE FUNCTION site_sign_receipt_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Direct reads need warehouse view; site_sign_create (SECURITY DEFINER, owner sham_definer) returns the POD it just
  -- signed to its warehouse-create caller without a second view check.
  IF current_user <> 'sham_definer' THEN PERFORM public.site_sign_require_view(); END IF;
  RETURN (SELECT to_jsonb(r) || jsonb_build_object(
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = r.site_id),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'item_id', l.item_id, 'item_code', wi.item_code, 'item_name', wi.name,
        'expected_qty', l.expected_qty, 'received_qty', l.received_qty, 'damaged_qty', l.damaged_qty,
        'barcode', l.barcode, 'serials', l.serials, 'condition', l.condition,
        'boq_contract_qty', l.boq_contract_qty, 'boq_received_before', l.boq_received_before, 'boq_match', l.boq_match) ORDER BY l.sort_order)
      FROM public.site_sign_lines l JOIN public.warehouse_items wi ON wi.id = l.item_id WHERE l.receipt_id = r.id), '[]'::jsonb),
    'claims', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at) FROM public.site_sign_claims c WHERE c.receipt_id = r.id), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(to_jsonb(k) ORDER BY k.link_type, k.created_at) FROM public.site_sign_links k WHERE k.receipt_id = r.id), '[]'::jsonb))
  FROM public.site_sign_receipts r WHERE r.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION site_sign_list(p_status text DEFAULT NULL, p_site uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.site_sign_require_view();
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x.signed_at DESC), '[]'::jsonb) FROM (
    SELECT r.id, r.pod_no, r.movement_id, r.site_id, s.site_code, r.dn_no, r.status, r.signer_name, r.signed_at,
           r.geofence_result, r.distance_m, r.packaging_condition, r.contract_ref, r.project_ref, r.work_order_ref,
           r.shipment_ref, r.task_ref, r.boq_status,
           (SELECT count(*) FROM public.site_sign_claims c WHERE c.receipt_id = r.id AND c.status IN ('open', 'acknowledged')) AS open_claims,
           jsonb_array_length(r.photos) AS photo_count
    FROM public.site_sign_receipts r JOIN public.sites s ON s.id = r.site_id
    WHERE (p_status IS NULL OR r.status = p_status) AND (p_site IS NULL OR r.site_id = p_site)
    ORDER BY r.signed_at DESC LIMIT greatest(1, least(500, coalesce(p_limit, 100)))) x);
END $$;

-- What the signing screen needs for one DN: header, expected lines (with the item code the barcode/QR scan matches), and the
-- PODs already signed against it, so a second delivery against the same DN is visible before signing again.
CREATE OR REPLACE FUNCTION site_sign_dn(p_movement uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE m public.wh_movements%ROWTYPE;
BEGIN
  PERFORM public.site_sign_require_view();
  SELECT * INTO m FROM public.wh_movements x WHERE x.id = p_movement AND x.record_type IN ('te_dn', 'cw_dn');
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'movement_id', m.id, 'record_type', m.record_type, 'status', m.status, 'site_id', m.site_id,
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = m.site_id),
    'dn_no', coalesce(m.doc_no, (SELECT rr.data ->> 'doc_no' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1)),
    'procurement_order_id', (SELECT rr.data ->> 'procurement_order_id' FROM public.register_records rr WHERE rr.entity_id = m.entity_id ORDER BY rr.version_no DESC LIMIT 1),
    'reservation_qty', (SELECT coalesce(sum(abs(qty)), 0) FROM public.wh_movement_lines WHERE movement_id = m.id),
    'returns', coalesce((SELECT jsonb_agg(jsonb_build_object('movement_id', rm.id, 'record_type', rm.record_type,
        'status', rm.status, 'doc_no', rm.doc_no) ORDER BY rm.created_at DESC)
      FROM public.wh_movements rm WHERE rm.kind = 'return' AND rm.site_id = m.site_id
        AND EXISTS (SELECT 1 FROM public.wh_movement_lines rl JOIN public.wh_movement_lines dl ON dl.item_id = rl.item_id
                    WHERE rl.movement_id = rm.id AND dl.movement_id = m.id)), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', wl.item_id, 'item_code', wi.item_code,
        'item_name', wi.name, 'expected_qty', abs(wl.qty), 'serials', wl.serials,
        'boq_contract_qty', public.site_sign_boq_qty(wl.item_id, NULL),
        'boq_received_before', coalesce((SELECT sum(l2.received_qty) FROM public.site_sign_lines l2
            JOIN public.site_sign_receipts r2 ON r2.id = l2.receipt_id
            WHERE r2.site_id = m.site_id AND l2.item_id = wl.item_id), 0)) ORDER BY wl.sort_order)
      FROM public.wh_movement_lines wl JOIN public.warehouse_items wi ON wi.id = wl.item_id WHERE wl.movement_id = m.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'pod_no', r.pod_no, 'status', r.status,
        'signer_name', r.signer_name, 'signed_at', r.signed_at, 'geofence_result', r.geofence_result) ORDER BY r.signed_at DESC)
      FROM public.site_sign_receipts r WHERE r.movement_id = m.id), '[]'::jsonb));
END $$;

-- Dashboard / report card: live counts only, under the caller's regions (RLS on both tables).
CREATE OR REPLACE FUNCTION site_sign_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.site_sign_require_view();
  RETURN (SELECT jsonb_build_object(
    'pending_dns', (SELECT count(*) FROM public.wh_movements m WHERE m.record_type IN ('te_dn', 'cw_dn') AND m.status = 'posted'
        AND NOT EXISTS (SELECT 1 FROM public.site_sign_receipts r WHERE r.movement_id = m.id AND r.status = 'signed')),
    'signed_today', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.signed_at >= date_trunc('day', now())),
    'partial', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.status = 'partial'),
    'discrepancy', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.status = 'discrepancy'),
    'outside_geofence', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.geofence_result = 'outside'),
    'no_gps', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.geofence_result = 'no_gps'),
    'open_claims', (SELECT count(*) FROM public.site_sign_claims c WHERE c.status IN ('open', 'acknowledged')),
    'boq_over', (SELECT count(*) FROM public.site_sign_receipts r WHERE r.boq_status = 'over')));
END $$;

-- Explicit claim: raised by hand against a signed POD (the auto-opened claim from site_sign_create is the same table).
CREATE OR REPLACE FUNCTION site_sign_claim_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.site_sign_settings_json(); r public.site_sign_receipts%ROWTYPE; c public.site_sign_claims%ROWTYPE; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'create');
  IF nullif(btrim(coalesce(p ->> 'client_op_id', '')), '') IS NOT NULL THEN
    SELECT * INTO c FROM public.site_sign_claims WHERE client_op_id = btrim(p ->> 'client_op_id');
    IF FOUND THEN RETURN to_jsonb(c); END IF;
  END IF;
  SELECT * INTO r FROM public.site_sign_receipts WHERE id = nullif(p ->> 'receipt_id', '')::uuid;
  IF NOT FOUND OR NOT public.app_region_read(false, r.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('errors', public.reg_err_item('/receipt_id', 'not_found', 'Not a POD you can see.')));
  END IF;
  IF coalesce(p ->> 'kind', 'other') NOT IN ('short', 'damaged', 'over', 'boq_over', 'discrepancy', 'other') THEN
    errs := errs || public.reg_err_item('/kind', 'invalid', 'short, damaged, over, boq_over, discrepancy or other.'); END IF;
  IF char_length(btrim(coalesce(p ->> 'description', ''))) NOT BETWEEN 3 AND 2000 THEN
    errs := errs || public.reg_err_item('/description', 'required', 'Describe the claim.'); END IF;
  IF jsonb_typeof(p -> 'qty_claimed') = 'number' AND (p ->> 'qty_claimed')::numeric < 0 THEN
    errs := errs || public.reg_err_item('/qty_claimed', 'invalid', 'Zero or more.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.site_sign_claims (claim_no, receipt_id, movement_id, site_id, region_id, kind, qty_claimed,
      description, due_at, auto_opened, client_op_id, created_by)
  VALUES ('CLM-' || lpad(nextval('public.site_sign_claim_seq')::text, 5, '0'), r.id, r.movement_id, r.site_id, r.region_id,
    coalesce(p ->> 'kind', 'other'), coalesce((p ->> 'qty_claimed')::numeric, 0), btrim(p ->> 'description'),
    now() + make_interval(days => (cfg ->> 'claim_due_days')::int), false,
    nullif(btrim(coalesce(p ->> 'client_op_id', '')), ''), public.app_actor())
  RETURNING * INTO c;
  PERFORM public.log_audit_write('site_sign_claim_create', 'site_sign_claim', c.id::text, NULL, to_jsonb(c),
    'Site receipt claim ' || c.claim_no || ' opened on POD ' || r.pod_no);
  RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION site_sign_claim_set_status(p_id uuid, p_status text, p_note text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.site_sign_claims%ROWTYPE; before jsonb; ok boolean;
BEGIN
  PERFORM public.reg_require_grant('warehouse', NULL, 'edit');
  SELECT * INTO c FROM public.site_sign_claims WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_read(false, c.region_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Not a claim you can see.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> c.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  ok := (c.status = 'open' AND p_status IN ('acknowledged', 'resolved', 'rejected'))
     OR (c.status = 'acknowledged' AND p_status IN ('resolved', 'rejected'));
  IF NOT ok THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/status', 'invalid_transition', 'A claim moves open -> acknowledged -> resolved/rejected.')));
  END IF;
  before := to_jsonb(c);
  UPDATE public.site_sign_claims SET status = p_status,
    resolution_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), resolution_note),
    resolved_at = CASE WHEN p_status IN ('resolved', 'rejected') THEN now() ELSE resolved_at END,
    resolved_by = CASE WHEN p_status IN ('resolved', 'rejected') THEN public.app_actor() ELSE resolved_by END,
    version = version + 1, updated_at = now()
  WHERE id = p_id RETURNING * INTO c;
  PERFORM public.log_audit_write('site_sign_claim_status', 'site_sign_claim', c.id::text, before, to_jsonb(c),
    coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Claim ' || c.claim_no || ' -> ' || p_status));
  RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION site_sign_claims_list(p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.site_sign_require_view();
  RETURN (SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
    SELECT c.*, r.pod_no, r.dn_no, s.site_code FROM public.site_sign_claims c
    JOIN public.site_sign_receipts r ON r.id = c.receipt_id JOIN public.sites s ON s.id = c.site_id
    WHERE (p_status IS NULL OR c.status = p_status)
    ORDER BY c.created_at DESC LIMIT greatest(1, least(500, coalesce(p_limit, 100)))) x);
END $$;

CREATE OR REPLACE FUNCTION site_sign_claim_after_insert() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.site_sign_settings_json(); rcpts uuid[]; dn_creator uuid; site_code text;
BEGIN
  IF NOT (cfg ->> 'notify_claim')::boolean THEN RETURN NEW; END IF;
  SELECT m.created_by INTO dn_creator FROM public.wh_movements m WHERE m.id = NEW.movement_id;
  SELECT s.site_code INTO site_code FROM public.sites s WHERE s.id = NEW.site_id;
  SELECT array_agg(DISTINCT u) INTO rcpts FROM (
    SELECT dn_creator AS u UNION SELECT x FROM public.notify_admin_ids() x
  ) z WHERE u IS NOT NULL AND u IS DISTINCT FROM NEW.created_by;
  IF rcpts IS NULL OR cardinality(rcpts) = 0 THEN RETURN NEW; END IF;
  PERFORM public.notify_emit(rcpts, 'site_sign_claim',
    'Site receipt claim ' || NEW.claim_no || ' at ' || coalesce(site_code, 'site'),
    NEW.description || ' Open the Site Sign tab to follow it up.',
    '/warehouse?tab=sitesign', NULL, NEW.region_id, 'warehouse', 'title', NULL);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_site_sign_claim_after_insert ON site_sign_claims;
CREATE TRIGGER a_site_sign_claim_after_insert AFTER INSERT ON site_sign_claims
  FOR EACH ROW EXECUTE FUNCTION site_sign_claim_after_insert();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_sign_settings_json()', 'admin_save_site_sign_settings(jsonb, text, integer)',
                           'site_sign_create(jsonb)', 'site_sign_receipt_json(uuid)',
                           'site_sign_list(text, uuid, integer)', 'site_sign_dn(uuid)', 'site_sign_summary()',
                           'site_sign_boq_qty(uuid, text)', 'site_sign_claim_create(jsonb)',
                           'site_sign_claim_set_status(uuid, text, text, integer)', 'site_sign_claims_list(text, integer)',
                           'site_sign_after_insert()', 'site_sign_claim_after_insert()', 'site_sign_require_view()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  -- Both application roles alike (the GIS doors precedent in migration 12308).
  FOREACH f IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION site_sign_settings_json(), admin_save_site_sign_settings(jsonb, text, integer), '
        || 'site_sign_create(jsonb), site_sign_receipt_json(uuid), site_sign_list(text, uuid, integer), '
        || 'site_sign_dn(uuid), site_sign_summary(), site_sign_boq_qty(uuid, text), site_sign_claim_create(jsonb), '
        || 'site_sign_claim_set_status(uuid, text, text, integer), site_sign_claims_list(text, integer), site_sign_require_view() TO %I', f);
    END IF;
  END LOOP;
END $$;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021247_site_sign_logistics); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.site_sign_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_claims FORCE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_sign_links FORCE ROW LEVEL SECURITY;
