-- 9993_pmo_assignment_registry_guard: the two PMO assignment settings keys declared in
-- the central registry.
-- Mirror: apps/api/prisma/migrations/9993_pmo_assignment_registry_guard/migration.sql
-- (kept byte-identical).
--
-- Migrations 12431, 12432 and 12528 seed/update pmo.assignment.settings and
-- pmo.assignment.hub.settings but replay before 9640 creates settings_registry in
-- lexical order, so their guarded registry declarations are skipped on a fresh
-- database and the declarations live here, after both. Each key is declared once with
-- its exact seed default, global scope, owner door admin_save_setting, its registry /
-- Assignment Hub screen, Arabic/English editor labels, audit policy and where-used
-- consumers, so the completeness check stays empty. No default changes; an admin-set
-- value is never touched. No permission, role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.assignment.settings', 'pmo', 'object',
   '{"version":0,"enabled":true,"link_unified_request":true,"executor_position_codes":["PMO_COORDINATOR","PMO_ANALYST","PROJ_SUPPORT"],"issuer_position_codes":["PMO_MANAGER"],"require_uploaded_copy":false,"print_only_letter":true,"return_to_plan":true,"auto_close_on_issue_upload":true,"stamp_text_en":"PMO issued and stamped","stamp_text_ar":"صدر وخُتم عن مكتب إدارة المشاريع","work_types":{"installation":{"en":"Installation","ar":"تركيب"},"handover":{"en":"Handover / receipt","ar":"تسليم واستلام"},"inspection":{"en":"Inspection visit","ar":"زيارة تفتيش"},"warranty":{"en":"Warranty visit","ar":"زيارة ضمان"},"surprise":{"en":"Surprise visit","ar":"زيارة مفاجئة"},"theft":{"en":"Theft at a site","ar":"سرقة في موقع"},"other":{"en":"Other","ar":"أخرى"}}}'::jsonb,
   'admin_save_setting', '/settings/registry',
   'PMO assignment: agreed executor positions, issuer positions, uploaded-copy requirement, unified-request link; letter print-only (12431, link 12528).',
   'pmo assignment registry guard (9993): key seeded by 12431 and linked by 12528, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","link_unified_request","executor_position_codes","issuer_position_codes","require_uploaded_copy","print_only_letter","return_to_plan","auto_close_on_issue_upload","stamp_text_en","stamp_text_ar","work_types"]}'::jsonb,
   '{"control":"json","section":"pmo","label_en":"PMO assignment","label_ar":"تكليف مكتب إدارة المشاريع","order":102}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"}]'::jsonb),
  ('pmo.assignment.hub.settings', 'pmo', 'object',
   '{"version":0,"enabled":true,"sla_hours":24,"escalation_hours":48,"inbox_limit":100}'::jsonb,
   'admin_save_setting', '/settings/registry',
   'Assignment Hub: enabled, SLA hours, escalation hours, inbox limit (12432).',
   'pmo assignment registry guard (9993): key seeded by 12432, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","sla_hours","escalation_hours","inbox_limit"]}'::jsonb,
   '{"control":"json","section":"pmo","label_en":"Assignment Hub","label_ar":"مركز التكليفات","order":103}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/assignment-hub","en":"Assignment Hub screen","ar":"شاشة مركز التكليفات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
