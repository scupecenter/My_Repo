-- 9959_settings_registry_pmo_exports (PMO-10 export): the pmo_exports setting (migration 9630)
-- registered in the central settings registry (9639), so the completeness check stays empty and an
-- admin sees it in one place. Mirror: db/sql/9959_settings_registry_pmo_exports.sql (byte-identical).
--
-- The key is declared once with its 9630 seed default, global scope only (every reader reads the
-- settings table), an editor with Arabic and English labels, its owner door
-- admin_save_pmo_export_settings, its screen Settings > Data > PMO export, its audit policy and
-- its where-used consumers. No default value changes and an admin-set value is never touched.
-- No permission, role or grant change; RLS on settings_registry is unchanged (9639). The number
-- 9959 keeps (renumbered from 9957, reserved for attendance_field_link #3030; the insert is
-- idempotent, so a database that applied 9957 replays it as a no-op) and keeps lexical migration order after the registry (9639) and its columns (9640-9642):
-- migration folders run in name order, so a 1xxxx number would replay before the registry exists.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo_exports', 'pmo', 'object', '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false}'::jsonb, 'admin_save_pmo_export_settings', '/settings/data/pmo-export', 'The PMO export rules (migration 9630): default format, PDF orientation, per-site row cap, bulk site limit, cover page and mail on bulk completion.',
   'settings registry pmo exports (9959): key seeded by migration 9630, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["default_format","pdf_orientation","site_row_cap","bulk_max_sites","include_cover","notify_on_done"]}'::jsonb, '{"control":"json","section":"data/pmo-export","label_en":"PMO export","label_ar":"تصدير مكتب إدارة المشاريع","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/pmo-export","en":"PMO export settings screen","ar":"شاشة إعدادات تصدير مكتب إدارة المشاريع"},{"surface":"web","route":"/pmo","en":"PMO dashboard export dialog","ar":"حوار التصدير في لوحة مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_pmo_exports_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9959, 'registered', 1),
        'The pmo_exports setting registered in the central registry (migration 9959).');
