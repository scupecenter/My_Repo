-- 1085_audit_entity_modules: more entity types get a module in `logs.audit.entity_modules` (links program, LH-17 follow-up, contract 0.15.1085).
-- Mirror: db/sql/1085_audit_entity_modules.sql (kept identical to prisma/migrations/1085_audit_entity_modules/migration.sql).
--
-- An audit row takes its module key from this map (audit_log_fill, 0045). An entity type with no entry has no module, so scoped History and Audit Log readers did not see
-- its rows (only full readers did), for example the link events of a company or a document. Each type below is mapped to the module that owns it:
--   company, company_document, company_contact, company_onboarding, company_import, company_score, company_score_adjustment -> contractors (the module of the company kind, 0921)
--   document -> sites (as document_slot and document_file)          task_delay_period, site_draft -> sites (as task and site)
--   wh_rma, warehouse_reorder_limit, warehouse_region_vendor -> warehouse (as warehouse_item)          snag_type, snag_severity -> quality (as snag)
--   report, export_schedule -> reports (as export)          daily_plan, daily_plan_import -> the module of the daily_plan register
-- Additive and idempotent: a type already in the map keeps its entry (the existing value wins); rows already written keep their module (the audit log is append only).
-- No permission, grant, policy or reader changes: the readers filter on the module key exactly as before.
SELECT set_config('app.region_ids', '*', true);

UPDATE settings s
   SET value = n.add || s.value, updated_at = now()
  FROM (SELECT jsonb_strip_nulls(jsonb_build_object(
          'company', 'contractors', 'company_document', 'contractors', 'company_contact', 'contractors', 'company_onboarding', 'contractors',
          'company_import', 'contractors', 'company_score', 'contractors', 'company_score_adjustment', 'contractors',
          'document', 'sites', 'task_delay_period', 'sites', 'site_draft', 'sites',
          'wh_rma', 'warehouse', 'warehouse_reorder_limit', 'warehouse', 'warehouse_region_vendor', 'warehouse',
          'snag_type', 'quality', 'snag_severity', 'quality',
          'report', 'reports', 'export_schedule', 'reports',
          'daily_plan', (SELECT d.module_key FROM register_definitions d WHERE d.register_key = 'daily_plan'),
          'daily_plan_import', (SELECT d.module_key FROM register_definitions d WHERE d.register_key = 'daily_plan'))) AS add) n
 WHERE s.key = 'logs.audit.entity_modules' AND jsonb_typeof(s.value) = 'object';
