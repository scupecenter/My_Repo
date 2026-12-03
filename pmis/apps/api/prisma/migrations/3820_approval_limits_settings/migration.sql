-- 3820_approval_limits_settings: the Settings table of approval limits by amount (who may approve a purchase order or advance above an amount) and its master switch, OFF by default. Table and switch only: no enforcement.
-- Mirror: db/sql/3820_approval_limits_settings.sql (kept identical).
-- Row GR-7c of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new global register holding the limit rows (scope, from amount, approver role, note), editable like every register, plus the setting approval_limits with enabled = false. NOT applied: enforcement. Checking a limit when a purchase order or an advance is approved changes the approval (permission) logic, which this build does not touch; it waits for a decision of the project owner (decGR7c: OFF by default, complete settings, links and relations working once enabled). Named follow-up: the enforcement hook plus the Settings switch screen.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LimitScope', 'Approval limit scope', 'نطاق حد الاعتماد', false, 'pending', false, 'What an approval limit applies to (GR-7c).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LimitScope', 'PO', 'Purchase order', 'أمر شراء', 10),
  ('LimitScope', 'WO', 'Work order', 'أمر عمل', 20),
  ('LimitScope', 'Advance', 'Financial advance', 'سلفة مالية', 30),
  ('LimitScope', 'Invoice', 'Invoice', 'فاتورة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('approval_limits', 'Approval Limits by Amount', 'حدود الاعتماد حسب المبلغ', 'approval_limits', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 227)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('approval_limits', 'limit_scope', 'Applies To', 'ينطبق على', 'list_code', true, false, false, NULL, true, 'Limit', 10, 'LimitScope'),
  ('approval_limits', 'amount_from', 'From Amount (LYD)', 'من مبلغ (د.ل)', 'number', true, false, false, NULL, true, 'Limit', 20, NULL),
  ('approval_limits', 'amount_to', 'Up To Amount (LYD)', 'حتى مبلغ (د.ل)', 'number', false, false, false, NULL, true, 'Limit', 30, NULL),
  ('approval_limits', 'approver_role', 'Approver Role', 'دور المعتمد', 'text', false, false, false, NULL, true, 'Approver', 40, NULL),
  ('approval_limits', 'approver_user', 'Approver', 'المعتمد', 'user', false, false, false, NULL, false, 'Approver', 50, NULL),
  ('approval_limits', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 60, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('approval_limits', 'Limit', 'الحد', 10),
    ('approval_limits', 'Approver', 'المعتمد', 20),
    ('approval_limits', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-APPROVAL-LIMITS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["limit_scope", "amount_from"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'approval_limits'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('approval_limits', 'registers', 49, '3820')
ON CONFLICT (key) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''approval_limits'', ''registers'', ''project'', 308, ''Approval Limits by Amount'', ''حدود الاعتماد حسب المبلغ'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''approval_limits''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''approval_limits''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''approval_limits''');
  END IF;
END $$;


-- The master switch: OFF. Nothing reads it yet (no enforcement in this migration).
INSERT INTO settings (key, value, description, updated_at)
VALUES ('approval_limits', '{"enabled": false}'::jsonb, 'GR-7c: approval limits by amount. Off by default; the limit rows are the Approval Limits register. Enforcement is not built yet.', now())
ON CONFLICT (key) DO NOTHING;
