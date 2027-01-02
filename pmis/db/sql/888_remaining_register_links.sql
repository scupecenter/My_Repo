-- 0888_remaining_register_links: the rest of the ready register links (L10, D60 follow-up, contract 0.15.888). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/888_remaining_register_links.sql (kept identical to prisma/migrations/0888_remaining_register_links/migration.sql).
--
-- Same mechanism as 0596: each link is an optional text field that holds the id of a record of another register, declared once in `register_links` (0409), so it gets the generic
-- picker (the L3 catalogue of links), the Related records panel (both sides), the orphan report and the filters without new code. All are same-register-neutral optional fields,
-- declared with enforce = false: switch the check on in Settings after the orphan check (register_link_orphans()).
--   as_built.warehouse_record_id          -> warehouse        the warehouse movement that delivered the as-built item (same site)
--   meetings.issue_id                      -> issues           the issue a meeting is about
--   meetings.risk_id                       -> risks            the risk a meeting is about
--   meetings.change_id                     -> change_control   the change a meeting is about
--   meetings.procurement_record_id         -> procurement      the order a meeting is about
-- Already on main and not repeated here: change_control.procurement_order_id -> procurement (0409), lessons from incidents and issues, incidents from permits (0596).
-- A meeting spans several sites (linked_site_ids), so its links do not require the same site. A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('as_built', 'warehouse_record_id',   'Warehouse movement (optional)', 'حركة المخزن (اختياري)',   'text', false, false, false, NULL::jsonb, false, 'Related', 900),
  ('meetings', 'issue_id',              'Issue (optional)',              'المشكلة (اختياري)',       'text', false, false, false, NULL::jsonb, false, 'Related records', 80),
  ('meetings', 'risk_id',               'Risk (optional)',               'المخاطرة (اختياري)',      'text', false, false, false, NULL::jsonb, false, 'Related records', 81),
  ('meetings', 'change_id',             'Change (optional)',             'التغيير (اختياري)',       'text', false, false, false, NULL::jsonb, false, 'Related records', 82),
  ('meetings', 'procurement_record_id', 'Order (optional)',              'الطلب (اختياري)',         'text', false, false, false, NULL::jsonb, false, 'Related records', 83)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('as_built', 'warehouse_record_id',   'warehouse',      NULL::text, true,  ARRAY['doc_no', 'doc_date']::text[],        false, 1150),
  ('meetings', 'issue_id',              'issues',         NULL::text, false, ARRAY['issue_no', 'issue_category']::text[], false, 1160),
  ('meetings', 'risk_id',               'risks',          NULL::text, false, ARRAY['code', 'title']::text[],             false, 1170),
  ('meetings', 'change_id',             'change_control', NULL::text, false, ARRAY['change_id', 'change_type']::text[],  false, 1180),
  ('meetings', 'procurement_record_id', 'procurement',    NULL::text, false, ARRAY['po_wo_no', 'pr_no']::text[],         false, 1190)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
