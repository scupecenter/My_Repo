-- 999761_scan_connector_packages: packages 30/58 in carrier #4510.
-- OCR/ClamAV activation from Settings (no env/daemon in the activation
-- path) and VirusTotal/ICAP beside ClamAV. Unscanned stays pending_rescan
-- (never clean) in download quarantine; result recorded on the attachment
-- through the existing storage scan state. Settings OFF by default, sealed
-- API key in the framework vault, quota enforced, zero parallel register.
-- Mirror: db/sql/999761_scan_connector_packages.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('documents.scan_connectors',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed"}'::jsonb,
   'OCR + ClamAV (999761, package 30): screen/Test/activate/delete from Settings, no env/daemon in the activation path, unscanned never clean. Off by default.', now()),
  ('documents.virustotal_icap',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500}'::jsonb,
   'VirusTotal + ICAP (999761, package 58): advanced scanning beside ClamAV, unscanned quarantine, consumption quota, result on the attachment. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('documents.scan_connectors', 'registers', 'object',
   '{"enabled":false,"clamav_enabled":false,"clamd_host":"127.0.0.1","clamd_port":3310,"timeout_ms":10000,"ocr_enabled":false,"languages":["ara","eng"],"scan_failure":"fail_closed"}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'OCR/ClamAV (999761): enable switches, clamd host/port, OCR languages, failure policy.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","clamav_enabled","clamd_host","clamd_port","timeout_ms","ocr_enabled","languages","scan_failure"]}'::jsonb,
   '{"control":"json","section":"registers/documents-scan","label_en":"OCR / ClamAV","label_ar":"OCR وClamAV","order":762}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/documents","en":"Documents","ar":"المستندات"}]'::jsonb),
  ('documents.virustotal_icap', 'registers', 'object',
   '{"enabled":false,"virustotal_base_url":"https://www.virustotal.com","icap_url":null,"daily_quota":500}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'VirusTotal/ICAP (999761): enable switch, endpoints, daily quota.',
   'scan connector packages (999761)', now(), ARRAY['global'],
   '{"required_keys":["enabled","virustotal_base_url","icap_url","daily_quota"]}'::jsonb,
   '{"control":"json","section":"registers/documents-virustotal-icap","label_en":"VirusTotal / ICAP","label_ar":"VirusTotal وICAP","order":763}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/documents","en":"Documents","ar":"المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('migration', 'migration', '999761',
  jsonb_build_object('packages', jsonb_build_array(30, 58), 'note', 'OCR/ClamAV + VirusTotal/ICAP from Settings; unscanned never clean; off by default.'),
  '999761 scan connector packages')
ON CONFLICT DO NOTHING;
