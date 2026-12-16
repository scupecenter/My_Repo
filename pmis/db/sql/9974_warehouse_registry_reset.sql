-- 9974_warehouse_registry_reset (contract 0.15.12233): the warehouse settings keys of
-- this carrier declared in the central registry, and the Site Sign tables classified
-- for the project data reset.
-- Mirror: db/sql/9974_warehouse_registry_reset.sql (kept byte-identical).
--
-- This carrier seeds warehouse.po_receipt_check (1484, off by default) and
-- warehouse.site_sign (12233, on by default) while the central settings registry
-- (9639) does not declare them, so the completeness check flags both keys in
-- in_settings_missing and an admin cannot see them in one place. Each key is
-- declared once with the complete default its seed carries, global scope only
-- (every reader reads the settings table), an editor with Arabic and English
-- labels, its owner door, its screen, its audit policy and its where-used
-- consumers. In lexical migration order 1484 and 12233 run before the registry
-- (9639), so the declaration lives here, after the registry exists (the
-- 9953/9679 guard pattern). No default value changes and an admin-set value is
-- never touched. No permission, role or grant change beyond the reset grant
-- below; RLS on settings_registry is unchanged (9639).
--
-- The four Site Sign tables (site_sign_receipts, site_sign_lines,
-- site_sign_claims, site_sign_links) are project data: a signed receipt of a DN
-- at a site, its lines, its claims and its logistics links. Without a decision
-- in data_reset_plan() the coverage guard of data_reset_core refuses every
-- reset ("tables without a decision"), so they are classified delete with the
-- warehouse part, like wh_movements, and placed in the delete order before
-- wh_movement_lines / wh_movements / sites (their foreign keys are RESTRICT;
-- claims before receipts). The staff_competencies register records that the
-- allocation doors read (9669) are classified with the staff part: they are
-- people data like the staff registry and the absences, kept by every project
-- scope and emptied only when the staff part is chosen; without a part the
-- coverage guard refuses every reset once the register exists.
-- data_reset_plan(), data_reset_core() and data_reset_register_part() are
-- accumulating functions: the stored text is patched in place, idempotently,
-- and a missing anchor raises instead of silently skipping (10947 pattern).
-- docs/ops/data-reset.md carries the same decision rows.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.po_receipt_check', 'warehouse', 'object', '{"version": 0, "enabled": false}'::jsonb, 'admin_save_po_receipt_check', '/settings/registers/receipt-check', 'Receipt vs Procurement order check (migration 1484): while enabled, a goods receipt naming a Procurement order is checked against the order lines and an over-receipt is confirmed and recorded, never blocked. Off by default.',
   'warehouse registry reset (9974): key seeded by this carrier (1484), declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"registers/receipt-check","label_en":"Receipt check against the order","label_ar":"فحص الاستلام مقابل الأمر","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registers/receipt-check","en":"Receipt check settings screen","ar":"شاشة إعدادات فحص الاستلام"}]'::jsonb),
  ('warehouse.site_sign', 'warehouse', 'object', '{"version": 0, "enabled": true, "geofence_radius_m": 300, "require_signature": true, "require_photo": false, "require_gps": false, "allow_partial": true, "allow_over_receipt": false, "notify_discrepancy": true, "notify_outside_geofence": true, "packaging_required": false, "boq_check": true, "auto_claim": true, "notify_claim": true, "claim_due_days": 7}'::jsonb, 'admin_save_site_sign_settings', '/settings/registers/site-sign', 'Site Sign (migration 12233): the signed site receipt (POD) of a delivery note - geofence radius, signature, photo and GPS requirements, partial and over receipt policy, discrepancy and outside-geofence notification, BOQ check and automatic claims. On by default.',
   'warehouse registry reset (9974): key seeded by this carrier (12233), declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","geofence_radius_m"]}'::jsonb, '{"control":"json","section":"registers/site-sign","label_en":"Site Sign","label_ar":"توقيع الموقع","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registers/site-sign","en":"Site Sign settings screen","ar":"شاشة إعدادات توقيع الموقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE def text; anchor text := '(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''),'; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_sign_receipts''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: wh_movements anchor found % times, expected exactly 1', n; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''site_sign_claims'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''site_sign_links'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''site_sign_lines'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''), (''site_sign_receipts'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''wh_movement_lines'', ''wh_movements'','; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''site_sign_receipts''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_core: wh_movement_lines anchor found % times, expected exactly 1', n; END IF;
    EXECUTE replace(def, anchor, '''site_sign_claims'', ''site_sign_links'', ''site_sign_lines'', ''site_sign_receipts'', ' || anchor);
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := 'WHEN p_key = ''site_creation'' THEN ''sites'''; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''staff_competencies''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_register_part: site_creation anchor found % times, expected exactly 1', n; END IF;
    EXECUTE replace(def, anchor, anchor || E'\n    WHEN p_key = ''staff_competencies'' THEN ''staff''');
  END IF;
END $$;

-- The reset owner reads and deletes the classified tables (10947 pattern).
GRANT SELECT, DELETE ON public.site_sign_claims, public.site_sign_links, public.site_sign_lines, public.site_sign_receipts TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('warehouse_registry_reset_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9974, 'registered', 2, 'classified', 5),
        'The warehouse settings keys declared in the central registry, the Site Sign tables and the staff competencies register classified for the data reset (migration 9974).');
