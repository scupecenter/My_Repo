-- 7501_fiber_power_source: a source (Internal / External) for the optical_fiber and grid_power registers, kept in one Settings list per register.
-- Additive: two list catalogues with two seeded values each, two register fields on the existing list_code picker; no table, no grant, no trigger and no
-- existing column changes. The names of the values are editable in Settings > Lists (label_en / label_ar, order, disable, add); the codes Internal and External
-- stay fixed because the rules read the code, never the label. Mirror: db/sql/7501_fiber_power_source.sql (identical).
-- Existing records have no value stored: a missing value reads as the default value Internal (the way both registers run today), so no record is rewritten.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('FiberSource', 'Optical fiber source', 'مصدر الألياف الضوئية', false, 'pending', false, 'Who executes the optical fiber connection: Internal (our own workflow) or External (a provider). Rename, add, order or disable values here.'),
  ('PowerSource', 'Grid power source', 'مصدر الشبكة الكهربائية', false, 'pending', false, 'Who executes the grid power connection: Internal (our own workflow) or External (a provider). Rename, add, order or disable values here.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order, is_default) VALUES
  ('FiberSource', 'Internal', 'Internal', 'داخلي', 10, true),
  ('FiberSource', 'External', 'External', 'خارجي', 20, false),
  ('PowerSource', 'Internal', 'Internal', 'داخلي', 10, true),
  ('PowerSource', 'External', 'External', 'خارجي', 20, false)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, section, sort_order, list_catalogue, default_value, in_list, in_filter, in_template, in_export, is_system)
SELECT v.rk, v.code, v.en, v.ar, 'list_code', false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.rk AND f.code = v.ref), 'Request'),
       v.so, v.cat, to_jsonb('Internal'::text), true, true, true, true, false
FROM (VALUES ('optical_fiber', 'fiber_source', 'Source', 'المصدر', 5, 'FiberSource', 'fiber_status'),
             ('grid_power',    'power_source', 'Source', 'المصدر', 36, 'PowerSource', 'pr_no')) v(rk, code, en, ar, so, cat, ref)
ON CONFLICT DO NOTHING;

SELECT tpl_sync_all();
