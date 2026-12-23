-- 99961_document_engine_registry_guard (carrier #4379): late binding for migration 12703.
-- 12703 replays before 9639 (settings registry) in lexicographic migration order, so its
-- guarded settings-registry declaration is skipped on a fresh install and the completeness
-- check flags document_engine in in_settings_missing. The declaration is bound here, after
-- the registry exists, with the complete seed default 12703 carries, global scope, editor
-- labels, owner door, screen, audit policy and consumers. 99961 is free on main and in this
-- registry and sorts after 9639 and before the 9997 policy sweep, so the sweep and the 9998
-- definer patch stay final. This guard defines no function or table and no policy applies
-- to PUBLIC. Mirror: db/sql/99961_document_engine_registry_guard.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('document_engine', 'data', 'object', '{"enabled": true, "template_generation": true, "import_enabled": true, "master_import_enabled": true, "export_enabled": true, "scheduled_exports_enabled": true, "unattended_schedules": true, "require_preview_before_apply": true, "require_approval": true, "allow_rollback": true, "rollback_window_hours": 720, "mapping_wizard_enabled": true, "mapping_min_score_percent": 72, "cleanup_whitespace": true, "cleanup_dates": true, "cleanup_lists": true, "max_preview_rows": 200, "max_schedules_per_user": 50, "schedule_min_interval_hours": 1, "audit_retention_days": 365, "job_retention_days": 180, "notify_on_done": true, "notify_on_failure": true}'::jsonb,
   'admin_set_document_engine_settings', '/admin/settings/data/document-engine',
   'Unified Document & Template Engine switches, preview/approval/rollback, mapping wizard, caps and retention (12703).',
   'document engine registry guard (99961): key seeded by 12703 before the settings registry, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","template_generation","import_enabled","master_import_enabled","export_enabled","scheduled_exports_enabled","unattended_schedules","require_preview_before_apply","require_approval","allow_rollback","rollback_window_hours","mapping_wizard_enabled","mapping_min_score_percent","cleanup_whitespace","cleanup_dates","cleanup_lists","max_preview_rows","max_schedules_per_user","schedule_min_interval_hours","audit_retention_days","job_retention_days","notify_on_done","notify_on_failure"]}'::jsonb,
   '{"control":"json","section":"data/document-engine","label_en":"Document & template engine","label_ar":"محرك المستندات والقوالب","order":102}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/data/document-engine","en":"Document engine settings screen","ar":"شاشة إعدادات محرك المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'document_engine_registry_guard_applied', 'setting', 'document_engine',
        jsonb_build_object('guard', 99961),
        'Migration 99961: document_engine settings-registry declaration bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'document_engine_registry_guard_applied');
