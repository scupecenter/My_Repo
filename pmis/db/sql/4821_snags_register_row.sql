-- 4821_snags_register_row (contract 0.15.4821, U-17 rest, step 2): the register 'snags' exists as a definition, switched off. Mirror: apps/api/prisma/migrations/4821_snags_register_row/migration.sql (kept identical).
--
-- Additive. The row is enabled = false and is_active = false: the API accepts no record for it, no grid, nav item, template or matrix screen lists it. Its module is the
-- existing 'quality' module: no new permission key, no role, no access widening. The snags tables, routes, screens and the snag approval path are untouched and stay the
-- source of truth. Fields are the ones of snag_register_blueprint (4816); severity is the SnagSeverity catalogue (list_code).
-- The Matrix test pins the number of register definitions (32 before, 33 with this row).
INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order, is_active)
VALUES ('snags', 'Snags', 'الملاحظات (Snags)', 'quality', 'register', true, true, ARRAY['snag']::text[], 2, '{}'::jsonb, false, 900, false)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, is_active, list_catalogue)
SELECT 'snags', b.code, initcap(replace(b.code, '_', ' ')), NULL, CASE WHEN b.field_type = 'list' THEN 'list_code' ELSE b.field_type END, b.required, false, false, NULL,
       b.code IN ('title', 'scope', 'severity', 'target_date'), 'snag', b.sort_order, true, b.list_catalogue
FROM snag_register_blueprint b
ON CONFLICT (register_key, code) DO NOTHING;
