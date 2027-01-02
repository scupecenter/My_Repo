-- 202701020100_security_options_registry_guard: the upload malware scan and page policy settings
-- (security.options from migrations 1121 and 12246, security.malware_signature from migration
-- 12246) registered in the central settings registry (9639), so the completeness check stays
-- empty and an admin sees them in one place.
-- Mirror: db/sql/202701020100_security_options_registry_guard.sql (byte-identical).
--
-- The keys are declared once with their effective defaults, global scope only (every reader
-- reads the settings table), editors with Arabic and English labels, their owner doors, their
-- screen under Settings > Security > Scan and page policy, their audit policies and their
-- where-used consumers. No default value changes and an admin-set value is never touched.
-- No permission, role or grant change; RLS on settings_registry is unchanged (9639). The
-- number 9976 keeps lexical migration order after the registry (9639) and its columns
-- (9640-9642): migration folders run in name order, so the 1121/12246 seed migrations replay
-- before the registry exists on a fresh install.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.options', 'security', 'object',
   '{"malware_scan": true, "csp_enforce": true, "malware_socket": null, "malware_host": "127.0.0.1", "malware_port": 3310, "malware_timeout_ms": 120000, "malware_failure_mode": "fail_closed", "malware_unscanned_download": "block", "malware_excluded_extensions": [], "malware_excluded_max_bytes": 0, "malware_retro_scan_batch": 200, "malware_rescan_on_signature_update": true, "malware_signature_check_minutes": 60, "malware_alerts_enabled": true}'::jsonb,
   'admin_set_malware_scan_settings', '/settings/security-options',
   'Upload malware scan (ClamAV, on by default at install, full admin settings) and page policy enforcement (on by default) of Settings > Security > Scan and page policy. Files stored while the scan is off are unscanned, never clean.',
   'security options registry guard (202701020100): key seeded by migrations 1121 and 12246, declared with its effective default', now(), ARRAY['global'],
   '{"required_keys":["malware_scan","csp_enforce"]}'::jsonb,
   '{"control":"json","section":"security/options","label_en":"Scan and page policy","label_ar":"فحص الملفات وسياسة الصفحات","order":190}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/security/options","en":"Scan and page policy settings","ar":"إعدادات فحص الملفات وسياسة الصفحات"},{"surface":"api","route":"upload","en":"Upload malware scan","ar":"فحص الملفات المرفوعة"},{"surface":"nginx","route":"csp","en":"Page policy header","ar":"ترويسة سياسة الصفحات"}]'::jsonb),
  ('security.malware_signature', 'security', 'object',
   '{"version": null, "retro_scan_requested": false}'::jsonb,
   'malware_signature_seen', '/settings/security-options',
   'ClamAV signature state: the signature database version last seen and whether a retro scan was requested. Written by the scan jobs, never edited by hand.',
   'security options registry guard (202701020100): key seeded by migration 12246, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["version","retro_scan_requested"]}'::jsonb,
   '{"control":"json","section":"security/options","label_en":"Malware signature state","label_ar":"حالة توقيعات الفحص","order":191}'::jsonb,
   '{"reason_required":false,"step_up":false,"confirm":false}'::jsonb,
   '[{"surface":"api","route":"malware_rescan","en":"Signature-update rescan job","ar":"مهمة إعادة الفحص عند تحديث التوقيعات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_options_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9976, 'registered', 2),
        'The scan and page policy settings registered in the central registry (migration 202701020100).');
