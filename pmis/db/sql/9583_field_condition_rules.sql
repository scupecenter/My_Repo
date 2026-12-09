-- 9583_field_condition_rules (features review C10, contract 0.15.9583): a custom field of a task instance can carry a condition
--   rule (the shared rule language, ADR 0009 section 7), so a field is shown only for the tasks the rule matches (by scenario
--   or scope, on top of task_code which already scopes the type).
-- Mirror: apps/api/prisma/migrations/9583_field_condition_rules/migration.sql (kept byte-identical).
--
-- WHAT. field_definitions.condition_rule (jsonb, NULL = shown always), task-instance fields only. The write door
--   admin_save_field (0405) accepts and stores the key, the read door custom_field_json returns it (omitted when NULL).
--   The rule is EVALUATED BY THE API (evalRule, the same evaluator the documents use), never in SQL: the rule can read the
--   site's scenario and scope flags, which the database row alone does not carry.
-- WHAT IT NEVER DOES (the reviewer's conditions). The rule hides a field for a task; it never deletes one, never makes a
--   field required or optional (the gate-required fields come from required, untouched), and the Master export still lists
--   the field (master_export_column is untouched; a hidden value exports as empty).
-- Additive: one column, two function patches, no table, no permission, role or grant change. The door and the read function
--   keep their 0405 owners and grants (CREATE OR REPLACE preserves them).

ALTER TABLE public.field_definitions ADD COLUMN condition_rule jsonb;
ALTER TABLE public.field_definitions ADD CONSTRAINT field_definitions_condition_scope CHECK (condition_rule IS NULL OR entity_type = 'task_instance');

-- Patch admin_save_field: the condition_rule key (validated, stored on create and on update). Idempotent: re-running after
-- a partial apply does nothing. Each replace anchors on the verbatim 0405 text and raises when the anchor is not found.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_field(uuid,jsonb,text,integer)'::regprocedure);
  IF position('condition_rule' IN def) > 0 THEN RETURN; END IF;

  IF position(E'\'master_export_column\',\'is_active\'];' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the allowed-keys anchor was not found'; END IF;
  def := replace(def, E'\'master_export_column\',\'is_active\'];', E'\'master_export_column\',\'is_active\',\'condition_rule\'];');

  IF position(E'IF p_input ? \'master_export_column\' AND jsonb_typeof(p_input -> \'master_export_column\') NOT IN (\'string\', \'null\') THEN errs := errs || public.reg_err_item(\'/master_export_column\', \'invalid\', \'Text or null.\'); END IF;' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the validation anchor was not found'; END IF;
  def := replace(def,
    E'IF p_input ? \'master_export_column\' AND jsonb_typeof(p_input -> \'master_export_column\') NOT IN (\'string\', \'null\') THEN errs := errs || public.reg_err_item(\'/master_export_column\', \'invalid\', \'Text or null.\'); END IF;',
    E'IF p_input ? \'master_export_column\' AND jsonb_typeof(p_input -> \'master_export_column\') NOT IN (\'string\', \'null\') THEN errs := errs || public.reg_err_item(\'/master_export_column\', \'invalid\', \'Text or null.\'); END IF;\n  IF p_input ? \'condition_rule\' AND jsonb_typeof(p_input -> \'condition_rule\') NOT IN (\'object\', \'null\') THEN errs := errs || public.reg_err_item(\'/condition_rule\', \'invalid\', \'A rule object or null (ADR 0009 section 7).\'); END IF;\n  IF p_input ? \'condition_rule\' AND jsonb_typeof(p_input -> \'condition_rule\') = \'object\' AND v_entity IS DISTINCT FROM \'task_instance\' THEN errs := errs || public.reg_err_item(\'/condition_rule\', \'invalid\', \'Only a task field has a condition.\'); END IF;');

  IF position(E'in_templates, in_exports, in_list_filters, master_export_column, is_active, reason, changed_by)' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the insert-columns anchor was not found'; END IF;
  def := replace(def,
    E'in_templates, in_exports, in_list_filters, master_export_column, is_active, reason, changed_by)',
    E'in_templates, in_exports, in_list_filters, master_export_column, condition_rule, is_active, reason, changed_by)');

  IF position(E'p_input ->> \'master_export_column\', coalesce((p_input ->> \'is_active\')::boolean, true), btrim(p_reason), public.app_actor())' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the insert-values anchor was not found'; END IF;
  def := replace(def,
    E'p_input ->> \'master_export_column\', coalesce((p_input ->> \'is_active\')::boolean, true), btrim(p_reason), public.app_actor())',
    E'p_input ->> \'master_export_column\', NULLIF(p_input -> \'condition_rule\', \'null\'::jsonb), coalesce((p_input ->> \'is_active\')::boolean, true), btrim(p_reason), public.app_actor())');

  IF position(E'is_active = CASE WHEN p_input ? \'is_active\' THEN (p_input ->> \'is_active\')::boolean ELSE f.is_active END,' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_field: the update anchor was not found'; END IF;
  def := replace(def,
    E'is_active = CASE WHEN p_input ? \'is_active\' THEN (p_input ->> \'is_active\')::boolean ELSE f.is_active END,',
    E'is_active = CASE WHEN p_input ? \'is_active\' THEN (p_input ->> \'is_active\')::boolean ELSE f.is_active END,\n      condition_rule = CASE WHEN p_input ? \'condition_rule\' THEN NULLIF(p_input -> \'condition_rule\', \'null\'::jsonb) ELSE f.condition_rule END,');

  EXECUTE def;
END $$;

-- Patch custom_field_json: the rule is part of the field as the contract shows it (dropped by jsonb_strip_nulls when NULL).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.custom_field_json(uuid)'::regprocedure);
  IF position('condition_rule' IN def) > 0 THEN RETURN; END IF;
  IF position(E'\'is_active\', fd.is_active, \'version\', fd.version))' IN def) = 0 THEN RAISE EXCEPTION 'custom_field_json: the output anchor was not found'; END IF;
  def := replace(def,
    E'\'is_active\', fd.is_active, \'version\', fd.version))',
    E'\'is_active\', fd.is_active, \'condition_rule\', fd.condition_rule, \'version\', fd.version))');
  EXECUTE def;
END $$;
