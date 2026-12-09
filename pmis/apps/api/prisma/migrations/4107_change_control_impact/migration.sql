-- 4107 (R-3 21a): cost and schedule impact on a change. Standard change-order practice prices a change
-- and records its days impact; the register tracked neither. Additive and idempotent. No new table, no
-- grant, no permission or role change.
-- Mirror: db/sql/4107_change_control_impact.sql is kept identical to
-- prisma/migrations/4107_change_control_impact/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, v.required, v.is_actual, v.derived, v.options, v.in_list, v.section, v.sort_order, v.list_catalogue
  FROM (VALUES
    ('change_control', 'cost_impact',      'Cost impact',       'أثر التكلفة',        'number', false, false, false, NULL::jsonb, false, 'Impact', 100, NULL),
    ('change_control', 'time_impact_days', 'Time impact (days)', 'أثر الوقت (أيام)',   'number', false, false, false, NULL::jsonb, false, 'Impact', 110, NULL)
  ) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
 WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES ('change_control', 'Impact', 'الأثر', 100)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);
