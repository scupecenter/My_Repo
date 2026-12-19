-- 9988_report_designer_registry_guard (contract 0.15.9988): the reports.designer settings key
-- declared in the central registry.
-- Mirror: db/sql/9988_report_designer_registry_guard.sql (kept byte-identical).
--
-- Migration 10280 seeds reports.designer but replays before 9639 creates settings_registry in
-- lexical order, so the declaration lives here, after both. The key is declared once with its
-- exact seed default (designer off, no roles, executive-cover default template), global scope,
-- owner door admin_set_reports_designer, its Report designer screen, Arabic/English editor
-- labels, audit policy and where-used consumers, so the completeness check stays empty.
-- No default changes; an admin-set value is never touched. No permission, role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.designer', 'reports', 'object', '{"version": 1, "enabled": false, "enabled_roles": [], "default_template": "executive-cover", "templates": [{"key": "executive-cover", "name_en": "Executive cover", "name_ar": "غلاف تنفيذي", "elements": [{"kind": "header", "grid_row": 1, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}, {"kind": "logo", "grid_row": 1, "grid_col": 11, "col_span": 2, "row_span": 1, "z_index": 1, "src": ""}, {"kind": "table", "grid_row": 2, "grid_col": 1, "col_span": 12, "row_span": 6, "z_index": 0, "source": ""}, {"kind": "footer", "grid_row": 8, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}]}]}'::jsonb, 'admin_set_reports_designer', '/reports/designer', 'Report layout designer (10280): the settings-panel designer switch (off by default), the roles it is enabled for, the default template and the ready-made templates. Changed only through admin_set_reports_designer.',
   'report designer registry guard (9988): key seeded by 10280, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","enabled_roles","default_template","templates"]}'::jsonb, '{"control":"json","section":"data/report-designer","label_en":"Report layout designer","label_ar":"مصمم تخطيط التقارير","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/designer","en":"Report designer settings panel","ar":"لوحة إعدادات مصمم التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
