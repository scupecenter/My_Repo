-- 4815_field_definitions_one_model (contract 0.15.4815, U-27 first slice): one read model over the three field stores. Mirror: apps/api/prisma/migrations/4815_field_definitions_one_model/migration.sql (kept identical).
--
-- Additive, read only. No table or row moves, no write path changes, no permission key, no role, and no change to any field permission: field_permissions is not
-- read or exposed here. Both views are security invoker, so a caller sees exactly the rows the base tables already let them see.
--   field_definitions_all: one row per field with an owner kind. owner_kind = the FieldDefinition entity type (site, milestone, gate, task_instance, ...) or 'register';
--     owner_key = the task code (task_instance), the register key (register) or NULL. list_ref names the list of a list field: 'catalogue:<code>' (registers) or 'field:<id>'.
--   field_lists_all: one row per list value from both list stores: list_ref, code, labels, sort order, active.
-- What the one model will replace, and the data move it needs, is in docs/plans/specs/u27-field-definitions-one-model.md.
CREATE OR REPLACE VIEW field_definitions_all WITH (security_invoker = true) AS
  SELECT d.entity_type::text AS owner_kind, d.task_code AS owner_key, d.code, d.label_en, d.label_ar, d.data_type::text AS data_type, d.required, d.section, d.sort_order, d.is_active,
         CASE WHEN d.data_type::text IN ('list', 'multi_list') THEN 'field:' || d.id::text END AS list_ref, 'field_definitions'::text AS source
  FROM field_definitions d
  UNION ALL
  SELECT 'register', f.register_key, f.code, f.label_en, f.label_ar, f.field_type, f.required, f.section, f.sort_order, f.is_active,
         CASE WHEN f.list_catalogue IS NOT NULL THEN 'catalogue:' || f.list_catalogue END, 'register_fields'
  FROM register_fields f;

CREATE OR REPLACE VIEW field_lists_all WITH (security_invoker = true) AS
  SELECT 'field:' || v.field_id::text AS list_ref, v.code, v.label_en, v.label_ar, v.sort_order, v.is_active, 'field_list_values'::text AS source FROM field_list_values v
  UNION ALL
  SELECT 'catalogue:' || l.catalogue_code, l.code, l.label_en, l.label_ar, l.sort_order, l.is_active, 'list_values' FROM list_values l;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON field_definitions_all, field_lists_all TO pmis_app;
  END IF;
END $$;
