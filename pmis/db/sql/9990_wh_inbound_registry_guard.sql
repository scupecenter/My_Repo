-- 9990_wh_inbound_registry_guard: the warehouse.inbound settings key declared in the
-- central registry on a fresh install.
-- Mirror: db/sql/9990_wh_inbound_registry_guard.sql (kept byte-identical).
--
-- 3241_wh_inbound_shipment seeds warehouse.inbound and declares it on an existing
-- install, but in lexical migration order 3241 runs before the registry itself
-- (9639), so on a fresh install its guarded insert is skipped and this guard
-- (9974 pattern) declares the key once the registry exists. Same row, same
-- default; ON CONFLICT keeps whichever declaration landed first. No default
-- value changes and an admin-set value is never touched. No permission, role
-- or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.inbound', 'warehouse', 'object', '{"enabled": true, "required": ["shipment_no", "invoice_no", "bol_awb_no"]}'::jsonb, 'admin_set_wh_inbound', '/settings/registry', 'Warehouse inbound chain: shipment fields on a receipt (on by default, all optional) and which ones count as complete. Changed only through admin_set_wh_inbound (migration 3241).',
   'warehouse inbound shipment fields (3241): key seeded by its own migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","required"]}'::jsonb, '{"control":"json","section":"warehouse/inbound","label_en":"Warehouse inbound shipment fields","label_ar":"حقول شحنة الاستلام بالمخزن","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('wh_inbound_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9990, 'registered', 1),
        'The warehouse.inbound settings key declared in the central registry (migration 9990).');
