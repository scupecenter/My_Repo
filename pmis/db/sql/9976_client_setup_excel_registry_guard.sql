-- 9976_client_setup_excel_registry_guard: the Client Setup onboarding settings
-- (client.migration_import and client.commercial_checklist from migration 10870) and the Excel
-- security setting (imports.excel_security from migrations 10910/10920) registered in the central
-- settings registry (9639), the client_setup_overdue job seeded, and the three Client Setup
-- tables classified for project data reset.
-- Mirror: db/sql/9976_client_setup_excel_registry_guard.sql (byte-identical).
--
-- The keys are seeded by 10870/10910, but those numbers sort before 9639_settings_registry and
-- 1097_notify_pipeline (job_registry) in lexical migration order, so neither registry exists yet
-- when they run on a fresh install and the declarations cannot live in them (the 9943/9969
-- pattern). The number 9976 is free on main and keeps lexical migration order after both
-- registries. Each key is declared once, with the complete default its seed carries (the Excel
-- default includes download_rate_limit_per_minute from 10920), global scope only, an editor with
-- Arabic and English labels, its owner door, its screen, its audit policy and its where-used
-- consumers. No default value changes and an admin-set value is never touched
-- (ON CONFLICT DO NOTHING). No permission, role or grant change beyond the data-reset grants
-- below; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('client.migration_import', 'client', 'object',
   '{"enabled": false, "allowed_entities": ["sites", "users", "companies", "document_types"], "max_rows": 5000, "max_file_mb": 10, "duplicate_policy": "skip", "allow_update_existing": false, "require_reason": true, "allow_undo": true, "default_region_code": null, "notify_on_complete": false}'::jsonb,
   'admin_set_client_setup_migration', '/settings/client-setup',
   'Client Setup migration/import of starting data (migration 10870), off by default.',
   'client setup onboarding (10870): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","allowed_entities","max_rows","max_file_mb","duplicate_policy","allow_update_existing","require_reason","allow_undo","default_region_code","notify_on_complete"]}'::jsonb,
   '{"control":"json","section":"client-setup","label_en":"Client migration/import","label_ar":"ترحيل واستيراد بيانات العميل","order":100}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup","en":"Client Setup screen","ar":"شاشة إعداد العميل"}]'::jsonb),
  ('client.commercial_checklist', 'client', 'object',
   '{"enabled": false, "require_owner": false, "require_evidence": false, "notify_overdue": false, "overdue_grace_days": 0, "allow_custom_steps": true}'::jsonb,
   'admin_set_client_setup_checklist', '/settings/client-setup',
   'Client Setup commercial checklist from sale to operation (migration 10870), off by default.',
   'client setup onboarding (10870): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_owner","require_evidence","notify_overdue","overdue_grace_days","allow_custom_steps"]}'::jsonb,
   '{"control":"json","section":"client-setup","label_en":"Commercial checklist","label_ar":"قائمة الإعداد التجاري","order":110}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup","en":"Client Setup screen","ar":"شاشة إعداد العميل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('imports.excel_security', 'imports', 'object',
   '{"enabled": true, "require_signed_template": false, "allow_legacy_unsigned": true, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "download_rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb,
   'admin_set_excel_security', '/settings/data/imports',
   'Excel security: signed template identity, xlsx allowlist/XXE/limits, isolated worker, virus scan, rate limit, retention and audit (migration 10910).',
   'excel security settings (10910): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_signed_template","allow_legacy_unsigned","accept_compatible_versions","max_file_bytes","max_uncompressed_bytes","worker_enabled","virus_scan_required","rate_limit_per_minute","download_rate_limit_per_minute","retention_days","audit_rejections","audit_acceptances"]}'::jsonb,
   '{"control":"json","section":"data/imports","label_en":"Excel security","label_ar":"أمان ملفات Excel","order":120}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/data/imports","en":"Imports settings screen","ar":"شاشة إعدادات الاستيراد"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('client_setup_overdue', 'Client setup checklist overdue notices', 'تنبيهات تأخر خطوات إعداد العميل', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Data reset (0152 pattern, patched in place): the staged import runs and rows are import data and
-- go with the imports part; the commercial checklist is client configuration and is kept.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''client_import_runs''' IN def) = 0 THEN
    IF position('(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),' IN def) = 0
      THEN RAISE EXCEPTION 'data_reset_plan: the document_export_jobs row was not found'; END IF;
    def := replace(def, '(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),',
      '(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''client_import_rows'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''client_import_runs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''commercial_checklist_items''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''', '''region_aliases'', ''commercial_checklist_items''');
    EXECUTE def;
  END IF;
END $$;


-- The deleted tables also need their place in the delete order of data_reset_core() (children
-- before parents), or a real reset refuses them as tables without a place.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''client_import_rows''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0
      THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''client_import_rows'', ''client_import_runs'', ');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.client_import_runs, public.client_import_rows TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.commercial_checklist_items TO pmis_reset_owner;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('client_setup_excel_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9976, 'registered', 3),
        'The Client Setup onboarding and Excel security settings registered in the central registry (migration 9976).');
